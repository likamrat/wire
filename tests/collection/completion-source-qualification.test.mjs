import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { privateFixture, chooseTheme, navigateMain, navigateSettings } from "../support/helpers.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { readTail, readCompletionLookbehind, TAIL_LIMITS, LARGE_LINE_LIMITS } from "../../lib/collector-io.mjs";
import { projectOversizedSourceEvent, projectOversizedCompletion, COMPLETION_PROJECTION_LIMITS } from "../../lib/completion-projection.mjs";
import { recoverSameReadCompletions } from "../../lib/completion-recovery.mjs";
import { eventIdentity } from "../../lib/deletion-identities.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { buildReportFacts } from "../../lib/assessment-read-model.mjs";
import { buildRequestActivity } from "../../lib/activity-analytics.mjs";
import { createCorpusSources } from "../../lib/search-corpus-sources.mjs";
import { indexSearchText, rankTextSearch } from "../../lib/search-text.mjs";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { usageMembers } from "../../lib/interaction-usage.mjs";
import { usageCharges } from "../../lib/usage-receipts.mjs";
import { loadHistoryChecks, saveHistoryChecks } from "../../lib/history-checks.mjs";
import { describeRecollection, RECOLLECTION_STEP_LIMITS } from "../../web/recollection-flow.mjs";

const sourceId = "22222222-2222-4222-8222-222222222222";
const budgets = { maxInputBytes: TAIL_LIMITS.chunkBytes, maxOutputBytes: 16384 };
const encoded = events => events.map(event => JSON.stringify(event) + "\n").join("");

function sourceEvents({ padding = 0, payload = "EXCLUDED_BODY_" + "x".repeat(1100000), server = "workiq", ago = 10000 } = {}) {
    const now = Date.now() - ago;
    const event = (id, type, data, offset, parentId) => ({
        id, type, timestamp: new Date(now + offset).toISOString(), data, ...(parentId ? { parentId } : {}),
    });
    const start = event("start", "tool.execution_start", {
        toolCallId: "call", toolName: `${server}-fetch_blob`, mcpToolName: "fetch_blob", mcpServerName: server,
        mcpConfigServerName: server, mcpTransport: "stdio", mcpConfigSource: "global", toolTitle: "fetch_blob",
        model: "recorded-model", turnId: "turn", arguments: { path: "/me/drive/items/invented/content" },
    }, 1, "prompt");
    const inputs = [
        { sessionId: sourceId, cwd: "invented", toolCalls: [{ id: "call", name: start.data.toolName, args: start.data.arguments }] },
        { sessionId: sourceId, cwd: "invented", timestamp: now + 3, toolCallId: "call", serverName: server,
            toolName: "fetch_blob", arguments: start.data.arguments },
        { sessionId: sourceId, cwd: "invented", timestamp: now + 5, toolName: start.data.toolName,
            toolArgs: start.data.arguments, toolResult: { content: payload } },
    ];
    const hooks = ["preToolUse", "preMcpToolCall", "postToolUse"].flatMap((hookType, index) => [
        event(`hook-${index}-start`, "hook.start", { hookInvocationId: `invocation-${index}`, hookType, input: inputs[index] },
            2 + index * 2, index ? `hook-${index - 1}-end` : "start"),
        event(`hook-${index}-end`, "hook.end", { hookInvocationId: `invocation-${index}`, hookType, success: true },
            3 + index * 2, `hook-${index}-start`),
    ]);
    const completion = event("completion", "tool.execution_complete", {
        toolCallId: "call", model: "recorded-model", interactionId: "interaction", turnId: "turn", rte: true,
        success: true, result: { content: payload },
        toolTelemetry: { properties: { result_type: "success" }, metrics: { output_bytes: payload.length } },
    }, 2022, "hook-2-end");
    return {
        start, hooks, completion,
        events: [event("startup", "session.start", { sessionId: sourceId, version: 1 }, 0),
            ...Array.from({ length: padding }, (_, i) => event(`padding-${i}`, "assistant.message", { content: "x".repeat(950000) }, 0)),
            event("prompt", "user.message", { content: "Read the invented file." }, 0, "startup"), start, ...hooks, completion],
    };
}

async function installation(t, source, { managed = false } = {}) {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    try {
        db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented qualification", "chat", null, "local");
        if (managed) {
            db.exec(`CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL,
                display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
            db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(sourceId, "start", "Work IQ");
        }
    } finally { db.close(); }
    const file = path.join(config.sessionRoot, sourceId, "events.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, encoded(source.events));
    let collector = await createCollector(context, { timers: false });
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    return { context, config, file, collector, async restart() {
        await collector.close();
        collector = await createCollector(context, { timers: false });
        this.collector = collector;
    } };
}

async function finish(app) {
    const reads = [];
    for (let n = 0; n < 5; n++) {
        const result = await app.collector.collectNow();
        reads.push(result);
        assert.ok(result.metrics.lastBytesRead <= TAIL_LIMITS.cycleBytes);
        if (!result.metrics.backlogBytes) break;
    }
    const state = await loadBoardState(app.context), calls = state.evidence.flatMap(record => record.toolCalls);
    assert.equal(calls.length, 1);
    assert.equal(reads.at(-1).metrics.backlogBytes, 0);
    return { state, call: calls[0], reads };
}

test("enforced opt-in correction verifies historical completion and diagnostic metadata without changing the source checkpoint", async t => {
    const source = sourceEvents({ padding: 4 });
    const at = source.completion.timestamp;
    source.events.push({ id: "ordinary", type: "tool.execution_start", timestamp: at,
        data: { toolCallId: "diagnostic", toolName: "workiq-fetch", mcpServerName: "workiq", arguments: { entityUrls: ["/me"] } } },
    { id: "failed", type: "tool.execution_complete", timestamp: at,
        data: { toolCallId: "diagnostic", success: false, error: { code: "Unavailable", message: "The invented service is unavailable." } } });
    const conflicting = source.events.slice(-2).map(e => ({ ...e, id: e.id + "-conflict", data: { ...e.data, toolCallId: "conflict" } }));
    source.events.push(...conflicting);
    const app = await installation(t, source);
    for (let n = 0; n < 5; n++) if (!(await app.collector.collectNow()).metrics.backlogBytes) break;
    await app.collector.setEnabled(true);
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    const original = initial.evidence.flatMap(r => r.toolCalls);
    assert.deepEqual(original.map(c => c.reportedOutcome).sort(), ["failed", "failed", "succeeded"]);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(call => {
        if (call.toolCallId === "call") return { ...call, reportedOutcome: "unknown", toolSucceeded: null,
            completionEventId: null, completedAt: null, durationMs: null };
        const { resultEvidence, failureEvidence, ...old } = call;
        return old;
    }) })), importCoverage: initial.importCoverage }));
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const checkpoint = path.join(app.context.dataDir, "collector", index.fingerprint, `${sourceId}.json`);
    // Invented older writer discarded a carrier in both copies for this call.
    const generated = JSON.parse(await fs.readFile(checkpoint));
    delete generated.events.find(e => e.id === "failed-conflict").data.wireResultEvidence;
    await fs.writeFile(checkpoint, JSON.stringify(generated));
    const before = await fs.readFile(checkpoint);
    const old = await loadBoardState(app.context), reports = createExportController(app.context);
    const report = await reports.preview("fixture", undefined, { promptMode: "none", formats: ["json"] }, { kind: "all", revision: old.revision });
    await reports.review("fixture", report.previewId, true);
    const frozen = (await reports.confirm("fixture", report.previewId, true)).bundle;
    const files = Object.values(frozen.files), frozenBytes = await Promise.all(files.map(file => fs.readFile(file)));
    const oldConflict = old.evidence.flatMap(r => r.toolCalls).find(c => c.toolCallId === "conflict");
    const expected = original.map(c => c.toolCallId === "conflict" ? oldConflict : c);
    let runtime, access, panel, browser;
    async function launch() {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        panel = (await post("/api/session", {}, null)).capability;
    }
    async function post(url, input, auth = panel) {
        const origin = new URL(runtime.url).origin, res = await fetch(origin + url, { method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) },
            body: JSON.stringify(input) });
        const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
    }
    try {
        await launch();
        const scope = { sourceSessionIds: [sourceId], from: source.start.timestamp.slice(0, 10), to: at.slice(0, 10),
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false };
        assert.equal((await post("/api/recollection/preview", scope)).counts.records, 0);
        browser = await chromium.launch();
        const page = await browser.newPage({ reducedMotion: "reduce", timezoneId: "UTC" });
        await page.route("**/*", route => new URL(route.request().url()).origin === new URL(runtime.url).origin
            ? route.continue() : route.abort());
        await page.goto(runtime.url); await page.locator("#workspace[aria-busy=false]").waitFor();
        await navigateMain(page, "settings"); await navigateSettings(page, "data");
        await page.locator("#recollectActivity").click();
        await page.locator(`#recollectSources input[value="${sourceId}"]`).check();
        await page.locator("#recollectFrom").fill(scope.from); await page.locator("#recollectTo").fill(scope.to);
        await expect(page.locator("#recollectCorrections")).not.toBeChecked();
        await page.locator("#recollectCorrections").check();
        let response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/preview");
        await page.locator("#recollectPreview").click();
        const p = await (await response).json();
        assert.deepEqual([p.counts.newRecords, p.counts.verifiedCompletions, p.counts.verifiedMetadata], [0, 1, 1]);
        assert.equal(p.counts.checkpointConflicts, 1);
        await expect(page.locator("#recollectCorrectionList li")).toHaveCount(2);
        await expect(page.locator("#recollectCorrectionList")).toContainText("outcome unchanged");
        response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/confirm");
        await page.locator("#recollectConfirm").click();
        const completed = await (await response).json();
        assert.equal(completed.phase, "complete");
        assert.deepEqual(await fs.readFile(checkpoint), before);
        await browser.close(); browser = null;
        await runtime.close(); await access.close(); await launch();
        const receipt = await post("/api/recollection/status", { operationId: p.operationId, receiptToken: p.receiptToken });
        assert.deepEqual(receipt, completed);
        assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls), expected);
        const again = await post("/api/recollection/preview", { ...scope, correctExisting: true });
        assert.equal(again.counts.records, 0);
        assert.equal(again.counts.checkpointConflicts, 1);
        await fs.appendFile(app.file, encoded([
            { id: "new-prompt", timestamp: at, type: "user.message", data: { content: "Another invented request" } },
            { id: "new", timestamp: at, type: "tool.execution_start", data: { toolCallId: "later", toolName: "workiq-fetch", arguments: { entityUrls: ["/me"] } } },
            { id: "new-end", timestamp: at, type: "tool.execution_complete", data: { toolCallId: "later", success: true } },
        ]));
        await post("/api/collection/now", {});
        const appendState = await loadBoardState(app.context), appended = appendState.evidence.flatMap(r => r.toolCalls);
        assert.equal(appended.filter(c => c.toolCallId === "later").length, 1);
        assert.deepEqual(appended.filter(c => c.toolCallId !== "later"), expected);
        for (const record of old.evidence) {
            const retained = appendState.evidence.find(r => r.scenarioId === record.scenarioId);
            assert.deepEqual(retained.toolCalls.map(c => c.toolCallId), record.toolCalls.map(c => c.toolCallId));
        }
        assert.notDeepEqual(await fs.readFile(checkpoint), before);
        assert.deepEqual(appendState.deletion, old.deletion);
        assert.deepEqual(await Promise.all(files.map(file => fs.readFile(file))), frozenBytes);
        await runtime.close(); await access.close(); await launch();
        await post("/api/collection/now", {});
        assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls), appended);
        assert.deepEqual(await post("/api/recollection/status", { operationId: p.operationId, receiptToken: p.receiptToken }), completed);
    } finally { await browser?.close(); await runtime?.close(); await access?.close(); }
});

