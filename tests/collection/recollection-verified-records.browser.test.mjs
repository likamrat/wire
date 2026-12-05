import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { syncBuiltinESMExports } from "node:module";
import fs, { appendFile, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createCollector } from "../../lib/collector.mjs";
import { TAIL_LIMITS } from "../../lib/collector-io.mjs";
import { SOURCE_CHANGE_RETRY_MS } from "../../lib/source-reader.mjs";
import { withCausalHooks } from "../support/causal-hook-fixture.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { navigateMain, navigateSettings, selectActivityOption } from "../support/helpers.mjs";

const mode = "verified-records-only";
const timeContext = { timeZone: "UTC", locale: "en-US" };
const encode = events => events.map(event => JSON.stringify(event) + "\n").join("");
const event = (id, type, timestamp, data, parentId) => ({ id, type, timestamp, data, ...(parentId && { parentId }) });
const at = (day, offset) => new Date(Date.parse(`${day}T12:00:00Z`) + offset).toISOString();
function chain(day, key, offset, success, { literal = false, finish = true } = {}) {
    const turnId = `turn-${key}`, messageId = `message-${key}`, toolCallId = `call-${key}`;
    const server = literal ? "workiq" : "cc-invented";
    return [
        event(`prompt-${key}`, "user.message", at(day, offset), { source: "user", messageId, content: `Check invented item ${key}.` }),
        event(`answer-${key}`, "assistant.message", at(day, offset + 1), { originatingMessageId: messageId,
            messageId: `answer-message-${key}`, turnId, toolRequests: [{ toolCallId }] }, `prompt-${key}`),
        event(`start-${key}`, "tool.execution_start", at(day, offset + 2), { toolName: `${server}-fetch`, mcpServerName: server,
            mcpToolName: "fetch", turnId, toolCallId, arguments: { entityUrls: ["/me/messages"] } }, `answer-${key}`),
        ...(finish ? [event(`end-${key}`, "tool.execution_complete", at(day, offset + 3), {
            success, turnId, toolCallId, result: { structuredContent: { results: [{ statusCode: 200 }] } },
        }, `start-${key}`)] : []),
    ];
}
const ids = state => state.evidence.flatMap(r => r.toolCalls.map(c => c.toolCallId)).sort();
const receiptFor = ({ operationId, receiptToken }) => ({ operationId, receiptToken });
const confirm = p => ({ mode, operationId: p.operationId, confirmed: true });
const ok = r => { assert.equal(r.status, 200, r.body.error); return r.body; };
async function fixture(t, { preservation = false, opaque = false, large = false, disjointTurns = false, causalHooks = false, anchored = false,
    longRequest = false, denseHook = false, priorNotice = false, logicalOnly = false, taskPrompt } = {}) {
    // WIRE forbids a store under the maintained source tree. Own one new,
    // disposable sibling directory, never a configured source or an existing store.
    const root = path.resolve("..", `.wire-verified-records-${randomUUID()}`);
    await mkdir(root);
    const context = { dataDir: path.join(root, "store") }, dbPath = path.join(root, "data.db");
    const sessionRoot = path.join(root, "session-state"), sourceId = randomUUID(), file = path.join(sessionRoot, sourceId, "events.jsonl");
    const day = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    const older = new Date(Date.parse(at(day, 0)) - 86400000).toISOString().slice(0, 10);
    const outside = new Date(Date.parse(at(day, 0)) + 2 * 86400000).toISOString().slice(0, 10);
    const otherId = randomUUID(), otherFile = path.join(sessionRoot, otherId, "events.jsonl");
    let runtime, access, panel;
    const close = async () => { try { await runtime?.close(); } finally { runtime = null; await access?.close(); access = null; } };
    t.after(async () => { try { await close(); } finally { await rm(root, { force: true, recursive: true }); } });
    await mkdir(path.dirname(file), { recursive: true });
    const edit = fn => { const db = new DatabaseSync(dbPath); try { fn(db); } finally { db.close(); } };
    edit(db => {
        db.exec(`PRAGMA user_version=156;
            CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT);
            CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT);
            CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);
            CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT,event_id TEXT,display_name TEXT,PRIMARY KEY(session_id,event_id));`);
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented selected chat", "general_chat", null, "local");
        if (preservation) db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(otherId, "Invented earlier chat", "general_chat", null, "local");
    });
    const boot = event("boot", "session.start", at(day, 0), { sessionId: sourceId, version: 1 });
    if (causalHooks) Object.assign(boot, { parentId: null, data: { ...boot.data, startTime: boot.timestamp, producer: "invented-client",
        copilotVersion: "1.2.3", context: { cwd: "/invented/work" }, githubMcpToolConfig: { enableAllTools: false } } });
    const hook = event("other-hook", "hook.start", at(day, 1), { hookType: "postToolUse", hookInvocationId: "other-invocation",
        input: { sessionId: sourceId, toolCallId: "other-call", toolName: "other-tool", toolArgs: {},
            toolResult: { content: "x".repeat(TAIL_LIMITS.maxLineBytes + 100) } } }, "boot");
    if (denseHook) hook.data.input.toolResult.parts = Array(40000).fill({ value: 0 });
    await writeFile(file, encode([boot, opaque ? event("opaque", "unknown.kind", at(day, 1),
        { content: "x".repeat(TAIL_LIMITS.maxLineBytes + 100) }, "boot") : hook]));
    if (large) {
        // Distinct, disjoint, fully enveloped hooks across a genuine step boundary.
        for (let i = 1; i < 33; i++) await appendFile(file, encode([{ ...hook, id: `other-hook-${i}`, data: {
            ...hook.data, hookInvocationId: `other-invocation-${i}`, input: { ...hook.data.input, toolCallId: `other-call-${i}` },
        } }]));
    }
    if (disjointTurns) await appendFile(file, encode([
        event("other-request", "external_tool.requested", at(day, 1), { requestId: "request-key", sessionId: sourceId,
            toolCallId: "external-key", toolName: "invented-tool" }, "boot"),
        event("other-finished", "external_tool.completed", at(day, 1), { requestId: "request-key" }, "other-request"),
        event("surface", "session.canvas.recorded", at(day, 1), { extensionId: "extension", canvasId: "canvas", instanceId: "instance" }, "boot"),
        event("surface-removed", "session.canvas.removed", at(day, 1), { extensionId: "extension", canvasId: "canvas", instanceId: "instance" }, "surface"),
        event("plain-hook", "hook.start", at(day, 1), { hookInvocationId: "plain-invocation", hookType: "postToolUse",
            input: { sessionId: sourceId, toolCallId: "plain-hook-call", toolName: "other-tool", toolArgs: {} } }, "boot"),
        event("plain-hook-closed", "hook.end", at(day, 1), { hookInvocationId: "plain-invocation",
            hookType: "postToolUse", success: false }, "plain-hook"),
        event("mode-switch", "session.mode_changed", at(day, 2), { previousMode: "interactive", newMode: "plan" }, "boot"),
        event("permission-notice", "session.permissions_changed", at(day, 3), { previousAllowAllPermissions: false,
            allowAllPermissions: true, previousAllowAllPermissionMode: "off", allowAllPermissionMode: "on" }, "mode-switch"),
        event("remote-notice", "session.info", at(day, 3), { infoType: "remote", message: "Invented remote session.",
            url: "https://github.com/copilot/tasks/395078e3-b26f-43f5-81ae-681384491cad" }, "permission-notice"),
        event("permission-after-update", "session.permissions_changed", at(day, 4),
            { previousMode: "allow-all", mode: "assisted" }, "remote-notice"),
        event("mode-notice", "session.mode_notice_delivered", at(day, 4), { mode: "plan", instructionUpdatePersisted: true }, "permission-after-update"),
        event("other-turn-open", "assistant.turn_start", at(day, 5), { turnId: "other-turn" }),
        event("other-turn-close", "assistant.turn_end", at(day, 6), { turnId: "other-turn" }),
    ]));
    const known = chain(day, "known", 10, true);
    if (taskPrompt) {
        const [prompt, request] = known;
        const messageId = randomUUID(), parentAgentTaskId = randomUUID(), interactionId = randomUUID();
        delete prompt.data.source;
        Object.assign(prompt.data, { messageId, parentAgentTaskId, interactionId, delivery: "idle", turnId: request.data.turnId,
            transformedContent: `<current_datetime>${prompt.timestamp}</current_datetime>\n\n${prompt.data.content}`,
            supportedNativeDocumentMimeTypes: [], responsesReasoning: { model: "invented-model", initialEffort: "low", effort: "medium" } });
        request.data.originatingMessageId = taskPrompt === "conflicting" ? parentAgentTaskId : messageId;
        if (taskPrompt === "collision") prompt.data.parentAgentTaskId = sourceId;
    }
    if (longRequest) known[1].data.content = "Invented discarded reply. ".repeat(1400);
    let knownOriginals = known;
    if (priorNotice) {
        const before = event("before-prompt", "session.info", at(day, 9), { infoType: "timing", message: "Invented timeline notice." }, boot.id);
        known[0].parentId = before.id;
        knownOriginals = [before, ...known];
    }
    if (causalHooks) {
        const [prompt, assistant, start, completion] = known;
        if (anchored) {
            Object.assign(prompt.data, { source: "agent-fixture", turnId: "earlier-turn", transformedContent: "x".repeat(18000) });
            assistant.data.content = "y".repeat(18000);
        }
        const info = event("source-notice", "session.info", prompt.timestamp, { infoType: "timing", message: "Invented private timeline text." }, prompt.id);
        const usage = event("usage-note", "session.usage_checkpoint", prompt.timestamp, { totalNanoAiu: 123 }, info.id);
        const turn = event("request-turn", "assistant.turn_start", assistant.timestamp, { turnId: assistant.data.turnId }, usage.id);
        knownOriginals = withCausalHooks([prompt, { ...assistant, parentId: turn.id }, start, completion], sourceId);
        if (anchored) knownOriginals[5].data.input.serverName = start.data.mcpServerName;
        knownOriginals.splice(1, 0, info, usage, turn);
        knownOriginals.push(event("request-turn-end", "assistant.turn_end", completion.timestamp, { turnId: assistant.data.turnId }, completion.id));
        if (anchored) {
            const [, , priorStart, priorEnd] = chain(day, "prior", 14, true, { literal: true });
            delete priorStart.parentId;
            knownOriginals.push(priorStart, priorEnd);
        }
    }
    if (taskPrompt?.startsWith("template-")) {
        const [prompt, request, start, end] = known;
        const context = event("model-input", "system.message", prompt.timestamp, { role: "system",
            content: "Invented model instructions. ".repeat(3100), interactionId: prompt.data.interactionId,
            metadata: { variables: { invented: { enabled: true, version: 4, label: "example" } } } }, prompt.id);
        knownOriginals = [prompt, context, { ...request, parentId: context.id }, start, end];
        if (taskPrompt === "template-competing") {
            const [otherPrompt, otherRequest] = chain(day, "rival", 15, true);
            otherRequest.data.toolRequests = [{ toolCallId: start.data.toolCallId }];
            knownOriginals.push(otherPrompt, otherRequest);
        }
        if (taskPrompt === "template-foreign") context.data.interactionId = prompt.data.parentAgentTaskId;
        if (taskPrompt === "template-undeclared") context.data.metadata.originatingMessageId = prompt.data.messageId;
        if (taskPrompt === "template-private") context.data.content += " api_key=invented-template-secret";
        if (taskPrompt === "template-budget") context.data.metadata.variables.invented.label = "z".repeat(18 * 1024);
    }
    const unknown = chain(day, "unknown", 20, undefined);
    if (logicalOnly) {
        unknown[2].data.toolName = "fetch";
        delete unknown[2].data.mcpToolName;
        delete unknown[2].data.mcpServerName;
    }
    const originalBytes = encode([...knownOriginals, ...unknown,
        ...chain(day, "unfinished", 30, undefined, { finish: false }), ...chain(outside, "unselected", 10, true)]);
    await appendFile(file, causalHooks ? originalBytes.replace('"totalNanoAiu":123', '"totalNanoAiu": 123.0') : originalBytes);
    if (preservation) {
        await mkdir(path.dirname(otherFile));
        await writeFile(otherFile, encode([event("other-boot", "session.start", at(older, 0), { sessionId: otherId, version: 1 }),
            ...chain(older, "erased", 10, true, { literal: true })]));
    }

    // The collector reaches EOF *before* discovery can identify these managed tools.
    const setup = await createCollector(context, { timers: false });
    let frozenFiles;
    try {
        let checked = await setup.configure({ approved: true, enabled: true, appDbPath: dbPath, sessionRoot, windowDays: 7, pollSeconds: 5 });
        for (let i = 0; checked.metrics.backlogBytes && i < 16; i++) checked = await setup.collectNow();
        if (preservation) {
            const state = await loadBoardState(context), reports = createExportController(context);
            assert.deepEqual(ids(state), ["call-erased"]);
            const report = await reports.preview("fixture", undefined, { promptMode: "none", formats: ["json"] },
                { kind: "all", revision: state.revision });
            await reports.review("fixture", report.previewId, true);
            frozenFiles = Object.values((await reports.confirm("fixture", report.previewId, true)).bundle.files);
            assert.ok(frozenFiles.length);
            const deletion = createDeletionController(context);
            const plan = await deletion.preview("fixture", { scope: "range", from: older, to: older, timeContext });
            await deletion.confirm("fixture", { operationId: plan.operationId, confirmed: true });
        }
    }
    finally { await setup.close(); }
    const indexFile = path.join(context.dataDir, "collector", "index.json");
    const index = JSON.parse(await readFile(indexFile));
    const checkpoint = path.join(context.dataDir, "collector", index.fingerprint, `${sourceId}.json`);
    assert.equal(JSON.parse(await readFile(checkpoint)).cursor.offset, (await stat(file)).size);
    assert.deepEqual(ids(await loadBoardState(context)), anchored ? ["call-prior"] : []);
    edit(db => {
        const insert = db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)");
        for (const key of ["known", "unknown", "unfinished", "unselected"]) insert.run(sourceId, "start-" + key, "Work IQ");
    });
    const api = async (route, input, capability = panel) => {
        const origin = new URL(runtime.url).origin;
        const r = await fetch(origin + route, { method: input === undefined ? "GET" : "POST", headers: { Origin: origin, "Content-Type": "application/json",
            "X-Wire-Session-Protocol": "1", ...(capability && { "X-Board-Capability": capability }) }, body: JSON.stringify(input) });
        return { status: r.status, body: await r.json() };
    };
    const start = async (options = { exactRecords: true }) => {
        await close();
        runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(context), ...options });
        panel = (await api("/api/session", {}, null)).body.capability;
        assert.ok(panel);
    };
    return { day, file, otherFile, otherId, context, sourceId, dbPath, checkpoint, indexFile, edit, api, start, frozenFiles,
        config: path.join(context.dataDir, "collector", "config.json"), get url() { return runtime.url; },
        scope: { sourceSessionIds: [sourceId], from: day, to: day, timeContext, restorePrompts: false },
        post: (name, input, capability) => api("/api/recollection/" + name, input, capability) };
}

