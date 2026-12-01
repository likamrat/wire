const gapReasons = new Set(["malformed-line", "oversized-line", "initial-window", "context-evicted", "credential-excluded", "unavailable"]);
const idValue = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(value);

// Only a recorded steering delivery into the running root is a continuation.
export function continuesRun(event, root) {
    const data = event.data ?? {}, rootData = root?.data ?? {};
    return data.wireDelivery === "steering" && ["idle", "queued"].includes(rootData.wireDelivery)
        && idValue(rootData.wireUsageOrigin) && data.wireUsageOrigin === rootData.wireUsageOrigin
        && !event.agentId && !root.agentId && !data.parentToolCallId && !data.wireUsageExcluded && !rootData.wireUsageExcluded
        && idValue(data.messageId) && data.messageId !== rootData.messageId;
}

// Copilot can deliver its own message without a named sender into the request an earlier prompt started. It continues
// that request only when the request's single completion receipt ends after the delivery AND after every reply naming the
// delivery and every call those replies requested or that follows the delivery before the next prompt. A shared interaction
// ID alone isn't proof: the producer can reuse it after a request completes, and older producers recorded no receipt.
// Otherwise the delivery stays its own prompt; its author stays unrecorded either way.
export function hostDeliveredInRun(event, root, authorship, events) {
    const data = event.data ?? {}, rootData = root?.data ?? {};
    if (!(authorship?.actor === "unknown" && authorship.basis === "system-source" && ["idle", "queued"].includes(data.wireDelivery)
        && ["idle", "queued"].includes(rootData.wireDelivery)
        && idValue(rootData.wireUsageOrigin) && data.wireUsageOrigin === rootData.wireUsageOrigin
        && !event.agentId && !root.agentId && !data.parentToolCallId && !data.wireUsageExcluded && !rootData.wireUsageExcluded
        && idValue(data.messageId) && data.messageId !== rootData.messageId)) return false;
    const closures = events.filter(e => e.type === "session.completion_receipt" && e.data?.start === root.id);
    if (closures.length !== 1) return false;
    const at = events.indexOf(event), endAt = events.findIndex(e => e.id === closures[0].data.end);
    if (!(at > events.indexOf(root) && endAt > at && events.indexOf(closures[0]) > endAt)) return false;
    const replies = events.filter(e => e.type === "assistant.message" && e.data?.originatingMessageId === data.messageId);
    const requested = new Set(replies.flatMap(e => e.data.wireToolRequestIds ?? retainedToolRequestIds(e)));
    const next = events.findIndex((e, k) => k > at && e.type === "user.message" && e.data?.wireDelivery !== "steering");
    const before = next < 0 ? events.length : next;
    const calls = events.filter((e, k) => e.type === "tool.execution_start" && (requested.has(e.data?.toolCallId) || k > at && k < before));
    return [...replies, ...calls].every(e => { const k = events.indexOf(e); return k > at && k < endAt; });
}

export function validEventEnvelope(event) {
    return event && !Array.isArray(event) && typeof event.id === "string" && event.id
        && typeof event.type === "string" && typeof event.timestamp === "string" && Number.isFinite(Date.parse(event.timestamp));
}

export function retainedToolRequestIds(event) {
    const requests = event.data?.toolRequests;
    return Array.isArray(requests) && requests.length <= 256
        && requests.every(request => idValue(request?.toolCallId))
        ? [...new Set(requests.map(request => request.toolCallId))] : [];
}

function competingPromptStarts(events) {
    const starts = new Map(), competing = new Set();
    for (const { type, data, id } of events) {
        if (type !== "tool.execution_start" || !idValue(data?.toolCallId)) continue;
        const key = data.toolCallId;
        if (data.wireCompetingPromptStart === true || starts.has(key) && starts.get(key) !== id) competing.add(key);
        starts.set(key, id);
    }
    return competing;
}

// Mark all copies before deduplication and checkpoint pruning, including a redelivery of a marked start.
export function retainCompetingPromptStarts(events) {
    const competing = competingPromptStarts(events);
    return competing.size ? events.map(e => e.type === "tool.execution_start" && competing.has(e.data.toolCallId)
        && e.data.wireCompetingPromptStart !== true ? { ...e, data: { ...e.data, wireCompetingPromptStart: true } } : e) : events;
}