// Saves the call without its result, as an older WIRE would have, then runs Check chats for missing calls on its day
// through the normal API. Reading steps continue until the preview is ready; Confirm is never sent.
async function previewSavedCalls(app, collected, { confirm = false } = {}) {
    await app.collector.setEnabled(true);
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ failureEvidence: _f, ...call }) => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    let access, runtime;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin;
        const post = async (url, input, auth) => {
            const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
                "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
            const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
        };
        const panel = (await post("/api/session", {})).capability, day = collected.startedAt.slice(0, 10), steps = [];
        let preview = await post("/api/recollection/preview", { sourceSessionIds: [sourceId], from: day, to: day,
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true }, panel);
        while (preview.phase === "reading") {
            steps.push(preview.progress);
            preview = await post("/api/recollection/preview", { operationId: preview.operationId, continuation: preview.continuation }, panel);
        }
        if (!confirm) {
            await post("/api/recollection/cancel", { operationId: preview.operationId }, panel);
            return { preview, steps };
        }
        let result = await post("/api/recollection/confirm", { operationId: preview.operationId, confirmed: true }, panel);
        while (result.phase === "verifying") {
            steps.push(result.progress);
            result = await post("/api/recollection/confirm", { operationId: result.operationId, continuation: result.continuation }, panel);
        }
        return { preview, steps, result };
    } finally { await runtime?.close(); await access?.close(); }
}

test("Check chats for missing calls names the matching rule a large result broke and why entries couldn't be read", async t => {
    // A field Copilot might add to a small hook entry: the result is read but can't be tied to its call.
    let source = sourceEvents({ server: "cc-invented" });
    source.hooks[0].data.input.transcriptPath = "PRIVATE_PATH";
    let app = await installation(t, source, { managed: true });
    let collected = (await finish(app)).call;
    assert.equal(collected.reportedOutcome, "unknown");
    let { preview } = await previewSavedCalls(app, collected);
    assert.deepEqual(preview.stillMissing.map(({ outcome, rejection }) => [outcome, rejection]), [["unmatched",
        { reason: "unresolved-parent-chain", rule: "hook-input-fields", hookType: "preToolUse", fields: ["data.input.transcriptPath"] }]]);
    assert.doesNotMatch(JSON.stringify(preview), /PRIVATE_PATH/);
    // A completion WIRE can't project names the refusal instead of a bare count.
    source = sourceEvents({ server: "cc-invented" });
    source.completion.data.interactionId = "invalid/scope";
    app = await installation(t, source, { managed: true });
    collected = (await finish(app)).call;
    ({ preview } = await previewSavedCalls(app, collected));
    assert.deepEqual(preview.stillMissing.map(({ outcome, unreadable, reasons }) => [outcome, unreadable, reasons]), [["unreadable", 1, ["invalid-identity"]]]);
});

// The shape newer Copilot writes: readOnly on the start, the MCP request's _meta in preMcpToolCall and the call's id in
// postToolUse. Each was refused as an unknown field (start-fields, then hook-input-fields) on real Dec 2 chats.
const newerCopilot = source => {
    source.start.data.readOnly = true;
    source.hooks[2].data.input._meta = { progressToken: "invented-progress" };
    source.hooks[4].data.input.toolCallId = "call";
    return source;
};
test("a large Work IQ result in the newer Copilot shape keeps its outcome, and Check chats restores it", async t => {
    let app = await installation(t, newerCopilot(sourceEvents({ server: "cc-invented" })), { managed: true });
    const collected = (await finish(app)).call;
    assert.equal(collected.reportedOutcome, "succeeded");
    const { preview } = await previewSavedCalls(app, collected);
    assert.equal(preview.counts.verifiedCompletions, 1, JSON.stringify(preview.stillMissing));
    // Still only a flag, an object and this call: anything else is refused and named.
    for (const [change, rejection] of [
        [s => { s.start.data.readOnly = "invented-scope"; }, { reason: "target-not-incomplete", rule: "start-fields", fields: ["data.readOnly"] }],
        [s => { s.hooks[2].data.input._meta = "invented"; }, { reason: "unresolved-parent-chain", rule: "hook-input-format", hookType: "preMcpToolCall", fields: ["data.input._meta"] }],
        [s => { s.hooks[4].data.input.toolCallId = "another-call"; }, { reason: "unresolved-parent-chain", rule: "hook-call-mismatch", hookType: "postToolUse" }],
    ]) {
        const source = newerCopilot(sourceEvents({ server: "cc-invented" }));
        change(source);
        app = await installation(t, source, { managed: true });
        const refused = (await finish(app)).call;
        assert.equal(refused.reportedOutcome, "unknown");
        assert.deepEqual((await previewSavedCalls(app, refused)).preview.stillMissing.map(m => [m.outcome, m.rejection]), [["unmatched", rejection]]);
    }
});

// As on a real Dec 2 chat: the postToolUse hook and the completion are each just under one 4 MiB read, and the completion
// arrives after its hook was read. The completion's read back begins inside that hook and sees only its last few hundred KiB.
test("a completion whose read back begins inside its large hook still finds the call's start", async t => {
    const source = sourceEvents({ server: "cc-invented", payload: "EXCLUDED_BODY_" + "x".repeat(3800000) });
    const late = source.events.splice(source.events.indexOf(source.completion));
    const app = await installation(t, source, { managed: true });
    assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    await fs.appendFile(app.file, encoded(late));
    const { call } = await finish(app);
    assert.deepEqual([call.reportedOutcome, call.completionEventId], ["succeeded", "completion"]);
});

test("after an update that accepts more, ordinary collection restores a saved call without a result once, with no new history", async t => {
    const app = await installation(t, newerCopilot(sourceEvents({ server: "cc-invented" })), { managed: true });
    const { call: collected } = await finish(app);
    assert.equal(collected.reportedOutcome, "succeeded");
    // As a store an older WIRE wrote: the call saved without its result, and the chat not yet rechecked under this reader.
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ failureEvidence: _f, ...call }) => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json"), index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    assert.equal(index.sources[sourceId].completionQualification, 2);
    delete index.sources[sourceId].completionQualification;
    await fs.writeFile(indexFile, JSON.stringify(index));
    const before = await fs.stat(app.file);
    await app.restart();
    const { call: restored, reads } = await finish(app);
    assert.deepEqual(restored, collected);
    assert.ok(reads[0].metrics.lastBytesRead >= before.size, "The chat was read again from its start");
    assert.equal(JSON.parse(await fs.readFile(indexFile, "utf8")).sources[sourceId].completionQualification, 2);
    // Once is enough: an unchanged chat is not read again, even if a call were still without a result.
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
    assert.deepEqual((await fs.stat(app.file)).mtimeMs, before.mtimeMs);
});

