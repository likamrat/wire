import { promptAuthorship } from "./prompt-authorship.mjs";
import { groupAssociationMethod } from "./prompt-linkage.mjs";

// Saved Work IQ calls whose interaction has no proven originating prompt move to the prompt Copilot's own records name:
// the sub-agent chain (delegation) or the single requesting reply in the call's turn (direct link). Order, timing and
// proximity are never used. Saved call facts are kept; only the link fact is added and the call changes interaction.
export const CALL_RELINK_VERSION = 1;
const relinkableGaps = new Set(["unlinked", "context-evicted", "initial-window"]);
const callKey = call => JSON.stringify([call.toolCallId, call.startEventId]);
const startFields = ["startEventId", "startedAt", "turnId", "tool"];

const historyRecord = record => record.workloadKind === "recorded-history" && !record.isLegacy && !record.sample;
const settledPrompt = prompt => typeof prompt?.sourceEventId === "string" && prompt.sourceEventId
    && prompt.capture?.conflict !== true && prompt.capture?.reason !== "ambiguous-link";

// A record is a target when it has no originating prompt (unlinked or lost context), or its anchor is skill
// instructions Copilot added inside a request, which an older rule saved as the prompt.
export function relinkTargets(records, sourceSessionId, storedCounts = new Set()) {
    return records.filter(record => record.sourceSessionId === sourceSessionId && historyRecord(record)
        && !record.usageCalls?.length && !storedCounts.has(record.scenarioId)
        && record.toolCalls?.some(call => typeof call.toolCallId === "string" && typeof call.startEventId === "string")
        && (!record.userPrompt?.sourceEventId && relinkableGaps.has(record.userPrompt?.capture?.reason)
            || settledPrompt(record.userPrompt) && promptAuthorship.read(record.userPrompt).basis === "host-skill"));
}

export function relinkTargetKeys(targets) {
    return targets.flatMap(record => record.toolCalls.map(call => JSON.stringify([record.scenarioId, callKey(call)]))).sort();
}

// The part of a retained event the prompt links read: IDs, times, run digests and parent/child links. No prompt or reply text,
// call arguments, results or receipts. A user message remembers its page, so the text of a prompt that needs a new interaction
// can be read again from that page when the move is applied, without being stored.
export function relinkSkeleton(event, page) {
    if (!event || ["tool.execution_complete", "session.usage_record"].includes(event.type)) return null;
    if (event.type === "tool.execution_start") return { ...event, data: { ...event.data, arguments: {} } };
    if (event.type === "assistant.message" || event.type === "user.message") {
        const { content: _text, ...data } = event.data;
        return { ...event, data: { ...data, ...(event.type === "user.message" ? { wireRelinkPage: page } : {}) } };
    }
    return event;
}

// Prompts a proof names that have no saved interaction yet: only these need their text to create one.
export function relinkPromptsToRead(records, sourceSessionId, proofs) {
    const saved = new Set(records.filter(record => record.sourceSessionId === sourceSessionId && historyRecord(record))
        .map(record => record.userPrompt?.sourceEventId).filter(Boolean));
    return new Set([...proofs.values()].map(proof => proof.promptEventId).filter(id => !saved.has(id)));
}

// The anchors an extraction for these targets must not honor: a skill anchor would otherwise keep naming itself.
export function relinkReleasedAnchors(targets) {
    return new Set(targets.filter(record => record.userPrompt?.sourceEventId).map(record => record.userPrompt.sourceEventId));
}

// Proofs from a current extraction of the original history: each targeted call's own recorded link to one settled prompt.
export function relinkProofs(targets, extracted) {
    const saved = new Map(targets.flatMap(record => record.toolCalls.map(call => [callKey(call), call])));
    const proofs = new Map(), refused = new Set();
    for (const scenario of extracted) {
        const prompt = scenario.userPrompt;
        for (const call of scenario.toolCalls ?? []) {
            const key = callKey(call), prior = saved.get(key);
            if (!prior) continue;
            const delegated = call.delegation?.version === 1 && call.delegation.conflict !== true
                && call.delegation.promptEventId === prompt?.sourceEventId;
            const direct = call.promptLink?.version === 1 && call.promptLink.promptEventId === prompt?.sourceEventId;
            if (!settledPrompt(prompt) || !delegated && !direct || proofs.has(key)
                || startFields.some(field => prior[field] !== call[field])) { refused.add(key); continue; }
            const { toolCalls: _calls, graphActivities: _graph, ...owner } = scenario;
            proofs.set(key, { promptEventId: prompt.sourceEventId, method: delegated ? "delegated-task" : "explicit-message",
                link: delegated ? { delegation: call.delegation } : { promptLink: call.promptLink }, owner });
        }
    }
    for (const key of refused) proofs.delete(key);
    return proofs;
}

