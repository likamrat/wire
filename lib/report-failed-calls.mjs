import { createHash } from "node:crypto";
import { keptRequestIds } from "./history.mjs";
import { retainedErrorDiagnostic } from "./failure-details.mjs";
import { normalizeResultEvidence } from "./result-evidence.mjs";
import { findTextFindings } from "./privacy-text.mjs";
import { recordedCalendarInstant, time } from "./time.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { recordedInterval } from "./report-result-output.mjs";

// Everything WIRE can say about each failed call a report measures, worked out once from the frozen record and the
// person's choices. HTML, PDF, Markdown, JSON and the manifest all read these rows; nothing downstream decides again.
const recorded = createRecordedResults();
const NAMES = ["tool", "operation", "outcome", "status", "code", "reason", "startedAt", "duration", "requestId", "coverage"];
const LABELS = { tool: "Tool", operation: "Operation", outcome: "Outcome", status: "Status", code: "Error code", reason: "Reason",
    startedAt: "Started", duration: "Took", requestId: "Work IQ request ID", coverage: "Returned entries" };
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

function reader({ source, copies, messages, hide }) {
    const copyFor = (kind, index, entryIndex, channel) => copies.find(copy => copy.observationRef === source.observationRef
        && copy.kind === kind && copy.index === index && copy.entryIndex === entryIndex
        && /result error/i.test(copy.label) === (channel === "result"));
    // One recorded text after the person's choices: as recorded, reworded, or left out.
    function said(text, kind, index, entryIndex, channel) {
        const copy = copyFor(kind, index, entryIndex, channel);
        if (copy?.omitted) return { state: "left-out", text: AUTHOR };
        if (copy?.representation === "edited-copy") return { state: "edited", text: copy.text };
        if (kind !== "error-code") return copy ? { state: "recorded", text: copy.text }
            : { state: "left-out", text: "Left out: error messages are turned off in this report." };
        if (hide.matches(String(text))) return { state: "left-out", text: AUTHOR };
        return /^-?[A-Za-z0-9_.-]{1,100}$/.test(text) && !findTextFindings(String(text)).length ? { state: "recorded", text: String(text) }
            : { state: "withheld", text: "WIRE withheld the code." };
    }
    function reason(recordedError, entryIndex, channel) {
        // With error messages off, one line says so for the whole error; its codes and statuses stay.
        const off = !messages && (recordedError.message || recordedError.details?.some(detail => detail.message));
        const error = off ? { ...recordedError, message: true, details: recordedError.details?.map(({ message: _left, ...detail }) => detail) } : recordedError;
        const parts = [...(error.message ? [{ ...said(error.message, "error-message", 0, entryIndex, channel) }] : []),
            ...(error.details ?? []).flatMap((detail, index) => [
                ...(real(detail.code) ? [{ ...said(detail.code, "error-code", index + 1, entryIndex, channel), lead: "Detail code: " }] : []),
                ...(httpStatus(detail.statusCode) ? [{ state: "recorded", text: String(detail.statusCode), lead: "Detail status: " }] : []),
                ...(detail.message ? [{ ...said(detail.message, "error-detail", index, entryIndex, channel), lead: "Detail: " }] : [])])];
        const gap = missingWording[error.status], unique = [...new Map(parts.map(part => [(part.lead ?? "") + part.text, part])).values()];
        if (!error.message) {
            const [state, text] = gap ?? missingWording["not-supplied"];
            unique.unshift({ state, text });
        } else if (gap && error.status !== "not-supplied") unique.push({ state: gap[0], text: `Part of this error is missing. ${gap[1]}` });
        const state = unique.some(part => part.state === "edited") ? "edited" : unique[0].state;
        const text = unique.map(part => (part.lead ?? "") + part.text + (part.state === "edited" ? " (reworded by the report's author, not the recorded wording)" : "")).join("\n");
        return row("reason", state, text, null, channel);
    }
    function code(values, absent) {
        const shown = values.map(value => ({ ...value, ...said(value.code, "error-code", 0, value.entryIndex ?? null, value.channel) }));
        if (!shown.length) return absent;
        const texts = [...new Set(shown.map(value => value.text))];
        if (texts.length === 1) return row("code", shown[0].state, texts[0] + (shown[0].state === "edited" ? " (changed by the report's author)" : ""),
            shown[0].state === "recorded" ? texts[0] : null);
        return row("code", "conflict", shown.map(value => `${value.name}: ${value.text}`).join("; ") + ". Neither replaces the other.");
    }
    return { reason, code };
}

const idRow = (hide, value, state, note) => hide.matches(value) ? row("requestId", "left-out", AUTHOR) : row("requestId", state, `${value}. ${note}`, value);

function statusRow(values, absent) {
    const known = values.filter(([, value]) => httpStatus(value) !== null), unique = [...new Set(known.map(([, value]) => value))];
    if (!unique.length) return absent;
    return unique.length === 1 ? row("status", "recorded", `HTTP ${unique[0]}`, unique[0])
        : row("status", "conflict", known.map(([name, value]) => `${name}: ${value}`).join("; ") + ". Neither replaces the other.");
}

