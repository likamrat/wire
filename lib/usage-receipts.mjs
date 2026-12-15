import { credentialFreeText } from "./privacy-text.mjs";
import { rawSessionId } from "./cli-sources.mjs";
import { continuesRun } from "./prompt-linkage.mjs";
import { createHash, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const plainId = value => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,256}$/.test(value);
const credentialFree = credentialFreeText;
const safeId = value => plainId(value) && credentialFree(value);
const count = n => Number.isSafeInteger(n) && n >= 0;
const originDigest = data => safeId(data?.interactionId) ? createHash("sha256").update("usage-origin:" + data.interactionId).digest("hex") : null;

// Bump when a change lets ordinary collection count interactions it previously left without a total.
// Each unchanged chat log, last read completely from byte 0 with nothing dropped or invalid, that still has an uncounted
// in-window interaction is then read again from byte 0, once, in parts across cycles.
export const USAGE_QUALIFICATION_VERSION = 1;
// The same reread for a saved interaction WIRE never counted, with no recorded reason, prompted before the window.
// 1: such interactions, and chat logs over 64 MiB, which version 1 of the reread above skipped.
export const SAVED_USAGE_QUALIFICATION_VERSION = 1;

// Longer opaque provider IDs have no documented length bound; accept only one
// base64 alphabet with trailing padding, since the raw value is never retained.
const longOpaqueKey = value => value.length > 512 && value.length <= 4096 && value.length % 4 !== 1
    && /^(?:[A-Za-z0-9+/]+|[A-Za-z0-9_-]+)={0,2}$/.test(value) && (!value.endsWith("=") || value.length % 4 === 0);
const providerId = value => typeof value === "string" && (plainId(value) || /^[A-Za-z0-9+/_=-]{1,512}$/.test(value) || longOpaqueKey(value))
    && credentialFree(value);

function requestKey(value) {
    if (!providerId(value)) return null;
    if (plainId(value)) return value;
    // A raw request ID cannot occupy this internal namespace.
    return "!" + createHash("sha256").update("usage-request:" + value).digest("hex");
}

export function modelRequestKey(metadata) {
    if (metadata?.apiCallRef !== undefined) return metadata.apiCallId === null && typeof metadata.apiCallRef === "string" && /^![a-f0-9]{64}$/.test(metadata.apiCallRef)
        ? metadata.apiCallRef : null;
    return requestKey(metadata?.apiCallId);
}

// toolUsage meters the operation that completed, independently of conversation model receipts.
export function retainToolTokens(event, sourceSessionId) {
    const u = event.data?.toolUsage;
    if (event.type !== "tool.execution_complete" || event.checkpoint || event.ephemeral || !safeId(event.data?.toolCallId)
        || !providerId(u?.requestId) || typeof u.model !== "string" || !u.model.trim() || typeof event.data.success !== "boolean") return null;
    if (u.accounting !== undefined && (!providerId(u.accounting?.usageId) || u.accounting.sourceSessionId !== rawSessionId(sourceSessionId)
        || !safeId(rawSessionId(sourceSessionId)) || !count(u.accounting.sequence))) return null;
    const {inputTokens:input, outputTokens:output, totalTokens:reported} = u;
    if ([input,output,reported].every(n => n === undefined) || [input,output,reported].some(n => n !== undefined && !count(n))) return null;
    const sum = input !== undefined && output !== undefined ? input + output : null;
    if (sum !== null && (!count(sum) || reported !== undefined && reported !== sum)
        || reported !== undefined && (input > reported || output > reported)) return null;
    return { operationRef:createHash("sha256").update("tool-usage:" + u.requestId).digest("hex"),
        input:input ?? null, output:output ?? null, total:reported ?? sum };
}

export function toolTokenReadings(records) {
    const refs = new Map(), starts = new Map(), candidates = [];
    const claim = (map,key,value) => map.set(key, !map.has(key) || map.get(key) === value ? value : null);
    for (const record of records) for (const call of record.toolCalls ?? []) {
        const meter = call.toolTokenReceipt;
        if (!meter || !["copilot-app","copilot-app-chat"].includes(record.sourceHost)
            || !record.sourceSessionId || !call.toolCallId || !call.startEventId || !call.completionEventId) continue;
        const ref = JSON.stringify([record.sourceSessionId,meter.operationRef]), start = JSON.stringify([record.sourceSessionId,call.toolCallId]);
        if (meter.conflict === true) { refs.set(ref, null); starts.set(start, null); continue; }
        const reading = {input:meter.input, output:meter.output, total:meter.total};
        const owner = JSON.stringify([start,call.startEventId,call.completionEventId,reading]);
        claim(refs,ref,owner); claim(starts,start,ref);
        candidates.push({call,ref,start,owner,reading});
    }
    return new Map(candidates.filter(c => refs.get(c.ref) === c.owner && starts.get(c.start) === c.ref).map(c => [c.call,c.reading]));
}

// The reasoning effort Copilot recorded on this one model request: a code, an explicit absence, or a value WIRE can't read.
export function recordedRequestEffort(usage) {
    if (!Object.hasOwn(usage ?? {}, "reasoningEffort") || usage.reasoningEffort == null) return { status: "not-recorded" };
    return typeof usage.reasoningEffort === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(usage.reasoningEffort)
        ? { status: "recorded", value: usage.reasoningEffort } : { status: "unreadable" };
}
// Two copies of one receipt agree when they differ only because one was kept before WIRE kept the request's effort.
export function sameReceiptData(a, b) {
    const { effort: left, ...restA } = a ?? {}, { effort: right, ...restB } = b ?? {};
    return isDeepStrictEqual(restA, restB) && (!left || !right || isDeepStrictEqual(left, right));
}

