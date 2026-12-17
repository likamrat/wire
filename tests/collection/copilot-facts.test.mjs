import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
import { privateFixture } from "../support/helpers.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { TAIL_LIMITS } from "../../lib/collector-io.mjs";
import { projectLargeSourceEvent } from "../../lib/completion-projection.mjs";
import { buildActivitySelection, buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { recordedCallFacts, callFactsReading, chatSetupReading, summarizeCopilotFacts } from "../../web/copilot-facts.mjs";

const sourceId = "44444444-4444-4444-8444-444444444444";
const encoded = events => events.map(event => JSON.stringify(event) + "\n").join("");
const spilled = { properties: { largeOutputWrittenToFile: "true", largeOutputOriginalSizeBytes: "104283", largeOutputJsonFormatted: "true",
    largeOutputSpillId: "invented-spill", largeOutputToolSource: "mcp" },
metrics: { large_output_threshold_bytes: 20480, context_token_limit: 200000, context_current_tokens: 51234, mcp_result_content_bytes: 104283 } };
const failed = { properties: { failure_category: "server_error", failure_stage: "invoke" },
    metrics: { large_output_threshold_bytes: 20480, context_token_limit: 200000, context_current_tokens: 60000 } };

function chat({ start = { copilotVersion: "1.0.200", reasoningEffort: "high" }, payload = "{\"value\":[]}", telemetry = spilled } = {}) {
    const now = Date.now() - 60000;
    const event = (id, type, data, offset, parentId) => ({ id, type, timestamp: new Date(now + offset).toISOString(), data, ...(parentId ? { parentId } : {}) });
    const call = (n, data) => [
        event(`start-${n}`, "tool.execution_start", { toolCallId: `call-${n}`, toolName: "workiq-fetch", mcpToolName: "fetch",
            mcpServerName: "workiq", turnId: "turn", arguments: { entityUrls: [`/me/messages/invented-${n}`] } }, 10 * n, "prompt"),
        event(`end-${n}`, "tool.execution_complete", { toolCallId: `call-${n}`, turnId: "turn", ...data }, 10 * n + 5, `start-${n}`),
    ];
    return [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString(), ...start }, 0),
        event("prompt", "user.message", { content: "Read my invented mail." }, 1, "startup"),
        ...call(1, { success: true, result: { content: payload }, toolTelemetry: telemetry }),
        ...call(2, { success: false, error: { message: "Invented failure." }, toolTelemetry: failed }),
        ...call(3, { success: true, result: { content: "{}" } }),
    ];
}

