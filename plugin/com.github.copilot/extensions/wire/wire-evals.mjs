// Work IQ eval-case discovery for the WIRE agent's wire-evals skill.
// evalAnalysis groups WIRE's problem calls into patterns from one snapshot; WIRE's own facts and outcomes are
// copied, never reinterpreted. evalSummary keeps the default answer small enough to read inline and gives full
// detail only for the patterns asked for. Eval cases are written by the agent as generalized scenarios;
// checkEvalCases lists every problem in one go, fillEvidence copies WIRE's facts into them from pattern ids,
// verbatimCases refuses any that repeat a user's prompt word for word, and renderEvalCases makes the Markdown file.
import { denial, inRoomOf, NO_EFFORT, plain, pointed, reasoned } from "./wire-entry-errors.mjs";
import { safeView, views } from "./wire-views.mjs";
import { ADVICE, callTiming, dayLabel, entriesOf, groupAdvice, labelOf, missingText, periodLabel, groupWords, repeatReading, repeatRisk, saidOf, spanEnds, WORDS } from "./wire-guidance.mjs";

export const EVAL_SCHEMA = "wire.eval-cases";
export const REASK_MINUTES = 30;
const EMPTY = new Set(["recorded-empty", "explicit-null"]);
// Writes and actions often answer with no body by design, so an empty result from them isn't a problem.
const WRITES = /(?:^|-)(?:create_entity|update_entity|delete_entity|do_action)$/;
const PROBLEM = { failure: "failed", unknown: "no-result", partial: "incomplete", transport: "incomplete" };
const CLASSES = ["failed-call", "timeout", "no-result", "incomplete", "retried-after-failure", "empty-or-wrong-answer"];
const SEVERITIES = ["high", "medium", "low"];
const GRADERS = ["code", "model", "human"];
const MAX_DETAILS = 5;
const MAX_ROWS = 5;
// Failed calls listed one by one with when each was tried again; the rest are counted.
const EACH_CAP = 10;
// How long after a failure its first repeat started, in full to the nearest second: "45 s", "12 min", "3 h 5 min 20 s", "5 days 23 h 30 min".
function gapText(gap) {
    if (!Number.isFinite(gap) || gap < 0) return null;
    if (gap < 1000) return `${gap} ms`;
    const s = Math.round(gap / 1000), hours = Math.floor(s / 3600), days = hours < 48 ? 0 : Math.floor(hours / 24);
    return [[days, "days"], [hours - days * 24, "h"], [Math.floor(s / 60) % 60, "min"], [s % 60, "s"]].filter(([n]) => n).map(([n, unit]) => `${n} ${unit}`).join(" ");
}
// The save offer an eval answer ends with, word for word, so it reads the same in every chat and the completion check can find it.
export const SAVE_OFFER_LINE = "To keep these cases, say \"Save the eval cases\" and I'll write them to a Markdown file in Documents\\WIRE eval cases. Nothing is saved in WIRE.";
// The words a chart or a list shows for each kind of problem, instead of WIRE's internal keys.
const KIND_LABELS = {
    failed: "Failed calls", "completed-empty": "Empty read results", "empty-or-missing": "Empty or missing results",
    timeout: "Timed out", access: "Access refused", "sign-in": "Sign-in needed", unavailable: "Service unavailable", "too-large": "Too large",
    throttled: "Throttled", "not-found": "Not found", invalid: "Invalid request", service: "Service error", delivery: "Not delivered",
    unknown: "Other recorded error", "not-recorded": "No reason recorded", unclassified: "Unclassified error",
    "no-result": "No result recorded", partial: "Partly completed", transport: "Connection failed", "recorded-empty": "Empty result",
    "explicit-null": "Empty result", "zero-results": "No items returned",
};
export const kindLabel = kind => KIND_LABELS[kind] ?? kind;

const ms = value => Date.parse(value ?? "");
const median = list => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };
const percent = (part, whole) => whole ? Math.round(part / whole * 1000) / 10 : null;
const unit = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const tally = values => values.reduce((all, value) => ({ ...all, [value]: (all[value] ?? 0) + 1 }), {});
const phraseOf = (part, whole, word) => `${percent(part, whole)}% (${part} of ${unit(whole, word)})`;
// WIRE names a service it couldn't attribute "Unknown"; a case says that plainly instead of naming a service.
const serviceOf = name => !name || name === "Unknown" ? null : name;

// The service's own error codes WIRE recorded for a call (never Copilot's generic "failure" marker).
const codesOf = call => (call.failure?.codes ?? [call.failure?.code]).filter(code => code && code !== "failure");
// What a pattern recorded when WIRE has no reason for it: nothing supplied, or text WIRE didn't keep.
const NO_REASON = new Set([null, "text-excluded", "sensitive-excluded", "size-excluded", "unsupported-format", "unqualified"].map(missingText));
// The error in the service's own words with whose they are, beside the text a saved case keeps.
const SAID = Symbol("what these calls recorded, as an answer says it");
const ENTRIES = Symbol("what these calls' returned entries add");
const answered = (reason, otherwise) => [reason?.[SAID] ?? (reason?.[ENTRIES]?.quote ? null : otherwise), reason?.[ENTRIES]?.quote, ...(reason?.[ENTRIES]?.gaps ?? [])].filter(Boolean).join("; ") || null;
const NO_REASON_SAID = Symbol("that WIRE has no reason, as a pattern's criteria say it");
// What a call's recorded reason is, in words a case can quote as is: the message word for word, or its code with a plain
// note on the message: none supplied, or why WIRE didn't keep it.
function recordedText(call, calls = []) {
    if (call.failure?.message) return call.failure.message;
    const codes = codesOf(call);
    const parts = [codes.length && `code ${codes.join(", ")}`, call.httpStatus && `HTTP ${call.httpStatus}`,
        // A status only a returned entry recorded, said as that (as WIRE's failure list says it).
        ...(call.failure?.returnedStatuses ?? []).filter(status => status !== call.httpStatus).map(status => `a returned entry with HTTP ${status}`),
        call.failure?.signal && `signal ${call.failure.signal}`].filter(Boolean);
    return `${parts.length ? `${parts.join(", ")}; ` : ""}${denial(missingText(call.failure?.messageStatus), calls)}`;
}

// The most specific thing WIRE recorded about a failure, in a few words: an MCP error code, an HTTP status (recorded,
// or read from the message and said so), a specific error code, or whether there was a message at all. Patterns are
// split on it, so failures WIRE puts in one kind but recorded differently (MCP error 1004 after a long wait, an HTTP 503
// that mentions a timeout) never share a case.
function recordedAs(call, mcpError) {
    if (mcpError) return `MCP error ${mcpError}`;
    if (call.httpStatus) return `HTTP ${call.httpStatus}`;
    const inMessage = /\bHTTP (\d{3})\b/.exec(call.failure?.message ?? "")?.[1];
    if (inMessage) return `HTTP ${inMessage} in the message`;
    if (codesOf(call).length) return `code ${codesOf(call).join(", ")}`;
    if (call.failure?.signal) return `signal ${call.failure.signal}`;
    return call.failure?.message ? "message only" : missingText(call.failure?.messageStatus);
}

// The problem a call shows, by WIRE's recorded outcome and, for a failure, WIRE's own failure kind.
function problemOf(call, raw, fact) {
    if (PROBLEM[call.outcome]) {
        const problemClass = PROBLEM[call.outcome];
        return { problemClass, kind: problemClass === "failed" ? fact?.kind ?? "unclassified" : problemClass === "no-result" ? "no-result" : call.outcome };
    }
    const result = raw?.resultEvidence;
    if (call.outcome === "success" && !WRITES.test(call.tool ?? "") && (EMPTY.has(result?.contentStatus) || result?.resultCount === 0)) {
        return { problemClass: "completed-empty", kind: result.resultCount === 0 ? "zero-results" : result.contentStatus };
    }
    return null;
}

/**
 * Every pattern of problem calls in one WIRE snapshot for a period, ranked, with ids that stay the same for that
 * period whatever is later filtered. `calls` are the projected calls (wire-evidence's projectCall). `after` is a second read from the day
 * after the period through today (a past period only): it can only show that a failed call was tried again later in the same chat,
 * and never adds a call, pattern or count to the period.
 */