// As on two real Oct chats: a saved blob call whose result an older reader skipped, now older than the collection window.
test("after an update, ordinary collection restores a saved call from before the collection window once, with no Check or Confirm", async t => {
    const app = await installation(t, newerCopilot(sourceEvents({ server: "cc-invented", ago: 10 * 86400000 })), { managed: true });
    const { call: collected } = await finish(app);
    assert.equal(collected.reportedOutcome, "succeeded");
    await app.collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 7, pollSeconds: 5 });
    assert.deepEqual((await finish(app)).call, collected, "Collection keeps the saved call after the window moves");
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ failureEvidence: _f, ...call }) => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    // An older WIRE marked the chat checked because it rechecked only calls inside the window.
    const indexFile = path.join(app.context.dataDir, "collector", "index.json"), index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    index.sources[sourceId].completionQualification = 1;
    await fs.writeFile(indexFile, JSON.stringify(index));
    await app.restart();
    const { call: restored, state } = await finish(app);
    assert.deepEqual(restored, collected);
    assert.deepEqual(state.evidence.map(record => record.scenarioId), initial.evidence.map(record => record.scenarioId), "Nothing is added from those dates");
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
});

// As on real Dec 1-2 chats: an older decoder saved these failed calls as code "failure" with an unreadable reason.
test("after an update, ordinary collection fills in a failed call's reason an older decoder dropped, once, and only while its history exists", async t => {
    const now = Date.now() - 60000, at = ms => new Date(now + ms).toISOString();
    const failed = message => ({ events: [
        { id: "startup", type: "session.start", timestamp: at(0), data: { sessionId: sourceId, version: 1 } },
        { id: "prompt", type: "user.message", timestamp: at(1), parentId: "startup", data: { content: "Read the invented file." } },
        { id: "start", type: "tool.execution_start", timestamp: at(2), parentId: "prompt", data: { toolCallId: "call", toolName: "cc-invented-fetch",
            mcpToolName: "fetch", mcpServerName: "cc-invented", mcpConfigServerName: "cc-invented", mcpTransport: "http", turnId: "turn",
            arguments: { path: "/me/drive/items/invented" } } },
        { id: "completion", type: "tool.execution_complete", timestamp: at(3), parentId: "start", data: { toolCallId: "call", turnId: "turn",
            success: false, error: { message, code: "failure" } } },
    ] });
    const dropped = call => ({ ...call, apiResults: [],
        failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null,
            diagnostic: { version: 1, source: "completion-error", status: "unsupported-format", code: "failure" } },
        resultEvidence: { version: 1, source: "sdk-result", applicationError: null, statusCode: null, contentStatus: "not-supplied", resultCount: null } });
    const batch = "MCP server 'cc-invented': " + JSON.stringify({ results: [{ data: null, statusCode: 403,
        error: { error: { code: "accessDenied", message: "Access denied" } } }], "@workiq.untrustedContent": "invented", sessionId: "s", requestId: "r" });
    const transport = "MCP server 'cc-invented': MCP request failed: Transport send error: Client error: HTTP 404 Not Found: "
        + JSON.stringify({ message: "Not Found", documentation_url: "https://docs.example.invalid/rest", status: "404" });
    for (const [message, expected] of [
        [batch, call => assert.deepEqual(call.apiResults.map(r => [r.statusCode, r.errorCode]), [[403, "accessDenied"]])],
        [transport, call => assert.deepEqual(call.failureEvidence.diagnostic, { version: 1, source: "completion-error", status: "recorded", code: "failure",
            statusCode: 404, message: "MCP request failed: Transport send error: Client error: HTTP 404 Not Found" })],
    ]) {
        const app = await installation(t, failed(message), { managed: true });
        const { call: collected } = await finish(app);
        expected(collected);
        await app.collector.close();
        const initial = await loadBoardState(app.context);
        await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(dropped) })),
            importCoverage: initial.importCoverage }));
        await app.restart();
        const { call: restored } = await finish(app);
        assert.deepEqual(restored, collected);
        assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
    }
    // Without its history the call keeps what was saved, and the card keeps saying the reason wasn't saved.
    const app = await installation(t, failed(batch), { managed: true });
    await finish(app);
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(dropped) })),
        importCoverage: initial.importCoverage }));
    const saved = (await loadBoardState(app.context)).evidence[0].toolCalls[0];
    await fs.rm(app.file);
    await app.restart();
    await app.collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0], saved);
});

test("after an update, ordinary collection adds Work IQ's request ID to a failed call saved before WIRE kept it, and records the outcome", async t => {
    const now = Date.now() - 60000, at = ms => new Date(now + ms).toISOString(), requestId = "500e97db-b7ab-4e78-bac6-a51a040a1adf";
    const message = "MCP server 'cc-invented': " + JSON.stringify({ response: null, conversationId: "invented", error: "Tenant source policy could not be loaded.",
        errorCode: "PolicyUnavailable", recoveryAction: "None", requestId });
    const app = await installation(t, { events: [
        { id: "startup", type: "session.start", timestamp: at(0), data: { sessionId: sourceId, version: 1 } },
        { id: "prompt", type: "user.message", timestamp: at(1), parentId: "startup", data: { content: "Ask about the invented file." } },
        { id: "start", type: "tool.execution_start", timestamp: at(2), parentId: "prompt", data: { toolCallId: "call", toolName: "cc-invented-ask",
            mcpToolName: "ask", mcpServerName: "cc-invented", mcpConfigServerName: "cc-invented", mcpTransport: "http", turnId: "turn",
            arguments: { question: "invented" } } },
        { id: "completion", type: "tool.execution_complete", timestamp: at(3), parentId: "start", data: { toolCallId: "call", turnId: "turn",
            success: false, error: { message, code: "failure" } } },
    ] }, { managed: true });
    const { call: collected } = await finish(app);
    assert.equal(collected.failureEvidence.diagnostic.requestId, requestId, "A new failure keeps its request ID");
    await app.collector.close();
    // As an older WIRE saved it: every error fact, without the request ID.
    const strip = value => JSON.parse(JSON.stringify(value, (key, item) => key === "requestId" ? undefined : item));
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(strip) })),
        importCoverage: initial.importCoverage }));
    await app.restart();
    const { call: restored } = await finish(app);
    assert.deepEqual(restored, collected);
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    assert.deepEqual(index.sources[sourceId].failureReasonRead.restored, ["call"]);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
    // An older decoder's other summary fields stay as saved; the matching error still takes its request ID.
    await app.collector.close();
    const older = call => ({ ...strip(call), failureEvidence: { ...strip(call.failureEvidence), code: "failure", reason: "error-details-excluded" } });
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(older) })),
        importCoverage: initial.importCoverage }));
    await app.restart();
    const { call: traced } = await finish(app);
    assert.deepEqual(traced, { ...older(collected), failureEvidence: { ...older(collected).failureEvidence, diagnostic: collected.failureEvidence.diagnostic } });
    // A saved error that reads back differently is left as saved.
    await app.collector.close();
    const changed = call => ({ ...strip(call), failureEvidence: { ...strip(call.failureEvidence),
        diagnostic: { ...strip(call.failureEvidence.diagnostic), message: "Another saved message." } } });
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(changed) })),
        importCoverage: initial.importCoverage }));
    const saved = (await loadBoardState(app.context)).evidence[0].toolCalls[0];
    await app.restart();
    await app.collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0], saved);
});

test("after an update, ordinary collection adds a withheld Work IQ error's entry statuses and codes, once, and nothing else", async t => {
    const now = Date.now() - 60000, at = ms => new Date(now + ms).toISOString();
    // An invented returned page with a sensitivity marking makes the privacy screen withhold the error.
    const message = "MCP server 'workiq': " + JSON.stringify({ results: [
        { data: null, statusCode: 500, error: { code: "InternalServerError", message: "Error while processing response." } },
        { data: { value: "Classification: Highly Confidential. INVENTED_PRIVATE_PAGE" }, statusCode: 200 },
    ], requestId: "500e97db-b7ab-4e78-bac6-a51a040a1adf" });
    const app = await installation(t, { events: [
        { id: "startup", type: "session.start", timestamp: at(0), data: { sessionId: sourceId, version: 1 } },
        { id: "prompt", type: "user.message", timestamp: at(1), parentId: "startup", data: { content: "Fetch the invented messages." } },
        { id: "start", type: "tool.execution_start", timestamp: at(2), parentId: "prompt", data: { toolCallId: "call", toolName: "workiq-fetch",
            mcpToolName: "fetch", mcpServerName: "workiq", turnId: "turn", arguments: { entityUrls: ["/me/messages", "/me/drive/root"] } } },
        { id: "completion", type: "tool.execution_complete", timestamp: at(3), parentId: "start", data: { toolCallId: "call", turnId: "turn",
            success: false, error: { message, code: "failure" } } },
    ] });
    const { call: collected } = await finish(app);
    assert.deepEqual(collected.apiResults.map(entry => [entry.statusCode, entry.errorCode]), [[500, "InternalServerError"], [200, null]]);
    assert.equal(collected.failureEvidence.diagnostic.status, "sensitive-excluded");
    await app.collector.close();
    // As an older WIRE saved it: the whole error withheld, no entries and only Copilot's "failure".
    const older = call => ({ ...call, apiResults: [], failureEvidence: { ...call.failureEvidence, code: "failure", reason: "error-details-excluded" } });
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(older) })),
        importCoverage: initial.importCoverage }));
    const before = (await loadBoardState(app.context)).evidence[0];
    await app.restart();
    const { call: restored } = await finish(app);
    assert.deepEqual(restored.apiResults, collected.apiResults);
    assert.equal(restored.failureEvidence.code, "InternalServerError");
    assert.deepEqual(restored.failureEvidence.diagnostic, collected.failureEvidence.diagnostic, "the error stays withheld");
    const after = (await loadBoardState(app.context)).evidence[0];
    assert.deepEqual({ ...after, toolCalls: [] }, { ...before, toolCalls: [] }, "nothing else in the interaction changes");
    assert.doesNotMatch(JSON.stringify(after), /INVENTED_PRIVATE_PAGE|Highly Confidential|processing response/);
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    assert.deepEqual(index.sources[sourceId].failureReasonRead.restored, ["call"]);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
});

