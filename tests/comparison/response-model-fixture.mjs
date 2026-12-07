import { fixture } from "../support/helpers.mjs";

export const day = "2026-10-14", timeContext = { timeZone: "UTC", locale: "en-US" };
// Invented interactions: one model each, one that switched models by turn, and one with no recorded model.
export function records() {
    const interaction = (id, models, calls) => {
        const record = fixture(id);
        record.sourceSessionId = `chat-${id}`;
        record.capturedAt = `${day}T12:00:00.000Z`;
        record.userPrompt = { text: `Invented request ${id}`, status: "full", sourceEventId: `prompt-${id}`, sourceTimestamp: record.capturedAt,
            authorship: { actor: "user", basis: "source-user" } };
        record.toolCalls = calls.map(([outcome, turnId, durationMs], index) => ({ ...record.toolCalls[0],
            toolCallId: `${id}-call-${index}`, startEventId: `${id}-start-${index}`, turnId, startedAt: `${day}T12:00:0${index}.000Z`,
            durationMs, completedAt: new Date(Date.parse(`${day}T12:00:0${index}.000Z`) + durationMs).toISOString(),
            toolSucceeded: outcome === "succeeded", reportedOutcome: outcome }));
        if (models.length) record.originalModelEvidence = { version: 1, sourceSessionId: record.sourceSessionId,
            promptEventId: record.userPrompt.sourceEventId, promptMessageId: `message-${id}`, partial: false, ambiguous: false,
            responses: models.map(([model, turnId], index) => ({ eventId: `${id}-response-${index}`, apiCallId: `${id}-api-${index}`,
                at: `${day}T12:00:1${index}.000Z`, turnId, model, modelStatus: "recorded" })) };
        return record;
    };
    return [
        interaction("alpha", [["model-a", "t1"]], [["succeeded", "t1", 100], ["failed", "t1", 300]]),
        interaction("beta", [["model-b", "t1"]], [["succeeded", "t1", 200]]),
        interaction("switch", [["model-a", "t1"], ["model-b", "t2"]], [["succeeded", "t2", 400], ["succeeded", null, 500]]),
        interaction("unknown", [], [["failed", "t1", 600]]),
    ];
}