// Only the per-request journal receipt. Checkpoints and shutdown model metrics
// subsume earlier calls; ephemeral observer events are not a second data source.
export function retainUsageReceipt(event) {
    if (event.type !== "session.usage_record" || event.checkpoint || event.ephemeral) return null;
    const u = event.data?.usage, accounting = u?.accounting;
    const api = requestKey(u?.apiCallId), accountingId = requestKey(accounting?.usageId);
    if (!u || !api && !accountingId && !originDigest(u)) return null;
    const read = u.cacheReadTokens ?? null, write = u.cacheWriteTokens ?? null;
    // A main-loop follow-up after a tool result can be agent-initiated. Neither
    // initiator label establishes ownership; retainedUsage checks the explicit links.
    const valid = (u.apiCallId === undefined || Boolean(api)) && !event.agentId && !event.data.parentToolCallId && !u.parentToolCallId && !u.fusion
        && (u.initiator === undefined || u.initiator === "user" || u.initiator === "agent")
        && (u.interactionType === undefined || ["conversation-user","conversation-agent"].includes(u.interactionType))
        && safeId(u.model) && (!u.copilotUsage?.model || u.model === u.copilotUsage.model)
        && [u.inputTokens, u.outputTokens].every(count) && [read, write].every(n => n === null || count(n))
        && count(u.inputTokens - (read ?? 0) - (write ?? 0)) && count(u.inputTokens + u.outputTokens)
        && (!accounting || accountingId && (accounting.sourceSessionId === undefined || safeId(accounting.sourceSessionId))
            && (accounting.sequence === undefined || count(accounting.sequence)));
    return { id: event.id, type: event.type, timestamp: event.timestamp, data: {
        apiCallId: api ?? accountingId, origin: originDigest(u),
        accounting: accounting && valid ? { source: accounting.sourceSessionId ?? null, id: accountingId, seq: accounting.sequence ?? null } : null,
        model: valid ? u.model : null, tokens: valid ? { ...(read === null || write === null ? { input: u.inputTokens } : {}),
            freshInput: read === null || write === null ? null : u.inputTokens - read - write,
            cacheRead: read, cacheWrite: write, output: u.outputTokens } : null,
        ...(valid ? { effort: recordedRequestEffort(u) } : {}),
    } };
}

// One rule for the last main-chat model call before a prompt, applied entry by entry in log order: the prompt's input
// is measured from that call. Missing history, or a main-chat round after the last receipt, could hide a later call,
// so then there is none. A receipt with no input closes its round but isn't a model call the conversation was sent to.
// `last` is "start" only for a log read from its start that shows no model call yet.
function previousCallStep(reading, step) {
    if (step.kind === "gap") return { last: null, open: 0 };
    if (step.kind === "round") return { ...reading, open: 1 };
    // A reply without a recorded round still shows a model call before any receipt.
    if (step.kind === "reply") return reading.last === "start" ? { ...reading, last: null } : reading;
    if (step.input === 0) return { ...reading, open: 0 };
    return { last: count(step.input) ? { input: step.input, at: step.at } : null, open: 0 };
}
const receiptInput = t => !t ? null : t.freshInput === null ? t.input : t.freshInput + t.cacheRead + t.cacheWrite;
const mainRound = e => (e.type === "wire.usage_link" ? e.data?.meteringType : e.type) === "assistant.turn_start" && !e.agentId && !e.data?.parentToolCallId;
// Over a chat's retained context, which may not start at the chat's start.
export function journalPreviousCall(events, record) {
    const at = events.findIndex(e => e.type === "user.message" && e.id === record.userPrompt?.sourceEventId
        && e.timestamp === record.userPrompt.sourceTimestamp);
    let reading = { last: null, open: 0 };
    for (const e of events.slice(0, Math.max(0, at))) {
        if (e.type === "wire.history_gap") reading = previousCallStep(reading, { kind: "gap" });
        else if (mainRound(e)) reading = previousCallStep(reading, { kind: "round" });
        // A retained receipt without counts can't be told from a nested one, so it is passed over.
        else if (e.type === "session.usage_record" && !e.agentId && e.data?.tokens)
            reading = previousCallStep(reading, { kind: "receipt", input: receiptInput(e.data.tokens), at: e.timestamp });
    }
    return callBefore(reading);
}
// A main-chat request opened after the last counted call and nothing counted it before the prompt, for example because the
// app restarted mid-request. The prompt's input can't be measured, and the record says why; the count itself is unchanged.
function callBefore(reading) {
    if (!reading.last) return null;
    if (reading.open) return reading.last === "start" ? null : { input: null, unmetered: true, at: reading.last.at };
    return reading.last === "start" ? { input: 0, chatStart: true } : reading.last;
}
// The same rule over a chat's original log, read from its start one entry at a time.
export function previousCallReading(reading = { last: "start", open: 0 }, e) {
    if (e.type === "wire.history_gap") return previousCallStep(reading, { kind: "gap" });
    if (e.agentId || e.data?.parentToolCallId || e.checkpoint || e.ephemeral) return reading;
    if (e.type === "assistant.turn_start") return previousCallStep(reading, { kind: "round" });
    if (e.type === "assistant.message") return previousCallStep(reading, { kind: "reply" });
    if (e.type !== "session.usage_record" || e.data?.usage?.parentToolCallId) return reading;
    return previousCallStep(reading, { kind: "receipt", input: receiptInput(retainUsageReceipt(e)?.data.tokens), at: e.timestamp });
}
export function previousCallAt(reading) {
    return callBefore(reading);
}
export function retainUsageBoundary(event) {
    const d = event.data, range = d?.eventRange;
    if (event.agentId || event.checkpoint || event.ephemeral || d?.schemaVersion !== 1
        || !safeId(range?.startEventId) || !safeId(range.endEventId) || d.sourceEventId !== range.endEventId
        || !["natural", "terminal_tool", "agent_stop_block_limit"].includes(d.stopReason)) return null;
    return { id: event.id, type: event.type, timestamp: event.timestamp, data: { start: range.startEventId, end: range.endEventId } };
}