function assertReview(f, p, omissions = 1) {
    assert.equal(p.mode, mode);
    assert.equal(p.coverage, "day-incomplete");
    assert.deepEqual([p.counts.proposed, p.counts.added, p.counts.excluded, p.counts.unknown], [2, 0, 1, 1]);
    assert.equal(p.omittedRegions, omissions);
    assert.deepEqual(p.exactMembers.map(m => [m.startedAt, m.outcome, m.tool]).sort(), [
        [at(f.day, 12), "succeeded", "workiq-fetch"], [at(f.day, 22), "unknown", "workiq-fetch"],
    ]);
    assert.equal(new Set(p.exactMembers.map(m => m.memberId)).size, 2);
    for (const m of p.exactMembers) assert.match(m.memberId, /^[a-f0-9]{64}$/);
}
function assertReceipt(p, r) {
    assert.equal(r.operationId, p.operationId);
    assert.equal(r.phase, "complete");
    assert.equal(r.mode, mode);
    assert.equal(r.coverage, "day-incomplete");
    assert.deepEqual(r.counts, { ...p.counts, added: 2 });
    assert.equal(r.omittedRegions, p.omittedRegions);
    assert.deepEqual(r.memberIds.toSorted(), p.exactMembers.map(m => m.memberId).sort());
}