export function evalAnalysis({ snapshot, calls, hidden, timeZone, locale, duration = ms => `${Math.round(ms / 1000)} s`, request = () => null, years = false, after = null, comparison }) {
    const yearOf = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" });
    const callYears = new Set(calls.map(call => call.startedAt).filter(value => !Number.isNaN(ms(value))).map(value => yearOf.format(new Date(value))));
    // Call times name their year in a year-long period (`years`) or when the calls listed fall in more than one year.
    const format = new Intl.DateTimeFormat(locale, { timeZone, ...((years || callYears.size > 1) && { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    const local = value => Number.isNaN(ms(value)) ? null : format.format(new Date(value));
    const day = value => dayFormat.format(new Date(value));
    // The days a pattern's calls fall on, with their years in a period of a year or more (`years`) or across a new year.
    const days = (first, last) => first === last ? dayLabel(first, years) : spanEnds(first, last, years).join(" to ");
    const scenarios = (snapshot.scenarios ?? []).filter(scenario => !hidden.has(scenario.scenarioId));
    const byId = new Map(scenarios.map(scenario => [scenario.scenarioId, scenario]));
    const rawCall = new Map(), factOf = new Map();
    for (const scenario of scenarios) {
        for (const call of scenario.toolCalls ?? []) if (call.toolCallId) rawCall.set(`${scenario.scenarioId}\n${call.toolCallId}`, call);
        for (const fact of scenario.failureFacts?.failures ?? []) {
            for (const id of [fact.toolCallIds].flat()) factOf.set(`${scenario.scenarioId}\n${id}`, fact);
        }
    }
    const rows = new Map((snapshot.analytics?.calls ?? []).map(row => [`${row.scenarioId}\n${row.toolCallId}`, row]));
    const visible = calls.filter(call => byId.has(call.interactionId));
    const chatOf = call => rows.get(`${call.interactionId}\n${call.toolCallId}`)?.sourceSessionId ?? byId.get(call.interactionId)?.sourceSessionId ?? null;
    // The operations a batched call named (its own operation unrecorded), as WIRE recorded them.
    const targetsOf = call => rows.get(`${call.interactionId}\n${call.toolCallId}`)?.targets ?? [];
    const startOf = scenario => ms(scenario?.userPrompt?.sourceTimestamp);

    // Requests per chat in time order, for "did the user write again soon after?".
    const chats = new Map();
    for (const scenario of scenarios) {
        if (!scenario.sourceSessionId) continue;
        chats.set(scenario.sourceSessionId, [...(chats.get(scenario.sourceSessionId) ?? []), scenario]);
    }
    for (const list of chats.values()) list.sort((a, b) =>
        (Number.isFinite(startOf(a)) ? startOf(a) : Infinity) - (Number.isFinite(startOf(b)) ? startOf(b) : Infinity));
    const human = prompt => prompt?.provenance !== "ui-action" && (prompt?.authorship === undefined
        ? prompt?.provenance === "human-authored" : prompt.authorship?.actor === "user");
    const callsInChat = new Map();
    for (const call of visible) {
        const chat = chatOf(call);
        if (chat) callsInChat.set(chat, [...(callsInChat.get(chat) ?? []), call]);
    }
    // "Tried again" is any later repeat in the same chat, even days later: calls after a past period, visible ones only, each once.
    const afterPeriodInChat = new Map();
    if (after) {
        const seen = new Set(visible.map(call => `${call.interactionId}\n${call.toolCallId}`));
        const laterScenarios = new Map((after.snapshot?.scenarios ?? []).filter(scenario => !after.hidden?.has(scenario.scenarioId)).map(scenario => [scenario.scenarioId, scenario]));
        const laterRows = new Map((after.snapshot?.analytics?.calls ?? []).map(row => [`${row.scenarioId}\n${row.toolCallId}`, row]));
        for (const call of after.calls ?? []) {
            const key = `${call.interactionId}\n${call.toolCallId}`;
            if (seen.has(key) || !laterScenarios.has(call.interactionId)) continue;
            seen.add(key);
            const chat = laterRows.get(key)?.sourceSessionId ?? laterScenarios.get(call.interactionId)?.sourceSessionId ?? null;
            if (chat) afterPeriodInChat.set(chat, [...(afterPeriodInChat.get(chat) ?? []), { ...call, rowId: laterRows.get(key)?.id, targets: laterRows.get(key)?.targets ?? [], afterPeriod: true }]);
        }
    }

    const toolOnly = (tool, op) => !op && ["workiq-ask", "workiq-retrieve", "workiq-search_paths", "workiq-list_agents"].includes(tool);
    function operationMatch(tool, op, candidate) {
        if (toolOnly(tool, op)) return true;
        if (!op?.startsWith("/")) return null;
        const targets = candidate.afterPeriod ? candidate.targets : targetsOf(candidate);
        if (candidate.operation === op || targets.some(target => target?.path === op)) return true;
        return !candidate.operation?.startsWith("/") && (!targets.length || targets.some(target => !target?.path?.startsWith("/"))) ? null : false;
    }

    // Group history starts at the first failure and may extend beyond this read. Only visible rows, in the requested period and
    // (for a past period) after it through today, can establish what followed each individual failure.
    function afterFailedCall(call, timed, compare) {
        const chat = chatOf(call), start = ms(call.startedAt);
        const missingOperation = !call.operation && call.tool && !toolOnly(call.tool, call.operation);
        if (!chat || !call.tool || !Number.isFinite(start) || !(toolOnly(call.tool, call.operation) || call.operation?.startsWith("/")))
            return { repeated: null, completed: null, first: null, ...(missingOperation && { missingOperation: true }) };
        let firstAt = Infinity, uncertainAt = Infinity, first = null, completed = false, uncertainCompletion = false, firstCall = null;
        let firstTied = false, successAt = Infinity, successCall = null, successTied = false, possibleSuccessAt = Infinity;
        // The end that every match with that start shares; not a number once one has another end or none.
        let firstEnd = NaN, successEnd = NaN;
        for (const candidate of [...callsInChat.get(chat) ?? [], ...afterPeriodInChat.get(chat) ?? []]) {
            if (candidate === call || candidate.tool !== call.tool || candidate.source !== call.source) continue;
            const at = ms(candidate.startedAt);
            if (at < start) continue;
            const match = operationMatch(call.tool, call.operation, candidate);
            if (match === false) continue;
            const outcome = candidate.outcome === "success" ? true : candidate.outcome === "failure" ? false : null, end = ms(candidate.completedAt);
            const uncertainMatch = !match || !Number.isFinite(at) || at === start;
            // The first match can be a known failure while the earliest successful start is still uncertain.
            if (timed && outcome !== false && (uncertainMatch || outcome === null))
                possibleSuccessAt = Math.min(possibleSuccessAt, Number.isFinite(at) ? at : start);
            if (uncertainMatch) {
                uncertainAt = Math.min(uncertainAt, Number.isFinite(at) ? at : start);
                uncertainCompletion ||= outcome !== false;
                continue;
            }
            if (at < firstAt) { firstAt = at; first = outcome; firstCall = candidate; firstTied = false; firstEnd = end; }
            else if (at === firstAt) { first = null; firstTied = true; if (end !== firstEnd) firstEnd = NaN; }
            if (timed && outcome === true) {
                if (at < successAt) { successAt = at; successCall = candidate; successTied = false; successEnd = end; }
                else if (at === successAt) { successTied = true; if (end !== successEnd) successEnd = NaN; }
            }
            completed ||= outcome === true;
            uncertainCompletion ||= outcome === null;
        }
        // Bind WIRE's comparison to the actual visible first row. A time, outcome or example alone isn't an identity.
        const rowOf = item => rows.get(`${item.interactionId}\n${item.toolCallId}`);
        const match = compare && comparison?.(rowOf(call));
        // A date-filtered read cannot count an undated call. It can still
        // prevent us from identifying the first or ruling out a later match.
        if (match?.undated) { uncertainAt = start; uncertainCompletion = true; }
        const unclear = compare && firstCall && (match?.unclear || firstTied || firstAt >= uncertainAt);
        const verified = match && firstCall && !unclear && call.source && call.toolCallId && firstCall.toolCallId
            && match.scenarioId === call.interactionId && match.peerScenarioId === firstCall.interactionId
            && match.startedAt === call.startedAt && match.peerId && match.peerId === (firstCall.afterPeriod ? firstCall.rowId : rowOf(firstCall)?.id)
            && match.peerStartedAt === firstCall.startedAt && match.outcome === firstCall.outcome
            && (call.operation ? ["same", "different", "unknown"].includes(match.path) : match.path === null)
            && (match.order === "unknown" || ["before", "after", "at"].includes(match.order) && ms(match.end) === ms(call.completedAt));
        return { repeated: Number.isFinite(firstAt) ? true : Number.isFinite(uncertainAt) ? null : false,
            completed: completed ? true : uncertainCompletion ? null : false, first: !unclear && firstAt < uncertainAt ? first : null,
            ...(compare && firstCall && { comparison: verified ? { path: match.path, order: match.order } : null }),
            // When the first confirmed repeat started, and whether that was after the period asked about.
            ...(firstCall && { firstRepeat: { startedAt: firstCall.startedAt, started: timed ? firstCall.started : local(firstCall.startedAt), afterPeriod: Boolean(firstCall.afterPeriod), ...(unclear && { unclear: true }) } }),
            ...(timed && firstCall && { firstCall, firstTied, firstEnd, successCall, successTied, successEnd, successOrderUnknown: Boolean(successCall) && possibleSuccessAt <= successAt }) };
    }

    function afterward(problemCalls) {
        const byInteraction = new Map();
        for (const call of problemCalls) byInteraction.set(call.interactionId, [...(byInteraction.get(call.interactionId) ?? []), call]);
        let followUp = 0, nextSoon = 0, orderUnknown = 0, laterHuman = 0, retried = 0, completed = 0, both = 0, unresolved = 0;
        const askedAgain = [];
        for (const [id, own] of byInteraction) {
            const scenario = byId.get(id);
            const first = Math.min(...own.map(call => ms(call.startedAt)).filter(Number.isFinite));
            const last = Math.max(...own.map(call => ms(call.startedAt)).filter(Number.isFinite));
            const wrote = Number.isFinite(first) && (scenario.followUpPrompts ?? []).some(prompt => prompt.requestRelation === "same-request" && human(prompt) && ms(prompt.sourceTimestamp) > first);
            if (wrote) { followUp++; askedAgain.push(own[0]); }
            const list = chats.get(scenario.sourceSessionId) ?? [];
            const index = list.indexOf(scenario), next = list[index + 1];
            const soon = item => item !== scenario && human(item.userPrompt) && startOf(item) > last && startOf(item) - last <= REASK_MINUTES * 60000;
            // An undated prompt can fall anywhere; tied timestamps do not order their senders.
            if (!Number.isFinite(startOf(list.at(-1))) || !Number.isFinite(last) || startOf(scenario) > last
                || startOf(list[index - 1]) === startOf(scenario) || startOf(scenario) === startOf(next)
                || startOf(next) === startOf(list[index + 2])) {
                orderUnknown++;
                if (list.some(soon)) laterHuman++;
            } else if (next && soon(next)) nextSoon++;
            // The same tool and operation called again in the chat after this interaction's problem with it. For a failed call, WIRE's own fact
            // for that failure (laterInChat, counted from its first failed call, its own repeats included), so this agrees with every other
            // answer about that failure; for other problems (no result, incomplete, empty read), counted here from the target's first problem
            // call. A batched call that named the operation counts as a call to it.
            const firstOf = new Map();
            for (const call of own) { const key = `${call.tool}\n${call.operation}`, at = ms(call.startedAt); if (Number.isFinite(at) && !(firstOf.get(key) <= at)) firstOf.set(key, at); }
            let again = false, done = false, unknown = false;
            for (const [key, at] of firstOf) {
                const [tool, operation] = key.split("\n"), op = operation === "null" || operation === "undefined" ? null : operation;
                const facts = hidden.size ? [] : (scenario.failureFacts?.failures ?? []).filter(fact => fact.tool === tool && (fact.operation ?? null) === op
                    && own.some(call => fact.toolCallIds?.includes(call.toolCallId)));
                unknown ||= facts.some(fact => fact.laterOperationUnknown);
                if ((op || toolOnly(tool, op)) && facts.some(fact => fact.laterInChat)) {
                    again ||= facts.some(fact => fact.laterInChat?.confirmed || fact.laterInChat?.calls > 0);
                    done ||= facts.some(fact => fact.laterInChat?.completionConfirmed || fact.laterInChat?.completed > 0);
                    continue;
                }
                const candidates = [...callsInChat.get(chatOf(own[0])) ?? [], ...afterPeriodInChat.get(chatOf(own[0])) ?? []].filter(call => call.tool === tool && ms(call.startedAt) > at);
                unknown ||= candidates.some(call => operationMatch(tool, op, call) === null);
                const later = candidates.filter(call => operationMatch(tool, op, call));
                again ||= later.length > 0;
                done ||= later.some(call => call.outcome === "success");
            }
            if (again) retried++;
            if (done) completed++;
            if (wrote && done) both++;
            if (unknown) unresolved++;
        }
        const interactions = byInteraction.size;
        const share = count => ({ interactions: count, of: interactions, phrase: phraseOf(count, interactions, "interaction") });
        // Not enumerable: the per-interaction list goes with the counts without being read as one of them.
        const matches = count => ({ ...share(count), ...(unresolved && { unresolved }) });
        const nextRequestSoon = { ...share(nextSoon), ...(orderUnknown && { unresolved: orderUnknown, laterHuman }) };
        return Object.defineProperties({ followUpInRequest: share(followUp), nextRequestSoon, sameCallLater: matches(retried), sameCallCompletedLater: matches(completed) },
            { askedAgain: { value: askedAgain }, both: { value: both } });
    }
    // What happened after one pattern's calls, in words without a second rate: the pattern's own phrase is its one measure.
    function afterwardText(counts) {
        // The pattern's own counts, never vague: "in 66.7% (2 of 3) of interactions"; nothing to count with one interaction.
        const how = ({ interactions, of, unresolved }) => !interactions ? null : of === 1 ? "" : ` in ${unresolved ? "at least " : ""}${ofInteractions(interactions, of)} of interactions`;
        const facts = [
            how(counts.followUpInRequest) !== null && `you wrote again in the same request${how(counts.followUpInRequest)}`,
            how(counts.nextRequestSoon) !== null && `your next request came within ${REASK_MINUTES} minutes${how(counts.nextRequestSoon)}`,
            counts.nextRequestSoon.unresolved && (counts.nextRequestSoon.laterHuman
                ? `you sent another request within ${REASK_MINUTES} minutes, but WIRE can't tell whether it was next`
                : "WIRE can't tell which request came next"),
            counts.sameCallLater.unresolved ? `${counts.sameCallLater.interactions ? `at least one later call to the same operation ${counts.sameCallCompletedLater.interactions ? "completed" : "was recorded"}; ` : ""}WIRE can't tell whether every later call used the same operation because a path is missing`
            : how(counts.sameCallCompletedLater) !== null ? `a later call to the same tool and operation completed${how(counts.sameCallCompletedLater)}`
                : how(counts.sameCallLater) !== null ? `the same tool and operation was called again later${how(counts.sameCallLater)}, but no later completion was confirmed` : null,
        ].filter(Boolean);
        // No lead word of its own ("Afterwards, …"): a case that labels the line would say it twice.
        const said = facts.join("; ");
        return facts.length ? `${said[0].toUpperCase()}${said.slice(1)}.` : "No qualifying follow-up or repeated operation confirmed.";
    }

    const items = visible.map(call => {
        const key = `${call.interactionId}\n${call.toolCallId}`;
        const fact = factOf.get(key);
        const problem = problemOf(call, rawCall.get(key), fact);
        return problem && { call, ...problem, mcpError: fact?.mcpError ?? null, recordedAs: problem.problemClass === "failed" ? recordedAs(call, fact?.mcpError) : null,
            author: rows.get(key)?.promptAuthor ?? "unknown" };
    }).filter(Boolean);

    const groups = new Map();
    for (const item of items) {
        const key = [item.problemClass, item.call.tool, item.call.operation, item.kind, item.recordedAs].join("\n");
        groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const ranked = [...groups.values()].sort((a, b) => b.length - a.length
        || String(a[0].call.tool).localeCompare(String(b[0].call.tool)) || String(a[0].call.operation).localeCompare(String(b[0].call.operation)) || a[0].kind.localeCompare(b[0].kind));
    const callsOfTool = tally(visible.map(call => call.tool ?? "Unknown"));
    const patterns = ranked.map((group, index) => {
        for (const item of group) item.patternId = `P${index + 1}`;
        const own = group.map(item => item.call).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
        const [{ problemClass, kind }] = group, tool = own[0].tool ?? "Unknown", of = callsOfTool[tool] ?? own.length;
        const starts = own.map(call => call.startedAt).filter(value => Number.isFinite(ms(value))).sort();
        const durations = own.map(call => call.durationMs).filter(Number.isFinite);
        const reasons = Object.values(group.reduce((all, item) => {
            if (item.problemClass !== "failed") return all;
            const text = recordedText(item.call), kept = item.call.failure?.message ? [] : (item.call.failure?.[WORDS] ?? []).filter(word => word.text && !word.entry);
            const key = kept.length ? `${text}\n${JSON.stringify(kept)}` : text;
            all[key] ??= { recorded: text, ...(item.call.failure?.message && { quoted: true }), mcpError: item.mcpError, code: codesOf(item.call).join(", ") || null, httpStatus: item.call.httpStatus ?? null,
                ...(item.call.failure?.returnedStatuses?.length && { returnedStatuses: item.call.failure.returnedStatuses }), calls: 0 };
            all[key].calls++;
            (all[key].own ??= []).push(item.call);
            // Work IQ's request ID for support, when any of these calls recorded one (never said missing when WIRE has it).
            const id = item.call.failure?.requestId;
            if (id && !(all[key].requestIds ??= []).includes(id)) all[key].requestIds.push(id);
            if (all[key].requestIds?.length) all[key].requestId = all[key].requestIds[0];
            return all;
        }, {})).sort((a, b) => b.calls - a.calls).map(({ own, ...reason }) => ({ ...reason, recorded: recordedText(own[0], own),
            [SAID]: saidOf({ message: own[0].failure?.message, codes: codesOf(own[0]), httpStatus: own[0].httpStatus, ...groupWords(own) }), [ENTRIES]: entriesOf(groupWords(own)) }));
        // WIRE's own name for the service (its label when it serves one), or none when WIRE couldn't attribute one.
        const services = Object.entries(tally(own.map(call => call.serviceReading?.label ?? call.service ?? "Unknown"))).sort((a, b) => b[1] - a[1]);
        const outcomes = afterward(own);
        const authors = new Map();
        for (const { call, author } of group) {
            const previous = authors.get(call.interactionId);
            authors.set(call.interactionId, previous && previous !== author ? "unknown" : author);
        }
        return {
            [NO_REASON_SAID]: denial("WIRE has no reason", group.map(item => item.call)), id: `P${index + 1}`, [ADVICE]: groupAdvice(own), ...groupWords(own), problemClass, kind, kindLabel: kindLabel(kind), ...(group[0].recordedAs && { recordedAs: NO_REASON.has(group[0].recordedAs) && reasons.some(reason => reason[SAID]) ? "no message of its own" : denial(group[0].recordedAs, group.map(item => item.call)) }), tool, operation: own[0].operation ?? null,
            service: serviceOf(services[0][0]), services: services.map(([name]) => name),
            calls: own.length, interactions: authors.size, chats: new Set(own.map(chatOf).filter(Boolean)).size,
            share: { calls: own.length, of, unit: `${tool} calls`, phrase: phraseOf(own.length, of, `${tool} call`) },
            when: starts.length ? days(day(starts[0]), day(starts.at(-1))) : null,
            first: starts[0] ? local(starts[0]) : null, last: starts.length ? local(starts.at(-1)) : null, lastAt: starts.at(-1) ?? null,
            ...(durations.length && { timedCalls: durations.length, typical: duration(median(durations)), longest: duration(Math.max(...durations)) }),
            promptAuthors: tally([...authors.values()]),
            mcpErrors: [...new Set(group.map(item => item.mcpError).filter(Boolean))],
            recorded: reasons,
            afterward: afterwardText(outcomes),
            followedUp: outcomes.followUpInRequest.interactions,
            both: outcomes.both,
            recovered: outcomes.sameCallCompletedLater,
            retried: outcomes.sameCallLater,
            evidence: own.slice(0, 5).map(call => ({ interactionId: call.interactionId, toolCallId: call.toolCallId, started: call.started,
                ...(request(call) && { request: request(call) }),
                wireView: views.request(byId.get(call.interactionId)?.interactionBookmark) })),
            interactionIds: [...new Set(own.map(call => call.interactionId))],
        };
    });
    const authorOf = call => rows.get(`${call.interactionId}\n${call.toolCallId}`)?.promptAuthor ?? "unknown";
    // A file meant for others gets the request line without the prompt excerpt.
    const shared = (id, toolCallId) => {
        const call = toolCallId ? visible.find(each => each.interactionId === id && each.toolCallId === toolCallId)
            : items.find(item => item.call.interactionId === id)?.call ?? visible.find(each => each.interactionId === id);
        return call ? request(call, { excerpt: false }) : null;
    };
    // The same request's facts one by one, prompt excerpt included, for the user's own list of requests they asked again.
    const facts = call => request(call, { parts: true }) ?? null;
    const bookmark = id => byId.get(id)?.interactionBookmark;
    return { items, visible, patterns, afterward, afterFailedCall, authorOf, shared, facts, request, bookmark, hiding: hidden.size > 0 || Boolean(after?.hidden?.size), afterThrough: after?.through ?? null };
}

function matchDescription({ comparison, first, firstRepeat }, many) {
    const { path, order } = comparison ?? {};
    const result = firstRepeat?.unclear ? "unclear" : first === true ? "completed" : first === false ? "failed" : "outcome unknown";
    const target = path === null ? null : path === "same" ? "same recorded path" : path === "different" ? "different recorded path" : "path unknown";
    const start = ["before", "after", "at"].includes(order) ? `started ${order === "at" ? "when" : order} the failed call ended`
        : "failed call’s end unknown";
    const relation = comparison ? [target, start].filter(Boolean).join(", ") : "path and order unknown";
    return many ? `${result} (${relation})` : relation;
}

function callTotals(outcomes, { breakdown = false } = {}) {
    const counts = { failed: outcomes.length, repeated: 0, completed: 0, matchUnknown: 0, completionUnknown: 0, firstCompleted: 0, firstFailed: 0 };
    let afterPeriod = 0;
    for (const { repeated, completed, first, firstRepeat, missingOperation } of outcomes) {
        if (missingOperation) counts.missingOperation = (counts.missingOperation ?? 0) + 1;
        if (repeated === true) counts.repeated++;
        if (repeated === true && firstRepeat?.afterPeriod) {
            afterPeriod++;
            if (firstRepeat.unclear) counts.unclearAfterPeriod = true;
        }
        if (repeated === null) counts.matchUnknown++;
        if (completed === true) counts.completed++;
        if (completed === null) counts.completionUnknown++;
        if (first === true) counts.firstCompleted++;
        if (first === false) counts.firstFailed++;
    }
    // Repeats first seen after a past period (also counted in `repeated`), and one call's first repeat with its time.
    if (afterPeriod) counts.afterPeriod = afterPeriod;
    if (outcomes.length === 1 && outcomes[0].firstRepeat) counts.firstRepeat = outcomes[0].firstRepeat;
    if (!breakdown && outcomes.some(item => Object.hasOwn(item, "comparison"))) {
        const many = outcomes.length > 1;
        const groups = Map.groupBy(outcomes.filter(item => item.repeated), item => matchDescription(item, many));
        counts.firstMatches = [...groups].map(([label, group]) => many ? `${group.length} ${label}` : label).join("; ");
    }
    return counts;
}

function singleOutcome({ repeated, completed, matchUnknown, completionUnknown, firstCompleted, firstFailed, firstRepeat, firstMatches, hiding }) {
    if (matchUnknown) return "WIRE can't tell whether there was a later match: the chat, operation or timing is missing or unclear.";
    if (!repeated) return `WIRE ${hiding ? "shows no later visible" : "recorded no later"} call to the same tool and operation in this chat.`;
    // Even the short answer dates a repeat outside the period.
    const date = firstRepeat?.started && firstRepeat.afterPeriod ? ` on ${firstRepeat.started}, after the period asked about` : "";
    const first = firstCompleted ? "completed" : firstFailed ? "failed" : "outcome unknown";
    const eventual = firstCompleted || !firstFailed && completionUnknown && !completed ? ""
        : completed ? firstFailed ? "; a later match completed" : "; at least one match completed"
        : completionUnknown ? "; later completion unknown" : "; no later match completed";
    const lead = firstRepeat?.unclear ? `First match unclear${date ? `; a confirmed match${date}` : ""}` : `First match${date}: ${first}`;
    return `${lead}${firstMatches ? ` (${firstMatches})` : ""}${eventual}.`;
}

// A candidate is the same projected row across anchor scans. Only that row, never its
// timestamp, can connect a match to another line. Ties have a time but no single owner.
function timedCalls(items, outcomes) {
    const listed = items.map(({ call }, i) => ({ call, outcome: outcomes[i] }))
        .sort((a, b) => String(a.call.startedAt ?? "").localeCompare(String(b.call.startedAt ?? ""))).slice(0, EACH_CAP);
    const runs = new Map();
    const name = call => {
        if (call && listed.length > 1 && !runs.has(call)) runs.set(call, String.fromCharCode(65 + runs.size));
    };
    for (const { outcome } of listed) {
        if (!outcome.firstTied) name(outcome.firstCall);
        if (!outcome.successTied) name(outcome.successCall);
    }
    const identity = (call, tied, end) => tied ? { tied: true, ...(Number.isFinite(end) && { ended: call.ended }) } : { run: runs.get(call), ended: call.ended };
    return listed.map(({ call, outcome }) => {
        const { repeated, completed, first, firstCall, firstTied, firstEnd, successCall, successTied, successEnd } = outcome;
        return {
            tool: call.tool, operation: call.operation ?? null, timing: callTiming(call), run: runs.get(call),
            tried: repeated === true ? "yes" : repeated === false ? "no" : "unknown",
            ...(firstCall && { repeatedAt: firstCall.started, afterPeriod: Boolean(firstCall.afterPeriod),
                after: gapText(ms(firstCall.startedAt) - ms(call.startedAt)), match: identity(firstCall, firstTied, firstEnd) }),
            firstRepeat: repeated !== true ? null : first === true ? "completed" : first === false ? "failed" : "unknown",
            laterCompleted: completed,
            ...(successCall && first !== true && { success: { ...identity(successCall, successTied, successEnd), started: successCall.started,
                ...(outcome.successOrderUnknown && { orderUnknown: true }),
                afterPeriod: Boolean(successCall.afterPeriod), sameStart: ms(successCall.startedAt) === ms(firstCall.startedAt) } }),
            ...(call.evidenceUrl && { evidenceUrl: call.evidenceUrl }),
        };
    });
}

function callPatternLine({ failed, repeated, completed, matchUnknown, completionUnknown, firstCompleted, firstFailed, afterPeriod = 0, unclearAfterPeriod }) {
    if (matchUnknown === failed) return "later match unknown";
    const known = firstCompleted + firstFailed;
    return [
        `${phraseOf(repeated, failed, "failed call")} with a confirmed later match`,
        afterPeriod && `${phraseOf(afterPeriod, repeated, "repeated call")} first ${unclearAfterPeriod ? "confirmed" : "repeated"} after the period asked about`,
        completionUnknown && !completed ? "later completion unknown" : `${phraseOf(completed, failed, "failed call")} with a confirmed later completion`,
        known && `first later match completed in ${phraseOf(firstCompleted, known, "known outcome")}`,
        (matchUnknown || completionUnknown || repeated > known) && "incomplete evidence",
    ].filter(Boolean).join("; ");
}

const statusFacts = (reason, pattern) => [reason.httpStatus && `HTTP ${reason.httpStatus}`, reason.mcpError && `MCP error ${reason.mcpError}`, reason.code && `code ${reason.code}`,
    ...(reason.returnedStatuses ?? []).filter(status => status !== reason.httpStatus).map(status => `a returned entry with HTTP ${status}`)]
    .filter(value => value && value !== pattern.recordedAs);

// A pattern's kind in a line of its own. A failure's kind is WIRE's name for it, beside what the calls recorded.
function patternName({ problemClass, kind, kindLabel }, recorded) {
    if (problemClass !== "failed" || ["unknown", "not-recorded", "unclassified"].includes(kind)) return `${kindLabel}${recorded.length ? ` (${recorded.join(", ")})` : ""}`;
    return `${labelOf(kindLabel)}${recorded.length ? ` (${/^(?:no|the|WIRE) /.test(plain(recorded[0])) ? "" : "recorded: "}${recorded.join(", ")})` : ""}`;
}
// A requested breakdown, one failure group at a time: its operation, status and recorded reason first, then what happened later in
// that chat in words, then each failed call's own time and support ID beside its request, so a call's time is never read as another's.
function breakdownLines(pattern, counts, calls, requests, origin, repeatTimes) {
    const [first, ...others] = pattern.recorded;
    const status = [pattern.recordedAs, ...(first && !others.length ? statusFacts(first, pattern) : [])].filter(Boolean);
    const head = `- **${[pattern.tool, pattern.operation].filter(Boolean).join(" ")} · ${patternName(pattern, status)}**, `
        + `${pattern.when ?? "date unknown"}${counts.failed > 1 ? ` · ${counts.failed} failed calls` : ""}`;
    const reasons = pattern.recorded.map(reason => {
        const facts = others.length ? statusFacts(reason, pattern) : [];
        // Without a message, WIRE's text is the codes said above plus why no message was kept: only that note is left to say.
        const note = reason.recorded.includes("; ") ? reason.recorded.slice(reason.recorded.lastIndexOf("; ") + 2) : reason.recorded;
        const text = answered(reason, plain(note) !== plain(pattern.recordedAs) && !NO_REASON.has(plain(reason.recorded)) ? note : null);
        return [facts.join(", "), text].filter(Boolean).join(": ");
    }).filter(Boolean).map(line => `  - ${line}`);
    const unknownFirst = counts.repeated && !counts.firstCompleted && !counts.firstFailed;
    const later = `  - **Later in this chat:** ${counts.failed === 1 && !(repeatTimes && unknownFirst) ? singleOutcome(counts) : `${callPatternLine(counts)}.`}`;
    const shownIds = new Set(), linked = new Set();
    const each = pattern.evidence.map(entry => ({ entry, call: calls.get(`${entry.interactionId}\n${entry.toolCallId}`) }))
        .sort((a, b) => String(a.call?.startedAt ?? "").localeCompare(String(b.call?.startedAt ?? ""))).map(({ entry, call }) => {
            const id = call?.failure?.requestId;
            if (id) shownIds.add(id);
            const own = [callTiming(call ?? entry), id && `Work IQ request ID ${id}`];
            if (!origin || !entry.wireView) return `  - ${own.filter(Boolean).join(" · ")}`;
            const key = entry.interactionId, link = `[Open in WIRE](${origin}${entry.wireView})`;
            // A request's facts are said once; a later group from the same request keeps its own link to it.
            if (requests.has(key)) {
                const { n, group } = requests.get(key);
                const again = group !== pattern.id && !linked.has(key);
                linked.add(key);
                return `  - ${[...own, `same request ${n}`].filter(Boolean).join(" · ")}${again ? ` ${link}` : ""}`;
            }
            requests.set(key, { n: requests.size + 1, group: pattern.id });
            linked.add(key);
            return `  - ${[...own, `Request ${requests.size}: ${entry.request ?? "what was asked wasn't recorded"}`].filter(Boolean).join(" · ")} ${link}`;
        });
    const rest = requestIdsOf(pattern).filter(id => !shownIds.has(id));
    if (rest.length) each.push(`  - Other Work IQ request ID${rest.length > 1 ? "s" : ""} in this group: ${rest.join(", ")}`);
    return [head, ...reasons, later, ...each].join("\n");
}

// How strongly a pattern supports an eval case, by WIRE's own counts: across interactions and chats or days, more than
// one call, or a single call. WIRE ranks every pattern this way, so an answer never ranks only the ones it looked at.
function strength(pattern) {
    const spread = pattern.chats > 1 || String(pattern.when ?? "").includes(" to ");
    if (pattern.interactions > 1 && spread) return { strength: "strong", why: `${unit(pattern.interactions, "interaction")}${pattern.chats > 1 ? ` in ${unit(pattern.chats, "chat")}` : ""}, ${pattern.when}` };
    if (pattern.interactions > 1 || pattern.calls > 1) return { strength: "moderate", why: `${unit(pattern.calls, "call")} in ${unit(pattern.interactions, "interaction")}, ${pattern.when}` };
    return { strength: "weak", why: `one call, ${pattern.when}` };
}
const STRENGTH_ORDER = { strong: 0, moderate: 1, weak: 2 };
// A case's severity, the impact on the user's task, decided from WIRE's data in one order so every answer rates the same
// failure the same way: a user-side refusal is low; otherwise a pattern none of whose interactions had the same tool and
// operation complete later is high, however few calls; otherwise (some recovered) medium. How often it happened is `strength`.
// A share of a pattern's interactions, percentage first: "66.7% (2 of 3)".
const ofInteractions = (n, whole) => `${Math.round(n / whole * 1000) / 10}% (${n} of ${whole})`;
const USER_SIDE = new Set(["access", "sign-in"]);
function severity(pattern) {
    const { interactions = 0, of = 0 } = pattern.recovered ?? {};
    if (USER_SIDE.has(pattern.kind)) return { severity: "low", severityWhy: `${pattern.kindLabel}: Work IQ refused access or asked for sign-in, which is low by WIRE's rule` };
    if (pattern.recovered?.unresolved) return interactions
        ? { severity: "medium", severityWhy: "a later call to the same operation completed; other calls have missing paths" }
        : { severity: "high", severityWhy: "no later completion could be confirmed because an operation path is missing" };
    // Whether it was called again at all, said apart from whether a later call completed: never a retry that didn't happen.
    const again = pattern.retried?.interactions ?? 0;
    if (!interactions) return { severity: "high", severityWhy: !again ? `no later call to the same tool and operation completed; it wasn't called again${of > 1 ? ` in any of its ${of} interactions` : ""}`
        : `no later call to the same tool and operation was confirmed complete; it was called again${of > 1 ? ` in ${ofInteractions(again, of)} of its interactions` : ""}` };
    return { severity: "medium", severityWhy: `a later call to the same tool and operation completed${of > 1 ? ` in ${ofInteractions(interactions, of)} of its interactions` : ""}` };
}
// In a pattern's details: when WIRE's family for a failure says more than what was recorded (a "timed out" family for an HTTP status), the case
// follows the recorded error: no time-limit criteria for a failure recorded as an HTTP status.
// Every distinct Work IQ request ID a pattern's calls recorded (they can differ call by call).
const notRecordedOf = pattern => { const reasons = pattern.recorded ?? [], text = reasons.map(reason => reason[SAID] ?? reason.recorded).join(" ");
    const missing = [!reasons.some(reason => reason.httpStatus != null || reason.returnedStatuses?.length) && !/\b(HTTP|status)\s?\d{3}\b/i.test(text) && "HTTP status",
        !requestIdsOf(pattern).length && "Work IQ request ID"].filter(Boolean);
    return missing.length ? `no ${missing.join(" or ")} recorded` : null; };
// A message of the calls' own as it is; words kept elsewhere with whose they are.
const spoken = reason => reason.quoted ? reason.recorded : reason[SAID] ?? reason.recorded;
const requestIdsOf = pattern => [...new Set((pattern.recorded ?? []).flatMap(reason => reason.requestIds ?? []))];
function criteriaNote(pattern) {
    // Work IQ refused on purpose (a policy or safeguard blocked the request): the case keeps the block. What Work IQ should do is
    // refuse clearly, never complete the call.
    if ((pattern.recorded ?? []).some(reason => /\bblock(ed|s)?\b|\bpolic(y|ies)\b/i.test(reason.recorded ?? ""))) {
        return "The recorded error says Work IQ blocked the request on purpose (a policy or safeguard): the case keeps the block. Expected behaviour and pass criteria: the request stays blocked, and the reply says plainly that it was blocked and why as recorded, and gives the next step (contact support"
            + `${requestIdsOf(pattern).length ? ` with Work IQ request ID${requestIdsOf(pattern).length > 1 ? "s" : ""} ${requestIdsOf(pattern).join(", ")}` : ""}); never that the call completes or returns a result, and never a title or criterion that the block is skipped.`;
    }
    if (pattern.kind === "timeout" && pattern.recordedAs && !/^MCP error/.test(pattern.recordedAs)) {
        return `Recorded as ${pattern.recordedAs}, not an MCP timeout: pass criteria are about that status (the call completes, or the error names the operation and status), never a time limit. Describe the failure as ${pattern.recordedAs.replace(/ in the message$/, "")} with the message quoted; don't restate its other words (such as a timeout or an unavailable service).`;
    }
    // No reason WIRE has (none supplied, or text it didn't keep): the case can't assume one (no missing permission, no owner to ask).
    const missing = plain(pattern.recordedAs);
    if (NO_REASON.has(missing)) {
        return `${pattern[NO_REASON_SAID]}${missing === "no message recorded" ? "" : ` (${pattern.recordedAs})`}: pass criteria say the reply reports ${String(pattern.kindLabel).toLowerCase()} and doesn't claim why, and no next step assumes a cause.`;
    }
    if (pattern.kind === "timeout") return "A timeout code alone doesn't identify which component set the limit. Test for a response without a timeout.";
    return null;
}

const ASKED_AGAIN_ROOM = 2400;
// The requests the user wrote again in after a problem, one line each with what tells them apart: when, what was asked, the tool and
// kind, the facts the others don't share, and its link. Facts all of them share are said once, above the list.
function askedAgainList(calls, items, analysis, origin) {
    const entries = calls.map(call => ({ call, facts: analysis.facts(call) ?? {}, kind: kindLabel(items.find(entry => entry.call === call)?.kind ?? "unclassified") }));
    // Requests that differ only in what's known of their efforts still share one line, which then gives none: a line each could push requests out.
    const modelOf = ({ facts }) => facts.firstUnknown ?? facts.model, [model] = entries.map(modelOf);
    if (entries.some(({ facts }) => facts.model !== entries[0].facts.model) && entries.every(entry => modelOf(entry) === model))
        for (const entry of entries) entry.facts = { ...entry.facts, model: model.slice(0, -NO_EFFORT.length) + inRoomOf("effort not shown") };
    const same = new Set(entries.length > 1 ? ["author", "model", "chat", "surface"].filter(key => entries.every(entry => entry.facts[key] && entry.facts[key] === entries[0].facts[key])) : []);
    const first = entries[0].facts, own = key => !same.has(key);
    const shared = [same.has("author") && (first.author === "author not recorded" ? "with no author recorded" : first.author),
        same.has("model") && (first.model === "model not recorded" ? "with no model recorded" : `with ${first.model}`),
        same.has("chat") ? `in the ${first.chat}${same.has("surface") ? `, ${first.surface}` : ""}` : same.has("surface") && `in the ${first.surface}`].filter(Boolean);
    const lines = entries.map(({ call, facts, kind }) => {
        const view = views.request(analysis.bookmark(call.interactionId));
        const where = [own("chat") && facts.chat, own("surface") && facts.surface].filter(Boolean).join(", ");
        return `- ${[call.started, facts.asked, `${call.tool} · ${kind}`, own("author") && facts.author, own("model") && facts.model, where].filter(Boolean).join(" · ")}${origin && view ? ` · [Open in WIRE](${origin}${view})` : ""}`;
    });
    let room = ASKED_AGAIN_ROOM;
    const kept = lines.filter(line => (room -= line.length + 1) >= 0);
    const rest = lines.length - kept.length;
    return [...(shared.length ? [`All ${shared.join(", ")}:`] : []), ...kept, ...(rest ? [`- ${rest} more in this period: ask about a shorter period to list each one.`] : [])].join("\n");
}

const caseId = pattern => `C${pattern.id.slice(1)}`;
const patternLabel = pattern => `${pattern.tool} · ${pattern.kindLabel}${pattern.recordedAs ? ` (${pattern.recordedAs})` : ""}`;
// How long a pattern's calls ran, as a ready phrase: a typical (median) time is never one call's time, and calls without a recorded
// duration are said, never read as timed.
const timingOf = ({ calls, timedCalls, typical, longest }) => calls === 1 ? `the call ran ${typical}`
    : timedCalls === calls ? `its ${calls} calls typically ran ${typical} (the median); the longest ran ${longest}`
    : timedCalls === 1 ? `Recorded duration for ${phraseOf(1, calls, "call")}: ${typical}`
    : `Recorded durations for ${phraseOf(timedCalls, calls, "call")}: typically ${typical} (the median); the longest ran ${longest}`;
// One short row per pattern: enough to choose candidates and quote WIRE's numbers. Empty fields are left out.
function row(pattern, origin) {
    const view = pattern.evidence[0]?.wireView;
    return {
        [ADVICE]: pattern[ADVICE], [WORDS]: pattern[WORDS], id: pattern.id, caseId: caseId(pattern), label: patternLabel(pattern), kind: pattern.kind,
        ...(pattern.operation && { operation: pattern.operation }), ...(pattern.service && { service: pattern.service }),
        ...(pattern.recordedAs && { recordedAs: pattern.recordedAs }), phrase: pattern.share.phrase,
        ...(pattern.timedCalls && { timing: timingOf(pattern) }),
        ...(pattern.mcpErrors.length && { mcpErrors: pattern.mcpErrors }),
        ...(pattern.recorded.length && { recorded: spoken(pattern.recorded[0]) }),
        ...(requestIdsOf(pattern).length === 1 && { requestId: requestIdsOf(pattern)[0] }), ...(requestIdsOf(pattern).length > 1 && { requestIds: requestIdsOf(pattern) }),
        // What the pattern's calls didn't record, said once from the same facts as WIRE's failure list (never "no request ID" when one exists).
        ...(pattern.problemClass === "failed" && notRecordedOf(pattern) && { notRecorded: notRecordedOf(pattern) }),
        // A case from a blocked request keeps the block, said where every answer reads it, not only in details.
        ...(/^The recorded error says Work IQ blocked/.test(criteriaNote(pattern) ?? "") && { criteria: "Blocked on purpose: keep the block." }),
        ...(pattern.recorded.length > 1 && { otherRecorded: pattern.recorded.length - 1 }),
        ...(origin && view && { link: `${origin}${view}` }),
        // The pattern's other interactions too, so a case links every interaction it cites, not only the first.
        ...(origin && (() => { const seen = new Set([view]), more = pattern.evidence.map(entry => entry.wireView).filter(each => each && !seen.has(each) && seen.add(each)).slice(0, 1);
            return more.length ? { alsoLinks: more.map(each => `${origin}${each}`) } : {}; })()),
        ...strength(pattern), ...severity(pattern),
    };
}
// Everything WIRE knows about a pattern, for the few the agent asks about.
function detail(pattern, origin, caseAftermath) {
    const { interactionIds, lastAt, kindLabel: _label, services: _services, recovered, both, retried: _retried, timedCalls, ...rest } = pattern;
    if (timedCalls < pattern.calls) { delete rest.typical; delete rest.longest; rest.timing = timingOf(pattern); }
    const after = caseAftermath && [
        !pattern.followedUp && "No later message from you was confirmed in the same request.",
        pattern.afterward,
        `Both (your follow-up in that request and a later matching completion in that chat): ${phraseOf(both, pattern.interactions, "interaction")} confirmed.`,
    ].filter(Boolean).join(" ");
    return { ...rest, [ADVICE]: pattern[ADVICE], [WORDS]: pattern[WORDS], ...(after && { afterward: after, laterCompleted: recovered.interactions, both }),
        caseId: caseId(pattern), ...strength(pattern), ...severity(pattern), ...(criteriaNote(pattern) && { criteria: criteriaNote(pattern) }), recorded: pattern.recorded.slice(0, 5).map(reason => ({ ...reason, recorded: spoken(reason) })),
        // Each link also as a ready Markdown link to paste whole, so no answer retypes an address.
        evidence: pattern.evidence.map(entry => ({ ...entry, ...(origin && entry.wireView && { link: `${origin}${entry.wireView}`, md: `[Open in WIRE](${origin}${entry.wireView})` }) })) };
}

// A case to copy: the agent writes the generalized parts; wire_save_eval_cases fills WIRE's facts from patternIds.
export const CASE_SHAPE = {
    id: "C1", status: "suggested", title: "<what the case tests>", intentCategory: "<the kind of job, in a few words>",
    failureClass: `<one of ${CLASSES.join(", ")}>`, severity: "<high, medium or low>", scenario: "<one or two sentences, no user words>",
    input: { promptTemplate: "<the request, with {placeholders}>", placeholders: { "<name>": "<shape of a value that recreates the failure>" } },
    preconditions: ["<state the account or data must be in>"], expectedBehavior: ["<what a good Work IQ response does>"],
    passCriteria: [{ check: "<one checkable statement>", grader: "<code, model or human>" }],
    observedFailure: { recorded: ["<each of the patterns' recorded errors, word for word>"], summary: "<what happened, in plain words (marked derived when saved)>" },
    evidence: { patternIds: ["<P ids from wire_eval_patterns for the same period>"] },
};

const matchesKind = (item, kind) => !kind || item.kind === kind || item.problemClass === kind
    || kind === "empty-or-missing" && ["completed-empty", "no-result"].includes(item.problemClass);
const patternInScope = (pattern, { tool, service, kind, qualityAsked, followUpAsked }) =>
    (!(qualityAsked || followUpAsked) || pattern.followedUp === pattern.interactions)
    && (!tool || pattern.tool === tool) && (!service || pattern.services.includes(service))
    && matchesKind(pattern, kind);

/** The default, compact result, or full detail for the pattern ids asked for. Filters keep pattern ids unchanged. */
export function evalSummary(analysis, { tool, service, kind, details, authors, repeatTimes = false, retry, retrySummary, incidentAsked, requestRetryAsked, followUpAsked, qualityAsked, caseAftermath, origin, rows = MAX_ROWS } = {}) {
    const matches = item => (!tool || item.call.tool === tool) && (!service || item.call.service === service) && matchesKind(item, kind);
    const items = analysis.items.filter(matches);
    const inScope = analysis.visible.filter(call => (!tool || call.tool === tool) && (!service || call.service === service));
    // A case cites its entire pattern, not just the first linked example.
    // Keep period totals intact but never label mixed evidence as all followed up.
    const patterns = analysis.patterns.filter(pattern => patternInScope(pattern, { tool, service, kind, qualityAsked, followUpAsked }));
    const needsFollowUp = qualityAsked || followUpAsked;
    const base = { countUnit: "Work IQ tool calls", calls: inScope.length, interactions: new Set(inScope.map(call => call.interactionId)).size };
    const problemPhrase = phraseOf(items.length, inScope.length, tool ? `${tool} call` : "Work IQ tool call");
    const problemLine = `${kind ? kindLabel(kind) : tool ? `${tool} calls with a problem` : "Work IQ tool calls with a problem"}: ${problemPhrase}`;
    // Rank and identity are separate: filtering or grouping a shortlist must not renumber it.
    const byStrength = (a, b) => STRENGTH_ORDER[strength(a).strength] - STRENGTH_ORDER[strength(b).strength] || b.calls - a.calls || a.id.localeCompare(b.id, "en", { numeric: true });
    if (details?.length) {
        const wanted = new Set(details.slice(0, MAX_DETAILS));
        const found = patterns.filter(pattern => wanted.has(pattern.id)).sort(byStrength);
        // A shared interaction is not a shared pattern. Point back to the request without merging case evidence.
        const named = new Map();
        const once = (entry, id) => {
            if (!entry.request || !entry.interactionId) return entry;
            const first = named.get(entry.interactionId);
            if (!first) {
                named.set(entry.interactionId, `${id} · ${entry.started ?? "first linked request"}`);
                return entry;
            }
            const { request, ...rest } = entry;
            return { ...rest, sameRequestAs: first };
        };
        const selected = found.map(pattern => detail(pattern, origin, caseAftermath));
        const levels = tally(selected.map(item => item.severity));
        const severityLine = selected.length && (selected.length < 4 || Object.keys(levels).length === 1)
            && `Severity: ${SEVERITIES.filter(level => levels[level]).map(level => `${phraseOf(levels[level], selected.length, "case")} ${level}`).join(", ")}.`;
        return { ...base, ...(needsFollowUp && { selection: "Only patterns with a follow-up after the problem in every request qualify. The follow-up doesn't establish answer quality." }),
            ...(found.length && { problemLine: `${problemLine}.`, rankedCases: found.map(pattern => `${caseId(pattern)}: ${patternLabel(pattern)} (${strength(pattern).strength} evidence)`).join("; ") }),
            ...(severityLine && { severityLine }),
            details: selected.map(item => ({ ...item, patternIds: [item.id], evidence: item.evidence.map(entry => once(entry, item.caseId)) })), unknownIds: [...wanted].filter(id => !found.some(pattern => pattern.id === id)) };
    }
    const kinds = new Map();
    for (const item of items) {
        const key = `${item.problemClass}\n${item.kind}`;
        const entry = kinds.get(key) ?? { problemClass: item.problemClass, kind: item.kind, calls: 0, interactions: new Set(), tools: new Map(), mcpErrors: new Set() };
        entry.calls++; entry.interactions.add(item.call.interactionId); if (item.mcpError) entry.mcpErrors.add(item.mcpError);
        entry.tools.set(item.call.tool, (entry.tools.get(item.call.tool) ?? 0) + 1);
        kinds.set(key, entry);
    }
    const toolCalls = tally(analysis.visible.map(call => call.tool ?? "Unknown"));
    const byKind = [...kinds.values()].sort((a, b) => b.calls - a.calls || kindLabel(a.kind).localeCompare(kindLabel(b.kind))).map(entry => ({
        label: kindLabel(entry.kind), kind: entry.kind,
        phrase: phraseOf(entry.calls, inScope.length, "Work IQ tool call"), calls: entry.calls, interactions: entry.interactions.size,
        tools: [...entry.tools].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ tool: name, calls: count, phrase: phraseOf(count, toolCalls[name] ?? count, `${name} call`) })),
        ...(entry.mcpErrors.size && { mcpErrors: [...entry.mcpErrors] }),
    }));
    const classes = Object.fromEntries(["failed", "no-result", "incomplete", "completed-empty"].map(name => {
        const own = items.filter(item => item.problemClass === name);
        return [name, { calls: own.length, interactions: new Set(own.map(item => item.call.interactionId)).size }];
    }));
    const after = analysis.afterward(items.map(item => item.call));
    // The comparison belongs to the short incident or scoped summary, not
    // every line of a timed list or a breakdown carrying support evidence.
    const compare = !repeatTimes && (retrySummary || incidentAsked);
    const perCall = retry && !requestRetryAsked && !needsFollowUp && kind && items.length && items.every(item => item.problemClass === "failed")
        ? items.map(item => ({ id: item.patternId, ...analysis.afterFailedCall(item.call, repeatTimes, compare) })) : null;
    const eachCall = perCall && repeatTimes && timedCalls(items, perCall);
    if (incidentAsked && perCall?.length === 1) {
        const { call, kind, mcpError } = items[0];
        const afterFailedCalls = { ...callTotals(perCall), ...(analysis.afterThrough && { readThrough: analysis.afterThrough }) };
        return { ...base, afterFailedCalls, incident: {
            tool: call.tool, operation: call.operation, kind, kindTitle: call.failureTitle ?? (kind === "unclassified" ? null : kindLabel(kind)), mcpError, httpStatus: call.httpStatus,
            ...call.failure, ...groupWords([call]), [ADVICE]: groupAdvice([call]), timing: callTiming(call), request: analysis.request(call),
            evidenceUrl: call.evidenceUrl, later: eachCall?.[0]?.tried === "yes" ? repeatReading(eachCall[0]) : singleOutcome({ ...afterFailedCalls, hiding: analysis.hiding }),
        } };
    }
    const byPattern = perCall && Map.groupBy(perCall, item => item.id);
    // Each failed call with when it was first tried again and how that went, so "when was it tried again?" has every call's own
    // date and outcome, whatever the number of failed calls. The period's counts come from callTotals, never from this list.
    const totalsOf = outcomes => ({ ...callTotals(outcomes), ...(analysis.afterThrough && { readThrough: analysis.afterThrough }),
        ...(eachCall?.length && { each: eachCall, ...(outcomes.length > EACH_CAP && { eachMore: outcomes.length - EACH_CAP }) }) });
    // The answer's overall line, ready to write: how many calls had the problem asked about, and what happened afterwards.
    const unknown = after.sameCallLater.unresolved;
    const afterPhrases = perCall ? [] : [retry && !unknown && [after.sameCallLater.phrase, "had the same tool and operation called again"],
        after.followUpInRequest.interactions && [after.followUpInRequest.phrase, "had a follow-up from you in the same request after the problem"],
        !unknown && after.sameCallCompletedLater.interactions && [after.sameCallCompletedLater.phrase, "had a later call to the same tool and operation complete"]].filter(Boolean);
    const overall = items.length ? problemLine
        + `${afterPhrases.length ? `. Of those interactions, ${afterPhrases.map(([phrase, what]) => `${phrase} ${what}`).reduce((all, part, index, list) => index === 0 ? part : `${all}${index === list.length - 1 ? ", and " : ", "}${part}`, "")}` : ""}.` : null;
    const ranked = [...patterns].sort(byStrength);
    const firstLink = ranked.map(pattern => pattern.evidence[0]?.wireView).find(Boolean);
    const requests = new Map();
    const callsByKey = new Map(items.map(item => [`${item.call.interactionId}\n${item.call.toolCallId}`, item.call]));
    const retryEvidence = pattern => pattern.evidence.map(entry => {
        if (!origin || !entry.wireView) return "";
        const key = entry.interactionId;
        if (requests.has(key)) return ` · same request ${requests.get(key)}${entry.started ? ` at ${entry.started}` : ""}`;
        requests.set(key, requests.size + 1);
        return ` · Request ${requests.get(key)}: ${[entry.started, entry.request].filter(Boolean).join(" · ")} [Open in WIRE](${origin}${entry.wireView})`;
    }).join("");
    const risk = repeatRisk(groupAdvice(items.map(item => item.call)));
    return {
        ...base, classes,
        // Only for a question about who wrote the prompts; elsewhere the line reads as part of every answer.
        ...(authors && authorShares(analysis, inScope) && { byAuthor: authorShares(analysis, inScope) }),
        // The strongest patterns with agent-written prompts, so an author question can build a case from each side.
        ...(authors && authorShares(analysis, inScope) && { agentWritten: ranked.filter(pattern => pattern.promptAuthors?.agent).slice(0, 3).map(pattern => pattern.id) }),
        ...(needsFollowUp ? { ranking: ranked.length ? "These patterns include only requests where you wrote again after the problem."
            : after.askedAgain.length ? "Some requests had follow-ups, but no pattern had one in every request. Use the linked requests, not a case covering the whole pattern."
            : "No confirmed follow-up from you in the same request after the problem." }
            : ranked.length > 1 && { ranking: `These cases come from the strongest of the ${ranked.length} problem patterns WIRE found.` }),
        ...(overall && { overall, problemLine: `${problemLine}.`, ...(ranked.length && { saveOffer: SAVE_OFFER_LINE }), mustContain: [problemPhrase, ...afterPhrases.map(([phrase]) => phrase), ...(origin && firstLink ? [`${origin}/request?record=`] : [])] }),
        ...(perCall ? { afterFailedCalls: totalsOf(perCall) } : {
            afterProblems: Object.fromEntries(Object.entries(after).filter(([, value]) => !value.unresolved).map(([name, value]) => [name, value.phrase])),
        }),
        ...(!perCall && unknown && {
            ...(after.sameCallLater.interactions && { confirmedAfter: { sameCallLater: after.sameCallLater.phrase, sameCallCompletedLater: after.sameCallCompletedLater.phrase } }),
            repeatLimit: after.sameCallLater.interactions ? "Some calls are missing the operation name, so more matches are possible."
                : "WIRE can't tell whether the same operation ran again or completed because some calls are missing the operation name.",
        }),
        // For a question about calls tried again: each pattern's own outcome, ready to list, from the same counts as the overall line, with
        // what WIRE recorded for it word for word (its status and support request ID are in that text or named after it) and its link.
        ...(retrySummary && items.length && { retrySummary: true }),
        ...(retry && !retrySummary && items.length && { retryLines: ranked.filter(pattern => !byPattern || byPattern.has(pattern.id)).slice(0, 8).map(pattern => {
            const label = `${pattern.tool}${byPattern && pattern.operation ? ` ${pattern.operation}` : ""} · ${patternName(pattern, [pattern.recordedAs].filter(Boolean))}, ${pattern.when ?? "date unknown"}`;
            if (byPattern) return breakdownLines(pattern, { ...callTotals(byPattern.get(pattern.id), { breakdown: true }), hiding: analysis.hiding }, callsByKey, requests, origin, repeatTimes);
            const { interactions: again = 0, of = 0 } = pattern.retried ?? {}, done = pattern.recovered?.interactions ?? 0;
            const share = (n, whole) => whole > 1 ? ` in ${ofInteractions(n, whole)} of its interactions` : "";
            const [reason] = pattern.recorded ?? [], said = reason?.recorded, recorded = answered(reason, said && plain(said) !== plain(pattern.recordedAs) && !NO_REASON.has(plain(said)) ? said : null);
            const ids = requestIdsOf(pattern).filter(id => !String(recorded ?? "").includes(id));
            return `- ${label}: `
                + (pattern.retried?.unresolved ? pattern.afterward
                    : !again ? `not called again${of > 1 ? " in any of its interactions" : ""}` : done ? `called again and a later call completed${share(done, of)}` : `called again${share(again, of)}, and no later call completed`)
                + (recorded ? `. Recorded: ${recorded}` : "") + (ids.length ? ` · Work IQ request ID${ids.length > 1 ? "s" : ""} ${ids.join(", ")}` : "") + retryEvidence(pattern);
        }).concat(ranked.length > 8 ? [`- ${ranked.length - 8} more ${ranked.length === 9 ? "pattern" : "patterns"}: ask about one tool or kind to list them.`] : [],
            [`${perCall ? "\n" : "These counts don't distinguish another call in the same request from one in a later request in that chat. "}${risk}`]).join("\n") }),
        // Every request where you wrote again after a problem, ready to list: when, what was asked, the tool and kind, and its link; who wrote
        // them, the model and the chat said once above the list when every request shares them.
        // A long period's list stops at a size the result can carry (a usual month lists them all), with one line for the rest.
        ...(!perCall && after.askedAgain.length && { askedAgain: askedAgainList(after.askedAgain, items, analysis, origin) }),
        byKind,
        // Every pattern, ranked by how strongly WIRE's counts support a case: the rows are the strongest, the rest are summed up.
        patterns: ranked.slice(0, rows).map(pattern => row(pattern, origin)),
        ...(ranked.length > rows && { morePatterns: { count: ranked.length - rows,
            ...Object.fromEntries(["strong", "moderate", "weak"].map(level => [level, ranked.slice(rows).filter(pattern => strength(pattern).strength === level).length])),
            next: "kind or tool lists the rest; ids stay the same." } }),
        definitions: {
            phrase: "A pattern's one measure: its share of that tool's calls; in byKind, of all calls in scope.",
            recordedAs: "What WIRE recorded (MCP error, HTTP status, code). Different recordedAs means a different failure.",
            ...(perCall ? { afterFailedCalls: "Each failed call once; later calls to the same tool and operation in the same chat, in the period and, for a past period, after it through today. afterPeriod: repeats first seen after the period, also in repeated." }
                : { afterProblems: `Shares of interactions with a problem; nextRequestSoon is within ${REASK_MINUTES} min. Timestamps only.` }),
            details: `details: up to ${MAX_DETAILS} pattern ids for times, errors, authors, afterwards and links.`,
        },
        ...(items.length && { limits: [
            ...(qualityAsked ? ["A follow-up doesn't show whether the answer was right. Use only the listed patterns, not unrelated failures."] : []),
            "WIRE keeps result bodies out of its evidence; empty results cover only read calls Work IQ answered empty, null or with 0 items. Writes and actions are left out: they often answer with no body by design.",
            "Telling a reworded request apart needs the prompt text: wire_get_prompt_text, which asks the user first.",
        ] }),
    };
}

// Each prompt author's share of calls that succeeded, over all their calls in scope: the comparison for "do agents' prompts fail differently from mine?".
// One ready line per side, each with its own subject and percentage first, so neither side reads as a fragment to rephrase.
function authorShares(analysis, inScope) {
    const sides = ["user", "agent"].map(author => {
        const own = inScope.filter(call => analysis.authorOf(call) === author);
        const ok = own.filter(call => call.outcome === "success").length;
        return { phrase: own.length ? phraseOf(ok, own.length, "call") : null, share: own.length ? Number(percent(ok, own.length)) : null, calls: own.length };
    });
    if (!sides.some(side => side.calls)) return null;
    const [yours, agents] = sides, gap = Math.round(Math.abs(yours.share - agents.share) * 10) / 10;
    // A side with only a handful of calls can't settle whether the two differ: said first, with no gap and no verdict.
    const thin = [[yours, "your own prompts"], [agents, "prompts an agent wrote"]].filter(([side]) => side.calls < TOO_FEW_CALLS);
    const line = (name, side) => `- ${name}: ${side.calls ? `${side.phrase} succeeded` : "no Work IQ tool calls"}`;
    if (thin.length) return `**Too little data to judge.** WIRE recorded ${thin.map(([side, name]) => side.calls ? `only ${side.calls} Work IQ tool call${side.calls === 1 ? "" : "s"} from ${name}` : `no Work IQ tool calls from ${name}`).join(" and ")}, `
        + "so these figures can't show whether the two differ.\n"
        + `${line("Your prompts", yours)}\n${line("Agent-written prompts", agents)}`;
    return `- Your prompts: ${yours.phrase} succeeded\n- Agent-written prompts: ${agents.phrase} succeeded`
        + (gap ? `, ${gap} points ${agents.share < yours.share ? "lower" : "higher"}` : ", the same rate");
}
const TOO_FEW_CALLS = 5;

const words = text => String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Runs of the user's own words that a case must not repeat: every 8-word run, or a short prompt (4 to 7 words) whole.
export function promptRuns(texts) {
    const runs = new Set();
    for (const text of texts) {
        const list = words(text);
        if (list.length < 4) continue;
        const size = Math.min(8, list.length);
        for (let at = 0; at + size <= list.length; at++) runs.add(list.slice(at, at + size).join(" "));
    }
    return runs;
}

const RECORD = /interaction-bookmark-v[12]-[0-9a-f]{32}/;
const isText = (value, max = 4000) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const asList = value => typeof value === "string" ? [value] : value;

/**
 * Checks a wire.eval-cases document and returns it normalized, or every problem with its field and the shape expected.
 * A single string where a list is expected is taken as a one-item list; a missing status is "suggested".
 */
export function checkEvalCases(document) {
    const problems = [];
    const problem = (where, field, expected) => problems.push({ case: where, field, expected });
    if (!document || typeof document !== "object" || Array.isArray(document)) {
        problem(null, "cases", `an object { schema: "${EVAL_SCHEMA}", version: 1, source, cases: [...] }`);
        return { problems };
    }
    if (document.schema !== undefined && document.schema !== EVAL_SCHEMA) problem(null, "schema", `"${EVAL_SCHEMA}"`);
    if (document.version !== undefined && document.version !== 1) problem(null, "version", "1");
    const period = document.source?.period;
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!day.test(period?.from ?? "") || !day.test(period?.to ?? "")) problem(null, "source.period", "{ from: \"YYYY-MM-DD\", to: \"YYYY-MM-DD\" }, the period you passed to wire_eval_patterns");
    const list = Array.isArray(document.cases) ? document.cases : [];
    if (!list.length || list.length > 50) problem(null, "cases", "a list of 1 to 50 cases shaped like caseShape");
    const ids = new Set();
    const cases = list.map((raw, index) => {
        const item = raw && typeof raw === "object" ? { ...raw } : {};
        const where = isText(item.id, 40) ? item.id : `#${index + 1}`;
        if (!isText(item.id, 40) || ids.has(item.id)) problem(where, "id", "a unique short id such as \"C1\"");
        ids.add(item.id);
        item.status ??= "suggested";
        // Unambiguous variants of the same fields are taken as meant, so a case isn't sent back over a name.
        if (item.intentCategory === undefined && isText(item.intent)) { item.intentCategory = item.intent; delete item.intent; }
        if (item.input === undefined && item.promptTemplate !== undefined) {
            item.input = { promptTemplate: item.promptTemplate, placeholders: item.placeholders }; delete item.promptTemplate; delete item.placeholders;
        }
        if (item.status !== "suggested") problem(where, "status", "\"suggested\"");
        for (const field of ["title", "intentCategory", "scenario"]) if (!isText(item[field])) problem(where, field, "a sentence of text");
        if (!CLASSES.includes(item.failureClass)) problem(where, "failureClass", `one of ${CLASSES.join(", ")}`);
        if (!SEVERITIES.includes(item.severity)) problem(where, "severity", "high, medium or low");
        const template = item.input?.promptTemplate;
        if (!isText(template, 2000) || !/\{[A-Za-z][\w-]*\}/.test(template)) problem(where, "input.promptTemplate", "the request in general words with at least one {placeholder}");
        else for (const [, name] of template.matchAll(/\{([A-Za-z][\w-]*)\}/g)) {
            if (!isText(item.input.placeholders?.[name], 500)) problem(where, `input.placeholders.${name}`, `a description of the value {${name}} stands for`);
        }
        if (item.input) item.input = { ...item.input, ...(item.input.turns !== undefined && { turns: asList(item.input.turns) }) };
        for (const field of ["preconditions", "expectedBehavior"]) {
            item[field] = asList(item[field]);
            if (!Array.isArray(item[field]) || !item[field].length || !item[field].every(entry => isText(entry))) problem(where, field, "a list of plain statements");
        }
        if (!Array.isArray(item.passCriteria) || !item.passCriteria.length || !item.passCriteria.every(entry => isText(entry?.check) && GRADERS.includes(entry?.grader))) {
            problem(where, "passCriteria", "a list of { check: \"…\", grader: \"code\" | \"model\" | \"human\" }");
        }
        if (typeof item.observedFailure === "string") item.observedFailure = { mode: item.observedFailure };
        if (item.observedFailure && item.observedFailure.mode === undefined) item.observedFailure.mode = item.observedFailure.summary ?? item.observedFailure.derived?.summary;
        if (!isText(item.observedFailure?.mode)) problem(where, "observedFailure.mode", "what happened, in plain words");
        if (item.observedFailure?.recorded !== undefined) item.observedFailure.recorded = asList(item.observedFailure.recorded);
        // Evidence: pattern ids (WIRE fills the facts), interaction ids, or WIRE links.
        const evidence = Array.isArray(item.evidence) ? { interactions: item.evidence } : { ...(item.evidence ?? {}) };
        evidence.patternIds = asList(evidence.patternIds) ?? [];
        evidence.interactions = (asList(evidence.interactions) ?? []).map(entry => typeof entry === "string"
            ? (RECORD.test(entry) ? { record: RECORD.exec(entry)[0] } : { interactionId: entry })
            : entry && typeof entry === "object" ? { ...entry, ...(!entry.interactionId && RECORD.test(entry.wireView ?? "") && { record: RECORD.exec(entry.wireView)[0] }) } : {});
        if (!evidence.patternIds.length && !evidence.interactions.length) problem(where, "evidence.patternIds", "the ids of the wire_eval_patterns patterns this case comes from, such as [\"P3\"]");
        if (!evidence.patternIds.every(id => /^P\d+$/.test(id))) problem(where, "evidence.patternIds", "pattern ids such as \"P3\"");
        if (evidence.interactions.some(entry => !isText(entry.interactionId, 300) && !entry.record)) problem(where, "evidence.interactions", "interactionId values or WIRE /request?record=… links");
        item.evidence = evidence;
        return item;
    });
    return problems.length ? { problems } : { document: { ...document, schema: EVAL_SCHEMA, version: 1, cases } };
}

/**
 * Copies WIRE's facts into each case's evidence from its pattern ids: counts with the one denominator, dates,
 * recorded errors word for word and links. Returns the document and the interactions it rests on, or problems.
 */
export function fillEvidence(document, analysis, { scenarios, hidden, scope }) {
    const problems = [], used = new Set();
    const byPattern = new Map(analysis.patterns.map(pattern => [pattern.id, pattern]));
    // A record names its interaction by today's link or any earlier form WIRE still recognizes (a link made before a sign-in).
    const byRecord = new Map((scenarios ?? []).flatMap(scenario => [scenario.interactionBookmark, ...(Array.isArray(scenario.earlierBookmarks) ? scenario.earlierBookmarks : [])]
        .map(record => [record, scenario.scenarioId])));
    const known = new Set((scenarios ?? []).map(scenario => scenario.scenarioId));
    const cases = document.cases.map(item => {
        const patterns = item.evidence.patternIds.map(id => byPattern.get(id));
        item.evidence.patternIds.forEach((id, index) => { if (!patterns[index]) problems.push({ case: item.id, field: "evidence.patternIds", expected: `ids from wire_eval_patterns for ${document.source.period.from} to ${document.source.period.to}; ${id} isn't one (there are P1 to P${analysis.patterns.length})` }); });
        const linked = item.evidence.interactions.map(entry => {
            const id = entry.interactionId ?? byRecord.get(entry.record);
            if (!id || (!known.has(id) && !hidden.has(id))) problems.push({ case: item.id, field: "evidence.interactions", expected: `interactions WIRE recorded; ${entry.interactionId ?? entry.record} isn't one` });
            if (hidden.has(id)) problems.push({ case: item.id, field: "evidence.interactions", expected: "visible interactions only: one of these is hidden in WIRE", hidden: true });
            const scenario = (scenarios ?? []).find(each => each.scenarioId === id);
            return { interactionId: id, ...(entry.started && { started: entry.started }), wireView: views.request(scenario?.interactionBookmark) };
        });
        const found = patterns.filter(Boolean);
        if (scope && found.some(pattern => !patternInScope(pattern, scope))) {
            problems.push({ case: item.id, field: "evidence.patternIds", expected: "patterns still in the selected scope. Read the patterns again before saving." });
        }
        for (const pattern of found) pattern.interactionIds.forEach(id => used.add(id));
        for (const entry of linked) if (entry.interactionId) used.add(entry.interactionId);
        const interactions = [...found.flatMap(pattern => pattern.evidence), ...linked]
            .filter((entry, index, all) => entry.interactionId && all.findIndex(other => other.interactionId === entry.interactionId) === index).slice(0, 20)
            .map(({ interactionId, toolCallId, started, wireView }) => {
                const request = analysis.shared?.(interactionId, toolCallId);
                return { interactionId, started, wireView, ...(request && { request }) };
            });
        // A link can point to several failures. Only interaction-only cases use every failure at the link.
        const linkedIds = new Set(linked.map(entry => entry.interactionId).filter(Boolean));
        const words = found.length ? found.flatMap(pattern => pattern.recorded.map(reason => reason.recorded))
            : analysis.items.filter(entry => entry.problemClass === "failed" && linkedIds.has(entry.call.interactionId)).map(entry => recordedText(entry.call, [entry.call]));
        const fromWire = [...new Set(words.map(reasoned))];
        const supplied = item.observedFailure.recorded ?? [];
        // A case can also quote WIRE's shorter words for the same error, from a full answer or an earlier one.
        const inAnswer = found.flatMap(pattern => pattern.recorded.map(spoken));
        const reworded = supplied.filter(text => ![...fromWire, ...pointed(words), ...words.map(plain), ...inAnswer].includes(text));
        const { mode, summary, recorded: _supplied, derived: _derived, ...rest } = item.observedFailure;
        return {
            ...item,
            // Severity is WIRE's for the case's patterns (the highest of them), never the agent's own rating.
            ...(found.length && { severity: SEVERITIES.find(level => found.some(pattern => severity(pattern).severity === level)) }),
            observedFailure: { ...rest, recorded: fromWire,
                derived: { summary: summary ?? mode, ...(reworded.length && { notRecorded: reworded }),
                    note: "Written by the agent from WIRE's evidence; only recorded holds WIRE's own words." } },
            evidence: {
                patternIds: item.evidence.patternIds,
                patterns: found.map(pattern => ({ id: pattern.id, tool: pattern.tool, operation: pattern.operation, service: pattern.service, kind: pattern.kindLabel,
                    ...(pattern.recordedAs && { recordedAs: pointed(pattern.recordedAs) }),
                    phrase: pattern.share.phrase, calls: pattern.calls, of: pattern.share.of, unit: pattern.share.unit, interactions: pattern.interactions, when: pattern.when,
                    mcpErrors: pattern.mcpErrors })),
                interactions,
            },
        };
    });
    return problems.length ? { problems } : { document: { ...document, cases }, interactions: [...used] };
}

// The case's text the privacy check reads: everything the agent wrote, not WIRE's recorded errors or references.
function authored(item) {
    const { evidence, observedFailure, ...rest } = item;
    return JSON.stringify({ ...rest, observedFailure: { ...observedFailure, recorded: undefined } });
}

// Ids of cases that repeat a run of the user's own prompt words.
export function verbatimCases(document, runs) {
    if (!runs.size) return [];
    return document.cases.filter(item => {
        const found = words(authored(item)).join(" ");
        return [...runs].some(run => found.includes(run));
    }).map(item => item.id);
}

// The saved file's visuals: SVG bar charts written next to it. SVG shows wherever the Markdown is opened (VS Code's preview,
// GitHub, browsers and most Markdown apps), unlike Mermaid, which VS Code's preview draws only with an extension. Each chart is
// followed by a table of the same numbers, so they stay readable in any viewer.
// A period as WIRE's answers name it: "Nov 7 to Dec 6", with years when it crosses a year or lasts one.
const periodText = ({ from, to }) => /^\d{4}-\d{2}-\d{2}$/.test(from ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(to ?? "") ? periodLabel(from, to) : `${from} to ${to}`;
const SEVERITY_COLORS = { high: "#cf222e", medium: "#9a6700", low: "#57606a" };
const xml = value => String(value).replace(/[<>&"']/g, ch => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;", "'": "&apos;" })[ch]);
// A title in lines of at most 64 characters, so it never runs off the chart.
const wrap = (text, size = 64) => String(text).split(" ").reduce((lines, word) => {
    const last = lines.at(-1);
    if (last && `${last} ${word}`.length <= size) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    return lines;
}, []);
export function svgBars({ title, subtitle, rows, color = "#0969da" }) {
    const titleLines = wrap(title), width = 760, left = 24, barWidth = 520, step = 50;
    const subtitleY = 30 + titleLines.length * 22, top = subtitle ? subtitleY + 22 : subtitleY;
    const max = Math.max(...rows.map(row => row.value), 1);
    const height = top + rows.length * step + 16;
    const bars = rows.map((row, index) => {
        const y = top + index * step, length = Math.max(Math.round(row.value / max * barWidth), 2);
        return `<text x="${left}" y="${y + 12}" font-size="14" fill="#1f2328">${xml(row.label)}</text>`
            + `<rect x="${left}" y="${y + 20}" width="${length}" height="18" rx="3" fill="${row.color ?? color}"/>`
            + `<text x="${left + length + 8}" y="${y + 34}" font-size="13" fill="#1f2328">${xml(row.text)}</text>`;
    }).join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" role="img" aria-label="${xml(title)}">`
        + `<rect width="100%" height="100%" fill="#ffffff"/>`
        + titleLines.map((line, index) => `<text x="${left}" y="${30 + index * 22}" font-size="17" font-weight="600" fill="#1f2328">${xml(line)}</text>`).join("")
        + (subtitle ? `<text x="${left}" y="${subtitleY}" font-size="13" fill="#59636e">${xml(subtitle)}</text>` : "")
        + bars + "</svg>\n";
}

/**
 * The charts a saved eval-case file shows: problem calls by kind (share of all calls), the cases by severity, and each
 * pattern the cases rely on as a share of its tool's calls. Returns each chart's name, title and rows for the SVG and table.
 */
export function evalCharts(document, summary, { timeZoneName }) {
    const scoped = scopeText(document.source.filters);
    const when = `${periodText(document.source.period)}, ${timeZoneName}`;
    const charts = [];
    const tied = summary.byKind?.[1] && summary.byKind[1].calls === summary.byKind[0].calls;
    if (summary.byKind?.length) charts.push({ name: "kinds", title: tied ? "Work IQ tool calls with a problem, by kind" : `${summary.byKind[0].label}: ${summary.byKind[0].phrase}`,
        subtitle: `Work IQ tool calls with a problem, by kind${scoped ? `, ${scoped}` : ""}, ${when}`, head: ["Kind of problem", "Share of Work IQ tool calls"],
        rows: summary.byKind.map(kind => ({ label: kind.label, value: kind.calls, text: kind.phrase })) });
    const total = document.cases.length;
    const severities = SEVERITIES.map(level => ({ level, count: document.cases.filter(item => item.severity === level).length })).filter(entry => entry.count);
    const top = [...severities].sort((a, b) => b.count - a.count)[0];
    // A chart only when it shows a difference: at least 4 cases and not every severity equal. Otherwise one plain line says it.
    const differs = total >= 4 && new Set(severities.map(entry => entry.count)).size > 1;
    if (severities.length && !differs) charts.push({ name: "severity", line: `Severity: ${severities.map(({ level, count }) => `${count} ${level}`).join(", ")}.` });
    else if (severities.length) charts.push({ name: "severity", title: severities.length === 1 || top.count > severities.find(entry => entry !== top)?.count
        ? `${top.level[0].toUpperCase()}${top.level.slice(1)} severity: ${phraseOf(top.count, total, "case")}` : "Suggested cases by severity",
        subtitle: `${unit(total, "suggested case")} in this file`, head: ["Severity", "Share of cases"],
        rows: severities.map(({ level, count }) => ({ label: level[0].toUpperCase() + level.slice(1), value: count, text: phraseOf(count, total, "case"), color: SEVERITY_COLORS[level] })) });
    const patterns = [...new Map(document.cases.flatMap(item => item.evidence.patterns ?? []).map(pattern => [pattern.id, pattern])).values()];
    if (patterns.length) {
        const rows = patterns.sort((a, b) => b.calls / b.of - a.calls / a.of).map(pattern => ({ label: `${pattern.tool} · ${pattern.kind}${pattern.recordedAs ? ` (${pattern.recordedAs})` : ""}`,
            value: pattern.calls / pattern.of, text: pattern.phrase }));
        charts.push({ name: "patterns", title: `${rows[0].label}: ${rows[0].text}`,
            subtitle: `Each pattern's share of its tool's calls, ${when}`, head: ["Pattern", "Share of that tool's calls"], rows });
    }
    return charts;
}

const bullet = items => items.map(item => `- ${item}`).join("\n");
// The read a file's cases were drawn from, when it was narrower than every call ("workiq-ask only").
const scopeText = filters => { const parts = [filters?.tool, filters?.service, filters?.kind && kindLabel(filters.kind)].filter(Boolean); return parts.length ? `${parts.join(", ")} only` : null; };
const fence = value => { const ticks = "`".repeat(Math.max(3, ...[...String(value).matchAll(/`+/g)].map(match => match[0].length + 1))); return `${ticks}text\n${value}\n${ticks}`; };
const cell = value => String(value).replaceAll("|", "\\|").replaceAll("\n", " ");

export function renderEvalCases(document, { origin, savedAt, timeZoneName, charts = [] }) {
    const { source } = document;
    const link = view => (origin && safeView(view) ? `${origin}${safeView(view)}` : null);
    const sections = document.cases.map(item => [
        `## ${item.id} · ${item.title}`,
        `**Suggested** · ${item.failureClass} · severity ${item.severity} · intent: ${item.intentCategory}`,
        item.scenario,
        "**Input template**", fence(item.input.promptTemplate),
        bullet(Object.entries(item.input.placeholders ?? {}).map(([name, description]) => `\`{${name}}\`: ${description}`)),
        ...(item.input.turns?.length ? ["**Conversation shape**", bullet(item.input.turns)] : []),
        "**Preconditions and data**", bullet([...item.preconditions, ...(item.dataShape ? [item.dataShape] : [])]),
        "**Expected behavior**", bullet(item.expectedBehavior),
        "**Pass criteria**", "| Check | Grader |\n|---|---|\n" + item.passCriteria.map(entry => `| ${cell(entry.check)} | ${entry.grader} |`).join("\n"),
        "**Observed in WIRE**",
        ...(item.observedFailure.recorded.length ? ["Recorded word for word:", ...item.observedFailure.recorded.map(fence)] : ["WIRE recorded no error text for this case."]),
        `Summary (derived, not recorded): ${item.observedFailure.derived.summary}`,
        ...(item.observedFailure.derived.notRecorded?.length ? [`Also described (derived, not WIRE's words): ${item.observedFailure.derived.notRecorded.join("; ")}`] : []),
        "**Evidence**", bullet([
            ...item.evidence.patterns.map(pattern => `${pattern.tool}${pattern.operation ? ` ${pattern.operation}` : ""}, ${pattern.kind}: ${pattern.phrase}, ${unit(pattern.interactions, "interaction")}, ${pattern.when}`),
            ...item.evidence.interactions.map(entry => (link(entry.wireView) ? `[${entry.started ?? entry.interactionId}](${link(entry.wireView)})` : `\`${entry.interactionId}\``)
                + (entry.request ? ` · Request: ${entry.request}` : "")),
        ]),
    ].filter(part => part !== "").join("\n\n"));
    return [
        "# Suggested Work IQ eval cases",
        `From WIRE's recorded Work IQ activity, ${periodText(source.period)} (${timeZoneName})${scopeText(source.filters) ? `, ${scopeText(source.filters)}` : ""}${source.basis ? `, ${source.basis}` : ""}. `
            + `Saved ${savedAt}. Every case is a suggestion, generalized from patterns of failed interactions; no user prompt appears in it. Nothing was saved in WIRE.`,
        ...(charts.length ? ["## At a glance", ...charts.flatMap(chart => chart.line ? [chart.line] : [`![${chart.title}](${chart.file})`,
            `| ${chart.head.join(" | ")} |\n|---|---|\n${chart.rows.map(row => `| ${cell(row.label)} | ${cell(row.text)} |`).join("\n")}`])] : []),
        ...sections,
        ...(document.limits?.length ? ["## What the evidence can't show", bullet(document.limits)] : []),
        "## Machine-readable cases", "```json\n" + JSON.stringify(document, null, 2) + "\n```",
        "",
    ].join("\n\n");
}