async function installation(t, events) {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    try {
        db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented facts", "chat", null, "local");
    } finally { db.close(); }
    const file = path.join(config.sessionRoot, sourceId, "events.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, encoded(events));
    const collector = await createCollector(context, { timers: false });
    t.after(() => collector.close());
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    return { context, collector, file, config };
}

async function settle(app) {
    let result;
    for (let n = 0; n < 6; n++) {
        result = await app.collector.collectNow();
        assert.ok(result.metrics.lastBytesRead <= TAIL_LIMITS.cycleBytes);
        if (!result.metrics.backlogBytes && !result.metrics.lastBytesRead) break;
    }
    const state = await loadBoardState(app.context);
    return { state, calls: new Map(state.evidence.flatMap(record => record.toolCalls).map(call => [call.toolCallId, call])) };
}

test("Copilot's call facts keep sizes, limits and failure codes, never text, and missing is not zero", () => {
    assert.deepEqual(recordedCallFacts(spilled), { version: 1, status: "recorded", savedToFile: { originalBytes: 104283 },
        largeResultLimitBytes: 20480, contextTokenLimit: 200000, contextTokens: 51234 });
    assert.deepEqual(recordedCallFacts({ properties: { failure_category: "Server error: secret text", failure_stage: "invoke" } }),
        { version: 1, status: "recorded", failure: { category: null, stage: "invoke" } });
    assert.deepEqual(recordedCallFacts(undefined), { version: 1, status: "not-recorded" });
    assert.deepEqual(recordedCallFacts({ properties: { largeOutputWrittenToFile: "true", largeOutputOriginalSizeBytes: "big" } }),
        { version: 1, status: "recorded", savedToFile: { originalBytes: null } });
    const reading = callFactsReading({ copilotFacts: recordedCallFacts(failed) });
    assert.equal(reading.copilotFailure.text, "Server error, during the call");
    assert.equal(reading.savedToFile, false);
    assert.equal(reading.plain.file, "No file recorded: Copilot recorded no file save for this call. That alone doesn't show how large its result was.",
        "not saved is said in words, never left for a reader to turn into \"it fit in the chat\"");
    assert.equal(callFactsReading({ copilotFacts: recordedCallFacts(spilled) }).plain.file, "the full result (102 KB) went to a file");
    assert.equal(callFactsReading({ copilotFacts: recordedCallFacts(undefined) }).plain.file, null, "nothing recorded says nothing about a file");
    assert.deepEqual(callFactsReading({}), { kept: false });
    assert.deepEqual(chatSetupReading({}), { kept: false, effort: "Starting effort not kept" });
});

test("a large entry read with telemetry selected keeps only the screened keys, and says when the block is absent", () => {
    const line = (telemetry) => Buffer.from(JSON.stringify({ id: "end", type: "tool.execution_complete", timestamp: new Date().toISOString(),
        data: { toolCallId: "call", success: true, result: { content: "x".repeat(1100000) }, ...(telemetry ? { toolTelemetry: telemetry } : {}) } }) + "\n");
    const budgets = { maxInputBytes: TAIL_LIMITS.chunkBytes, maxOutputBytes: TAIL_LIMITS.maxLineBytes };
    const selected = projectLargeSourceEvent(line(spilled), budgets, { copilotTelemetry: true });
    assert.equal(selected.kind, "projected");
    assert.deepEqual(selected.event.data.toolTelemetry, { properties: { largeOutputWrittenToFile: "true", largeOutputOriginalSizeBytes: "104283" },
        metrics: { large_output_threshold_bytes: 20480, context_token_limit: 200000, context_current_tokens: 51234 } });
    assert.equal(projectLargeSourceEvent(line(null), budgets, { copilotTelemetry: true }).event.data.toolTelemetry, null);
    assert.equal(Object.hasOwn(projectLargeSourceEvent(line(spilled), budgets).event.data, "toolTelemetry"), false);
});

test("collection keeps each call's facts and the chat's start setup through the card rows", async t => {
    const app = await installation(t, chat());
    const { state, calls } = await settle(app);
    assert.deepEqual(calls.get("call-1").copilotFacts, recordedCallFacts(spilled));
    assert.deepEqual(calls.get("call-2").copilotFacts.failure, { category: "server_error", stage: "invoke" });
    assert.equal(calls.get("call-2").failureEvidence.version, 1, "WIRE's own failure reading stays");
    assert.deepEqual(calls.get("call-3").copilotFacts, { version: 1, status: "not-recorded" });
    assert.deepEqual(state.evidence.map(record => record.chatSetup), [{ version: 1, copilotVersion: "1.0.200", reasoningEffort: "high" }]);
    const rows = buildActivitySelection(state.evidence, { layer: "tool", filters: { scope: "all" } }).rows;
    const row = rows.find(r => r.toolCallId === "call-1");
    assert.equal(row.copilotFacts.savedToFile, true);
    assert.equal(row.copilotFacts.originalBytes, 104283);
    assert.equal(rows.find(r => r.toolCallId === "call-2").copilotFacts.copilotFailure.text, "Server error, during the call");
});

test("Copilot's experiment signal is kept per call as on, off or not reported, and never stands in for a missing record", async t => {
    const events = chat();
    const complete = n => events.find(event => event.id === `end-${n}`).data;
    complete(1).rte = true; complete(2).rte = false;
    const app = await installation(t, events);
    const { state, calls } = await settle(app);
    assert.equal(calls.get("call-1").copilotFacts.experimentSignal, "on");
    assert.equal(calls.get("call-2").copilotFacts.experimentSignal, "off-or-not-reported");
    assert.deepEqual(calls.get("call-3").copilotFacts, { version: 1, status: "not-recorded" }, "No field, no value, and no telemetry is still not recorded");
    assert.deepEqual(recordedCallFacts(undefined, true), { version: 1, status: "not-recorded", experimentSignal: "on" },
        "The signal alone doesn't make Copilot's other details recorded");
    const rows = buildActivitySelection(state.evidence, { layer: "tool", filters: { scope: "all" } }).rows;
    const reading = id => rows.find(r => r.toolCallId === id).copilotFacts;
    assert.equal(reading("call-1").experimentSignal, "on");
    assert.match(reading("call-1").plain.experimentSignal, /^Signal present: .* Copilot doesn't record which experiment\.$/);
    assert.match(reading("call-2").plain.experimentSignal, /doesn't rule one out/);
    assert.equal(reading("call-3").experimentSignal, null);
    assert.match(reading("call-3").plain.experimentSignal, /^Not available/);
    const summary = summarizeCopilotFacts(rows).experimentSignal;
    assert.deepEqual([summary.on.text, summary.offOrNotReported.text, summary.notAvailable.text], ["33.3% (1)", "33.3% (1)", "33.3% (1)"]);
    assert.equal(callFactsReading({ copilotFacts: { version: 1, status: "not-recorded", experimentSignal: "treatment-b" } }).experimentSignal, null,
        "A kept value WIRE doesn't recognise is dropped, never shown");
});

test("new completions keep experiment signals; older calls keep exactly their saved facts", async t => {
    const events = chat();
    const complete = n => events.find(event => event.id === `end-${n}`).data;
    complete(1).rte = true; complete(2).rte = false;
    const app = await installation(t, events);
    const fresh = await settle(app);
    // An earlier WIRE saved these calls with Copilot's facts but without the signal or page information.
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ nextPage: _p, copilotFacts, ...call }) => {
        const { experimentSignal: _s, ...older } = copilotFacts;
        return { ...call, copilotFacts: older };
    }) })), importCoverage: fresh.state.importCoverage }));
    const { calls } = await settle(app);
    for (const id of ["call-1", "call-2", "call-3"]) {
        const { experimentSignal, ...older } = fresh.calls.get(id).copilotFacts;
        assert.deepEqual(calls.get(id).copilotFacts, older, id);
        assert.equal(calls.get(id).nextPage, undefined);
    }
    assert.equal(Object.hasOwn(calls.get("call-3").copilotFacts, "experimentSignal"), false, "a completion without the field stays not available");
});