test("Check chats for missing calls reads an app chat's saved calls past 32 MiB in continued steps", { timeout: 120000 }, async t => {
    const source = sourceEvents({ server: "cc-invented" });
    // About 35 MiB of other entries before the call, so its result lies past one step's 32 MiB.
    source.events.splice(1, 0, ...Array.from({ length: 37 }, (_, i) => ({ id: `padding-${i}`, type: "session.info",
        timestamp: source.events[0].timestamp, data: { message: "x".repeat(1000000) } })));
    const app = await installation(t, source, { managed: true });
    for (let n = 0; n < 20 && (await app.collector.collectNow()).metrics.backlogBytes; n++);
    const collected = (await finish(app)).call;
    assert.equal(collected.reportedOutcome, "succeeded");
    const { preview, steps, result } = await previewSavedCalls(app, collected, { confirm: true });
    assert.equal(steps.length, 2, "One more step reads the rest of the chat, in Preview and again on Confirm");
    assert.ok(steps[0].remainingBytes > 0);
    assert.equal(preview.counts.verifiedCompletions, 1, JSON.stringify(preview.stillMissing));
    assert.deepEqual(preview.stillMissing, []);
    assert.equal(result.phase, "complete", JSON.stringify(result));
    assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls)[0], collected);
});

// The postToolUse hook and the completion each hold the result twice, as Copilot writes a large blob result:
// about 26, 40 and 60 MiB per entry. Build found the 40 MiB case rereading 84 MiB every cycle without progress.
for (const mib of [13, 20, 30]) test(`a Work IQ connector result of ${2 * mib} MiB keeps its outcome in collection in bounded cycles, and Check chats for missing calls restores an older gap or says why it can't`, { timeout: 180000 }, async t => {
    const source = sourceEvents({ server: "cc-invented" });
    const payload = "EXCLUDED_BODY_" + "x".repeat(mib * 1024 ** 2);
    source.hooks[4].data.input.toolResult = { content: payload, detailedContent: payload };
    source.completion.data = { ...source.completion.data, result: { content: payload, detailedContent: payload } };
    const entryBytes = JSON.stringify(source.completion).length;
    assert.ok(entryBytes > 24 * 1024 ** 2 && entryBytes < LARGE_LINE_LIMITS.entryBytes && JSON.stringify(source.hooks[4]).length > 24 * 1024 ** 2);
    const late = source.events.splice(source.events.indexOf(source.hooks[4]));
    const app = await installation(t, source, { managed: true });
    assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    await fs.appendFile(app.file, encoded(late));
    // Each cycle reads at most its bound, and every cycle makes progress until the chat is read to its end.
    let result, backlog = Infinity;
    const cycles = [];
    for (let n = 0; n < 8 && (result = await app.collector.collectNow()).metrics.backlogBytes; n++) {
        cycles.push([result.metrics.lastBytesRead, result.metrics.backlogBytes]);
        assert.ok(result.metrics.lastBytesRead <= LARGE_LINE_LIMITS.cycleBytes, JSON.stringify(cycles));
        assert.ok(result.metrics.backlogBytes < backlog, `Each cycle must make progress: ${JSON.stringify(cycles)}`);
        backlog = result.metrics.backlogBytes;
    }
    assert.equal(result.metrics.backlogBytes, 0, JSON.stringify(cycles));
    const state = await loadBoardState(app.context), [collected] = state.evidence.flatMap(record => record.toolCalls);
    assert.deepEqual([collected.reportedOutcome, collected.completionEventId, collected.durationMs], ["succeeded", "completion", 2021]);
    assert.doesNotMatch(JSON.stringify(state.evidence), /EXCLUDED_BODY_/);
    const fitsCheck = (await fs.stat(app.file)).size <= TAIL_LIMITS.initialFileBytes;
    const { preview, steps, result: confirmed } = await previewSavedCalls(app, collected, { confirm: fitsCheck });
    // Each reading step stays within what the Check chats page accepts.
    assert.ok(LARGE_LINE_LIMITS.cycleBytes <= RECOLLECTION_STEP_LIMITS.stepBytes);
    for (const step of steps) assert.ok(step.bytesRead <= RECOLLECTION_STEP_LIMITS.stepBytes
        && step.totalBytesRead <= RECOLLECTION_STEP_LIMITS.totalBytes, JSON.stringify(steps));
    if (!fitsCheck) {
        // A chat over the 64 MiB history window can't be checked to its start; the check says so instead of failing.
        assert.deepEqual(preview.stillMissing.map(({ outcome, reasons }) => [outcome, reasons]), [["incomplete", ["read-budget"]]]);
        return;
    }
    assert.equal(preview.counts.verifiedCompletions, 1, JSON.stringify(preview.stillMissing));
    assert.equal(confirmed.phase, "complete", JSON.stringify(confirmed));
    assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls)[0], collected);
});

// Build's repro: the 40 MiB result arrives while the person keeps working in another chat. Chats read to their end come
// first, but only the chat read first can take a large entry whole, so the waiting chat must still get its turn.
for (const busy of [true, false]) test(`a 40 MiB result drains while another chat is ${busy ? "busy every cycle" : "quiet"}`, { timeout: 300000 }, async t => {
    const source = sourceEvents({ server: "cc-invented" });
    const payload = "EXCLUDED_BODY_" + "x".repeat(20 * 1024 ** 2);
    source.hooks[4].data.input.toolResult = { content: payload, detailedContent: payload };
    source.completion.data = { ...source.completion.data, result: { content: payload, detailedContent: payload } };
    const late = source.events.splice(source.events.indexOf(source.hooks[4]));
    const app = await installation(t, source, { managed: true });
    const otherId = "33333333-3333-4333-8333-333333333333", otherFile = path.join(app.config.sessionRoot, otherId, "events.jsonl");
    const db = new DatabaseSync(app.config.appDbPath);
    try { db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(otherId, "Invented busy chat", "chat", null, "local"); } finally { db.close(); }
    await fs.mkdir(path.dirname(otherFile), { recursive: true });
    const now = () => new Date().toISOString();
    await fs.writeFile(otherFile, encoded([{ ...source.events[0], id: "other-start", data: { ...source.events[0].data, sessionId: otherId } },
        { id: "other-u0", type: "user.message", timestamp: now(), data: { content: "Invented busy prompt." } }]));
    for (let n = 0; n < 3; n++) await app.collector.collectNow();
    await fs.appendFile(app.file, encoded(late));
    const cycles = [];
    let result;
    for (let n = 0; n < 8; n++) {
        if (busy) await fs.appendFile(otherFile, encoded([{ id: `other-m${n}`, type: "assistant.message", timestamp: now(),
            data: { content: "Invented reply " + "y".repeat(2000), messageId: `m${n}` } }]));
        result = await app.collector.collectNow();
        cycles.push([result.metrics.lastBytesRead, result.metrics.backlogBytes]);
        assert.ok(result.metrics.lastBytesRead <= LARGE_LINE_LIMITS.cycleBytes, JSON.stringify(cycles));
        if (!result.metrics.backlogBytes) break;
    }
    assert.equal(result.metrics.backlogBytes, 0, JSON.stringify(cycles));
    const call = (await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls).find(c => c.toolCallId === "call");
    assert.equal(call?.reportedOutcome, "succeeded", JSON.stringify(cycles));
});

