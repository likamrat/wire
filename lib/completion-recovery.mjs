import { isDeepStrictEqual } from "node:util";
import { textFindings } from "./privacy.mjs";
import { eventIdentity, filterDeletedEvents, filterDeletedRecords } from "./deletion-identities.mjs";
import { time } from "./time.mjs";
import { retainToolTokens } from "./usage-receipts.mjs";
import { LARGE_LINE_LIMITS } from "./collector-io.mjs";
import { recordedCallFacts } from "../web/copilot-facts.mjs";
import { recordedNextPage } from "../web/fetch-patterns.mjs";

// Raise when the history reader or this matcher accepts results it used to refuse. Ordinary collection then rereads,
// once and within its read budget, each whole chat that still has a saved Work IQ call without a result, whatever its age.
// 1: newer Copilot fields (readOnly, MCP _meta, postToolUse toolCallId), entries up to 64 MiB, read back from inside a hook,
// parser pages proportional to an entry's size.
// 2: saved calls from before the collection window (version 1 rechecked only calls inside it).
export const COMPLETION_QUALIFICATION_VERSION = 2;
// Only a call WIRE already saved can take a result, so its age doesn't widen what collection adds.
export const SAVED_CALL_SINCE = "1970-01-01T00:00:00.000Z";
// Raise when the failure decoder reads an error shape it used to refuse. Collection then reads each collected chat that has
// a failed Work IQ call saved without a readable reason again from its start, once, and keeps what that call's own completion
// now gives. 1: session-tagged batch and retrieval envelopes with added fields, and Copilot's MCP transport HTTP errors.
// 2: Work IQ's request ID, for failed calls saved before WIRE kept it.
export const FAILURE_REASON_READ_VERSION = 2;
// An older decoder kept only "failure" and couldn't read the error it was sent; nothing else about the call says why.
export const hasDroppedFailureReason = call => call?.reportedOutcome === "failed" && call.toolSucceeded === false
    && typeof call.tool === "string" && call.tool.startsWith("workiq-")
    && typeof call.completionEventId === "string" && typeof call.startEventId === "string" && typeof call.toolCallId === "string"
    && call.failureEvidence?.version === 1 && call.failureEvidence.code === "failure"
    && call.failureEvidence.diagnostic?.source === "completion-error" && call.failureEvidence.diagnostic.status === "unsupported-format"
    && !call.apiResults?.length && call.resultEvidence?.diagnostic == null;
const errorCarriers = call => ({ failureEvidence: call?.failureEvidence ?? null, resultEvidence: call?.resultEvidence ?? null, apiResults: call?.apiResults ?? [] });
const withoutRequestIds = value => JSON.parse(JSON.stringify(value, (key, item) => key === "requestId" ? undefined : item));
const hasRequestId = call => JSON.stringify(errorCarriers(call)).includes('"requestId":"');
// A failed call saved before WIRE kept Work IQ's request ID. Only an error message WIRE could read can carry one;
// a sensitive message is never read, and a call without a message has none to give.
export const lacksRequestId = call => call?.reportedOutcome === "failed" && call.toolSucceeded === false
    && typeof call.tool === "string" && call.tool.startsWith("workiq-")
    && typeof call.completionEventId === "string" && typeof call.startEventId === "string" && typeof call.toolCallId === "string"
    && call.failureEvidence?.version === 1 && ["text-excluded", "size-excluded"].includes(call.failureEvidence.messageStatus) && !hasRequestId(call);
// A failed call whose Work IQ error the privacy screen withheld whole, saved before WIRE kept its entries' statuses and codes.
export const lacksWithheldCodes = call => call?.reportedOutcome === "failed" && call.toolSucceeded === false
    && typeof call.tool === "string" && call.tool.startsWith("workiq-")
    && typeof call.completionEventId === "string" && typeof call.startEventId === "string" && typeof call.toolCallId === "string"
    && call.failureEvidence?.version === 1 && call.failureEvidence.code === "failure"
    && call.failureEvidence.diagnostic?.status === "sensitive-excluded" && !call.apiResults?.length;