// Restored correlation fields are metering inputs only. They must never become
// conversation content, new tool calls, prompt authorship or response timing.
export function meteringDependency(event, toolIds) {
    // Shutdown and notification markers are already retained without content.
    if(event.type==="wire.usage_link" || ["session.usage_record","session.completion_receipt","session.shutdown","system.notification"].includes(event.type)) return event;
    const keys = event.type==="assistant.message" ? ["wireOriginalModel","wireUsageOrigin","originatingMessageId","turnId","hasToolRequests","finalAnswer"]
        : event.type==="tool.execution_start" ? ["toolCallId","turnId"] : ["assistant.turn_end","assistant.turn_start"].includes(event.type) ? ["turnId"] : null;
    if (!keys) throw new TypeError("Unsupported metering link type.");
    const data={meteringType:event.type};
    for(const key of [...keys,"wireUsageExcluded","parentToolCallId"]) if(event.data[key]!==undefined)data[key]=event.data[key];
    if(event.type==="assistant.message") {
        data.wireToolRequestIds=(event.data.wireToolRequestIds??[]).filter(id=>!toolIds || toolIds.has(id));
        const ref=modelRequestKey(data.wireOriginalModel);
        if(ref?.startsWith("!")) data.wireOriginalModel={...data.wireOriginalModel,apiCallId:null,apiCallRef:ref};
    }
    return {id:event.id,type:"wire.usage_link",timestamp:event.timestamp,...(event.agentId?{agentId:event.agentId}:{}),data};
}
export function usageMatcherEvents(events) {
    return events.map(e => {
        if (e.type !== "wire.usage_link") return e;
        const {meteringType,...data} = e.data;
        if (!["assistant.message","assistant.turn_start","assistant.turn_end","tool.execution_start"].includes(meteringType)) throw new TypeError("Unsupported retained metering dependency.");
        return {...e,type:meteringType,data};
    });
}

export const recoveredUsageSource = (identity, config, source, cursor) => [identity, config.approvedAt,
    source.sessionId, source.appId, source.projectId, cursor.identity, cursor.rotations];

export const recoveredUsageMember = (key, r) => createHmac("sha256", key)
    .update(JSON.stringify(["recovered-model-member-v1", r.sourceSessionId, r.scenarioId, r.userPrompt?.sourceEventId])).digest("hex");

export function sameUsageAlias(a, b) {
    return a.scenarioId !== b.scenarioId && a.sourceSessionId === b.sourceSessionId && a.sourceHost === b.sourceHost
        && a.sourceAppId === b.sourceAppId && a.projectId === b.projectId && Boolean(a.userPrompt?.sourceEventId)
        && typeof a.userPrompt.sourceTimestamp === "string" && Number.isFinite(Date.parse(a.userPrompt.sourceTimestamp))
        && !a.assessmentMembershipPruned && !b.assessmentMembershipPruned && isDeepStrictEqual(a.userPrompt, b.userPrompt)
        && isDeepStrictEqual(a.toolCalls, b.toolCalls) && isDeepStrictEqual(a.originalModelEvidence, b.originalModelEvidence)
        && isDeepStrictEqual(usageCharges(a.usageCalls ?? []), usageCharges(b.usageCalls ?? []));
}

// Which request gave the answer, and the effort a request recorded, are readings of the charges, not charges. Counts saved
// before WIRE recorded them compare equal to the same charges read today.
export const usageCharges = calls => calls?.map(({ answer: _answer, effort: _effort, ...charge }) => charge) ?? calls;

// This private comparison saves no amounts. A later collector must independently reproduce
// the complete original receipt set and the exact reviewed requests using its retained evidence.
export function recoveredUsageStamp(key, source, record, calls) {
    return createHmac("sha256", key).update(JSON.stringify(["recovered-model-usage-v1", source,
        record.scenarioId, record.sourceHost, record.userPrompt.sourceEventId, record.userPrompt.sourceTimestamp, record.userPrompt.text,
        record.toolCalls.map(c => [c.tool, c.toolCallId, c.startEventId, c.startedAt, c.turnId, c.completionEventId,
            c.completedAt, c.reportedOutcome, c.promptLink?.requestEventId]), usageCharges(calls)])).digest("hex");
}

function hasIndependentMessageOwnership(events, prompt, sourceSessionId) {
    const run = prompt.data.wireUsageOrigin, roots = events.filter(e => e.type === "user.message");
    const claimants = roots.filter(e => e.data.wireUsageOrigin === run);
    const messages = new Set(claimants.map(e => e.data.messageId));
    if (messages.size !== claimants.length || new Set(claimants.map(e => e.id)).size !== claimants.length
        || [...messages].some(message => !safeId(message)
        || roots.filter(e => e.data.messageId === message).length !== 1)
        || claimants.some(e => e.agentId || e.data.parentToolCallId || e.data.wireUsageExcluded || e.data.wirePromptCapture?.conflict
            || ["credential-excluded","unsupported-content"].includes(e.data.wirePromptCapture?.reason))) return false;
    const responses = events.filter(e => e.type === "assistant.message"), owners = new Map();
    for (const e of responses) {
        const message = e.data.originatingMessageId, origin = e.data.wireUsageOrigin;
        if (origin !== run && !messages.has(message)) continue;
        const api = modelRequestKey(e.data.wireOriginalModel);
        if (!messages.has(message) || origin && origin !== run || !api || e.agentId || e.data.parentToolCallId
            || e.data.wireUsageExcluded || owners.has(api) && owners.get(api) !== message) return false;
        owners.set(api, message);
    }
    if (![...owners.values()].includes(prompt.data.messageId)
        || responses.some(e => owners.has(modelRequestKey(e.data.wireOriginalModel))
            && owners.get(modelRequestKey(e.data.wireOriginalModel)) !== e.data.originatingMessageId)) return false;
    for (const e of events) if (e.type === "session.usage_record") {
        const r = e.data, owned = owners.has(r.apiCallId);
        if (r.origin === run && !owned || owned && (r.origin && r.origin !== run || !r.tokens
            || r.accounting?.source && r.accounting.source !== rawSessionId(sourceSessionId))) return false;
    }
    return true;
}

// The run ID and the originating-message ID are independent explicit claims.
// The exchange boundary establishes completeness, not membership by proximity.
// A gap marked as a verified tool completion or tool hook projection holds no prompt, reply or meter.
const blocksTotal = e => e.type === "wire.history_gap" && !(e.data?.reason === "oversized-line" && ["tool.execution_complete", "hook.start"].includes(e.data?.projected));

