// Countable facts about each failed Work IQ call, from retained records only.
// The card, the calls reader and the WIRE agent read the same facts; none of them infer a cause.
import { buildActivityAnalytics } from "./activity-analytics.mjs";
import { recognizedOperations } from "./analytics.mjs";
import { graphTargetParts } from "./graph.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { promptAuthorship } from "./prompt-authorship.mjs";
import { chatOrigin } from "./retained-population.mjs";
import { recordedCalendarInstant, time } from "./time.mjs";

const results = createRecordedResults({ screen: true });

// The card's fields of the shared failure reading; the plugin and analytics read the same one.
function recordedReason(recorded) {
    return { status: recorded?.status ?? null, codes: recorded?.codes ?? [], mcpError: recorded?.mcpError ?? null,
        signal: recorded?.signal ?? null, message: recorded?.message ?? null, messageStatus: recorded?.messageStatus ?? null };
}

function indexedCalls(records, { unique = false } = {}) {
    const calls = new Map();
    for (const record of records) for (const call of record.toolCalls ?? []) {
        if (!call?.toolCallId) continue;
        const key = JSON.stringify([record.scenarioId, call.toolCallId]);
        calls.set(key, unique && calls.has(key) ? null : call);
    }
    return row => calls.get(JSON.stringify([row.scenarioId, row.toolCallId]));
}

function callTextStatus(failure, own) {
    if (own) return own.redacted ? "redacted" : own.partial ? "partial" : "recorded";
    const status = failure?.diagnostic?.status;
    if (status && !["recorded", "redacted"].includes(status)) return status;
    if (["sensitive-excluded", "size-excluded", "unsupported-format", "not-supplied"].includes(failure?.messageStatus)) return failure.messageStatus;
    if (!failure?.diagnostic && (failure?.messageStatus === "text-excluded"
        || ["error-details-excluded", "result-content-excluded"].includes(failure?.reason))) return "not-kept";
    return "not-recorded";
}

// Compare retained fields, never the reader's summary, a request ID or a diagnosis borrowed from another call.
function comparisonEvidence(row, call) {
    const reading = row.failureReading, words = results.keptWords(call);
    const own = words.find(word => word.owner === "call" && word.text);
    const failure = call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
    const result = call?.resultEvidence?.version === 1 ? call.resultEvidence : null;
    const kind = ["unknown", "not-recorded", "not-kept", "withheld", "unreadable"].includes(row.failureKind) ? null : row.failureKind;
    const returned = reading?.returned ?? [];
    const visible = owner => words.filter(word => word.owner === owner && word.text).map(word => word.text);
    const diagnostics = words.filter(word => word.owner === "entry");
    return { messageStatus: callTextStatus(failure, own), text: own?.text, coverage: results.returnedCoverage(call)?.state,
        fields: {
            codes: reading?.codes, httpStatus: reading?.status ?? (result?.statusConflict ? null : result?.statusCode),
            signal: reading?.signal, mcpError: reading?.mcpError,
            callKind: row.failureBasis === "call" ? kind : null, returnedEntryKind: row.failureBasis === "returned-entry" ? kind : null,
            detailMessages: visible("detail"), resultMessages: visible("result"), resultDetailMessages: visible("result-detail"),
            returnedEntryMessages: visible("entry"), returnedEntryDetailMessages: visible("entry-detail"),
            returnedEntryCodes: returned.map(item => item.code), returnedEntryStatuses: returned.map(item => item.status),
            returnedDiagnosticCodes: diagnostics.map(item => item.code), returnedDiagnosticStatuses: diagnostics.map(item => item.status),
        } };
}