export const needsFailureReread = call => hasDroppedFailureReason(call) || lacksRequestId(call) || lacksWithheldCodes(call);
// What a call still needs from its reread, so a call saved again without it is read again.
export const failureRereadKey = call => (hasDroppedFailureReason(call) ? "reason:" : lacksWithheldCodes(call) ? "codes:" : "request-id:") + call.toolCallId;
// The same completion read again under the current decoder may replace only those error fields, and only with a readable reason,
// or add Work IQ's request ID when every other saved error fact reads back exactly as it was saved.
export function redecodedFailure(previous, incoming) {
    if (incoming?.completionEventId !== previous?.completionEventId || incoming.reportedOutcome !== "failed") return null;
    const errorFields = ["order", "failureEvidence", "apiResults", "resultEvidence"];
    const rest = call => Object.fromEntries(Object.entries(call).filter(([key]) => !errorFields.includes(key)));
    if (!isDeepStrictEqual(rest(previous), rest(incoming))) return null;
    if (hasDroppedFailureReason(previous) && !hasDroppedFailureReason(incoming)) {
        const readable = incoming.apiResults?.length > 0 || incoming.failureEvidence?.code !== "failure"
            || ["recorded", "redacted"].includes(incoming.failureEvidence?.diagnostic?.status);
        return readable ? { ...incoming, order: previous.order } : null;
    }
    if (lacksWithheldCodes(previous) && incoming.apiResults?.some(entry => entry.errorCode || entry.statusCode >= 400)) {
        // The error stays withheld; only its entries' statuses and codes, and the code they share, are added. Nothing else changes.
        const read = incoming.failureEvidence;
        const sameWithheld = isDeepStrictEqual(previous.failureEvidence.diagnostic, read?.diagnostic)
            && previous.failureEvidence.messageStatus === read?.messageStatus;
        return sameWithheld ? { ...previous, apiResults: incoming.apiResults,
            failureEvidence: { ...previous.failureEvidence, reason: read.reason, code: read.code } } : null;
    }
    if (lacksRequestId(previous) && hasRequestId(incoming)) {
        // Only the request ID is added, and only to a saved error that reads back exactly as saved; nothing else changes.
        const traced = (saved, read) => saved && read?.requestId && isDeepStrictEqual(saved, withoutRequestIds(read)) ? { ...saved, requestId: read.requestId } : saved;
        const failure = previous.failureEvidence, result = previous.resultEvidence;
        const entries = previous.apiResults ?? [], readEntries = incoming.apiResults ?? [];
        const next = {
            ...previous,
            failureEvidence: failure.diagnostic ? { ...failure, diagnostic: traced(failure.diagnostic, incoming.failureEvidence?.diagnostic) } : failure,
            ...(result?.diagnostic ? { resultEvidence: { ...result, diagnostic: traced(result.diagnostic, incoming.resultEvidence?.diagnostic) } } : {}),
            ...(Object.hasOwn(previous, "apiResults") ? { apiResults: entries.length === readEntries.length && entries.every((entry, i) =>
                isDeepStrictEqual(withoutRequestIds({ ...entry, errorDiagnostic: undefined }), withoutRequestIds({ ...readEntries[i], errorDiagnostic: undefined })))
                ? entries.map((entry, i) => entry.errorDiagnostic ? { ...entry, errorDiagnostic: traced(entry.errorDiagnostic, readEntries[i].errorDiagnostic) } : entry)
                : entries } : {}),
        };
        return hasRequestId(next) ? next : null;
    }
    return null;
}