const largeFailure = source => {
    source.completion.data = { toolCallId: "call", turnId: "turn", success: false, error: { code: "failure",
        message: "MCP server 'cc-invented': " + JSON.stringify({ results: [{ statusCode: 200, data: "EXCLUDED_BODY_" + "x".repeat(1100000) }] }) } };
    return source;
};
for (const outcome of ["succeeded", "failed"]) test(`a large ${outcome} Work IQ connector result is qualified through its mapped hook chain, and Check chats for missing calls restores an older gap`, async t => {
    const source = sourceEvents({ server: "cc-invented" });
    const app = await installation(t, outcome === "failed" ? largeFailure(source) : source, { managed: true });
    const collected = (await finish(app)).call;
    assert.equal(collected.reportedOutcome, outcome);
    assert.equal(collected.tool, "workiq-fetch_blob");
    await app.collector.setEnabled(true);
    await app.collector.close();
    // An older writer left the same call without its completion.
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ failureEvidence: _f, ...call }) => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    let access, runtime;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin;
        const post = async (url, input, auth) => {
            const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
                "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
            const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
        };
        const panel = (await post("/api/session", {})).capability;
        const preview = await post("/api/recollection/preview", { sourceSessionIds: [sourceId], from: collected.startedAt.slice(0, 10),
            to: collected.completedAt.slice(0, 10), timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true }, panel);
        assert.equal(preview.counts.verifiedCompletions, 1);
        assert.equal((await post("/api/recollection/confirm", { operationId: preview.operationId, confirmed: true }, panel)).phase, "complete");
        assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls)[0], collected);
    } finally { await runtime?.close(); await access?.close(); }
});

// Invented copy of the real shape: Copilot writes a blob result twice (content and detailedContent), in the
// postToolUse hook and again in the completion, so each entry passes 4 MiB. Fields WIRE doesn't keep can take any shape.
const overFourMiB = (source, outcome) => {
    const payload = "EXCLUDED_BODY_" + "x".repeat(2200000);
    source.hooks[4].data.input.toolResult = { content: payload, detailedContent: payload };
    source.completion.data = outcome === "failed"
        ? { toolCallId: "call", turnId: "turn", success: false, error: { code: "failure", message: payload, detailedMessage: payload }, rte: "unexpected" }
        : { ...source.completion.data, result: { content: payload, detailedContent: payload }, toolTelemetry: { properties: { nested: { odd: [1] } } } };
    source.completion.ephemeral = false;
    return source;
};
for (const outcome of ["succeeded", "failed"]) test(`a ${outcome} Work IQ connector result over 4 MiB keeps its outcome in collection, and Check chats for missing calls restores an older gap`, async t => {
    const source = overFourMiB(sourceEvents({ server: "cc-invented" }), outcome);
    assert.ok(JSON.stringify(source.completion).length > TAIL_LIMITS.chunkBytes && JSON.stringify(source.hooks[4]).length > TAIL_LIMITS.chunkBytes);
    // The call starts in one collection; its hook and completion arrive in the next.
    const late = source.events.splice(source.events.indexOf(source.hooks[4]));
    const app = await installation(t, source, { managed: true });
    assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    await fs.appendFile(app.file, encoded(late));
    const { call: collected, state } = await finish(app);
    assert.deepEqual([collected.reportedOutcome, collected.completionEventId, collected.durationMs], [outcome, "completion", 2021]);
    if (outcome === "failed") assert.equal(collected.failureEvidence.messageStatus, "size-excluded");
    assert.doesNotMatch(JSON.stringify(state.evidence), /EXCLUDED_BODY_|toolTelemetry/);
    await app.collector.setEnabled(true);
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(({ failureEvidence: _f, ...call }) => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    let access, runtime;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin;
        const post = async (url, input, auth) => {
            const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
                "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
            const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
        };
        const panel = (await post("/api/session", {})).capability;
        const preview = await post("/api/recollection/preview", { sourceSessionIds: [sourceId], from: collected.startedAt.slice(0, 10),
            to: collected.completedAt.slice(0, 10), timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true }, panel);
        assert.equal(preview.counts.verifiedCompletions, 1);
        assert.equal((await post("/api/recollection/confirm", { operationId: preview.operationId, confirmed: true }, panel)).phase, "complete");
        assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls)[0], collected);
    } finally { await runtime?.close(); await access?.close(); }
});

test("Check chats for missing calls restores a saved call from before the collection window and adds nothing from those dates", async t => {
    const source = overFourMiB(sourceEvents({ server: "cc-invented", ago: 10 * 86400000 }), "succeeded");
    const app = await installation(t, source, { managed: true });
    const collected = (await finish(app)).call;
    assert.equal(collected.reportedOutcome, "succeeded");
    // The approved window has since moved past this day.
    await app.collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 7, pollSeconds: 5 });
    assert.deepEqual((await finish(app)).call, collected, "Collection keeps the saved call after the window moves");
    await app.collector.setEnabled(true);
    await app.collector.close();
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(call => ({
        ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) })),
    importCoverage: initial.importCoverage }));
    let access, runtime;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin;
        const post = async (url, input, auth) => {
            const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
                "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
            return { status: res.status, body: await res.json() };
        };
        const panel = (await post("/api/session", {})).body.capability;
        const day = collected.startedAt.slice(0, 10), scope = { sourceSessionIds: [sourceId], from: day, to: day,
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false };
        // Adding activity from those dates stays outside the approved window.
        assert.equal((await post("/api/recollection/preview", scope, panel)).status, 422);
        const preview = await post("/api/recollection/preview", { ...scope, correctExisting: true }, panel);
        assert.equal(preview.status, 200, JSON.stringify(preview.body));
        assert.deepEqual([preview.body.counts.verifiedCompletions, preview.body.counts.newRecords], [1, 0]);
        assert.equal(preview.body.scope.correctSince, `${day}T00:00:00.000Z`);
        const confirmed = await post("/api/recollection/confirm", { operationId: preview.body.operationId, confirmed: true }, panel);
        assert.equal(confirmed.body.phase, "complete", JSON.stringify(confirmed.body));
        assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls)[0], collected);
    } finally { await runtime?.close(); await access?.close(); }
});

test("what a check for missing results found is recorded only on Confirm, pruned each cycle and removed with deleted activity", async t => {
    const base = Date.now() - 60000, at = ms => new Date(base + ms).toISOString();
    const app = await installation(t, { events: [
        { id: "startup", type: "session.start", timestamp: at(0), data: { sessionId: sourceId, version: 1 } },
        { id: "prompt", type: "user.message", timestamp: at(1000), data: { content: "Ask about the invented roadmap." } },
        { id: "ask-start", type: "tool.execution_start", timestamp: at(2000), data: { toolCallId: "ask-call", toolName: "workiq-ask",
            mcpServerName: "workiq", mcpToolName: "ask", turnId: "turn", arguments: { question: "Invented roadmap?" } } },
    ] });
    assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    await app.collector.setEnabled(true);
    await app.collector.close();
    let access, runtime;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin;
        const post = async (url, input, auth) => {
            const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
                "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
            const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
        };
        const panel = (await post("/api/session", {})).capability, day = at(0).slice(0, 10);
        const preview = await post("/api/recollection/preview", { sourceSessionIds: [sourceId], from: day, to: day,
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true }, panel);
        assert.deepEqual(preview.stillMissing.map(row => [row.toolCallId, row.outcome]), [["ask-call", "not-found"]]);
        assert.equal((await loadHistoryChecks(app.context.dataDir)).size, 0, "Preview only reads");
        const recorded = await post("/api/recollection/confirm", { operationId: preview.operationId, confirmed: true }, panel);
        assert.deepEqual([recorded.phase, recorded.counts.records, recorded.findingsRecorded], ["complete", 0, 1]);
        // With nothing to restore, the dialog's action records what the check found; Cancel leaves the cards as they were.
        const offered = describeRecollection("preview", { preview });
        assert.deepEqual([offered.canConfirm, offered.confirmLabel], [true, "Record what WIRE found"]);
        assert.match(describeRecollection("complete", { result: recorded }).resultMessage, /^Recorded what this check found for 1 saved call\. Its card says it now/);
    } finally { await runtime?.close(); await access?.close(); }
    const dataDir = app.context.dataDir, checked = [...(await loadHistoryChecks(dataDir)).keys()];
    assert.equal(checked.length, 1);
    // A finding for a call WIRE no longer has goes on the next collection cycle.
    await saveHistoryChecks(dataDir, [{ sourceSessionId: sourceId, toolCallId: "no-longer-saved", checkedAt: at(0), outcome: "not-found", tooLarge: 0, unreadable: 0 }]);
    assert.equal((await loadHistoryChecks(dataDir)).size, 2);
    await app.restart();
    await app.collector.collectNow();
    assert.deepEqual([...(await loadHistoryChecks(dataDir)).keys()], checked);
    await app.collector.close();
    const deletion = createDeletionController(app.context);
    const removal = await deletion.preview("invented-owner", { scope: "all" });
    assert.equal((await deletion.confirm("invented-owner", { operationId: removal.operationId, confirmed: true })).phase, "complete");
    await assert.rejects(fs.access(path.join(dataDir, "recollection", "history-checks.json")), { code: "ENOENT" },
        "Deleting activity removes what checks found about it");
});