function compareEvidence(target, other) {
    const callMessage = !target.text || !other.text ? "unavailable" : target.text !== other.text ? "differentVisibleText"
        : target.messageStatus === "recorded" && other.messageStatus === "recorded" ? "sameRecordedText" : "sameVisibleTextOnly";
    const evidence = { callMessage, otherCallMessageStatus: other.messageStatus, ...(other.coverage && { otherReturnedEntries: other.coverage }) };
    const values = value => new Set([].concat(value).filter(item => item != null));
    for (const [name, field] of Object.entries(target.fields)) {
        const left = values(field), right = values(other.fields[name]);
        if (!left.size && !right.size) continue;
        const visible = name.endsWith("Messages");
        evidence[name] = !left.size || !right.size ? "unavailable"
            : sameNames(left, right) ? visible ? "sameVisibleValues" : "same"
            : [...left].some(item => right.has(item)) ? "someSharedValues"
            : visible ? "differentVisibleValues" : "different";
    }
    return evidence;
}

// A message can match across several evidence groups. Partition its calls once by their normalized starts.
function messageMembers(target) {
    return { startedBefore: target.startedAt ? [] : null, startedAfter: target.startedAt ? [] : null,
        sameStart: target.startedAt ? [] : null, orderUnknown: [], earlierToolUnknown: [],
        earlierCallsByOtherTool: target.startedAt && recognizedOperations.tools.includes(target.tool) ? {} : null };
}

function addMessageMember(members, target, row) {
    const order = !target.startedAt || !row.startedAt ? "orderUnknown"
        : row.startedAt < target.startedAt ? "startedBefore" : row.startedAt > target.startedAt ? "startedAfter" : "sameStart";
    members[order].push(row.id);
    if (order !== "startedBefore" || !members.earlierCallsByOtherTool || row.tool === target.tool) return;
    if (!recognizedOperations.tools.includes(row.tool)) members.earlierToolUnknown.push(row.id);
    else (members.earlierCallsByOtherTool[row.tool] ??= []).push(row.id);
}

// One selected call against the other failures in this snapshot. No pair table and no transitive matches.
// Return members, not totals: only the plugin knows which cards the user has hidden.
export function buildFailureComparison(rows, records, { interactionId, toolCallId }) {
    const failures = rows.filter(row => row.outcome === "failure");
    const target = failures.find(row => row.scenarioId === interactionId && (!toolCallId || row.toolCallId === toolCallId));
    if (!target) return null;
    const callFor = indexedCalls(records), read = row => comparisonEvidence(row, callFor(row));
    const selected = read(target), groups = new Map();
    const messageMatches = selected.text ? {
        ...(selected.messageStatus === "recorded" && { sameRecordedText: messageMembers(target) }),
        sameVisibleTextOnly: messageMembers(target),
    } : null;
    for (const row of failures) {
        if (row === target) continue;
        const evidence = compareEvidence(selected, read(row)), key = JSON.stringify(evidence);
        const matches = messageMatches?.[evidence.callMessage];
        if (matches) addMessageMember(matches, target, row);
        if (!groups.has(key)) groups.set(key, { evidence, rowIds: [] });
        groups.get(key).rowIds.push(row.id);
    }
    const priority = ({ evidence }) => evidence.callMessage === "sameRecordedText" ? 0 : evidence.callMessage === "sameVisibleTextOnly" ? 1
        : Object.values(evidence).some(value => ["same", "sameVisibleValues", "someSharedValues"].includes(value)) ? 2 : 3;
    return { targetId: target.id, targetCallMessageStatus: selected.messageStatus, ...(selected.coverage && { targetReturnedEntries: selected.coverage }),
        meaning: "Each field compares visible values with this call. Counts overlap across fields. Fields absent on both sides are omitted. Agreement doesn’t establish a common cause or whether anything took effect.",
        messageMatches, groups: [...groups.values()].sort((a, b) => priority(a) - priority(b)).map(group => ({ ...group, examples: priority(group) < 3 })) };
}