// Saved groups that already name the same prompt (same event, time and text) are one interaction shown as several cards:
// an older collection linked each unlinked group to the prompt in place. They fold into one group when every call in the
// groups being folded carries a recorded link (delegation or direct) to that prompt. The kept group keeps its own ID and
// prompt-level facts. A group with a saved token count, judged on the stored records passed as storedCounts as well as
// the working copy, is never folded or kept: it stays its own card with its count. Running it again changes nothing.
export function mergeSamePromptGroups(records, sourceSessionId, storedCounts = new Set()) {
    const counted = record => storedCounts.has(record.scenarioId) || Boolean(record.usageCalls?.length);
    const groups = new Map();
    for (const record of records) {
        if (record.sourceSessionId !== sourceSessionId || !historyRecord(record) || !settledPrompt(record.userPrompt) || counted(record)) continue;
        if (!groups.has(record.userPrompt.sourceEventId)) groups.set(record.userPrompt.sourceEventId, []);
        groups.get(record.userPrompt.sourceEventId).push(record);
    }
    const retired = new Set(), replaced = new Map();
    for (const [promptEventId, copies] of groups) {
        if (copies.length < 2 || copies.some(record => record.userPrompt.sourceTimestamp !== copies[0].userPrompt.sourceTimestamp
            || record.userPrompt.text !== copies[0].userPrompt.text)) continue;
        const linked = call => call.delegation?.version === 1 && !call.delegation.conflict && call.delegation.promptEventId === promptEventId
            || call.promptLink?.version === 1 && call.promptLink.promptEventId === promptEventId;
        const proven = record => record.toolCalls?.length && record.toolCalls.every(linked) && !record.graphActivities?.length;
        const keep = copies.find(record => record.scenarioId === `history-${sourceSessionId}-${promptEventId}`)
            ?? copies.filter(proven).toSorted((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt))
                || a.scenarioId.localeCompare(b.scenarioId))[0];
        // Only copies whose every call is linked to the prompt fold; any other copy stays its own card.
        const folded = copies.filter(record => record !== keep && proven(record));
        if (!keep || !folded.length) continue;
        const calls = new Map(keep.toolCalls.map(call => [callKey(call), call]));
        let method = keep.promptAssociationEvidence?.method ?? "unavailable";
        for (const record of folded) {
            for (const call of record.toolCalls) if (!calls.has(callKey(call))) calls.set(callKey(call), call);
            method = groupAssociationMethod(method, record.promptAssociationEvidence?.method, true);
            retired.add(record.scenarioId);
        }
        replaced.set(keep.scenarioId, { ...keep, promptAssociationEvidence: { version: 1, method },
            toolCalls: [...calls.values()].map((call, index) => ({ ...call, order: index + 1 })) });
    }
    return { records: records.flatMap(record => retired.has(record.scenarioId) ? [] : [replaced.get(record.scenarioId) ?? record]), retired };
}

// Moves each proven call to its prompt's interaction, creating that interaction from the extraction when none is saved.
// A record left with nothing is removed. Running it again on the result changes nothing.
export function applyCallRelinks(records, sourceSessionId, proofs, storedCounts = new Set()) {
    let next = records.map(record => record);
    const moved = [];
    for (const target of relinkTargets(records, sourceSessionId, storedCounts)) {
        const current = next.find(record => record.scenarioId === target.scenarioId);
        if (!current) continue;
        const byPrompt = new Map();
        for (const call of current.toolCalls) {
            const proof = proofs.get(callKey(call));
            // A withdrawn delegation or a direct link to another prompt is never overruled by a later read.
            if (!proof || proof.promptEventId === current.userPrompt?.sourceEventId || call.delegation?.conflict
                || call.promptLink && call.promptLink.promptEventId !== proof.promptEventId) continue;
            if (!byPrompt.has(proof.promptEventId)) byPrompt.set(proof.promptEventId, []);
            byPrompt.get(proof.promptEventId).push({ call, proof });
        }
        for (const [promptEventId, entries] of byPrompt) {
            const owners = next.filter(record => record.sourceSessionId === sourceSessionId && historyRecord(record)
                && record.userPrompt?.sourceEventId === promptEventId);
            if (owners.length > 1 || owners.some(owner => !settledPrompt(owner.userPrompt))) continue;
            const template = entries[0].proof.owner;
            if (!owners.length && (next.some(record => record.scenarioId === template.scenarioId) || typeof template.userPrompt?.text !== "string")) continue;
            const owner = owners[0] ?? { ...template, toolCalls: [] };
            let method = owner.promptAssociationEvidence?.method ?? entries[0].proof.method;
            const calls = [...owner.toolCalls];
            for (const { call, proof } of entries) {
                calls.push({ ...call, ...proof.link });
                method = groupAssociationMethod(method, proof.method, true);
                moved.push({ toolCallId: call.toolCallId, from: current.scenarioId, to: owner.scenarioId, method: proof.method });
            }
            const updated = { ...owner, promptAssociationEvidence: { version: 1, method },
                toolCalls: calls.map((call, index) => ({ ...call, order: index + 1 })) };
            const movedKeys = new Set(entries.map(({ call }) => callKey(call)));
            const remaining = next.find(record => record.scenarioId === current.scenarioId).toolCalls
                .filter(call => !movedKeys.has(callKey(call))).map((call, index) => ({ ...call, order: index + 1 }));
            next = owners.length ? next.map(record => record === owners[0] ? updated : record) : [...next, updated];
            next = next.flatMap(record => record.scenarioId !== current.scenarioId ? [record]
                : remaining.length || record.graphActivities?.length ? [{ ...record, toolCalls: remaining }] : []);
        }
    }
    return { records: next, moved };
}