test("a bound exact preview reviews only identified members, never the full day", async t => {
    const f = await fixture(t, { longRequest: true, priorNotice: true });
    await f.start();
    const review = ok(await f.post("preview", { ...f.scope, mode }));
    assertReview(f, review);
    assert.doesNotMatch(JSON.stringify(review), /Invented discarded reply/);
    assert.deepEqual(ids(await loadBoardState(f.context)), []);
});

for (const change of ["unrelated", "selected membership", "managed event", "repeated churn"]) test(`guarded prefix metadata revalidation: ${change}`, async t => {
    const f = await fixture(t, { large: change === "unrelated" });
    await f.start();
    const before = await loadBoardState(f.context);
    const writer = new DatabaseSync(f.dbPath);
    writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE activity_counter(n INTEGER); INSERT INTO activity_counter VALUES(0)");
    const bump = () => writer.exec("UPDATE activity_counter SET n=n+1");
    // The revalidation first reads the app's chat list once, unguarded, to join CLI chats; the guarded
    // selected read (an observed snapshot, then a fenced verification) follows it. Change the source there.
    const rosterReads = 1, guarded = rosterReads + 1;
    let readingHistory = false, checks = 0;
    const open = fs.open, prepare = DatabaseSync.prototype.prepare;
    const openHook = t.mock.method(fs, "open", function (file, ...args) {
        if (file === f.file && !readingHistory) { readingHistory = true; bump(); }
        return open.call(this, file, ...args);
    });
    syncBuiltinESMExports();
    t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
        const statement = prepare.call(this, sql);
        if (readingHistory && sql === "PRAGMA user_version") {
            const get = statement.get.bind(statement);
            statement.get = () => {
                const result = get();
                checks++;
                if (checks === guarded && change === "selected membership") {
                    writer.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(at(f.day, 0), f.sourceId);
                } else if (checks === guarded && change === "managed event") {
                    writer.prepare("DELETE FROM session_managed_mcp_event_display_names WHERE session_id=? AND event_id='start-known'").run(f.sourceId);
                } else if (checks === guarded || checks > guarded && change === "repeated churn") bump();
                return result;
            };
        }
        return statement;
    });
    try {
        const response = await f.post("preview", { ...f.scope, mode });
        // Churn that overlaps every guarded read is read again from scratch before it is refused.
        assert.equal(checks - rosterReads, change === "repeated churn" ? 2 * (SOURCE_CHANGE_RETRY_MS.length + 1) : 2,
            "One observed SQL snapshot and one fully fenced verification per guarded read");
        if (change === "unrelated") {
            const part = ok(response);
            assert.equal(part.phase, "reading");
            assert.ok(part.progress.remainingBytes > 0);
            assert.equal(part.exactMembers, undefined);
            const review = ok(await f.post("preview", { operationId: part.operationId, continuation: part.continuation, mode }));
            assertReview(f, review, 33);
            assert.equal(review.operationId, part.operationId);
            assert.equal(review.expiresAt, part.expiresAt);
        } else {
            assert.equal(response.status, 409);
            assert.equal(response.body.code, change === "repeated churn" ? "COLLECTION_SOURCE_CHANGED" : "RECOLLECTION_SELECTION_CHANGED");
            assert.equal(response.body.operationId, undefined);
            assert.equal(response.body.exactMembers, undefined);
        }
        assert.deepEqual(await loadBoardState(f.context), before);
    } finally { openHook.mock.restore(); syncBuiltinESMExports(); writer.close(); }
});

