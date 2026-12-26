import { createHash } from "node:crypto";
import { keptRequestIds } from "./history.mjs";
import { retainedErrorDiagnostic } from "./failure-details.mjs";
import { normalizeResultEvidence } from "./result-evidence.mjs";
import { statusOutcome } from "./analytics.mjs";
import { findTextFindings } from "./privacy-text.mjs";
import { recordedCalendarInstant, time } from "./time.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { recordedInterval } from "./report-result-output.mjs";

// Everything WIRE can say about each failed call a report measures, worked out once from the frozen record and the
// person's choices. HTML, PDF, Markdown, JSON and the manifest all read these rows; nothing downstream decides again.
const recorded = createRecordedResults();
const NAMES = ["tool", "operation", "outcome", "status", "code", "reason", "startedAt", "duration", "requestId", "coverage"];
const LABELS = { tool: "Tool", operation: "Operation", outcome: "Outcome", status: "Status", code: "Error code", reason: "Reason",
    startedAt: "Started", duration: "Took", requestId: "Request ID", coverage: "Returned entries" };
const STATES = ["recorded", "conflict", "edited", "left-out", "withheld", "not-saved", "not-recorded", "unproven"];
const CHANNELS = ["call", "result"];
const AUTHOR = "Left out by the report's author.";
const row = (name, state, text, value = null, channel) => ({ name, state, value, text, ...(channel ? { channel } : {}) });
const httpStatus = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
const real = code => code != null && code !== "failure";

const missingWording = {
    "not-supplied": ["not-recorded", "The error has no message."],
    "not-retained": ["not-saved", "WIRE didn't save the message."],
    "text-excluded": ["not-saved", "WIRE didn't save the message."],
    "sensitive-excluded": ["withheld", "WIRE withheld the message as sensitive."],
    "size-excluded": ["not-saved", "The message was too long for WIRE to save."],
    "unsupported-format": ["not-saved", "WIRE couldn't read the message."],
};
// A withheld error leaves its entries' statuses and codes, not what else it held, so a missing message is only WIRE's.
const noEntryWording = ["not-saved", "WIRE has no message saved for this entry."];

const copyChannel = channel => channel === "result" ? "result-error" : null;
function reader({ source, errors, messages }) {
    function said(kind, index, entryIndex, channel) {
        const copy = errors.copyOf(source.observationRef, kind, index, entryIndex, copyChannel(channel));
        return !messages ? { state: "left-out", text: "Left out: error messages are turned off in this report." } : copy.omitted ? { state: "left-out", text: AUTHOR }
            : { state: copy.representation === "edited-copy" ? "edited" : "recorded", text: copy.text };
    }
    // A recorded code after the person's choices. An edited one says so wherever it appears.
    function shown(value, index, entryIndex, channel) {
        const { state, text } = errors.code(source.observationRef, value, index, entryIndex, copyChannel(channel));
        return { state, text: state === "left-out" ? AUTHOR : state === "withheld" ? "WIRE withheld the code." : text + (state === "edited" ? " (changed by the report's author)" : "") };
    }
    function reason(recordedError, entryIndex, channel, provenChannel) {
        // With error messages off, one line says so for the whole error; its codes and statuses stay.
        const off = !messages && (recordedError.message || recordedError.details?.some(detail => detail.message));
        const error = off ? { ...recordedError, message: true, details: recordedError.details?.map(({ message: _left, ...detail }) => detail) } : recordedError;
        const parts = [...(error.message ? [said("error-message", 0, entryIndex, channel)] : []),
            ...(error.details ?? []).flatMap((detail, index) => [
                ...(real(detail.code) ? [{ ...shown(detail.code, index + 1, entryIndex, channel), lead: "Detail code: ", code: true }] : []),
                ...(detail.message ? [{ ...said("error-detail", index, entryIndex, channel), lead: "Detail: " }] : [])])];
        const gap = missingWording[error.status], unique = [...new Map(parts.map(part => [(part.lead ?? "") + part.text, part])).values()];
        if (!error.message) {
            const [state, text] = gap && error.status !== "not-supplied" ? gap : entryIndex === null ? missingWording["not-supplied"] : noEntryWording;
            unique.unshift({ state, text });
        } else if (gap && error.status !== "not-supplied") unique.push({ state: gap[0], text: `Part of this error is missing. ${gap[1]}` });
        const state = unique.some(part => part.state === "edited") ? "edited" : unique[0].state;
        const text = unique.map(part => (part.lead ?? "") + part.text + (part.state === "edited" && !part.code ? " (reworded by the report's author, not the recorded wording)" : "")).join("\n");
        return row("reason", state, text, null, provenChannel);
    }
    // Whether codes disagree is a fact about the record, so it's settled before anything is hidden or reworded.
    function code(values, absent) {
        if (!values.length) return absent;
        const read = values.map(value => ({ ...value, ...shown(value.code, 0, value.entryIndex ?? null, value.channel) }));
        const conflict = new Set(read.map(value => String(value.code))).size > 1, same = new Set(read.map(value => value.text)).size === 1;
        if (!conflict && same) return row("code", read[0].state, read[0].text, read[0].state === "recorded" ? read[0].text : null);
        const each = read.map(value => `${value.name}: ${value.text.replace(/\.$/, "")}`).join("; ");
        return row("code", conflict ? "conflict" : "left-out", each + (conflict ? ". The recorded codes differ. Neither replaces the other." : "."));
    }
    return { reason, code };
}