const id = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(value);
const scopeFields = [["agentId"], ["data", "parentToolCallId"], ["data", "turnId"]];
const rootKeys = new Set(["id", "type", "timestamp", "agentId", "parentId", "data"]);
const completionKeys = new Set(["toolCallId", "success", "model", "parentToolCallId", "turnId", "toolTelemetry"]);
const meteredCompletionKeys = new Set([...completionKeys, "toolUsage"]);
const startKeys = new Set(["toolCallId", "toolName", "mcpToolName", "mcpServerName", "mcpConfigServerName",
    "arguments", "parentToolCallId", "model", "turnId", "mcpTransport", "toolTitle", "mcpConfigSource", "readOnly"]);
const chainTypes = new Set(["tool.execution_start", "tool.execution_complete", "assistant.message",
    "assistant.turn_start", "assistant.turn_end", "user.message", "subagent.started", "hook.start", "hook.end"]);
const instant = value => {
    try { return Date.parse(time.instant(value)); }
    catch (error) { if (error instanceof RangeError) return null; throw error; }
};
const credential = value => textFindings(JSON.stringify(value)).some(finding => finding.mandatory);
const incomplete = call => call.completionEventId === null && call.completedAt === null && call.durationMs === null
    && call.reportedOutcome === "unknown" && call.toolSucceeded === null && Array.isArray(call.apiResults)
    && call.apiResults.length === 0 && (!Object.hasOwn(call, "failureEvidence") || call.failureEvidence === null);
export { incomplete as isIncompleteWorkIqCall };
const scopeValue = (event, path) => {
    const parent = path.length === 1 ? event : event.data;
    const key = path.at(-1);
    return { present: Object.hasOwn(parent ?? {}, key), value: parent?.[key] };
};
const sameScope = (start, end) => scopeFields.every(path => {
    const a = scopeValue(start, path), b = scopeValue(end, path);
    return a.present === b.present && (!a.present || id(a.value) && id(b.value) && a.value === b.value);
});

// A repeat of the same completed operation can contradict a previously known
// amount without contradicting the successful return or the chat's model usage.
export function withdrawDisputedToolCharges(records, sourceId, retained, recovery, deletion, proved) {
    const incoming = new Map();
    for (const entries of [recovery.original, recovery.projected]) for (const { event } of entries) {
        if (event.type !== "tool.execution_complete" || !event.data?.toolUsage || event.checkpoint || event.ephemeral) continue;
        const meter = retainToolTokens(event, sourceId);
        if (!meter || credential([event.id, event.data.toolCallId, event.data.toolUsage.model])
            || filterDeletedEvents([event], sourceId, deletion)[0] !== event) continue;
        if (!incoming.has(event.id)) incoming.set(event.id, []);
        incoming.get(event.id).push({ event, meter });
    }
    if (!incoming.size) return records;
    const starts = Map.groupBy(filterDeletedEvents(retained.filter(e => e.type === "tool.execution_start"), sourceId, deletion), e => e.data.toolCallId);
    const exceeds = (a, b) => b.total != null && (a.input > b.total || a.output > b.total);
    const disagrees = (a, b) => ["input", "output", "total"].some(k => a[k] != null && b[k] != null && a[k] !== b[k]) || exceeds(a, b) || exceeds(b, a);
    let updated = false;
    const result = records.map(record => {
        if (record.sourceSessionId !== sourceId || record.workloadKind !== "recorded-history" || record.isLegacy || record.sample
            || !record.toolCalls?.some(c => c.toolTokenReceipt && incoming.has(c.completionEventId))) return record;
        let changed = false;
        const toolCalls = record.toolCalls.map(call => {
            const prior = call.toolTokenReceipt, start = starts.get(call.toolCallId);
            if (!prior || prior.conflict || !call.tool?.startsWith("workiq-") || start?.length !== 1 || start[0].data.wireUsageExcluded
                || start[0].id !== call.startEventId || start[0].timestamp !== call.startedAt
                || !incoming.get(call.completionEventId)?.some(({ event, meter }) => event.timestamp === call.completedAt
                    && event.data.toolCallId === call.toolCallId && event.data.success === call.toolSucceeded && sameScope(start[0], event)
                    && meter.operationRef === prior.operationRef && disagrees(prior, meter))) return call;
            changed = updated = true;
            const marker = { operationRef: prior.operationRef, input: null, output: null, total: null, conflict: true };
            proved.set(marker, call);
            return { ...call, toolTokenReceipt: marker };
        });
        return changed ? { ...record, toolCalls } : record;
    });
    return updated ? result : records;
}

