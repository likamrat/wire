import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isManagedCliWorkIq, rawSessionId, recordOrigin } from "./cli-sources.mjs";
import { retainedInteractionId } from "./usage-receipts.mjs";
import { filterDeletedEvents } from "./deletion-identities.mjs";
import { textFindings } from "./privacy.mjs";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const types = new Set(["tool.execution_start", "hook.start", "hook.end", "permission.requested", "permission.completed"]);

// Keep only the identity and ordering of the selected call's causal chain, never hook arguments or results.
export function observeCliParent(e, offset, parents, selected, run, sourceId, deletion, verifyTool = false) {
    const d = e.data;
    if (!run || !types.has(e.type) || !d || e.agentId || e.ephemeral || e.checkpoint || d.parentToolCallId) return;
    const parent = typeof e.parentId === "string" && parents.get(digest(e.parentId));
    const start = e.type === "tool.execution_start" && selected(d.toolCallId);
    const call = e.type === "tool.execution_start" ? start && start.startEventId === e.id && start.startedAt === e.timestamp && start
        : parent && selected(parent.owner);
    if (!call || parent && (parent.offset >= offset || Date.parse(parent.at) > Date.parse(e.timestamp) || parent.run !== run)
        || d.turnId && d.turnId !== call.turnId || d.interactionId && retainedInteractionId(d).wireUsageOrigin !== run
        || filterDeletedEvents([e], sourceId, deletion)[0] !== e || textFindings(JSON.stringify(e)).some(f => f.mandatory)) return;
    if (e.type === "permission.requested" && parent?.type !== "tool.execution_start"
        || e.type === "permission.completed" && (parent?.type !== "permission.requested"
            || verifyTool && parent.permission && d.permissionRequestId && parent.permission !== digest(d.permissionRequestId))
        || e.type === "hook.start" && (!["permission.completed", "tool.execution_start", "hook.end"].includes(parent?.type)
            || typeof d.hookInvocationId !== "string" || !d.hookInvocationId || typeof d.hookType !== "string" || !d.hookType
            || d.input?.sessionId && d.input.sessionId !== rawSessionId(sourceId)
            || d.input?.toolCallId && d.input.toolCallId !== call.toolCallId)
        || e.type === "hook.end" && (parent?.type !== "hook.start" || parent.hook !== digest([d.hookType, d.hookInvocationId])
            || typeof d.success !== "boolean")) return;
    const tool = verifyTool && (e.type === "tool.execution_start" ? {
        name: d.toolName, logical: d.mcpToolName, server: d.mcpServerName, args: digest(d.arguments ?? null),
    } : parent.tool);
    if (verifyTool && e.type === "hook.start") {
        const i = d.input;
        if (i !== undefined && (!i || typeof i !== "object" || Array.isArray(i))
            || i?.toolName && ![tool.name, tool.logical].includes(i.toolName)
            || i?.serverName && i.serverName !== tool.server
            || [i?.toolArgs, i?.arguments].some(args => args !== undefined && digest(args) !== tool.args)
            || i?.toolCalls !== undefined && (!Array.isArray(i.toolCalls) || i.toolCalls.length !== 1 || i.toolCalls[0]?.id !== call.toolCallId
                || i.toolCalls[0]?.name !== tool.name || digest(i.toolCalls[0]?.args ?? null) !== tool.args)) return;
    }
    const ref = digest(e.id);
    parents.set(ref, { owner: call.toolCallId, run, type: e.type, offset, at: e.timestamp,
        parent: e.type === "tool.execution_start" ? null : digest(e.parentId), ...(tool ? { tool } : {}),
        ...(verifyTool && e.type === "permission.requested" && d.permissionRequestId ? { permission: digest(d.permissionRequestId) } : {}),
        ...(e.type === "hook.start" ? { hook: digest([d.hookType, d.hookInvocationId]) } : {}) });
}

export function cliEndDependencies(e, parents) {
    const events = [], hooks = [];
    for (let ref = digest(e.parentId); ref; ref = parents.get(ref)?.parent) {
        const node = parents.get(ref);
        if (!node || events.length > 16) return null;
        events.push(ref);
        if (node.hook) hooks.push(node.hook);
    }
    return { events, hooks };
}

export function linkedCliEnd(e, offset, call, parents, run) {
    const hook = typeof e.parentId === "string" && parents.get(digest(e.parentId));
    return !!(call && run && retainedInteractionId(e.data).wireUsageOrigin === run && hook?.type === "hook.end"
        && hook.run === run && hook.owner === call.toolCallId && hook.offset < offset && Date.parse(hook.at) <= Date.parse(e.timestamp));
}