test("Check chats for missing calls marks an older call stopped from Copilot's recorded stop, only on confirm", async t => {
    // Invented copy of the shape: an ask call, the person stops the request 22 s later, then a new prompt.
    const base = Date.now() - 300000, at = ms => new Date(base + ms).toISOString();
    const prompt = "Ask about the invented roadmap.";
    const events = [
        { id: "startup", type: "session.start", timestamp: at(0), data: { sessionId: sourceId, version: 1 } },
        { id: "prompt", type: "user.message", timestamp: at(1000), data: { content: prompt } },
        { id: "ask-start", type: "tool.execution_start", timestamp: at(16000), data: { toolCallId: "ask-call", toolName: "workiq-ask",
            mcpServerName: "workiq", mcpToolName: "ask", turnId: "turn", arguments: { question: "Invented roadmap?" } } },
        { id: "stop", type: "abort", timestamp: at(38000), data: { reason: "user_initiated" } },
        { id: "turn-end", type: "assistant.turn_end", timestamp: at(38006), data: { turnId: "turn" } },
        { id: "next", type: "user.message", timestamp: at(126000), data: { content: "Never mind, another invented question." } },
    ];
    const app = await installation(t, { events });
    const collected = (await finish(app)).call;
    assert.deepEqual(collected.stoppedEvidence, { version: 1, eventId: "stop", at: at(38000), reason: "user_initiated" });
    await app.collector.setEnabled(true);
    await app.collector.close();
    // An older collector kept neither the stop nor its link.
    const initial = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(({ stoppedEvidence: _s, ...call }) => call) })), importCoverage: initial.importCoverage }));
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const checkpoint = path.join(app.context.dataDir, "collector", index.fingerprint, `${sourceId}.json`);
    const saved = JSON.parse(await fs.readFile(checkpoint));
    await fs.writeFile(checkpoint, JSON.stringify({ ...saved, events: saved.events.filter(e => e.type !== "abort") }));
    let access, runtime, browser;
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        browser = await chromium.launch();
        const page = await browser.newPage({ reducedMotion: "reduce", timezoneId: "UTC" });
        await page.goto(runtime.url); await page.locator("#workspace[aria-busy=false]").waitFor();
        const card = page.locator("#activityList article").filter({ hasText: prompt });
        // The row states the outcome; the reader names the call and why it has no result.
        const call = page.locator('#requestContent [data-tool-call-id="ask-call"]');
        const read = async () => {
            await card.locator(".card-glance-open").press("Enter");
            await expect(call.locator(".reader-tool-name")).toHaveText("workiq-ask");
        };
        const close = async () => {
            await page.locator("#closeContextSidebar").click();
            await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
        };
        await expect(card.locator(".card-glance-outcome")).toHaveText("No result recorded");
        await read();
        await expect(call).toContainText("Copilot didn’t record a result for this call.");
        await close();
        await navigateMain(page, "settings"); await navigateSettings(page, "data");
        await page.locator("#recollectActivity").click();
        await page.locator(`#recollectSources input[value="${sourceId}"]`).check();
        await page.locator("#recollectFrom").fill(at(0).slice(0, 10)); await page.locator("#recollectTo").fill(at(126000).slice(0, 10));
        await page.locator("#recollectCorrections").check();
        await page.locator("#recollectPreview").click();
        await expect(page.locator("#recollectCorrectionList")).toContainText("workiq-ask");
        await expect(page.locator("#recollectCorrectionList")).toContainText("mark as stopped by you in the chat");
        assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls[0].stoppedEvidence, undefined, "Preview changes nothing.");
        const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/confirm");
        await page.locator("#recollectConfirm").click();
        assert.equal((await (await confirmed).json()).phase, "complete");
        await page.locator("#recollectClose").click();
        assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0], collected);
        await navigateMain(page, "analyze");
        await expect(card.locator(".card-glance-outcome")).toHaveText("No result recorded");
        await read();
        await expect(call).toContainText("The request was stopped before this call finished.");
        await expect(call).toContainText("stopped from the chat (user_initiated) 22 seconds after the call started");
        await expect(call).not.toContainText("Copilot didn’t record a result for this call.");
    } finally { await browser?.close(); await runtime?.close(); await access?.close(); }
});

test("a Work IQ connector failure too large to read keeps its failed outcome, not a missing result", async t => {
    const app = await installation(t, largeFailure(sourceEvents({ server: "cc-invented" })), { managed: true });
    const { call, state } = await finish(app);
    assert.deepEqual([call.reportedOutcome, call.toolSucceeded, call.completionEventId], ["failed", false, "completion"]);
    assert.deepEqual(call.apiResults, []);
    assert.equal(createRecordedResults({ screen: true }).failureReason(call), "Error details exceeded the saving limit");
    assert.doesNotMatch(JSON.stringify(state.evidence), /EXCLUDED_BODY_/);
});

// Invented copy of a counted prompt whose Work IQ blob result was too large to save, read before WIRE recorded
// which model request wrote the answer. Reviewing saved calls restores the result and names the answer, nothing else.
test("reviewing saved calls restores a large blob result and identifies a counted prompt's answer without changing its total", async t => {
    const source = sourceEvents(), at = Date.parse(source.start.timestamp);
    const time = ms => new Date(at + ms).toISOString(), link = { originatingMessageId: "message", interactionId: "run", model: "recorded-model" };
    const prompt = source.events.find(e => e.id === "prompt");
    prompt.data = { ...prompt.data, messageId: "message", interactionId: "run", source: "user" };
    const receipt = (id, apiCallId, n, input, read, write, output) => ({ id, type: "session.usage_record", timestamp: time(2030 + n),
        data: { usage: { apiCallId, interactionId: "run", model: "recorded-model", inputTokens: input, cacheReadTokens: read, cacheWriteTokens: write,
            outputTokens: output, accounting: { sourceSessionId: sourceId, sequence: n, usageId: apiCallId } } } });
    source.events.splice(source.events.indexOf(source.start), 0, { id: "request", type: "assistant.message", timestamp: time(0.5),
        data: { ...link, apiCallId: "request-api", turnId: "turn", content: "", toolRequests: [{ toolCallId: "call" }] } });
    source.events.push({ id: "answer", type: "assistant.message", timestamp: time(2025),
        data: { ...link, apiCallId: "answer-api", turnId: "turn", phase: "final_answer", content: "Invented answer.", toolRequests: [] } },
    { id: "end", type: "assistant.turn_end", timestamp: time(2026), data: { turnId: "turn" } },
    receipt("receipt-1", "request-api", 1, 55000, 33000, 21900, 47), receipt("receipt-2", "answer-api", 2, 56500, 55100, 1350, 311));
    const app = await installation(t, source);
    for (let n = 0; n < 5; n++) if (!(await app.collector.collectNow()).metrics.backlogBytes) break;
    await app.collector.setEnabled(true);
    await app.collector.close();
    const counted = (await loadBoardState(app.context)).evidence.find(r => r.usageCalls?.length);
    assert.deepEqual(counted.usageCalls.map(c => [c.apiCallId, c.answer === true]), [["request-api", false], ["answer-api", true]]);
    // As saved before the answer was recorded, with the blob result missing and no measured response time.
    const charges = usageCharges(counted.usageCalls);
    const { importCoverage } = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(r => r.scenarioId !== counted.scenarioId ? r : { ...r,
        usageCalls: charges, responseTiming: { schemaVersion: 1, status: "unavailable", reason: "history-gap" },
        toolCalls: r.toolCalls.map(c => ({ ...c, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null })) }), importCoverage }));
    const saved = (await loadBoardState(app.context)).evidence.find(r => r.scenarioId === counted.scenarioId);
    const [before] = usageMembers([saved]);
    assert.equal(before.usage.answer, null, "Nothing in the saved record identifies the answer");
    let runtime, access, panel;
    const post = async (url, input, auth = panel) => {
        const origin = new URL(runtime.url).origin, res = await fetch(origin + url, { method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) },
            body: JSON.stringify(input) });
        const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
    };
    try {
        runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        panel = (await post("/api/session", {}, null)).capability;
        const day = source.start.timestamp.slice(0, 10), scope = { sourceSessionIds: [sourceId], from: day, to: day,
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true };
        const preview = await post("/api/recollection/preview", scope);
        assert.equal(preview.counts.verifiedCompletions, 1);
        assert.equal((await post("/api/recollection/confirm", { operationId: preview.operationId, confirmed: true })).phase, "complete");
    } finally { await runtime?.close(); await access?.close(); }
    const after = (await loadBoardState(app.context)).evidence.find(r => r.scenarioId === counted.scenarioId);
    assert.equal(after.toolCalls[0].completionEventId, "completion", "The blob result is restored");
    assert.deepEqual(usageCharges(after.usageCalls), charges, "Ownership, receipts and amounts are unchanged");
    assert.deepEqual(after.usageCalls.filter(c => c.answer).map(c => c.apiCallId), ["answer-api"]);
    const [member] = usageMembers([after]);
    assert.equal(member.usage.total, before.usage.total);
    assert.deepEqual(member.usage.answer, { step: 1, output: 311 });
});