// Every status, with where it was recorded. A disagreement never hides another one, and a detail's status is its own fact.
const detailStatuses = (name, error) => (error?.details ?? []).map((detail, index) => [`${name}, detail ${index + 1}`, detail.statusCode]);
function statusRow(values, details, absent) {
    const known = values.filter(([, value]) => httpStatus(value) !== null), all = [...known, ...details.filter(([, value]) => httpStatus(value) !== null)];
    if (!all.length) return absent;
    const main = [...new Set(known.map(([, value]) => value))], conflict = main.length > 1, value = main.length === 1 ? main[0] : null;
    const text = all.length === 1 && /^Recorded (?:error|status)$/.test(all[0][0]) ? `HTTP ${all[0][1]}` : all.every(item => item[1] === all[0][1]) ? `HTTP ${all[0][1]} (${all.map(([name]) => name.replace(/^./, letter => letter.toLowerCase())).join("; ")})` : all.map(([name, status]) => `${name}: ${status}`).join("; ");
    return row("status", conflict ? "conflict" : "recorded", text + (conflict ? all.length > 2 ? ". None replaces another." : ". Neither replaces the other." : ""), value);
}
// The statuses these calls show, read from their own rows, so what's hidden can't differ from what's shown.
export const failedCallStatuses = calls => (calls ?? []).flatMap(call => [call, ...call.entries]).flatMap(part => part.rows)
    .filter(item => item.name === "status").flatMap(item => item.text.match(/(?<=HTTP |: )\d{3}\b/g) ?? []);