function entryRows(entry, ids, read, hide) {
    const error = retainedErrorDiagnostic(entry.errorDiagnostic), status = httpStatus(entry.statusCode);
    const statuses = [["Returned status", status], ["Its error", error?.statusCode]];
    const conflict = new Set(statuses.map(([, value]) => httpStatus(value)).filter(Boolean)).size > 1;
    const failed = status >= 400 || httpStatus(error?.statusCode) >= 400 || real(entry.errorCode) || error && error.status !== "not-supplied";
    const outcome = conflict ? row("outcome", "conflict", "Unclear: its statuses disagree") : failed ? row("outcome", "recorded", "Failed", "failed")
        : status >= 200 && status < 300 ? row("outcome", "recorded", "Succeeded", "succeeded") : row("outcome", "not-recorded", "Not recorded");
    const rows = [outcome, statusRow(statuses, row("status", "not-recorded", "Not recorded"))];
    if (failed || conflict) {
        const codes = [...(real(error?.code) ? [{ name: "Its error", code: error.code }] : []),
            ...(real(entry.errorCode) && String(entry.errorCode) !== String(error?.code) ? [{ name: "The entry", code: entry.errorCode }] : [])];
        rows.push(read.code(codes.map(value => ({ ...value, entryIndex: entry.index })), row("code", "not-recorded", "Not recorded")),
            error ? read.reason(error, entry.index) : row("reason", "not-saved", "WIRE has no message for this entry."));
    }
    const own = ids?.entries.find(value => value.index === entry.index)?.requestId, saved = error?.requestId ?? entry.requestId;
    if (own) rows.push(idRow(hide, own, "recorded", "Recorded on this entry."));
    if (saved && saved !== own && saved !== ids?.call) rows.push(idRow(hide, saved, "unproven",
        "Saved with this entry. WIRE didn't save whether it identifies this entry or the whole call."));
    return rows;
}

function callRows(call, source, { operation, duration, read, hide, timeContext }) {
    const result = normalizeResultEvidence(source.resultEvidence), entries = source.returnedEntries ?? [];
    const own = retainedErrorDiagnostic(source.diagnostic), other = result?.diagnostic ?? null;
    const separate = own && other && JSON.stringify(own) !== JSON.stringify(other);
    const errors = [...(own ? [{ error: own, channel: separate ? "call" : undefined, name: "The call" }] : []),
        ...(other && (!own || separate) ? [{ error: other, channel: separate ? "result" : undefined, name: "Its result" }] : [])];
    const legacy = source.legacyFailure?.version === 1 ? source.legacyFailure : null;
    const entryCodes = entries.map(entry => retainedErrorDiagnostic(entry.errorDiagnostic)?.code ?? entry.errorCode).filter(real).map(String);
    const entryErrors = entries.some(entry => entry.errorDiagnostic || real(entry.errorCode) || entry.statusCode >= 400);
    const unread = errors.map(value => value.error.status).concat(legacy?.messageStatus).find(status => ["sensitive-excluded", "size-excluded", "unsupported-format"].includes(status));
    const codes = errors.filter(value => real(value.error.code)).map(({ error, channel, name }) => ({ name, code: error.code, channel: channel === "result" ? channel : undefined }));
    const codeRow = codes.length ? read.code(codes) : real(legacy?.code) ? entryCodes.includes(String(legacy.code))
        ? row("code", "unproven", hide.matches(String(legacy.code)) ? AUTHOR : `${legacy.code}. WIRE can't tell whether the call recorded this itself or only its returned entries did.`)
        : read.code([{ name: "The call", code: legacy.code }])
        : entryCodes.length ? row("code", "not-recorded", "None recorded for the call itself. Its returned entries have their own.")
            : unread ? row("code", unread === "sensitive-excluded" ? "withheld" : "not-saved", "WIRE has no code for this error.")
                : row("code", "not-recorded", "Not recorded");
    const signal = legacy ? recorded.recordedFailure({ failureEvidence: legacy })?.signalText : null;
    const [state, text] = errors.length ? [] : entryErrors ? ["not-recorded", "None recorded for the call itself. Its returned entries have their own."]
        : missingWording[legacy?.messageStatus] ?? ["not-saved", "WIRE has no message for this failure."];
    const reasons = errors.length ? errors.map(({ error, channel }) => read.reason(error, null, channel)) : [row("reason", state, text)];
    if (signal && !errors.some(value => value.error.message) && !entryErrors) reasons[0] = { ...reasons[0], text: `${reasons[0].text} WIRE recognized it as: ${signal}.` };

    const startedAt = recordedCalendarInstant(source.startedAt);
    const ids = keptRequestIds(source.requestIds), saved = [...new Set(errors.map(value => value.error.requestId).filter(Boolean))].filter(id => id !== ids?.call);
    const entryIds = entries.some(entry => (entry.errorDiagnostic?.requestId ?? entry.requestId) && !ids);
    const requestIds = [...(ids?.call ? [idRow(hide, ids.call, "recorded", "Recorded for the whole call.")] : []),
        ...saved.map(id => idRow(hide, id, "unproven", "Saved with the call's error. WIRE didn't save whether it identifies the whole call."))];
    if (!requestIds.length) requestIds.push(!ids && unread === "sensitive-excluded" ? row("requestId", "withheld", "WIRE withheld this error as sensitive and didn't keep any request ID from it.") : entryIds ? row("requestId", "unproven", "Not known for the call. WIRE can't tell whether an ID saved with a returned entry is the call's.")
        : ids && result?.contentStatus !== "partial" ? row("requestId", "not-recorded", "None recorded for the call.") : row("requestId", "not-saved", "WIRE has no request ID for this call."));
    const coverage = result?.contentStatus === "partial" ? row("coverage", "not-saved", `Results are partial: ${entries.length} saved, up to an unreadable part. The total entry count is unknown.`)
        : result?.resultCount > entries.length ? row("coverage", "not-saved", `${entries.length} of ${result.resultCount} saved.`) : null;
    return [
        call.tool ? row("tool", "recorded", call.tool, call.tool) : row("tool", "not-recorded", "Not recorded"),
        operation ? row("operation", "recorded", operation, operation) : row("operation", "not-recorded", "No API path was recorded for this call."),
        row("outcome", "recorded", "Failed", "failed"),
        result?.statusConflict ? row("status", "conflict", `Structured result: ${result.statusConflict.structured}; text result: ${result.statusConflict.text}. Neither replaces the other.`)
            : statusRow([["The tool", result?.statusCode], ...errors.map(value => [value.name === "The call" ? "The call's error" : "The result's error", value.error.statusCode])],
                row("status", "not-recorded", entries.some(entry => httpStatus(entry.statusCode)) ? "None recorded for the call itself. Its returned entries have their own." : "Not recorded")),
        codeRow, ...reasons,
        startedAt ? row("startedAt", "recorded", `${time.formatTime(startedAt, timeContext)} (${startedAt})`, startedAt)
            : row("startedAt", source.startedAt ? "not-saved" : "not-recorded", source.startedAt ? "Recorded without a time zone, so WIRE can't give the exact time." : "Not recorded"),
        ...(duration ? [row("duration", "recorded", duration)] : []),
        ...requestIds, ...(coverage ? [coverage] : []),
    ];
}