test("history compatibility: late recovery and ordinary collection agree on the same mixed-format originals", async t => {
    const f = await fixture(t, { denseHook: true, disjointTurns: true, causalHooks: true, longRequest: true, logicalOnly: true });
    const ordinaryContext = { dataDir: path.join(path.dirname(f.context.dataDir), "ordinary-store") };
    const ordinary = await createCollector(ordinaryContext, { timers: false });
    try {
        await ordinary.configure({ approved: true, enabled: false, appDbPath: f.dbPath,
            sessionRoot: path.dirname(path.dirname(f.file)), windowDays: 7, pollSeconds: 5 });
        let status;
        for (let i = 0; i < 16; i++) {
            status = await ordinary.collectNow();
            if (!status.metrics.backlogBytes) break;
        }
        assert.equal(status.metrics.backlogBytes, 0);
    } finally { await ordinary.close(); }

    // Ordinary collection had the mapping at first read. The original store
    // learned it after EOF and must not silently rewind or invent a result.
    const facts = state => state.evidence.filter(r => r.sourceSessionId === f.sourceId).flatMap(r =>
        r.toolCalls.map(c => [c.toolCallId, r.userPrompt.sourceEventId, r.userPrompt.authorship.actor, c.startEventId,
            c.completionEventId, c.reportedOutcome])).sort((a, b) => a[0].localeCompare(b[0]));
    const expected = [["call-known", "prompt-known", "user", "start-known", "end-known", "succeeded"],
        ["call-unknown", "prompt-unknown", "user", "start-unknown", "end-unknown", "unknown"]];
    const ordinaryFacts = facts(await loadBoardState(ordinaryContext));
    assert.deepEqual(ordinaryFacts.filter(row => ["call-known", "call-unknown"].includes(row[0])), expected);
    const unfinished = ordinaryFacts.find(row => row[0] === "call-unfinished");
    assert.deepEqual(unfinished?.slice(-2), [null, "unknown"]);

    await f.start();
    const before = await readFile(f.checkpoint);
    const saved = JSON.parse(before);
    assert.ok(!saved.events.some(e => e.id === "start-unknown"));
    assert.ok(!saved.events.some(e => e.id === "end-unknown"));
    assert.ok(saved.events.some(e => e.id === "answer-unknown" && e.data.wireToolRequestIds.includes("call-unknown")));
    const refreshed = ok(await f.api("/api/collection/now", {}));
    assert.equal(refreshed.metrics.lastBytesRead, 0);
    assert.deepEqual(refreshed.lastCheck.changes, { added: 0, updated: 0 });
    assert.deepEqual(await readFile(f.checkpoint), before);
    assert.deepEqual(facts(await loadBoardState(f.context)), []);
    const review = ok(await f.post("preview", { ...f.scope, mode }));
    assertReview(f, review);
    assert.deepEqual(facts(await loadBoardState(f.context)), []);
    const receipt = ok(await f.post("confirm", confirm(review)));
    await f.start();
    assert.deepEqual(ok(await f.post("status", receiptFor(review))), receipt);
    assert.deepEqual(facts(await loadBoardState(f.context)), expected);
    await appendFile(f.file, encode(chain(f.day, "following", 90, true, { literal: true })));
    ok(await f.api("/api/collection/now", {}));
    assert.deepEqual(facts(await loadBoardState(f.context)), [
        ["call-following", "prompt-following", "user", "start-following", "end-following", "succeeded"], ...expected,
    ]);
    assert.deepEqual(ok(await f.post("status", receiptFor(review))), receipt);
});

test("verified preview keeps the source, parent task, interaction and originating message distinct", async t => {
    for (const taskPrompt of ["explicit", "conflicting", "collision"]) await t.test(taskPrompt, async t => {
        const f = await fixture(t, { taskPrompt });
        await f.start();
        const before = await loadBoardState(f.context);
        const r = await f.post("preview", { ...f.scope, mode });
        if (taskPrompt !== "explicit") {
            assert.equal(r.status, 422);
            assert.equal(r.body.code, "EXACT_EVIDENCE_UNVERIFIED");
            assert.equal(r.body.operationId, undefined);
        } else {
            const p = ok(r);
            assertReview(f, p);
            assert.doesNotMatch(JSON.stringify(p), /parentAgentTaskId|interactionId|invented-model/);
        }
        assert.deepEqual(await loadBoardState(f.context), before);
    });
});

test("history compatibility: model input belongs to an interaction but cannot choose the call's owner", async t => {
    const reasons = { foreign: "not linked to the same prompt", undeclared: "unsupported role or template layout",
        private: "excluded by the privacy check", budget: "template fields exceed the individual-record limit" };
    for (const variant of ["linked", "competing", ...Object.keys(reasons)]) await t.test(variant, async t => {
        const f = await fixture(t, { taskPrompt: "template-" + variant });
        await f.start();
        const before = await loadBoardState(f.context), response = await f.post("preview", { ...f.scope, mode });
        if (Object.hasOwn(reasons, variant)) {
            assert.equal(response.status, 422);
            assert.equal(response.body.code, "EXACT_EVIDENCE_UNVERIFIED");
            assert.ok(response.body.error.includes(reasons[variant]), response.body.error);
            assert.doesNotMatch(response.body.error, /api_key|invented-template-secret|Invented model instructions/);
            assert.equal(response.body.operationId, undefined);
        } else {
            const review = ok(response);
            assert.deepEqual(review.exactMembers.map(m => [m.startedAt, m.outcome]).sort(), [
                ...(variant === "linked" ? [[at(f.day, 12), "succeeded"]] : []), [at(f.day, 22), "unknown"],
            ]);
            assert.doesNotMatch(JSON.stringify(review), /Invented model instructions|model-input|variables/);
        }
        assert.deepEqual(await loadBoardState(f.context), before);
    });
});