const rootEnvelope = event => id(event.id) && typeof event.type === "string" && chainTypes.has(event.type)
    && Object.keys(event).every(key => rootKeys.has(key))
    && event.data && typeof event.data === "object" && !Array.isArray(event.data)
    && (!Object.hasOwn(event, "parentId") || id(event.parentId));
const envelope = (event, keys) => rootEnvelope(event) && Object.keys(event.data).every(key => keys.has(key));
const isHook = event => event.type === "hook.start" || event.type === "hook.end";
const object = value => value && typeof value === "object" && !Array.isArray(value);
const labelsValid = start => ["toolTitle", "mcpConfigSource"].every(key => !Object.hasOwn(start.data, key)
    || typeof start.data[key] === "string" && start.data[key].trim() && Buffer.byteLength(start.data[key]) <= 512
        && !/[\u0000-\u001f\u007f]/.test(start.data[key]));
// Copilot marks a tool it was told only reads data (the MCP read-only hint). A flag, never a scope.
const flagsValid = start => !Object.hasOwn(start.data, "readOnly") || typeof start.data.readOnly === "boolean";

// Six events in source order. The caller must establish original positions,
// chronology, completion ancestry and uniqueness over its entire proof scope.
export function qualifiedHooks(hooks, start, sourceSessionId, managedStartIds) {
    return !hookChainProblem(hooks, start, sourceSessionId, managedStartIds);
}
// Field names Copilot wrote that a rule doesn't expect, so a check can say which one stopped it. Never a value.
const unexpected = (value, allowed) => object(value)
    ? Object.keys(value).filter(key => !allowed.includes(key) && /^[A-Za-z0-9_]{1,64}$/.test(key)).sort().slice(0, 8) : [];