// A hidden skill injection (SDK source `skill-<name>`) is host context inside the current request, never an original.
export const hostInjection = event => event?.type === "user.message"
    && (typeof event.data?.source === "string" && event.data.source.startsWith("skill-") || event.data?.wireHostInjection === true);

export function createPromptLinks(events, { anchors = new Set() } = {}) {
    const messages = new Map(), requests = new Map(), runRoots = new Map(), competingStarts = competingPromptStarts(events);
    // SDK: a sub-agent's assistant.turn_start records its agentId and the task call that spawned it (parentToolCallId).
    const spawns = new Map(), turnKey = (agentId, turnId) => JSON.stringify([agentId, turnId]);
    const injected = event => hostInjection(event) && !anchors.has(event.id);
    for (const event of events) {
        const data = event.data ?? {};
        if (event.type === "assistant.turn_start" && idValue(event.agentId) && idValue(data.turnId) && idValue(data.parentToolCallId)) {
            const key = turnKey(event.agentId, data.turnId);
            if (!spawns.has(key)) spawns.set(key, new Set());
            spawns.get(key).add(data.parentToolCallId);
        }
        if (event.type === "user.message" && idValue(data.messageId)) {
            if (!messages.has(data.messageId)) messages.set(data.messageId, []);
            messages.get(data.messageId).push(event);
        }
        // A steering message shares its root's run; every other prompt that records a run claims it. Injected context claims none.
        if (event.type === "user.message" && typeof data.wireUsageOrigin === "string" && data.wireDelivery !== "steering" && !injected(event)) {
            if (!runRoots.has(data.wireUsageOrigin)) runRoots.set(data.wireUsageOrigin, []);
            runRoots.get(data.wireUsageOrigin).push(event);
        }
        if (event.type !== "assistant.message") continue;
        const ids = data.wireToolRequestIds ?? retainedToolRequestIds(event);
        for (const id of Array.isArray(ids) ? ids.filter(idValue) : []) {
            if (!requests.has(id)) requests.set(id, []);
            requests.get(id).push(event);
        }
    }
    // The single prompt a root reply names, or why it can't be established. Turn checks are the caller's.
    const originOf = (response, call) => {
        const data = response.data ?? {}, origins = messages.get(data.originatingMessageId);
        if (!origins?.length) return { reason: "unlinked" };
        if (origins.length !== 1) return { reason: "ambiguous-link" };
        let prompt = origins[0];
        // A reply naming injected context names no original. The run's single qualified prompt started the work only when
        // the reply and the injection both record that run; otherwise the original stays unresolved.
        if (injected(prompt)) {
            const run = data.wireUsageOrigin, owners = typeof run === "string" ? runRoots.get(run) ?? [] : [];
            if (typeof run !== "string" || prompt.data?.wireUsageOrigin !== run || owners.length !== 1
                || owners[0].agentId || owners[0].data.wireUsageExcluded) return { reason: "unlinked" };
            prompt = owners[0];
        }
        // The producer can repeat an earlier prompt's message ID on replies to a later prompt; when both
        // record a run, the reply's run names the prompt that started it. An unclear run owner is refused.
        const run = data.wireUsageOrigin, namedRun = prompt.data?.wireUsageOrigin;
        if (typeof run === "string" && typeof namedRun === "string" && run !== namedRun) {
            const owners = (runRoots.get(run) ?? []).filter(owner => !owner.agentId && !owner.data.wireUsageExcluded);
            if (owners.length !== 1 || owners.length !== (runRoots.get(run) ?? []).length) return { reason: "ambiguous-link" };
            prompt = owners[0];
        }
        if (!(Date.parse(prompt.timestamp) <= Date.parse(response.timestamp)
            && Date.parse(response.timestamp) <= Date.parse(call.timestamp))) return { reason: "ambiguous-link" };
        return { event: prompt };
    };
    // A sub-agent's call follows recorded IDs only: its own turn names the task call that spawned the sub-agent, and one
    // root reply requested that task call. Nested sub-agents repeat the step. Order, timing and shared runs are never used.
    const spawningRequest = call => {
        let agentId = call.agentId, turnId = call.data?.turnId, own = call.data?.parentToolCallId;
        for (let depth = 0; depth < 8; depth++) {
            const parents = new Set([...(idValue(agentId) && idValue(turnId) ? spawns.get(turnKey(agentId, turnId)) ?? [] : []),
                ...(idValue(own) ? [own] : [])]);
            if (parents.size !== 1) return null;
            const requesters = requests.get([...parents][0]) ?? [];
            const first = requesters[0];
            if (!first || requesters.some(r => r.agentId !== first.agentId || r.data?.turnId !== first.data?.turnId
                || r.data?.originatingMessageId !== first.data?.originatingMessageId || r.data?.parentToolCallId !== first.data?.parentToolCallId)) return null;
            if (!first.agentId && !first.data?.parentToolCallId) return first;
            agentId = first.agentId; turnId = first.data?.turnId; own = first.data?.parentToolCallId;
        }
        return null;
    };
    return (call, preceding) => {
        if (competingStarts.has(call.data?.toolCallId)) return { reason: "ambiguous-link", method: "unavailable" };
        const all = requests.get(call.data?.toolCallId) ?? [];
        if (all.some(response => response.data.wireIncompletePromptLink)) return { reason: "unlinked", method: "unavailable" };
        if (call.agentId || call.data?.parentToolCallId) {
            const root = spawningRequest(call);
            const origin = root && all.every(response => response.agentId === call.agentId) && originOf(root, call);
            if (origin?.event) return { event: origin.event, method: "explicit-message", ...(idValue(root.id) ? { requestEventId: root.id } : {}) };
        }
        const candidates = all.filter(response => idValue(response.data?.originatingMessageId));
        if (!candidates.length) return null;
        // The requests disagree even if one of the named originals is no longer retained.
        if (candidates.some(response => response.data.originatingMessageId !== candidates[0].data.originatingMessageId)) {
            return { reason: "ambiguous-link", method: "unavailable" };
        }
        const linked = candidates.map(response => {
            const data = response.data ?? {};
            if (response.agentId || data.parentToolCallId || call.agentId || call.data?.parentToolCallId) return { reason: "unlinked" };
            const origin = originOf(response, call);
            if (origin.reason) return origin;
            const prompt = origin.event;
            if (!idValue(data.turnId) || !idValue(call.data?.turnId) || candidates.length !== all.length) {
                return prompt.id === preceding?.id ? { event: prompt, method: "recorded-order" } : { reason: "unlinked" };
            }
            return data.turnId === call.data.turnId ? { event: prompt, method: "explicit-message" } : { reason: "ambiguous-link" };
        });
        const reason = linked.some(link => link.reason === "ambiguous-link") ? "ambiguous-link"
            : linked.some(link => link.reason) ? "unlinked"
                : linked.some(link => link.event.id !== linked[0].event.id) ? "ambiguous-link" : null;
        if (reason) return { reason, method: "unavailable" };
        const method = linked.every(link => link.method === "explicit-message") ? "explicit-message" : "recorded-order";
        return { event: linked[0].event, method, ...(method === "explicit-message" && candidates.length === 1
            && idValue(candidates[0].id) ? { requestEventId: candidates[0].id } : {}) };
    };
}