test("history compatibility: a later unfamiliar record cannot publish earlier proposals or leak source fields", async t => {
    for (const [label, type, reason] of [
        ["new family", "private-extension-example", /unsupported record type/],
        ["changed layout", "session.permissions_changed", /session\.permissions_changed.*unsupported/],
    ]) await t.test(label, async t => {
        const f = await fixture(t);
        await f.start();
        await appendFile(f.file, encode([event("private-event-example", type, at(f.day, 90),
            { mode: "assisted", privateFieldExample: "private-value-example" })]));
        ok(await f.api("/api/collection/now", {}));
        const before = await loadBoardState(f.context);
        const refusal = await f.post("preview", { ...f.scope, mode });
        assert.equal(refusal.status, 422);
        assert.equal(refusal.body.code, "EXACT_EVIDENCE_UNVERIFIED");
        assert.match(refusal.body.error, reason);
        assert.doesNotMatch(JSON.stringify(refusal.body), /private-extension-example|private-event-example|privateFieldExample|private-value-example/);
        assert.equal(refusal.body.operationId, undefined);
        assert.equal(refusal.body.exactMembers, undefined);
        assert.deepEqual(await loadBoardState(f.context), before);
    });
});

test("a missing mapped call joins the existing agent prompt without rewriting it", async t => {
    const f = await fixture(t, { causalHooks: true, anchored: true });
    await f.start();
    const [prior] = (await loadBoardState(f.context)).evidence;
    assert.equal(prior.userPrompt.authorship.actor, "agent");
    const p = ok(await f.post("preview", { ...f.scope, mode }));
    assert.ok(p.exactMembers.some(m => m.startedAt === at(f.day, 12)));
    assert.deepEqual(ids(await loadBoardState(f.context)), ["call-prior"]);
    const receipt = ok(await f.post("confirm", confirm(p)));
    await f.start();
    assert.deepEqual(ok(await f.post("status", receiptFor(p))), receipt);
    const parent = (await loadBoardState(f.context)).evidence.find(row => row.scenarioId === prior.scenarioId);
    assert.deepEqual(parent.userPrompt, prior.userPrompt);
    assert.deepEqual(parent.toolCalls.find(c => c.toolCallId === "call-prior"), prior.toolCalls[0]);
    assert.equal(parent.toolCalls.find(c => c.toolCallId === "call-known")?.completionEventId, "end-known");
});

test("the reviewed subset and original receipts survive ordinary incremental collection and restart", async t => {
    const f = await fixture(t, { preservation: true, disjointTurns: true, causalHooks: true });
    await f.start();
    // A real, older strict receipt must not acquire the new mode or its membership.
    await appendFile(f.otherFile, encode(chain(f.day, "earlier", 5, true, { literal: true })));
    const strict = ok(await f.post("preview", { ...f.scope, sourceSessionIds: [f.otherId] }));
    assert.equal(strict.counts.newRecords, 1);
    const oldReceipt = ok(await f.post("confirm", { operationId: strict.operationId, confirmed: true }));
    assert.equal(oldReceipt.mode, undefined);
    const before = await loadBoardState(f.context);
    assert.deepEqual(ids(before), ["call-earlier"]);
    assert.ok(before.deletion.identities.length);
    const protectedPaths = [f.config, f.dbPath, ...f.frozenFiles];
    const bytes = files => Promise.all(files.map(file => readFile(file)));
    const preserved = await bytes(protectedPaths), cursors = await bytes([f.indexFile, f.checkpoint]), original = await readFile(f.file);
    const p = ok(await f.post("preview", { ...f.scope, mode }));
    assertReview(f, p);
    assert.deepEqual(await loadBoardState(f.context), before);
    const r = ok(await f.post("confirm", confirm(p)));
    assertReceipt(p, r);
    const exactCalls = state => state.evidence.flatMap(row => row.toolCalls).filter(c => c.recollection?.operationId === p.operationId)
        .sort((a, b) => a.toolCallId.localeCompare(b.toolCallId));
    const committedCalls = exactCalls(await loadBoardState(f.context));
    const stored = async added => {
        const state = await loadBoardState(f.context);
        const expected = ["call-earlier", "call-known", "call-unknown", ...added].sort();
        assert.deepEqual(ids(state), expected);
        const visible = ok(await f.api("/api/state")).scenarios;
        assert.deepEqual(visible.flatMap(row => row.toolCalls.map(c => c.toolCallId)).sort(), expected);
        assert.deepEqual(exactCalls(state), committedCalls, "The original qualified stored calls are not reprojected or downgraded");
        const reviewed = state.evidence.flatMap(row => row.toolCalls.filter(c => c.recollection?.operationId === p.operationId)
            .map(c => [row.sourceSessionId, row.userPrompt.sourceEventId, c.toolCallId, c.startEventId, c.completionEventId, c.reportedOutcome]));
        assert.deepEqual(reviewed.sort(), [
            [f.sourceId, "prompt-known", "call-known", "start-known", "end-known", "succeeded"],
            [f.sourceId, "prompt-unknown", "call-unknown", "start-unknown", "end-unknown", "unknown"],
        ]);
        assert.deepEqual(state.deletion, before.deletion);
        assert.deepEqual(state.exports, before.exports);
        assert.deepEqual(state.recollection.operations[strict.operationId], before.recollection.operations[strict.operationId]);
        assert.deepEqual(Object.keys(state.recollection.operations).sort(), [p.operationId, strict.operationId].sort());
        assert.deepEqual(await bytes(protectedPaths), preserved);
    };
    await stored([]);
    assert.deepEqual((await loadBoardState(f.context)).importCoverage, before.importCoverage,
        "Adding individual records is not a new whole-day coverage assessment");
    assert.deepEqual(await bytes([f.indexFile, f.checkpoint]), cursors);
    assert.deepEqual(await readFile(f.file), original);

    await appendFile(f.file, encode(chain(f.day, "incremental", 60, true, { literal: true })));
    ok(await f.api("/api/collection/now", {}));
    const next = await readFile(f.checkpoint);
    assert.notDeepEqual(next, cursors[1]);
    assert.equal(JSON.parse(next).cursor.offset, (await stat(f.file)).size);
    await stored(["call-incremental"]);
    assert.deepEqual(ok(await f.post("status", receiptFor(p))), r);
    // New port, new access owner, feature OFF and no selected source file: only a
    // receipt read may succeed. A fresh preview/implicit rescan cannot explain it.
    await f.start({});
    await rename(f.file, f.file + ".away");
    assert.equal((await f.post("status", { operationId: p.operationId })).status, 403);
    assert.deepEqual(ok(await f.post("status", receiptFor(p))), r);
    assert.deepEqual(ok(await f.post("status", receiptFor(strict))), oldReceipt);
    await stored(["call-incremental"]);
    await rename(f.file + ".away", f.file);
    await appendFile(f.file, encode(chain(f.day, "after-restart", 70, true, { literal: true })));
    ok(await f.api("/api/collection/now", {}));
    assert.equal(JSON.parse(await readFile(f.checkpoint)).cursor.offset, (await stat(f.file)).size);
    await stored(["call-incremental", "call-after-restart"]);
    assert.deepEqual(ok(await f.post("status", receiptFor(p))), r);
});