// The first hook rule the chain breaks: { rule, hookType?, fields? }, or null when it qualifies.
export function hookChainProblem(hooks, start, sourceSessionId, managedStartIds) {
    if (hooks.length !== 6) return { rule: "hook-count" };
    const invocationIds = new Set();
    const types = ["preToolUse", "preMcpToolCall", "postToolUse"];
    let parentId = start.id;
    for (const [index, type] of types.entries()) {
        const begin = hooks[index * 2], end = hooks[index * 2 + 1], input = begin.data?.input;
        const fail = (rule, fields = []) => ({ rule, hookType: type, ...(fields.length ? { fields } : {}) });
        if (begin.type !== "hook.start" || end.type !== "hook.end"
            || begin.parentId !== parentId || end.parentId !== begin.id
            || begin.data?.hookType !== type || end.data?.hookType !== type) return fail("hook-order");
        if (!envelope(begin, new Set(["hookInvocationId", "hookType", "input"]))
            || !envelope(end, new Set(["hookInvocationId", "hookType", "success"]))) {
            return fail("hook-fields", [...unexpected(begin.data, ["hookInvocationId", "hookType", "input"]).map(key => `data.${key}`),
                ...unexpected(end.data, ["hookInvocationId", "hookType", "success"]).map(key => `data.${key}`)]);
        }
        if (!id(begin.data.hookInvocationId) || end.data.hookInvocationId !== begin.data.hookInvocationId
            || invocationIds.has(begin.data.hookInvocationId) || typeof end.data.success !== "boolean"
            || !object(input) || [begin, end].some(event => Object.hasOwn(event, "agentId")
                && (!id(event.agentId) || event.agentId !== start.agentId))) return fail("hook-identity");
        if (input.sessionId !== sourceSessionId) return fail("hook-session");
        const keys = type === "preToolUse" ? ["sessionId", "cwd", "toolCalls"]
            : type === "preMcpToolCall" ? ["sessionId", "timestamp", "cwd", "toolCallId", "serverName", "toolName", "arguments", "_meta"]
                : ["sessionId", "timestamp", "cwd", "toolName", "toolArgs", "toolResult", "toolCallId"];
        if (Object.keys(input).some(key => !keys.includes(key))) return fail("hook-input-fields", unexpected(input, keys).map(key => `data.input.${key}`));
        // The MCP request's own metadata. The call is identified by the fields above; this object is neither kept nor compared.
        if (Object.hasOwn(input, "_meta") && !object(input._meta)) return fail("hook-input-format", ["data.input._meta"]);
        if (Object.hasOwn(input, "cwd") && typeof input.cwd !== "string"
            || Object.hasOwn(input, "timestamp") && (!Number.isFinite(input.timestamp) || input.timestamp < 0)) return fail("hook-input-format");
        if (type === "preToolUse") {
            const call = input.toolCalls?.[0];
            if (!Array.isArray(input.toolCalls) || input.toolCalls.length !== 1 || !object(call)
                || Object.keys(call).some(key => !["id", "name", "args"].includes(key))) {
                return fail("hook-input-format", unexpected(call, ["id", "name", "args"]).map(key => `data.input.toolCalls.${key}`));
            }
            if (call.id !== start.data.toolCallId || call.name !== start.data.toolName
                || !isDeepStrictEqual(call.args, start.data.arguments)) return fail("hook-call-mismatch");
        } else if (type === "preMcpToolCall") {
            const mappedServer = start.data.mcpServerName ?? start.data.mcpConfigServerName;
            const sameManagedServer = managedStartIds?.has(start.id) && /^cc-[A-Za-z0-9_-]+$/.test(mappedServer ?? "")
                && (!start.data.mcpConfigServerName || start.data.mcpConfigServerName === mappedServer)
                && input.serverName === mappedServer;
            if (input.serverName !== "workiq" && !sameManagedServer) return fail("hook-server-mismatch");
            if (input.toolCallId !== start.data.toolCallId
                || input.toolName !== (start.data.mcpToolName ?? start.data.toolName.replace(/^workiq-/, ""))
                || !isDeepStrictEqual(input.arguments, start.data.arguments)) return fail("hook-call-mismatch");
        } else if (input.toolName !== start.data.toolName || !isDeepStrictEqual(input.toolArgs, start.data.arguments)
            // Newer Copilot also names the call here; it must be this call.
            || Object.hasOwn(input, "toolCallId") && input.toolCallId !== start.data.toolCallId) return fail("hook-call-mismatch");
        invocationIds.add(begin.data.hookInvocationId);
        parentId = end.id;
    }
    return null;
}