test("ordinary collection qualifies the complete source hook chain without retaining omitted payloads", async t => {
    const source = sourceEvents(), app = await installation(t, source);
    const original = await fs.readFile(app.file);
    const result = await finish(app);
    assert.equal(result.call.reportedOutcome, "succeeded");
    assert.equal(result.call.durationMs, 2021);
    assert.equal(result.call.completionEventId, "completion");
    assert.deepEqual(result.call.apiResults, []);
    assert.ok(result.reads[0].metrics.oversizedLines >= 2);
    assert.deepEqual(await fs.readFile(app.file), original);
    assert.doesNotMatch(JSON.stringify(result.state.evidence), /EXCLUDED_BODY_|toolTelemetry|hookInvocationId/);
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const cache = await fs.readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${sourceId}.json`), "utf8");
    assert.doesNotMatch(cache, /EXCLUDED_BODY_|toolResult|toolTelemetry/);
    await app.restart();
    assert.deepEqual((await finish(app)).call, result.call);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
});

for (const mode of ["late-restart", "chunk-boundary"]) {
    test(`fresh original lookbehind qualifies ${mode} without saved-start authority`, async t => {
        const source = sourceEvents({ padding: mode === "chunk-boundary" ? 4 : 0 });
        const complete = source.events.pop();
        if (mode !== "late-restart") source.events.push(complete);
        const app = await installation(t, source);
        if (mode === "late-restart") {
            assert.equal((await finish(app)).call.reportedOutcome, "unknown");
            await app.restart();
            await fs.appendFile(app.file, encoded([complete]));
        }
        const original = await fs.readFile(app.file), result = await finish(app);
        assert.equal(result.call.reportedOutcome, "succeeded");
        assert.equal(result.call.durationMs, 2021);
        assert.deepEqual(result.call.apiResults, []);
        assert.ok(result.reads.some(read => read.metrics.lastBytesRead > Buffer.byteLength(encoded([complete]))));
        assert.deepEqual(await fs.readFile(app.file), original);
    });
}

test("fresh lookbehind cannot hide a conflicting completion or hook already observed after its fence", async t => {
    for (const type of ["completion", "hook"]) await t.test(type, async t => {
        const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
        await finish(app);
        const conflict = type === "completion" ? { ...completion, id: "another-completion" }
            : { ...source.hooks[1], id: "another-hook-end" };
        await fs.appendFile(app.file, encoded([completion, conflict]));
        assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    });
});

test("projected optional metadata has no authority and malformed or excessive selected values refuse", () => {
    const { completion, hooks } = sourceEvents();
    const good = projectOversizedCompletion(Buffer.from(encoded([completion])), budgets);
    assert.equal(good.kind, "projected");
    assert.deepEqual(good.event.data, { toolCallId: "call", success: true, turnId: "turn", model: "recorded-model" });
    assert.equal(projectOversizedCompletion(Buffer.from(encoded([{ ...completion, data: { ...completion.data, interactionId: "bad/scope" } }])), budgets).kind, "unavailable");
    // Fields WIRE doesn't keep are skipped unread, so their values can't refuse the outcome.
    for (const patch of [{ rte: "true" }, { toolTelemetry: [] }, { toolTelemetry: { actor: "user" } }]) {
        const kept = projectOversizedCompletion(Buffer.from(encoded([{ ...completion, data: { ...completion.data, ...patch } }])), budgets);
        assert.deepEqual(kept.event?.data, good.event.data);
    }
    // An unrecognized field could carry another scope, so it still refuses. Its name, not its value, says why.
    const unknown = projectOversizedSourceEvent(Buffer.from(encoded([{ ...completion, data: { ...completion.data, laterCopilotField: "PRIVATE" } }])), budgets);
    assert.deepEqual([unknown.reason, unknown.type, unknown.fields], ["unsupported-fields", "tool.execution_complete", ["data.laterCopilotField"]]);
    assert.doesNotMatch(JSON.stringify(unknown), /PRIVATE/);
    assert.equal(projectOversizedCompletion(Buffer.from(encoded([{ ...completion, checkpoint: true }])), budgets).kind, "unavailable");
    const hook = projectOversizedSourceEvent(Buffer.from(encoded([hooks[4]])), budgets);
    assert.equal(hook.kind, "projected");
    assert.equal(hook.event.data.input.sessionId, sourceId);
    assert.deepEqual(hook.event.data.input.toolArgs, { path: "/me/drive/items/invented/content" });
    assert.doesNotMatch(JSON.stringify(hook), /EXCLUDED_BODY_|toolResult/);
    const huge = structuredClone(hooks[4]);
    huge.data.input.toolArgs = Object.fromEntries(Array.from({ length: 1200 }, (_, n) => [`key${n}`, n]));
    const rejected = projectOversizedSourceEvent(Buffer.from(encoded([huge])), budgets);
    assert.equal(rejected.reason, "projection-limit");
    assert.ok(rejected.work.selectedNodes <= COMPLETION_PROJECTION_LIMITS.selectedNodes + 1);
});

test("hook pairing, explicit scope, source and call bindings all remain mandatory", async t => {
    for (const [name, mutate] of [
        ["wrong source", s => { s.hooks[4].data.input.sessionId = "other-source"; }],
        ["wrong call", s => { s.hooks[2].data.input.toolCallId = "other-call"; }],
        ["wrong arguments", s => { s.hooks[4].data.input.toolArgs = { path: "/different" }; }],
        ["wrong pre-tool call", s => { s.hooks[0].data.input.toolCalls[0].id = "other-call"; }],
        ["cross turn", s => { s.hooks[3].data.turnId = "other-turn"; }],
        ["cross agent", s => { s.hooks[3].agentId = "other-agent"; }],
        ["unpaired invocation", s => { s.hooks[3].data.hookInvocationId = "other-invocation"; }],
        ["duplicate invocation", s => { s.hooks[2].data.hookInvocationId = s.hooks[3].data.hookInvocationId = "invocation-0"; }],
        ["duplicate outside chain", s => { s.events.splice(-1, 0, { ...s.hooks[1], id: "duplicate-hook-end" }); }],
        ["reversed chronology", s => { s.hooks[2].timestamp = s.completion.timestamp; }],
        ["missing intermediary", s => { s.hooks[4].parentId = "missing"; }],
    ]) await t.test(name, async t => {
        const source = sourceEvents(); mutate(source);
        const app = await installation(t, source);
        assert.equal((await finish(app)).call.reportedOutcome, "unknown");
    });
});

test("fresh lookbehind refuses original mutation, replacement and truncation rather than trusting saved starts", async t => {
    for (const action of ["mutate", "replace", "truncate"]) await t.test(action, async t => {
        const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
        const first = await finish(app);
        await fs.appendFile(app.file, encoded([completion]));
        const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json")));
        const tail = await readTail(app.file, sourceId, index.sources[sourceId].cursor, TAIL_LIMITS.chunkBytes, { completionMetadata: true });
        const target = tail.recovery.projected.find(entry => entry.event.type === "tool.execution_complete");
        if (action === "replace") {
            await fs.rename(app.file, `${app.file}.old`);
            await fs.writeFile(app.file, encoded([...source.events, completion]));
        } else if (action === "truncate") await fs.truncate(app.file, 500);
        else await fs.appendFile(app.file, "\n");
        await assert.rejects(readCompletionLookbehind(app.file, sourceId, target, tail.recovery, TAIL_LIMITS.chunkBytes),
            error => error.code === "HISTORY_SOURCE_CHANGED" && error.bytesRead === 0);
        assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0], first.call);
    });
});

test("a deleted hook dependency and a credential-bearing original start veto fresh qualification", async t => {
    const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
    const first = await finish(app);
    await fs.appendFile(app.file, encoded([completion]));
    const index = JSON.parse(await fs.readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const tail = await readTail(app.file, sourceId, index.sources[sourceId].cursor, TAIL_LIMITS.chunkBytes, { completionMetadata: true });
    const target = tail.recovery.projected.find(entry => entry.event.type === "tool.execution_complete");
    const fresh = await readCompletionLookbehind(app.file, sourceId, target, tail.recovery, TAIL_LIMITS.chunkBytes);
    assert.ok(fresh.bytesRead <= TAIL_LIMITS.chunkBytes);
    const input = { ...fresh.recovery, sourceSessionId: sourceId, since: new Date(Date.now() - 86400000).toISOString(),
        until: new Date().toISOString(), records: first.state.evidence, deletion: { events: [eventIdentity(sourceId, "hook-2-start")] } };
    assert.equal(recoverSameReadCompletions(input).dispositions[0].reason, "deleted-or-suppressed");
    const start = input.original.find(entry => entry.event.id === "start");
    start.event.data.arguments.secret = "ghp_" + "a".repeat(30);
    input.deletion = {};
    assert.equal(recoverSameReadCompletions(input).dispositions[0].status, "unavailable");
});

test("lookbehind rejects insufficient budget before opening any file", async t => {
    let opens = 0;
    const original = fs.open;
    const mock = t.mock.method(fs, "open", (...args) => { opens++; return original(...args); });
    syncBuiltinESMExports();
    try {
        await assert.rejects(readCompletionLookbehind("not-opened", sourceId, {}, {}, TAIL_LIMITS.chunkBytes - 1), RangeError);
        const tooWide = await readCompletionLookbehind("not-opened", sourceId, {
            event: { type: "tool.execution_complete" }, offset: 0, endOffset: TAIL_LIMITS.chunkBytes,
            sha256: "0".repeat(64), endAnchor: "0".repeat(64),
        }, { sourceIdentity: "source", sourceStamp: "stamp" }, TAIL_LIMITS.chunkBytes);
        assert.equal(tooWide.reason, "lookbehind-span-limit");
        assert.equal(tooWide.bytesRead, 0);
        assert.equal(opens, 0);
    } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test("cycle budget defers at the unqualified completion and makes forward progress after restart", async t => {
    const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
    const sources = [{ id: sourceId, file: app.file, completion, offset: Buffer.byteLength(encoded(source.events)) }];
    const db = new DatabaseSync(app.config.appDbPath);
    try {
        for (let n = 1; n <= 10; n++) {
            const id = `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;
            const values = JSON.parse(JSON.stringify(sourceEvents().events).replaceAll(sourceId, id));
            const completion = values.pop(), file = path.join(app.config.sessionRoot, id, "events.jsonl");
            db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(id, "Invented budget source", "chat", null, "local");
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, encoded(values));
            sources.push({ id, file, completion, offset: Buffer.byteLength(encoded(values)) });
        }
    } finally { db.close(); }
    await app.collector.collectNow();
    assert.equal((await loadBoardState(app.context)).evidence.flatMap(record => record.toolCalls).length, sources.length);
    for (const source of sources) await fs.appendFile(source.file, encoded([source.completion]));
    const read = await app.collector.collectNow();
    assert.ok(read.metrics.lastBytesRead <= TAIL_LIMITS.cycleBytes);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile));
    const deferred = Object.entries(index.sources).filter(([, value]) => value.errorCode === "COMPLETION_READ_DEFERRED");
    assert.ok(deferred.length > 0, "This fixture must consume the shared budget before every fresh lookbehind");
    for (const [id, value] of deferred) {
        const source = sources.find(source => source.id === id);
        assert.equal(value.cursor.offset, source.offset);
        const tail = await readTail(source.file, id, value.cursor, TAIL_LIMITS.chunkBytes, { completionMetadata: true });
        assert.equal(tail.reset, false, "The deferred cursor anchor must bind the original source boundary");
        assert.equal(tail.recovery.projected.find(entry => entry.event.type === "tool.execution_complete").offset, source.offset);
    }
    await app.restart();
    let calls;
    for (let pass = 0; pass < 4; pass++) {
        const result = await app.collector.collectNow();
        assert.ok(result.metrics.lastBytesRead <= TAIL_LIMITS.cycleBytes);
        calls = (await loadBoardState(app.context)).evidence.flatMap(record => record.toolCalls);
        if (calls.every(call => call.reportedOutcome === "succeeded")) break;
    }
    assert.equal(calls.length, sources.length);
    assert.ok(calls.every(call => call.reportedOutcome === "succeeded"));
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
});