test("a chat that started without an effort setting reads as not recorded, not as a value", async t => {
    const app = await installation(t, chat({ start: { copilotVersion: "1.0.200" } }));
    const { state } = await settle(app);
    assert.deepEqual(chatSetupReading(state.evidence[0]), { kept: true, copilotVersion: "1.0.200", reasoningEffort: null, effortText: null, effort: "Starting effort not recorded" });
});

test("saved calls and chats remain unchanged even when their original facts are still on disk", async t => {
    const app = await installation(t, chat({ payload: "x".repeat(1100000) }));
    const first = await settle(app);
    assert.deepEqual(first.calls.get("call-1").copilotFacts, recordedCallFacts(spilled), "a large entry keeps its facts in ordinary collection");
    // An older WIRE saved these interactions without the facts.
    await replaceEvidence(app.context, records => ({ records: records.map(({ chatSetup: _setup, ...record }) => ({ ...record,
        toolCalls: record.toolCalls.map(({ copilotFacts: _facts, ...call }) => call) })), importCoverage: first.state.importCoverage }));
    const older = await loadBoardState(app.context);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
    assert.deepEqual((await settle(app)).state.evidence, older.evidence);
});

test("a call whose history is gone stays without the facts, shown as not kept", async t => {
    const app = await installation(t, chat());
    const first = await settle(app);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(({ copilotFacts: _facts, ...call }) => call) })), importCoverage: first.state.importCoverage }));
    await fs.rm(app.file);
    const { calls } = await settle(app);
    assert.equal(Object.hasOwn(calls.get("call-1"), "copilotFacts"), false);
    assert.deepEqual(callFactsReading(calls.get("call-1")), { kept: false });
});