// Only the new end comes from the live tail. A preceding bounded read may
// establish its original start and parents, but cannot supply another end to save.
export function freshCliCallResult({ source, record, call, end, entries, context, since, until, deletion }) {
    const e = end.event, d = e.data, sourceId = source.sessionId, run = retainedInteractionId(d).wireUsageOrigin;
    const prompt = record.userPrompt, roots = context.filter(ev => ev.type === "user.message" && ev.data.wireUsageOrigin === run
        && ev.data.wireDelivery !== "steering");
    const duration = Date.parse(e.timestamp) - Date.parse(call.startedAt);
    if (!run || recordOrigin(record) !== source.origin || record.workloadKind !== "recorded-history" || record.isLegacy || record.sample || record.synthetic
        || roots.length !== 1 || roots[0].id !== prompt?.sourceEventId || roots[0].timestamp !== prompt.sourceTimestamp
        || !prompt.text || roots[0].data.content !== prompt.text || roots[0].data.wireUsageExcluded || roots[0].data.wirePromptCapture?.conflict
        || !(Date.parse(prompt.sourceTimestamp) >= Date.parse(since) && Date.parse(call.startedAt) >= Date.parse(prompt.sourceTimestamp)
            && Date.parse(e.timestamp) <= Date.parse(until)) || !Number.isSafeInteger(duration) || duration < 0
        || d.success !== true || d.toolUsage || e.agentId || d.parentToolCallId || !d.turnId || d.turnId !== call.turnId || call.parentToolCallId
        || !Number.isSafeInteger(end.returnedTextBytes) || call.returnedTextBytes != null || call.toolTokenReceipt
        || filterDeletedEvents([e], sourceId, deletion)[0] !== e || textFindings(JSON.stringify(e)).some(f => f.mandatory)) return null;
    const rootAt = context.indexOf(roots[0]), matchedStarts = context.filter(ev => ev.type === "tool.execution_start" && ev.data.toolCallId === d.toolCallId);
    const startAt = context.indexOf(matchedStarts[0]);
    if (matchedStarts.length !== 1 || matchedStarts[0].id !== call.startEventId || startAt <= rootAt || matchedStarts[0].data.wireCompetingPromptStart
        || matchedStarts[0].data.wireUsageExcluded || context.some(ev => ev !== roots[0] && ev.id === prompt.sourceEventId)
        || context.slice(rootAt + 1, startAt).some(ev => ev.type === "user.message" && !(ev.data.wireDelivery === "steering" && ev.data.wireUsageOrigin === run)
            || ev.type === "session.shutdown" || ev.type === "wire.history_gap" && !ev.data.projected
            || ev.type === "session.completion_receipt" && ev.data.start === prompt.sourceEventId)) return null;
    const starts = entries.filter(x => x.event.type === "tool.execution_start" && x.event.data?.toolCallId === d.toolCallId);
    const ends = entries.filter(x => x.event.type === e.type && x.event.data?.toolCallId === d.toolCallId);
    if (starts.length !== 1 || ends.length !== 1 || ends[0] !== end) return null;
    const start = starts[0], s = start.event, data = s.data;
    if (s.id !== call.startEventId || s.timestamp !== call.startedAt || !isManagedCliWorkIq(data) || start.offset >= end.offset
        || call.tool !== `workiq-${data.mcpToolName}` || data.turnId !== d.turnId || !isDeepStrictEqual(data.arguments, call.requestArgs)) return null;
    const parents = new Map(), ids = new Set(), duplicates = new Set(), hooks = new Map();
    let through = start.offset;
    for (const item of entries) {
        const ev = item.event, ref = digest(ev.id);
        if (ids.has(ref)) duplicates.add(ref);
        ids.add(ref);
        if (["hook.start", "hook.end"].includes(ev.type)) {
            const hook = digest([ev.data?.hookType, ev.data?.hookInvocationId]); hooks.set(hook, (hooks.get(hook) ?? 0) + 1);
        }
        if (item.offset < start.offset || item.offset >= end.offset) continue;
        if (item.offset !== through || ["user.message", "session.shutdown", "session.completion_receipt"].includes(ev.type)) return null;
        through = item.endOffset;
        if (types.has(ev.type) && (item.cliFieldsVerified || item.originalDigest && digest(ev) === (item.fieldsDigest ?? item.originalDigest))) {
            observeCliParent(ev, item.offset, parents, id => id === call.toolCallId && call, run, sourceId, deletion, true);
        }
    }
    if (through !== end.offset || duplicates.has(digest(e.id)) || !parents.has(digest(s.id))
        || !(e.parentId === s.id || linkedCliEnd(e, end.offset, call, parents, run))) return null;
    const deps = cliEndDependencies(e, parents);
    if (!deps || deps.events.some(ref => duplicates.has(ref)) || deps.hooks.some(ref => hooks.get(ref) !== 2)) return null;
    return { ...call, completionEventId: e.id, completedAt: e.timestamp, durationMs: duration,
        reportedOutcome: "succeeded", toolSucceeded: true, returnedTextBytes: end.returnedTextBytes };
}