test("ordinary publication refuses a source change after fresh lookbehind reading", async t => {
    const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
    const initial = await finish(app);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile));
    const checkpointFile = path.join(app.context.dataDir, "collector", index.fingerprint, `${sourceId}.json`);
    const checkpoint = await fs.readFile(checkpointFile);
    await fs.appendFile(app.file, encoded([completion]));
    const opening = fs.open;
    let opens = 0, changed = false;
    const mock = t.mock.method(fs, "open", async (...args) => {
        const handle = await opening(...args);
        if (args[0] === app.file && ++opens === 3) {
            const close = handle.close.bind(handle);
            handle.close = async () => {
                await close();
                await fs.appendFile(app.file, "\n");
                changed = true;
            };
        }
        return handle;
    });
    syncBuiltinESMExports();
    try {
        await assert.rejects(app.collector.collectNow(), error => error.code === "COLLECTION_SOURCE_CHANGED");
        assert.equal(changed, true, "Mutation must occur after the fresh lookbehind, not an earlier ordinary read");
        assert.deepEqual((await loadBoardState(app.context)).evidence, initial.state.evidence);
        assert.deepEqual(await fs.readFile(checkpointFile), checkpoint);
    } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test("deleted calls cannot be restored from a fresh source chain on late completion", async t => {
    const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
    await finish(app);
    const deletion = createDeletionController(app.context);
    const preview = await deletion.preview("invented-owner", { scope: "all" });
    const applied = await deletion.confirm("invented-owner", { operationId: preview.operationId, confirmed: true });
    assert.equal(applied.phase, "complete");
    await app.restart();
    await fs.appendFile(app.file, encoded([completion]));
    await app.collector.collectNow();
    assert.equal((await loadBoardState(app.context)).evidence.length, 0);
});

test("complex discarded structures retain the real generated-token refusal", async t => {
    // Digits are the densest JSON (1.5 parser tokens per byte), more than the one token per byte a large entry may use.
    const source = sourceEvents({ payload: "EXCLUDED_BODY_" + "x".repeat(1000) });
    source.completion.data.result.structuredContent = Array(1500000).fill(1);
    const projected = projectOversizedCompletion(Buffer.from(encoded([source.completion])), budgets);
    assert.equal(projected.reason, "token-limit");
    assert.ok(projected.work.consumedTokens <= COMPLETION_PROJECTION_LIMITS.tokens);
    assert.ok(projected.work.generatedTokens <= COMPLETION_PROJECTION_LIMITS.tokens + COMPLETION_PROJECTION_LIMITS.batchTokens);
    const app = await installation(t, source), result = await finish(app);
    assert.equal(result.call.reportedOutcome, "unknown");
    assert.equal(result.call.toolSucceeded, null);
    assert.equal(result.call.durationMs, null);
});

// As the Nov 5 result Check chats called "too many parts": far more than one 100,000-token page, but ordinary JSON.
for (const size of ["in one read", "read in pieces"]) test(`a dense result ${size} keeps its outcome with parser pages proportional to its size`, async t => {
    const items = size === "in one read" ? 60000 : 150000;
    const source = sourceEvents({ server: "cc-invented", payload: "EXCLUDED_BODY_" + "x".repeat(1000) });
    source.completion.data.result.structuredContent = Array.from({ length: items }, (_, i) => ({ id: i, name: "invented", ok: true }));
    const bytes = Buffer.byteLength(encoded([source.completion]));
    assert.ok(size === "in one read" ? bytes < TAIL_LIMITS.chunkBytes : bytes > TAIL_LIMITS.chunkBytes);
    if (size === "in one read") assert.equal(projectOversizedCompletion(Buffer.from(encoded([source.completion])), budgets).reason, "token-limit", "One page isn't enough");
    const late = source.events.splice(source.events.indexOf(source.completion));
    const app = await installation(t, source, { managed: true });
    await finish(app);
    await fs.appendFile(app.file, encoded(late));
    const { call } = await finish(app);
    assert.deepEqual([call.reportedOutcome, call.completionEventId], ["succeeded", "completion"]);
});

test("qualified completion reaches normal cards, reader, report facts, analytics and literal Search", { timeout: 30000 }, async t => {
    const source = sourceEvents(), completion = source.events.pop(), app = await installation(t, source);
    await finish(app);
    await app.restart();
    await fs.appendFile(app.file, encoded([completion]));
    const result = await finish(app), record = result.state.evidence[0];
    const activity = buildRequestActivity(result.state.evidence);
    assert.deepEqual(activity.tool.map(row => row.outcome), ["success"]);
    assert.deepEqual(activity["reported-api"], []);
    const { facts } = buildReportFacts(result.state.evidence, result.state);
    assert.deepEqual(facts.recordedOutcomes.filter(row => row.kind === "tool-call").map(row => row.outcome), ["success"]);
    assert.equal(facts.metrics.find(metric => metric.definitionId === "tool-duration").value, 2021);
    const frame = await createCorpusSources(app.context, { source: () => app.collector.assessmentSource(result.state) }).scan();
    const matches = await rankTextSearch(frame.entries.filter(entry => entry.coverage.layer === "tool").map(indexSearchText),
        "fetch_blob", ["action"], new AbortController().signal);
    assert.equal(matches.length, 1);
    assert.doesNotMatch(JSON.stringify(frame.entries), /EXCLUDED_BODY_/);
    await app.collector.close();
    const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false } });
    let browser;
    try {
        browser = await chromium.launch();
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
        const errors = [], external = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => {
            if (new URL(route.request().url()).origin !== new URL(runtime.url).origin) {
                external.push(route.request().url());
                return route.abort();
            }
            return route.continue();
        });
        await page.goto(runtime.url);
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        for (const theme of ["light", "dark"]) {
            await chooseTheme(page, theme);
            const card = page.locator("#activityList article").filter({ hasText: "Read the invented file." });
            await expect(card.locator(".card-glance-outcome .card-outcome-face")).toHaveText("1 tool call completed");
            // A row without failures opens the whole interaction, where the completed call is read.
            const calls = card.locator(".card-glance-open");
            await expect(calls).toHaveAccessibleName(/^Open interaction: .*, Read the invented file\.$/);
            await calls.press("Enter");
            const call = page.locator('[data-reader-section=activity] [data-tool-call-id="call"]');
            await expect(call).toBeVisible();
            await expect(call.locator(".reader-entry-label")).toHaveText("Call #1");
            await expect(call.locator(".card-outcome-label")).toHaveText("1 tool call completed");
            await expect(call.locator("data.call-duration")).toHaveAttribute("value", "2021");
            await expect(call).toContainText("2.021 s");
            await expect(call).toContainText("workiq-fetch_blob");
            await call.locator(".reader-call-toggle").click();
            await expect(page.locator("#requestContent")).not.toContainText("EXCLUDED_BODY_");
            await page.locator("#closeContextSidebar").click();
            await page.waitForFunction(() => !document.querySelector("#contextSidebar").open
                && !document.querySelector("#contextSidebar").getAnimations().length);
        }
        assert.deepEqual((await loadBoardState(app.context)).evidence[0], record);
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
    } finally {
        await browser?.close();
        await runtime.close();
    }
});