test("showing an archived chat past the app's bounded list never triggers historical collection", async t => {
    const app = await installation(t, chat());
    const first = await settle(app);
    await replaceEvidence(app.context, records => ({ records: records.map(({ chatSetup: _setup, ...record }) => ({ ...record,
        toolCalls: record.toolCalls.map(({ copilotFacts: _facts, ...call }) => call) })), importCoverage: first.state.importCoverage }));
    // The chat is archived and more than the bounded list of archived chats sort before it, so the app names it by ID only.
    const { maxSessions } = (await import("../../lib/source-metadata.mjs")).DISCOVERY_LIMITS;
    const db = new DatabaseSync(app.config.appDbPath);
    try {
        db.exec("BEGIN");
        db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run("2026-12-01T00:00:00Z", sourceId);
        const insert = db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)");
        for (let n = 0; n < maxSessions; n++) insert.run(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, "Archived", "chat", "2026-10-01T00:00:00Z", "local");
        db.exec("COMMIT");
    } finally { db.close(); }
    const hidden = await settle(app);
    assert.equal(hidden.calls.get("call-1").copilotFacts, undefined, "archived chats are off: its calls aren't shown, so they aren't read");
    await app.collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, archivedChats: true });
    const { state, calls } = await settle(app);
    assert.deepEqual(state.importCoverage.dynamic.archivedBeyondLimit, [sourceId]);
    assert.deepEqual(state.evidence, hidden.state.evidence);
    assert.equal(calls.get("call-2").copilotFacts, undefined);
    assert.equal(state.evidence[0].chatSetup, undefined);
});

