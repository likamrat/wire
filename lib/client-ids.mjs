import { rawSessionId } from "./cli-sources.mjs";
import { BoardError } from "./store.mjs";

// The IDs Copilot itself shows for one interaction, read on request only and never kept in the snapshot: its chat's session ID, and for
// each Work IQ call the model request that started it. That ID comes from the usage receipt naming that exact call start and is given
// only when WIRE kept it whole and a recorded model response of this interaction carries the same ID, so it is the model's API call ID
// and not an accounting or other ID. Tool call, turn and event IDs are never given as request IDs.
export function interactionClientIds(records, scenarioId) {
    if (typeof scenarioId !== "string" || !scenarioId) throw new BoardError("Name one interaction.", 422);
    const record = records.find(item => item.scenarioId === scenarioId);
    if (!record) throw new BoardError("WIRE has no recorded interaction with that ID.", 404);
    const evidence = record.originalModelEvidence;
    const prompt = record.userPrompt;
    const disputed = prompt?.capture?.conflict || prompt?.capture?.reason === "ambiguous-link" || evidence && (
        evidence.version !== 1 || evidence.invalid || evidence.conflict || evidence.ambiguous
        || evidence.sourceSessionId !== record.sourceSessionId || evidence.promptEventId !== prompt?.sourceEventId);
    const answered = new Set((evidence?.responses ?? []).map(response => response.apiCallId).filter(Boolean));
    const receipts = new Map();
    for (const receipt of record.usageCalls ?? []) for (const start of receipt.linkedToolStarts ?? []) receipts.set(start, [...receipts.get(start) ?? [], receipt]);
    const modelRequest = call => {
        const own = receipts.get(call.startEventId) ?? [];
        if (!call.startEventId || !own.length) return { status: "not-linked" };
        if (disputed || call.delegation?.conflict || call.agentMarkerEvidence === "conflict"
            || call.promptLink && call.promptLink.promptEventId !== prompt?.sourceEventId) return { status: "conflicting" };
        if (new Set(own.map(receipt => receipt.apiCallId)).size > 1) return { status: "conflicting" };
        const id = own[0].apiCallId;
        if (typeof id !== "string" || id.startsWith("!")) return { status: "fingerprint-only" };
        return answered.has(id) ? { status: "recorded", id } : { status: "not-confirmed" };
    };
    const sessionId = rawSessionId(record.sourceSessionId);
    return { version: 1, sessionId: typeof sessionId === "string" && sessionId ? sessionId : null,
        calls: (record.toolCalls ?? []).filter(call => call.tool?.startsWith("workiq-") && typeof call.toolCallId === "string")
            .map(call => ({ toolCallId: call.toolCallId, modelRequest: modelRequest(call) })) };
}