// What the chat log shows about a response that has no count yet. `open`: nothing recorded ends this exchange
// (no later prompt, shutdown, gap or completion receipt) and its latest model turn has started but not ended.
// `writtenAt`: the latest appended entry that belongs to that open turn, the only positive evidence that
// Copilot was writing it. An unrelated append, a missing end or an earlier read never counts as writing.
export function responseProgress(events, record, appended) {
    const at = events.findIndex(e => e.type === "user.message" && e.id === record.userPrompt?.sourceEventId
        && e.timestamp === record.userPrompt.sourceTimestamp);
    if (at < 0) return { open: false, writtenAt: null };
    const prompt = events[at], message = prompt.data.messageId, later = events.slice(at + 1);
    // A run ID shared with another prompt doesn't identify this response; ownership then rests on its own prompt ID.
    const continues = e => e.data.wireDelivery === "steering" && e.data.wireUsageOrigin === prompt.data.wireUsageOrigin;
    const run = prompt.data.wireUsageOrigin && !events.some(e => e.type === "user.message" && e !== prompt && !continues(e)
        && e.data.wireUsageOrigin === prompt.data.wireUsageOrigin) ? prompt.data.wireUsageOrigin : null;
    if (later.some(e => e.type === "session.shutdown" || e.type === "wire.history_gap"
        || e.type === "session.completion_receipt" && e.data.start === prompt.id
        || e.type === "user.message" && !(prompt.data.wireUsageOrigin && continues(e)))) return { open: false, writtenAt: null };
    // Explicit competing evidence comes first: an entry naming another prompt's message, another run, or a request or
    // tool another prompt's reply made is never this response's, and a turn such a reply names anywhere isn't its turn.
    const rivalReply = e => e.type === "assistant.message" && (Boolean(e.data.originatingMessageId) && e.data.originatingMessageId !== message
        || Boolean(e.data.wireUsageOrigin) && e.data.wireUsageOrigin !== prompt.data.wireUsageOrigin);
    const rivals = events.filter(rivalReply);
    const rivalRequests = new Set(rivals.map(e => modelRequestKey(e.data.wireOriginalModel)).filter(Boolean));
    const rivalTools = new Set(rivals.flatMap(e => e.data.wireToolRequestIds ?? []));
    const rivalTurns = new Set(rivals.map(e => e.data.turnId).filter(Boolean));
    const rival = e => rivalReply(e) || rivalTurns.has(e.data.turnId)
        || ["tool.execution_start", "tool.execution_complete"].includes(e.type) && rivalTools.has(e.data.toolCallId)
        || e.type === "session.usage_record" && (rivalRequests.has(e.data.apiCallId) || Boolean(e.data.origin) && e.data.origin !== prompt.data.wireUsageOrigin);
    const own = e => e.type === "assistant.message" && !e.agentId && !e.data.parentToolCallId && !rival(e)
        && (run ? e.data.wireUsageOrigin === run : Boolean(message) && e.data.originatingMessageId === message);
    // Only a turn this response's own reply names is its turn; the latest such turn decides whether it is still open.
    const replies = later.filter(own), ownTurns = new Set(replies.map(e => e.data.turnId).filter(Boolean));
    const turn = later.findLast(e => e.type === "assistant.turn_start" && !e.agentId && ownTurns.has(e.data.turnId))?.data.turnId;
    if (!turn || later.some(e => e.type === "assistant.turn_end" && e.data.turnId === turn)) return { open: false, writtenAt: null };
    const tools = new Set(replies.flatMap(e => e.data.wireToolRequestIds ?? []));
    const requests = new Set(replies.map(e => modelRequestKey(e.data.wireOriginalModel)).filter(Boolean));
    const linked = e => !e.agentId && !e.data.parentToolCallId && !rival(e) && (own(e) || e.data.turnId === turn
        || ["tool.execution_start", "tool.execution_complete"].includes(e.type) && tools.has(e.data.toolCallId)
        || e.type === "session.usage_record" && (run && e.data.origin === run || requests.has(e.data.apiCallId)));
    const written = later.filter(e => appended.has(e.id) && linked(e)).map(e => e.timestamp).sort().at(-1) ?? null;
    return { open: true, writtenAt: written };
}