test("the server option is the only gate; mode, owner and scope cannot be supplied by another decision", async t => {
    const f = await fixture(t);
    await f.start({});
    assert.notEqual(ok(await f.post("sources", {})).exactRecordsAvailable, true);
    assert.equal((await f.post("preview", { ...f.scope, mode })).status, 403);
    assert.equal((await f.post("preview", { ...f.scope, exactRecords: true, mode })).status, 422);
    await f.start();
    assert.equal(ok(await f.post("sources", {})).exactRecordsAvailable, true);
    for (const extra of [{ restorePrompts: true }, { correctExisting: true }, { to: new Date().toISOString().slice(0, 10) },
        { sourceSessionIds: [f.sourceId, randomUUID()] }, { exactMembers: [] }]) {
        assert.equal((await f.post("preview", { ...f.scope, mode, ...extra })).status, 422);
    }
    const strict = ok(await f.post("preview", f.scope));
    assert.equal(strict.mode, undefined);
    assert.equal(strict.exactMembers, undefined);
    assert.equal((await f.post("confirm", confirm(strict))).status, 409);
    const p = ok(await f.post("preview", { ...f.scope, mode }));
    assertReview(f, p);
    const other = ok(await f.api("/api/session", {}, null)).capability;
    for (const [input, status, owner] of [
        [confirm(p), 409, other], [{ ...confirm(p), confirmed: false }, 422],
        [{ ...confirm(p), memberIds: [] }, 422], [{ operationId: p.operationId, confirmed: true }, 409],
    ]) assert.equal((await f.post("confirm", input, owner)).status, status);
    assert.equal(ok(await f.post("status", receiptFor(p))).phase, "not-started");
    assert.deepEqual(ids(await loadBoardState(f.context)), []);
});

for (const change of ["cancel", "expiry", "new preview", "replaced file", "replaced database", "changed mapping", "appended bytes", "restart"])
    test(`exact confirmation cannot publish after ${change}`, async t => {
        const f = await fixture(t);
        let clock = Date.now();
        if (change === "expiry") t.mock.method(Date, "now", () => clock);
        await f.start();
        const p = ok(await f.post("preview", { ...f.scope, mode }));
        assertReview(f, p);
        switch (change) {
            case "cancel": ok(await f.post("cancel", { operationId: p.operationId })); break;
            case "expiry": clock = Date.parse(p.expiresAt) + 1; break;
            case "new preview": {
                const other = new Date(Date.parse(at(f.day, 0)) + 86400000).toISOString().slice(0, 10);
                const changed = ok(await f.post("preview", { ...f.scope, mode, from: other, to: other }));
                assert.notEqual(changed.operationId, p.operationId);
                assert.equal(changed.coverage, "day-incomplete");
                assert.deepEqual(changed.exactMembers, []);
                break;
            }
            case "changed mapping":
                f.edit(db => db.prepare("DELETE FROM session_managed_mcp_event_display_names WHERE session_id=? AND event_id=?")
                    .run(f.sourceId, "start-known")); break;
            case "appended bytes": await appendFile(f.file, encode(chain(f.day, "late", 50, true))); break;
            case "restart": await f.start(); break;
            default: {
                const original = change === "replaced file" ? f.file : f.dbPath;
                await copyFile(original, original + ".new");
                await rename(original + ".new", original);
            }
        }
        assert.equal((await f.post("confirm", confirm(p))).status, 409);
        assert.equal(ok(await f.post("status", receiptFor(p))).phase, "not-started");
        assert.deepEqual(ids(await loadBoardState(f.context)), []);
    });

test("sign-out revokes the exact review and sign-in does not replay it; Pause grants no new review", async t => {
    const f = await fixture(t);
    await f.start();
    const p = ok(await f.post("preview", { ...f.scope, mode }));
    const wire = async action => ok(await f.api("/api/access/command", { schemaVersion: 1, action, operationId: randomUUID(),
        generation: ok(await f.api("/api/access/status")).generation }));
    await wire("wire-sign-out");
    for (const [action, input] of [["preview", { ...f.scope, mode }], ["confirm", confirm(p)], ["status", receiptFor(p)]]) {
        assert.equal((await f.post(action, input)).status, 403);
    }
    await wire("wire-sign-in");
    assert.equal((await f.post("confirm", confirm(p))).status, 409);
    assert.equal(ok(await f.post("status", receiptFor(p))).phase, "not-started");
    const next = ok(await f.post("preview", { ...f.scope, mode }));
    const current = ok(await f.api("/api/collection/status", {}));
    ok(await f.api("/api/collection/enabled", { enabled: false, expectedConfigVersion: current.configVersion }));
    for (const [action, input] of [["preview", { ...f.scope, mode }], ["confirm", confirm(next)]]) {
        const r = await f.post(action, input);
        assert.ok([403, 409].includes(r.status), JSON.stringify(r));
    }
    assert.equal(ok(await f.post("status", receiptFor(next))).phase, "not-started");
    assert.deepEqual(ids(await loadBoardState(f.context)), []);
});

test("a raw oversized region does not become an omitted hook or a verified empty day", async t => {
    const f = await fixture(t, { opaque: true });
    await f.start();
    const p = await f.post("preview", { ...f.scope, mode });
    assert.equal(p.status, 422, p.body.error);
    assert.equal(p.body.counts, undefined);
    assert.equal(p.body.exactMembers, undefined);
    assert.equal(p.body.operationId, undefined);
    assert.deepEqual(ids(await loadBoardState(f.context)), []);
});

test("the entire exact decision expires when an originating prompt, but neither reviewed call, leaves the approved window", async t => {
    const f = await fixture(t);
    const windowMs = 7 * 86400000;
    let clock = Date.parse(at(f.day, 9)) + windowMs;
    t.mock.method(Date, "now", () => clock);
    await f.start();
    const p = ok(await f.post("preview", { ...f.scope, mode }));
    assertReview(f, p);
    assert.equal(p.scope.since, at(f.day, 9));
    clock += 2; // The first prompt is at +10ms and its call begins at +12ms.
    assert.ok(p.exactMembers.every(m => Date.parse(m.startedAt) >= clock - windowMs));
    const refusal = await f.post("confirm", confirm(p));
    assert.equal(refusal.status, 409);
    assert.deepEqual(refusal.body.recollection, { operationId: p.operationId, outcome: "not-saved" });
    assert.equal(ok(await f.post("status", receiptFor(p))).phase, "not-started");
    const state = await loadBoardState(f.context);
    assert.deepEqual(ids(state), []);
    assert.equal(state.recollection?.operations?.[p.operationId], undefined);
});