// Same tool and same kind of failure. An unrecognized error matches only one recorded the same way in every part but its request ID.
function recurrenceKey(row, kind, call) {
    const recorded = () => [call?.failureEvidence, call?.resultEvidence?.statusCode, call?.resultEvidence?.diagnostic,
        (call?.apiResults ?? []).map(({ statusCode, errorCode, errorDiagnostic }) => [statusCode, errorCode, errorDiagnostic])];
    return JSON.stringify([row.tool, kind === "unknown" ? recorded() : kind], (key, value) => key === "requestId" ? undefined : value);
}

function span(values) {
    const sorted = values.filter(value => typeof value === "string").sort();
    return { firstAt: sorted[0] ?? null, lastAt: sorted.at(-1) ?? null };
}

const TARGET_ARGUMENTS = new Set(["entityUrls", "entityUrl", "path", "functionUrl", "actionUrl", "parentUrl"]);
const LISTED_PARAMETERS = new Set(["$select", "$expand"]);

// Undefined when the copy says nothing about a path; null when it supplies targets but not one concrete path.
function onlyPath(call) {
    const args = call?.requestArgs ?? {};
    if (typeof args !== "object" || Array.isArray(args)) return null;
    if (args.entityUrls !== undefined && (!Array.isArray(args.entityUrls) || !args.entityUrls.length)) return null;
    const values = [...TARGET_ARGUMENTS].filter(name => Object.hasOwn(args, name)).flatMap(name => name === "entityUrls" ? args[name] : [args[name]]);
    if (call?.requestedApiPath != null) values.push(call.requestedApiPath);
    if (!values.length) return undefined;
    const paths = new Set(values.map(value => {
        const { path, version } = graphTargetParts(value);
        if (!path || /[{}]|%7[bd]|\[withheld/i.test(path)) return null;
        return version ? `/${version}${path}` : path;
    }));
    return paths.size === 1 ? [...paths][0] : null;
}

// Analytics puts the counted call first. Visible copies can dispute each fact
// they record, but can't supply a missing fact or veto one by omission.
function comparisonCalls(copies, visible = () => true) {
    const known = new Map();
    function qualify(row) {
        const sources = copies.get(row.id)?.filter(({ record }) => visible(record));
        if (!row.toolCallId || !row.sourceOrigin || !row.startedAt || !sources?.length || sources.some(({ record, call }) =>
            record.sourceSessionId !== row.sourceSessionId || chatOrigin(record) !== row.sourceOrigin || call.tool !== row.tool
            || call.toolCallId && call.toolCallId !== row.toolCallId
            || call.startedAt != null && recordedCalendarInstant(call.startedAt) !== row.startedAt)) return null;
        const calls = sources.map(source => source.call);
        const conflicts = key => new Set(calls.map(call => call[key]).filter(Boolean)).size > 1;
        if (conflicts("startEventId")) return null;
        const [primary, ...others] = calls;
        let path = onlyPath(primary), end = recordedCalendarInstant(primary.completedAt);
        for (const copy of others) {
            const other = onlyPath(copy);
            if (other !== undefined && other !== path) path = null;
            if (copy.completedAt != null && recordedCalendarInstant(copy.completedAt) !== end) end = null;
        }
        return { path: path ?? null, end: end && end >= row.startedAt && !conflicts("completionEventId") ? end : null };
    }
    return row => {
        if (!known.has(row.id)) known.set(row.id, qualify(row));
        return known.get(row.id);
    };
}

// A batch can name this operation without identifying one concrete path. Null means it might match.
function operationMatch(tool, operation, row) {
    if (!operation && ["workiq-ask", "workiq-retrieve", "workiq-search_paths", "workiq-list_agents"].includes(tool)) return true;
    const known = path => path?.startsWith("/");
    if (!known(operation)) return null;
    if (row.endpoint?.path === operation || row.targets?.some(target => target?.path === operation)) return true;
    return !known(row.endpoint?.path) && (!row.targets?.length || row.targets.some(target => !known(target?.path))) ? null : false;
}

// At most one comparison per canonical failure, never a table of candidate pairs.
// An earlier possible match or tied starts prevent assigning a path or end comparison to one peer.
function firstMatches(anchors, rows, comparison, undated) {
    const byChat = Map.groupBy(rows, row => row.sourceSessionId);
    const matches = new Map();
    for (const row of anchors) {
        if (row.outcome !== "failure" || !row.startedAt || !row.sourceSessionId) continue;
        const operation = row.endpoint?.path;
        let first, uncertain;
        for (const other of byChat.get(row.sourceSessionId) ?? []) {
            if (row.id === other.id || row.tool !== other.tool || row.sourceOrigin !== other.sourceOrigin
                || other.startedAt && other.startedAt < row.startedAt) continue;
            const match = operationMatch(row.tool, operation, other);
            if (match === false) continue;
            if (!other.startedAt) undated?.add(row.id);
            const at = other.startedAt ?? row.startedAt;
            if (!match || at === row.startedAt || at === first?.startedAt) {
                if (!uncertain || at < uncertain) uncertain = at;
            } else if (!first || at < first.startedAt) first = other;
        }
        if (!first) continue;
        const failed = comparison(row), peer = comparison(first);
        if (!failed || !peer || uncertain && first.startedAt >= uncertain) {
            matches.set(row.id, null);
            continue;
        }
        const { path: left, end } = failed, right = peer.path;
        const path = !operation ? null : !left || !right ? "unknown" : left === right ? "same" : "different";
        const order = !end ? "unknown" : first.startedAt < end ? "before" : first.startedAt > end ? "after" : "at";
        matches.set(row.id, { peerId: first.id, peerScenarioId: first.scenarioId, peerStartedAt: first.startedAt, outcome: first.outcome, path, order });
    }
    return matches;
}

export function scopedFirstMatches(anchors, rows, scenarios, requests, hidden, copies) {
    const refs = new Set(hidden);
    const excluded = new Set(scenarios.filter(item => refs.has(item.cardVisibilityRef)).map(item => item.scenarioId));
    for (const request of requests) {
        if (excluded.has(request.scenarioId)) for (const alias of request.aliases ?? []) excluded.add(alias);
    }
    const visible = row => !excluded.has(row.scenarioId);
    const comparison = comparisonCalls(copies, visible), undated = new Set();
    const failures = anchors.filter(row => visible(row) && row.outcome === "failure");
    const first = firstMatches(failures, rows.filter(visible), comparison, undated);
    const matches = [], unresolved = [];
    for (const row of failures) {
        const match = first.get(row.id);
        const anchor = { id: row.id, scenarioId: row.scenarioId, startedAt: row.startedAt, end: comparison(row)?.end ?? null };
        if (match) matches.push({ ...anchor, ...match });
        else if (match === null || undated.has(row.id) || !anchor.end)
            unresolved.push({ ...anchor, unclear: match === null, undated: undated.has(row.id) });
    }
    return { matches, unresolved };
}

// Argument and query names only, never their values: "sessionId" or "$select:attachments".
function argumentNames(call) {
    const names = new Set(Object.keys(call?.requestArgs ?? {}).filter(key => !TARGET_ARGUMENTS.has(key)).map(key => "argument:" + key));
    const args = call?.requestArgs ?? {};
    const first = typeof call?.requestedApiPath === "string" ? call.requestedApiPath
        : [args.entityUrls?.[0], args.entityUrl, args.path].map(value => typeof value === "string" ? value : value?.path).find(value => typeof value === "string");
    const path = first ?? "";
    const query = path.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
    for (const part of query.split("&").filter(Boolean)) {
        const [rawName, rawValue = ""] = part.split("=");
        let name, value;
        try { name = decodeURIComponent(rawName); value = decodeURIComponent(rawValue); } catch { continue; }
        if (!/^\$?[A-Za-z][\w.-]{0,40}$/.test(name)) continue;
        names.add("parameter:" + name);
        if (LISTED_PARAMETERS.has(name)) for (const field of value.split(",")) {
            const clean = field.trim();
            if (/^[A-Za-z][\w.@-]{0,80}$/.test(clean)) names.add(`field:${name}:${clean}`);
        }
    }
    return names;
}

function sameNames(left, right) {
    return left.size === right.size && [...left].every(name => right.has(name));
}

// What WIRE kept after these failed calls in the same chat, and how they compare with completed calls like them.
// "Later" starts at the group's first failed call, so the group's own later calls count too, whether or not one had failed yet: the same rule
// the WIRE agent's eval patterns use for "called again".
function laterFacts(members, rows, calls, kind, matches, comparison) {
    const [first] = members, tool = first.row.tool ?? null, operation = first.row.endpoint?.path ?? null;
    const ids = new Set(members.map(member => member.row.id));
    const starts = members.map(member => member.row.startedAt).filter(value => typeof value === "string").sort();
    const after = starts[0] ?? null, last = starts.length === members.length ? starts.at(-1) : null;
    // A batched call that included this operation counts as a later call to it; its completion is the call's, not each target's.
    const same = row => row.tool === tool && operationMatch(tool, operation, row) === true;
    // Calls whose own operation WIRE can't tell apart from this one.
    const unclear = row => operationMatch(tool, operation, row) === null;
    const like = row => !ids.has(row.id) && same(row);
    const inChat = first.row.sourceSessionId && after ? rows.filter(row => row.tool === tool
        && row.sourceSessionId === first.row.sourceSessionId && row.sourceOrigin === first.row.sourceOrigin) : [];
    const candidates = inChat.filter(row => typeof row.startedAt === "string" && row.startedAt > after);
    // Not counted as later, but any of these might be.
    const undated = inChat.some(row => typeof row.startedAt !== "string" && (same(row) || unclear(row)));
    const later = candidates.filter(same).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const unresolved = candidates.some(unclear);
    const done = later.filter(row => row.outcome === "success"), next = done[0] ?? null;
    // Whether a completed match started after every failure here, not only after the first. False only when nothing WIRE kept could be one.
    const afterAll = last !== null && done.some(row => row.startedAt > last);
    const unsure = last === null || unresolved || undated || later.some(row => row.startedAt > last && !["success", "failure"].includes(row.outcome));
    // That match started first, whenever it finished. Its end is its own: none when not recorded, before its start, or matches that started together ended apart.
    const endOf = row => comparison(row)?.end ?? null;
    const ends = new Set(done.filter(row => row.startedAt === next.startedAt).map(endOf)), [end] = ends.size === 1 ? ends : [];
    const completed = next && { ...(end ? { runSpan: `${next.startedAt}/${end}` } : { laterCallStarted: next.startedAt }), completedAfterAll: afterAll || (unsure ? null : false) };
    const gap = next ? Date.parse(next.startedAt) - Date.parse(after) : null;
    // Only for the one later call that completed, on the one path every failed call here asked for. Anything else proves neither a match nor a difference.
    const path = done.length === 1 ? comparison(next)?.path ?? null : null;
    const outside = later.filter(row => !ids.has(row.id));
    // How many of these calls started after another of them had failed. Null when any start or end can't be used, so nothing is said.
    const times = members.map(({ row }) => ({ start: row.startedAt, end: endOf(row) }));
    const usable = times.length > 1 && times.every(({ start, end }) => typeof start === "string" && typeof end === "string" && end >= start);
    const startedAfterFailure = usable ? times.filter(({ start }) => times.some(({ end }) => start > end)).length : null;
    const comparisons = members.filter(({ row }) => matches.has(row.id)).map(({ row }) => matches.get(row.id));
    const parts = Map.groupBy(comparisons, match => JSON.stringify(match && [match.outcome, match.path, match.order]));
    const facts = {
        ...(comparisons.length && { firstMatches: [...parts.values()].map(group => {
            const { outcome, path, order } = group[0] ?? {};
            return { count: group.length, outcome, path, order };
        }) }),
        ...(unresolved && { laterOperationUnknown: true }),
        laterInChat: unresolved ? (later.length ? { confirmed: true, completionConfirmed: Boolean(next), ...completed } : null)
            : first.row.sourceSessionId && after ? {
            calls: later.length, repeats: later.filter(row => ids.has(row.id)).length, completed: done.length,
            ...(startedAfterFailure !== null && { startedAfterFailure }),
            ...(outside.length && { unknownResults: outside.some(row => !["success", "failure"].includes(row.outcome)) }),
            // Every form takes the same room, so none of them moves what a full answer has to leave out.
            ...(end ? { gapMs: gap } : { laterCallStartAfterMs: gap }), ...completed,
            sameTarget: path !== null && members.every(({ row }) => comparison(row)?.path === path) || null,
        } : null,
    };
    if (operation) {
        const completed = rows.filter(row => like(row) && row.endpoint?.path === operation && row.outcome === "success").map(row => argumentNames(calls(row)));
        const failedNames = members.map(member => argumentNames(member.call));
        const used = new Set(failedNames.flatMap(names => [...names]));
        // "The same names" is only meaningful when the failed calls themselves agree.
        const uniform = failedNames.every(names => sameNames(names, failedNames[0]));
        facts.arguments = {
            completed: completed.length,
            onlyFailed: [...used].filter(name => completed.length && completed.every(names => !names.has(name))).sort(),
            sameAsCompleted: uniform ? completed.filter(names => sameNames(names, failedNames[0])).length : null,
        };
    }
    if (kind === "timeout") {
        const longest = Math.max(...members.map(member => member.row.durationMs).filter(Number.isFinite));
        const timed = rows.filter(row => row.tool === tool && Number.isFinite(row.durationMs));
        const longer = timed.filter(row => !ids.has(row.id) && row.outcome === "success" && row.durationMs > longest);
        if (Number.isFinite(longest)) facts.durations = {
            calls: timed.length, longerCompleted: longer.length,
            longestCompletedMs: Math.max(0, ...timed.filter(row => row.outcome === "success").map(row => row.durationMs)) || null,
        };
    }
    return facts;
}

// The one recorded request, by its chat and prompt, that a call belongs to, from the copies WIRE matched when it counted the call once.
// A copy without a prompt doesn't compete with one that names it. Null when the copies' records and saved links name different prompts, or
// WIRE recorded that those links disagree.
function requestOf(copies) {
    const prompts = new Set(copies.flatMap(({ record, call }) => [record.userPrompt?.sourceEventId, call.promptLink?.promptEventId, call.delegation?.promptEventId].filter(Boolean)));
    const disputed = prompts.size > 1 || copies.some(({ record: { userPrompt }, call }) => userPrompt?.capture?.conflict || userPrompt?.capture?.reason === "ambiguous-link"
        || call.delegation?.conflict || call.promptLink && call.delegation);
    const records = copies.map(({ record }) => record), named = records.filter(record => record.userPrompt?.sourceEventId);
    const requests = new Set((named.length ? named : records).map(promptAuthorship.interactionIdentity));
    return !disputed && requests.size === 1 ? [...requests][0] : null;
}

export function buildFailureFacts(records) {
    const copies = new Map(), rows = buildActivityAnalytics(records, { layer: "tool", filters: { scope: "all", includeMetadata: true }, copies }).rows;
    const callFor = indexedCalls(records, { unique: true });
    const members = row => row.scenarioIds?.length ? row.scenarioIds : [row.scenarioId];
    const byInteraction = new Map(), recurrence = new Map(), toolCalls = new Map(), failed = [];
    for (const row of rows) {
        toolCalls.set(row.tool, (toolCalls.get(row.tool) ?? 0) + 1);
        for (const id of members(row)) {
            if (!byInteraction.has(id)) byInteraction.set(id, []);
            byInteraction.get(id).push(row);
        }
        if (row.outcome !== "failure") continue;
        const call = callFor(row);
        const kind = row.failureKind, key = recurrenceKey(row, kind, call);
        failed.push({ row, call, reason: recordedReason(row.failureReading), kind, key });
        if (!recurrence.has(key)) recurrence.set(key, { failed: 0, interactions: new Set(), uncertain: false, times: [] });
        const entry = recurrence.get(key);
        const request = requestOf(copies.get(row.id));
        entry.failed++; entry.times.push(row.startedAt);
        if (request) entry.interactions.add(request); else entry.uncertain = true;
    }
    const retained = span(rows.map(row => row.startedAt));
    const facts = new Map(), groupMembers = new Map();
    for (const fact of failed) for (const id of members(fact.row)) {
        if (!facts.has(id)) {
            const own = byInteraction.get(id), count = key => own.filter(row => row.outcome === key).length;
            facts.set(id, {
                version: 1, unit: "Work IQ tool calls", retainedFrom: retained.firstAt, retainedTo: retained.lastAt,
                calls: { total: own.length, completed: count("success"), failed: count("failure"), noResult: count("unknown"),
                    other: own.length - count("success") - count("failure") - count("unknown") },
                failures: new Map(),
            });
        }
        const own = facts.get(id), { row, reason, kind, key } = fact;
        const group = JSON.stringify([key, row.endpoint?.path ?? null, reason.message, reason.status, reason.codes]);
        if (!own.failures.has(group)) {
            const sameTool = byInteraction.get(id).filter(other => other.tool === row.tool);
            const seen = recurrence.get(key);
            own.failures.set(group, {
                toolCallIds: [], tool: row.tool ?? null, operation: row.endpoint?.path ?? null, service: row.workload ?? null, kind,
                ...reason, durationsMs: [], limit: results.failureLimit(kind),
                sameToolHere: { calls: sameTool.length, completed: sameTool.filter(other => other.outcome === "success").length },
                // `interactions` is only ever exact: with a call whose request WIRE can't tell, it's null beside the number the other calls prove.
                recurrence: { failed: seen.failed, interactions: seen.uncertain ? null : seen.interactions.size,
                    ...(seen.uncertain && seen.interactions.size && { interactionsAtLeast: seen.interactions.size }), ...span(seen.times),
                    toolCalls: toolCalls.get(row.tool) ?? 0 },
            });
        }
        const entry = own.failures.get(group);
        entry.toolCallIds.push(row.toolCallId);
        if (Number.isFinite(row.durationMs)) entry.durationsMs.push(row.durationMs);
        if (!groupMembers.has(entry)) groupMembers.set(entry, []);
        groupMembers.get(entry).push(fact);
    }
    const comparison = comparisonCalls(copies);
    const matches = firstMatches(failed.map(item => item.row), rows, comparison);
    for (const [entry, members] of groupMembers) Object.assign(entry, laterFacts(members, rows, callFor, entry.kind, matches, comparison));
    return new Map([...facts].map(([id, value]) => [id, { ...value, failures: [...value.failures.values()] }]));
}

// The card's own sentences for these facts, in the reader's time zone: the WIRE agent repeats
// exactly what the card's Problem block says instead of rewording the numbers.
export function shownFailureFacts(facts, { timeZone, locale } = {}) {
    const day = value => new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric" }).format(new Date(value));
    const moment = value => time.formatStart(value, { timeZone: timeZone ?? time.detect().timeZone, locale });
    return {
        completion: results.runCompletion(facts),
        failures: facts.failures.map(entry => {
            // The bytes of these sentences that an answer doesn't count against its room for failures.
            let uncounted = 0;
            const added = (text, instead = "") => { uncounted += Buffer.byteLength(text) - Buffer.byteLength(instead); };
            const sentences = results.failureFacts(facts, entry.toolCallIds, { day, added }) ?? [];
            const insights = results.failureInsights(facts, entry.toolCallIds, { day, moment, added }).map(({ lead, text }) => ({ lead, text }));
            return { toolCallIds: entry.toolCallIds, sentences, insights, ...(uncounted && { uncounted }) };
        }),
    };
}
