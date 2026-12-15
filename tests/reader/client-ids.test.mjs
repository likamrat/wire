import test from "node:test";
import assert from "node:assert/strict";
import { interactionClientIds } from "../../lib/client-ids.mjs";
import { recordedInteractionModels } from "../../lib/interaction-model.mjs";

const at = ms => new Date(Date.UTC(2026, 9, 1, 12) + ms).toISOString();
const base = { scenarioId: "client-ids-case", sourceSessionId: "cli-wsl.00000000-0000-4000-8000-000000000001", userPrompt: { sourceEventId: "prompt", sourceTimestamp: at(0) } };
const prompt = { id: "prompt", type: "user.message", timestamp: at(0), data: { messageId: "message-one" } };
const answer = (id, apiCallId, ms) => ({ id, type: "assistant.message", timestamp: at(ms), data: { originatingMessageId: "message-one", apiCallId, model: "model-fixture", turnId: `turn-${id}`, toolRequests: [] } });
const call = n => ({ tool: "workiq-fetch", toolCallId: `call-${n}`, startEventId: `start-${n}` });
const receipt = (apiCallId, starts) => ({ receiptId: `receipt-${apiCallId}`, apiCallId, model: "model-fixture", at: at(1), tokens: { freshInput: 18, cacheRead: 0, cacheWrite: 0, output: 2 }, linkedToolStarts: starts });

test("an interaction's client IDs: its session ID, and each Work IQ call's model request only when two Copilot records name the same ID", () => {
    const first = answer("a", "api-fixture-a", 100), last = answer("b", "api-fixture-b", 200);
    const record = { ...base, originalModelEvidence: recordedInteractionModels([prompt, first, last, { id: "end", type: "assistant.turn_end", timestamp: at(201), data: { turnId: "turn-b" } }], base),
        toolCalls: [call(1), call(2), call(3), call(4), call(5), { tool: "view", toolCallId: "call-other", startEventId: "start-other" }],
        usageCalls: [receipt("api-fixture-a", ["start-1"]), receipt(`!${"0".repeat(64)}`, ["start-2"]), receipt("accounting-fixture", ["start-3"]),
            receipt("api-fixture-b", ["start-5"]), receipt("api-fixture-a", ["start-5"])] };
    const ids = interactionClientIds([{ ...base, scenarioId: "other" }, record], "client-ids-case");
    assert.equal(ids.sessionId, "00000000-0000-4000-8000-000000000001", "the session ID as Copilot shows it, without WIRE's source prefix");
    assert.deepEqual(ids.calls, [
        { toolCallId: "call-1", modelRequest: { status: "recorded", id: "api-fixture-a" } },
        { toolCallId: "call-2", modelRequest: { status: "fingerprint-only" } },
        { toolCallId: "call-3", modelRequest: { status: "not-confirmed" } },
        { toolCallId: "call-4", modelRequest: { status: "not-linked" } },
        { toolCallId: "call-5", modelRequest: { status: "conflicting" } },
    ], "only Work IQ calls; a tool call ID is never given as a request ID");
    assert.throws(() => interactionClientIds([record], "missing"), /no recorded interaction/);
    for (const conflict of [{ sourceSessionId: "another-chat" }, { promptEventId: "another-prompt" }, { ambiguous: true }, { conflict: true }]) {
        const disputed = { ...record, originalModelEvidence: { ...record.originalModelEvidence, ...conflict } };
        assert.deepEqual(interactionClientIds([disputed], record.scenarioId).calls[0].modelRequest, { status: "conflicting" });
    }
    const wrongCall = { ...record, toolCalls: [{ ...call(1), promptLink: { version: 1, promptEventId: "other", requestEventId: "a" } }] };
    assert.deepEqual(interactionClientIds([wrongCall], record.scenarioId).calls[0].modelRequest, { status: "conflicting" });
});

test("the client-ID read goes through WIRE's stored records, and the default snapshot still withholds the model request ID", async t => {
    const { executeAction } = await import("../../lib/server.mjs");
    const { privateFixture, fixture } = await import("../support/helpers.mjs");
    const response = answer("a", "api-fixture-stored", 100);
    const stored = { ...fixture("client-ids-stored"), sourceSessionId: "00000000-0000-4000-8000-000000000002", userPrompt: { ...fixture().userPrompt, sourceEventId: "prompt", sourceTimestamp: at(0) } };
    stored.originalModelEvidence = recordedInteractionModels([prompt, response, { id: "end", type: "assistant.turn_end", timestamp: at(101), data: { turnId: "turn-a" } }], stored);
    stored.usageCalls = [receipt("api-fixture-stored", [stored.toolCalls[0].startEventId])];
    const { context } = await privateFixture(t, [stored]);
    const ids = await executeAction(context, null, null, "get_client_ids", { scenarioId: "client-ids-stored" });
    assert.deepEqual(ids, { version: 1, sessionId: "00000000-0000-4000-8000-000000000002",
        calls: [{ toolCallId: stored.toolCalls[0].toolCallId, modelRequest: { status: "recorded", id: "api-fixture-stored" } }] });
    assert.doesNotMatch(JSON.stringify(await executeAction(context, null, null, "get_snapshot", {})), /api-fixture-stored/, "never in the default snapshot");
    await assert.rejects(executeAction(context, null, null, "get_client_ids", { scenarioId: "client-ids-stored", all: true }), /Invalid action arguments/, "one interaction only");
    await assert.rejects(executeAction(context, null, null, "get_client_ids", { scenarioId: "missing" }), error => error.status === 404);
});
test("client IDs are never returned once access or sign-in changed during the read, and an interaction removed from WIRE gives 404, not stale IDs", async t => {
    const { executeAction } = await import("../../lib/server.mjs");
    const { replaceEvidence, BoardError } = await import("../../lib/store.mjs");
    const { privateFixture, fixture } = await import("../support/helpers.mjs");
    const response = answer("a", "api-fixture-fenced", 100);
    const stored = { ...fixture("client-ids-fenced"), userPrompt: { ...fixture().userPrompt, sourceEventId: "prompt", sourceTimestamp: at(0) } };
    stored.originalModelEvidence = recordedInteractionModels([prompt, response, { id: "end", type: "assistant.turn_end", timestamp: at(101), data: { turnId: "turn-a" } }], stored);
    stored.usageCalls = [receipt("api-fixture-fenced", [stored.toolCalls[0].startEventId])];
    const { context } = await privateFixture(t, [stored]);
    let checks = 0;
    const changed = { copilotOnly: true, localSignIn: "sign-in-fixture", collectionAdmission: { check: () => { checks++; throw new BoardError("Access changed during this read.", 409); } } };
    await assert.rejects(executeAction(context, null, null, "get_client_ids", { scenarioId: "client-ids-fenced" }, changed), error => error.status === 409 && !/api-fixture-fenced/.test(error.message));
    assert.equal(checks, 1, "the fence is checked after the read, before anything is returned");
    const steady = { copilotOnly: true, localSignIn: "sign-in-fixture", collectionAdmission: { check: () => {} } };
    assert.equal((await executeAction(context, null, null, "get_client_ids", { scenarioId: "client-ids-fenced" }, steady)).calls[0].modelRequest.id, "api-fixture-fenced");
    await replaceEvidence(context, () => ({ records: [], importCoverage: { counts: { includedSessions: 0, includedProjects: 0 }, roster: [] } }));
    await assert.rejects(executeAction(context, null, null, "get_client_ids", { scenarioId: "client-ids-fenced" }, steady), error => error.status === 404);
});