// Both readers must recognize exactly the same original start -> hook chain -> completion.
export function completionAncestry(original, projected) {
    const entries = [...original.map(entry => ({ ...entry, original: true })),
        ...projected.map(entry => ({ ...entry, original: false }))].sort((a, b) => a.offset - b.offset);
    const byId = Map.groupBy(entries, e => e.event?.id);
    const invocations = Map.groupBy(entries.filter(e => e.event && isHook(e.event)), e => e.event.data?.hookInvocationId);
    // Returns the chain, or null. When `why` is given, it receives the first rule the chain breaks.
    function parents(startEntry, completion, sourceId, managedStartIds, why) {
        const start = startEntry.event, chain = [];
        const fail = problem => { if (why) Object.assign(why, problem); return null; };
        let child = completion;
        while (Object.hasOwn(child.event, "parentId")) {
            const parentId = child.event.parentId, matches = byId.get(parentId);
            if (!id(parentId) || !matches?.length) return fail({ rule: "parent-not-found", hop: chain.length + 1 });
            if (matches.length !== 1) return fail({ rule: "parent-repeated", hop: chain.length + 1 });
            const parent = matches[0], parentTime = instant(parent.event.timestamp);
            if (!parent.original && parent.event.type !== "hook.start") return fail({ rule: "parent-large", hop: chain.length + 1 });
            if (!rootEnvelope(parent.event)) return fail({ rule: "parent-fields", hop: chain.length + 1,
                ...(chainTypes.has(parent.event.type) ? { fields: unexpected(parent.event, [...rootKeys]) } : { type: "other" }) });
            if (parent.offset >= child.offset || parent.offset < startEntry.offset
                || parentTime === null || parentTime > instant(child.event.timestamp)) return fail({ rule: "parent-order", hop: chain.length + 1 });
            if (!isHook(parent.event) && !sameScope(start, parent.event)) return fail({ rule: "parent-scope", hop: chain.length + 1 });
            chain.push(parent.event);
            if (parent === startEntry) break;
            if (!Object.hasOwn(parent.event, "parentId")) return fail({ rule: "parent-not-found", hop: chain.length + 1 });
            child = parent;
        }
        const hooks = chain.filter(isHook).reverse();
        if (!hooks.length) return chain;
        if (chain.length !== 7) return fail({ rule: "chain-length", hop: chain.length });
        const problem = hookChainProblem(hooks, start, sourceId, managedStartIds);
        if (problem) return fail(problem);
        if (hooks.some(hook => { const pair = invocations.get(hook.data.hookInvocationId);
            return pair?.length !== 2 || !pair.some(entry => entry.event === hook); })) return fail({ rule: "hook-repeated" });
        return chain;
    }
    return { entries, byId, parents };
}