test("a multi-step exact preview and separate verification stay bound until the last write", async t => {
    const f = await fixture(t, { large: true });
    const size = (await stat(f.file)).size;
    assert.ok(size > TAIL_LIMITS.cycleBytes && size < TAIL_LIMITS.initialFileBytes);
    await f.start();
    const part = ok(await f.post("preview", { ...f.scope, mode }));
    const step = data => ({ operationId: data.operationId, continuation: data.continuation });
    function checkPart(data, phase) {
        assert.equal(data.operationId, part.operationId);
        assert.equal(data.expiresAt, part.expiresAt);
        assert.equal(data.phase, phase);
        assert.equal(data.mode, mode);
        assert.equal(data.coverage, "day-incomplete");
        assert.equal(data.counts, undefined);
        assert.equal(data.exactMembers, undefined);
        assert.ok(data.progress.bytesRead > 0 && data.progress.bytesRead <= TAIL_LIMITS.cycleBytes);
        assert.ok(data.progress.remainingBytes > 0);
    }
    checkPart(part, "reading");
    assert.equal((await f.post("preview", step(part))).status, 409, "Dropping the mode cannot resume an exact read");
    assert.equal((await f.post("confirm", confirm(part))).status, 409, "A prefix is not a review");
    const p = ok(await f.post("preview", { ...step(part), mode }));
    assert.equal(p.operationId, part.operationId);
    assert.equal(p.expiresAt, part.expiresAt);
    assertReview(f, p, 33);
    assert.ok(p.progress.bytesRead > 0 && p.progress.bytesRead <= TAIL_LIMITS.cycleBytes);
    assert.equal(p.progress.totalBytesRead, part.progress.bytesRead + p.progress.bytesRead);
    assert.ok(p.progress.totalBytesRead >= size && p.progress.totalBytesRead <= 2 * TAIL_LIMITS.cycleBytes);
    assert.equal(ok(await f.post("status", receiptFor(p))).phase, "not-started");
    const verifying = ok(await f.post("confirm", confirm(p)));
    checkPart(verifying, "verifying");
    assert.equal(ok(await f.post("status", receiptFor(p))).phase, "verification-incomplete");
    const before = await loadBoardState(f.context);
    assert.deepEqual(ids(before), []);
    assert.equal(before.recollection?.operations?.[p.operationId], undefined);
    assert.equal((await f.post("confirm", step(verifying))).status, 409);
    const r = ok(await f.post("confirm", { ...step(verifying), mode }));
    assertReceipt(p, r);
    assert.deepEqual(ok(await f.post("status", receiptFor(p))), r);
    assert.deepEqual(ids(await loadBoardState(f.context)), ["call-known", "call-unknown"]);
});

test("the normal panel reports a proved exact refusal without offering to check an uncertain result", async t => {
    const f = await fixture(t);
    await f.start({ exactRecords: true, frontend: "bundled" });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ reducedMotion: "reduce", timezoneId: "UTC" });
        const origin = new URL(f.url).origin;
        await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.goto(f.url);
        await page.locator("#workspace[aria-busy=false]").waitFor();
        await navigateMain(page, "settings"); await navigateSettings(page, "data");
        await page.locator("#recollectActivity").click();
        await selectActivityOption(page, "recollectOperation", mode);
        await page.locator("#recollectLoadSources").click();
        await expect(page.locator("#recollectOperation")).toHaveValue(mode);
        await expect(page.locator("#recollectFrom")).toHaveAccessibleName("Day");
        await expect(page.locator("#recollectTo")).toBeHidden();
        await page.locator(`#recollectSources input[value="${f.sourceId}"]`).check();
        await page.locator("#recollectFrom").fill(f.day);
        const previewed = page.waitForResponse(r => r.url() === `${origin}/api/recollection/preview`);
        await page.locator("#recollectPreview").click();
        const preview = await (await previewed).json();
        assertReview(f, preview);
        // Pause only after the gesture, before its request arrives at the real controller.
        await page.route("**/api/recollection/confirm", async route => {
            const config = ok(await f.api("/api/collection/status", {}));
            ok(await f.api("/api/collection/enabled", { enabled: false, expectedConfigVersion: config.configVersion }));
            await route.continue();
        }, { times: 1 });
        const confirmed = page.waitForResponse(r => r.url() === `${origin}/api/recollection/confirm`);
        await page.locator("#recollectConfirm").click();
        const res = await confirmed, body = await res.json();
        assert.equal(res.status(), 409);
        assert.equal(body.code, "RECOLLECTION_NOT_QUALIFIED");
        assert.deepEqual(body.recollection, { operationId: preview.operationId, outcome: "not-saved" });
        await expect(page.locator("#recollectStatus")).toContainText("Nothing was saved.", { timeout: 1500 });
        await expect(page.locator("#recollectCheck")).toBeHidden();
        assert.equal(ok(await f.post("status", receiptFor(preview))).phase, "not-started");
        assert.deepEqual(ids(await loadBoardState(f.context)), []);
    } finally { await browser.close(); }
});