export function canLinkMissingPrompt(prior, next) {
    if (prior.sourceSessionId !== next.sourceSessionId || prior.userPrompt?.sourceEventId
        || prior.userPrompt?.text !== null || prior.userPrompt.capture?.version !== 1
        || prior.userPrompt.capture.reason === "ambiguous-link"
        || prior.userPrompt.capture.original !== "unavailable" || !next.userPrompt?.sourceEventId
        || next.promptAssociationEvidence?.method !== "explicit-message") return false;
    const fields = ["toolCalls", "graphActivities"];
    return fields.some(field => prior[field]?.length) && fields.every(field => (prior[field] ?? []).every(item =>
        next[field]?.some(update => field === "toolCalls" ? item.toolCallId && item.startEventId
            && item.toolCallId === update.toolCallId && item.startEventId === update.startEventId
            : item.activityId && item.activityId === update.activityId)));
}

// Existing call identities own their groups. Evicted context must not create a second origin for a saved call.
export function alignPromptUpdates(current, updates) {
    const units = new Map(), origins = new Map();
    const key = (record, field, item) => JSON.stringify([record.sourceSessionId, field,
        field === "toolCalls" ? [item.toolCallId, item.startEventId] : item.activityId]);
    const origin = record => JSON.stringify([record.sourceSessionId, record.userPrompt?.sourceEventId]);
    const add = (map, key, record) => map.set(key, map.has(key) && map.get(key) !== record ? null : record);
    for (const record of current.filter(record => record.workloadKind === "recorded-history" && !record.isLegacy)) {
        if (record.userPrompt?.sourceEventId) add(origins, origin(record), record);
        for (const field of ["toolCalls", "graphActivities"]) for (const item of record[field] ?? []) add(units, key(record, field, item), record);
    }
    return updates.flatMap(next => {
        const buckets = new Map();
        const owners = new Set(["toolCalls", "graphActivities"].flatMap(field =>
            (next[field] ?? []).map(item => units.get(key(next, field, item))).filter(Boolean)));
        const owner = owners.size === 1 ? [...owners][0] : null;
        const groupOwner = owner && (owner.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId
            || canLinkMissingPrompt(owner, next)) ? owner : null;
        for (const field of ["toolCalls", "graphActivities"]) for (const item of next[field] ?? []) {
            const identity = key(next, field, item);
            if (units.has(identity) && !units.get(identity)) continue;
            const prior = units.get(identity) ?? (next.userPrompt?.sourceEventId ? origins.get(origin(next)) : null) ?? groupOwner;
            const id = prior?.scenarioId ?? next.scenarioId;
            if (!buckets.has(id)) buckets.set(id, { prior, update: { ...next, scenarioId: id, toolCalls: [],
                ...(next.graphActivities ? { graphActivities: [] } : {}) } });
            buckets.get(id).update[field].push(field === "graphActivities" ? { ...item, scenarioId: id } : item);
        }
        return [...buckets.values()].map(({ prior, update }) => {
            if (!prior || prior.userPrompt?.sourceEventId === update.userPrompt?.sourceEventId || canLinkMissingPrompt(prior, update)) return update;
            const conflictingLink = prior.userPrompt?.capture && (update.promptAssociationEvidence?.method === "explicit-message"
                || update.userPrompt?.capture?.reason === "ambiguous-link");
            return { ...update, userPrompt: conflictingLink ? { ...prior.userPrompt,
                capture: { ...prior.userPrompt.capture, reason: "ambiguous-link" } } : prior.userPrompt, followUpPrompts: prior.followUpPrompts,
                promptAssociationEvidence: prior.promptAssociationEvidence,
                originalModelEvidence: prior.originalModelEvidence, responseTiming: prior.responseTiming };
        });
    });
}