// IDs recorded on one thing: the call, its error or one returned entry. Only a Work IQ error's own ID for the call is known
// to be Work IQ's. Several different ones are all shown; WIRE never picks.
function idRows(hide, ids, state, note) {
    const conflict = ids.length > 1;
    return ids.map(id => id === null ? row("requestId", "not-saved", conflict ? "Another ID recorded in the same place isn't in a form WIRE keeps." : "Recorded in a form WIRE doesn't keep.")
        : hide.matches(id) ? row("requestId", "left-out", AUTHOR)
            : row("requestId", conflict ? "conflict" : state, `${id}. ${note}${conflict ? ` One of ${ids.length} different IDs recorded in the same place; WIRE can't tell which is right.` : ""}`, id));
}
const UNKNOWN_ISSUER = "WIRE can't tell who issued it.";

function entryRows(entry, ids, read, hide) {
    const error = retainedErrorDiagnostic(entry.errorDiagnostic), status = httpStatus(entry.statusCode);
    const statuses = [["Returned status", status], ["Its error", error?.statusCode]], known = new Set(statuses.map(([, value]) => httpStatus(value)).filter(Boolean));
    const codes = [...(real(error?.code) ? [{ name: "Its error", code: error.code }] : []),
        ...(real(entry.errorCode) && String(entry.errorCode) !== String(error?.code) ? [{ name: "The entry", code: entry.errorCode }] : [])];
    // The same rule WIRE counts by: the status decides, and without one a recorded code means it failed.
    const decided = known.size > 1 ? "conflict" : statusOutcome([...known][0], codes.length ? String(codes[0].code) : null);
    const hasError = codes.length > 0 || Boolean(error?.message || error?.details?.length);
    const outcome = decided === "conflict" ? row("outcome", "conflict", "Unclear: its statuses disagree") : decided === "failure" ? row("outcome", "recorded", "Failed", "failed")
        : decided === "success" ? row("outcome", "recorded", hasError ? "Succeeded by its status, but an error was recorded with it" : "Succeeded", "succeeded")
        : row("outcome", "not-recorded", decided === "other" ? "Unclear: its status is neither success nor failure" : "Not recorded");
    const rows = [outcome, statusRow(statuses, detailStatuses("Its error", error), row("status", "not-recorded", "Not recorded"))];
    if (hasError || ["failure", "conflict"].includes(decided)) {
        rows.push(read.code(codes.map(value => ({ ...value, entryIndex: entry.index })), row("code", "not-recorded", "Not recorded")),
            error ? read.reason(error, entry.index) : row("reason", ...noEntryWording));
    }
    const own = ids?.entries.find(value => value.index === entry.index)?.requestIds ?? [], saved = error?.requestId ?? entry.requestId;
    rows.push(...idRows(hide, own, "unproven", `Recorded on this entry; ${UNKNOWN_ISSUER}`));
    if (saved && ![...own, ...ids?.call ?? [], ...ids?.error ?? []].includes(saved)) rows.push(...idRows(hide, [saved], "unproven",
        `Saved with this entry; WIRE can't tell who issued it, or whether it identifies this entry or the whole call.`));
    return rows;
}

function callRows(call, source, { operation, duration, read, hide, timeContext }) {
    const result = normalizeResultEvidence(source.resultEvidence), entries = source.returnedEntries ?? [];
    const own = retainedErrorDiagnostic(source.diagnostic), other = result?.diagnostic ?? null;
    const separate = own && other && JSON.stringify(own) !== JSON.stringify(other);
    const ids = keptRequestIds(source.requestIds), fromResult = error => ["result-error", "mcp-result-text"].includes(error?.source);
    // Named only when the record proves it, never from where it's stored. WIRE keeps a second error only when the call and its
    // result each had one, and envelope request IDs only from the call's own error.
    const owner = (error, proven, name) => fromResult(error) ? "Its result" : proven && error.source !== "native-tool-error" ? name : null;
    const errors = [...(own ? [{ error: own, channel: separate ? "call" : undefined, name: owner(own, other || ids || result?.contentStatus === "not-supplied", "The call") }] : []),
        ...(other && (separate || !fromResult(own)) ? [{ error: other, channel: separate ? "result" : undefined, name: owner(other, own, "Its result") }] : [])]
        .map(value => ({ ...value, status: value.name ? `${value.name}'s error` : "Recorded error" }));
    // With no result, this status can be the one on the call's error response.
    const hadResult = typeof result?.applicationError === "boolean" || result?.contentStatus === "size-excluded" || other || [own, ...entries.map(entry => entry.errorDiagnostic)].some(fromResult);
    const plainStatus = ids ? "The call's error response" : hadResult ? "The tool's result" : "Recorded status";
    const legacy = source.legacyFailure?.version === 1 ? source.legacyFailure : null;
    const entryCodes = entries.map(entry => retainedErrorDiagnostic(entry.errorDiagnostic)?.code ?? entry.errorCode).filter(real).map(String);
    const entryErrors = entries.some(entry => entry.errorDiagnostic || real(entry.errorCode) || entry.statusCode >= 400);
    const unread = errors.map(value => value.error.status).concat(legacy?.messageStatus).find(status => ["sensitive-excluded", "size-excluded", "unsupported-format"].includes(status));
    const codes = errors.filter(value => real(value.error.code)).map(({ error, channel, name }) => ({ name: name ?? "Recorded error", code: error.code, channel }));
    let codeRow = codes.length ? read.code(codes) : real(legacy?.code) ? read.code([{ name: "The call", code: legacy.code }])
        : entryCodes.length ? row("code", "not-recorded", "None recorded for the call itself. Its returned entries have their own.")
            : unread ? row("code", unread === "sensitive-excluded" ? "withheld" : "not-saved", "WIRE has no code for this error.")
                : row("code", "not-recorded", "Not recorded");
    if (!codes.length && codeRow.state === "recorded" && entryCodes.includes(String(legacy.code))) codeRow = row("code", "unproven",
        `${codeRow.text}. WIRE can't tell whether the call recorded this itself or only its returned entries did.`);
    const signal = legacy ? recorded.recordedFailure({ failureEvidence: legacy })?.signalText : null;
    const [state, text] = errors.length ? [] : entryErrors ? ["not-recorded", "None recorded for the call itself. Its returned entries have their own."]
        : missingWording[legacy?.messageStatus] ?? ["not-saved", "WIRE has no message for this failure."];
    const reasons = errors.length ? errors.slice(0, separate ? 2 : 1).map(({ error, channel, name }) => read.reason(error, null, channel, channel && { "The call": "call", "Its result": "result" }[name])) : [row("reason", state, text)];
    if (signal && !errors.some(value => value.error.message) && !entryErrors) reasons[0] = { ...reasons[0], text: `${reasons[0].text} WIRE recognized it as: ${signal}.` };

    const startedAt = recordedCalendarInstant(source.startedAt), known = [...ids?.call ?? [], ...ids?.error ?? []];
    const saved = [...new Set(errors.map(value => value.error.requestId).filter(Boolean))].filter(id => !known.includes(id));
    const requestIds = [...idRows(hide, ids?.call ?? [], "recorded", "Work IQ's own ID for the whole call."),
        ...idRows(hide, (ids?.error ?? []).filter(id => id === null || !ids.call.includes(id)), "unproven", `Recorded inside the call's error; ${UNKNOWN_ISSUER}`),
        ...saved.flatMap(id => idRows(hide, [id], "unproven", `Recorded with this error; ${UNKNOWN_ISSUER}`))];
    if (!requestIds.length) requestIds.push(!ids && unread === "sensitive-excluded" ? row("requestId", "withheld", "WIRE withheld this error as sensitive and didn't keep any request ID from it.")
        : entries.some(entry => entry.errorDiagnostic?.requestId ?? entry.requestId) && !ids ? row("requestId", "unproven", "Not known for the call. WIRE can't tell whether an ID saved with a returned entry is the call's.")
            : ids && result?.contentStatus !== "partial" ? row("requestId", "not-recorded", "None recorded for the call.") : row("requestId", "not-saved", "WIRE has no request ID for this call."));
    const coverage = result?.contentStatus === "partial" ? row("coverage", "not-saved", `Results are partial: ${entries.length} saved, up to an unreadable part. The total entry count is unknown.`)
        : result?.resultCount > entries.length ? row("coverage", "not-saved", `${entries.length} of ${result.resultCount} saved.`) : null;
    return [
        call.tool ? row("tool", "recorded", call.tool, call.tool) : row("tool", "not-recorded", "Not recorded"),
        operation ? row("operation", "recorded", operation, operation) : row("operation", "not-recorded", "No API path was recorded for this call."),
        row("outcome", "recorded", "Failed", "failed"),
        statusRow([["Structured result", result?.statusConflict?.structured], ["Text result", result?.statusConflict?.text], [plainStatus, result?.statusCode], ...errors.map(({ status, error }) => [status, error.statusCode])],
            errors.flatMap(({ status, error }) => detailStatuses(status, error)),
            row("status", "not-recorded", entries.some(entry => httpStatus(entry.statusCode) ?? httpStatus(entry.errorDiagnostic?.statusCode)) ? "None recorded for the call itself. Its returned entries have their own." : "Not recorded")),
        codeRow, ...reasons,
        startedAt ? hide.matches(`${time.formatTime(startedAt, timeContext)} (${startedAt})`) ? row("startedAt", "left-out", AUTHOR)
            : row("startedAt", "recorded", `${time.formatTime(startedAt, timeContext)} (${startedAt})`, startedAt)
            : row("startedAt", source.startedAt ? "not-saved" : "not-recorded", source.startedAt ? "Recorded without a time zone, so WIRE can't give the exact time." : "Not recorded"),
        ...(duration ? [row("duration", "recorded", duration)] : []),
        ...requestIds, ...(coverage ? [coverage] : []),
    ];
}
export function projectFailedCalls(projection, { operations, durations, errors, messages, hide, timeContext }) {
    const calls = projection.facts.calls.flatMap(call => {
        const source = call.completion === "failed" && projection.sources.find(value => value.memberRef === call.ref);
        if (!source || call.source !== "github-copilot") return [];
        const read = reader({ source, errors, messages }), ids = keptRequestIds(source.requestIds);
        return [{ ref: call.ref, scenarioRef: source.scenarioRef,
            rows: callRows(call, source, { operation: operations.get(call.ref), duration: durations.has(call.ref) ? recordedInterval(durations.get(call.ref)) : null, read, hide, timeContext }),
            entries: (source.returnedEntries ?? []).map(entry => ({ index: entry.index, rows: entryRows(entry, ids, read, hide) })) }];
    });
    return calls.length ? validateFailedCalls({ version: 1, errorMessages: messages, calls }) : null;
}

const plain = value => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const shape = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const uuid = value => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export function failedCallRefs(container) {
    return new Set([container.resultFacts, ...Object.values(container.periodComparison?.periods ?? {}).map(side => side.resultFacts)]
        .flatMap(facts => facts?.calls ?? []).filter(call => call.completion === "failed" && call.source === "github-copilot").map(call => call.ref));
}
export const failedCallIds = value => (value?.calls ?? []).flatMap(call => [...call.rows, ...call.entries.flatMap(entry => entry.rows)])
    .filter(item => item.name === "requestId" && item.value).map(item => item.value);

export function validateFailedCalls(value, expected) {
    const require = condition => { if (!condition) throw new TypeError("Invalid frozen failed-call details."); };
    require(shape(value, ["version", "errorMessages", "calls"]) && value.version === 1 && typeof value.errorMessages === "boolean"
        && Array.isArray(value.calls) && value.calls.length > 0);
    function rows(items) {
        require(Array.isArray(items) && items.length > 0 && items.length <= 40);
        for (const item of items) {
            require(shape(item, ["name", "state", "value", "text", ...(Object.hasOwn(item ?? {}, "channel") ? ["channel"] : [])])
                && NAMES.includes(item.name) && STATES.includes(item.state) && typeof item.text === "string" && item.text
                && (item.channel === undefined || CHANNELS.includes(item.channel))
                && (item.value === null || ["string", "number"].includes(typeof item.value)));
            const id = item.name === "requestId" && item.value;
            require(!id || uuid(id) && item.text.startsWith(id));
            require(!findTextFindings(id ? item.text.slice(id.length) : item.text).some(finding => finding.category !== "sensitivity_markings"));
        }
    }
    const seen = new Set();
    for (const call of value.calls) {
        require(shape(call, ["ref", "scenarioRef", "rows", "entries"]) && /^record-[a-f0-9]{32}$/.test(call.ref) && !seen.has(call.ref)
            && /^scenario-[a-f0-9]{16}$/.test(call.scenarioRef) && Array.isArray(call.entries) && call.entries.length <= 100);
        seen.add(call.ref); rows(call.rows);
        for (const entry of call.entries) { require(shape(entry, ["index", "rows"]) && Number.isSafeInteger(entry.index) && entry.index >= 0); rows(entry.rows); }
    }
    require(!expected || expected.size === seen.size && [...seen].every(ref => expected.has(ref)));
    return value;
}

export const failedCallsHash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function inspectFailedCalls(manifest, snapshot) {
    if (manifest.failedCalls === undefined && manifest.failedCallsHash === undefined && snapshot?.failedCalls === undefined) return null;
    const value = validateFailedCalls(manifest.failedCalls, failedCallRefs(manifest));
    if (failedCallsHash(value) !== manifest.failedCallsHash || snapshot && JSON.stringify(snapshot.failedCalls) !== JSON.stringify(value)) {
        throw new TypeError("Failed-call details differ from their saved binding.");
    }
    return value;
}

const escape = value => String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const markdown = value => String(value).replace(/[\\`*_[\]{}|]/g, "\\$&").replace(/[&<>]/g, escape);
const label = item => (item.name === "requestId" && item.state === "recorded" ? "Work IQ request ID" : LABELS[item.name]) + (item.channel === "call" ? " (call)" : item.channel === "result" ? " (result)" : "");
const changed = call => [...call.rows, ...call.entries.flatMap(entry => entry.rows)].some(item => ["edited", "left-out", "withheld"].includes(item.state)
    || /by the report's author/i.test(item.text));
const intro = calls => `${calls.length === 1 ? "This call failed." : `These ${calls.length} calls failed.`} ${calls.some(({ call }) => changed(call)) ? "Recorded details, with changes marked." : "Details are as recorded."} A returned entry's details describe that entry, not the whole call.`;

const entryTitle = entry => `Returned entry ${entry.index + 1}`;
const simple = entry => entry.rows[0].text === "Succeeded";

// Calls keep the number they have under the report's tool results.
function shown(snapshot, refs = snapshot?.resultFacts?.calls.map(call => call.ref) ?? []) {
    const calls = (snapshot?.failedCalls?.calls ?? []).filter(call => refs.includes(call.ref));
    // Reports without prompt text don't always list their interactions, so only those that do get a link.
    const listed = snapshot?.reportPopulation || snapshot?.promptMode !== "none";
    const place = new Map(listed ? snapshot?.records?.map((record, index) => [record.scenarioId, index + 1]) : []);
    return calls.map(call => ({ call, title: `Report call ${refs.indexOf(call.ref) + 1}: ${call.rows[0].text}`, interaction: place.get(call.scenarioRef) }));
}

export const failedCallStyles = `
.failed-calls article{border-top:1px solid var(--rule);padding:.75rem 0;break-inside:avoid}.failed-calls h3{margin:0 0 .35rem}.failed-calls h4{margin:.8rem 0 .2rem}
.failed-calls dl{margin:0}.failed-calls dl>div{display:grid;grid-template-columns:10rem minmax(0,1fr);gap:.2rem 1rem;padding:.2rem 0}
.failed-calls dt{color:var(--muted)}.failed-calls dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}
@media screen and (max-width:520px){.failed-calls dl>div{grid-template-columns:minmax(0,1fr);gap:0}}
`;
export function failedCallsHtml(snapshot, { id = "failed-calls", title = "Failed calls", refs } = {}) {
    const calls = shown(snapshot, refs);
    if (!calls.length) return "";
    const list = rows => `<dl>${rows.map(item => `<div data-fact="${item.name}" data-state="${item.state}"><dt>${escape(label(item))}</dt><dd>${escape(item.text)}</dd></div>`).join("")}</dl>`;
    return `<section id="${id}" class="failed-calls"><h2>${escape(title)}</h2><p>${escape(intro(calls))}</p>${calls.map(({ call, title: name, interaction }) =>
        `<article id="${id}-${escape(call.ref)}"><h3>${escape(name)}</h3>${list(call.rows)}${interaction ? `<p><a href="#${escape(call.scenarioRef)}">Asked in Interaction ${interaction}</a></p>` : ""}${call.entries.map(entry => simple(entry)
            ? `<p>${escape(`${entryTitle(entry)}: ${entry.rows.map(item => item.text).join(", ")}`)}</p>`
            : `<h4>${entryTitle(entry)}</h4>${list(entry.rows)}`).join("")}</article>`).join("")}</section>`;
}
export function failedCallsMarkdown(snapshot, { title = "Failed calls", refs } = {}) {
    const calls = shown(snapshot, refs);
    if (!calls.length) return [];
    const list = rows => rows.map(item => `- **${label(item)}:** ${item.text.split("\n").map(markdown).join("<br>")}`);
    return [`## ${title}`, "", intro(calls), "", ...calls.flatMap(({ call, title: name, interaction }) => [`### ${markdown(name)}`, "", ...list(call.rows), "",
        ...(interaction ? [`[Asked in Interaction ${interaction}](#${call.scenarioRef})`, ""] : []),
        ...call.entries.flatMap(entry => simple(entry) ? [`${entryTitle(entry)}: ${entry.rows.map(item => markdown(item.text)).join(", ")}`, ""]
            : [`#### ${entryTitle(entry)}`, "", ...list(entry.rows), ""])])];
}