export function retainedUsage(events, record, partialWindow, unavailable = () => null, { matchesReview, withinReview, reviewedRequests, onEfforts } = {}) {
    if (partialWindow || record.assessmentMembershipPruned) return unavailable("outside-read-window");
    const prompt = events.find(e => e.type === "user.message" && e.id === record.userPrompt?.sourceEventId
        && e.timestamp === record.userPrompt.sourceTimestamp);
    if (!prompt || prompt.data.wirePromptCapture?.conflict || prompt.data.wireUsageExcluded) return unavailable("outside-read-window");
    let origin = prompt.data.wireUsageOrigin;
    const message = prompt.data.messageId;
    if (!origin && !safeId(message)) return unavailable("interaction-link-or-boundary");
    const start = events.indexOf(prompt);
    // The producer delivers a steering message into the running interaction under the same run
    // ID, and later replies still name the root prompt. It continues this exchange; it is not a rival.
    const rootRun = origin, continuation = e => e.type === "user.message" && e !== prompt && Boolean(rootRun)
        && e.data.wireDelivery === "steering" && e.data.wireUsageOrigin === rootRun && !e.agentId && !e.data.wireUsageExcluded
        && events.indexOf(e) > start && e.data.messageId !== message;
    if (events.some(e => e.type === "user.message" && e !== prompt
        && (e.id === prompt.id || message && e.data.messageId === message))) return unavailable("conflicting-link");
    if (origin && events.some(e => e.type === "user.message" && e !== prompt && !continuation(e) && e.data.wireUsageOrigin === origin)) {
        if (!hasIndependentMessageOwnership(events, prompt, record.sourceSessionId)) return unavailable("conflicting-link");
        // A reused telemetry run is not an owner. All remaining guards use the independently proved message/request path.
        origin = null;
    }
    // The producer can repeat an earlier originatingMessageId on replies to later prompts, while each
    // reply's run ID names the prompt that started it. When both sides record a run, it decides ownership.
    const byRun = e => Boolean(origin && e.data.wireUsageOrigin);
    const own = e => byRun(e) ? e.data.wireUsageOrigin === origin : Boolean(message && e.data.originatingMessageId === message);
    const rival = e => byRun(e) ? e.data.wireUsageOrigin !== origin
        : Boolean(message && e.data.originatingMessageId && e.data.originatingMessageId !== message);
    const responses = events.filter(e => e.type === "assistant.message" && own(e));
    // Missing older metadata cannot erase a separate known request from the proposed total.
    if (reviewedRequests && responses.some(e => {
        const api = modelRequestKey(e.data.wireOriginalModel);
        return api && !e.agentId && !e.data.parentToolCallId && !e.data.wireUsageExcluded && !reviewedRequests.has(api);
    })) return unavailable("unmatched-saved-request");
    // Missing history anywhere from this prompt to the next independent prompt hides part of the
    // exchange. Explicit conflicts above still win; report this before any boundary judgment, so it never clears a verified total.
    const independent = events.findIndex((e, i) => i > start && e.type === "user.message" && !continuation(e));
    // Known membership outside this exchange is a conflict, even where missing history would otherwise preserve a total.
    // A later prompt is a known rival only when it records itself as a separate request; otherwise the link is unverified.
    const separate = e => ["idle", "queued"].includes(e.data.wireDelivery) || Boolean(rootRun && e.data.wireUsageOrigin && e.data.wireUsageOrigin !== rootRun);
    const outside = (record.toolCalls ?? []).map(c => events.findIndex(e => e.id === c.startEventId && e.type === "tool.execution_start"))
        .filter(at => at >= 0 && (at < start || independent >= 0 && at > independent));
    if (outside.length) return unavailable(outside.some(at => at < start || events.slice(start + 1, at).some(e => e.type === "user.message" && !continuation(e) && separate(e)))
        ? "conflicting-link" : "follow-up-link-unverified");
    if (events.slice(start + 1, independent < 0 ? undefined : independent).some(blocksTotal)) return unavailable("history-gap");
    const closures = events.filter(e => e.type === "session.completion_receipt" && e.data.start === prompt.id);
    // A shutdown ends the exchange; owned replies after it resumed work this record cannot bound.
    const shutdown = events.findIndex((e, i) => i > start && e.type === "session.shutdown" && !e.agentId);
    if (shutdown >= 0 && responses.some(e => events.indexOf(e) > shutdown)) return unavailable("conflicting-link");
    let end, unfinished = false, open = false;
    if (closures.length) {
        const endId = closures[0].data.end;
        end = events.findIndex(e => e.id === endId && e.type === "assistant.turn_end");
        if (closures.some(e => e.data.end !== endId || events.indexOf(e) <= end)
            || events.some(e => e.type === "session.completion_receipt" && e.data.end === endId && e.data.start !== prompt.id)) return unavailable("conflicting-link");
    } else {
        const final = responses.at(-1);
        if (final?.data.finalAnswer && !final.data.hasToolRequests && safeId(final.data.turnId)) {
            const at = events.indexOf(final);
            end = events.findIndex((e,i) => i > at && e.type === "assistant.turn_end" && e.data.turnId === final.data.turnId);
            if (end < 0) {
                // A restart can leave the final reply without its turn end. Use the reply only
                // once a separate prompt or shutdown bounds it; later work still contests it below.
                const next = events.findIndex((e,i) => i > at && (e.type === "user.message" && !continuation(e) || e.type === "session.shutdown"));
                const stop = events[next];
                if (stop && !stop.agentId && !stop.data.parentToolCallId && !stop.data.wireUsageExcluded
                    && (stop.type === "session.shutdown" || ["idle", "queued"].includes(stop.data.wireDelivery)
                        || rootRun && stop.data.wireUsageOrigin && rootRun !== stop.data.wireUsageOrigin)
                    && !stop.data.wirePromptCapture?.conflict && events.slice(at + 1, next).every(e => e.type === "session.usage_record")) {
                    end = next - 1;
                }
            }
        } else {
            // An exchange stopped before a final answer still spent every recorded call. It is
            // complete once the next independent prompt begins; later replies to it still conflict.
            const next = final ? events.findIndex((e,i) => i > events.indexOf(final)
                && (e.type === "user.message" && !continuation(e) || e.type === "session.shutdown" && !e.agentId)) : -1;
            if (next < 0) {
                const requestedTool = independent < 0 && final && events.indexOf(final) > start && !final.agentId
                    && !final.data.parentToolCallId && !final.data.wireUsageExcluded
                    && record.toolCalls?.some(c => final.data.wireToolRequestIds?.includes(c.toolCallId));
                if (!requestedTool || !onEfforts) return unavailable(requestedTool ? "no-end-after-tool-request" : "interaction-link-or-boundary");
                // An open exchange can prove an individual request, never the total.
                open = true;
                end = events.length - 1;
            } else { end = next - 1; unfinished = true; }
        }
    }
    if (end <= start || !responses.length) return unavailable("interaction-link-or-boundary");
    const boundary = events[end];
    if (boundary.data.wireUsageExcluded || events.some((e,i) => e.id === boundary.id && i !== end
        && (e.type !== boundary.type || e.data.turnId !== boundary.data.turnId || e.agentId !== boundary.agentId))) return unavailable("conflicting-link");
    const window = events.slice(start + 1, end + 1), windowEvents = new Set(window);
    if (withinReview && !window.every(e => withinReview(e.timestamp))) return unavailable("outside-read-window");
    // The record's calls must all belong to this exchange; a call grouped from another prompt makes the total wrong.
    if (record.toolCalls?.some(c => { const s = events.find(e => e.id === c.startEventId && e.type === "tool.execution_start");
        return s && !windowEvents.has(s); })) return unavailable("conflicting-link");
    // A gap is missing evidence, not a rival: it never clears an already verified total.
    if (window.some(blocksTotal)) return unavailable("history-gap");
    if (window.some(e => e.agentId || e.data.parentToolCallId || e.data.wireUsageExcluded || e.type === "subagent.started"
        || e.type === "user.message" && !continuation(e))) return unavailable("incomplete-or-nested");
    if (responses.some(e => !windowEvents.has(e) || rival(e))) return unavailable("conflicting-link");
    const expected = new Map(), toolRequests = new Map(), responseEvents = new Map();
    for (const e of responses) {
        const apiCallId = modelRequestKey(e.data.wireOriginalModel), model = e.data.wireOriginalModel?.model;
        if (!apiCallId || expected.get(apiCallId) && model && expected.get(apiCallId) !== model
            || responseEvents.has(e.id) && responseEvents.get(e.id) !== apiCallId) return unavailable("unverified-model-call");
        responseEvents.set(e.id, apiCallId);
        expected.set(apiCallId, model ?? expected.get(apiCallId) ?? null);
        for (const id of e.data.wireToolRequestIds ?? []) {
            if (!toolRequests.has(id)) toolRequests.set(id, []);
            toolRequests.get(id).push(e);
        }
    }
    // Right after a background notification the producer writes an assistant message with no model
    // metadata, turn, run or originating message. It cannot carry or claim a model call, so it is no rival.
    // It shares a model round with this exchange's own metered replies; an otherwise unmetered round still conflicts.
    const metered = e => e.type === "assistant.message" && !e.agentId && own(e) && modelRequestKey(e.data.wireOriginalModel);
    const meteredRound = from => {
        const to = events.findIndex((e, i) => i > from && e.type === "assistant.turn_end" && !e.agentId);
        return { to, metered: from > start && to > from && events.slice(from + 1, to).some(e => metered(e) && e.data.turnId === events[from].data.turnId) };
    };
    // The producer writes the note either inside a round or between rounds, just before the round that answers
    // the notification. Between rounds, only the note's own tool completion may separate it from that round.
    const inMeteredRound = at => {
        const from = events.findLastIndex((e, i) => i < at && e.type === "assistant.turn_start" && !e.agentId), round = meteredRound(from);
        if (round.to > at) return round.metered;
        const next = events.findIndex((e, i) => i > at && e.type === "assistant.turn_start" && !e.agentId);
        return next > at && events.slice(at + 1, next).every(e => e.type === "tool.execution_complete" && !e.agentId
            && (events[at].data.wireToolRequestIds ?? []).includes(e.data.toolCallId)) && meteredRound(next).metered;
    };
    const synthesized = e => {
        const m = e.data.wireOriginalModel, at = events.indexOf(e);
        return e.type === "assistant.message" && events[at - 1]?.type === "system.notification" && !events[at - 1].agentId && inMeteredRound(at)
            && !e.agentId && !e.data.parentToolCallId && !modelRequestKey(m) && !m?.model && !m?.originatingMessageId
            && !e.data.wireUsageOrigin && !e.data.originatingMessageId && !e.data.turnId && !e.data.finalAnswer;
    };
    if (window.some(e => e.type === "assistant.message" && !own(e) && !synthesized(e))
        || events.some(e => responseEvents.has(e.id) && (e.type !== "assistant.message" || !own(e)))) return unavailable("conflicting-link");
    const nextPrompt = events.findIndex((e,i) => i > end && e.type === "user.message" && !continuation(e));
    const after = events.slice(end + 1, nextPrompt < 0 ? undefined : nextPrompt);
    if (after.some(blocksTotal)) return unavailable("history-gap");
    if (after.some(e => ["assistant.turn_start","tool.execution_start","subagent.started"].includes(e.type)
        || e.type === "assistant.message")) return unavailable("incomplete-or-nested");
    const startFacts = window.filter(e => e.type === "tool.execution_start").map(e => ({
        startEventId: e.id, toolCallId: e.data.toolCallId, startedAt: e.timestamp, turnId: e.data.turnId,
    }));
    let usedReview = false;
    if (matchesReview) for (const c of record.toolCalls) {
        if (!c.completionEventId || c.parentToolCallId || c.promptLink?.version !== 1 || c.promptLink.promptEventId !== prompt.id
            || !responses.some(e => e.id === c.promptLink.requestEventId && e.data.turnId === c.turnId && !e.data.wireIncompletePromptLink
                && e.data.wireToolRequestIds?.includes(c.toolCallId))
            || events.some(e => e.id === c.startEventId || e.type === "tool.execution_start" && e.data.toolCallId === c.toolCallId)) continue;
        // The confirmed call supplies only its start identity, never an amount or a new source event.
        startFacts.push(c);
        usedReview = true;
    }
    const starts = new Map(startFacts.map(c => [c.startEventId, c])), startsByCall = Map.groupBy(startFacts, c => c.toolCallId);
    const linked = new Map();
    let hasToolLink = false, unmatchedStart;
    for (const call of record.toolCalls ?? []) {
        const fact = starts.get(call.startEventId);
        if (!fact || fact.toolCallId !== call.toolCallId || call.startedAt && Date.parse(call.startedAt) !== Date.parse(fact.startedAt)
            || call.turnId && fact.turnId && call.turnId !== fact.turnId) continue;
        const turn = fact.turnId ?? call.turnId, at = Date.parse(fact.startedAt);
        const requests = toolRequests.get(call.toolCallId) ?? [];
        const possible = requests.find(e => Date.parse(e.timestamp) <= at && (!e.data.turnId || !turn || e.data.turnId === turn));
        if (possible || !requests.length && call.promptLink?.promptEventId === prompt.id) hasToolLink = true;
        if (requests.length && !possible && !unmatchedStart) {
            if (requests.every(e => Date.parse(e.timestamp) > at)) unmatchedStart = "tool-request-after-start";
            else if (requests.some(e => Date.parse(e.timestamp) <= at && e.data.turnId && turn && e.data.turnId !== turn)) unmatchedStart = "tool-request-turn";
        }
        // A reference to a tool that already ran, or ran in another turn, cannot attribute a model charge to it.
        if (!possible || startsByCall.get(call.toolCallId).length !== 1) continue;
        const api = responseEvents.get(possible.id);
        if (requests.some(e => responseEvents.get(e.id) !== api)) continue;
        if (!linked.has(api)) linked.set(api, []);
        linked.get(api).push(call.startEventId);
    }
    if (!hasToolLink) return unavailable(unmatchedStart ?? "interaction-link-or-boundary");
    if (events.some(e => e.type === "assistant.message" && !own(e) && e.data.wireToolRequestIds?.some(id => toolRequests.has(id))))
        return unavailable("interaction-link-or-boundary");
    const found = new Map(), ids = new Map(), sequences = new Map(), eventIds = new Map();
    const relatedIds = new Set([...expected.keys(), ...events.filter(e => e.type === "session.usage_record" && origin && e.data.origin === origin)
        .map(e => e.data.apiCallId)]);
    let earlierReceipts;
    const repeatedBeforePrompt = receipt => {
        if (!safeId(receipt.id) || !receipt.data.apiCallId || !receipt.data.tokens
            || receipt.data.accounting?.source && receipt.data.accounting.source !== rawSessionId(record.sourceSessionId)
            || !(Date.parse(receipt.timestamp) < Date.parse(prompt.timestamp))) return false;
        if (!earlierReceipts) {
            earlierReceipts = new Map();
            for (const e of events.slice(0, start)) {
                if (!earlierReceipts.has(e.id)) earlierReceipts.set(e.id, e.type === "session.usage_record" ? e : null);
                else if (!isDeepStrictEqual(earlierReceipts.get(e.id), e)) earlierReceipts.set(e.id, null);
            }
        }
        return isDeepStrictEqual(earlierReceipts.get(receipt.id), receipt);
    };
    for (const e of events) {
        if (e.type === "assistant.message") {
            const m = e.data.wireOriginalModel;
            if (relatedIds.has(modelRequestKey(m)) && (!own(e) || rival(e) || e.agentId || e.data.parentToolCallId)) return unavailable("conflicting-link");
        }
        if (e.type !== "session.usage_record") continue;
        const r = e.data;
        const related = relatedIds.has(r.apiCallId);
        for (const [index, key] of [[eventIds,e.id],[ids, r.accounting?.id], [sequences, r.accounting?.seq]]) {
            if (key == null) continue;
            if (index.has(key) && index.get(key) !== r.apiCallId && (related || relatedIds.has(index.get(key)))) return unavailable("conflicting-receipt");
            index.set(key, r.apiCallId);
        }
        if (!related) {
            if (windowEvents.has(e) && (!origin || !r.origin) && !repeatedBeforePrompt(e)) return unavailable("conflicting-link");
            continue;
        }
        if (r.wireReceiptConflict) return unavailable("conflicting-receipt");
        if (!r.tokens || !r.apiCallId || Date.parse(e.timestamp) < Date.parse(prompt.timestamp)
            || expected.get(r.apiCallId) && r.model !== expected.get(r.apiCallId)
            || r.accounting?.source && r.accounting.source !== rawSessionId(record.sourceSessionId)
            || r.origin && origin && r.origin !== origin) return unavailable("invalid-receipt");
        const prior = found.get(r.apiCallId);
        if (prior && (!sameReceiptData(prior.data, r) || e.id === prior.id && e.timestamp !== prior.timestamp)) return unavailable("conflicting-receipt");
        if (!prior || !prior.data.effort && r.effort) found.set(r.apiCallId, e);
    }
    const partial = [...expected.keys()].some(id => !found.has(id));
    if (open || partial) {
        if (onEfforts && !usedReview) {
            // Response order, not receipt delivery time, identifies the first request. A missing
            // earlier receipt must not promote the next one or carry any partial token charge.
            const efforts = [...expected.keys()].flatMap((apiCallId, index) => {
                const receipt = found.get(apiCallId);
                return receipt?.data.effort ? [{ first: index === 0, apiCallId, receiptId: receipt.id, at: receipt.timestamp,
                    model: receipt.data.model, effort: receipt.data.effort,
                    ...(linked.has(apiCallId) ? { linkedToolStarts: linked.get(apiCallId) } : {}) }] : [];
            });
            if (efforts.length) onEfforts(efforts);
        }
        return unavailable(open ? "no-end-after-tool-request" : found.size ? "partial-receipts" : "no-linked-receipt");
    }
    // The answer is the response that ended this exchange: its own last reply, with no tool request in that model request.
    const last = unfinished ? null : responses.filter(e => windowEvents.has(e)).at(-1), answerKey = last && responseEvents.get(last.id);
    const answer = answerKey && responses.every(e => responseEvents.get(e.id) !== answerKey || e.data.hasToolRequests === false) ? answerKey : null;
    const calls = [...found.values()].map(e => ({ receiptId: e.id, apiCallId: e.data.apiCallId,
        origin: e.data.origin, at: e.timestamp, model: e.data.model, tokens: e.data.tokens, ...(e.data.effort ? { effort: e.data.effort } : {}),
        ...(unfinished ? { unfinished: true } : {}),
        ...(e.data.apiCallId === answer ? { answer: true } : {}),
        ...(linked.has(e.data.apiCallId) ? { linkedToolStarts:linked.get(e.data.apiCallId) } : {}) })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return usedReview && !matchesReview(calls) ? unavailable("recovered-receipts-changed") : calls;
}

export const retainedInteractionId = data => safeId(data?.interactionId) ? { wireUsageOrigin: originDigest(data) } : {};

export function sameJournalCharge(call, data) {
    return call.model === data.model && call.origin === data.origin && isDeepStrictEqual(call.tokens, data.tokens);
}

// On an unchanged journal, the first receipt remains the source of the charge's time
// even if only a later delivery fits the compact read. Keep freshly verified tool links.
export function keepFirstJournalReceipts(calls, saved) {
    const first = new Map(saved.filter(c => c.source !== "copilot-usage-index" && c.receiptId && Number.isFinite(Date.parse(c.at)))
        .map(c => [c.apiCallId, c]));
    let replaced = false;
    const result = calls.map(c => {
        const prior = first.get(c.apiCallId);
        if (!prior || prior.receiptId === c.receiptId || !sameJournalCharge(prior, c)) return c;
        replaced = true;
        return { ...c, receiptId: prior.receiptId, at: prior.at };
    });
    return replaced ? result.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : calls;
}

// A chat read again can say which request wrote a counted prompt's answer. Only the flag is added, and only
// when the fresh reading is the identical set of charges; any difference leaves the saved count as it was.
export function withAnswer(saved, fresh) {
    if (!saved?.length || !fresh?.length || saved.some(c => c.answer === true || c.source === "copilot-usage-index")) return null;
    const kept = keepFirstJournalReceipts(fresh, saved), answers = kept.filter(c => c.answer === true);
    if (answers.length !== 1 || !isDeepStrictEqual(usageCharges(saved), usageCharges(kept))) return null;
    return saved.map(c => c.apiCallId === answers[0].apiCallId ? { ...c, answer: true } : c);
}

// Older prompts can age out of the bounded tail. Keep their committed facts
// unless new evidence actually contests or extends their membership.
export function revisitsUsage(incoming, record, context) {
    if (!record.usageCalls?.length) return false;
    const apis = new Map(record.usageCalls.map(call => [call.apiCallId, call]));
    const origins = new Set(record.usageCalls.map(call => call.origin).filter(Boolean));
    return incoming.some(e => {
        if (e.type === "user.message") return e.id === record.userPrompt?.sourceEventId || origins.has(e.data.wireUsageOrigin)
            || e.data.messageId && e.data.messageId === record.originalModelEvidence?.promptMessageId;
        if (e.type === "session.completion_receipt") return e.data.start === record.userPrompt?.sourceEventId;
        if (e.type === "assistant.message") {
            const m = e.data.wireOriginalModel, api = modelRequestKey(m), run = e.data.wireUsageOrigin;
            const message = m?.originatingMessageId ?? e.data.originatingMessageId;
            if (apis.has(api) || origins.has(run)) return true;
            if (!message || message !== record.originalModelEvidence?.promptMessageId) return false;
            // Copilot sometimes repeats the first message ID on a later run's reply.
            // Disregard that weaker claim only when a distinct later prompt actually owns the new run.
            if (!context || !api || !run || origins.size !== 1 || e.agentId || e.data.parentToolCallId || e.data.wireUsageExcluded
                || record.originalModelEvidence.responses?.some(r => r.eventId === e.id
                    && (modelRequestKey(r) !== api || r.at !== e.timestamp || r.turnId !== e.data.turnId || r.model !== m.model))) return true;
            const owners = context.filter(p => p.type === "user.message" && p.data.wireUsageOrigin === run && p.data.wireDelivery !== "steering");
            const [p] = owners;
            return !(owners.length === 1 && p.id !== record.userPrompt?.sourceEventId && ["idle", "queued"].includes(p.data.wireDelivery)
                && !p.agentId && !p.data.parentToolCallId && !p.data.wireUsageExcluded && !p.data.wirePromptCapture?.conflict
                && !["credential-excluded", "unsupported-content"].includes(p.data.wirePromptCapture?.reason)
                && safeId(p.data.messageId) && p.data.messageId !== message
                && context.indexOf(p) < context.indexOf(e) && Date.parse(p.timestamp) > Date.parse(record.userPrompt?.sourceTimestamp)
                && Date.parse(p.timestamp) <= Date.parse(e.timestamp));
        }

        if (e.type !== "session.usage_record") return false;
        const prior = apis.get(e.data.apiCallId);
        return prior ? !sameJournalCharge(prior, e.data) : origins.has(e.data.origin);
    });
}

export function retainedReceiptContext(events, records, sourceSessionId) {
    const messages = new Set(), apiCalls = new Set(), origins = new Set(), promptIds = new Map();
    for (const record of records) if (record.sourceSessionId === sourceSessionId && !record.assessmentMembershipPruned && record.toolCalls?.length) {
        for (const call of record.usageCalls ?? []) apiCalls.add(call.apiCallId);
        const model = record.originalModelEvidence;
        if (record.userPrompt?.sourceEventId) promptIds.set(record.userPrompt.sourceEventId, record.userPrompt.sourceTimestamp);
        if (model?.promptMessageId && !model.invalid && !model.ambiguous && !model.conflict) {
            messages.add(model.promptMessageId);
            for (const response of model.responses) {
                const api = modelRequestKey(response);
                if (api) apiCalls.add(api);
            }
        }
    }
    const runOwners = new Map(), pending = new Map();
    let activeOwner;
    for (const e of events) {
        if (e.type === "wire.history_gap" || e.type === "session.shutdown" || e.type === "user.message" && !e.data.wireUsageOrigin) activeOwner = null;
        if (e.type === "user.message" && e.data.wireUsageOrigin) {
            const run = e.data.wireUsageOrigin;
            if (messages.has(e.data.messageId) || promptIds.has(e.id)) origins.add(run);
            if (activeOwner && !promptIds.has(e.id) && continuesRun(e, activeOwner)
                && !e.data.wirePromptCapture?.conflict && !["credential-excluded","unsupported-content"].includes(e.data.wirePromptCapture?.reason)) continue;
            const owned = promptIds.has(e.id) && promptIds.get(e.id) === e.timestamp && !e.data.wireUsageExcluded && !e.data.wirePromptCapture?.conflict
                && !["credential-excluded","unsupported-content"].includes(e.data.wirePromptCapture?.reason);
            activeOwner = owned && !runOwners.has(run) ? e : null;
            runOwners.set(run, activeOwner);
        } else if (e.type === "session.usage_record" && promptIds.size && e.data.apiCallId && !e.data.origin && !apiCalls.has(e.data.apiCallId)) {
            pending.set(e.data.apiCallId, undefined);
        }
    }
    // A request-only receipt can arrive before the exchange closes. Keep its original
    // only for a known Work IQ prompt, even when model evidence lacks a logical message ID.
    if (pending.size) for (const e of events) if (e.type === "assistant.message") {
        const api = modelRequestKey(e.data.wireOriginalModel);
        if (!pending.has(api)) continue;
        const owner = runOwners.get(e.data.wireUsageOrigin);
        const linked = owner && !e.agentId && !e.data.parentToolCallId && !e.data.wireUsageExcluded
            && (!e.data.originatingMessageId || e.data.originatingMessageId === owner.data.messageId);
        const prior = pending.get(api);
        pending.set(api, linked && (prior === undefined || prior === owner) ? owner : null);
    }
    for (const [api, owner] of pending) if (owner) apiCalls.add(api);
    return events.filter(e => e.type === "session.completion_receipt" ? promptIds.has(e.data.start)
        : e.type !== "session.usage_record" || apiCalls.has(e.data.apiCallId) || origins.has(e.data.origin));
}