// An oversized line the reader verified as one of these bounded projections carries no prompt, reply or meter.
export const PROJECTED_GAP_TYPES = Object.freeze(["tool.execution_complete", "hook.start"]);
const projectedGap = (reason, projected) => projected === undefined || reason === "oversized-line" && PROJECTED_GAP_TYPES.includes(projected);

export function historyGap(id, reason, offset = 0, projected) {
    if (!gapReasons.has(reason) || !Number.isSafeInteger(offset) || offset < 0 || !projectedGap(reason, projected)) throw new TypeError("Invalid history gap.");
    return { id, type: "wire.history_gap", data: { reason, offset, ...(projected ? { projected } : {}) } };
}

export function isHistoryGap(event) {
    return event?.type === "wire.history_gap" && typeof event.id === "string" && event.id.startsWith("wire-gap-")
        && gapReasons.has(event.data?.reason) && Number.isSafeInteger(event.data.offset) && event.data.offset >= 0
        && projectedGap(event.data.reason, event.data.projected);
}

export function unavailablePrompt(reason = "unlinked", gap) {
    return {
        text: null, status: "unavailable", provenance: "unavailable",
        authorship: { actor: "unknown", basis: "missing-source" },
        capture: { version: 1, kind: "unknown", original: "unavailable", hostContext: "unknown", reason },
        ...(gap ? { gapId: gap.id } : {}),
    };
}