export function projectFailedCalls(projection, { operations, durations, resultText, messages, hide, timeContext }) {
    const copies = resultText?.copies ?? [];
    const calls = projection.facts.calls.flatMap(call => {
        const source = call.completion === "failed" && projection.sources.find(value => value.memberRef === call.ref);
        if (!source || call.source !== "github-copilot") return [];
        const read = reader({ source, copies, messages, hide }), ids = keptRequestIds(source.requestIds);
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
const label = item => LABELS[item.name] + (item.channel === "call" ? " (call)" : item.channel === "result" ? " (result)" : "");
const intro = count => `${count === 1 ? "This call failed. Its" : `These ${count} calls failed. Their`} details are as recorded. A returned entry's details describe that entry, not the whole call.`;

const entryTitle = entry => `Returned entry ${entry.index + 1}`;
const simple = entry => entry.rows[0].value === "succeeded";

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
    return `<section id="${id}" class="failed-calls"><h2>${escape(title)}</h2><p>${escape(intro(calls.length))}</p>${calls.map(({ call, title: name, interaction }) =>
        `<article id="${id}-${escape(call.ref)}"><h3>${escape(name)}</h3>${list(call.rows)}${interaction ? `<p><a href="#${escape(call.scenarioRef)}">Asked in Interaction ${interaction}</a></p>` : ""}${call.entries.map(entry => simple(entry)
            ? `<p>${escape(`${entryTitle(entry)}: ${entry.rows.map(item => item.text).join(", ")}`)}</p>`
            : `<h4>${entryTitle(entry)}</h4>${list(entry.rows)}`).join("")}</article>`).join("")}</section>`;
}
export function failedCallsMarkdown(snapshot, { title = "Failed calls", refs } = {}) {
    const calls = shown(snapshot, refs);
    if (!calls.length) return [];
    const list = rows => rows.map(item => `- **${label(item)}:** ${item.text.split("\n").map(markdown).join("<br>")}`);
    return [`## ${title}`, "", intro(calls.length), "", ...calls.flatMap(({ call, title: name, interaction }) => [`### ${markdown(name)}`, "", ...list(call.rows), "",
        ...(interaction ? [`[Asked in Interaction ${interaction}](#${call.scenarioRef})`, ""] : []),
        ...call.entries.flatMap(entry => simple(entry) ? [`${entryTitle(entry)}: ${entry.rows.map(item => markdown(item.text)).join(", ")}`, ""]
            : [`#### ${entryTitle(entry)}`, "", ...list(entry.rows), ""])])];
}