for (const causalHooks of [false, true]) test(`the normal panel recovers a lost confirmation without replay: ${causalHooks ? "hook-linked" : "direct"} completion`, async t => {
    const f = await fixture(t, { disjointTurns: true, causalHooks });
    await f.start({ exactRecords: true, frontend: "bundled" });
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ reducedMotion: "reduce", timezoneId: "UTC" });
        page.setDefaultTimeout(7000);
        const origin = new URL(f.url).origin, sent = [];
        await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        page.on("request", r => {
            const name = new URL(r.url()).pathname.match(/^\/api\/recollection\/(\w+)$/)?.[1];
            if (name) sent.push([name, r.postDataJSON()]);
        });
        const action = async (control, name, status = 200) => {
            const [r] = await Promise.all([page.waitForResponse(r => r.url() === `${origin}/api/recollection/${name}`),
                page.locator(control).click()]);
            const body = await r.json();
            assert.equal(r.status(), status, body.error);
            return body;
        };
        const open = async () => {
            await page.locator("#workspace[aria-busy=false]").waitFor();
            await navigateMain(page, "settings"); await navigateSettings(page, "data");
            await page.locator("#recollectActivity").click();
        };
        await page.goto(f.url);
        await open();
        const operation = page.locator("#recollectOperation");
        await expect(operation).toHaveValue("strict");
        assert.deepEqual(sent, [], "Opening the chooser does not read the approved source");
        await action("#recollectLoadSources", "sources");
        await page.locator(`#recollectSources input[value="${f.sourceId}"]`).check();
        await page.locator("#recollectFrom").fill(f.day);
        await page.locator("#recollectTo").fill(f.day);
        const strict = await action("#recollectPreview", "preview");
        assert.equal(strict.mode, undefined);
        assert.equal(Object.hasOwn(sent.find(([name]) => name === "preview")[1], "mode"), false);
        await action("#recollectChange", "cancel");
        await selectActivityOption(page, "recollectOperation", mode);
        const otherDay = new Date(Date.parse(at(f.day, 0)) + 86400000).toISOString().slice(0, 10);
        await page.locator("#recollectFrom").fill(otherDay);
        const empty = await action("#recollectPreview", "preview", causalHooks ? 422 : 200);
        if (causalHooks) {
            // The start on the other day cannot authorize inspecting its causal arguments.
            assert.equal(empty.code, "EXACT_EVIDENCE_UNVERIFIED");
            await expect(page.locator("#recollectConfirm")).toBeHidden();
        } else {
            assert.deepEqual(empty.exactMembers, []);
            await expect(page.locator("#recollectExactCounts")).toContainText(/day coverage is incomplete/i);
            await expect(page.locator("#recollectStatus")).toContainText(/does not establish that no calls are missing/i);
            await expect(page.locator("#recollectConfirm")).toBeDisabled();
            await action("#recollectChange", "cancel");
        }
        await page.locator("#recollectFrom").fill(f.day);
        const p = await action("#recollectPreview", "preview");
        assertReview(f, p);
        assert.notEqual(p.operationId, empty.operationId);
        await expect(page.locator("#recollectConfirm")).toHaveText(/add 2 verified calls/i);
        const list = page.locator("#recollectExactMembers li");
        await expect(list).toHaveCount(2);
        for (const m of p.exactMembers) {
            const row = list.filter({ hasText: m.memberId });
            await expect(row).toContainText(m.tool);
            await expect(row).toContainText(m.outcome);
        }
        let committed;
        await page.route("**/api/recollection/confirm", async route => {
            const res = await route.fetch();
            committed = { status: res.status(), body: await res.json() };
            await route.abort("failed"); // The actual server reply is lost only on its way back to the panel.
        });
        await page.locator("#recollectConfirm").click();
        await expect(page.locator("#recollectCheck")).toBeVisible();
        assertReceipt(p, ok(committed));
        await page.reload(); await open();
        await expect(page.locator("#recollectConfirm")).toBeHidden();
        const recovered = await action("#recollectCheck", "status");
        assert.deepEqual(recovered, committed.body);
        await expect(page.locator("#recollectExactCounts")).toBeVisible();
        await expect(page.locator("#recollectExactCounts")).toContainText(/2 added/i);
        await expect(page.locator("#recollectExactCounts")).toContainText(/day coverage is incomplete/i);
        for (const id of recovered.memberIds) await expect(list.filter({ hasText: id })).toBeVisible();
        assert.deepEqual(sent.filter(([name]) => name === "confirm"), [["confirm", confirm(p)]]);
        assert.deepEqual(sent.filter(([name]) => name === "status"), [["status", receiptFor(p)]]);
        assert.deepEqual(sent.filter(([name]) => name === "cancel").map(([, req]) => req.operationId),
            [strict.operationId, ...(causalHooks ? [] : [empty.operationId])]);
        assert.deepEqual(ids(await loadBoardState(f.context)), ["call-known", "call-unknown"]);
    } finally { await browser.close(); }
});

test("the normal CLI exposes a strict-first operation chooser only by explicit opt-in", { timeout: 90000 }, async t => {
    const f = await fixture(t), root = path.dirname(f.context.dataDir);
    const browser = await chromium.launch();
    try {
        for (const enabled of [false, true, false]) {
            const child = fork(new URL("../../scripts/start.mjs", import.meta.url),
                ["--development-frontend", "react", "--port", "0", ...(enabled ? ["--verified-record-recovery"] : [])],
                { silent: true, execArgv: [], env: { ...process.env, COPILOT_HOME: root, GH_CONFIG_DIR: path.join(root, "no-profile"),
                    WORKIQ_EVIDENCE_DATA_DIR: f.context.dataDir, LOCALAPPDATA: root } });
            const exited = once(child, "exit");
            let timer, context;
            try {
                context = await browser.newContext();
                const url = await new Promise((resolve, reject) => {
                    let output = "";
                    child.stdout.on("data", bytes => {
                        output += bytes;
                        const ready = /WIRE ready at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output);
                        if (ready) resolve(ready[1]);
                    });
                    child.once("error", reject);
                    child.once("exit", () => reject(new Error("Normal WIRE startup exited before ready")));
                    timer = setTimeout(() => reject(new Error("Normal WIRE startup timed out")), 15000);
                });
                const origin = new URL(url).origin, calls = [], page = await context.newPage();
                await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
                page.on("request", r => {
                    const match = new URL(r.url()).pathname.match(/^\/api\/recollection\/(\w+)$/);
                    if (match) calls.push(match[1]);
                });
                const status = page.waitForResponse(r => r.url() === origin + "/api/collection/status");
                await page.goto(url + "settings?section=privacy&setting=recollect-activity");
                const col = await (await status).json();
                assert.equal(col.recollection.mode, "new-only");
                assert.equal(col.recollection.exactRecordsAvailable === true, enabled);
                await page.locator("#recollectActivity").click();
                await expect(page.locator("#recollectOperation")).toHaveValue("strict");
                if (enabled) {
                    await expect(page.locator("#recollectOperationChoice")).toBeVisible();
                    await expect(page.locator("#recollectLoadSources")).toBeVisible();
                    await expect(page.locator("#recollectScopeFields")).toBeHidden();
                    await selectActivityOption(page, "recollectOperation", mode);
                    await page.locator("#recollectClose").click();
                    await page.locator("#recollectActivity").click();
                    await expect(page.locator("#recollectOperation")).toHaveValue("strict");
                    assert.deepEqual(calls, []);
                } else {
                    await expect(page.locator(`#recollectSources input[value="${f.sourceId}"]`)).toBeVisible();
                    await expect(page.locator("#recollectOperationChoice")).toBeHidden();
                    assert.deepEqual(calls, ["sources"]);
                }
            } finally {
                clearTimeout(timer);
                await context?.close();
                if (child.connected) child.disconnect();
                const killTimer = setTimeout(() => child.kill(), 10000);
                try { assert.equal((await exited)[0], 0); } finally { clearTimeout(killTimer); }
            }
        }
    } finally { await browser.close(); }
});