// The caller supplies original and projected entries separately from one verified read, never from a checkpoint.
// That read can span several bounded reads of one unchanged file, and entries read in pieces (up to 64 MiB).
// This pure transform grants no publication authority; the collector must recheck its lease and deletion epoch.
export function recoverSameReadCompletions({ sourceSessionId, sourceIdentity, since, until,
    readStart, readEnd, original, projected, records, deletion, completionOffsets, collectToolTokens = false, managedStartIds = new Set() }) {
    const from = instant(since), to = instant(until);
    if (!id(sourceSessionId) || !Number.isSafeInteger(readStart) || readStart < 0 || !Number.isSafeInteger(readEnd)
        || readEnd < readStart || readEnd - readStart > LARGE_LINE_LIMITS.spanBytes
        || typeof sourceIdentity !== "string" || !sourceIdentity || sourceIdentity.length > 1024
        || from === null || to === null || from > to || !(managedStartIds instanceof Set)
        || !Array.isArray(original) || !Array.isArray(projected) || !Array.isArray(records) || typeof collectToolTokens !== "boolean"
        || completionOffsets !== undefined && (!(completionOffsets instanceof Set)
            || [...completionOffsets].some(offset => !Number.isSafeInteger(offset) || offset < readStart || offset >= readEnd))) {
        throw new TypeError("Recovery requires a verified bounded read and record arrays.");
    }
    const { entries, byId, parents } = completionAncestry(original, projected);
    let boundary = readStart, contiguousFrom = readStart;
    const starts = new Map(), ends = new Map();
    const append = (map, key, entry) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry);
    };
    for (const entry of entries) {
        if (!Number.isSafeInteger(entry.offset) || !Number.isSafeInteger(entry.endOffset) || entry.offset < boundary
            || entry.endOffset <= entry.offset || entry.endOffset > readEnd || !entry.event || typeof entry.event !== "object") {
            throw new TypeError("Recovery entries require distinct ordered positions within the verified read.");
        }
        if (entry.offset > boundary) contiguousFrom = entry.offset;
        entry.contiguousFrom = contiguousFrom;
        boundary = entry.endOffset;
        if (entry.event.type === "tool.execution_start") append(starts, entry.event.data?.toolCallId, entry);
        if (entry.event.type === "tool.execution_complete") append(ends, entry.event.data?.toolCallId, entry);
    }
    const targets = new Map();
    records.forEach((record, recordIndex) => {
        if (record.sourceSessionId !== sourceSessionId) return;
        (record.toolCalls ?? []).forEach((call, callIndex) =>
            append(targets, call.toolCallId, { record, recordIndex, call, callIndex }));
    });
    const admittedEvents = new Set(filterDeletedEvents(entries.map(entry => entry.event), sourceSessionId, deletion));
    const deletedEvents = new Set(deletion?.events ?? []);
    const retainedCalls = new Map();
    const updates = new Map(), dispositions = [];
    for (const completion of entries.filter(entry => !entry.original && entry.event.type === "tool.execution_complete"
        && (!completionOffsets || completionOffsets.has(entry.offset)))) {
        const end = completion.event, callId = end.data?.toolCallId;
        const reject = (reason, detail) => dispositions.push({ offset: completion.offset, status: "unavailable", reason, ...(detail ? { detail } : {}) });
        const metered = collectToolTokens === true && Object.hasOwn(end.data ?? {}, "toolUsage");
        const toolReceipt = metered ? retainToolTokens(end, sourceSessionId) : null;
        if (end.type !== "tool.execution_complete" || typeof end.data?.success !== "boolean" || !id(end.id) || !id(callId)
            || !end.data.success && metered
            || !envelope(end, metered ? meteredCompletionKeys : completionKeys) || metered && !toolReceipt) {
            reject("unsupported-completion"); continue;
        }
        if (byId.get(end.id)?.length !== 1 || ends.get(callId)?.length !== 1 || starts.get(callId)?.length !== 1
            || targets.get(callId)?.length !== 1) {
            reject("ambiguous-or-missing-match"); continue;
        }
        const startEntry = starts.get(callId)[0], start = startEntry.event;
        const target = targets.get(callId)[0], { call, record, recordIndex, callIndex } = target;
        if (metered && startEntry.offset < completion.contiguousFrom) {
            reject("unverified-meter-span"); continue;
        }
        if (!startEntry.original || byId.get(start.id)?.length !== 1 || !id(start.id) || !envelope(start, startKeys) || !labelsValid(start) || !flagsValid(start)
            || record.workloadKind !== "recorded-history" || record.isLegacy || record.sample
            || !call.tool?.startsWith("workiq-") || !incomplete(call)
            || toolReceipt && call.toolTokenReceipt && !isDeepStrictEqual(toolReceipt, call.toolTokenReceipt)) {
            const fields = startEntry.original && rootEnvelope(start) ? unexpected(start.data, [...startKeys]).map(key => `data.${key}`) : [];
            reject("target-not-incomplete", fields.length ? { rule: "start-fields", fields }
                : !labelsValid(start) ? { rule: "start-labels" } : !flagsValid(start) ? { rule: "start-fields", fields: ["data.readOnly"] } : undefined); continue;
        }
        if (credential([end, start.id, start.agentId, start.parentId, start.data?.arguments,
            start.data?.parentToolCallId, start.data?.turnId])) {
            reject("credential-excluded"); continue;
        }
        const logical = start.data?.mcpToolName ?? start.data?.toolName?.replace(/^workiq-/, "");
        const startRule = call.startEventId !== start.id || call.startedAt !== start.timestamp ? "start-not-saved"
            : call.tool !== `workiq-${logical}` ? "start-tool"
                : !isDeepStrictEqual(call.requestArgs, start.data.arguments) ? "start-arguments"
                    : !(start.data?.mcpServerName === "workiq" || start.data?.mcpConfigServerName === "workiq"
                        || start.data?.toolName === `workiq-${logical}`
                        // A Work IQ connector is identified by the app's current mapping of this exact start, never by its name.
                        || managedStartIds.has(start.id) && /^cc-[A-Za-z0-9_-]{1,200}$/.test(start.data?.mcpServerName ?? "")
                            && (start.data.mcpConfigServerName == null || start.data.mcpConfigServerName === start.data.mcpServerName))
                        ? managedStartIds.has(start.id) ? "start-server" : "start-not-mapped" : null;
        if (startRule) {
            reject("start-mismatch", { rule: startRule }); continue;
        }
        const startTime = instant(start.timestamp), endTime = instant(end.timestamp);
        if (startTime === null || endTime === null || startEntry.offset >= completion.offset || startTime > endTime
            || startTime < from || endTime > to) {
            reject("invalid-chronology"); continue;
        }
        if (!sameScope(start, end) || ["parentToolCallId", "turnId"].some(key =>
            call[key] !== (Object.hasOwn(start.data, key) ? start.data[key] : null))) {
            reject("scope-mismatch", { rule: sameScope(start, end) ? "saved-call-scope" : "completion-scope" }); continue;
        }
        const why = {}, chain = parents(startEntry, completion, sourceSessionId, managedStartIds, why);
        if (!chain) {
            reject("unresolved-parent-chain", why); continue;
        }
        const dependencies = [start, ...chain, end];
        if (!retainedCalls.has(record)) {
            const retained = filterDeletedRecords([record], deletion)[0];
            retainedCalls.set(record, new Map((retained?.toolCalls ?? []).map(value => [value.toolCallId, value])));
        }
        if (dependencies.some(event => deletedEvents.has(eventIdentity(sourceSessionId, event.id)))
            || dependencies.some(event => !admittedEvents.has(event))
            || !isDeepStrictEqual(retainedCalls.get(record).get(call.toolCallId), call)) {
            reject("deleted-or-suppressed"); continue;
        }
        const succeeded = end.data.success;
        const { stoppedEvidence: _stopped, ...open } = call;
        const next = { ...open, completionEventId: end.id, completedAt: end.timestamp,
            durationMs: endTime - startTime, reportedOutcome: succeeded ? "succeeded" : "failed", toolSucceeded: succeeded,
            // A verified failure too large to read: its outcome is recorded, its error was not read.
            ...(succeeded ? {} : { failureEvidence: { version: 1, reason: "error-details-excluded", code: null, messageStatus: "size-excluded",
                messageSignal: null, diagnostic: { version: 1, source: "completion-error", status: "size-excluded" } } }),
            ...(toolReceipt ? { toolTokenReceipt: toolReceipt } : {}),
            // Read with its telemetry selected: Copilot's facts, or that it recorded none. Unreadable telemetry adds nothing.
            ...(Object.hasOwn(end.data, "toolTelemetry") && end.data.toolTelemetry !== false ? { copilotFacts: recordedCallFacts(end.data.toolTelemetry, end.data.rte) } : {}),
            // Its result was too large to read, so whether it pointed to another page is unavailable.
            nextPage: recordedNextPage(end.data) };
        const model = end.data.model;
        if (call.model === null && call.modelSource === "unavailable" && typeof model === "string" && model.trim()
            && model.isWellFormed() && Buffer.byteLength(model) <= 512 && !/[\u0000-\u001f\u007f]/.test(model)) {
            next.model = model;
            next.modelSource = "completion-event";
        }
        if (!updates.has(recordIndex)) updates.set(recordIndex, new Map());
        updates.get(recordIndex).set(callIndex, next);
        dispositions.push({ offset: completion.offset, status: "recovered" });
    }
    return { records: updates.size ? records.map((record, index) => !updates.has(index) ? record : {
        ...record, toolCalls: record.toolCalls.map((call, indexInRecord) => updates.get(index).get(indexInRecord) ?? call),
    }) : records, dispositions };
}