test("a period's reading counts saved-to-file calls, failure types, versions and effort, with not kept apart from not recorded", async t => {
    const app = await installation(t, chat());
    const { state } = await settle(app);
    // One more interaction saved before WIRE kept these facts: not kept, never counted as zero or as not recorded.
    const older = structuredClone(state.evidence[0]);
    older.scenarioId += "-older"; older.sourceSessionId = "older-chat"; delete older.chatSetup;
    older.toolCalls = older.toolCalls.slice(0, 1).map(({ copilotFacts: _f, ...call }) => ({ ...call, toolCallId: "older-call", startEventId: "older-start" }));
    const facts = buildActivityAnalytics([...state.evidence, older], { layer: "tool", filters: { scope: "all" } }).copilotFacts;
    assert.equal(facts.calls, 4);
    assert.equal(facts.notKept.text, "25% (1)");
    assert.equal(facts.notRecorded.text, "33.3% (1)");
    assert.equal(facts.savedToFile.text, "33.3% (1)");
    assert.equal(facts.savedToFile.sizes.largest, "102 KB");
    assert.deepEqual(facts.failures.byType.map(type => [type.label, type.text]), [["Server error, during the call", "100% (1)"]]);
    assert.equal(facts.chats.count, 2);
    assert.equal(facts.chats.notKept.text, "50% (1)");
    assert.deepEqual(facts.chats.effort.map(group => [group.label, group.text]), [["High effort", "100% (1)"]]);
    assert.deepEqual(facts.chats.copilotVersions.map(group => [group.label, group.text]), [["1.0.200", "100% (1)"]]);
    assert.equal(facts.chatFullness.median, "25.6%");
    assert.deepEqual([facts.limits.largeResult, facts.limits.contextWindow, facts.limits.recorded.text], [["20 KB"], ["200,000 tokens"], "66.7% (2)"]);
});
test("period signals count only kept calls and do not establish experiment participation", () => {
    const rows = [true, false, null, undefined].map((signal, i) => ({ toolCallId: `c${i}`, scenarioId: "s", sourceSessionId: "chat",
        tool: "workiq-fetch", outcome: "success", copilotFacts: callFactsReading({ copilotFacts: signal === undefined ? undefined : recordedCallFacts(undefined, signal) }) }));
    const { experimentSignal, notKept } = summarizeCopilotFacts(rows);
    assert.deepEqual([experimentSignal.on, experimentSignal.offOrNotReported, experimentSignal.notAvailable].map(item => [item.count, item.of]),
        [[1, 3], [1, 3], [1, 3]]);
    assert.equal(notKept.count, 1);
    assert.match(experimentSignal.meaning, /signal.*doesn't prove participation/i);
    assert.doesNotMatch(experimentSignal.meaning, /as part of an experiment/);
});

test("a period's reading names each list's five largest entries and counts the rest once", () => {
    // Eight chats, each on its own Copilot version and model, so every list is longer than six.
    const rows = Array.from({ length: 8 }, (_, n) => ({ toolCallId: `call-${n}`, scenarioId: `chat-${n}`, sourceSessionId: `chat-${n}`, tool: `workiq-tool-${n}`, outcome: "success",
        responseModel: `model-${n}`, copilotFacts: { kept: true, recorded: true, savedToFile: true, originalBytes: 30000 },
        chatSetup: { kept: true, copilotVersion: `1.0.${n}`, reasoningEffort: "high" } }));
    const facts = summarizeCopilotFacts(rows);
    assert.deepEqual(facts.chats.copilotVersions.map(group => [group.label, group.text]).slice(4), [["1.0.4", "12.5% (1)"], ["3 other versions", "37.5% (3)"]]);
    assert.deepEqual(facts.savedToFile.byTool.at(-1), { tool: "3 other tools", count: 3, of: 8, text: "37.5% (3)" });
    assert.deepEqual(facts.chats.effortByModel.at(-1), { model: "3 other models", interactions: 3, notKept: { count: 0, of: 3, text: "0% (0)" },
        effort: [{ label: "High effort", count: 3, of: 3, text: "100% (3)" }] });
});

test("a period's saved results keep the file's size apart from the text those calls left in the chat", () => {
    const saved = callFactsReading({ returnedTextBytes: 512, copilotFacts: recordedCallFacts(spilled) });
    assert.equal(saved.inChatBytes, 512);
    assert.equal(callFactsReading({ returnedTextBytes: 512, copilotFacts: recordedCallFacts(failed) }).inChatBytes, null, "only a saved call's text in chat is read as beside a file");
    const row = (n, facts) => ({ toolCallId: `call-${n}`, scenarioId: "chat", tool: "workiq-fetch", outcome: "success", copilotFacts: facts });
    const facts = summarizeCopilotFacts([row(1, saved), row(2, callFactsReading({ copilotFacts: recordedCallFacts(spilled) })), row(3, callFactsReading({ returnedTextBytes: 4000, copilotFacts: recordedCallFacts(failed) }))]).savedToFile;
    assert.deepEqual([facts.sizes.largest, facts.inChat.median, facts.inChat.largest, facts.inChat.withSize.text], ["102 KB", "512 bytes", "512 bytes", "50% (1)"]);
    assert.equal(summarizeCopilotFacts([row(2, callFactsReading({ copilotFacts: recordedCallFacts(spilled) }))]).savedToFile.inChat, null, "unmeasured is not zero");
    const readings = [0, 1, 719, 1024, null].map(originalBytes => callFactsReading({ copilotFacts: {
        ...recordedCallFacts(spilled), savedToFile: { originalBytes } } }));
    for (const [i, size] of ["0 bytes", "1 byte", "719 bytes", "1 KB"].entries()) {
        assert.ok(readings[i].plain.file.includes(`(${size})`));
        assert.ok(readings[i].plain.largeResult.includes(`(${size})`));
        assert.doesNotMatch(readings[i].plain.largeResult, /large|instead of/i);
        assert.match(readings[i].plain.whyFile, /20 KB.*doesn't say why/i);
    }
    assert.doesNotMatch(readings[4].plain.file, /bytes|KB/);
    assert.doesNotMatch(readings[4].plain.largeResult, /large|instead of|bytes|KB/i);
    assert.match(readings[4].plain.largeResult, /saved.*file/i);
    const above = callFactsReading({ returnedTextBytes: 91, copilotFacts: recordedCallFacts(spilled) });
    assert.match(above.plain.largeResult, /Large \(102 KB\).*full result.*file/);
    assert.doesNotMatch(above.plain.largeResult, /instead of/);
    assert.equal(above.inChatBytes, 91);
    const { sizes } = summarizeCopilotFacts(readings.map((reading, i) => row(i, reading))).savedToFile;
    assert.deepEqual([sizes.smallest, sizes.median, sizes.largest, sizes.withSize.count, sizes.withSize.of], ["0 bytes", "1 byte", "1 KB", 4, 5]);
});

test("a completion larger than one page gives its facts on first collection only", async t => {
    const app = await installation(t, chat({ payload: "x".repeat(5 * 1024 * 1024) }));
    const first = await settle(app);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(({ copilotFacts: _facts, ...call }) => call) })), importCoverage: first.state.importCoverage }));
    const { calls } = await settle(app);
    assert.deepEqual(first.calls.get("call-1").copilotFacts, recordedCallFacts(spilled));
    assert.equal(calls.get("call-1").copilotFacts, undefined);
});