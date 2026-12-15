import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, writeFile, appendFile, readFile, readdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { discoverSources, validateSourcePaths } from "../../lib/source-discovery.mjs";
import { createCollector, contextAfter } from "../../lib/collector.mjs";
import { SOURCE_CHANGE_RETRY_MS } from "../../lib/source-reader.mjs";
import { SOURCE_CHANGE_SETTLE_MS } from "../../lib/collection-status.mjs";
import { loadBoardState, mergeEvidenceWithState, replaceEvidence, updateBoardState } from "../../lib/store.mjs";
import { buildActivityAnalytics, buildRequestActivity } from "../../lib/activity-analytics.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { createHash } from "node:crypto";
import { buildReportFacts } from "../../lib/assessment-read-model.mjs";
import { extractScenarios } from "../../lib/history.mjs";
import { metadata174Schema } from "./copilot-metadata-fixture.mjs";
import { createProfileSource } from "./source-profile-fixture.mjs";
import { interactionModelFact } from "../../lib/interaction-model.mjs";
import { evaluationRecordFingerprint } from "../../lib/evaluation-fingerprint.mjs";
import { buildSanitizedRecord, createExportController } from "../../lib/export.mjs";
import { eventIdentity } from "../../lib/deletion-identities.mjs";
import { BACKFILL_DIRECTORY, validateBackfillCheckpoint } from "../../lib/collector-backfill.mjs";
import { TAIL_LIMITS, contextFits } from "../../lib/collector-io.mjs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { appendFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { createRecollectionController } from "../../lib/recollection.mjs";
import { createUsageRecordCountController } from "../../lib/usage-record-counting.mjs";
import { utimes } from "node:fs/promises";
import { currentStatePayload, startServer } from "../../lib/server.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { createUsageReading } from "../../web/usage-reading.mjs";
import { firstUsageDays } from "../../lib/interaction-usage.mjs";
import { promptAuthorship } from "../../lib/prompt-authorship.mjs";
import { time } from "../../lib/time.mjs";

// Invented app metadata and events, isolated from the user's installation.
test("source path rejection is explicit for nonstrings, relative paths and wrong basenames", () => {
    const good = { appDbPath: path.resolve("invented", "data.db"), sessionRoot: path.resolve("invented", "session-state") };
    assert.doesNotThrow(() => validateSourcePaths(good));
    for (const value of [null, undefined, 42, true, {}, [], "", "relative", path.resolve("invented", "wrong-name")]) {
        for (const key of ["appDbPath", "sessionRoot"]) {
            assert.throws(() => validateSourcePaths({ ...good, [key]: value }),
                error => error.status === 422 && error.code === "source_paths_invalid");
        }
    }
});

async function installation(t, { metadata174 = false, profile = false } = {}) {
    const root = await mkdtemp(path.join(os.tmpdir(), "workiq-dynamic-synthetic-"));
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    await mkdir(config.sessionRoot);
    const db = profile ? (await createProfileSource(root)).db : new DatabaseSync(config.appDbPath);
    if (!profile) db.exec(metadata174 ? metadata174Schema : `PRAGMA user_version=156;
        CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT);
        CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT);
        CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);`);
    const cleanup = [];
    t.after(async () => { for (const close of cleanup) await close(); db.close(); await rm(root, { recursive: true, force: true }); });
    function session({ archived = null, location = "local" } = {}) {
        const id = randomUUID();
        db.prepare("INSERT INTO sessions(id,title,session_type,archived_at,execution_location) VALUES(?,?,?,?,?)").run(id, "Synthetic request", "chat", archived, location);
        return id;
    }
    return { root, config, db, session, cleanup, context: { dataDir: path.join(root, "private") } };
}

test("synthetic: fresh approved app enumeration pages past 500 and uses authoritative archive/host mappings", async (t) => {
    const app = await installation(t);
    for (let n = 0; n < 510; n++) app.session();
    const archived = app.session({ archived: "2026-10-01" });
    const cloud = app.session({ location: "cloud" });
    const mapped = app.session();
    const workspace = randomUUID(), project = randomUUID();
    app.db.prepare("INSERT INTO projects VALUES(?,?)").run(project, "Synthetic project");
    app.db.prepare("INSERT INTO workspaces VALUES(?,?,?,?,?,?,?)").run(workspace, mapped, project, "Synthetic workspace", null, "local", "folder");
    const discovered = await discoverSources(app.config);
    assert.equal(discovered.counts.sessions, 513);
    assert.equal(discovered.counts.eligible, 511);
    assert.ok(discovered.counts.pages > 2);
    assert.equal(discovered.roster.find(r => r.sessionId === archived).disposition, "archived");
    assert.equal(discovered.roster.find(r => r.sessionId === cloud).disposition, "nonlocal-not-read");
    assert.equal(discovered.roster.find(r => r.sessionId === mapped).appId, workspace);
    assert.equal(discovered.roster.find(r => r.sessionId === mapped).projectId, project);
});

test("an app with more chats than the bounded list keeps every active chat and hides archived activity past it", async t => {
    const app = await installation(t), insert = app.db.prepare("INSERT INTO sessions(id,title,session_type,archived_at,execution_location) VALUES(?,?,?,?,?)");
    const { maxSessions } = (await import("../../lib/source-metadata.mjs")).DISCOVERY_LIMITS;
    app.db.exec("BEGIN");
    for (let n = 0; n < maxSessions + 3; n++) insert.run(randomUUID().replace(/^./, "0"), "Archived request", "chat", "2026-10-01T00:00:00Z", "local");
    // The active chats sort last by ID, as a random quarter of new chats do: a list taken in ID order left them out.
    const active = [1, 2, 3].map(n => `ffffffff-0000-4000-8000-00000000000${n}`);
    for (const id of active) insert.run(id, "Active request", "chat", null, "local");
    const archivedLate = "fffffff0-0000-4000-8000-000000000001";
    insert.run(archivedLate, "Archived late request", "chat", "2026-12-03T00:00:00Z", "local");
    app.db.exec("COMMIT");
    const discovered = await discoverSources(app.config);
    assert.equal(discovered.counts.sessions, maxSessions + 7);
    assert.deepEqual(active.map(id => discovered.roster.find(row => row.sessionId === id)?.eligible), [true, true, true]);
    assert.equal(discovered.counts.skippedByLimit, 7);
    assert.equal(discovered.archivedBeyondLimit.length, 7);
    assert.ok(discovered.archivedBeyondLimit.includes(archivedLate));
    const { collectionCoverage } = await import("../../lib/collector.mjs");
    const record = { scenarioId: "archived-late-call", sourceSessionId: archivedLate, sourceHost: "copilot-app", workloadKind: "recorded-history", toolCalls: [] };
    const coverage = collectionCoverage(discovered, {}, [record], "2026-01-01T00:00:00Z", new Date().toISOString(), null);
    assert.deepEqual(coverage.dynamic.archivedBeyondLimit, [archivedLate], "Only archived chats WIRE holds activity from are kept.");
    const state = { evidence: [record], cards: { [record.scenarioId]: { workflowState: "captured", updatedAt: null, history: [] } },
        importCoverage: coverage, chatVisibility: { archived: false, deleted: false } };
    assert.deepEqual(mergeEvidenceWithState(state), [], "Archived chats are off, so its activity isn't counted.");
    state.chatVisibility.archived = true;
    assert.equal(mergeEvidenceWithState(state)[0]?.chatState, "archived");
});
const event = (type, data, id = randomUUID()) => ({ id, type, timestamp: new Date().toISOString(), data });
async function logFor(app, id, events = []) {
    const file = path.join(app.config.sessionRoot, id, "events.jsonl");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, [event("session.start", { sessionId: id, version: 1 }), ...events].map(e => JSON.stringify(e) + "\n").join(""));
    return file;
}
const call = (id = "synthetic-call") => event("tool.execution_start", {
    toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch",
    toolCallId: id, arguments: { entityUrls: ["/me/messages"] },
});

const managedSchema = `CREATE TABLE session_managed_mcp_event_display_names(
    session_id TEXT NOT NULL,event_id TEXT NOT NULL,display_name TEXT NOT NULL,
    PRIMARY KEY(session_id,event_id));`;

for (const mode of ["verified", "stale", "revoked"]) test(`owner-only single chat count inspection: ${mode}`, async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("invented-lookup");
    const { createCopilotRuntimeAccess } = await import("../../lib/runtime-access.mjs");
    const { startServer } = await import("../../lib/server.mjs"), { createExportController } = await import("../../lib/export.mjs");
    const { completionReferenceStore, referencedCheckpoint, referenceCheckpointEvent } = await import("../../lib/checkpoint-references.mjs");
    const { sourceHost } = await import("../../lib/source-host.mjs"), { readSourceMetadata } = await import("../../lib/source-reader.mjs");
    const h = value => createHash("sha256").update(value).digest("hex");
    const run = randomUUID(), msg = randomUUID(), turnId = "invented-turn", model = "example", apiCallId = randomUUID();
    const prompt = event("user.message", { content: "Inspect this invented timeout only.", interactionId: run, messageId: msg, delivery: "idle" });
    const data = { model, turnId, originatingMessageId: msg, interactionId: run };
    const reply = event("assistant.message", { ...data, apiCallId, toolRequests: [{ toolCallId: start.data.toolCallId }] });
    const charge = (key, n) => event("session.usage_record", { usage: { model, interactionId: run, apiCallId: key, inputTokens: n, outputTokens: 7 } });
    const firstCharge = charge(apiCallId, 73);
    start.data.turnId = turnId;
    const journal = await logFor(app, id, [prompt, reply, start, event("tool.execution_complete", { success: false, toolCallId: start.data.toolCallId,
        result: { structuredContent: { results: [] } }, error: { code: "Timeout", message: "Invented private tool error." } }), firstCharge, charge("second", 11),
        event("assistant.message", { ...data, apiCallId: "second", phase: "final_answer", toolRequests: [] }), event("assistant.turn_end", { turnId }),
        event("user.message", { content: "Separate invented note.", interactionId: randomUUID(), messageId: randomUUID(), delivery: "queued" })]
        .map((e, n) => ({ ...e, timestamp: new Date(Date.now() - 15000 + n * 100).toISOString() })));
    const collected = await createCollector(app.context, { timers: false });
    try {
        await collected.configure({ ...app.config, enabled: true, approved: true, windowDays: 30, pollSeconds: 5 });
        await collected.collectNow();
        await replaceEvidence(app.context, records => ({ records: records.map(({ usageCalls, ...record }) => {
            assert.deepEqual(usageCalls.map(c => c.tokens.input + c.tokens.output), [80, 18]); return record;
        }) }));
    } finally { await collected.close(); }
    const state = await loadBoardState(app.context, { readOnly: true }), folder = path.join(app.context.dataDir, "collector");
    const indexFile = path.join(folder, "index.json"), index = JSON.parse(await readFile(indexFile));
    Object.assign(index, { schemaVersion: 4, completionReferenceVersion: 1, completionReferenceStore: completionReferenceStore(state, app.context.dataDir),
        completionReferenceSources: [{ fingerprint: index.fingerprint, sourceSessionId: id }] });
    const savedFile = path.join(folder, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(savedFile));
    assert.ok(checkpoint.events.some(e => e.id === firstCharge.id));
    checkpoint.events = checkpoint.events.filter(e => e.id !== firstCharge.id);
    await writeFile(indexFile, JSON.stringify(index));
    await writeFile(savedFile, JSON.stringify(referencedCheckpoint(referenceCheckpointEvent(checkpoint, state.evidence[0].toolCalls[0].completionEventId), index, id)));
    const pins = async () => {
        const entries = await readdir(app.context.dataDir, { recursive: true, withFileTypes: true });
        const files = entries.filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)).sort();
        return Promise.all([journal, ...files].map(async p => [p, h(await readFile(p))]));
    };
    const key = h(randomUUID()), scenarioId = `history-${id}-${prompt.id}`;
    const profile = await readSourceMetadata(sourceHost(app.config), { profileOnly: true });
    const grant = { scenarioId, keyHash: h(key), storeRef: index.completionReferenceStore, sourceFingerprint: index.fingerprint, revision: state.revision - Number(mode === "stale"),
        expiresAt: Date.now() + 120000, accountHash: h(JSON.stringify([profile.sourceIdentity, profile.account.host, profile.account.id, profile.account.login.toLowerCase()])) };
    const access = await createCopilotRuntimeAccess(app.context);
    const runtime = await startServer(app.context, createExportController(app.context), { port: 0, access, collector: { timers: false }, chatCountInspection: grant });
    try {
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = (name, body) => fetch(origin + "/api/" + name, { method: "POST", headers, body: JSON.stringify(body) });
        const panel = await (await post("session", { inspectionOnly: true })).json();
        assert.equal(panel.inspectionOnly, true);
        headers["X-Board-Capability"] = panel.capability;
        const preview = (overrides = {}) => post("usage-records/preview", { inspectionKey: key, scenarioId, ...overrides });
        const before = await pins(), open = fs.open, journalOpens = [];
        const spy = t.mock.method(fs, "open", (name, ...args) => {
            if (path.basename(String(name)) === "events.jsonl") {
                journalOpens.push([name, args[0]]);
                if (mode === "revoked") app.db.prepare("UPDATE projects SET github_account_id='default'").run();
            }
            return open(name, ...args);
        });
        syncBuiltinESMExports();
        try {
            assert.equal((await preview({ scenarioId: "another-interaction" })).status, 403);
            assert.equal((await preview({ inspectionKey: h("wrong key") })).status, 403);
            assert.equal((await post("usage-records/confirm", { confirmed: true, operationId: randomUUID() })).status, 403);
            assert.equal((await post("collection/now", {})).status, 403);
            assert.equal((await post("snapshot", {})).status, 403);
            assert.equal((await post("session", {})).status, 403);
            assert.equal(journalOpens.length, 0);
            if (mode === "verified") {
                const { execFile } = await import("node:child_process"), { promisify } = await import("node:util");
                const { fileURLToPath } = await import("node:url");
                const { stdout } = await promisify(execFile)(process.execPath, [
                    fileURLToPath(new URL("../../scripts/inspect-one-chat.mjs", import.meta.url)), "--port", new URL(origin).port,
                    "--runtime", runtime.runtimeId, "--interaction", scenarioId,
                ], { env: { ...process.env, WIRE_CHAT_INSPECTION_KEY: key }, windowsHide: true });
                const value = JSON.parse(stdout);
                assert.deepEqual(Object.keys(value).sort(), ["callsSha256", "modelCalls", "status", "tokens"]);
                assert.equal(value.status, "verified"); assert.equal(value.tokens, 98); assert.equal(value.modelCalls, 2);
                assert.match(value.callsSha256, /^[a-f0-9]{64}$/); assert.deepEqual(journalOpens, [[journal, "r"]]);
            } else {
                const response = await preview(), value = await response.json();
                assert.equal(response.status, 409);
                assert.equal(value.tokens, undefined); assert.equal(value.callsSha256, undefined);
                assert.deepEqual(journalOpens, mode === "stale" ? [] : [[journal, "r"]]);
            }
            assert.equal((await preview()).status, 403);
            assert.deepEqual(await pins(), before);
            assert.deepEqual((await loadBoardState(app.context, { readOnly: true })).evidence, state.evidence);
        } finally { spy.mock.restore(); syncBuiltinESMExports(); }
    } finally { await runtime.close(); await access.close(); }
});

test("history compatibility: an explicit closed run meters without a prompt message ID, response model, reply text or timing", async t => {
    const app = await installation(t), id = app.session(), interactionId = randomUUID();
    const tool = call("lookup"), turnId = "turn", apiCallId = "direct-api";
    const p = event("user.message", { interactionId, content: "Find the invented review notes." });
    const a = event("assistant.message", { interactionId, turnId, apiCallId, toolRequests: [{toolCallId:"lookup"}] });
    const end = event("assistant.turn_end", {turnId});
    const receipt = event("session.usage_record", {usage:{interactionId, apiCallId, model:"gpt-4.1",
        inputTokens:100, cacheReadTokens:20, cacheWriteTokens:0, outputTokens:5}});
    const close = event("session.completion_receipt", { schemaVersion:1, attempt:1, stopReason:"natural",
        eventRange:{startEventId:p.id, endEventId:end.id}, sourceEventId:end.id, successfulToolCount:1, failedToolCount:0 });
    const missing = event("assistant.message", {interactionId, turnId, apiCallId:"second-api", toolRequests:[]});
    tool.data.turnId = turnId;
    const batch = [p, a, tool, event("tool.execution_complete",{interactionId,toolCallId:"lookup",success:true,result:{content:"abcd"}}),
        missing, receipt, end, close];
    batch.forEach((e,i)=>{e.timestamp=new Date(Date.now()-10000+i*100).toISOString();});
    const file = await logFor(app,id,batch);
    let collector=await createCollector(app.context,{timers:false}); app.cleanup.push(()=>collector.close());
    await collector.configure({...app.config,approved:true,enabled:false,windowDays:30,pollSeconds:5});
    const read=async()=>(await currentStatePayload(app.context,await loadBoardState(app.context))).scenarios[0];
    await collector.collectNow();
    assert.equal((await read()).usage,null,"missing a receipt is not a whole-interaction total");
    await collector.close(); collector=await createCollector(app.context,{timers:false});
    await appendFile(file,JSON.stringify(event("session.usage_record",{usage:{...receipt.data.usage,apiCallId:"second-api",outputTokens:10}}))+"\n");
    await collector.collectNow();
    const complete=await read();
    assert.equal(complete.usage?.total,215);
    assert.equal(complete.usage?.steps.length,2);
    assert.notEqual(complete.responseTiming?.status,"measured");
    assert.deepEqual(complete.originalModel.models,[]);
    assert.equal(complete.toolCalls[0].promptLink,undefined,"usage evidence must not rewrite historical prompt authorship");
    assert.equal(complete.toolCalls[0].usageContextLinked,true,"the sized result has an explicit tool request in the same closed run");
    await appendFile(file,JSON.stringify(event("user.message",{interactionId,content:"A rival prompt claimed this run."}))+"\n");
    await collector.collectNow();
    const disputed = await read();
    assert.equal(disputed.usage,null,"a rival claim withdraws previously verified usage");
    assert.equal(disputed.toolCalls[0].usageContextLinked,undefined);
});

for (const namesSteering of [false, true]) test(`history compatibility: a steering message keeps a new Work IQ request with its running root, measured once through restart${namesSteering ? " (replies name the steering message)" : ""}`, async t => {
    const app = await installation(t), id = app.session(), interactionId = randomUUID();
    const root = event("user.message", { interactionId, messageId: "root", delivery: "idle", content: "Summarize the invented launch notes." });
    const first = event("assistant.message", { interactionId, turnId: "turn-1", apiCallId: "api-1" });
    const steer = event("user.message", { interactionId, messageId: "steer", delivery: "steering", content: "Only the invented risks, please." });
    const tool = call("steered-lookup");
    tool.data.turnId = "turn-2";
    const second = event("assistant.message", { interactionId, turnId: "turn-2", apiCallId: "api-2", toolRequests: [{ toolCallId: "steered-lookup" }],
        ...(namesSteering ? { originatingMessageId: "steer" } : {}) });
    const receipt = (apiCallId, outputTokens) => event("session.usage_record", { usage: { interactionId, apiCallId, model: "gpt-4.1",
        inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens } });
    const end = event("assistant.turn_end", { turnId: "turn-2" });
    const close = event("session.completion_receipt", { schemaVersion: 1, attempt: 1, stopReason: "natural",
        eventRange: { startEventId: root.id, endEventId: end.id }, sourceEventId: end.id, successfulToolCount: 1, failedToolCount: 0 });
    const batch = [root, first, steer, second, tool, event("tool.execution_complete", { interactionId, toolCallId: "steered-lookup", success: true }),
        receipt("api-1", 5), receipt("api-2", 10), end, close];
    batch.forEach((e, i) => { e.timestamp = new Date(Date.now() - 20000 + i * 100).toISOString(); });
    const file = await logFor(app, id, batch);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.filter(s => s.sourceSessionId === id);
    await collector.collectNow();
    const [record, ...others] = await read();
    assert.equal(others.length, 0);
    assert.equal(record.scenarioId, `history-${id}-${root.id}`, "the run's root prompt anchors the request");
    assert.equal(record.userPrompt.text, root.data.content);
    assert.deepEqual(record.followUpPrompts.map(p => [p.sourceEventId, p.text, p.association]),
        [[steer.id, steer.data.content, "Sent while this request was still running, so it belongs to the same request."]]);
    assert.equal(record.usage?.total, 215, "both model calls of the steered run are counted once");
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    const after = await read();
    assert.deepEqual(after.map(s => [s.scenarioId, s.usage?.total, s.toolCalls.length]), [[record.scenarioId, 215, 1]], "restart adds no duplicate or orphan");
    const idle = event("user.message", { interactionId, messageId: "next", delivery: "idle", content: "A separate invented request." });
    const later = call("later-lookup");
    idle.timestamp = new Date(Date.now() - 5000).toISOString(); later.timestamp = new Date(Date.now() - 4000).toISOString();
    await appendFile(file, [idle, later].map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const separated = await read();
    assert.deepEqual(separated.map(s => s.userPrompt.sourceEventId).sort(), [root.id, idle.id].sort(), "an idle prompt in the same run stays separate");
    assert.equal(separated.find(s => s.userPrompt.sourceEventId === root.id).toolCalls.length, 1);
});

test("history compatibility: a second steering message and a fresh completion survive a disputed agent marker", async t => {
    const app = await installation(t), id = app.session(), interactionId = randomUUID();
    const message = (messageId, delivery) => event("user.message", { interactionId, messageId, delivery, content: `Invented ${messageId}` });
    const root = message("root", "idle"), one = message("one", "steering"), two = message("two", "steering");
    const start = call("still-running");
    const finish = event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: true });
    const batch = [root, one, start, two, finish];
    batch.forEach((e, i) => { e.timestamp = new Date(Date.now() - 10000 + i * 100).toISOString(); });
    const file = await logFor(app, id, batch.slice(0, 3));
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const read = async () => (await loadBoardState(app.context)).evidence[0];
    assert.deepEqual((await read()).followUpPrompts.map(p => p.sourceEventId), [one.id]);
    await appendFile(file, [two, { ...start, agentId: "another-agent" }, finish].map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const after = await read();
    assert.equal(after.toolCalls[0].agentMarkerEvidence, "conflict");
    assert.equal(after.toolCalls[0].completionEventId, finish.id);
    assert.equal(after.toolCalls[0].reportedOutcome, "succeeded");
    assert.deepEqual(after.followUpPrompts.map(p => p.sourceEventId), [one.id, two.id]);
    await appendFile(file, [two, finish].map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const repeated = (await loadBoardState(app.context)).evidence;
    assert.equal(repeated.length, 1);
    assert.equal(repeated[0].toolCalls.length, 1);
    assert.deepEqual(repeated[0].toolCalls, after.toolCalls);
    assert.deepEqual(repeated[0].followUpPrompts, after.followUpPrompts);
});

test("history compatibility: a retained steering-anchored request keeps its identity and later calls in its exchange", async t => {
    const app = await installation(t), id = app.session(), interactionId = randomUUID();
    const root = event("user.message", { interactionId, messageId: "root", delivery: "idle", content: "Review the invented plan." });
    const steer = event("user.message", { interactionId, messageId: "steer", delivery: "steering", content: "Focus on the invented budget." });
    const tool = call("saved-lookup");
    const batch = [root, steer, tool, event("tool.execution_complete", { interactionId, toolCallId: "saved-lookup", success: true })];
    batch.forEach((e, i) => { e.timestamp = new Date(Date.now() - 20000 + i * 100).toISOString(); });
    const file = await logFor(app, id, batch);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    // Older records were anchored on the steering message itself.
    const legacyId = `history-${id}-${steer.id}`;
    await replaceEvidence(app.context, current => ({ records: current.map(record => record.sourceSessionId !== id ? record : {
        ...record, scenarioId: legacyId, userPrompt: (({ association, ...prompt }) => prompt)(record.followUpPrompts[0]), followUpPrompts: [] }) }));
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const later = call("later-lookup");
    later.timestamp = new Date(Date.now() - 5000).toISOString();
    await appendFile(file, JSON.stringify(later) + "\n");
    await collector.collectNow();
    const state = await loadBoardState(app.context);
    const records = mergeEvidenceWithState(state).filter(record => record.sourceSessionId === id);
    assert.deepEqual(records.map(record => [record.scenarioId, record.userPrompt.sourceEventId, record.toolCalls.map(c => c.toolCallId)]),
        [[legacyId, steer.id, ["saved-lookup", "later-lookup"]]], "no second record and no reassignment to the root");
});

test("history compatibility: a call in a queued run whose replies repeat the first prompt's message ID belongs to the queued prompt", async t => {
    const app = await installation(t), id = app.session(), runA = randomUUID(), runB = randomUUID();
    const first = event("user.message", { interactionId: runA, messageId: "first", delivery: "idle", content: "First invented request." });
    const second = event("user.message", { interactionId: runB, messageId: "second", delivery: "queued", content: "Queued invented request." });
    const reply = (run, turnId, apiCallId, extra = {}) => event("assistant.message", { interactionId: run, originatingMessageId: "first", turnId, apiCallId, model: "gpt-4.1", ...extra });
    const receipt = (run, apiCallId, outputTokens) => event("session.usage_record", { usage: { interactionId: run, apiCallId, model: "gpt-4.1", inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens } });
    const tool = call("queued-lookup");
    tool.data.turnId = "b-1";
    const end = event("assistant.turn_end", { turnId: "b-2" });
    const batch = [first, reply(runA, "a-1", "a-api"), receipt(runA, "a-api", 1), event("assistant.turn_end", { turnId: "a-1" }),
        second, reply(runB, "b-1", "b-api-1", { toolRequests: [{ toolCallId: "queued-lookup" }] }), tool,
        event("tool.execution_complete", { toolCallId: "queued-lookup", success: true }), receipt(runB, "b-api-1", 1), event("assistant.turn_end", { turnId: "b-1" }),
        reply(runB, "b-2", "b-api-2"), receipt(runB, "b-api-2", 2), end];
    batch.push(event("session.completion_receipt", { schemaVersion: 1, attempt: 1, stopReason: "natural",
        eventRange: { startEventId: second.id, endEventId: end.id }, sourceEventId: end.id, successfulToolCount: 1, failedToolCount: 0 }));
    batch.forEach((e, i) => { e.timestamp = new Date(Date.now() - 20000 + i * 100).toISOString(); });
    await logFor(app, id, batch);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.filter(s => s.sourceSessionId === id);
    await collector.collectNow();
    assert.deepEqual((await read()).map(s => [s.userPrompt.sourceEventId, s.usage?.total ?? null]), [[second.id, 203]], "the reply's run names the queued prompt");
    // A record saved earlier under the first prompt keeps its identity and its call.
    const legacyId = `history-${id}-${first.id}`;
    await replaceEvidence(app.context, current => ({ records: current.map(record => record.sourceSessionId !== id ? record : {
        ...record, scenarioId: legacyId, userPrompt: { ...record.userPrompt, sourceEventId: first.id, sourceTimestamp: first.timestamp, text: first.data.content } }) }));
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)).filter(r => r.sourceSessionId === id)
        .map(r => [r.scenarioId, r.toolCalls.map(c => c.toolCallId)]), [[legacyId, ["queued-lookup"]]], "no second record and no reassignment");
});

test("history compatibility: a request-only meter for a retained run survives a restart before its closure", async t => {
    const app = await installation(t), id = app.session(), interactionId = randomUUID(), turnId = "tool-turn";
    const prompt = event("user.message", { interactionId, content: "Read the invented review notes." });
    const tool = call("metered-lookup");
    tool.data.turnId = turnId;
    const response = event("assistant.message", { interactionId, turnId, apiCallId: "owned-request", toolRequests: [{ toolCallId: tool.data.toolCallId }] });
    const meter = apiCallId => event("session.usage_record", { usage: { apiCallId, model: "gpt-4.1", inputTokens: 22, outputTokens: 3 } });
    const unrelated = meter("unrelated-request"), owned = meter("owned-request");
    const file = await logFor(app, id, [unrelated, prompt, response, tool,
        event("tool.execution_complete", { toolCallId: tool.data.toolCallId, success: true }), owned]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
    await collector.collectNow();
    assert.equal((await read()).usage, null);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const end = event("assistant.turn_end", { turnId });
    const closure = event("session.completion_receipt", { schemaVersion: 1, stopReason: "natural",
        eventRange: { startEventId: prompt.id, endEventId: end.id }, sourceEventId: end.id });
    await appendFile(file, [end, closure].map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const after = await read();
    assert.equal(after.usage?.total, 25, "the earlier numeric original is still available when the root closes");
    assert.equal(after.usage.steps.length, 1);
    const dir = path.join(app.context.dataDir, "collector");
    const { fingerprint } = JSON.parse(await readFile(path.join(dir, "index.json"), "utf8"));
    const checkpoint = JSON.parse(await readFile(path.join(dir, fingerprint, `${id}.json`), "utf8"));
    assert.equal(checkpoint.events.some(e => e.id === unrelated.id), false);
});

for (const conflict of ["source", "receipt time", "request identity"]) test(`history compatibility: a steering follow-up keeps the earlier request's receipt until a ${conflict} conflict`, async t => {
    const app = await installation(t), id = app.session(), interactionId = "active-run", model = "example", start = call("notes");
    const prompt = event("user.message", { interactionId, delivery: "idle", content: "Check the invented notes." });
    const followUp = event("user.message", { interactionId, messageId: "follow-up", delivery: "steering", content: "Just yesterday." });
    const receipt = apiCallId => event("session.usage_record", { usage: { apiCallId, model, inputTokens: 30, outputTokens: 2 } });
    const batch = [prompt, event("assistant.message", { interactionId, apiCallId: "lookup", model, turnId: "lookup-turn",
        toolRequests: [{ toolCallId: start.data.toolCallId }] }), start,
        event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: false }), receipt("lookup"), followUp,
        event("assistant.message", { interactionId, apiCallId: "reply", model, turnId: "answer-turn", phase: "final_answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "answer-turn" }),
        event("user.message", { interactionId: "different-run", messageId: "new", delivery: "idle", content: "Begin another task." })];
    const base = Date.now() - 15000;
    batch.forEach((e, n) => { e.timestamp = new Date(base + n * 100).toISOString(); });
    const file = await logFor(app, id, batch);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
    await collector.collectNow();
    assert.equal((await read()).usage, null, "The answer's own receipt has not arrived");
    await collector.close(); collector = await createCollector(app.context, { timers: false });
    await appendFile(file, JSON.stringify(receipt("reply")) + "\n");
    await collector.collectNow();
    const record = await read();
    assert.equal(record.userPrompt.sourceEventId, prompt.id);
    assert.equal(record.usage?.total, 64);
    assert.equal(record.usage.steps.length, 2);
    const later = Array.from({ length: TAIL_LIMITS.maxContextEvents + 1 },
        (_, i) => event("user.message", { messageId: `other-${i}`, content: "An unrelated invented prompt." }));
    await appendFile(file, later.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const checkpoint = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`)));
    assert.ok(!checkpoint.events.some(e => e.id === prompt.id));
    assert.equal((await read()).usage?.total, 64);
    await appendFile(file, JSON.stringify(batch[4]) + "\n");
    await collector.collectNow();
    assert.equal((await read()).usage?.total, 64, "The original receipt is still just one charge");
    const conflicting = conflict === "source" ? receipt("lookup") : structuredClone(batch[4]);
    if (conflict === "source") conflicting.data.usage.accounting = { usageId: "foreign-accounting", sourceSessionId: randomUUID() };
    else if (conflict === "receipt time") conflicting.timestamp = new Date(base + 5000).toISOString();
    else conflicting.data.usage.apiCallId = "different-request";
    await appendFile(file, JSON.stringify(conflicting) + "\n");
    await collector.collectNow();
    const disputed = await read();
    assert.equal(disputed.usage, null, "A conflicting original still contests the count after the prompt ages out");
    assert.equal(disputed.usageGap, conflict === "source" ? "receipt-source-conflict" : "conflicting-receipt");
});
test("history compatibility: the next prompt can bound a final reply missing its turn end across midnight", async t => {
    const app = await installation(t), id = app.session(), start = call("before-midnight");
    const model = "example", messageId = "first-prompt", interactionId = "first-run";
    const reply = (apiCallId, data) => event("assistant.message", { apiCallId, interactionId,
        originatingMessageId: messageId, turnId: "first-turn", model, ...data });
    const receipt = apiCallId => event("session.usage_record", { usage: { interactionId, apiCallId, model, inputTokens: 20, outputTokens: 3 } });
    const midnight = new Date();
    midnight.setUTCHours(0, 0, 0, 0);
    midnight.setUTCDate(midnight.getUTCDate() - 1);
    const at = seconds => new Date(+midnight + seconds * 1000).toISOString();
    const first = [event("user.message", { messageId, interactionId, content: "Check the invented shipment." }),
        reply("first-call", { toolRequests: [{ toolCallId: start.data.toolCallId }] }), start,
        event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: false }),
        { ...event("session.shutdown", {}), checkpoint: true },
        receipt("first-call"), reply("last-call", { phase: "final_answer", toolRequests: [] }), receipt("last-call")];
    first.forEach((e, i) => { e.timestamp = at(i - 4); });
    const file = await logFor(app, id, first);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => currentStatePayload(app.context, await loadBoardState(app.context));
    assert.equal((await read()).scenarios[0].usage, null, "A day change alone does not close an exchange");
    const observedShutdown = { ...event("session.shutdown", {}), ephemeral: true, timestamp: at(4) };
    await appendFile(file, JSON.stringify(observedShutdown) + "\n");
    await collector.collectNow();
    assert.equal((await read()).scenarios[0].usage, null, "An observer's shutdown is not the end of the user's exchange");
    await collector.close(); collector = await createCollector(app.context, { timers: false });
    const next = event("user.message", { messageId: "next-prompt", interactionId: "next-run", content: "A separate invented request." });
    await appendFile(file, JSON.stringify({ ...next, timestamp: at(5) }) + "\n");
    await collector.collectNow();
    const snapshot = await read(), [record] = snapshot.scenarios;
    assert.equal(record.usage?.total, 46);
    assert.equal(record.usageUnfinished, undefined, "The final reply exists even though its turn end does not");
    const dayOf = value => time.day(value, "UTC");
    assert.deepEqual(createUsageReading({ firstUsageDays }).usageCalendar(snapshot.scenarios,
        snapshot.analytics.rows, promptAuthorship.interactionIdentity, dayOf).days,
        [{ date: dayOf(start.timestamp), total: 46, metered: 1, eligible: 1, active: 1, activeMetered: 1 }]);
    await appendFile(file, JSON.stringify({ ...reply("late", { phase: "final_answer", toolRequests: [] }), timestamp: at(6) }) + "\n");
    await collector.collectNow();
    assert.equal((await read()).scenarios[0].usage, null, "A later reply that still claims the first exchange withdraws its count");
});
test("history compatibility: shared run receipts stay with their exact messages through restart and a rival withdraws them", async t => {
    const app = await installation(t), id = app.session(), interactionId = "reused-run", model = "example";
    const batch = [];
    for (const n of [1,2]) {
        const messageId = `message-${n}`, turnId = `turn-${n}`, toolCallId = `tool-${n}`, start = call(toolCallId);
        start.data.turnId = turnId;
        const response = (apiCallId, fields) => event("assistant.message", {interactionId,messageId:`response-${apiCallId}`,
            originatingMessageId:messageId,turnId,apiCallId,model,...fields});
        const receipt = (apiCallId,inputTokens) => event("session.usage_record",
            {usage:{interactionId,apiCallId,model,inputTokens,outputTokens:1}});
        batch.push(event("user.message",{messageId,interactionId,content:`Read invented item ${n}.`}),
            response(`request-${n}`,{toolRequests:[{toolCallId}]}),start,
            event("tool.execution_complete",{toolCallId,success:n===2}),
            receipt(`request-${n}`,10*n),response(`answer-${n}`,{phase:"final_answer",toolRequests:[]}),
            receipt(`answer-${n}`,20*n),event("assistant.turn_end",{turnId}));
    }
    const base = Date.now()-20000;
    batch.forEach((e,index)=>{e.timestamp=new Date(base+index*100).toISOString();});
    const firstReceipt = batch.find(e => e.type === "session.usage_record" && e.data.usage.apiCallId === "request-1");
    delete firstReceipt.data.usage.interactionId;
    const secondStart = batch.findIndex(e => e.type === "tool.execution_start" && e.data.toolCallId === "tool-2");
    batch.splice(secondStart + 1, 0, structuredClone(firstReceipt));
    const file = await logFor(app,id,batch);
    let collector = await createCollector(app.context,{timers:false});
    app.cleanup.push(()=>collector.close());
    await collector.configure({...app.config,approved:true,enabled:false,windowDays:30,pollSeconds:5});
    const read = async () => (await currentStatePayload(app.context,await loadBoardState(app.context))).scenarios
        .sort((a,b)=>a.userPrompt.text.localeCompare(b.userPrompt.text));
    await collector.collectNow();
    const first = await read();
    assert.deepEqual(first.map(r=>r.usage?.total),[32,62]);
    assert.deepEqual(first.map(r=>r.toolCalls[0].toolSucceeded),[false,true]);
    await collector.close(); collector = await createCollector(app.context,{timers:false});
    await collector.collectNow();
    const reopened = await read();
    assert.deepEqual(reopened.map(r=>[r.scenarioId,r.usage?.total]),first.map(r=>[r.scenarioId,r.usage?.total]));
    await appendFile(file,JSON.stringify(event("assistant.message",{interactionId,originatingMessageId:"message-2",
        apiCallId:"request-1",model,turnId:"rival",phase:"final_answer",toolRequests:[]}))+"\n");
    await collector.collectNow();
    assert.deepEqual((await read()).map(r=>r.usage),[null,null]);
});

test("history compatibility: with its own approval, an older journal without receipts is metered from the app's per-call index and keeps it after later appends", async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("indexed-fetch");
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    app.cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const text = "Summarize the invented launch notes.";
    const batch = [event("user.message", { content: text, messageId: "older-prompt", delivery: "idle" }),
        event("assistant.turn_start", { turnId: "a" }), event("assistant.message", { turnId: "a", toolRequests: [{ toolCallId: "indexed-fetch" }] }), start,
        event("tool.execution_complete", { toolCallId: "indexed-fetch", success: true, result: { content: "INVENTED" } }), event("assistant.turn_end", { turnId: "a" }),
        event("assistant.turn_start", { turnId: "b" }), event("assistant.message", { turnId: "b", content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "b" })];
    const base = Date.now() - 60000;
    batch.forEach((e, n) => { e.timestamp = new Date(base + n * 1000).toISOString(); });
    const after = id => new Date(Date.parse(batch.find(e => e.data.turnId === id && e.type === "assistant.message").timestamp) + 4).toISOString();
    index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(id, text, "Invented answer");
    index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,NULL,'gpt-4.1',5000,100,4000,500,?)").run(id, after("a"));
    index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,NULL,'gpt-4.1',6000,300,5500,400,?)").run(id, after("b"));
    const file = await logFor(app, id, batch);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
    assert.equal((await read()).usage, null, "Source approval alone does not read the app's token records");
    const config = (await collector.status()).config;
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, usageRecords: true,
        expectedConfigVersion: (await collector.status()).configVersion });
    assert.equal((await collector.status()).config.usageRecords, true); assert.notEqual(config.usageRecords, true);
    // Approval applies when collection next reads the chat.
    await appendFile(file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }),
        timestamp: new Date(Date.parse(batch.at(-1).timestamp) + 100).toISOString() }) + "\n");
    await collector.collectNow();
    let record = await read();
    assert.equal(record.usage?.total, 11400);
    assert.deepEqual(record.usage.tokens, { freshInput: 600, cacheRead: 9500, cacheWrite: 900, output: 400 });
    assert.equal(record.usageBasis, "copilot-usage-index");
    const later = (type, data, ms) => ({ ...event(type, data), timestamp: new Date(Date.parse(batch.at(-1).timestamp) + ms).toISOString() });
    const extension = [later("assistant.turn_start", { turnId: "c" }, 500), later("assistant.message", { turnId: "c", content: "More work" }, 700)];
    await appendFile(file, extension.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    assert.equal((await read()).usage, null, "Journal activity that continues the exchange retires its earlier indexed total");
    index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,NULL,'gpt-4.1',7000,50,6000,0,?)")
        .run(id, new Date(Date.parse(extension[1].timestamp) + 4).toISOString());
    await appendFile(file, JSON.stringify(later("assistant.turn_end", { turnId: "c" }, 900)) + "\n");
    await collector.collectNow();
    assert.equal((await read()).usage?.total, 18450, "The closed, extended exchange is counted again with its new call");
    await appendFile(file, JSON.stringify(later("user.message", { content: "Unrelated later question.", delivery: "idle" }, 2000)) + "\n");
    await collector.collectNow();
    assert.equal((await read()).usage?.total, 18450, "A later prompt neither removes nor changes the indexed total");
    index.exec("DROP TABLE assistant_usage_events");
    await appendFile(file, JSON.stringify(later("session.info", { infoType: "note", message: "invented" }, 3000)) + "\n");
    await collector.collectNow();
    assert.equal((await read()).usage?.total, 18450, "An index WIRE cannot read never clears a total it already verified");
});
// Two app prompts with the same text, each metered from its own indexed turn, then enough later prompts that
// the original journal exchanges leave WIRE's retained context.
async function sameTextIndexedChat(t, { texts = ["Summarize the invented launch notes.", "Summarize the invented launch notes."], amounts = [[5000, 100], [5000, 100]], retainedRounds=false } = {}) {
    const app = await installation(t, { profile: true }), id = app.session();
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    app.cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const base = Date.now() - 600000;
    const exchange = (text, n, a) => [event("user.message", { content: text, delivery: "idle" }), event("assistant.turn_start", { turnId: a }),
        event("assistant.message", { turnId: a, toolRequests: [{ toolCallId: a + "-fetch" }] }), call(a + "-fetch"),
        event("tool.execution_complete", { toolCallId: a + "-fetch", success: true, result: { content: "INVENTED" } }),
        event("assistant.message", { turnId: a, content: "Invented answer", toolRequests: [] }), event("assistant.turn_end", { turnId: a })]
        .map((e, k) => ({ ...e, timestamp: new Date(base + (n + k) * 1000).toISOString() }));
    const first = exchange(texts[0], 0, "a"), second = exchange(texts[1], 20, "b");
    const rowAt = turn => new Date(Date.parse(turn.find(e => e.type === "assistant.message").timestamp) + 4).toISOString();
    for (const [turn, text, ex, [input, output]] of [[0, texts[0], first, amounts[0]], [1, texts[1], second, amounts[1]]]) {
        index.prepare("INSERT INTO turns VALUES (?,?,?,?)").run(id, turn, text, "Invented answer");
        index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,?,NULL,'gpt-4.1',?,?,0,0,?)")
            .run(id, turn, input, output, rowAt(ex));
    }
    if(retainedRounds) index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,'invented-worker','gpt-4.1',270,30,0,0,?)")
        .run(id,new Date(base+45000).toISOString());
    const file = await logFor(app, id, [...first, ...second]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, usageRecords: true,
        expectedConfigVersion: (await collector.status()).configVersion });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios
        .filter(s => s.sourceSessionId === id).sort((x, y) => x.userPrompt.sourceTimestamp.localeCompare(y.userPrompt.sourceTimestamp))
        .map(s => ({ total: s.usage?.total ?? null, gap: s.usageGap ?? null }));
    const counted = await read();
    // Later independent prompts push both original exchanges out of the retained context.
    let clock = base + 60000;
    if(!retainedRounds) await appendFile(file, Array.from({ length: 400 }, (_, n) => JSON.stringify({ ...event("user.message", { content: `Invented later note ${n}.`, delivery: "idle" }),
        timestamp: new Date(clock += 100).toISOString() }) + "\n").join(""));
    await collector.collectNow();
    const checkpoint = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8")).fingerprint, `${id}.json`), "utf8"));
    const agedOut = ![...first, ...second].some(e => checkpoint.events.some(r => r.id === e.id));
    const touch = async () => { await appendFile(file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: new Date(clock += 100).toISOString() }) + "\n"); await collector.collectNow(); };
    const enable = async () => collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5, usageRecords: true, expectedConfigVersion: (await collector.status()).configVersion });
    const configure = async changes => collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, usageRecords: true, ...changes, expectedConfigVersion: (await collector.status()).configVersion });
    return { app, id, index, counted, agedOut, read, touch, enable, configure, close: () => collector.close(), restart: async () => { await collector.close(); collector = await createCollector(app.context, { timers: false }); app.cleanup.push(() => collector.close()); } };
}
test("history compatibility: an indexed total keeps the app turn it was certified from; rows refiled under the other same-text turn withdraw it rather than move it", async t => {
    const results = {};
    for (const [name, options, mutate] of [
        ["rows moved to the other same-text turn", {}, (index, id) => { index.prepare("DELETE FROM assistant_usage_events WHERE session_id = ? AND turn_index = 1").run(id); index.prepare("UPDATE assistant_usage_events SET turn_index = 1 WHERE session_id = ? AND turn_index = 0").run(id); }],
        ["rows swapped between the same-text turns", {}, (index, id) => { index.prepare("UPDATE assistant_usage_events SET turn_index = 1 - turn_index WHERE session_id = ?").run(id); }],
        ["unchanged turns", {}, () => {}],
        ["different prompts, equal amounts, unchanged", { texts: ["Summarize the invented launch notes.", "List the invented owners."] }, () => {}],
    ]) {
        const chat = await sameTextIndexedChat(t, options);
        mutate(chat.index, chat.id);
        await chat.touch();
        const after = await chat.read();
        await chat.restart(); await chat.touch();
        results[name] = { counted: chat.counted, agedOut: chat.agedOut, after, restarted: await chat.read() };
    }
    const kept = { total: 5100, gap: null };
    for (const name of ["unchanged turns", "different prompts, equal amounts, unchanged"]) {
        assert.deepEqual(results[name].after, [kept, kept], name); assert.deepEqual(results[name].restarted, [kept, kept], name);
    }
    for (const name of ["rows moved to the other same-text turn", "rows swapped between the same-text turns"]) {
        assert.deepEqual(results[name].counted, [kept, kept], name);
        assert.ok([...results[name].after, ...results[name].restarted].every(r => r.total === null), `${name}: neither original keeps or gains a total`);
        assert.equal(results[name].after[0].gap, "index-calls-changed", name);
    }
    // A total saved before WIRE kept the indexed turn is compared as before: no turn is inferred for it.
    const legacy = await sameTextIndexedChat(t);
    await replaceEvidence(legacy.app.context, (evidence, importCoverage) => ({ importCoverage, records: evidence.map(r => r.usageCalls?.length
        ? { ...r, usageCalls: r.usageCalls.map(({ indexTurn, ...c }) => c) } : r) }));
    await legacy.touch(); await legacy.restart(); await legacy.touch();
    assert.deepEqual(await legacy.read(), [kept, kept]);
    for (const r of (await loadBoardState(legacy.app.context)).evidence.filter(r=>r.sourceSessionId===legacy.id)) {
        assert.ok(r.usageCalls.every(c=>c.source==="copilot-usage-index"&&!Object.hasOwn(c,"indexTurn")));
    }
});
test("admission: still-retained same-text rounds cannot transfer a previously bound indexed row to the other prompt",async t=>{
    const chat=await sameTextIndexedChat(t,{retainedRounds:true});
    const saved=async()=>(await loadBoardState(chat.app.context,{readOnly:true})).evidence.filter(r=>r.sourceSessionId===chat.id)
        .sort((a,b)=>a.userPrompt.sourceTimestamp.localeCompare(b.userPrompt.sourceTimestamp));
    const before=await saved(),charge=before[0].usageCalls.find(c=>c.subagent);
    assert.ok(charge);assert.equal(charge.source,"copilot-usage-index");assert.equal(charge.indexTurn,0);
    assert.deepEqual(chat.counted.map(r=>r.total),[5400,5100]);
    assert.ok(before[1].usageCalls.every(c=>c.indexTurn===1&&c.receiptId!==charge.receiptId));
    assert.equal(chat.index.prepare("UPDATE assistant_usage_events SET turn_index=1 WHERE session_id=? AND agent_id='invented-worker'").run(chat.id).changes,1);
    const read=async()=>{const records=await saved(), shown=await chat.read();return {
        totals:shown.map(r=>r.total),gaps:shown.map(r=>r.gap),samePromptIds:records.every((r,i)=>r.userPrompt.sourceEventId===before[i].userPrompt.sourceEventId),
        oldReceiptOnFirst:records[0].usageCalls?.some(c=>c.receiptId===charge.receiptId)??false,
        oldReceiptOnSecond:records[1].usageCalls?.some(c=>c.receiptId===charge.receiptId)??false,
        replacedTurn:records[1].usageCalls?.find(c=>c.receiptId===charge.receiptId)?.indexTurn??null};};
    await chat.touch();const appended=await read();
    await chat.restart();await chat.touch();const reopened=await read();
    t.diagnostic(JSON.stringify({initial:chat.counted.map(r=>r.total),originalReceiptTurn:charge.indexTurn,appended,reopened}));
    for(const observed of [appended,reopened]){
        assert.ok(observed.samePromptIds);
        assert.equal(observed.oldReceiptOnSecond,false,"A retained receipt previously certified to the first prompt cannot silently acquire the other prompt's turn");
        assert.equal(observed.oldReceiptOnFirst,false);
    }
    // Counting chats already read applies the same bindings: neither withdrawn original is counted from the refiled row.
    await chat.enable();
    const replay=await createUsageRecordCountController(chat.app.context).preview("binding-replay");
    assert.equal(replay.counts.interactions,0);
    assert.deepEqual(replay.refusals,[{reason:"interaction-not-verified",count:2}]);
});
test("history compatibility: a withdrawn total's index bindings stay private, survive revocation, refuse a single check and leave with deleted history", { timeout: 300000 }, async t => {
    const chat = await sameTextIndexedChat(t, { retainedRounds: true });
    const evidence = async () => (await loadBoardState(chat.app.context)).evidence.filter(r => r.sourceSessionId === chat.id)
        .sort((a, b) => a.userPrompt.sourceTimestamp.localeCompare(b.userPrompt.sourceTimestamp));
    chat.index.prepare("UPDATE assistant_usage_events SET turn_index=1 WHERE session_id=? AND agent_id='invented-worker'").run(chat.id);
    await chat.touch();
    const withdrawn = await evidence();
    const bound = withdrawn.flatMap(r => r.indexBindings ?? []);
    assert.deepEqual(withdrawn.map(r => ({ calls: r.usageCalls?.length ?? null, gap: r.usageGap, bindings: r.indexBindings?.map(b => b.indexTurn) ?? null })),
        [{ calls: null, gap: "index-calls-changed", bindings: [0, 0] }, { calls: null, gap: "index-calls-changed", bindings: [1] }]);
    const leaks = text => bound.filter(b => text.includes(b.receiptId) || text.includes(b.receiptId.replace("wire-usage-index-", ""))).length + (text.includes("indexBindings") ? 100 : 0);
    // Outward screen payload and a frozen JSON report.
    const payload = JSON.stringify(await currentStatePayload(chat.app.context, await loadBoardState(chat.app.context)));
    const reports = createExportController(chat.app.context), prior = await loadBoardState(chat.app.context);
    const preview = await reports.preview("bindings-report", undefined, { promptMode: "none", formats: ["json"] }, { kind: "all", revision: prior.revision });
    await reports.review("bindings-report", preview.previewId, true);
    const saved = (await reports.confirm("bindings-report", preview.previewId, true)).bundle;
    const frozen = (await Promise.all(Object.values(saved.files).map(f => readFile(f, "utf8")))).join("\n");
    assert.equal(leaks(payload), 0, "Screen and canvas payloads never carry the bindings"); assert.equal(leaks(frozen), 0, "Frozen reports never carry the bindings");
    // Revocation and re-approval of token records.
    await chat.configure({ usageRecords: false }); await chat.touch();
    const revoked = (await evidence()).map(r => [r.usageCalls?.length ?? null, r.indexBindings?.length ?? null]);
    await chat.configure({ usageRecords: true }); await chat.touch();
    const reapproved = (await evidence()).map(r => [r.usageCalls?.length ?? null, r.indexBindings?.length ?? null, r.usageGap]);
    assert.deepEqual(revoked, [[null, 2], [null, 1]]);
    assert.deepEqual(reapproved, [[null, 2, "index-calls-changed"], [null, 1, "index-calls-changed"]], "Re-approval reads the same rows without transferring them");
    // The single chat-log check for each withdrawn original, through the normal signed-in route.
    await chat.enable(); await chat.close();
    let access;
    const runtime = await startServer(chat.app.context, createExportController(chat.app.context), { port: 0, collector: { timers: false },
        createAccess: async () => access = await createCopilotRuntimeAccess(chat.app.context) });
    try {
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => { const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) }); return { status: res.status, body: await res.json() }; };
        headers["X-Board-Capability"] = (await post("/api/session", {})).body.capability;
        for (const r of await evidence()) {
            const single = await post("/api/usage-records/preview", { source: "chat-log", scenarioId: r.scenarioId });
            assert.equal(single.status, 200); assert.equal(single.body.operationId, undefined);
            assert.deepEqual(single.body.refusals, [{ reason: "interaction-not-verified", count: 1 }]);
        }
    } finally { await runtime.close(); await access?.close(); }
    await chat.restart();
    // Deleting the day while collection is off.
    await chat.configure({ enabled: false });
    const day = withdrawn[0].userPrompt.sourceTimestamp.slice(0, 10);
    const deletion = createDeletionController(chat.app.context, { validateBackfillCheckpoint });
    const del = await deletion.preview("bindings-delete", { scope: "range", from: day, to: day, timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("bindings-delete", { operationId: del.operationId, confirmed: true });
    const stored = async () => { const dir = chat.app.context.dataDir; const files = []; for (const name of await readdir(dir, { recursive: true })) { const f = path.join(dir, name); if ((await stat(f)).isFile()) files.push(await readFile(f, "utf8").catch(() => "")); } return files.join("\n"); };
    assert.equal((await evidence()).length, 0); assert.equal(leaks(await stored()), 0, "Deleting the history removes its bindings at once, with collection off");
    await chat.configure({ enabled: false }); await chat.touch(); await chat.restart(); await chat.touch();
    assert.equal((await evidence()).length, 0); assert.equal(leaks(await stored()), 0);
});
test("history compatibility: a legacy indexed total is certified only from its re-read original round, and a refiled legacy row withdraws rather than moves", { timeout: 300000 }, async t => {
    const out = {};
    for (const [name, move] of [["legacy unchanged", null], ["legacy sub-agent row refiled", "sub"], ["certify then refile", "after"]]) {
        const chat = await sameTextIndexedChat(t, { retainedRounds: true });
        const saved = async () => (await loadBoardState(chat.app.context)).evidence.filter(r => r.sourceSessionId === chat.id)
            .sort((a, b) => a.userPrompt.sourceTimestamp.localeCompare(b.userPrompt.sourceTimestamp));
        const shape = async () => (await saved()).map(r => ({ total: r.usageCalls ? r.usageCalls.reduce((n, c) => n + (c.tokens.input ?? (c.tokens.freshInput + c.tokens.cacheRead + c.tokens.cacheWrite)) + c.tokens.output, 0) : null,
            certified: r.usageCalls?.every(c => Object.hasOwn(c, "indexTurn")) ?? null, turns: r.usageCalls?.map(c => c.indexTurn ?? "-").join(",") ?? null, gap: r.usageGap ?? null, bindings: r.indexBindings?.length ?? 0 }));
        await replaceEvidence(chat.app.context, (evidence, importCoverage) => ({ importCoverage, records: evidence.map(r => r.usageCalls?.length
            ? { ...r, usageCalls: r.usageCalls.map(({ indexTurn, ...c }) => c) } : r) }));
        const legacy = await shape();
        if (move === "sub") chat.index.prepare("UPDATE assistant_usage_events SET turn_index=1 WHERE session_id=? AND agent_id='invented-worker'").run(chat.id);
        await chat.touch();
        const read = await shape();
        if (move === "after") chat.index.prepare("UPDATE assistant_usage_events SET turn_index=1 WHERE session_id=? AND agent_id='invented-worker'").run(chat.id);
        await chat.touch();
        const second = await shape();
        await chat.restart(); await chat.touch();
        out[name] = { legacy, read, second, restarted: await shape() };
    }
    const legacy = [{ total: 5400, certified: false, turns: "-,-", gap: null, bindings: 0 }, { total: 5100, certified: false, turns: "-", gap: null, bindings: 0 }];
    const certified = [{ total: 5400, certified: true, turns: "0,0", gap: null, bindings: 0 }, { total: 5100, certified: true, turns: "1", gap: null, bindings: 0 }];
    const withdrawn = [{ total: null, certified: null, turns: null, gap: "index-calls-changed", bindings: 2 }, { total: null, certified: null, turns: null, gap: "index-calls-changed", bindings: 1 }];
    for (const r of Object.values(out)) assert.deepEqual(r.legacy, legacy);
    // The unchanged prompt and its complete round, read again, certify each total by occurrence and round timing.
    assert.deepEqual(out["legacy unchanged"], { legacy, read: certified, second: certified, restarted: certified });
    // A legacy row the app refiled under the other same-text turn withdraws both; neither prompt gains it, also after restart.
    assert.deepEqual(out["legacy sub-agent row refiled"], { legacy, read: withdrawn, second: withdrawn, restarted: withdrawn });
    assert.deepEqual(out["certify then refile"], { legacy, read: certified, second: withdrawn, restarted: withdrawn });
});
test("history compatibility: token-record approval holds while its Copilot account stays signed in; a signed-out account stops the reads until approved again", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "workiq-usage-account-")), cleanup = [];
    t.after(async () => { for (const close of cleanup.reverse()) await close(); await rm(root, { recursive: true, force: true }); });
    const { db, appDbPath, sessionRoot } = await createProfileSource(root);
    cleanup.push(() => db.close());
    const id = randomUUID();
    db.prepare("INSERT INTO sessions(id,title,session_type) VALUES(?,?,?)").run(id, "Invented chat", "general_chat");
    const base = Date.now() - 120000, at = n => new Date(base + n * 1000).toISOString();
    const exchange = (text, n, a, b) => [event("user.message", { content: text, delivery: "idle" }), event("assistant.turn_start", { turnId: a }),
        event("assistant.message", { turnId: a, toolRequests: [{ toolCallId: a + "-fetch" }] }), call(a + "-fetch"),
        event("tool.execution_complete", { toolCallId: a + "-fetch", success: true, result: { content: "INVENTED" } }), event("assistant.turn_end", { turnId: a }),
        event("assistant.turn_start", { turnId: b }), event("assistant.message", { turnId: b, content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: b })].map((e, k) => ({ ...e, timestamp: at(n + k) }));
    const first = exchange("Summarize the invented launch notes.", 0, "a", "b"), second = exchange("List the invented owners.", 20, "c", "d");
    const resignedIn = exchange("Name the invented sponsors.", 30, "i", "j"), signedOut = exchange("List the invented risks.", 60, "g", "h");
    const file = path.join(sessionRoot, id, "events.jsonl");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, [event("session.start", { sessionId: id, version: 1 }), ...first].map(e => JSON.stringify(e) + "\n").join(""));
    const index = new DatabaseSync(path.join(root, "session-store.db"));
    cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const indexed = (events, turn) => {
        index.prepare("INSERT INTO turns VALUES (?,?,?,?)").run(id, turn, events[0].data.content, "Invented answer");
        for (const reply of events.filter(e => e.type === "assistant.message")) index.prepare(`INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,
            input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,?,NULL,'gpt-4.1',5000,100,4000,500,?)`)
            .run(id, turn, new Date(Date.parse(reply.timestamp) + 4).toISOString());
    };
    indexed(first, 0);
    const context = { dataDir: path.join(root, "private") }, config = { appDbPath, sessionRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
    let collector = await createCollector(context, { timers: false });
    cleanup.push(() => collector.close());
    await collector.configure({ ...config, usageRecords: true });
    await collector.collectNow();
    const read = async text => (await currentStatePayload(context, await loadBoardState(context))).scenarios.find(s => s.userPrompt?.text === text);
    assert.equal((await read(first[0].data.content)).usage?.total, 10200);
    assert.equal((await collector.status()).config.usageRecordsGrant.file, path.join(root, "session-store.db"));
    // Opening a chat whose project uses the app's other signed-in account changes the selected profile, not the person.
    db.prepare("UPDATE projects SET github_account_id='default'").run();
    indexed(second, 1);
    await appendFile(file, second.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    assert.equal((await read(second[0].data.content)).usage?.total, 10200, "Another account signed in to the same app keeps the approval");
    assert.equal((await collector.status()).usageRecords, "on");
    await collector.close();
    collector = await createCollector(context, { timers: false });
    await collector.collectNow();
    assert.equal((await collector.status()).usageRecords, "on", "The approval stays on after a restart");
    // An approval saved before WIRE named the GitHub user gains that name on the next ordinary save.
    const configFile = path.join(context.dataDir, "collector", "config.json");
    const { user: _user, ...earlierGrant } = JSON.parse(await readFile(configFile, "utf8")).usageRecordsGrant;
    await collector.close();
    await writeFile(configFile, JSON.stringify({ ...JSON.parse(await readFile(configFile, "utf8")), usageRecordsGrant: earlierGrant }));
    collector = await createCollector(context, { timers: false });
    await collector.configure({ ...config, expectedConfigVersion: (await collector.status()).configVersion });
    assert.equal(typeof (await collector.status()).config.usageRecordsGrant.user, "string");
    assert.equal((await collector.status()).config.usageRecordsGrant.account, earlierGrant.account, "The save keeps the approving account");
    // Signing out and back in as the same GitHub user gives the app's account row a new id; the approval stays.
    const approving = db.prepare("SELECT * FROM accounts WHERE id='workspace'").get();
    db.prepare("DELETE FROM accounts WHERE id='workspace'").run();
    db.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?,?)").run(...Object.values({ ...approving, id: "workspace-again" }));
    indexed(resignedIn, 2);
    await appendFile(file, resignedIn.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    assert.equal((await read(resignedIn[0].data.content)).usage?.total, 10200, "Signing back in as the same user keeps the approval");
    assert.equal((await collector.status()).usageRecords, "on");
    // The approving account signs out: reads stop until someone approves again.
    db.prepare("DELETE FROM accounts WHERE id='workspace-again'").run();
    indexed(signedOut, 3);
    await appendFile(file, signedOut.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    assert.equal((await read(signedOut[0].data.content)).usage, null, "A signed-out account's approval doesn't pass to another account");
    assert.equal((await read(first[0].data.content)).usage?.total, 10200, "Totals counted before the change stay");
    assert.equal((await collector.status()).usageRecords, "approval-changed");
    const granted = (await collector.status()).config.usageRecordsGrant;
    await collector.configure({ ...config, pollSeconds: 15, expectedConfigVersion: (await collector.status()).configVersion });
    assert.deepEqual((await collector.status()).config.usageRecordsGrant, granted, "A cadence-only save keeps the original grant and never re-binds it");
    await appendFile(file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: at(69) }) + "\n");
    await collector.collectNow();
    assert.equal((await read(signedOut[0].data.content)).usage, null, "Saving preferences does not restore a signed-out approval");
    assert.equal((await collector.status()).usageRecords, "approval-changed");
    // Approving a CLI source is not an app approval: the signed-out grant stays stopped.
    const cliRoot = path.join(root, "cli-home", "session-state");
    await mkdir(cliRoot, { recursive: true });
    await assert.rejects(collector.configure({ ...config, pollSeconds: 15, cliSources: { "cli-windows": { sessionRoot: cliRoot, paused: false, usageRecords: true } },
        expectedConfigVersion: (await collector.status()).configVersion }), error => error.code === "usage_account_unavailable");
    await collector.configure({ ...config, pollSeconds: 15, cliSources: { "cli-windows": { sessionRoot: cliRoot, paused: false } },
        expectedConfigVersion: (await collector.status()).configVersion });
    assert.deepEqual((await collector.status()).config.usageRecordsGrant, granted);
    assert.equal((await collector.status()).usageRecords, "approval-changed");
    assert.deepEqual(Object.keys((await collector.status()).config.cliSources["cli-windows"]).sort(), ["approvedAt", "paused", "sessionRoot"]);
    await collector.collectNow();
    assert.equal((await read(signedOut[0].data.content)).usage, null, "A CLI save does not restore a signed-out approval");
    await collector.configure({ ...config, pollSeconds: 15, cliSources: {}, expectedConfigVersion: (await collector.status()).configVersion });
    await collector.configure({ ...config, usageRecords: true, expectedConfigVersion: (await collector.status()).configVersion });
    await appendFile(file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: at(70) }) + "\n");
    await collector.collectNow();
    assert.equal((await read(signedOut[0].data.content)).usage?.total, 10200, "A fresh approval for the current account reads again");
    assert.equal((await collector.status()).usageRecords, "on");

    // The approving account signing out between the index read and the commit refuses that commit.
    const third = exchange("Name the invented reviewers.", 80, "e", "f");
    indexed(third, 4);
    const { default: fsSync } = await import("node:fs"), original = fsSync.statSync;
    let switched = false;
    fsSync.statSync = (target, ...rest) => {
        if (!switched && String(target).endsWith("session-store.db")) { switched = true; db.prepare("DELETE FROM accounts WHERE id='default'").run(); }
        return original(target, ...rest);
    };
    syncBuiltinESMExports();
    t.after(() => { fsSync.statSync = original; syncBuiltinESMExports(); });
    await appendFile(file, third.map(e => JSON.stringify(e) + "\n").join(""));
    await assert.rejects(collector.collectNow(), e => [e.code, e.cause?.code].includes("COLLECTION_SOURCE_CHANGED"));
    fsSync.statSync = original; syncBuiltinESMExports();
    assert.ok(switched);
    assert.equal((await read(third[0].data.content))?.usage ?? null, null, "Nothing read under the replaced account is committed");
    await collector.collectNow().catch(() => {});
    assert.equal((await read(third[0].data.content))?.usage ?? null, null);
    assert.equal((await collector.status()).usageRecords, "approval-changed");
});
test("history compatibility: a stale token-record approval stops the next chat's index read within the same pass", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "workiq-usage-two-chats-")), cleanup = [];
    t.after(async () => { for (const close of cleanup.reverse()) await close(); await rm(root, { recursive: true, force: true }); });
    const { db, appDbPath, sessionRoot } = await createProfileSource(root);
    cleanup.push(() => db.close());
    const base = Date.now() - 120000, at = n => new Date(base + n * 1000).toISOString();
    const index = new DatabaseSync(path.join(root, "session-store.db"));
    cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const chats = [];
    for (const [n, text] of [[0, "Summarize the invented launch notes."], [20, "List the invented owners."]]) {
        const id = randomUUID(), a = "a" + n;
        db.prepare("INSERT INTO sessions(id,title,session_type) VALUES(?,?,?)").run(id, "Invented chat", "general_chat");
        const events = [event("user.message", { content: text, delivery: "idle" }), event("assistant.turn_start", { turnId: a }),
            event("assistant.message", { turnId: a, toolRequests: [{ toolCallId: a + "-fetch" }] }), call(a + "-fetch"),
            event("tool.execution_complete", { toolCallId: a + "-fetch", success: true, result: { content: "INVENTED" } }),
            event("assistant.turn_end", { turnId: a })].map((e, k) => ({ ...e, timestamp: at(n + k) }));
        const file = path.join(sessionRoot, id, "events.jsonl");
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, [event("session.start", { sessionId: id, version: 1 }), ...events].map(e => JSON.stringify(e) + "\n").join(""));
        index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(id, text, "Invented answer");
        index.prepare(`INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at)
            VALUES (?,0,NULL,'gpt-4.1',5000,100,4000,500,?)`).run(id, new Date(Date.parse(events[2].timestamp) + 4).toISOString());
        chats.push({ id, text });
    }
    const context = { dataDir: path.join(root, "private") };
    const collector = await createCollector(context, { timers: false });
    cleanup.push(() => collector.close());
    // Approve, then switch the account right after the first index read of the next pass.
    const { default: fsSync } = await import("node:fs"), original = fsSync.statSync;
    const opened = [];
    fsSync.statSync = (target, ...rest) => {
        if (String(target).endsWith("session-store.db")) { opened.push(target); if (opened.length === 1) db.prepare("DELETE FROM accounts WHERE id='workspace'").run(); }
        return original(target, ...rest);
    };
    syncBuiltinESMExports();
    t.after(() => { fsSync.statSync = original; syncBuiltinESMExports(); });
    await collector.configure({ appDbPath, sessionRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, usageRecords: true });
    opened.length = 0;
    await assert.rejects(collector.collectNow(), e => [e.code, e.cause?.code].includes("COLLECTION_SOURCE_CHANGED"));
    fsSync.statSync = original; syncBuiltinESMExports();
    assert.equal(opened.length, 1, "Once the approval is stale, the second chat's index is never opened");
    const scenarios = (await currentStatePayload(context, await loadBoardState(context))).scenarios;
    for (const chat of chats) assert.equal(scenarios.find(s => s.userPrompt?.text === chat.text)?.usage ?? null, null);
    assert.equal((await collector.status()).usageRecords, "approval-changed");
});
test("history compatibility: token records need a positively identified account; an unknown or legacy grant never reads", async t => {
    const app = await installation(t), id = app.session();
    const base = Date.now() - 60000, text = "Summarize the invented launch notes.";
    const batch = [event("user.message", { content: text, delivery: "idle" }), event("assistant.turn_start", { turnId: "a" }),
        event("assistant.message", { turnId: "a", toolRequests: [{ toolCallId: "u-fetch" }] }), call("u-fetch"),
        event("tool.execution_complete", { toolCallId: "u-fetch", success: true, result: { content: "INVENTED" } }), event("assistant.turn_end", { turnId: "a" })];
    batch.forEach((e, n) => { e.timestamp = new Date(base + n * 1000).toISOString(); });
    const file = await logFor(app, id, batch);
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(id, text, "Done");
    index.prepare(`INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at)
        VALUES (?,0,NULL,'gpt-4.1',5000,100,4000,500,?)`).run(id, new Date(Date.parse(batch[2].timestamp) + 4).toISOString());
    index.close();
    const config = { ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    // First connection keeps the default request but connects without token records when the account is unidentified.
    const first = await collector.configure({ ...config, usageRecords: true });
    assert.equal(first.config.usageRecords, false);
    assert.equal(Object.hasOwn(first.config, "usageRecordsGrant"), false);
    assert.equal((await collector.status()).usageRecords, "off");
    // A later explicit request still refuses and leaves the connection unchanged.
    const before = await readFile(path.join(app.context.dataDir, "collector", "config.json"), "utf8");
    await assert.rejects(collector.configure({ ...config, usageRecords: true }), e => e.status === 422 && /can't identify the Copilot account/.test(e.message));
    assert.equal(await readFile(path.join(app.context.dataDir, "collector", "config.json"), "utf8"), before);
    await collector.close();
    const stored = path.join(app.context.dataDir, "collector", "config.json");
    const legacy = JSON.parse(await readFile(stored, "utf8"));
    await writeFile(stored, JSON.stringify({ ...legacy, usageRecords: true, usageRecordsGrant: { file: path.join(app.root, "session-store.db"), account: null } }));
    collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    assert.equal((await collector.status()).usageRecords, "approval-changed", "An unknown account never looks approved");
    await appendFile(file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: new Date(base + 9000).toISOString() }) + "\n");
    await collector.collectNow();
    const record = (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
    assert.equal(record.usage, null, "Unknown never equals unknown");
    assert.equal((await collector.status()).usageRecords, "approval-changed");
});
test("history compatibility: Copilot's token records never replace a total the journal verified", async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("journal-fetch"), model = "gpt-4.1";
    const text = "Compare the invented launch notes.", later = "Now list the invented owners.";
    const receipt = apiCallId => event("session.usage_record", { usage: { apiCallId, model, interactionId: "run-a", inputTokens: 2000, outputTokens: 200 } });
    start.data.turnId = "a1";
    const first = [event("user.message", { messageId: "prompt-a", interactionId: "run-a", content: text, delivery: "idle" }),
        event("assistant.turn_start", { turnId: "a1" }),
        event("assistant.message", { apiCallId: "a-one", turnId: "a1", model, originatingMessageId: "prompt-a", toolRequests: [{ toolCallId: "journal-fetch" }] }), start,
        event("tool.execution_complete", { toolCallId: "journal-fetch", success: true, result: { content: "INVENTED" } }), receipt("a-one"),
        event("assistant.turn_end", { turnId: "a1" }), event("assistant.turn_start", { turnId: "a2" }),
        event("assistant.message", { apiCallId: "a-two", turnId: "a2", model, originatingMessageId: "prompt-a", phase: "final_answer", content: "Invented answer", toolRequests: [] }),
        receipt("a-two"), event("assistant.turn_end", { turnId: "a2" })];
    const base = Date.now() - 60000;
    first.forEach((e, n) => { e.timestamp = new Date(base + n * 100).toISOString(); });
    const file = await logFor(app, id, first);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === text);
    assert.equal((await read()).usage?.total, 4400);
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
            CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
                input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    index.prepare("INSERT INTO turns VALUES (?,0,?,?),(?,1,?,NULL)").run(id, text, "Invented answer", id, later);
    for (const turn of ["a1", "a2"]) index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,NULL,?,9000,900,0,0,?)")
        .run(id, model, new Date(Date.parse(first.find(e => e.data.turnId === turn && e.type === "assistant.message").timestamp) + 4).toISOString());
    index.close();
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5, usageRecords: true,
        expectedConfigVersion: (await collector.status()).configVersion });
    const second = [event("assistant.message", { content: "x".repeat(1100 * 1024) }),
        event("user.message", { messageId: "prompt-b", content: later, delivery: "idle" }), call("later-fetch")];
    second.forEach((e, n) => { e.timestamp = new Date(base + 5000 + n * 100).toISOString(); });
    await appendFile(file, second.map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const record = await read();
    assert.equal(record.usage?.total, 4400);
    assert.equal(record.usageBasis, undefined);
});
// Two invented chats read in full before token records were approved: one the app's records can count, one they can't.
async function readChatsWithoutTotals(t, { stopped = false, unidentified = false, noncanonical = false } = {}) {
    const app = await installation(t, { profile: true }), id = app.session(), other = app.session();
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    app.cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const text = "Summarize the invented launch notes.", base = Date.now() - 60000;
    const exchange = (prompt, callId) => [event("user.message", { content: prompt, delivery: "idle" }),
        event("assistant.turn_start", { turnId: "a" }), event("assistant.message", { turnId: "a", toolRequests: [{ toolCallId: callId }] }), call(callId),
        event("tool.execution_complete", { toolCallId: callId, success: true, result: { content: "INVENTED" } }), event("assistant.turn_end", { turnId: "a" }),
        event("assistant.turn_start", { turnId: "b" }), event("assistant.message", { turnId: "b", content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "b" })];
    const batch = exchange(text, "indexed-fetch"), unmatched = exchange("Find the invented budget.", "unmatched-fetch");
    if (stopped) batch.find(e => e.type === "tool.execution_complete").data = {
        toolCallId: "indexed-fetch", success: false, error: { message: "The request timed out." },
    };
    // A large entry WIRE can't identify, inside the indexed exchange.
    if (unidentified) batch.splice(-1, 0, event("assistant.message", { turnId: "b", content: "x".repeat(1100 * 1024) }));
    [...batch, ...unmatched].forEach((e, n) => { e.timestamp = new Date(base + n * 1000).toISOString(); });
    const after = turn => new Date(Date.parse(batch.find(e => e.data.turnId === turn && e.type === "assistant.message").timestamp) + 4).toISOString();
    index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(id, text, stopped ? null : "Invented answer");
    const usage = index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,0,NULL,'gpt-4.1',?,?,?,?,?)");
    usage.run(id, 5000, 100, 4000, 500, after("a"));
    usage.run(id, 6000, 300, 5500, 400, after("b"));
    const file = await logFor(app, id, batch);
    const otherFile = await logFor(app, other, unmatched);
    if (noncanonical) {
        // Valid but not byte-identical to JSON.stringify, beyond 16 KiB: the indexed reply is unambiguous, the other chat's
        // answer repeats a key.
        const pad = (name, match, edit) => readFile(name, "utf8").then(body => writeFile(name, body.split("\n")
            .map(line => line.includes(match) ? edit(line.replace(',"data":', ", " + " ".repeat(18000) + '"data":')) : line).join("\n")));
        await pad(file, '"content":"Invented answer"', line => line);
        await pad(otherFile, '"content":"Invented answer"', line => line.replace('"toolRequests":[]', '"toolRequests":[],"toolRequests":[]'));
    }
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const settings = { ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 };
    await collector.configure(settings);
    await collector.collectNow();
    await collector.configure({ ...settings, usageRecords: true, expectedConfigVersion: (await collector.status()).configVersion });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === text);
    assert.equal((await read()).usage, null, "A chat WIRE already read stays unmeasured until it changes");
    const counting = createUsageRecordCountController(app.context);
    return { app, id, other, unmatched, file, index, usage, text, settings, counting, read, after: ms => new Date(Date.parse(unmatched.at(-1).timestamp) + ms).toISOString(),
        collector: () => collector, restart: async () => { await collector.close(); collector = await createCollector(app.context, { timers: false }); app.cleanup.push(() => collector.close()); } };
}
test("history compatibility: token counting declines new historical work, but existing receipts remain private and readable", async t => {
    const f = await readChatsWithoutTotals(t);
    const before = await loadBoardState(f.app.context);
    const operationId = randomUUID(), receiptToken = "a".repeat(64);
    const owner = "invented-owner";
    for (const input of [{}, { source: "chat-log", scenarioId: before.evidence[0].scenarioId }]) {
        await assert.rejects(f.counting.preview(owner, input), { code: "USAGE_COUNT_RETIRED" });
    }
    await assert.rejects(f.counting.confirm(owner, { operationId, confirmed: true }), { code: "USAGE_COUNT_RETIRED" });
    assert.deepEqual((await loadBoardState(f.app.context)).evidence, before.evidence);
    const { deletionHash } = await import("../../lib/deletion-identities.mjs");
    const receipt = { operationId, phase: "complete", counts: { interactions: 1, tokens: 11400 } };
    await updateBoardState(f.app.context, state => {
        state.usageRecordCounts = { schemaVersion: 1, operations: { [operationId]: { ...receipt,
            ownerHash: deletionHash(owner), receiptHash: deletionHash(receiptToken) } } };
    });
    await f.restart();
    await assert.rejects(f.counting.status("other", { operationId }), { status: 403 });
    assert.deepEqual(await f.counting.status("other", { operationId, receiptToken }), receipt);
    assert.deepEqual(await f.counting.confirm(owner, { operationId, confirmed: true }), receipt);
    assert.deepEqual((await loadBoardState(f.app.context)).evidence, before.evidence);
});

test("history compatibility: an unchanged chat and an unrelated append leave absent totals and reasons alone", async t => {
    const f = await readChatsWithoutTotals(t);
    // A record saved without a total or a reason, as WIRE kept interactions before it counted tokens.
    await replaceEvidence(f.app.context, (evidence, importCoverage) => ({ importCoverage, records: evidence.map(r => {
        if (r.userPrompt?.text !== f.text) return r;
        const { usageCalls, usageGap, ...rest } = r;
        return rest;
    }) }));
    assert.equal((await f.read()).usageGap, undefined);
    await f.collector().collectNow();
    const unchanged = await f.read();
    assert.equal(unchanged.usage, null, "Explaining the gap never counts tokens");
    assert.equal(unchanged.usageGap, undefined);
    const text = scenario => {
        const nodes = [], el = (tag, cls, value) => { const node = { textContent: value ?? "", append: (...c) => nodes.push(...c), classList: { add() {} } }; nodes.push(node); return node; };
        createUsageReading({}).usageReading(el, el("div"), scenario, String, () => "");
        return nodes.map(n => n.textContent).join(" ");
    };
    assert.doesNotMatch(text(unchanged), /hasn't counted tokens for this interaction since it read this chat/);
    await f.collector().collectNow();
    assert.equal((await f.read()).usageGap, undefined);
    await appendFile(f.file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: f.after(100) }) + "\n");
    await f.collector().collectNow();
    assert.equal((await f.read()).usageGap, undefined);
    assert.equal((await f.read()).usage, null);
});
// An invented chat with two exchanges and their own model receipts, read and counted by the current collector.
// `padding` earlier entries of 800 KiB each come before either prompt.
async function chatReadBeforeCounting(t, padding = 0, conflictAfterPadding = false, paddingAfter = conflictAfterPadding, budgetDaysAgo = 0, rewrite = null) {
    const app = await installation(t), id = app.session(), model = "example";
    const exchange = (label, input) => {
        const run = randomUUID(), msg = randomUUID(), turnId = `${label}-turn`, apiCallId = `${label}-api`, start = call(`${label}-fetch`);
        start.data.turnId = turnId;
        const data = { model, turnId, originatingMessageId: msg, interactionId: run };
        return [event("user.message", { content: `Read the invented ${label} notes.`, interactionId: run, messageId: msg, delivery: "idle" }),
            event("assistant.message", { ...data, apiCallId, toolRequests: [{ toolCallId: start.data.toolCallId }] }), start,
            event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: true, result: { content: "INVENTED" } }),
            event("session.usage_record", { usage: { model, interactionId: run, apiCallId, inputTokens: input, outputTokens: 7 } }),
            event("session.usage_record", { usage: { model, interactionId: run, apiCallId: `${label}-final`, inputTokens: 11, outputTokens: 7 } }),
            event("assistant.message", { ...data, apiCallId: `${label}-final`, phase: "final_answer", toolRequests: [] }),
            event("assistant.turn_end", { turnId })];
    };
    const filler = "x".repeat(800 * 1024);
    const pad = Array.from({ length: padding }, () => event("session.info", { infoType: "note", message: filler }));
    const budgetExchange = exchange("budget", 73);
    const batch = [...(paddingAfter ? [] : pad), ...budgetExchange, ...exchange("travel", 40),
        event("user.message", { content: "Separate invented note.", interactionId: randomUUID(), messageId: randomUUID(), delivery: "queued" }),
        ...(paddingAfter ? pad : []), ...(conflictAfterPadding ? [event("session.usage_record", {
            usage: { ...budgetExchange[4].data.usage, inputTokens: 900 },
        })] : [])];
    batch.forEach((e, n) => { e.timestamp = new Date(Date.now() - 60000 + n * 10).toISOString(); });
    // An earlier day for the budget exchange lets a date-range deletion select it alone.
    if (budgetDaysAgo) budgetExchange.forEach((e, n) => { e.timestamp = new Date(Date.now() - budgetDaysAgo * 86400000 + n * 10).toISOString(); });
    const file = await logFor(app, id, batch);
    if (rewrite) await writeFile(file, rewrite(await readFile(file, "utf8"), budgetExchange));
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const dir = path.join(app.context.dataDir, "collector"), indexFile = path.join(dir, "index.json");
    const sourceIndex = async () => JSON.parse(await readFile(indexFile, "utf8")).sources[id];
    const settle = async () => { do await collector.collectNow(); while ((await sourceIndex()).cursor.backlogBytes); };
    await settle();
    const records = async () => (await loadBoardState(app.context)).evidence.filter(r => r.sourceSessionId === id);
    const budget = r => r.userPrompt.text.includes("budget"), travel = r => r.userPrompt.text.includes("travel");
    // What Analyze reads for each interaction.
    const shown = async match => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios
        .find(s => s.sourceSessionId === id && match(s));
    const counted = await records();
    assert.equal(counted.length, 2);
    if (conflictAfterPadding || rewrite)
        assert.equal(counted.find(travel).usageCalls.reduce((n, c) => n + c.tokens.input + c.tokens.output, 0), 65);
    else assert.deepEqual(counted.map(r => r.usageCalls.reduce((n, c) => n + c.tokens.input + c.tokens.output, 0)), [98, 65]);
    const forget = () => replaceEvidence(app.context, (evidence, importCoverage) => ({ importCoverage, records: evidence.map(r => {
        if (!budget(r)) return r;
        const { usageCalls, usageGap, ...rest } = r;
        return rest;
    }) }));
    const journal = async () => { const info = await stat(file); return [info.size, info.mtimeMs]; };
    const before = await journal();
    // Model a chat WIRE read before it kept model receipts: the budget prompt has no total and no reason, the checkpoint
    // has no receipts and the chat was never qualified for counting. The chat log itself is untouched.
    await collector.close();
    const index = JSON.parse(await readFile(indexFile, "utf8"));
    delete index.sources[id].usageQualification;
    await writeFile(indexFile, JSON.stringify(index));
    const checkpointFile = path.join(dir, index.fingerprint, `${id}.json`), checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
    checkpoint.events = checkpoint.events.filter(e => e.type !== "session.usage_record");
    await writeFile(checkpointFile, JSON.stringify(checkpoint));
    await forget();
    collector = await createCollector(app.context, { timers: false });
    return { app, id, dir, indexFile, file, model, counted, records, budget, travel, shown, forget, sourceIndex, settle, before, journal,
        collector: () => collector,
        reopen: async () => { await collector.close(); collector = await createCollector(app.context, { timers: false }); } };
}
test("history compatibility: a pending recount from an earlier release skips consumed bytes and still collects the next prompt", async t => {
    const f = await chatReadBeforeCounting(t);
    await f.collector().close();
    const index = JSON.parse(await readFile(f.indexFile)), source = index.sources[f.id];
    const file = path.join(f.dir, index.fingerprint, `${f.id}.json`);
    const checkpoint = JSON.parse(await readFile(file));
    const first = (await readFile(f.file, "utf8")).split("\n")[0] + "\n";
    const offset = Buffer.byteLength(first);
    source.usageQualifying = { version: 1, stamp: source.fileStamp };
    source.cursor = checkpoint.cursor = { ...source.cursor, offset, anchor: createHash("sha256").update(Buffer.from(first).subarray(-128)).digest("hex"),
        backlogBytes: source.cursor.logBytes - offset };
    checkpoint.events = [];
    await writeFile(file, JSON.stringify(checkpoint));
    await writeFile(f.indexFile, JSON.stringify(index));
    await f.reopen();
    const before = await f.records();
    const next = [event("user.message", { content: "Invented new activity." }), call("new-lookup")].map(e => JSON.stringify(e) + "\n").join("");
    await appendFile(f.file, next);
    const check = await f.collector().collectNow();
    assert.equal(check.metrics.lastBytesRead, Buffer.byteLength(next));
    assert.equal((await f.sourceIndex()).cursor.offset, (await stat(f.file)).size);
    const after = await f.records();
    assert.deepEqual(after.filter(r => r.toolCalls[0].toolCallId !== "new-lookup"), before);
    assert.equal(after.at(-1).toolCalls[0].toolCallId, "new-lookup");
});

test("admission: an unchanged idle chat never shows a total before a later existing conflicting charge is read", async t => {
    const f = await chatReadBeforeCounting(t, 6, true);
    const read = async () => {
        const row = await f.shown(f.budget), sibling = await f.shown(f.travel), source = await f.sourceIndex();
        return { total: row.usage?.total ?? null, gap: row.usageGap ?? null, sibling: sibling.usage?.total ?? null,
            offset: source.cursor.offset, backlog: source.cursor.backlogBytes, dropped: source.cursor.droppedBytes,
            pending: source.usageQualifying?.version ?? null, qualified: source.usageQualification ?? null };
    };
    const before = await read();
    assert.equal(before.total, null); assert.equal(before.offset, f.before[0]); assert.equal(before.backlog, 0);
    await f.collector().collectNow();
    const partial = await read();
    assert.ok(partial.backlog > 0 && partial.pending === 1 && partial.qualified === null);
    assert.deepEqual(await f.journal(), f.before);
    await f.reopen();
    const reopened = await read();
    await f.settle();
    const complete = await read();
    assert.deepEqual(await f.journal(), f.before);
    t.diagnostic(JSON.stringify({ before, partial, reopened, complete }));
    assert.deepEqual([before.sibling, partial.sibling, reopened.sibling, complete.sibling], [65, 65, 65, 65]);
    assert.equal(partial.total, null, "Analyze must not publish the early 98-token reading from an incomplete idle requalification");
    assert.equal(reopened.total, null);
    assert.equal(complete.total, null); assert.equal(complete.gap, "conflicting-receipt");
});
test("admission: an early valid count in an unchanged idle chat is published once, only after the last part", async t => {
    const f = await chatReadBeforeCounting(t, 6, false, true);
    const total = async () => (await f.shown(f.budget)).usage?.total ?? null;
    await f.collector().collectNow();
    const pending = await f.sourceIndex();
    assert.ok(pending.cursor.backlogBytes > 0);
    assert.deepEqual(Object.keys(pending.usageQualifying).sort(), ["stamp", "version"], "The pending marker names no interaction or receipt");
    assert.equal(await total(), null, "Read but not yet published");
    assert.equal((await f.records()).find(f.budget).usageCalls, undefined, "Nothing is saved on the interaction");
    await f.reopen();
    assert.equal(await total(), null);
    await f.settle();
    assert.equal(await total(), 98, "The receipt read in the first part is kept until the end");
    assert.deepEqual((await f.records()).find(f.budget).usageCalls, f.counted.find(f.budget).usageCalls);
    assert.equal((await f.shown(f.travel)).usage.total, 65);
    const done = await f.sourceIndex();
    assert.equal(done.usageQualification, 1);
    assert.equal(done.usageQualifying, undefined, "Nothing held remains after publication");
    assert.deepEqual(await f.journal(), f.before);
});
test("admission: deleting an interaction during an idle reread removes what was read for it at once, with no later collection", async t => {
    const f = await chatReadBeforeCounting(t, 6, false, true, 3);
    await f.collector().collectNow();
    assert.ok((await f.sourceIndex()).cursor.backlogBytes > 0, "The reread is between parts");
    const budget = (await f.records()).find(f.budget), travel = (await f.records()).find(f.travel);
    const checkpointFile = path.join(f.dir, JSON.parse(await readFile(f.indexFile, "utf8")).fingerprint, `${f.id}.json`);
    assert.match(await readFile(checkpointFile, "utf8"), /budget-api/, "The first part read the budget receipts into the checkpoint");
    // Collection doesn't run again while the deletion commits.
    await f.collector().close();
    const day = new Date(Date.parse(budget.userPrompt.sourceTimestamp)).toISOString().slice(0, 10);
    const deletion = createDeletionController(f.app.context);
    const preview = await deletion.preview("panel", { scope: "range", from: day, to: day, timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("panel", { operationId: preview.operationId, confirmed: true });
    const traces = async () => {
        const stored = [await readFile(f.indexFile, "utf8"), await readFile(checkpointFile, "utf8"), JSON.stringify(await loadBoardState(f.app.context))].join("\n");
        return ["budget-api", "budget-final", budget.scenarioId, ...f.counted.find(f.budget).usageCalls.map(c => c.receiptId)]
            .filter(value => stored.includes(value));
    };
    assert.deepEqual(await traces(), [], "No identifier read for the deleted interaction survives the deletion commit");
    assert.deepEqual((await f.records()).map(r => r.scenarioId), [travel.scenarioId]);
    assert.deepEqual((await f.records())[0].usageCalls, travel.usageCalls, "The unselected interaction keeps its total");
    assert.match(await readFile(checkpointFile, "utf8"), /travel-api/, "Its receipts stay");
    // Resuming the reread after a restart doesn't bring it back.
    await f.reopen();
    await f.settle();
    assert.deepEqual(await traces(), []);
    assert.deepEqual((await f.records()).map(r => r.scenarioId), [travel.scenarioId]);
    assert.equal((await f.shown(f.travel)).usage.total, 65);
    assert.deepEqual(await f.journal(), f.before);
});
test("history compatibility: counting an unchanged chat again follows the live originals' log conditions", async t => {
    // The budget exchange's tool result rewritten with different JSON spacing and 400 KiB of content, as Copilot can write it.
    const spaced = (text, exchange) => text.split("\n").map(line => line.includes(`"id":"${exchange[3].id}"`)
        ? line.replace('"content":"INVENTED"', `"content" :  "${"r".repeat(400 * 1024)}"`).replace(',"data":', ',  "data" : ') : line).join("\n");
    // An entry over 1 MiB WIRE can't identify, before the budget prompt or inside its exchange.
    const large = position => (text, exchange) => {
        const entry = JSON.stringify({ id: randomUUID(), type: "assistant.message", timestamp: exchange[0].timestamp,
            data: { content: "x".repeat(1100 * 1024) } });
        const at = position === "inside" ? exchange[3].id : exchange[0].id;
        return text.split("\n").flatMap(line => line.includes(`"id":"${at}"`) ? position === "inside" ? [line, entry] : [entry, line] : [line]).join("\n");
    };
    const outcome = {};
    for (const [name, rewrite] of [["reformatted", spaced], ["large-before", large("before")], ["large-inside", large("inside")]]) {
        const f = await chatReadBeforeCounting(t, 0, false, false, 0, rewrite);
        const before = await f.shown(f.budget);
        await f.settle();
        const after = await f.shown(f.budget);
        outcome[name] = { before: [before.usage?.total ?? null, before.usageGap ?? null], after: [after.usage?.total ?? null, after.usageGap ?? null],
            sibling: (await f.shown(f.travel)).usage?.total ?? null, qualified: (await f.sourceIndex()).usageQualification ?? null };
        assert.deepEqual(await f.journal(), f.before);
    }
    t.diagnostic(JSON.stringify(outcome));
    assert.deepEqual(outcome.reformatted, { before: [null, null], after: [98, null], sibling: 65, qualified: 1 },
        "A differently spelled long line doesn't stop ordinary counting");
    assert.deepEqual(outcome["large-before"], { before: [null, null], after: [98, null], sibling: 65, qualified: 1 },
        "A large entry outside the exchange doesn't stop it");
    assert.equal(outcome["large-inside"].after[0], null, "A large unidentified entry inside the exchange still prevents a total");
    assert.notEqual(outcome["large-inside"].after[1], "not-counted-since-read", "The reason now names the gap");
});
test("history compatibility: counting an unchanged chat again isn't blocked by a credential withheld from the next prompt", async t => {
    // A separate prompt carrying an invented credential right after the budget exchange, before the travel prompt.
    const withheld = (text, exchange) => {
        const entry = JSON.stringify({ id: randomUUID(), type: "user.message", timestamp: exchange.at(-1).timestamp,
            data: { content: "Use ghp_" + "a".repeat(36) + " for the invented repository.", interactionId: randomUUID(), messageId: randomUUID(), delivery: "idle" } });
        return text.split("\n").flatMap(line => line.includes(`"id":"${exchange.at(-1).id}"`) ? [line, entry] : [line]).join("\n");
    };
    const f = await chatReadBeforeCounting(t, 0, false, false, 0, withheld);
    assert.equal((await f.shown(f.budget)).usage, null);
    await f.settle();
    assert.equal((await f.shown(f.budget)).usage?.total, 98, "The withheld prompt bounds the exchange without hiding its calls");
    assert.equal((await f.shown(f.travel)).usage?.total, 65);
    assert.doesNotMatch(JSON.stringify(await loadBoardState(f.app.context)), /ghp_/);
    assert.deepEqual(await f.journal(), f.before);
});
// About 5 MiB of later, ordinary prompts and replies: more parts and more events than the saved context keeps.
const laterFollowUps = (text, exchange, conflict = false) => text + Array.from({ length: 1900 }, (_, n) => {
    const msg = randomUUID(), run = randomUUID(), at = new Date(Date.now() - 1000).toISOString();
    return [JSON.stringify({ id: randomUUID(), type: "user.message", timestamp: at, data: { content: `Invented follow-up ${n}.`, interactionId: run, messageId: msg, delivery: "idle" } }),
        JSON.stringify({ id: randomUUID(), type: "assistant.message", timestamp: at, data: { content: "a".repeat(2600), originatingMessageId: msg, interactionId: run, toolRequests: [] } })].join("\n");
}).join("\n") + "\n" + (conflict ? JSON.stringify({ ...exchange[4], id: randomUUID(), timestamp: new Date().toISOString(),
    data: { usage: { ...exchange[4].data.usage, inputTokens: 900 } } }) + "\n" : "");
for (const mode of ["valid", "late conflict", "deleted"]) test(`admission: an early exchange in a long idle chat is decided only at the last part (${mode})`, async t => {
    const f = await chatReadBeforeCounting(t, 0, false, false, mode === "deleted" ? 3 : 0, (text, exchange) => laterFollowUps(text, exchange, mode === "late conflict"));
    const budget = (await f.records()).find(f.budget), travel = (await f.records()).find(f.travel);
    const expected = f.counted.find(f.budget).usageCalls;
    if (mode !== "late conflict") assert.equal(expected.length, 2);
    await f.collector().collectNow();
    assert.ok((await f.sourceIndex()).cursor.backlogBytes > 0, "The reread needs more than one part");
    assert.equal((await f.shown(f.budget)).usage, null, "No interim total");
    assert.equal((await f.records()).find(f.budget).usageCalls, undefined);
    if (mode === "deleted") {
        await f.collector().close();
        const day = new Date(Date.parse(budget.userPrompt.sourceTimestamp)).toISOString().slice(0, 10);
        const deletion = createDeletionController(f.app.context);
        const preview = await deletion.preview("panel", { scope: "range", from: day, to: day, timeContext: { timeZone: "UTC", locale: "en-US" } });
        await deletion.confirm("panel", { operationId: preview.operationId, confirmed: true });
        // Deletion keeps a deleted prompt only as a content-free boundary, as it does for any chat.
        const boundary = async () => { const fingerprint = JSON.parse(await readFile(f.indexFile, "utf8")).fingerprint;
            return JSON.parse(await readFile(path.join(f.dir, fingerprint, `${f.id}.json`), "utf8")).events
                .filter(e => e.id === budget.userPrompt.sourceEventId).map(e => ({ ...e, timestamp: undefined })); };
        assert.deepEqual(await boundary(), [{ id: budget.userPrompt.sourceEventId, type: "user.message", timestamp: undefined, data: { content: null } }]);
        const traces = async () => {
            const index = await readFile(f.indexFile, "utf8"), fingerprint = JSON.parse(index).fingerprint;
            const files = { index, checkpoint: await readFile(path.join(f.dir, fingerprint, `${f.id}.json`), "utf8"), state: JSON.stringify(await loadBoardState(f.app.context)) };
            const names = { "budget-api": "budget-api", "budget-final": "budget-final", scenario: budget.scenarioId,
                ...Object.fromEntries(expected.map((c, n) => [`receipt${n}`, c.receiptId])) };
            return Object.entries(names).flatMap(([name, value]) => Object.entries(files).filter(([, text]) => text.includes(value)).map(([file]) => `${name}@${file}`));
        };
        assert.deepEqual(await traces(), [], "Nothing staged for the deleted interaction survives the deletion commit");
        await f.reopen();
        await f.settle();
        assert.deepEqual(await traces(), [], "Finishing the reread doesn't bring it back");
        assert.deepEqual((await f.records()).map(r => r.scenarioId), [travel.scenarioId]);
        assert.equal((await f.shown(f.travel)).usage.total, 65);
        return;
    }
    await f.reopen();
    assert.equal((await f.shown(f.budget)).usage, null, "Still no interim total after a restart");
    await f.settle();
    const shown = await f.shown(f.budget);
    if (mode === "late conflict") {
        assert.equal(shown.usage, null, "A later conflicting charge withholds the total");
        assert.equal(shown.usageGap, "conflicting-receipt");
    } else {
        assert.deepEqual((await f.records()).find(f.budget).usageCalls, expected, "Exactly the same 2 calls, once");
        assert.equal(shown.usage.total, 98);
    }
    assert.equal((await f.shown(f.travel)).usage.total, 65);
    assert.equal((await f.sourceIndex()).usageQualification, 1);
    const settled = await f.records();
    await f.reopen();
    await f.collector().collectNow();
    assert.deepEqual(await f.records(), settled, "Reopening and collecting again changes nothing");
    assert.deepEqual(await f.journal(), f.before);
});
test("admission: two withheld exchanges do not exceed the checkpoint budget on a partial idle reread", async t => {
    const rewrite = text => text.split("\n").map(line => {
        if (!line) return line;
        const row = JSON.parse(line);
        if (row.type === "user.message" && row.data.content.startsWith("Read the invented ")) {
            row.data.content += " Short invented passage.".repeat(13500);
        }
        return JSON.stringify(row);
    }).join("\n");
    const f = await chatReadBeforeCounting(t, 6, false, true, 0, rewrite);
    await replaceEvidence(f.app.context, (rows, importCoverage) => ({
        importCoverage, records: rows.map(({usageCalls, usageGap, ...r}) => r),
    }));
    const records=await f.records();
    assert.equal(records.length,2);
    assert.ok(records.every(r => Buffer.byteLength(r.userPrompt.text) < TAIL_LIMITS.maxContextBytes));
    const file=path.join(f.dir,JSON.parse(await readFile(f.indexFile,"utf8")).fingerprint,`${f.id}.json`);
    const initial=JSON.parse(await readFile(file,"utf8"));
    assert.equal(contextFits(initial.events),true,"The input checkpoint was within the supported contract");
    await f.collector().collectNow();
    const after=JSON.parse(await readFile(file,"utf8")), source=await f.sourceIndex();
    const latest=after.events.findLast(e=>e.type==="user.message"||e.type==="wire.history_gap");
    const generalBytes=Buffer.byteLength(JSON.stringify(after.events.filter(e=>e!==latest)));
    const totals=await Promise.all([f.budget,f.travel].map(async match=>(await f.shown(match)).usage?.total??null));
    t.diagnostic(JSON.stringify({checkpointFits:contextFits(after.events),generalBytes,limit:TAIL_LIMITS.maxContextBytes,
        targetPromptsRetained:after.events.filter(e=>records.some(r=>r.userPrompt.sourceEventId===e.id)).length,
        recordCount:records.length,pending:!!source.usageQualifying,backlog:source.cursor.backlogBytes,totals}));
    assert.deepEqual(totals,[null,null]);
    assert.deepEqual(await f.journal(),f.before);
    assert.ok(contextFits(after.events),"Both proofs must share an enforced bound; don't persist an oversized checkpoint for an idle reread");
    // Every later part stays within the bound, collection reaches the end and only an exchange that fit is counted.
    for (let n = 0; n < 6 && (await f.sourceIndex()).cursor.backlogBytes; n++) {
        await f.collector().collectNow();
        assert.ok(contextFits(JSON.parse(await readFile(file, "utf8")).events));
    }
    const done = await f.sourceIndex();
    assert.equal(done.cursor.backlogBytes, 0); assert.equal(done.error ?? null, null); assert.equal(done.usageQualification, 1);
    const budget = await f.shown(f.budget), travel = await f.shown(f.travel);
    t.diagnostic(JSON.stringify({ budget: [budget.usage?.total ?? null, budget.usageGap ?? null], travel: [travel.usage?.total ?? null, travel.usageGap ?? null] }));
    // The travel exchange fits; the budget exchange's proof would include the travel prompt that ends it, so it doesn't.
    assert.equal(travel.usage?.total, 65, "The exchange that fit is counted once");
    assert.equal(budget.usage, null, "The exchange that didn't fit stays unavailable");
    assert.ok(budget.usageGap && budget.usageGap !== "not-counted-since-read", "and says why");
    assert.deepEqual(await f.journal(), f.before);
});
test("history compatibility: an unchanged chat read before counting improved is counted once from its own receipts", async t => {
    const f = await chatReadBeforeCounting(t);
    await f.collector().collectNow();
    assert.deepEqual(await f.journal(), f.before, "Nothing was written to the chat log");
    const requalified = await f.records();
    assert.deepEqual(requalified.find(f.budget).usageCalls, f.counted.find(f.budget).usageCalls, "The same receipts, counted once");
    assert.equal(requalified.find(f.budget).usageGap, null);
    assert.deepEqual(requalified.find(f.travel).usageCalls, f.counted.find(f.travel).usageCalls, "An existing total is unchanged");
    assert.equal((await f.shown(f.budget)).usage.total, 98);
    assert.equal((await f.shown(f.travel)).usage.total, 65);
    assert.equal((await f.sourceIndex()).usageQualification, 1);
    await f.collector().collectNow();
    assert.deepEqual(await f.records(), requalified, "A second unchanged check changes nothing");
    // Once qualified under the current counting rules, an unchanged chat is not read again.
    await f.forget();
    await f.collector().collectNow();
    const settled = await f.shown(f.budget);
    assert.equal(settled.usage, null);
    assert.equal(settled.usageGap, "not-counted-since-read");
});
test("history compatibility: counting an unchanged chat again continues across read parts and a restart", async t => {
    const f = await chatReadBeforeCounting(t, 6);
    await f.collector().collectNow();
    const pending = await f.sourceIndex();
    assert.ok(pending.cursor.backlogBytes > 0 && pending.cursor.droppedBytes === 0, "The first part starts at byte 0 and stops before the prompts");
    assert.equal(pending.usageQualification, undefined, "A partial reread doesn't qualify the chat");
    assert.equal(pending.usageQualifying?.version, 1);
    const partial = await f.records();
    assert.equal(partial.find(f.budget).usageCalls, undefined, "No count before its exchange is read");
    assert.deepEqual(partial.find(f.travel).usageCalls, f.counted.find(f.travel).usageCalls);
    await f.reopen();
    await f.settle();
    const done = await f.sourceIndex();
    assert.equal(done.usageQualification, 1);
    assert.equal(done.usageQualifying, undefined);
    assert.deepEqual((await f.records()).find(f.budget).usageCalls, f.counted.find(f.budget).usageCalls);
    assert.deepEqual((await f.records()).find(f.travel).usageCalls, f.counted.find(f.travel).usageCalls);
    assert.equal((await f.shown(f.budget)).usage.total, 98);
    assert.deepEqual(await f.journal(), f.before);
});
test("history compatibility: a chat that changes while it's counted again follows the ordinary rules", async t => {
    const f = await chatReadBeforeCounting(t, 6);
    await f.collector().collectNow();
    assert.ok((await f.sourceIndex()).usageQualifying?.stamp, "Existing totals are protected only while the log is unchanged");
    // A later charge for the travel request that disagrees with the one already counted.
    await appendFile(f.file, JSON.stringify(event("session.usage_record", { usage: { model: f.model, apiCallId: "travel-api",
        interactionId: randomUUID(), inputTokens: 900, outputTokens: 7 } })) + "\n");
    await f.settle();
    const travel = await f.shown(f.travel);
    assert.equal(travel.usage, null, "A contradicted total is not kept");
    assert.equal(travel.usageGap, "conflicting-receipt");
    assert.equal((await f.sourceIndex()).usageQualifying, undefined, "The interrupted reread is abandoned and its held results discarded");
    // The budget exchange was read whole after the change, so the ordinary rules count it.
    assert.equal((await f.shown(f.budget)).usage.total, 98);
    // Once the chat is idle again, a new reread from byte 0 qualifies it; the contradicted request stays withheld.
    await f.settle();
    assert.equal((await f.shown(f.budget)).usage.total, 98);
    assert.equal((await f.shown(f.travel)).usage, null);
    assert.equal((await f.sourceIndex()).usageQualification, 1);
});
test("history compatibility: a chat log over the first-read limit is not counted again from part of its history", async t => {
    const f = await chatReadBeforeCounting(t, 82);
    const before = await f.sourceIndex();
    assert.ok(before.cursor.droppedBytes > 0);
    await f.collector().collectNow();
    const after = await f.sourceIndex();
    assert.deepEqual(after.cursor, before.cursor, "The log is not read again");
    assert.equal(after.usageQualifying, undefined);
    const budget = await f.shown(f.budget);
    assert.equal(budget.usage, null);
    assert.equal(budget.usageGap, "not-counted-since-read");
    assert.equal((await f.shown(f.travel)).usage.total, 65);
});
// As on two real chats of 67 and 104 MiB: WIRE read each from its start as it grew, before it counted tokens.
test("history compatibility: a chat log that grew past the first-read limit, read whole from its start, is counted again once", { timeout: 120000 }, async t => {
    const f = await chatReadBeforeCounting(t);
    const filler = "x".repeat(800 * 1024);
    await appendFile(f.file, Array.from({ length: 82 }, () => JSON.stringify({ ...event("session.info", { infoType: "note", message: filler }),
        timestamp: new Date().toISOString() }) + "\n").join(""));
    await f.settle();
    const grown = await f.sourceIndex();
    assert.ok(grown.cursor.offset > TAIL_LIMITS.initialFileBytes && grown.cursor.droppedBytes === 0);
    await f.settle();
    await f.settle();
    assert.equal((await f.shown(f.budget)).usage.total, 98);
    assert.equal((await f.shown(f.travel)).usage.total, 65);
    assert.equal((await f.sourceIndex()).usageQualification, 1);
    assert.equal((await f.collector().collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
});
test("history compatibility: a saved interaction from before the window that WIRE never counted is counted once, and nothing else changes", async t => {
    const f = await chatReadBeforeCounting(t, 6, false, true, 10);
    await f.collector().configure({ ...f.app.config, approved: true, enabled: true, windowDays: 7, pollSeconds: 5 });
    const before = await f.records();
    assert.equal(before.find(f.budget).usageCalls, undefined);
    await f.settle();
    await f.settle();
    const after = await f.records();
    const { usageCalls, usageGap, usageBaseline, ...rest } = after.find(f.budget);
    assert.deepEqual(usageCalls, f.counted.find(f.budget).usageCalls);
    assert.equal(usageGap ?? null, null);
    const { usageGap: _gap, usageBaseline: _baseline, ...restBefore } = before.find(f.budget);
    assert.deepEqual(rest, restBefore, "Only the total and its baseline change");
    assert.deepEqual(after.find(f.travel), before.find(f.travel));
    assert.equal((await f.sourceIndex()).savedUsageQualification, 1);
    assert.equal((await f.collector().collectNow()).metrics.lastBytesRead, 0, "The chat is read again only once");
    assert.deepEqual(await f.journal(), f.before);
});
test("history compatibility: a stopped exchange keeps its recorded usage after the next indexed prompt and restart", async t => {
    const f = await readChatsWithoutTotals(t, { stopped: true }), next = "Check a different invented request.";
    f.index.prepare("INSERT INTO turns VALUES (?,1,?,NULL)").run(f.id, next);
    const later = [event("user.message", { content: next, delivery: "idle" }),
        ...Array.from({ length: 155 }, (_, i) => [
            event("assistant.turn_start", { turnId: `later-${i}` }), event("assistant.turn_end", { turnId: `later-${i}` }),
        ]).flat()];
    await appendFile(f.file, later.map((e, i) => JSON.stringify({ ...e, timestamp: f.after(100 + i) }) + "\n").join(""));
    await f.collector().collectNow();
    assert.equal((await f.read()).usage?.total, 11400);
    await f.restart();
    await appendFile(f.file, JSON.stringify({ ...event("session.info", {}), timestamp: f.after(1000) }) + "\n");
    await f.collector().collectNow();
    const record = await f.read();
    assert.equal(record.usage?.total, 11400, "Unchanged recorded calls still count after older rounds leave the saved history");
    assert.equal(record.usageUnfinished, true);
    assert.equal(record.toolCalls[0].toolSucceeded, false);
    f.index.prepare("UPDATE assistant_usage_events SET output_tokens=output_tokens+1 WHERE session_id=?").run(f.id);
    await appendFile(f.file, JSON.stringify({ ...event("session.info", {}), timestamp: f.after(2000) }) + "\n");
    await f.collector().collectNow();
    assert.equal((await f.read()).usage, null, "A changed amount is not kept as a verified total");
});
test("history compatibility: a sign-out at publication opens no further chat's token records and saves nothing", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, counting, read, index, other, unmatched } = fixture;
    const second = "Find the invented budget.", reply = turn => new Date(Date.parse(unmatched.find(e => e.data.turnId === turn && e.type === "assistant.message").timestamp) + 4).toISOString();
    index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(other, second, "Invented answer");
    for (const turn of ["a", "b"]) fixture.usage.run(other, 4000, 200, 3000, 0, reply(turn));
    await assert.rejects(counting.preview("panel", { origins: ["cli-windows"] }), error => error.code === "USAGE_COUNT_SOURCE_UNSUPPORTED", "A CLI's token file is never read");
    const before = await loadBoardState(app.context), preview = await counting.preview("panel");
    assert.equal(preview.counts.chats, 2, "Two chats can be counted");
    const { default: fsSync } = await import("node:fs"), original = fsSync.statSync, db = path.join(app.root, "session-store.db");
    let switched = false; const after = [];
    // The selected histories are stat'ed synchronously only by the publication guard; sign the approving account out at its first run.
    fsSync.statSync = (target, ...rest) => {
        const name = String(target);
        if (!switched && (name.includes(fixture.id) || name.includes(other)) && name.endsWith(".jsonl")) {
            switched = true; app.db.prepare("DELETE FROM accounts WHERE id='workspace'").run();
        } else if (switched && name.startsWith(db)) after.push(name.slice(db.length) || "main");
        return original(target, ...rest);
    };
    syncBuiltinESMExports();
    t.after(() => { fsSync.statSync = original; syncBuiltinESMExports(); });
    await assert.rejects(counting.confirm("panel", { operationId: preview.operationId, confirmed: true }));
    fsSync.statSync = original; syncBuiltinESMExports();
    assert.ok(switched, "The approving account signed out during publication");
    for (let n = 0; n < after.length; n += 2) assert.deepEqual(after.slice(n, n + 2), ["main", "-wal"], "Only the boundary pair is stat'ed; no chat's records are opened");
    const saved = await loadBoardState(app.context);
    assert.equal(saved.revision, before.revision);
    assert.equal(saved.usageRecordCounts?.operations?.[preview.operationId], undefined);
    assert.equal((await read()).usage, null);
});
test("history compatibility: a token-record row updated in the write-ahead log before publication refuses the count", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, counting, read, index } = fixture;
    index.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    const { default: fsSync } = await import("node:fs"), original = fsSync.statSync, db = path.join(app.root, "session-store.db");
    const mainStamp = () => { const s = original(db); return [s.size, s.mtimeMs, s.ctimeMs].join(":"); };
    const before = await loadBoardState(app.context), preview = await counting.preview("panel");
    let updated = false, mainUnchanged = null;
    // The selected chat's history is stat'ed synchronously only by the write guard, after every chat was reread.
    fsSync.statSync = (target, ...rest) => {
        if (!updated && String(target).includes(fixture.id)) {
            updated = true; const stamp = mainStamp();
            index.prepare("UPDATE assistant_usage_events SET output_tokens = output_tokens + 1 WHERE id = (SELECT MIN(id) FROM assistant_usage_events WHERE session_id = ?)").run(fixture.id);
            mainUnchanged = stamp === mainStamp();
        }
        return original(target, ...rest);
    };
    syncBuiltinESMExports();
    t.after(() => { fsSync.statSync = original; syncBuiltinESMExports(); });
    await assert.rejects(counting.confirm("panel", { operationId: preview.operationId, confirmed: true }), { code: "USAGE_COUNT_CHANGED" });
    fsSync.statSync = original; syncBuiltinESMExports();
    assert.ok(updated, "The row changed after its reread and before publication");
    assert.equal(mainUnchanged, true, "The update reached only the write-ahead log");
    const after = await loadBoardState(app.context);
    assert.equal(after.revision, before.revision, "Nothing was published");
    assert.equal(after.usageRecordCounts?.operations?.[preview.operationId], undefined, "No receipt was written");
    assert.equal((await read()).usage, null);
});
test("history compatibility: Check result before a delayed confirm stays unsettled until the original confirm settles it", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, counting, read } = fixture;
    let clock = Date.now();
    const lapsing = createUsageRecordCountController(app.context, { now: () => clock }), stale = await lapsing.preview("panel");
    clock += 121000;
    assert.equal((await lapsing.status("panel", { operationId: stale.operationId, receiptToken: stale.receiptToken })).phase, "not-started",
        "Once the preview can no longer be confirmed, nothing was saved is final");
    const preview = await counting.preview("panel"), ask = { operationId: preview.operationId, receiptToken: preview.receiptToken };
    assert.equal((await counting.status("other-panel", ask)).phase, "verification-incomplete", "A valid preview can still be confirmed");
    await assert.rejects(counting.status("other-panel", { ...ask, receiptToken: "0".repeat(64) }), { status: 403 });
    assert.equal((await read()).usage, null);
    assert.equal((await counting.confirm("panel", { operationId: preview.operationId, confirmed: true })).phase, "complete");
    const settled = await counting.status("other-panel", ask);
    assert.equal(settled.phase, "complete");
    assert.equal((await read()).usage?.total, 11400);
    assert.equal(Object.keys((await loadBoardState(app.context)).usageRecordCounts.operations).length, 1, "One receipt, no second confirm");
});
test("history compatibility: Check result never reports nothing was saved while a count is still being confirmed", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, read } = fixture;
    let release, held = new Promise(resolve => { release = resolve; });
    const counting = createUsageRecordCountController(app.context, { coordinateRecorder: async work => { await held; return work(); } });
    held = Promise.resolve(); const preview = await counting.preview("panel");
    held = new Promise(resolve => { release = resolve; });
    const confirming = counting.confirm("panel", { operationId: preview.operationId, confirmed: true });
    const pending = await counting.status("panel", { operationId: preview.operationId, receiptToken: preview.receiptToken });
    assert.equal(pending.phase, "verification-incomplete", "A confirm in flight is not reported as unsaved");
    assert.equal((await counting.status("other-panel", { operationId: preview.operationId, receiptToken: preview.receiptToken })).phase, "verification-incomplete");
    await assert.rejects(counting.status("other-panel", { operationId: preview.operationId, receiptToken: "0".repeat(64) }), { status: 403 });
    assert.equal((await read()).usage, null);
    release();
    assert.equal((await confirming).phase, "complete");
    assert.equal((await counting.status("panel", { operationId: preview.operationId, receiptToken: preview.receiptToken })).phase, "complete");
    assert.equal((await read()).usage?.total, 11400);
});
test("history compatibility: counting tokens in chats already read writes only the previewed totals, keeps one receipt and survives restart and the next append", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, counting, read } = fixture;
    const before = await loadBoardState(app.context), evidence = structuredClone(before.evidence);
    const preview = await counting.preview("panel");
    assert.deepEqual(preview.counts, { interactions: 1, chats: 1, tokens: 11400, refused: 1 });
    assert.deepEqual(preview.refusals, [{ reason: "no-records", count: 1 }]);
    const unchanged = await loadBoardState(app.context);
    assert.equal(unchanged.revision, before.revision, "Preview writes nothing");
    assert.deepEqual(unchanged.evidence, evidence);

    const receipt = await counting.confirm("panel", { operationId: preview.operationId, confirmed: true });
    assert.deepEqual(receipt.counts, preview.counts);
    assert.equal(receipt.phase, "complete");
    const after = await loadBoardState(app.context);
    assert.equal(after.revision, before.revision + 1);
    for (const [n, record] of after.evidence.entries()) {
        const { usageCalls, usageGap, ...rest } = record, { usageCalls: priorCalls, usageGap: priorGap, ...prior } = evidence[n];
        assert.deepEqual(rest, prior, "Only token totals change");
        if (record.userPrompt?.text !== fixture.text) assert.deepEqual([usageCalls, usageGap], [priorCalls, priorGap], "Records outside the preview are untouched");
        else { assert.equal(usageGap, null); assert.ok(usageCalls.every(c => c.source === "copilot-usage-index")); }
    }
    const counted = await read();
    assert.equal(counted.usage?.total, 11400);
    assert.equal(counted.usageBasis, "copilot-usage-index");
    const stored = after.evidence.find(r => r.userPrompt?.text === fixture.text).usageCalls;

    assert.deepEqual(await counting.confirm("panel", { operationId: preview.operationId, confirmed: true }), receipt, "A repeated confirmation reads the original receipt");
    assert.equal((await loadBoardState(app.context)).revision, after.revision, "and writes nothing");
    assert.deepEqual(await counting.status("another-panel", { operationId: preview.operationId, receiptToken: preview.receiptToken }), receipt);
    await assert.rejects(counting.status("another-panel", { operationId: preview.operationId }), { status: 403 });
    assert.equal((await counting.status("panel", { operationId: randomUUID() })).phase, "not-started");
    assert.equal((await counting.preview("panel")).counts.interactions, 0, "A counted interaction is not offered again");

    await fixture.restart();
    await fixture.collector().collectNow();
    assert.equal((await read()).usage?.total, 11400, "Restart keeps the total");
    await appendFile(fixture.file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: fixture.after(100) }) + "\n");
    await fixture.collector().collectNow();
    assert.equal((await read()).usage?.total, 11400, "The next append keeps the total");
    assert.deepEqual((await loadBoardState(app.context)).evidence.find(r => r.userPrompt?.text === fixture.text).usageCalls, stored,
        "Ordinary collection qualifies the same calls once it reads the chat again");
    await fixture.collector().configure({ ...fixture.settings, usageRecords: false, expectedConfigVersion: (await fixture.collector().status()).configVersion });
    await fixture.restart();
    await appendFile(fixture.file, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: fixture.after(200) }) + "\n");
    await fixture.collector().collectNow();
    assert.equal((await read()).usage?.total, 11400, "Turning records off keeps the counted total");
});
test("history compatibility: counting tokens in chats already read refuses before writing when the records, history, approval or preview change", async t => {
    const fixture = await readChatsWithoutTotals(t), { app, counting } = fixture;
    const refusedWith = async (code, change) => {
        const preview = await counting.preview("panel");
        assert.equal(preview.counts.interactions, 1);
        const revision = (await loadBoardState(app.context)).revision;
        await change();
        await assert.rejects(counting.confirm("panel", { operationId: preview.operationId, confirmed: true }),
            error => error.code === code && error.status === 409 && /^Nothing was saved\./.test(error.message));
        const state = await loadBoardState(app.context);
        assert.ok(state.revision === revision || code === "USAGE_COUNT_UNAVAILABLE", "Nothing was saved");
        assert.equal(state.usageRecordCounts, undefined);
        assert.equal((await fixture.read()).usage, null);
        assert.equal((await counting.status("panel", { operationId: preview.operationId })).phase, "not-started");
    };
    let row;
    await refusedWith("USAGE_COUNT_CHANGED", () => { row = fixture.index.prepare("UPDATE assistant_usage_events SET output_tokens = 101 WHERE output_tokens = 100").run(); });
    fixture.index.prepare("UPDATE assistant_usage_events SET output_tokens = 100 WHERE output_tokens = 101").run();
    assert.equal(row.changes, 1);
    await refusedWith("USAGE_COUNT_CHANGED", () => utimes(fixture.file, new Date(), new Date(Date.now() + 5000)));
    let clock = Date.now();
    const expiring = createUsageRecordCountController(app.context, { now: () => clock });
    const preview = await expiring.preview("panel");
    clock += 121000;
    await assert.rejects(expiring.confirm("panel", { operationId: preview.operationId, confirmed: true }), { code: "USAGE_COUNT_EXPIRED" });
    await assert.rejects(counting.confirm("panel", { operationId: preview.operationId, confirmed: true }), { code: "USAGE_COUNT_EXPIRED" },
        "Another controller's preview is never confirmed");
    const approving = app.db.prepare("SELECT * FROM accounts WHERE id='workspace'").get();
    await refusedWith("USAGE_COUNT_UNAVAILABLE", () => { app.db.prepare("DELETE FROM accounts WHERE id='workspace'").run(); });
    app.db.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?,?)").run(...Object.values(approving));
    await refusedWith("USAGE_COUNT_UNAVAILABLE", async () => {
        await fixture.collector().configure({ ...fixture.settings, usageRecords: false, expectedConfigVersion: (await fixture.collector().status()).configVersion });
    });
    await assert.rejects(counting.preview("panel"), { code: "USAGE_COUNT_UNAVAILABLE" }, "Records off hides the operation");
    await fixture.collector().configure({ ...fixture.settings, enabled: false, usageRecords: true, expectedConfigVersion: (await fixture.collector().status()).configVersion });
    await assert.rejects(counting.preview("panel"), { code: "USAGE_COUNT_UNAVAILABLE" }, "Pause blocks the operation");
});
test("history compatibility: a chat too large to count leaves the check's reading for smaller chats, and its next interaction still counts", async t => {
    const app = await installation(t, { profile: true }), small = app.session(), large = app.session();
    const index = new DatabaseSync(path.join(app.root, "session-store.db"));
    app.cleanup.push(() => index.close());
    index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
    const base = Date.now() - 120000;
    let tick = 0;
    // Unidentified multi-megabyte entries inside the exchange, as in a chat that generated images; the journal keeps no receipts.
    const padding = turnId => Array.from({ length: 12 }, () => event("assistant.message", { turnId, content: "x".repeat(3_000_000) }));
    const exchange = (prompt, callId, [a, b], extra = []) => [event("user.message", { content: prompt, delivery: "idle" }),
        event("assistant.turn_start", { turnId: a }), event("assistant.message", { turnId: a, toolRequests: [{ toolCallId: callId }] }), call(callId),
        event("tool.execution_complete", { toolCallId: callId, success: true, result: { content: "INVENTED" } }), event("assistant.turn_end", { turnId: a }),
        event("assistant.turn_start", { turnId: b }), event("assistant.message", { turnId: b, content: "Invented answer", toolRequests: [] }), ...extra,
        event("assistant.turn_end", { turnId: b })].map(e => ({ ...e, timestamp: new Date(base + 1000 * tick++).toISOString() }));
    const indexed = (id, turn, events) => {
        index.prepare("INSERT INTO turns VALUES (?,?,?,?)").run(id, turn, events[0].data.content, "Invented answer");
        const [first, second] = events.filter(e => e.type === "assistant.message" && !(e.data.content?.length > 1000));
        const row = index.prepare(`INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at)
            VALUES (?,?,NULL,'gpt-4.1',?,?,?,?,?)`);
        row.run(id, turn, 5000, 100, 4000, 500, new Date(Date.parse(first.timestamp) + 4).toISOString());
        row.run(id, turn, 6000, 300, 5500, 400, new Date(Date.parse(second.timestamp) + 4).toISOString());
    };
    const older = exchange("Summarize the invented launch notes.", "small-fetch", ["a", "b"]);
    const newest = exchange("Sketch the invented team map.", "large-fetch", ["a", "b"], padding("b"));
    indexed(small, 0, older);
    indexed(large, 0, newest);
    await logFor(app, small, older);
    const largeFile = await logFor(app, large, newest);
    assert.ok((await stat(largeFile)).size > TAIL_LIMITS.cycleBytes, "The newest chat is larger than one check can read");
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const settings = { ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 };
    // Each collection pass reads a bounded part of a large chat; keep collecting until the whole chat is read.
    const drain = async () => {
        for (let n = 0; n < 40; n++) {
            await collector.collectNow();
            const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
            const cursors = JSON.stringify(index.sources).match(/"backlogBytes":\d+/g) ?? [];
            if (cursors.length && cursors.every(c => c.endsWith(":0"))) return;
        }
        assert.fail("Collection didn't reach the end of the chats");
    };
    await collector.configure(settings);
    await drain();
    await collector.configure({ ...settings, usageRecords: true, expectedConfigVersion: (await collector.status()).configVersion });
    await drain();
    const read = async text => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === text);
    assert.equal((await read(older[0].data.content)).usage, null);
    assert.equal((await read(newest[0].data.content)).usage, null);

    const counting = createUsageRecordCountController(app.context), preview = await counting.preview("panel");
    assert.deepEqual(preview.refusals, [{ reason: "too-large", count: 1 }], "Only the chat that can't fit is refused");
    assert.deepEqual(preview.counts, { interactions: 1, chats: 1, tokens: 11400, refused: 1 });
    assert.equal((await counting.confirm("panel", { operationId: preview.operationId, confirmed: true })).phase, "complete");
    assert.equal((await read(older[0].data.content)).usage?.total, 11400);
    assert.equal((await read(newest[0].data.content)).usage, null, "The refused chat isn't given a total");

    // A new comparable interaction in the large chat is counted by ordinary collection, and a later read keeps it.
    const next = exchange("Name the invented reviewers.", "next-fetch", ["c", "d"], padding("d"));
    indexed(large, 1, next);
    await appendFile(largeFile, next.map(e => JSON.stringify(e) + "\n").join(""));
    await drain();
    assert.equal((await read(next[0].data.content)).usage?.total, 11400);
    await appendFile(largeFile, JSON.stringify({ ...event("session.info", { infoType: "note", message: "invented" }), timestamp: new Date(base + 1000 * tick++).toISOString() }) + "\n");
    await drain();
    assert.equal((await read(next[0].data.content)).usage?.total, 11400, "The later read keeps the new total");
    assert.equal((await read(older[0].data.content)).usage?.total, 11400, "and the counted older chat");
});
test("history compatibility: counting tokens checks the approval immediately before each chat's records are opened", async t => {
    const { app, counting } = await readChatsWithoutTotals(t);
    const { default: fsSync } = await import("node:fs"), original = fsSync.statSync;
    let opened = 0;
    fsSync.statSync = (target, ...rest) => {
        // The approving Copilot account signs out right after the first chat's records are opened.
        if (String(target).endsWith("session-store.db") && ++opened === 1) app.db.prepare("DELETE FROM accounts WHERE id='workspace'").run();
        return original(target, ...rest);
    };
    syncBuiltinESMExports();
    t.after(() => { fsSync.statSync = original; syncBuiltinESMExports(); });
    await assert.rejects(counting.preview("panel"), { code: "USAGE_COUNT_UNAVAILABLE" });
    fsSync.statSync = original; syncBuiltinESMExports();
    assert.equal(opened, 1, "The next chat's records are never opened after the sign-out");
});
test("history compatibility: a pasted image inside an exchange does not hide its exact receipts, but an unreadable entry still does", async t => {
    for (const [kind, total] of [["session.binary_asset", 4400], ["assistant.message", null]]) {
        const app = await installation(t), id = app.session(), start = call("image-fetch");
        const messageId = "image-prompt", interactionId = "image-run", model = "gpt-4.1";
        start.data.turnId = "turn-one";
        const receipt = apiCallId => event("session.usage_record", { usage: { apiCallId, model, interactionId, inputTokens: 2000, outputTokens: 200 } });
        const batch = [event("user.message", { messageId, interactionId, content: "Read the invented screenshot.", delivery: "idle" }),
            event(kind, kind === "session.binary_asset" ? { mimeType: "image/png", data: "x".repeat(1100 * 1024) } : { content: "x".repeat(1100 * 1024) }),
            event("assistant.message", { apiCallId: "img-one", turnId: "turn-one", model, originatingMessageId: messageId, toolRequests: [{ toolCallId: "image-fetch" }] }), start,
            event("tool.execution_complete", { toolCallId: "image-fetch", success: true, result: { content: "INVENTED" } }), receipt("img-one"),
            event("assistant.turn_start", { turnId: "turn-two" }),
            event("assistant.message", { apiCallId: "img-two", turnId: "turn-two", model, originatingMessageId: messageId, phase: "final_answer", content: "Invented answer", toolRequests: [] }),
            receipt("img-two"), event("assistant.turn_end", { turnId: "turn-two" })];
        const base = Date.now() - 20000;
        batch.forEach((e, n) => { e.timestamp = new Date(base + n * 100).toISOString(); });
        await logFor(app, id, batch);
        const collector = await createCollector(app.context, { timers: false });
        app.cleanup.push(() => collector.close());
        await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
        const record = (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
        assert.equal(record.usage?.total ?? null, total, kind);
        if (total === null) assert.equal(record.usageGap, "history-gap");
    }
});
test("history compatibility: a verified oversized Work IQ result keeps its exchange measured; a sub-agent's oversized completion still blocks it", async t => {
    for (const [kind, total] of [["main", 4400], ["metered", 4400], ["sub-agent", null], ["failed", 4400], ["nested-failure", null]]) {
        const subagent = kind === "sub-agent";
        const app = await installation(t), id = app.session(), start = call("large-fetch");
        const messageId = "large-prompt", interactionId = "large-run", model = "gpt-4.1";
        start.data.turnId = "turn-one";
        const receipt = apiCallId => event("session.usage_record", { usage: { apiCallId, model, interactionId, inputTokens: 2000, outputTokens: 200 } });
        const done = event("tool.execution_complete", { toolCallId: "large-fetch", success: true, result: { content: "x".repeat(1100 * 1024) } });
        if (subagent) Object.assign(done, { agentId: "invented-agent" });
        if (kind === "failed" || kind === "nested-failure") {
            done.data.success = false;
            done.data.error = { message: "PRIVATE_TIMEOUT_DETAIL" };
            if (kind === "nested-failure") done.data.parentToolCallId = "other-call";
        }
        // A tool that meters its own operation (for example image generation) writes toolUsage beside its large result.
        if (kind === "metered") done.data.turnId = start.data.turnId;
        if (kind === "metered") done.data.toolUsage = { requestId: "tool-request", model: "invented-tool-model", provider: { id: "copilot" },
            inputTokens: 30, outputTokens: 12, totalTokens: 42, copilotUsage: { tokenDetails: [{ tokenCount: 30, tokenType: "input" }] } };
        const batch = [event("user.message", { messageId, interactionId, content: "Read the invented attachment.", delivery: "idle" }),
            event("assistant.message", { apiCallId: "big-one", turnId: "turn-one", model, originatingMessageId: messageId, toolRequests: [{ toolCallId: "large-fetch" }] }), start,
            done, receipt("big-one"), event("assistant.turn_start", { turnId: "turn-two" }),
            event("assistant.message", { apiCallId: "big-two", turnId: "turn-two", model, originatingMessageId: messageId, phase: "final_answer", content: "Invented answer", toolRequests: [] }),
            receipt("big-two"), event("assistant.turn_end", { turnId: "turn-two" })];
        const base = Date.now() - 20000;
        batch.forEach((e, n) => { e.timestamp = new Date(base + n * 100).toISOString(); });
        await logFor(app, id, batch);
        const collector = await createCollector(app.context, { timers: false });
        app.cleanup.push(() => collector.close());
        await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
        const snapshot = await currentStatePayload(app.context, await loadBoardState(app.context));
        const record = snapshot.scenarios[0];
        assert.equal(record.usage?.total ?? null, total, kind);
        if (kind === "metered") {
            assert.equal(record.toolCalls[0].toolSucceeded, true);
            assert.deepEqual(record.toolCalls[0].toolTokens, { input: 30, output: 12, total: 42 });
        }
        if (total === null) assert.equal(record.usageGap, "history-gap");
        if (kind === "failed") {
            const dayOf = timestamp => time.day(timestamp, "America/Los_Angeles");
            const { days } = createUsageReading({ firstUsageDays }).usageCalendar(snapshot.scenarios,
                snapshot.analytics.rows, promptAuthorship.interactionIdentity, dayOf);
            assert.deepEqual(days, [{ date: dayOf(start.timestamp), total, metered: 1, eligible: 1, active: 1, activeMetered: 1 }]);
            assert.notEqual(record.toolCalls[0].toolSucceeded, true);
            assert.doesNotMatch(JSON.stringify(record), /PRIVATE_TIMEOUT_DETAIL/);
        }
    }
});
test("history compatibility: a new count keeps the call before its prompt but a saved count never gains it", async t => {
    const app = await installation(t), id = app.session(), start = call("later-fetch");
    const model = "claude-sonnet-5-5";
    const receipt = (n, apiCallId, interactionId, input, read, output) => event("session.usage_record", { usage: { apiCallId, model, interactionId,
        accounting: { sequence: n, sourceSessionId: id, usageId: `usage-${n}` }, inputTokens: input, cacheReadTokens: read, cacheWriteTokens: 0, outputTokens: output } });
    const message = (messageId, apiCallId, turnId, fields) => event("assistant.message", { apiCallId, turnId, model, originatingMessageId: messageId, ...fields });
    start.data.turnId = "turn-two";
    // An earlier prompt with no Work IQ call is never saved; its last model call is the one the later prompt grew from.
    const batch = [event("user.message", { messageId: "earlier", interactionId: "run-one", content: "An invented warm-up question." }),
        message("earlier", "api-earlier", "turn-one", { phase: "final_answer", content: "Invented reply", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "turn-one" }), receipt(1, "api-earlier", "run-one", 30000, 0, 200),
        event("user.message", { messageId: "later", interactionId: "run-two", content: "Read the invented schedule." }),
        message("later", "api-one", "turn-two", { toolRequests: [{ toolCallId: "later-fetch" }] }), start,
        event("tool.execution_complete", { toolCallId: "later-fetch", success: true, result: { content: "INVENTED_RETURN_TEXT" } }),
        receipt(2, "api-one", "run-two", 30500, 0, 100),
        event("assistant.turn_start", { turnId: "turn-three" }),
        message("later", "api-two", "turn-three", { phase: "final_answer", content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "turn-three" }), receipt(3, "api-two", "run-two", 33600, 0, 300)];
    const base = Date.now() - 20000;
    batch.forEach((e, index) => { e.timestamp = new Date(base + index * 100).toISOString(); });
    await logFor(app, id, batch);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0].usage.prompt;
    // 500 for the message over the earlier call's 30,000, then 3,100 less the 100 the first call wrote.
    assert.deepEqual([(await read()).input, (await read()).basis], [3500, "previous-call"]);
    await replaceEvidence(app.context, (records, importCoverage) => ({ records: records.map(({ usageBaseline, ...r }) => r), importCoverage }));
    assert.equal((await read()).input, null, "Without the call before, the cold first call can't be separated");
    await collector.collectNow();
    assert.deepEqual([(await read()).input, (await read()).basis], [null, null]);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json")));
    assert.equal(index.sources[id].usageBaselineRead, undefined, "Nothing is kept once every count has its call");
    const evidence = (await loadBoardState(app.context)).evidence;
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence, evidence, "Reading again changes nothing");
});

test("history compatibility: a request with no token count right before a prompt is saved as the reason its input can't be measured", async t => {
    const app = await installation(t), id = app.session(), start = call("resumed-fetch");
    const model = "claude-sonnet-5-5";
    const receipt = (n, apiCallId, interactionId, input, read, output) => event("session.usage_record", { usage: { apiCallId, model, interactionId,
        accounting: { sequence: n, sourceSessionId: id, usageId: `usage-${n}` }, inputTokens: input, cacheReadTokens: read, cacheWriteTokens: 0, outputTokens: output } });
    const message = (messageId, apiCallId, turnId, fields) => event("assistant.message", { apiCallId, turnId, model, originatingMessageId: messageId, ...fields });
    start.data.turnId = "turn-three";
    // The earlier exchange's last request opened and never got a token count; the app then resumed the chat.
    const batch = [event("user.message", { messageId: "earlier", interactionId: "run-one", content: "An invented long task." }),
        message("earlier", "api-earlier", "turn-one", { content: "Invented step", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "turn-one" }), receipt(1, "api-earlier", "run-one", 30000, 29000, 200),
        event("assistant.turn_start", { turnId: "turn-two" }), event("session.resume", {}),
        event("user.message", { messageId: "later", interactionId: "run-two", content: "Continue from where you left off." }),
        message("later", "api-one", "turn-three", { toolRequests: [{ toolCallId: "resumed-fetch" }] }), start,
        event("tool.execution_complete", { toolCallId: "resumed-fetch", success: true, result: { content: "INVENTED_RETURN_TEXT" } }),
        receipt(2, "api-one", "run-two", 31000, 2000, 100),
        event("assistant.turn_start", { turnId: "turn-four" }),
        message("later", "api-two", "turn-four", { phase: "final_answer", content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "turn-four" }), receipt(3, "api-two", "run-two", 31500, 31000, 300)];
    const base = Date.now() - 20000;
    batch.forEach((e, index) => { e.timestamp = new Date(base + index * 100).toISOString(); });
    await logFor(app, id, batch);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0].usage;
    const reason = async () => { const u = await read(); return [u.prompt.input, u.prompt.reason, u.prompt.lastCountedAt, u.tokens.output]; };
    const expected = [null, "call-before-unmetered", batch[3].timestamp, 400];
    assert.deepEqual(await reason(), expected);
    // A store an earlier version read has the count, no call before it, and a finished version-2 read of the chat.
    await replaceEvidence(app.context, (records, importCoverage) => ({ records: records.map(({ usageBaseline, ...r }) => r), importCoverage }));
    const file = path.join(app.context.dataDir, "collector", "index.json"), index = JSON.parse(await readFile(file));
    const prompt = (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0].userPrompt.sourceEventId;
    index.sources[id].usageBaselineRead = { version: 2, status: "complete", identity: index.sources[id].cursor.identity, targetKeys: [prompt] };
    await writeFile(file, JSON.stringify(index));
    assert.equal((await read()).prompt.reason, "no-call-before");
    await collector.collectNow();
    assert.deepEqual(await reason(), expected, "The next collection names the reason on its own; the count doesn't change");
});

test("history compatibility: two explicitly linked usage receipts survive restart without cumulative totals or result text", async t => {
    const app = await installation(t), id = app.session(), start = call("metered-fetch");
    const model = "claude-sonnet-5-5", messageId = "metered-prompt", interactionId = "interaction-one";
    const message = (apiCallId, turnId, fields) => event("assistant.message", { apiCallId, turnId,
        model, originatingMessageId: messageId, ...fields });
    const receipt = (n, apiCallId) => event("session.usage_record", { usage: { apiCallId, model, interactionId,
        accounting: { sequence: n, sourceSessionId: id, usageId: `usage-${n}` },
        inputTokens: 16000, cacheReadTokens: 10000, cacheWriteTokens: 1000, outputTokens: 1000 } });
    start.data.turnId = "turn-one";
    const opaque = "A/+".repeat(166) + "==";
    const r1 = receipt(1, "api-one"), r2 = receipt(2, opaque);
    r1.data.usage.initiator = "user";
    r1.data.usage.interactionType = "conversation-user";
    r2.data.usage.initiator = "agent";
    r2.data.usage.interactionType = "conversation-agent";
    r2.data.usage.accounting = { usageId: opaque };
    delete r2.data.usage.interactionId;
    const batch = [event("user.message", { messageId, interactionId, content: "Read the invented schedule." }),
        message("api-one", "turn-one", { toolRequests: [{ toolCallId: "metered-fetch" }] }), start,
        event("tool.execution_complete", { toolCallId: "metered-fetch", success: true, result: { content: "INVENTED_RETURN_TEXT" } }), r1,
        event("assistant.turn_start", { turnId: "turn-two" }),
        message(opaque, "turn-two", { phase: "final_answer", content: "Invented answer", toolRequests: [] }),
        event("assistant.turn_end", { turnId: "turn-two" }), event("session.usage_checkpoint", { totalTokens: 900000 })];
    const base = Date.now() - 20000;
    batch.forEach((e, index) => { e.timestamp = new Date(base + index * 100).toISOString(); });
    const file = await logFor(app, id, batch);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios[0];
    assert.equal((await read()).usage, null);
    await collector.close(); collector = await createCollector(app.context, { timers: false });
    await appendFile(file, [r2, { ...r2, id: randomUUID() }].map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    const record = await read();
    assert.equal(record.usage?.total, 34000);
    assert.deepEqual([record.usage.prompt.basis, record.usage.prompt.input], ["chat-start", 16000],
        "The chat's first prompt brings in everything its first call sent, once");
    // A saved count without a baseline never acquires one from the same checkpoint.
    await replaceEvidence(app.context, (records, importCoverage) => ({ records: records.map(({ usageBaseline, ...r }) => r), importCoverage }));
    assert.equal((await read()).usage.prompt.input, null);
    await collector.collectNow();
    assert.deepEqual([(await read()).usage.prompt.basis, (await read()).usage.total], [null, 34000]);
    assert.equal(JSON.stringify(await loadBoardState(app.context)).includes(opaque),false);
    assert.equal(JSON.stringify(record).includes(opaque),false);
    assert.deepEqual(record.usage.tokens, { freshInput: 10000, cacheRead: 20000, cacheWrite: 2000, output: 2000 });
    assert.equal(record.usage.steps.length, 2);
    assert.equal(record.toolCalls[0].returnedTextBytes, 20);
    assert.doesNotMatch(JSON.stringify(record), /INVENTED_RETURN_TEXT|api-one|api-two/);
    const additional = receipt(3, "without-message-chunk");
    delete additional.data.usage.cacheReadTokens;
    await appendFile(file, JSON.stringify(additional) + "\n");
    await collector.collectNow();
    const partialCache = (await read()).usage;
    assert.equal(partialCache.total, 51000, "A directly linked receipt does not need a separate message chunk.");
    assert.equal(partialCache.tokens.cacheRead, null); assert.equal(partialCache.tokens.freshInput, null);
    assert.equal(partialCache.tokens.output, 3000);
    assert.equal(partialCache.steps.at(-1).tokens.input, 16000);
    const dir = path.join(app.context.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
    const checkpointFile = path.join(dir, index.fingerprint, id + ".json");
    // Model an older checkpoint missing one charge. The saved interaction and full journal are untouched.
    const restartWithoutReceipt = async matches => {
        await collector.close();
        const checkpoint = JSON.parse(await readFile(checkpointFile));
        checkpoint.events = checkpoint.events.filter(e => e.type !== "session.usage_record" || !matches(e));
        await writeFile(checkpointFile, JSON.stringify(checkpoint));
        collector = await createCollector(app.context, { timers: false });
    };
    const savedCalls = (await loadBoardState(app.context)).evidence[0].usageCalls;
    await restartWithoutReceipt(e => e.data.apiCallId === savedCalls.find(c => c.receiptId === r2.id).apiCallId);
    await appendFile(file, JSON.stringify({ ...r2, id: randomUUID(), timestamp: new Date().toISOString() }) + "\n");
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence[0].usageCalls, savedCalls,
        "A duplicate delivery of a known model charge must not replace the first receipt or its time");
    await restartWithoutReceipt(e => e.id === r1.id);
    await appendFile(file, JSON.stringify({ ...r1, id: randomUUID(), data: { usage: { ...r1.data.usage, outputTokens: 1500 } } }) + "\n");
    await collector.collectNow();
    assert.equal((await read()).usage, null);
    assert.equal((await read()).usageGap, "conflicting-receipt");
    await appendFile(file, JSON.stringify(event("session.info", {})) + "\n"); await collector.collectNow();
    assert.equal((await read()).usage, null);
});
const managedCall = id => {
    const start = call(id);
    return { ...start, data: { ...start.data, toolName: "cc-invented-connector-fetch",
        mcpServerName: "cc-invented-connector", mcpConfigServerName: "cc-invented-connector" } };
};

test("late structured results retain only their own normalized paths across recorder restart", async t => {
    const app = await installation(t), id = app.session(), start = managedCall("returned-path");
    start.data.arguments = { entityUrls: ["/me/messages", "/me/events"] };
    app.db.exec(managedSchema);
    app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(id, start.id, "Work IQ");
    const file = await logFor(app, id, [event("user.message", { content: "Check invented items." }), start]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow(); await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await appendFile(file, JSON.stringify(event("tool.execution_complete", { toolCallId: "returned-path", success: true,
        result: { structuredContent: { results: [{ statusCode: 200, path: "/me/events/PRIVATE-EVENT?$filter=PRIVATE-QUERY" },
            { statusCode: 403 }] } } })) + "\n");
    await collector.collectNow(); await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    const state = await loadBoardState(app.context);
    assert.deepEqual(state.evidence.flatMap(r => r.toolCalls).flatMap(c => c.apiResults.map(r => [r.statusCode, r.path ?? null])),
        [[200, "/me/events/{id}"], [403, null]]);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const checkpoint = await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`), "utf8");
    assert.doesNotMatch(checkpoint, /PRIVATE-EVENT|PRIVATE-QUERY/);
    assert.match(checkpoint, /\/me\/events\/\{id\}/);
});

test("a managed failure retains only entries from its bound connector, including after restart", async t => {
    const app = await installation(t), id = app.session();
    app.db.exec(managedSchema);
    const bind = app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)");
    const starts = ["paired", "late", "mismatch", "unbound"].map(managedCall);
    for (const start of starts.slice(0, 3)) bind.run(id, start.id, "Work IQ");
    const finish = (key, server = "cc-invented-connector") => event("tool.execution_complete", {
        toolCallId: key, success: false, error: { code: "failure", message: `MCP server '${server}': ` + JSON.stringify({
            results: [{ statusCode: 200, data: "PRIVATE_BODY" }, { statusCode: 403,
                error: { code: "AccessDenied", message: "Access denied for the invented resource." } }], requestId: "PRIVATE_REQUEST",
        }) },
    });
    const file = await logFor(app, id, [event("user.message", { content: "Check invented items." }),
        ...starts, finish("paired"), finish("mismatch", "cc-other"), finish("unbound")]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await appendFile(file, JSON.stringify(finish("late")) + "\n");
    await collector.collectNow();
    const state = await loadBoardState(app.context), calls = state.evidence.flatMap(r => r.toolCalls);
    assert.deepEqual(calls.map(c => c.toolCallId).sort(), ["late", "mismatch", "paired"]);
    for (const name of ["paired", "late"]) {
        const c = calls.find(c => c.toolCallId === name);
        assert.deepEqual(c.apiResults.map(r => [r.index, r.statusCode, r.errorCode]), [[0, 200, null], [1, 403, "AccessDenied"]]);
        assert.equal(c.apiResults[1].errorDiagnostic.message, "Access denied for the invented resource.");
        assert.equal(c.resultEvidence.resultCount, 2);
        assert.equal(c.reportedOutcome, "failed");
    }
    assert.deepEqual(calls.find(c => c.toolCallId === "mismatch").apiResults, []);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json")));
    const checkpoint = await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`), "utf8");
    assert.doesNotMatch(checkpoint + JSON.stringify(calls), /PRIVATE_BODY|PRIVATE_REQUEST/);
    assert.ok(!JSON.parse(checkpoint).events.some(e => e.data.toolCallId === "unbound" && e.data.result?.structuredContent?.results?.length));
    const records = mergeEvidenceWithState(state), activity = buildRequestActivity(records);
    assert.equal(activity.tool.length, 3);
    const returned = activity["reported-api"];
    assert.deepEqual(returned.map(r => [r.status, r.outcome]), [[200, "success"], [403, "failure"], [200, "success"], [403, "failure"]]);
    assert.equal(new Set(returned.map(r => r.parentCallId)).size, 2);
    const snapshot = await currentStatePayload(app.context, state, { layer: "reported-api", filters: { scope: "all", outcomes: ["failure"] } });
    assert.deepEqual(snapshot.analytics.rows.map(r => r.id).sort(), returned.filter(r => r.status === 403).map(r => r.id).sort());
    assert.deepEqual(snapshot.requestActivity.tool, activity.tool);
    assert.match(createRecordedResults().failureReason(calls.find(c => c.toolCallId === "late")), /Returned entry 2:.*AccessDenied.*403/);
    const report = buildSanitizedRecord(records[0], state.pseudonymKey);
    assert.deepEqual(report.toolCalls.map(c => c.apiResults.map(r => r.statusCode)), calls.map(c => c.apiResults.map(r => r.statusCode)));
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE_BODY|PRIVATE_REQUEST/);
});

test("managed Work IQ uses event-bound app identity, including newly discovered connector calls and restart", async t => {
    const app = await installation(t), id = app.session(), other = app.session();
    app.db.exec(managedSchema);
    await logFor(app, other);
    const first = managedCall("managed-first"), unbound = managedCall("unbound-fetch");
    const wrongLabel = managedCall("other-connector"), unknown = managedCall("unknown-operation");
    unknown.data.mcpToolName = "unsupported_operation";
    unbound.data.wireManagedWorkIq = true;
    const bind = app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)");
    bind.run(id, first.id, "Work IQ");
    bind.run(other, unbound.id, "Work IQ");
    bind.run(id, wrongLabel.id, "Another connector");
    bind.run(id, unknown.id, "Work IQ");
    const file = await logFor(app, id, [
        event("user.message", { content: "Invented managed request" }),
        first, unbound, wrongLabel, unknown,
        event("tool.execution_complete", { toolCallId: first.data.toolCallId, success: true }),
    ]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    await collector.collectNow();
    const firstState = await loadBoardState(app.context);
    assert.deepEqual(firstState.evidence.flatMap(row => row.toolCalls).map(call => [call.toolCallId, call.reportedOutcome]),
        [["managed-first", "succeeded"]]);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    const checkpoint = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`), "utf8"));
    const retained = checkpoint.events.find(event => event.id === first.id);
    assert.equal(retained.data.mcpServerName, "cc-invented-connector");
    assert.equal(retained.data.wireManagedWorkIq, true);
    assert.equal(checkpoint.events.some(event => event.id === unbound.id), false);
    const second = managedCall("managed-incremental");
    bind.run(id, second.id, "WorkIQ");
    await appendFile(file, [event("user.message", { content: "Invented incremental request" }), second,
        event("tool.execution_complete", { toolCallId: second.data.toolCallId, success: false })]
        .map(row => JSON.stringify(row) + "\n").join(""));
    await collector.collectNow();
    const secondState = await loadBoardState(app.context);
    assert.deepEqual(secondState.evidence.flatMap(row => row.toolCalls).map(call => [call.toolCallId, call.reportedOutcome]).sort(),
        [["managed-first", "succeeded"], ["managed-incremental", "failed"]]);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.metrics.lastBytesRead, 0);
    assert.deepEqual((await loadBoardState(app.context)).evidence, secondState.evidence);
    assert.deepEqual(await readFile(configFile), configBefore);
});

for (const naming of ["opaque connector", "logical tool name only"]) test(
    `a managed mapping published during a read cannot strand the start behind a committed cursor: ${naming}`, async t => {
    const app = await installation(t), id = app.session();
    app.db.exec(managedSchema);
    const file = await logFor(app, id, [event("user.message", { source: "user", content: "Invented baseline." }), call("prior")]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const indexPath = path.join(app.context.dataDir, "collector", "index.json");
    const indexBefore = JSON.parse(await readFile(indexPath));
    const checkpoint = path.join(path.dirname(indexPath), indexBefore.fingerprint, id + ".json");
    const before = await readFile(checkpoint), stateBefore = await loadBoardState(app.context);
    const start = managedCall("racing"), end = event("tool.execution_complete", { toolCallId: "racing", success: false });
    if (naming === "logical tool name only") {
        start.data.toolName = "fetch";
        delete start.data.mcpServerName;
        delete start.data.mcpConfigServerName;
        delete start.data.mcpToolName;
    }
    await appendFile(file, [start, end].map(e => JSON.stringify(e) + "\n").join(""));
    // The app supplies the event mapping after the live-tail lookup, before cursor publication.
    const readdir = fs.readdir;
    let published = false;
    const change = t.mock.method(fs, "readdir", async (...args) => {
        if (!published && path.basename(args[0]) === BACKFILL_DIRECTORY) {
            app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(id, start.id, "Work IQ");
            published = true;
        }
        return readdir(...args);
    });
    syncBuiltinESMExports();
    try {
        await assert.rejects(collector.collectNow(), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "membership" });
    } finally { change.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(published, true);
    assert.deepEqual(await readFile(checkpoint), before);
    assert.deepEqual((await loadBoardState(app.context)).evidence, stateBefore.evidence);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await appendFile(file, JSON.stringify(call("following")) + "\n");
    await collector.collectNow();
    const calls = (await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls);
    assert.deepEqual(calls.map(c => c.toolCallId).sort(), ["following", "prior", "racing"]);
    const recovered = calls.find(c => c.toolCallId === "racing");
    assert.deepEqual([recovered.startEventId, recovered.completionEventId, recovered.reportedOutcome], [start.id, end.id, "failed"]);
    assert.equal(JSON.parse(await readFile(checkpoint)).cursor.offset, (await stat(file)).size);
    assert.equal((await collector.collectNow()).metrics.lastBytesRead, 0);
});

test("new managed identity does not reset consumed cursors; explicit recollection can recover the skipped call", async t => {
    const app = await installation(t), id = app.session();
    app.db.exec(managedSchema);
    const start = managedCall("previously-unrecognized");
    await logFor(app, id, [event("user.message", { content: "Invented historical connector request" }), start,
        event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: false,
            toolUsage: { requestId: "recovered-tool-meter", model: "example", inputTokens: 7, outputTokens: 3,
                accounting: { usageId: "recovered-charge", sourceSessionId: id, sequence: 2 } } })]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    assert.equal((await loadBoardState(app.context)).evidence.length, 0);
    app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(id, start.id, "Work IQ");
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.metrics.lastBytesRead, 0);
    assert.equal((await loadBoardState(app.context)).evidence.length, 0);
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
    const recollection = createRecollectionController(app.context, { now: () => now });
    const preview = await recollection.preview("invented-owner", { sourceSessionIds: [id], from: day, to: day,
        timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false });
    assert.equal(preview.counts.toolCalls, 1);
    assert.equal((await loadBoardState(app.context)).evidence.length, 0);
    const result = await recollection.confirm("invented-owner", { operationId: preview.operationId, confirmed: true });
    assert.equal(result.phase, "complete");
    assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls[0].toolCallId, start.data.toolCallId);
    const [recovered] = (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios;
    assert.deepEqual(recovered.toolCalls[0].toolTokens, { input: 7, output: 3, total: 10 });
    assert.equal(recovered.toolCalls[0].toolSucceeded, false);
    assert.equal(recovered.usage, null, "Confirming a missing tool call does not authorize recounting the whole exchange");
    assert.deepEqual(await readFile(configFile), configBefore);
});

for (const kind of ["existing", "new", "out-of-day receipt", "two-day review", "continued"]) test(`history compatibility: late recognition keeps two tool charges separate from their shared model exchange (${kind})`, async t => {
    const knownOnFirstRead = kind === "existing";
    const laterCharge = kind === "out-of-day receipt" || kind === "two-day review";
    const app = await installation(t), id = app.session(), first = knownOnFirstRead ? call("known") : managedCall("known"), second = managedCall("late");
    app.db.exec(managedSchema);
    const run = "two-call-run", msg = "two-call-prompt", model = "example", turnId = "shared-turn";
    first.data.turnId = second.data.turnId = turnId;
    const end = (start, tokens) => event("tool.execution_complete", { toolCallId: start.data.toolCallId, success: start === first,
        toolUsage: { requestId: `tool-${start.data.toolCallId}`, model, totalTokens: tokens } });
    const receipt = apiCallId => event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens: 30, outputTokens: 2 } });
    const batch = [event("user.message", { interactionId: run, messageId: msg, content: "Check two invented sources." }),
        event("assistant.message", { interactionId: run, originatingMessageId: msg, turnId, model, apiCallId: "lookup",
            toolRequests: [first, second].map(s => ({ toolCallId: s.data.toolCallId })) }), first, second, end(first, 7), end(second, 10), receipt("lookup"),
        event("assistant.message", { interactionId: run, originatingMessageId: msg, turnId, model, apiCallId: "answer", phase: "final_answer", toolRequests: [] }),
        receipt("answer"), event("assistant.turn_end", { turnId })];
    const base = new Date(Date.now() - 2 * 86400000).setUTCHours(12, 0, 0, 0);
    batch.forEach((e, n) => { e.timestamp = new Date(base + n * 100).toISOString(); });
    if (!knownOnFirstRead) batch.push({ ...event("session.shutdown", {}), timestamp: new Date(base + 86400000).toISOString() });
    if (laterCharge) batch.push({ ...receipt("later-charge"), timestamp: new Date(base + 86401000).toISOString() });
    const file = await logFor(app, id, kind === "continued" ? batch.slice(0, 7) : batch);
    if (kind === "continued") {
        const handle = await open(file, "a");
        try {
            const padding = "x".repeat(900 * 1024);
            for (let i = 0; i < 38; i++) await handle.writeFile(JSON.stringify({ ...event("invented.padding", { padding }), timestamp: batch[6].timestamp }) + "\n");
            await handle.writeFile(batch.slice(7).map(e => JSON.stringify(e) + "\n").join(""));
        } finally { await handle.close(); }
    }
    const late = app.context, early = { dataDir: path.join(app.root, "early-store") };
    const settings = { ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 };
    const openStore = async ctx => {
        const c = await createCollector(ctx, { timers: false });
        app.cleanup.push(() => c.close());
        return c;
    };
    const collectToEnd = async collector => {
        let status;
        for (let page = 0; page < 16; page++) {
            status = await collector.collectNow();
            if (!status.metrics.backlogBytes) break;
        }
        assert.equal(status.metrics.backlogBytes, 0);
    };
    let c = await openStore(late);
    await c.configure(settings); await collectToEnd(c);
    const read = async ctx => {
        const snapshot = await currentStatePayload(ctx, await loadBoardState(ctx));
        assert.equal(snapshot.scenarios.length, 1);
        const [r] = snapshot.scenarios;
        const days = createUsageReading({ firstUsageDays }).usageCalendar(snapshot.scenarios, snapshot.analytics.rows,
            promptAuthorship.interactionIdentity, at => time.day(at, "UTC")).days;
        return { prompt: r.userPrompt.sourceEventId, tools: r.toolCalls.map(t => [t.toolCallId, t.toolSucceeded, t.toolTokens?.total]),
            calls: r.usage?.steps.length, tokens: r.usage?.total, days };
    };
    if (knownOnFirstRead) assert.deepEqual((await read(late)).tools, [["known", true, 7]]);
    else assert.equal((await loadBoardState(late)).evidence.length, 0);
    const map = app.db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)");
    if (!knownOnFirstRead) map.run(id, first.id, "Work IQ");
    map.run(id, second.id, "Work IQ");
    const ordinary = await openStore(early);
    await ordinary.configure(settings); await collectToEnd(ordinary);
    const expected = await read(early);
    assert.deepEqual(expected.tools, [["known", true, 7], ["late", false, 10]]);
    const n = laterCharge ? 3 : 2;
    assert.deepEqual([expected.calls, expected.tokens, expected.days[0].total, expected.days[0].metered], [n, 32 * n, 32 * n, 1]);
    await c.close();
    let access, runtime;
    try {
        runtime = await startServer(late, createExportController(late), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(late) });
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => {
            const response = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
            const data = await response.json(); assert.equal(response.status, 200, data.error); return data;
        };
        headers["X-Board-Capability"] = (await post("/api/session", {})).capability;
        const day = time.day(first.timestamp, "UTC");
        let review = await post("/api/recollection/preview", { sourceSessionIds: [id], from: day, to: kind === "two-day review" ? time.day(batch.at(-1).timestamp, "UTC") : day,
            timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false });
        if (kind === "continued") {
            assert.equal(review.phase, "reading"); assert.equal(review.counts, undefined);
            review = await post("/api/recollection/preview", { operationId: review.operationId, continuation: review.continuation });
        }
        assert.equal(review.counts.newRecords, knownOnFirstRead ? 1 : 2);
        let confirmation = await post("/api/recollection/confirm", { operationId: review.operationId, confirmed: true });
        if (kind === "continued") {
            assert.equal(confirmation.phase, "verifying");
            confirmation = await post("/api/recollection/confirm", { operationId: confirmation.operationId, continuation: confirmation.continuation });
        }
        assert.equal(confirmation.phase, "complete");
        assert.equal(Object.hasOwn(confirmation, "usageProofs"), false, "The model comparison stays private");
    } finally { await runtime?.close(); await access?.close(); }
    const confirmed = await read(late);
    assert.deepEqual(confirmed.tools, expected.tools);
    if (knownOnFirstRead) assert.deepEqual(confirmed, expected);
    else assert.equal(confirmed.tokens, undefined, "Reviewing missing calls does not itself recount an interaction");
    c = await openStore(late);
    if (!knownOnFirstRead) {
        app.db.prepare("DELETE FROM session_managed_mcp_event_display_names WHERE session_id=? AND event_id=?").run(id, second.id);
        await c.collectNow();
        assert.equal((await read(late)).tokens, undefined, "Both calls must still belong to Work IQ");
        map.run(id, second.id, "Work IQ");
    }
    const refreshed = await c.collectNow();
    assert.equal(refreshed.metrics.lastBytesRead, 0, "A new receipt is not a request to read the original journal again");
    if (kind === "out-of-day receipt") {
        assert.equal((await read(late)).tokens, undefined, "A one-day review cannot establish a subtotal as the whole exchange");
        return;
    }
    assert.deepEqual(await read(late), expected);
    await appendFile(file, JSON.stringify(event("session.info", {})) + "\n");
    await c.collectNow();
    assert.deepEqual(await read(late), expected);
    if (!knownOnFirstRead) {
        await appendFile(file, JSON.stringify(receipt("another-model-call")) + "\n");
        await c.collectNow();
        assert.equal((await read(late)).tokens, undefined, "A different receipt set cannot inherit the earlier comparison");
        assert.equal((await loadBoardState(late)).evidence[0].usageGap, "recovered-receipts-changed");
    }
});
for (const kind of ["linked", "unlinked sibling", "contradicted charge", "contradicted model request", "contradicted saved response", "contradicted model name",
    "changed reply delivery", "late charge without a matching request"]) test(`history compatibility: one-chat recovery of a missing Work IQ completion (${kind})`, async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("unfinished-retrieve");
    const run = "original-run", messageId = "original-message", turnId = "original-turn", model = "example", apiCallId = "original-charge";
    start.data.turnId = turnId;
    const batch = [event("user.message", { interactionId: run, messageId, delivery: "idle", content: "Check the invented shipment." }),
        event("assistant.message", { interactionId: run, originatingMessageId: messageId, turnId, model, apiCallId,
            toolRequests: [{ toolCallId: start.data.toolCallId }] }), start,
        event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens: 150, outputTokens: 7 } }),
        event("user.message", { interactionId: "other-run", messageId: "other-message", delivery: "idle", content: "A new invented request." })];
    if (kind === "unlinked sibling") batch.splice(3, 0, call("unlinked-sibling"));
    const unboundLate = kind === "late charge without a matching request";
    if (unboundLate) batch.splice(-1, 1, event("session.shutdown", {}),
        event("session.usage_record", { usage: { interactionId: run, apiCallId: "new-after-close", model, inputTokens: 7, outputTokens: 1 } }));
    batch.forEach((e, n) => { e.timestamp = new Date(Date.now() - 15000 + n * 100).toISOString(); });
    if (kind === "changed reply delivery") batch.splice(2, 0, { ...batch[1], data: { ...batch[1].data, content: "A different reply under the same ID." } });
    await logFor(app, id, batch);
    const collector = await createCollector(app.context, { timers: false });
    try {
        await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
        await replaceEvidence(app.context, records => ({ records: records.map(r => {
            assert.equal(r.toolCalls[0].reportedOutcome, "unknown");
            assert.equal(r.usageCalls.length, unboundLate ? 2 : 1, "Ordinary collection counts the independently metered model calls");
            const { usageCalls, ...older } = r;
            if (kind === "contradicted saved response") older.originalModelEvidence = { ...r.originalModelEvidence,
                responses: r.originalModelEvidence.responses.map(reply => reply.eventId === batch[1].id ? { ...reply, apiCallId: "different-model-request" } : reply) };
            if (kind === "contradicted model name") older.originalModelEvidence = { ...r.originalModelEvidence,
                responses: r.originalModelEvidence.responses.map(reply => reply.eventId === batch[1].id ? { ...reply, model: "different-model" } : reply) };
            return older;
        }) }));
    } finally { await collector.close(); }
    if (kind === "contradicted charge" || kind === "contradicted model request" || unboundLate) {
        const dir = path.join(app.context.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
        const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
        if (unboundLate) checkpoint.events = checkpoint.events.filter(e => e.id !== batch[3].id);
        else if (kind === "contradicted model request") checkpoint.events.find(e => e.id === batch[1].id).data.wireOriginalModel.apiCallId = "different-model-request";
        else checkpoint.events.find(e => e.type === "session.usage_record").data.tokens.output++;
        await writeFile(file, JSON.stringify(checkpoint));
    }
    let access;
    const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
        createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
    try {
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => {
            const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
            const data = await res.json(); assert.equal(res.status, 200, data.error); return data;
        };
        headers["X-Board-Capability"] = (await post("/api/session", {})).capability;
        const [before] = (await loadBoardState(app.context)).evidence;
        const preview = await post("/api/usage-records/preview", { source: "chat-log", scenarioId: before.scenarioId });
        if (kind !== "linked") {
            assert.equal(preview.operationId, undefined);
            assert.equal(preview.refusals[0].reason, unboundLate ? "checkpoint-not-stable"
                : kind === "contradicted model name" ? "saved-model-disagreement"
                : kind === "contradicted model request" || kind === "contradicted saved response" ? "saved-request-disagreement"
                : kind === "changed reply delivery" ? "repeated-chat-entry"
                : kind === "contradicted charge" ? "saved-receipt-disagreement" : "interaction-ambiguous");
            assert.deepEqual((await loadBoardState(app.context)).evidence, [before]);
            return;
        }
        assert.deepEqual(preview.counts, { interactions: 1, chats: 1, tokens: 157, refused: 0 });
        await post("/api/usage-records/confirm", { source: "chat-log", operationId: preview.operationId, confirmed: true });
        const [row] = (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios;
        assert.equal(row.usage.total, 157);
        assert.equal(row.usageUnfinished, true);
        assert.equal(row.toolCalls[0].reportedOutcome, "unknown");
        assert.equal(row.toolCalls[0].completionEventId, null);
    } finally { await runtime.close(); await access?.close(); }
});
test("history compatibility: checking one chat log says why it wasn't opened: past the read limit, not fully read or no saved reading", async t => {
    const fixture = await readChatsWithoutTotals(t), { app } = fixture;
    await fixture.collector().close();
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const pristine = await readFile(indexFile, "utf8"), fingerprint = JSON.parse(pristine).fingerprint;
    const checkpointFile = path.join(app.context.dataDir, "collector", fingerprint, `${fixture.id}.json`), savedCheckpoint = await readFile(checkpointFile, "utf8");
    // The same saved cursor in the index and the checkpoint, as collection leaves it.
    const setCursor = async change => {
        const index = JSON.parse(pristine), checkpoint = JSON.parse(savedCheckpoint);
        index.sources[fixture.id].cursor = checkpoint.cursor = { ...checkpoint.cursor, ...change };
        await writeFile(indexFile, JSON.stringify(index)); await writeFile(checkpointFile, JSON.stringify(checkpoint));
    };
    const past = TAIL_LIMITS.initialFileBytes + 1, scenarioId = (await loadBoardState(app.context)).evidence.find(r => r.userPrompt?.text === fixture.text).scenarioId;
    const opened = [], openFile = fs.open, spy = t.mock.method(fs, "open", (file, ...rest) => { if (path.basename(String(file)) === "events.jsonl") opened.push(file); return openFile(file, ...rest); });
    syncBuiltinESMExports(); t.after(() => { spy.mock.restore(); syncBuiltinESMExports(); });
    const check = async (change, prepare) => {
        await setCursor(change); await prepare?.();
        let access;
        const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        try {
            const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
            const post = async (route, input) => {
                const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
                const data = await res.json(); assert.equal(res.status, 200, data.error); return data;
            };
            headers["X-Board-Capability"] = (await post("/api/session", {})).capability;
            opened.length = 0;
            const preview = await post("/api/usage-records/preview", { source: "chat-log", scenarioId });
            assert.deepEqual(opened, [], "The chat log is not opened");
            assert.equal(preview.operationId, undefined);
            return preview.refusals;
        } finally { await runtime.close(); await access?.close(); }
    };
    const before = (await loadBoardState(app.context)).evidence;
    assert.deepEqual(await check({ offset: past, logBytes: past, backlogBytes: 0, partialBytes: 0 }), [{ reason: "chat-log-too-large", count: 1 }],
        "A log WIRE read to its end but that is past the limit says so");
    assert.deepEqual(await check({ offset: past, logBytes: past + 10, backlogBytes: 10 }), [{ reason: "chat-not-fully-read", count: 1 }],
        "A log WIRE hasn't finished reading says so, even past the limit");
    assert.deepEqual(await check({ offset: past, logBytes: past + 10, backlogBytes: 10, partialBytes: 10 }), [{ reason: "unfinished-chat-entry", count: 1 }],
        "A log whose only unread bytes are an unfinished last entry says so");
    assert.deepEqual(await check({}, () => rm(checkpointFile)), [{ reason: "saved-reading-unavailable", count: 1 }],
        "Without WIRE's saved reading of the chat, the log is not opened");
    assert.deepEqual((await loadBoardState(app.context)).evidence, before, "Checking saves nothing");
});
test("history compatibility: checking one app chat log without token records counts it from Copilot's approved records past a large entry it can't identify or a long reformatted reply", async t => {
    const fixture = await readChatsWithoutTotals(t, { unidentified: true, noncanonical: true }), { app, read } = fixture;
    await fixture.collector().close();
    let access;
    const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
        createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
    try {
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => {
            const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
            const data = await res.json(); assert.equal(res.status, 200, data.error); return data;
        };
        headers["X-Board-Capability"] = (await post("/api/session", {})).capability;
        const evidence = (await loadBoardState(app.context)).evidence, scenarioId = evidence.find(r => r.userPrompt?.text === fixture.text).scenarioId;
        // A repeated key can hide a different value, so that chat's log stays unverified.
        const ambiguous = await post("/api/usage-records/preview", { source: "chat-log",
            scenarioId: evidence.find(r => r.userPrompt?.text === "Find the invented budget.").scenarioId });
        assert.deepEqual([ambiguous.refusals, ambiguous.check], [[{ reason: "chat-not-ready", count: 1 }], "reformatted-entry"]);
        // Copilot's records missing one model round's call: no partial total is offered.
        const row = fixture.index.prepare("SELECT * FROM assistant_usage_events WHERE session_id = ? ORDER BY id DESC LIMIT 1").get(fixture.id);
        fixture.index.prepare("DELETE FROM assistant_usage_events WHERE id = ?").run(row.id);
        const partial = await post("/api/usage-records/preview", { source: "chat-log", scenarioId });
        assert.equal(partial.operationId, undefined);
        assert.deepEqual(partial.refusals, [{ reason: "calls-outside-rounds", count: 1 }]);
        fixture.index.prepare(`INSERT INTO assistant_usage_events (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
        const preview = await post("/api/usage-records/preview", { source: "chat-log", scenarioId });
        assert.deepEqual(preview.counts, { interactions: 1, chats: 1, tokens: 11400, refused: 0 });
        assert.equal((await read()).usage, null, "Checking saves nothing");
        await post("/api/usage-records/confirm", { source: "chat-log", operationId: preview.operationId, confirmed: true });
        const counted = await read();
        assert.equal(counted.usage?.total, 11400);
        assert.equal(counted.usageBasis, "copilot-usage-index");
    } finally { await runtime.close(); await access?.close(); }
});
test("context retention uses linear serialization work and keeps late results after eviction", { timeout: 30000 }, async t => {
    const app = await installation(t, { metadata174: true }), id = app.session(), count = 1200;
    const events = [
        event("user.message", { content: "Invented context-work request", messageId: "context-original" }),
        call("context-target"),
        ...Array.from({ length: count }, (_, index) => event("user.message", {
            content: "Ordinary invented filler ".repeat(80), messageId: `context-message-${index}`,
        }, `context-work-${index}`)),
    ];
    const file = await logFor(app, id, events), sourceBefore = await readFile(file);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    const stringify = JSON.stringify;
    let serializedEvents = 0;
    const tracked = value => value?.type === "user.message" && value.id?.startsWith("context-work-");
    const serialization = t.mock.method(JSON, "stringify", (value, ...args) => {
        if (Array.isArray(value)) for (const item of value) serializedEvents += Number(tracked(item));
        else serializedEvents += Number(tracked(value));
        return stringify(value, ...args);
    });
    let checked;
    try { checked = await collector.collectNow(); }
    finally { serialization.mock.restore(); }
    const first = await loadBoardState(app.context), target = first.evidence.find(row => row.toolCalls.some(call => call.toolCallId === "context-target"));
    assert.equal(target.userPrompt.text, "Invented context-work request");
    assert.equal(target.toolCalls[0].reportedOutcome, "unknown");
    assert.equal(checked.check.changes.added, 1);
    assert.equal(checked.historyCoverage.limited, 1);
    assert.ok(checked.metrics.contextEvictions > 0);
    assert.ok(serializedEvents <= count * 8,
        `Direct event serialization visits must remain linear: ${serializedEvents} visits for ${count} input messages`);
    t.diagnostic(JSON.stringify({ inputMessages: count, serializedEvents, contextEvictions: checked.metrics.contextEvictions }));
    const evidenceFile = path.join(app.context.dataDir, "private-evidence", first.evidenceFile), firstBytes = await readFile(evidenceFile);
    await appendFile(file, JSON.stringify(event("tool.execution_complete", { toolCallId: "context-target", success: true })) + "\n");
    const completed = await collector.collectNow(), after = await loadBoardState(app.context);
    assert.equal(completed.check.changes.added, 0);
    assert.equal(completed.check.changes.updated, 1);
    assert.equal(after.evidence.flatMap(row => row.toolCalls).length, 1);
    assert.equal(after.evidence[0].userPrompt.text, "Invented context-work request");
    assert.equal(after.evidence[0].toolCalls[0].reportedOutcome, "succeeded");
    assert.deepEqual(await readFile(configFile), configBefore);
    assert.deepEqual(await readFile(evidenceFile), firstBytes);
    assert.deepEqual((await readFile(file)).subarray(0, sourceBefore.length), sourceBefore);
    assert.equal(completed.config.enabled, false);
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.metrics.lastBytesRead, 0);
    assert.equal(unchanged.check.changes.added + unchanged.check.changes.updated, 0);
});

test("bounded oversized completion metadata updates the known call without retaining its body", { timeout: 30000 }, async t => {
    const app = await installation(t, { metadata174: true }), id = app.session();
    const body = JSON.stringify({ results: [{ statusCode: 200, body: { text: "PRIVATE_OVERSIZED_RESPONSE_" + "x".repeat(2 * 1024 ** 2) } }] });
    const file = await logFor(app, id, [
        event("user.message", { content: "Invented oversized completion request" }),
        call("oversized-completion"),
        event("tool.execution_complete", { toolCallId: "oversized-completion", success: true, result: { content: body } }),
    ]);
    const sourceBefore = await readFile(file);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    const result = await collector.collectNow(), state = await loadBoardState(app.context);
    assert.equal(state.evidence.length, 1);
    assert.equal(state.evidence[0].toolCalls.length, 1);
    const captured = state.evidence[0].toolCalls[0];
    assert.equal(captured.reportedOutcome, "succeeded");
    assert.equal(captured.toolSucceeded, true);
    assert.ok(captured.completionEventId);
    assert.deepEqual(captured.apiResults, [], "Metadata-only completion is not a claim about the unread API payload");
    assert.equal(result.check.outcome, "partial");
    assert.equal(result.metrics.oversizedLines, 1);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    const checkpoint = await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`), "utf8");
    assert.equal(checkpoint.includes("PRIVATE_OVERSIZED_RESPONSE_"), false);
    assert.equal(JSON.stringify(state.evidence).includes("PRIVATE_OVERSIZED_RESPONSE_"), false);
    assert.deepEqual(await readFile(file), sourceBefore);
    assert.deepEqual(await readFile(configFile), configBefore);
    const again = await collector.collectNow();
    assert.equal(again.metrics.lastBytesRead, 0);
    assert.equal(again.check.changes.added + again.check.changes.updated, 0);
});

test("recovered completions and richer full results are never overwritten by later completion deliveries", async t => {
    const app = await installation(t, { metadata174: true }), id = app.session();
    const start = call("recorded-completion"), completed = event("tool.execution_complete", {
        toolCallId: "recorded-completion", success: true,
        result: { content: "PRIVATE_LARGE_RESULT_" + "x".repeat(2 * 1024 ** 2) },
    });
    const file = await logFor(app, id, [event("user.message", { content: "Invented completion preservation request" }), start, completed]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const original = (await loadBoardState(app.context)).evidence[0].toolCalls[0];
    assert.equal(original.reportedOutcome, "succeeded");
    assert.deepEqual(original.apiResults, []);
    for (const completionId of [completed.id, "different-completion"]) {
        await appendFile(file, JSON.stringify({ ...completed, id: completionId,
            data: { toolCallId: start.data.toolCallId, success: true, result: { structuredContent: { results: [{ statusCode: 403 }] } } } }) + "\n");
        await collector.collectNow();
        assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0], original);
    }
    const richStart = call("rich-completion"), richEnd = event("tool.execution_complete", {
        toolCallId: "rich-completion", success: true, result: { structuredContent: { results: [{ statusCode: 403 }] } },
    });
    await appendFile(file, [event("user.message", { content: "Invented richer result" }), richStart, richEnd]
        .map(value => JSON.stringify(value) + "\n").join(""));
    await collector.collectNow();
    const rich = (await loadBoardState(app.context)).evidence.flatMap(record => record.toolCalls).find(call => call.toolCallId === "rich-completion");
    assert.deepEqual(rich.apiResults.map(result => result.statusCode), [403]);
    await appendFile(file, [richStart, { ...completed, id: "oversized-later",
        data: { ...completed.data, toolCallId: "rich-completion" } }].map(value => JSON.stringify(value) + "\n").join(""));
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(record => record.toolCalls)
        .find(call => call.toolCallId === "rich-completion"), rich);
});

test("extended pending metadata survives unchanged checks and restart without borrowing an old start", async t => {
    const app = await installation(t, { metadata174: true }), id = app.session();
    const file = await logFor(app, id, [event("user.message", { content: "Invented partial completion" }), call("pending-completion"),
        ...Array.from({ length: 6 }, () => event("assistant.message", { content: "x".repeat(900000) }))]);
    const completion = event("tool.execution_complete", { toolCallId: "pending-completion", success: true,
        result: { content: "PRIVATE_PENDING_BODY_" + "x".repeat(1536 * 1024) } });
    await appendFile(file, JSON.stringify(completion));
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    for (let pass = 0; pass < 4; pass++) {
        await collector.collectNow();
        const current = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json")));
        if (current.sources[id].cursor.backlogBytes === current.sources[id].cursor.partialBytes) break;
    }
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const before = JSON.parse(await readFile(indexFile)), cursor = before.sources[id].cursor;
    assert.equal(before.schemaVersion, 3);
    assert.ok(cursor.partialBytes > 1024 ** 2 && cursor.partialBytes < 4 * 1024 ** 2);
    assert.equal((await collector.collectNow()).metrics.lastBytesRead, 0);
    const deletion = createDeletionController(app.context);
    const preview = await deletion.preview("pending-proof", { scope: "all" });
    deletion.cancel("pending-proof", preview.operationId);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await appendFile(file, "\n");
    const completed = await collector.collectNow(), state = await loadBoardState(app.context);
    assert.ok(completed.metrics.lastBytesRead > cursor.partialBytes + 1);
    assert.ok(completed.metrics.lastBytesRead <= cursor.partialBytes + 1 + TAIL_LIMITS.chunkBytes);
    assert.equal(state.evidence[0].toolCalls[0].reportedOutcome, "unknown", "The saved start is outside the verified lookbehind and cannot authorize metadata recovery");
    const after = JSON.parse(await readFile(indexFile));
    assert.equal(after.sources[id].cursor.partialBytes, 0);
    assert.equal(after.sources[id].cursor.oversizedLines, 1);
    assert.equal(after.sources[id].cursor.offset, (await readFile(file)).length);
    assert.equal(JSON.stringify(state.evidence).includes("PRIVATE_PENDING_BODY_"), false);
    const checkpoint = await readFile(path.join(app.context.dataDir, "collector", after.fingerprint, `${id}.json`), "utf8");
    assert.equal(checkpoint.includes("PRIVATE_PENDING_BODY_"), false);
});

test("backfill resumes its own context after restart and deletion never restores its collected calls", async t => {
    const app = await installation(t, { metadata174: true }), id = app.session();
    const prompt = event("user.message", { content: "Invented prefix request across chunks" });
    const file = await logFor(app, id, [prompt, call("prefix-resume"),
        ...Array.from({ length: 6 }, () => event("assistant.message", { content: "x".repeat(900000) })),
        event("tool.execution_complete", { toolCallId: "prefix-resume", success: true,
            toolUsage: { requestId: "prefix-operation", model: "example", inputTokens: 6, outputTokens: 2,
                accounting: { usageId: "prefix-charge", sourceSessionId: id, sequence: 1 } },
            result: { content: [{ type: "text", text: "résumé" }], structuredContent: { results: [{ statusCode: 403 }] } } }),
    ]);
    const padding = await open(file, "a");
    try {
        await padding.writeFile(`{"id":"prefix-padding","type":"assistant.message","timestamp":"${new Date().toISOString()}","data":{"content":"`);
        const chunk = Buffer.alloc(1024 ** 2, 120);
        for (let offset = 0; offset < TAIL_LIMITS.initialFileBytes; offset += chunk.length) await padding.write(chunk);
        await padding.writeFile('"}}\n');
    } finally { await padding.close(); }
    const sourceHash = createHash("sha256").update(await readFile(file)).digest("hex");
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const first = await collector.collectNow();
    assert.equal(first.check.changes.added, 1);
    assert.equal(first.check.sourcesChecked, 1);
    assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls[0].reportedOutcome, "unknown");
    const indexFile = path.join(app.context.dataDir, "collector", "index.json"), index = JSON.parse(await readFile(indexFile));
    const mainFile = path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`);
    assert.equal(JSON.parse(await readFile(mainFile)).events.some(event => event.id === prompt.id), false);
    const prefixFile = path.join(app.context.dataDir, "collector", BACKFILL_DIRECTORY, `${id}.json`);
    assert.equal(JSON.parse(await readFile(prefixFile)).backfill.activeSource, id);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const second = await collector.collectNow(), state = await loadBoardState(app.context);
    assert.equal(second.check.changes.added, 0);
    assert.equal(second.check.changes.updated, 1);
    assert.equal(state.evidence[0].userPrompt.text, prompt.data.content);
    assert.deepEqual(state.evidence[0].toolCalls[0].apiResults.map(result => result.statusCode), [403]);
    assert.equal(state.evidence[0].toolCalls[0].returnedTextBytes, 8, "Prefix collection measures the original UTF-8 text across restart");
    const [reading] = (await currentStatePayload(app.context, state)).scenarios;
    assert.deepEqual(reading.toolCalls[0].toolTokens, { input: 6, output: 2, total: 8 });
    assert.equal(reading.usage, null, "A tool's own meter isn't a conversation model receipt");
    assert.equal(JSON.parse(await readFile(prefixFile)).backfill.activeSource, null);
    assert.equal(JSON.parse(await readFile(mainFile)).events.some(event => event.id === prompt.id), false);
    const deletion = createDeletionController(app.context, { validateBackfillCheckpoint });
    const preview = await deletion.preview("prefix-delete", { scope: "all" });
    await deletion.confirm("prefix-delete", { operationId: preview.operationId, confirmed: true });
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence, []);
    assert.equal(JSON.parse(await readFile(prefixFile)).backfill.sources[0].phase, "suppressed");
    assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"), sourceHash);
});

test("backfill preserves the same credential-excluded prompt boundary as live-tail collection", async t => {
    for (const backfill of [false, true]) {
        const app = await installation(t, { metadata174: true }), id = app.session();
        const file = await logFor(app, id, [
            event("user.message", { content: "Invented earlier unrelated request" }),
            event("user.message", { content: "Invented excluded current request", messageId: "ghp_" + "a".repeat(30) }),
            call("after-excluded-prompt"),
        ]);
        if (backfill) {
            const padding = await open(file, "a");
            try {
                await padding.writeFile(`{"id":"boundary-padding","type":"assistant.message","timestamp":"${new Date().toISOString()}","data":{"content":"`);
                const chunk = Buffer.alloc(1024 ** 2, 120);
                for (let offset = 0; offset < TAIL_LIMITS.initialFileBytes; offset += chunk.length) await padding.write(chunk);
                await padding.writeFile('"}}\n');
            } finally { await padding.close(); }
        }
        const collector = await createCollector(app.context, { timers: false });
        app.cleanup.push(() => collector.close());
        await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
        const collected = await collector.collectNow(), state = await loadBoardState(app.context);
        const record = state.evidence.find(value => value.toolCalls.some(call => call.toolCallId === "after-excluded-prompt"));
        assert.ok(record);
        if (backfill) assert.equal(collected.backfill.visitedSources, 1);
        assert.equal(record.userPrompt.text, null, `${backfill ? "Backfill" : "Live tail"} cannot borrow the preceding request`);
        assert.equal(record.userPrompt.capture.reason, "credential-excluded");
        assert.doesNotMatch(JSON.stringify(state.evidence), /ghp_|Invented excluded current request/);
    }
});

test("an unrelated append after checkpoint compaction preserves a completed interaction's model history", async t => {
    const app = await installation(t), id = app.session();
    const at = Date.now() - 10000;
    const write = (e, ms) => ({ ...e, timestamp: new Date(at + ms).toISOString() });
    const p = write(event("user.message", { content: "Review the harbor notes.", messageId: "first" }), 0);
    const response = write(event("assistant.message", { model: "Alder", originatingMessageId: "first", phase: "final_answer",
        content: "Harbor notes reviewed.", turnId: "first-turn", apiCallId: "first-request" }), 20);
    const file = await logFor(app, id, [p, write(call(), 10), response, write(event("assistant.turn_end", { turnId: "first-turn" }), 30)]);
    let collector = await createCollector(app.context, { timers: false }); app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const [original] = (await loadBoardState(app.context)).evidence;
    assert.equal(original.originalModelEvidence.partial, false);
    const append = events => appendFile(file, events.map(e => JSON.stringify(e) + "\n").join(""));
    await append([write(event("user.message", { content: "A different request.", messageId: "second" }), 40),
        ...Array.from({ length: 320 }, (_, i) => write(event("assistant.turn_start", { turnId: `later-${i}` }), 50 + i))]);
    await collector.collectNow(); await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await append([write(event("assistant.turn_end", { turnId: "later-319" }), 400)]);
    await collector.collectNow();
    const [retained] = (await loadBoardState(app.context)).evidence;
    assert.deepEqual(retained.responseTiming, original.responseTiming);
    assert.deepEqual(retained.originalModelEvidence, original.originalModelEvidence);
});

test("original model metadata survives collection, context eviction and restart without capturing replies", async t => {
    const app = await installation(t), id = app.session(), now = Date.now() - 10000;
    const timed = (type, data, ms, eventId) => ({ ...event(type, data, eventId), timestamp: new Date(now + ms).toISOString() });
    const prompt = timed("user.message", { content: "Invented model request", messageId: "original-message" }, 0);
    const start = { ...call("model-call"), timestamp: new Date(now + 10).toISOString() };
    start.data.model = "tool-hint-only";
    const response = (model, ms, turn) => timed("assistant.message", { model, originatingMessageId: "original-message",
        apiCallId: `api-${turn}`, turnId: turn, phase: "final_answer", toolRequests: [],
        content: "PRIVATE_MODEL_REPLY", reasoningText: "PRIVATE_MODEL_REASONING" }, ms);
    const first = response("recorded-model-a", 100, "first");
    const file = await logFor(app, id, [prompt, start, first, timed("assistant.turn_end", { turnId: "first" }, 101)]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    let state = await loadBoardState(app.context);
    const scenarioId = state.evidence[0].scenarioId;
    assert.equal(interactionModelFact(state.evidence[0]).value, "recorded-model-a");
    const filler = Array.from({ length: 2050 }, (_, index) =>
        timed("user.message", { content: "Unrelated invented prompt", messageId: `other-${index}` }, index + 200));
    const updatedStart = { ...start, data: { ...start.data, arguments: { entityUrls: ["/me/events"] } } };
    await appendFile(file, [updatedStart, ...filler].map(value => JSON.stringify(value) + "\n").join(""));
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence[0].toolCalls[0].requestArgs.entityUrls, ["/me/events"],
        "model conflict tracking must not change last-delivered tool metadata semantics");
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const last = response("recorded-model-b", 3000, "second");
    await appendFile(file, [last, timed("assistant.turn_end", { turnId: "second" }, 3001)].map(value => JSON.stringify(value) + "\n").join(""));
    const originalBytes = await readFile(file);
    await collector.collectNow();
    state = await loadBoardState(app.context);
    const retained = state.evidence.find(value => value.scenarioId === scenarioId);
    assert.equal(interactionModelFact(retained).value, "recorded-model-a then recorded-model-b (partial record)");
    assert.equal(retained.originalModelEvidence.responses.length, 2);
    assert.doesNotMatch(JSON.stringify(state.evidence), /PRIVATE_MODEL/);
    assert.equal(state.personalEvaluation, undefined);
    const fingerprint = createHash("sha256").update(JSON.stringify([app.config.appDbPath, app.config.sessionRoot, 30])).digest("hex");
    assert.doesNotMatch(await readFile(path.join(app.context.dataDir, "collector", fingerprint, id + ".json"), "utf8"), /PRIVATE_MODEL/);
    assert.deepEqual(await readFile(file), originalBytes);
});

async function legacyModelInstallation(t, { spacingMs = 2000 } = {}) {
    const app = await installation(t), id = app.session(), now = Date.now() - spacingMs - 10000;
    const timed = (type, data, ms, eventId) => ({ ...event(type, data, eventId), timestamp: new Date(now + ms).toISOString() });
    const events = [0, 1].flatMap(index => [
        timed("user.message", { content: "Invented legacy request", messageId: `message-${index}` }, index * spacingMs, `prompt-${index}`),
        { ...call(`model-${index}`), timestamp: new Date(now + index * spacingMs + 10).toISOString(),
            data: { ...call(`model-${index}`).data, model: "tool-only-hint" } },
        timed("assistant.message", { originatingMessageId: `message-${index}`, apiCallId: "x".repeat(480) + index,
            model: `original-model-${index}`, turnId: `${index}`, phase: "final_answer", toolRequests: [],
            content: "PRIVATE_MODEL_REPLY", reasoningText: "PRIVATE_MODEL_REASONING" }, index * spacingMs + 100, `response-${index}`),
        timed("assistant.turn_end", { turnId: `${index}` }, index * spacingMs + 101, `end-${index}`),
    ]);
    const file = await logFor(app, id, events);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const first = await loadBoardState(app.context);
    assert.equal(interactionModelFact(first.evidence[0]).value, "original-model-0");
    await replaceEvidence(app.context, records => ({ records: records.map(record => {
        const { originalModelEvidence, ...legacy } = record;
        return legacy;
    }), importCoverage: first.importCoverage }));
    const fingerprint = createHash("sha256").update(JSON.stringify([app.config.appDbPath, app.config.sessionRoot, 30])).digest("hex");
    const checkpointFile = path.join(app.context.dataDir, "collector", fingerprint, id + ".json");
    const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
    for (const event of checkpoint.events) if (event.type === "assistant.message") delete event.data.wireOriginalModel;
    await writeFile(checkpointFile, JSON.stringify(checkpoint));
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    const before = await loadBoardState(app.context);
    assert.ok(before.evidence.every(record => interactionModelFact(record).value === "Not verified (tool metadata only)"));
    return { ...app, id, file, before, collector, checkpointFile, restart: async () => {
        await collector.close();
        collector = await createCollector(app.context, { timers: false });
        return collector;
    } };
}

test("explicit original-model qualification cannot fill selected legacy metadata, including after restart", async t => {
    const app = await legacyModelInstallation(t);
    const input = { operationId: randomUUID(), scenarioIds: [app.before.evidence[0].scenarioId],
        expectedSourceRevision: app.before.evidenceRevision };
    const sourceBefore = await readFile(app.file), checkpointBefore = await readFile(app.checkpointFile);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json"), indexBefore = await readFile(indexFile);
    const fingerprints = app.before.evidence.map(evaluationRecordFingerprint), key = "a".repeat(64);
    const reports = app.before.evidence.map(record => buildSanitizedRecord(record, key));
    await assert.rejects(app.collector.qualifyInteractionModels(input), /only as new activity arrives/);
    const after = await loadBoardState(app.context);
    assert.equal(interactionModelFact(after.evidence[0]).value, "Not verified (tool metadata only)");
    assert.deepEqual(after.evidence[1], app.before.evidence[1]);
    assert.deepEqual(after.evidence.map(({ originalModelEvidence, ...record }) => record), app.before.evidence);
    assert.deepEqual(after.evidence.map(evaluationRecordFingerprint), fingerprints);
    assert.deepEqual(after.evidence.map(record => buildSanitizedRecord(record, key)), reports);
    for (const field of ["cards", "exports", "personalEvaluation", "deletion", "pseudonymKey"]) assert.deepEqual(after[field], app.before[field]);
    assert.deepEqual(await readFile(app.file), sourceBefore);
    assert.deepEqual(await readFile(app.checkpointFile), checkpointBefore);
    assert.deepEqual(await readFile(indexFile), indexBefore);
    assert.doesNotMatch(JSON.stringify(after), /PRIVATE_MODEL/);
    assert.deepEqual(after.evidence, app.before.evidence);
    const restarted = await app.restart();
    assert.equal((await restarted.status()).interactionModelQualification, null);
    await assert.rejects(restarted.qualifyInteractionModels(input), /only as new activity arrives/);
    assert.equal((await loadBoardState(app.context)).revision, after.revision);
    assert.deepEqual((await loadBoardState(app.context)).evidence, after.evidence);
    await appendFile(app.file, JSON.stringify(event("session.info", {})) + "\n");
    await restarted.collectNow();
    assert.equal(interactionModelFact((await loadBoardState(app.context)).evidence[0]).value, "Not verified (tool metadata only)",
        "Ordinary collection must not reinterpret pre-model checkpoint omissions as conflicting original metadata.");
    await assert.rejects(restarted.qualifyInteractionModels({ ...input, operationId: randomUUID() }), /only as new activity arrives/);
    await restarted.setEnabled(false);
    await assert.rejects(restarted.qualifyInteractionModels({ ...input, operationId: randomUUID(),
        expectedSourceRevision: after.evidenceRevision }), /already be enabled/);
});

test("original-model qualification leaves all selected evidence untouched for missing, conflicting or deleted metadata", async t => {
    const app = await legacyModelInstallation(t), original = await readFile(app.file, "utf8");
    for (const failure of ["missing", "conflicting", "deleted"]) {
        const events = original.trim().split("\n").map(line => JSON.parse(line));
        const response = events.find(event => event.id === "response-1");
        if (failure === "missing") delete response.data.model;
        if (failure === "conflicting") events.push({ ...response, data: { ...response.data, model: "conflicting-model" } });
        if (failure === "deleted") await updateBoardState(app.context, state => {
            state.deletion = { schemaVersion: 1, identities: [], contextCalls: [],
                events: [eventIdentity(app.id, "response-1")], operations: {} };
        });
        await writeFile(app.file, events.map(event => JSON.stringify(event) + "\n").join(""));
        const before = await loadBoardState(app.context), stateFile = path.join(app.context.dataDir, "workiq-evidence-board-v1.state.json");
        const stateBytes = await readFile(stateFile), checkpointBytes = await readFile(app.checkpointFile);
        const input = { operationId: randomUUID(), scenarioIds: before.evidence.map(record => record.scenarioId),
            expectedSourceRevision: before.evidenceRevision };
        await assert.rejects(app.collector.qualifyInteractionModels(input), /only as new activity arrives/);
        assert.deepEqual(await readFile(stateFile), stateBytes, failure);
        assert.deepEqual(await readFile(app.checkpointFile), checkpointBytes);
        assert.deepEqual((await loadBoardState(app.context)).evidence, before.evidence);
    }
});

test("original-model qualification rejects stale, unapproved and noneligible scope before reading or writing", async t => {
    const app = await legacyModelInstallation(t);
    const input = { operationId: randomUUID(), scenarioIds: [app.before.evidence[0].scenarioId],
        expectedSourceRevision: app.before.evidenceRevision };
    const stateFile = path.join(app.context.dataDir, "workiq-evidence-board-v1.state.json"), bytes = await readFile(stateFile);
    for (const invalid of [
        { ...input, expectedSourceRevision: input.expectedSourceRevision - 1 },
        { ...input, scenarioIds: ["not-retained"] },
        { ...input, scenarioIds: [input.scenarioIds[0], input.scenarioIds[0]] },
        { ...input, source: "unapproved" },
    ]) await assert.rejects(app.collector.qualifyInteractionModels(invalid));
    app.db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(new Date().toISOString(), app.id);
    await assert.rejects(app.collector.qualifyInteractionModels(input), /only as new activity arrives/);
    assert.deepEqual(await readFile(stateFile), bytes);
    const other = await installation(t), unapproved = await createCollector(other.context, { timers: false });
    other.cleanup.push(() => unapproved.close());
    await assert.rejects(unapproved.qualifyInteractionModels(input), /already be enabled/);
});

for (const scope of ["range", "all"]) test(`model qualification receipts retain no record identifiers through ${scope} deletion, managed copies and restart`, async t => {
    const app = await legacyModelInstallation(t, { spacingMs: 86400000 });
    const stateFile = path.join(app.context.dataDir, "workiq-evidence-board-v1.state.json");
    const selected = app.before.evidence[0], input = { operationId: randomUUID(),
        scenarioIds: [selected.scenarioId], expectedSourceRevision: app.before.evidenceRevision };
    const result = { operationId: input.operationId, phase: "complete", requested: 1, applied: 1, results: [{ status: "recorded" }], bytesRead: 1024, error: null };
    await updateBoardState(app.context, state => {
        state.originalModelQualification = { ...result, version: 1, inputHash: createHash("sha256")
            .update(JSON.stringify([input.operationId, input.scenarioIds, input.expectedSourceRevision])).digest("hex") };
    });
    await assert.rejects(app.collector.qualifyInteractionModels({ ...input, scenarioIds: [app.before.evidence[1].scenarioId] }), /identity.*different scope/);
    const copy = await readFile(stateFile);
    await writeFile(path.join(app.context.dataDir, "prior-state.snapshot.json"), copy);
    await writeFile(path.join(app.context.dataDir, "collector", "before-dynamic-state.json"), copy);
    const deletion = createDeletionController(app.context);
    const day = selected.userPrompt.sourceTimestamp.slice(0, 10);
    const preview = await deletion.preview("model-proof", { scope, ...(scope === "range" ? { from: day, to: day } : {}),
        timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("model-proof", { operationId: preview.operationId, confirmed: true });
    const afterDelete = await loadBoardState(app.context);
    assert.equal(afterDelete.evidence.length, scope === "all" ? 0 : 1);
    const receipt = afterDelete.originalModelQualification;
    assert.ok(receipt, "A content-free receipt retains lost-response meaning without restoring data.");
    assert.ok(!JSON.stringify(receipt).includes(selected.scenarioId));
    assert.ok(!JSON.stringify((await app.collector.status()).interactionModelQualification).includes(selected.scenarioId));
    const rootFiles = async directory => (await Promise.all((await readdir(directory, { withFileTypes: true }))
        .map(entry => entry.isDirectory() ? rootFiles(path.join(directory, entry.name)) : [path.join(directory, entry.name)]))).flat();
    for (const file of await rootFiles(app.context.dataDir)) {
        if (!file.endsWith(".json")) continue;
        const text = await readFile(file, "utf8");
        assert.ok(!text.includes(selected.scenarioId), `Deleted record identifier remains in ${path.relative(app.context.dataDir, file)}`);
    }
    const restarted = await app.restart();
    const stateBytes = await readFile(stateFile);
    assert.deepEqual((await restarted.status()).interactionModelQualification, result);
    assert.deepEqual(await restarted.qualifyInteractionModels(input), result);
    assert.deepEqual(await readFile(stateFile), stateBytes, "Replaying a receipt after deletion cannot restore metadata or advance the revision.");
    assert.deepEqual((await loadBoardState(app.context)).evidence, afterDelete.evidence);
});

test("collector checkpoints never retain full, empty, malformed, multiline or oversized JSON response payloads", async t => {
    const app = await installation(t), id = app.session();
    const payload = { statusCode: 403, error: { code: "failure", message: "Access denied", stack: "PRIVATE_STACK" }, body: { name: "PRIVATE_PERSON" } };
    const results = [
        { content: JSON.stringify(payload) },
        { content: [{ type: "text", text: JSON.stringify({ ...payload, results: [] }) }] },
        { content: [{ type: "text", text: JSON.stringify({ ...payload, results: [{ statusCode: 403, body: { text: "PRIVATE_ENTITY" } }] }) }] },
        { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] },
        { content: [{ type: "text", text: '{"statusCode":403,"body":{"name":"PRIVATE_MALFORMED"' }] },
        { content: [{ type: "text", text: '{"statusCode":403,"body":{"name":"PRIVATE_OVERSIZED","padding":"' + "x".repeat(256001) + '"}}' }] },
        { content: [{ type: "text", text: '```json\n{"statusCode":403,"body":"PRIVATE_FENCED"}\n```' }] },
        { content: [{ type: "text", text: '{"statusCode":403,"body":"PRIVATE_BLOCK_ONE"}' }, { type: "text", text: '{"statusCode":503,"body":"PRIVATE_BLOCK_TWO"}' }] },
        { structuredContent: { statusCode: { body: "PRIVATE_STATUS" }, httpStatus: "PRIVATE_STATUS", body: "PRIVATE_STRUCTURED" } },
    ];
    const events = [event("user.message", { content: "Invented checkpoint privacy case" }),
        ...results.flatMap((result, index) => [call(`payload-${index}`), event("tool.execution_complete", { toolCallId: `payload-${index}`, success: false, result })])];
    const file = await logFor(app, id, events);
    const sourceBefore = await readFile(file);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const fingerprint = createHash("sha256").update(JSON.stringify([app.config.appDbPath, app.config.sessionRoot, 30])).digest("hex");
    const checkpoint = await readFile(path.join(app.context.dataDir, "collector", fingerprint, id + ".json"), "utf8");
    const state = await loadBoardState(app.context);
    assert.doesNotMatch(checkpoint, /PRIVATE_/);
    assert.doesNotMatch(JSON.stringify(state.evidence), /PRIVATE_/);
    assert.equal(state.evidence.flatMap(record => record.toolCalls).length, results.length);
    assert.equal(state.evidence[0].toolCalls[2].apiResults[0].statusCode, 403);
    assert.equal(state.evidence[0].toolCalls[0].failureEvidence.code, "failure");
    const direct = extractScenarios(events, { sessionId: id }, events[0].timestamp, events.at(-1).timestamp).scenarios;
    assert.doesNotMatch(JSON.stringify(direct), /PRIVATE_/);
    assert.deepEqual(await readFile(file), sourceBefore);
});

test("response timing is captured once and cannot be restored by a historical request", { timeout: 20000 }, async t => {
    const app = await installation(t), id = app.session(), now = Date.now() - 5000;
    const prompt = { ...event("user.message", { content: "Synthetic timing request", messageId: "message" }), timestamp: new Date(now).toISOString() };
    const start = { ...call("timing-call"), timestamp: new Date(now + 100).toISOString() };
    const complete = { ...event("tool.execution_complete", { toolCallId: "timing-call", success: true }), timestamp: new Date(now + 500).toISOString() };
    const answer = { ...event("assistant.message", { content: "PRIVATE_TIMING_ANSWER", phase: "final_answer", turnId: "turn", toolRequests: [] }), timestamp: new Date(now + 1200).toISOString() };
    const end = { ...event("assistant.turn_end", { turnId: "turn" }), timestamp: new Date(now + 1250).toISOString() };
    const file = await logFor(app, id, [prompt, start, complete, answer, end]);
    const collector = await createCollector(app.context);
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const first = await loadBoardState(app.context);
    const recordId = first.evidence[0].scenarioId;
    await replaceEvidence(app.context, current => ({
        records: current.map(record => { const copy = { ...record }; delete copy.responseTiming; return copy; }),
        importCoverage: first.importCoverage,
    }));
    const before = await loadBoardState(app.context), status = await collector.status();
    const primary = status.cursors.find(row => row.sessionId === id).cursor.offset;
    const sourceHash = createHash("sha256").update(await readFile(file)).digest("hex");
    const operationId = randomUUID();
    assert.equal(first.evidence[0].responseTiming.durationMs, 1200);
    await assert.rejects(collector.qualifyResponseTimings({ operationId, scenarioIds: [recordId], expectedSourceRevision: before.evidenceRevision }), /only as new activity arrives/);
    const afterStatus = await collector.status();
    assert.equal(afterStatus.responseTimingQualification, null);
    assert.equal(afterStatus.cursors.find(row => row.sessionId === id).cursor.offset, primary);
    const final = await loadBoardState(app.context);
    assert.deepEqual(final.evidence, before.evidence);
    assert.equal(final.personalEvaluation, undefined);
    assert.doesNotMatch(JSON.stringify(final.evidence), /PRIVATE_TIMING_ANSWER/);
    assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"), sourceHash);
    await collector.setEnabled(false);
    await assert.rejects(collector.qualifyResponseTimings({ operationId: randomUUID(), scenarioIds: [recordId], expectedSourceRevision: final.evidenceRevision }), /only as new activity arrives/);
});

test("compatible metadata174 manual check collects new activity instead of unsupported-version failure", async t => {
    const app = await installation(t, { metadata174: true }), id = app.session();
    app.db.exec("PRAGMA user_version=156");
    const file = await logFor(app, id, [event("user.message", { content: "Invented compatible upgrade" }), call("before-upgrade")]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    const before = await collector.status(), stateBefore = await loadBoardState(app.context);
    app.db.exec("PRAGMA user_version=174");
    await appendFile(file, JSON.stringify(call("after-upgrade")) + "\n");
    const sourcesBefore = await Promise.all([app.config.appDbPath, file].map(name => readFile(name)));
    const receipt = await collector.collectNow();
    assert.equal(receipt.discovery.schemaVersion, 174);
    assert.equal(receipt.discovery.adapter, before.discovery.adapter);
    assert.equal(receipt.configVersion, before.configVersion);
    assert.equal(receipt.check.changes.added, 1);
    assert.ok(receipt.cursors[0].cursor.offset > before.cursors[0].cursor.offset);
    const state = await loadBoardState(app.context);
    assert.equal(state.evidence[0].toolCalls.length, 2);
    assert.deepEqual(state.personalEvaluation, stateBefore.personalEvaluation);
    assert.deepEqual(await readFile(configFile), configBefore);
    assert.deepEqual(await Promise.all([app.config.appDbPath, file].map(name => readFile(name))), sourcesBefore);
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.check.changes.added, 0);
    assert.equal(unchanged.check.changes.updated, 0);
    assert.equal(unchanged.metrics.lastBytesRead, 0);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    const restarted = await collector.collectNow();
    assert.equal(restarted.discovery.schemaVersion, 174);
    assert.equal(restarted.configVersion, before.configVersion);
    assert.deepEqual(restarted.cursors[0].cursor, unchanged.cursors[0].cursor);
    assert.equal(restarted.metrics.lastBytesRead, 0);
    assert.deepEqual((await loadBoardState(app.context)).evidence, state.evidence);
});

test("compatible additive metadata upgrade is reconciled by automatic collection without changing approval or capture", { timeout: 10000 }, async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const app = await installation(t, { metadata174: true }), id = app.session();
    app.db.exec("PRAGMA user_version=166");
    const file = await logFor(app, id, [event("user.message", { content: "Invented interval upgrade" }), call("interval-before")]);
    let committed;
    const collector = await createCollector(app.context, { onCommitted: check => committed?.(check) });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const before = await collector.status(), stateBefore = await loadBoardState(app.context);
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    for (const version of [174, 175]) {
        app.db.exec(`PRAGMA user_version=${version}`);
        if (version === 175) app.db.exec("ALTER TABLE sessions ADD COLUMN unrelated_feature TEXT; CREATE INDEX invented_title_index ON sessions(title)");
        await appendFile(file, JSON.stringify(call(`interval-after-${version}`)) + "\n");
        const next = new Promise(resolve => { committed = resolve; });
        t.mock.timers.tick(31000);
        const receipt = await next, status = await collector.status(), state = await loadBoardState(app.context);
        assert.equal(status.discovery.schemaVersion, version);
        assert.equal(status.state, "collecting-on-interval");
        assert.equal(receipt.changes.added, 1);
        assert.equal(status.lastCheck, null, "An automatic cycle does not fabricate a manual-check receipt");
        assert.ok(status.cursors[0].cursor.offset > before.cursors[0].cursor.offset);
        assert.equal(state.evidence[0].toolCalls.length, version === 174 ? 2 : 3);
        assert.deepEqual(state.personalEvaluation, stateBefore.personalEvaluation);
        assert.deepEqual(await readFile(configFile), configBefore);
        assert.equal(status.configVersion, before.configVersion);
        assert.equal(status.config.sourceAdapter, before.config.sourceAdapter);
    }
});

test("compatible version changes do not interpret unfamiliar workspace types as eligible local histories", async t => {
    const app = await installation(t), id = app.session(), project = randomUUID();
    app.db.exec("PRAGMA user_version=175");
    app.db.prepare("INSERT INTO projects VALUES(?,?)").run(project, "Invented future mapping");
    app.db.prepare("INSERT INTO workspaces VALUES(?,?,?,?,?,?,?)")
        .run(randomUUID(), id, project, "Invented unknown workspace", null, "local", "new-unverified-type");
    const discovered = await discoverSources(app.config);
    assert.equal(discovered.roster[0].eligible, false);
    assert.equal(discovered.roster[0].disposition, "unmapped-workspace-type");
});

test("ordinary collection retains every eligible journal call across concurrent metadata writes and restart", async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const app = await installation(t), id = app.session(), other = app.session();
    app.db.exec("PRAGMA journal_mode=WAL; ALTER TABLE sessions ADD COLUMN updated_at TEXT");
    const file = await logFor(app, id, [event("user.message", { content: "First invented question" }), call("initial")]);
    const otherFile = await logFor(app, other);
    let completed;
    const start = () => createCollector(app.context, { onCommitted: check => completed?.resolve(check) });
    let collector = await start();
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const before = JSON.parse(await readFile(indexFile));
    const checkpointFile = source => path.join(path.dirname(indexFile), before.fingerprint, `${source}.json`);
    const appendCall = (journal, name) => appendFileSync(journal, [event("user.message", { content: `Invented ${name} question` }), call(name)]
        .map(row => JSON.stringify(row) + "\n").join(""));
    async function reconcile() {
        const expected = [];
        for (const [source, journal] of [[id, file], [other, otherFile]]) {
            const bytes = await readFile(journal);
            assert.equal(JSON.parse(await readFile(checkpointFile(source))).cursor.offset, bytes.length);
            const originals = bytes.toString().trimEnd().split("\n").map(line => JSON.parse(line));
            expected.push(...originals.filter(row => row.type === "tool.execution_start" && row.data.toolName === "workiq-fetch")
                .map(row => `${source}:${row.id}:${row.data.toolCallId}`));
        }
        const retained = (await loadBoardState(app.context)).evidence.flatMap(row =>
            row.toolCalls.map(call => `${row.sourceSessionId}:${call.startEventId}:${call.toolCallId}`));
        assert.deepEqual(retained.sort(), expected.sort(), "The input journals must match durable calls, including multiplicity.");
        return retained.length;
    }
    appendCall(file, "before-read");
    // Let the producer commit from its own connection after SQLite has pinned the reader's snapshot.
    const prepare = DatabaseSync.prototype.prepare;
    let write = () => {
        app.db.prepare("UPDATE sessions SET updated_at=? WHERE id=?").run(new Date().toISOString(), other);
        appendCall(otherFile, "during-read");
    };
    t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
        const statement = prepare.call(this, sql);
        if (sql === "PRAGMA user_version" && write) {
            const get = statement.get.bind(statement);
            statement.get = () => { const result = get(); const commit = write; write = null; commit(); return result; };
        }
        return statement;
    });
    const nextInterval = async ms => {
        completed = Promise.withResolvers();
        const failed = t.mock.method(console, "error", (label, diagnostic) => {
            if (label === "[workiq-collector] collection failed") completed.reject(new Error(JSON.stringify(diagnostic)));
        });
        try { t.mock.timers.tick(ms); await completed.promise; }
        finally { failed.mock.restore(); completed = null; }
    };
    await nextInterval(31000);
    assert.equal(write, null);
    assert.equal(await reconcile(), 3);
    appendCall(file, "immediately-after");
    await nextInterval(5000);
    assert.equal(await reconcile(), 4);
    // Both bounded observations of every read again within the check can overlap producer commits.
    // Keep each cursor behind its unread calls.
    const saved = await Promise.all([id, other].map(source => readFile(checkpointFile(source))));
    const reads = 2 * (SOURCE_CHANGE_RETRY_MS.length + 1);
    let overlaps = 0;
    const churn = () => {
        app.db.prepare("UPDATE sessions SET updated_at=? WHERE id=?").run(`producer-${++overlaps}`, other);
        appendCall(overlaps === 1 ? file : otherFile, `while-refused-${overlaps}`);
        if (overlaps < reads) write = churn;
    };
    write = churn;
    await assert.rejects(collector.collectNow(), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "metadata-read" });
    assert.equal(overlaps, reads);
    assert.deepEqual(await Promise.all([id, other].map(source => readFile(checkpointFile(source)))), saved);
    appendCall(file, "after-busy-read");
    await nextInterval(5000);
    assert.equal(await reconcile(), 13);
    const state = await loadBoardState(app.context), checkpoint = await readFile(checkpointFile(id));
    appendCall(file, "before-refusal");
    // The chat's membership changes between the two reads of every attempt: archived, restored, archived, restored.
    let statements = 0;
    const toggle = () => {
        if (++statements % 2) app.db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(statements % 4 === 1 ? new Date().toISOString() : null, id);
        if (statements < reads) write = toggle;
    };
    write = toggle;
    await assert.rejects(collector.collectNow(), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "membership" });
    assert.equal(statements, reads);
    assert.deepEqual((await loadBoardState(app.context)).evidence, state.evidence);
    assert.deepEqual(await readFile(checkpointFile(id)), checkpoint);
    app.db.prepare("UPDATE sessions SET archived_at=NULL WHERE id=?").run(id);
    appendCall(otherFile, "after-refusal");
    await nextInterval(5000);
    assert.equal(await reconcile(), 15);
    await collector.close();
    appendCall(file, "during-restart");
    collector = await start();
    await nextInterval(5000);
    assert.equal(await reconcile(), 16);
});

test("a metadata-read refusal recovers on the next ordinary interval without changing approval or retained facts", async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const app = await installation(t), id = app.session();
    app.db.exec("PRAGMA journal_mode=WAL; UPDATE sessions SET title='Invented interval recovery'");
    await logFor(app, id, [event("user.message", { content: "Invented retained request" }), call()]);
    let committed;
    const collector = await createCollector(app.context, { onCommitted: check => committed?.(check) });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const before = await loadBoardState(app.context), statusBefore = await collector.status();
    const configFile = path.join(app.context.dataDir, "collector", "config.json"), configBefore = await readFile(configFile);
    const interval = Promise.withResolvers(), prepare = DatabaseSync.prototype.prepare;
    const log = t.mock.method(console, "error", () => {});
    const metadataChange = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
        const statement = prepare.call(this, sql);
        if (sql === "PRAGMA user_version") {
            const get = statement.get.bind(statement);
            statement.get = () => {
                const result = get();
                app.db.exec("INSERT OR REPLACE INTO projects VALUES('unrelated-project','Invented concurrent metadata')");
                return result;
            };
        }
        return statement;
    });
    let diagnostic;
    try {
        await assert.rejects(collector.collectNow(), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "metadata-read" });
        // The last good roster is less than 30 seconds old. It must not clear the failed read.
        committed = check => interval.resolve(check);
        log.mock.mockImplementation((_label, failure) => interval.resolve(failure));
        t.mock.timers.tick(5000);
        diagnostic = await interval.promise;
    }
    finally { metadataChange.mock.restore(); log.mock.restore(); }
    await setImmediate();
    assert.deepEqual(diagnostic, { code: "COLLECTION_SOURCE_CHANGED", stage: "source-read", sourceChange: "metadata-read" });
    const refused = await collector.status();
    assert.equal(refused.state, "collecting-on-interval", "One refused read is retried, not a collection error.");
    assert.equal(refused.lastFailure.retrying, true);
    assert.deepEqual(refused.cursors, statusBefore.cursors);
    assert.deepEqual(await loadBoardState(app.context), before);
    const next = new Promise(resolve => { committed = resolve; });
    t.mock.timers.tick(5000);
    await next;
    const recovered = await collector.status();
    assert.equal(recovered.state, "collecting-on-interval");
    assert.equal(recovered.error, null);
    assert.equal(recovered.connected, true);
    assert.equal(recovered.lastCheck, null, "Automatic recovery must not fabricate a manual check.");
    assert.equal(recovered.revision, statusBefore.revision);
    assert.equal(recovered.metrics.lastBytesRead, 0);
    assert.deepEqual(await readFile(configFile), configBefore);
    assert.deepEqual(await loadBoardState(app.context), before);
    t.diagnostic(JSON.stringify({ diagnostic, recovery: "next scheduled interval", unchangedRevision: recovered.revision }));
});

test("chats that keep changing are retried quietly and become a collection error only past the settle time", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const app = await installation(t), id = app.session();
    app.db.exec("PRAGMA journal_mode=WAL; UPDATE sessions SET title='Invented settling chat'");
    await logFor(app, id, [event("user.message", { content: "Invented settling request" }), call()]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const log = t.mock.method(console, "error", () => {}), prepare = DatabaseSync.prototype.prepare;
    const metadataChange = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
        const statement = prepare.call(this, sql);
        if (sql === "PRAGMA user_version") {
            const get = statement.get.bind(statement);
            statement.get = () => {
                const result = get();
                app.db.exec("INSERT OR REPLACE INTO projects VALUES('unrelated-project','Invented concurrent metadata')");
                return result;
            };
        }
        return statement;
    });
    try {
        // Six checks in a row stopped, as while an agent keeps writing a chat: still collecting, not a failure.
        for (let check = 0; check < 6; check++) {
            await assert.rejects(collector.collectNow(), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "metadata-read" });
            t.mock.timers.tick(5000);
        }
        const settling = await collector.status();
        assert.equal(settling.state, "collecting-on-interval");
        assert.equal(settling.lastFailure.repeats, 6);
        assert.equal(settling.lastFailure.retrying, true);
        // No check completing for the whole settle time is a failure, with what happened.
        t.mock.timers.tick(SOURCE_CHANGE_SETTLE_MS - 6 * 5000);
        const lasting = await collector.status();
        assert.equal(lasting.state, "error");
        assert.equal(lasting.lastFailure.retrying, false);
        assert.equal(lasting.lastFailure.since, settling.lastFailure.since);
        assert.match(lasting.error, /changed its chats while WIRE was reading them/);
    } finally { metadataChange.mock.restore(); log.mock.restore(); }
    const recovered = await collector.collectNow();
    assert.equal(recovered.state, "collecting-on-interval");
    assert.equal(recovered.error, null);
    assert.equal(recovered.lastFailure.retrying, undefined, "A completed check ends the run of changes.");
    assert.ok(recovered.lastFailure.nextCompletedAt);
});

test("incompatible required metadata fails before histories, retaining evidence, cursor, receipt and approval", async t => {
    const incompatible = [
        ["missing table", "DROP TABLE workspaces", /Unsupported workspaces mapping.*174.*table missing/],
        ...Object.entries({
            sessions: ["id", "title", "session_type", "archived_at", "execution_location"],
            workspaces: ["id", "session_id", "project_id", "name", "archived_at", "host_id", "workspace_type"],
            projects: ["id", "name"],
        }).flatMap(([table, fields]) => fields.map(field => [
            `missing ${table}.${field}`, `ALTER TABLE ${table} RENAME COLUMN ${field} TO removed_${field}`,
            new RegExp(`Unsupported ${table} mapping.*${field}`),
        ])),
        ["different storage type", "ALTER TABLE workspaces RENAME COLUMN host_id TO removed_host; ALTER TABLE workspaces ADD COLUMN host_id INTEGER", /Unsupported workspaces mapping.*host_id/],
        ["view instead of table", "ALTER TABLE sessions RENAME TO old_sessions; CREATE VIEW sessions AS SELECT * FROM old_sessions", /Unsupported sessions mapping.*table missing/],
        ["generated eligibility", "ALTER TABLE sessions RENAME COLUMN execution_location TO removed_location; ALTER TABLE sessions ADD COLUMN execution_location TEXT GENERATED ALWAYS AS ('local') VIRTUAL", /Unsupported sessions mapping.*execution_location/],
        ["lost primary key", "ALTER TABLE projects RENAME TO old_projects; CREATE TABLE projects(id TEXT,name TEXT)", /Unsupported projects mapping.*sole primary key/],
        ["composite primary key", "ALTER TABLE projects RENAME TO old_projects; CREATE TABLE projects(id TEXT,name TEXT,PRIMARY KEY(id,name))", /Unsupported projects mapping.*sole primary key/],
        ["opaque required value", "UPDATE sessions SET archived_at=X'00'", /Unsupported sessions mapping.*values must remain text or null/],
        ["opaque project name", "UPDATE projects SET name=X'00'", /Unsupported projects mapping.*values must remain text or null/],
        ["unpageable identity", "INSERT INTO sessions(id) VALUES('')", /Unsupported sessions mapping.*IDs cannot be completely enumerated/],
        ["newer incompatible version", "PRAGMA user_version=999; DROP TABLE projects", /Unsupported projects mapping.*999/],
        ["predating known mapping", "PRAGMA user_version=155", /Unsupported Copilot app metadata version 155/],
    ];
    for (const [name, change, error] of incompatible) await t.test(name, async t => {
        const app = await installation(t, { metadata174: true }), id = app.session();
        const project = randomUUID();
        app.db.prepare("INSERT INTO projects(id,name) VALUES(?,?)").run(project, "Invented retained project");
        app.db.prepare("INSERT INTO workspaces(id,session_id,project_id,name,workspace_type) VALUES(?,?,?,?,?)")
            .run(randomUUID(), id, project, "Invented retained workspace", "folder");
        const file = await logFor(app, id, [event("user.message", { content: "Invented last good request" }), call("retained")]);
        const collector = await createCollector(app.context, { timers: false });
        app.cleanup.push(() => collector.close());
        const settings = { ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
        await collector.configure(settings);
        await collector.collectNow();
        const before = await loadBoardState(app.context), status = await collector.status();
        const root = path.join(app.context.dataDir, "collector"), index = JSON.parse(await readFile(path.join(root, "index.json"), "utf8"));
        const protectedFiles = ["config.json", "index.json", "last-check.json", path.join(index.fingerprint, id + ".json")].map(name => path.join(root, name));
        protectedFiles.push(path.join(app.context.dataDir, "private-evidence", before.evidenceFile));
        const protectedBytes = await Promise.all(protectedFiles.map(name => readFile(name)));
        app.db.exec(change);
        await appendFile(file, JSON.stringify(call("must-not-read-on-failure")) + "\n");
        await assert.rejects(collector.collectNow(), error);
        const failed = await collector.status();
        assert.equal(failed.state, "error");
        assert.equal(failed.connected, false);
        assert.match(failed.error, /[Nn]o history was replaced/);
        assert.deepEqual(failed.cursors, status.cursors);
        assert.deepEqual(failed.lastCheck, status.lastCheck);
        await assert.rejects(collector.configure(settings), error);
        assert.deepEqual(await loadBoardState(app.context), before);
        assert.deepEqual(await Promise.all(protectedFiles.map(name => readFile(name))), protectedBytes);
    });
});

test("optional creator metadata never guesses authorship on compatible174", async t => {
    // Every case is a chat an agent created with an exact create_session kickoff. Its first message is never a person's by default:
    // the kickoff makes it an Agent prompt when a readable creator ID links the two chats, otherwise it is a counted WIRE defect.
    const agent = { actor: "agent", basis: "parent-kickoff" }, defect = { actor: "unknown", basis: "unsupported-source", issue: "creator-kickoff-v1" };
    const cases = [
        ["verified pair", "", "agent", agent],
        ["no pair", "ALTER TABLE workspaces DROP COLUMN created_by; ALTER TABLE workspaces DROP COLUMN creator_session_id", "unknown", defect],
        ["partial pair", "ALTER TABLE workspaces DROP COLUMN creator_session_id", "unknown", defect],
        ["incompatible optional type", "ALTER TABLE workspaces RENAME COLUMN creator_session_id TO old_creator; ALTER TABLE workspaces ADD COLUMN creator_session_id BLOB; UPDATE workspaces SET creator_session_id=old_creator", "unknown", defect],
        ["opaque optional value", "UPDATE workspaces SET creator_session_id=CAST(creator_session_id AS BLOB)", "unknown", defect],
        ["invalid creator identity", "UPDATE workspaces SET creator_session_id='not-a-session'", "unknown", defect],
        ["unsupported actor", "ALTER TABLE workspaces DROP COLUMN created_by; ALTER TABLE workspaces ADD COLUMN created_by TEXT; UPDATE workspaces SET created_by='robot'", "unknown", agent],
        ["explicit user creator is not prompt authorship", "UPDATE workspaces SET created_by='user'", "unknown", agent],
    ];
    for (const [name, change, actor, author] of cases) await t.test(name, async t => {
        const app = await installation(t, { metadata174: true }), id = app.session(), parent = app.session(), project = randomUUID();
        const content = "Invented exact creator kickoff";
        app.db.prepare("INSERT INTO projects(id,name) VALUES(?,?)").run(project, "Invented project");
        app.db.prepare("INSERT INTO workspaces(id,session_id,project_id,name,workspace_type,created_by,creator_session_id) VALUES(?,?,?,?,?,?,?)")
            .run(randomUUID(), id, project, "Invented child", "folder", "agent", parent);
        if (change) app.db.exec(change);
        await logFor(app, parent, [event("external_tool.requested", {
            sessionId: parent, toolName: "create_session", toolCallId: "invented-create", arguments: { kickoff: { prompt: content } },
        })]);
        await logFor(app, id, [event("user.message", { content }), call()]);
        const collector = await createCollector(app.context, { timers: false });
        app.cleanup.push(() => collector.close());
        await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
        const receipt = await collector.collectNow(), state = await loadBoardState(app.context);
        assert.equal(receipt.check.outcome, "complete");
        const source = receipt.discovery.roster.find(row => row.sessionId === id);
        assert.equal(source.promptCreation?.actor ?? "unknown", actor, "Discovery verifies an agent creator only from the complete pair");
        assert.deepEqual(state.evidence[0].userPrompt.authorship, author);
        assert.equal(state.evidence[0].toolCalls.length, 1);
    });
});

test("approved schema156 collection continues after compatible schema166 upgrade without changing source or replaying membership", async t => {
    const app = await installation(t), id = app.session();
    const prompt = event("user.message", { content: "Synthetic schema upgrade request" });
    const start = call("upgrade-call");
    start.timestamp = new Date(Date.now() - 2000).toISOString();
    const file = await logFor(app, id, [prompt, start]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const configFile = path.join(app.context.dataDir, "collector", "config.json");
    const configBefore = await readFile(configFile);
    app.db.exec("PRAGMA user_version=166; ALTER TABLE sessions ADD COLUMN lifecycle_generation INTEGER NOT NULL DEFAULT 0");
    const complete = event("tool.execution_complete", { toolCallId: "upgrade-call", success: true, result: { structuredContent: { results: [{ statusCode: 200 }] } } });
    complete.timestamp = new Date(Date.parse(start.timestamp) + 1200).toISOString();
    await appendFile(file, JSON.stringify(complete) + "\n");
    const receipt = await collector.collectNow();
    assert.equal(receipt.discovery.schemaVersion, 166);
    assert.equal(receipt.check.changes.added, 0);
    assert.equal(receipt.check.changes.updated, 1);
    assert.deepEqual(await readFile(configFile), configBefore, "Adapter compatibility does not renew source approval or change cadence/capture");
    const state = await loadBoardState(app.context);
    const { facts } = buildReportFacts(state.evidence, state);
    assert.equal(facts.recordedOutcomes.filter(row => row.kind === "tool-call").length, 1);
    assert.equal(facts.recordedOutcomes.find(row => row.kind === "tool-call").outcome, "success");
    assert.equal(facts.metrics.find(metric => metric.definitionId === "tool-duration").value, 1200);
    assert.equal(facts.metrics.some(metric => metric.dimension === "accuracy"), false,
        "A metadata schema upgrade must not restore retired accuracy placeholders");
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.check.changes.added, 0);
    assert.equal(unchanged.check.changes.updated, 0);
    app.db.exec("PRAGMA user_version=167");
    assert.equal((await discoverSources(app.config)).schemaVersion, 167, "Version-only changes still require the same validated mapping");
    app.db.exec("PRAGMA user_version=166; ALTER TABLE sessions RENAME COLUMN execution_location TO removed_location");
    await assert.rejects(discoverSources(app.config), /Unsupported sessions mapping/);
});

test("deleted activity stays absent through late completion, rotation, window change, eligibility and restart; new same-chat call survives", async t => {
    const app = await installation(t), id = app.session();
    const prompt = event("user.message", { content: "DELETE_ME_秘密" });
    const start = call("deleted-call");
    const file = await logFor(app, id, [prompt, start]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const settings = { ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
    await collector.configure(settings);
    await collector.collectNow();
    const hash = async name => createHash("sha256").update(await readFile(name)).digest("hex");
    const protectedBefore = [await hash(file), await hash(app.config.appDbPath), await hash(path.join(app.context.dataDir, "collector", "config.json"))];
    const deletion = createDeletionController(app.context);
    const preview = await deletion.preview("panel", { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("panel", { operationId: preview.operationId, confirmed: true });
    assert.deepEqual([await hash(file), await hash(app.config.appDbPath), await hash(path.join(app.context.dataDir, "collector", "config.json"))], protectedBefore);
    assert.deepEqual((await loadBoardState(app.context)).evidence, []);
    await appendFile(file, JSON.stringify(event("tool.execution_complete", { toolCallId: "deleted-call", success: true })) + "\n");
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence, []);
    await logFor(app, id, [prompt, start, call("fresh-same-chat")]);
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence.flatMap(record => record.toolCalls.map(call => call.toolCallId)), ["fresh-same-chat"]);
    assert.doesNotMatch(JSON.stringify((await loadBoardState(app.context)).evidence), /DELETE_ME/);
    await collector.configure({ ...settings, windowDays: 90 });
    app.db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(new Date().toISOString(), id);
    await collector.collectNow();
    app.db.prepare("UPDATE sessions SET archived_at=NULL WHERE id=?").run(id);
    await collector.collectNow();
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    const retained = (await loadBoardState(app.context)).evidence;
    assert.deepEqual(retained.flatMap(record => record.toolCalls.map(call => call.toolCallId)), ["fresh-same-chat"]);
    const checkpointFiles = await import("node:fs/promises").then(fs => fs.readdir(path.join(app.context.dataDir, "collector"), { recursive: true }));
    for (const name of checkpointFiles.filter(name => name.endsWith(`${id}.json`))) {
        assert.doesNotMatch(await readFile(path.join(app.context.dataDir, "collector", name), "utf8"), /DELETE_ME|deleted-call/);
    }
});

test("manual check owns a completed receipt and applied revision for new calls and late results", async t => {
    const app = await installation(t), id = app.session();
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic fresh check" }), call()]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const first = await collector.collectNow();
    assert.ok(first.check?.id, "Collect now must return its own completed check, not just mutable runtime status");
    assert.equal(first.state, "paused");
    assert.equal(first.check.revision, (await loadBoardState(app.context)).revision);
    assert.equal(first.check.changes.added, 1);
    assert.equal(first.check.changes.updated, 0);
    assert.equal(first.check.outcome, "complete");
    assert.ok(Date.parse(first.check.completedAt) >= Date.parse(first.check.startedAt));
    await appendFile(file, JSON.stringify(event("tool.execution_complete", { toolCallId: "synthetic-call", success: true })) + "\n");
    const later = await collector.collectNow();
    assert.notEqual(later.check.id, first.check.id);
    assert.equal(later.check.changes.added, 0);
    assert.equal(later.check.changes.updated, 1);
    assert.equal(later.check.changes.items[0].id, "synthetic-call");
    const windowBeforeNoop = (await loadBoardState(app.context)).importCoverage;
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.check.changes.added, 0);
    assert.equal(unchanged.check.changes.updated, 0);
    assert.equal(unchanged.check.revision, later.check.revision);
    assert.equal(unchanged.config.enabled, false);
    assert.equal(unchanged.checkedWindow.until, unchanged.lastCheckedAt);
    assert.equal(Date.parse(unchanged.checkedWindow.until) - Date.parse(unchanged.checkedWindow.since), 30 * 86400000);
    assert.ok(unchanged.checkedWindow.until >= later.checkedWindow.until);
    assert.deepEqual((await loadBoardState(app.context)).importCoverage, windowBeforeNoop, "No-change checks do not rewrite the evidence window");
});

test("manual callers coalesce behind an in-flight interval cycle and still reconcile new sources", { timeout: 20000 }, async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
    const app = await installation(t);
    const file = await logFor(app, app.session());
    const collector = await createCollector(app.context);
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const entered = Promise.withResolvers(), release = Promise.withResolvers(), realOpen = fs.open;
    let held = false;
    const opening = t.mock.method(fs, "open", async (...args) => {
        if (args[0] === file && !held) { held = true; entered.resolve(); await release.promise; }
        return realOpen(...args);
    });
    syncBuiltinESMExports();
    app.cleanup.unshift(() => { release.resolve(); opening.mock.restore(); syncBuiltinESMExports(); });
    await appendFile(file, JSON.stringify(event("assistant.message", { content: "Invented interval IO barrier" })) + "\n");
    t.mock.timers.tick(5000);
    await entered.promise;
    const observed = await collector.status();
    assert.equal(observed.state, "collecting", "Exercise a real already-running background cycle");
    const id = app.session();
    await logFor(app, id, [event("user.message", { content: "Synthetic source added during background cycle" }), call("new-during-cycle")]);
    const pending = [collector.collectNow(), collector.collectNow(), collector.setEnabled(false, observed.configVersion)];
    release.resolve();
    const [one, two, paused] = await Promise.all(pending);
    assert.equal(one.check.id, two.check.id, "Overlapping manual requests share the owned check");
    assert.equal(one.check.changes.added, 1);
    assert.ok(one.discovery.roster.some(row => row.sessionId === id));
    assert.ok((await loadBoardState(app.context)).evidence.some(row => row.sourceSessionId === id));
    assert.equal(one.config.enabled, true);
    assert.equal(two.config.enabled, true);
    assert.equal(one.check.configVersion, one.configVersion, "A queued configuration change cannot interleave the owned check");
    assert.equal(paused.config.enabled, false);
});

test("a bounded manual cycle reports pending bytes and unfinished entries instead of complete no-change", async t => {
    const app = await installation(t), id = app.session();
    const file = await logFor(app, id);
    const filler = event("assistant.message", { content: "x".repeat(8192) });
    await appendFile(file, (JSON.stringify(filler) + "\n").repeat(600));
    await appendFile(file, [event("user.message", { content: "Synthetic beyond first chunk" }), call("after-chunk")].map(e => JSON.stringify(e) + "\n").join(""));
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const first = await collector.collectNow();
    assert.equal(first.check.outcome, "partial");
    assert.equal(first.check.pendingSources, 1);
    assert.equal(first.check.changes.added, 0);
    assert.equal(first.metrics.lastBytesRead, 4 * 1024 * 1024);
    const second = await collector.collectNow();
    assert.equal(second.check.changes.added, 1);
    assert.equal(second.check.pendingSources, 0);
    assert.equal(second.check.outcome, "complete");
    const completion = JSON.stringify(event("tool.execution_complete", { toolCallId: "after-chunk", success: true }));
    await appendFile(file, completion);
    const unfinished = await collector.collectNow();
    assert.equal(unfinished.check.outcome, "partial");
    assert.equal(unfinished.check.partialSources, 1);
    assert.equal(unfinished.check.changes.updated, 0);
    await appendFile(file, "\n");
    const finished = await collector.collectNow();
    assert.equal(finished.check.changes.updated, 1);
    assert.equal(finished.check.outcome, "complete");
});

test("manual novelty ignores unchanged legacy aliases and unidentified records, including beside a real addition", async t => {
    const app = await installation(t), id = app.session();
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic canonical alias case" }), call("canonical"), event("tool.execution_complete", { toolCallId: "canonical", success: true })]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const state = await loadBoardState(app.context), original = state.evidence[0];
    await replaceEvidence(app.context, () => ({ records: [
        ...state.evidence,
        { ...original, scenarioId: "legacy-alias", isLegacy: true, toolCalls: original.toolCalls.map(c => ({ ...c, toolSucceeded: false, reportedOutcome: "failed" })) },
        { ...original, scenarioId: "unidentified", isLegacy: true, toolCalls: [
            { tool: "workiq-fetch", reportedOutcome: "failed" }, { tool: "workiq-fetch", reportedOutcome: "succeeded" },
        ] },
    ], importCoverage: state.importCoverage }));
    const before = await loadBoardState(app.context);
    const unchanged = await collector.collectNow();
    assert.equal(unchanged.check.beforeRevision, unchanged.check.revision);
    assert.deepEqual(unchanged.check.changes, { added: 0, updated: 0, items: [] }, "Unchanged raw aliases cannot manufacture novelty");
    assert.equal((await loadBoardState(app.context)).evidenceFile, before.evidenceFile);
    await appendFile(file, [event("user.message", { content: "Synthetic genuinely new action" }), call("new-action")].map(e => JSON.stringify(e) + "\n").join(""));
    const added = await collector.collectNow();
    assert.equal(added.check.changes.added, 1);
    assert.equal(added.check.changes.updated, 0);
    assert.equal(added.check.changes.items[0].id, "new-action");
    assert.ok(added.check.changes.items[0].rowId);
    assert.ok(added.check.revision > added.check.beforeRevision);
});

test("legacy receipt novelty is corrected only by an unchanged committed revision, without rewriting its bytes", async t => {
    const app = await installation(t);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const receipt = (await collector.collectNow()).check;
    await collector.close();
    const file = path.join(app.context.dataDir, "collector", "last-check.json");
    const legacy = { ...receipt, schemaVersion: 1, beforeRevision: receipt.revision, changes: { added: 0, updated: 4, items: [] } };
    const bytes = JSON.stringify(legacy);
    await writeFile(file, bytes);
    collector = await createCollector(app.context, { timers: false });
    const corrected = (await collector.status()).lastCheck;
    assert.equal(corrected.schemaVersion, 2);
    assert.deepEqual(corrected.changes, { added: 0, updated: 0, items: [] });
    assert.match(corrected.correction, /unchanged committed revision/);
    assert.equal(await readFile(file, "utf8"), bytes);
    await collector.close();
    await writeFile(file, JSON.stringify({ ...legacy, beforeRevision: legacy.revision - 1 }));
    collector = await createCollector(app.context, { timers: false });
    const uncertain = await collector.status();
    assert.equal(uncertain.lastCheck, null);
    assert.match(uncertain.lastCheckWarning, /cannot be reused/);
});

test("synthetic: empty store connects, discovers a new session, tails starts and late completions without duplicate counts", async (t) => {
    const app = await installation(t);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const id = app.session();
    const prompt = event("user.message", { content: "Synthetic dynamic prompt" });
    const file = await logFor(app, id, [prompt, call()]);
    await collector.collectNow();
    let state = await loadBoardState(app.context);
    assert.equal(state.evidence.length, 1);
    assert.equal(state.evidence[0].userPrompt.text, prompt.data.content);
    assert.equal(state.evidence[0].toolCalls[0].reportedOutcome, "unknown");
    await appendFile(file, JSON.stringify(event("tool.execution_complete", {
        toolCallId: "synthetic-call", success: true, result: { structuredContent: { results: [{ status: 200, body: { secretEntity: "not retained" } }] } },
    })) + "\n");
    await collector.collectNow();
    state = await loadBoardState(app.context);
    assert.equal(state.evidence[0].toolCalls.length, 1);
    assert.equal(state.evidence[0].toolCalls[0].reportedOutcome, "succeeded");
    const revision = state.revision;
    const indexPath = path.join(app.context.dataDir, "collector", "index.json");
    const checkpointBytes = await readFile(indexPath);
    await collector.collectNow();
    assert.equal((await loadBoardState(app.context)).revision, revision);
    assert.deepEqual(await readFile(indexPath), checkpointBytes, "No-op checks do not rewrite durable cursor files.");
    const status = await collector.status();
    assert.equal(status.metrics.lastBytesRead, 0);
    assert.equal(status.discovery.counts.eligible, 1);
    assert.ok(status.lastNewDataAt);
    assert.equal(JSON.stringify(status).includes("Synthetic dynamic prompt"), false);
});

test("synthetic: UTF-8 partial tails, duplicates, rotation and restart checkpoints preserve identity and parallel order", async (t) => {
    const app = await installation(t), id = app.session();
    const prompt = event("user.message", { content: "Synthetic caf\u00e9 request" }), first = call("parallel-b"), second = call("parallel-a");
    first.timestamp = second.timestamp;
    const file = await logFor(app, id);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    const encoded = Buffer.from(JSON.stringify(prompt) + "\n");
    const cut = encoded.indexOf(Buffer.from("\u00e9")) + 1;
    await appendFile(file, encoded.subarray(0, cut));
    await collector.collectNow();
    assert.equal((await loadBoardState(app.context)).evidence?.length ?? 0, 0);
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    await appendFile(file, Buffer.concat([encoded.subarray(cut), Buffer.from([first, second, first].map(e => JSON.stringify(e) + "\n").join(""))]));
    await collector.collectNow();
    let calls = (await loadBoardState(app.context)).evidence[0].toolCalls;
    assert.deepEqual(calls.map(c => c.toolCallId), ["parallel-b", "parallel-a"]);
    assert.equal((await loadBoardState(app.context)).evidence[0].userPrompt.text, prompt.data.content);
    await logFor(app, id, [prompt, first, second, event("tool.execution_complete", { toolCallId: "parallel-b", success: false })]);
    await collector.collectNow();
    calls = (await loadBoardState(app.context)).evidence[0].toolCalls;
    assert.equal(calls.length, 2);
    assert.equal(calls[0].reportedOutcome, "failed");
    assert.equal((await collector.status()).cursors[0].cursor.rotations, 1);
    await collector.collectNow();
    assert.equal((await collector.status()).metrics.lastBytesRead, 0);
});

test("synthetic: shared Graph classifier promotes a late status and retains code references separately", async (t) => {
    const app = await installation(t), id = app.session();
    const graph = event("tool.execution_start", { toolName: "powershell", toolCallId: "graph-call", arguments: { command: "curl -i https://graph.microsoft.com/v1.0/me/messages" } });
    const code = event("tool.execution_start", { toolName: "powershell", toolCallId: "code-call", arguments: { command: "git diff # https://graph.microsoft.com/v1.0/me/calendarView" } });
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic Graph request" }), graph, code]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    await appendFile(file, JSON.stringify(event("tool.execution_complete", { toolCallId: "graph-call", success: true, result: { content: "HTTP/2 200\nBODY_NOT_RETAINED" } })) + "\n");
    await collector.collectNow();
    const state = await loadBoardState(app.context), records = mergeEvidenceWithState(state);
    assert.equal(buildActivityAnalytics(records, { layer: "direct-request" }).totals.count, 1);
    assert.equal(buildActivityAnalytics(records, { layer: "recorded-http" }).totals.count, 1);
    assert.equal(buildActivityAnalytics(records, { layer: "code-reference" }).totals.count, 1);
    assert.doesNotMatch(JSON.stringify(state.evidence), /BODY_NOT_RETAINED/);
});

test("synthetic: missing/unsupported sources retain last good data; pause/resume and single writer are explicit", { timeout: 20000 }, async (t) => {
    const app = await installation(t), id = app.session();
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic lifecycle request" }), call()]);
    let collector = await createCollector(app.context);
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    await assert.rejects(createCollector(app.context), /owns this store/);
    await collector.setEnabled(false);
    await appendFile(file, JSON.stringify(call("after-pause")) + "\n");
    await new Promise(resolve => setTimeout(resolve, 5200));
    assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls.length, 1);
    await collector.setEnabled(true);
    const resumedAt = Date.now();
    while ((await loadBoardState(app.context)).evidence[0].toolCalls.length < 2 && Date.now() - resumedAt < 5300)
        await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls.length, 2);
    await collector.setEnabled(false);
    const before = await loadBoardState(app.context);
    app.db.exec("PRAGMA user_version=174; ALTER TABLE sessions RENAME COLUMN execution_location TO removed_location");
    await assert.rejects(collector.collectNow(), /Unsupported sessions mapping.*174/);
    assert.equal((await collector.status()).state, "error");
    assert.equal((await loadBoardState(app.context)).evidenceFile, before.evidenceFile);
    app.db.exec("PRAGMA user_version=156; ALTER TABLE sessions RENAME COLUMN removed_location TO execution_location");
    await rm(file);
    await collector.collectNow();
    const missing = await collector.status();
    assert.equal(missing.sourceErrors, 1);
    assert.deepEqual(missing.historyIssues[0].reasons, ["missing"]);
    assert.ok(missing.historyIssues[0].lastAttemptAt);
    assert.equal(missing.historyIssues[0].hasPriorEvidence, true);
    const afterMissing = await loadBoardState(app.context);
    assert.deepEqual(afterMissing.evidence, before.evidence);
    assert.deepEqual(afterMissing.cards, before.cards);
    assert.equal(afterMissing.importCoverage.counts.failed, 1);
    assert.equal(afterMissing.importCoverage.dynamic.historyCoverage.unavailable, 1);
    assert.deepEqual(buildActivityAnalytics(mergeEvidenceWithState(afterMissing)).totals, buildActivityAnalytics(mergeEvidenceWithState(before)).totals);
    await readFile(path.join(app.context.dataDir, "private-evidence", before.evidenceFile));
    await collector.close();
    collector = await createCollector(app.context, { timers: false });
    assert.equal((await collector.status()).config.enabled, false);
});

test("synthetic: a recovered read clears its issue without duplicate evidence; deleting a chat with missing history is not a failure", async t => {
    const app = await installation(t), id = app.session();
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    assert.equal((await collector.status()).historyCoverage.unavailable, 1);
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic restored history" }), call()]);
    await collector.collectNow();
    assert.equal((await collector.status()).historyCoverage.unavailable, 0);
    assert.deepEqual((await collector.status()).historyIssues, []);
    assert.equal((await collector.status()).cursors[0].errorCode, null);
    await collector.collectNow();
    assert.equal((await loadBoardState(app.context)).evidence[0].toolCalls.length, 1);
    await rm(file);
    await collector.collectNow();
    app.db.prepare("DELETE FROM sessions WHERE id=?").run(id);
    await collector.collectNow();
    assert.equal((await collector.status()).sourceErrors, 0);
    assert.deepEqual((await collector.status()).historyIssues, []);
    assert.equal((await loadBoardState(app.context)).importCoverage.counts.failed, 0);
    // Deleted chats are hidden by default, never removed; turning them on shows the kept activity, labeled.
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)), []);
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context), { includeHidden: true }).map(record => record.chatState), ["deleted"]);
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5, deletedChats: true });
    const [kept] = mergeEvidenceWithState(await loadBoardState(app.context));
    assert.equal(kept.toolCalls.length, 1);
    assert.deepEqual([kept.chatState, kept.collectionInactive], ["deleted", false]);
});

test("synthetic: with archived chats off, archiving hides a chat everywhere without deleting evidence; unarchive restores it", async (t) => {
    const app = await installation(t), id = app.session();
    await logFor(app, id, [event("user.message", { content: "Synthetic archive prompt" }), call()]);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    // A copy an early WIRE version saved from the same chat, before WIRE read Copilot's history.
    const early = { scenarioId: `recorded-${id.slice(0, 8)}-invented-copy`, isLegacy: true, evidenceLayer: "legacy-snapshot", workloadKind: "grounding-research-probe",
        sourceSessionId: id, sourceHost: "copilot-app-chat", followUpPrompts: [],
        userPrompt: { text: "Synthetic archive prompt", status: "full", provenance: "human-authored", sourceTimestamp: new Date().toISOString() },
        toolCalls: [{ tool: "workiq-fetch", requestArgs: { entityUrls: ["/me/messages"] }, startedAt: new Date().toISOString(), toolSucceeded: true, reportedOutcome: "succeeded" }] };
    await replaceEvidence(app.context, (records, importCoverage) => ({ records: [...records, early], importCoverage }));
    const original = await loadBoardState(app.context);
    assert.equal(mergeEvidenceWithState(original).filter(record => record.sourceSessionId === id).length, 2);
    app.db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(new Date().toISOString(), id);
    await collector.collectNow();
    const archived = await loadBoardState(app.context);
    for (const scope of ["history", "legacy", "all"]) assert.equal(buildActivityAnalytics(mergeEvidenceWithState(archived), { filters: { scope } }).totals.count, 0, scope);
    assert.deepEqual(mergeEvidenceWithState(archived), [], "The early copy follows its chat out of view too");
    assert.deepEqual(archived.evidence, original.evidence);
    assert.deepEqual(archived.cards, original.cards);
    assert.deepEqual(mergeEvidenceWithState(archived, { includeHidden: true }).map(record => record.chatState), ["archived", "archived"]);
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5, archivedChats: true });
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)).map(record => [record.isLegacy === true, record.chatState]), [[false, "archived"], [true, "archived"]]);
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5, archivedChats: false });
    app.db.prepare("UPDATE sessions SET archived_at=NULL WHERE id=?").run(id);
    await collector.collectNow();
    assert.equal(mergeEvidenceWithState(await loadBoardState(app.context)).length, 2);
});

test("synthetic: with archived chats on, an archived chat is collected like an active one, and its label follows archive, unarchive and delete", async t => {
    const app = await installation(t), id = app.session(), other = app.session();
    const prompt = (text, callId) => [event("user.message", { content: text }), call(callId)];
    const file = await logFor(app, id, prompt("Synthetic prompt before archiving", "before-archive"));
    await logFor(app, other, prompt("Synthetic active chat", "active-chat"));
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const settings = { ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 };
    await collector.configure({ ...settings, archivedChats: true, deletedChats: true });
    const read = async () => {
        await collector.collectNow();
        return mergeEvidenceWithState(await loadBoardState(app.context)).filter(record => record.sourceSessionId === id)
            .map(({ userPrompt, chatState, collectionInactive }) => ({ prompt: userPrompt.text, chatState, collectionInactive }));
    };
    assert.deepEqual(await read(), [{ prompt: "Synthetic prompt before archiving", chatState: undefined, collectionInactive: false }]);
    // Archived later: the chat keeps being read from where it stopped, and new activity in it is collected.
    app.db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run("2026-11-30T10:00:00.000Z", id);
    await appendFile(file, prompt("Synthetic prompt after archiving", "after-archive").map(e => JSON.stringify(e) + "\n").join(""));
    assert.deepEqual(await read(), [
        { prompt: "Synthetic prompt before archiving", chatState: "archived", collectionInactive: false },
        { prompt: "Synthetic prompt after archiving", chatState: "archived", collectionInactive: false },
    ]);
    assert.equal((await collector.status()).sourceErrors, 0);
    const activity = buildActivityAnalytics(mergeEvidenceWithState(await loadBoardState(app.context)), { layer: "tool", filters: { scope: "history" } });
    assert.equal(activity.totals.count, 3, "archived activity belongs to the saved collection");
    // Turning archived chats off hides them at once and keeps every record; a save that omits the choice keeps it.
    await collector.configure({ ...settings, archivedChats: false });
    assert.deepEqual(await read(), []);
    assert.equal((await loadBoardState(app.context)).evidence.filter(record => record.sourceSessionId === id).length, 2);
    await collector.configure({ ...settings, archivedChats: true });
    await collector.configure(settings);
    assert.equal((await collector.status()).config.archivedChats, true);
    app.db.prepare("UPDATE sessions SET archived_at=NULL WHERE id=?").run(id);
    assert.deepEqual((await read()).map(record => record.chatState), [undefined, undefined]);
    app.db.prepare("DELETE FROM sessions WHERE id=?").run(id);
    assert.deepEqual((await read()).map(record => record.chatState), ["deleted", "deleted"]);
    assert.equal((await collector.status()).sourceErrors, 0);
});

test("synthetic: a never-read chat unchanged since the window start gets no first read until it changes or the window covers it", async t => {
    const app = await installation(t), old = app.session(), changed = app.session(), oldest = app.session();
    const day = 86400000, at = Date.now() - 40 * day, oldestAt = Date.now() - 100 * day;
    const dated = (events, time) => events.map(e => ({ ...e, timestamp: new Date(time).toISOString() }));
    const oldFile = await logFor(app, old, dated([event("user.message", { content: "Synthetic 40-day-old prompt" }), call("old-call")], at));
    const changedFile = await logFor(app, changed, dated([event("user.message", { content: "Synthetic earlier prompt" }), call("earlier-call")], at));
    const oldestFile = await logFor(app, oldest, dated([event("user.message", { content: "Synthetic 100-day-old prompt" }), call("oldest-call")], oldestAt));
    for (const file of [oldFile, changedFile]) await utimes(file, new Date(at), new Date(at));
    await utimes(oldestFile, new Date(oldestAt), new Date(oldestAt));
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const settings = { ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 };
    await collector.configure(settings);
    const status = await collector.status();
    assert.equal(status.metrics.lastBytesRead, 0);
    assert.deepEqual([status.historyCoverage.pending, status.historyCoverage.readable], [0, 3]);
    assert.deepEqual(status.cursors, []);
    assert.deepEqual((await loadBoardState(app.context)).importCoverage.roster.map(row => row.disposition), Array(3).fill("no-qualifying-calls-in-window"));
    // A change brings the chat back to an ordinary read from its log.
    await appendFile(changedFile, dated([event("user.message", { content: "Synthetic new prompt" }), call("new-call")], Date.now()).map(e => JSON.stringify(e) + "\n").join(""));
    await collector.collectNow();
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)).map(record => record.userPrompt.text), ["Synthetic new prompt"]);
    // A wider window covers the older chat's last change, so it is read normally.
    await collector.configure({ ...settings, windowDays: 90 });
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)).map(record => record.userPrompt.text).sort(),
        ["Synthetic 40-day-old prompt", "Synthetic earlier prompt", "Synthetic new prompt"]);
    // A chat last changed 100 days ago stays unread at 90 days and is read once 120 days covers it.
    await collector.configure({ ...settings, windowDays: 120 });
    assert.deepEqual(mergeEvidenceWithState(await loadBoardState(app.context)).map(record => record.userPrompt.text).sort(),
        ["Synthetic 100-day-old prompt", "Synthetic 40-day-old prompt", "Synthetic earlier prompt", "Synthetic new prompt"]);
});

test("synthetic: unavailable logs do not roll back other sources' cursor/coverage progress", async t => {
    const app = await installation(t), good = app.session();
    await logFor(app, good, [event("user.message", { content: "Synthetic independent source" }), call()]);
    for (let i = 0; i < 12; i++) app.session();
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    let status = await collector.status();
    assert.equal(status.cursors.length, 13);
    assert.equal(status.sourceErrors, 12);
    assert.ok(status.cursors.find(row => row.sessionId === good).cursor.offset > 0);
    await collector.collectNow();
    status = await collector.status();
    assert.equal(status.metrics.lastBytesRead, 0);
    assert.equal(status.cursors.length, 13);
});

test("synthetic: late Work IQ and Graph completions update durable evidence even after context eviction", async t => {
    const app = await installation(t), id = app.session();
    const graph = event("tool.execution_start", { toolName: "powershell", toolCallId: "late-graph", arguments: { command: "curl -i https://graph.microsoft.com/v1.0/me/messages" } });
    const file = await logFor(app, id, [event("user.message", { content: "Synthetic late result" }), call(), graph]);
    let collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
    await collector.close();
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    const checkpoint = path.join(app.context.dataDir, "collector", index.fingerprint, `${id}.json`);
    const saved = JSON.parse(await readFile(checkpoint, "utf8"));
    saved.events = [];
    await writeFile(checkpoint, JSON.stringify(saved));
    await appendFile(file, [
        event("tool.execution_complete", { toolCallId: "synthetic-call", success: true }),
        event("tool.execution_complete", { toolCallId: "late-graph", success: true, result: { content: "HTTP/2 204" } }),
    ].map(e => JSON.stringify(e) + "\n").join(""));
    collector = await createCollector(app.context, { timers: false });
    await collector.collectNow();
    const records = mergeEvidenceWithState(await loadBoardState(app.context));
    assert.equal(records.length, 1);
    assert.equal(records[0].toolCalls.length, 1);
    assert.equal(records[0].toolCalls[0].reportedOutcome, "succeeded");
    assert.equal(buildActivityAnalytics(records, { layer: "recorded-http" }).totals.count, 1);
});

test("synthetic: approval, schema and stale-write validation never replace the valid configuration", async t => {
    const app = await installation(t);
    const collector = await createCollector(app.context, { timers: false });
    app.cleanup.push(() => collector.close());
    const input = { ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
    assert.equal((await collector.status()).configVersion, null);
    await assert.rejects(collector.configure({ ...input, approved: false, expectedConfigVersion: null }), /Approve a local source/);
    assert.equal((await collector.status()).config, null);
    await collector.configure({ ...input, expectedConfigVersion: null });
    const before = await collector.status(), file = path.join(app.context.dataDir, "collector", "config.json");
    const saved = await readFile(file);
    for (const invalid of [
        { approved: false }, { pollSeconds: 1 }, { windowDays: 365 }, { appDbPath: "relative\\data.db" },
        { sessionRoot: path.join(app.root, "missing", "session-state") }, { unexpected: true },
    ]) {
        await assert.rejects(collector.configure({ ...input, ...invalid, expectedConfigVersion: before.configVersion }));
        assert.deepEqual(await readFile(file), saved);
        assert.deepEqual((await collector.status()).config, before.config);
    }
    app.db.exec("PRAGMA user_version=174; ALTER TABLE sessions RENAME COLUMN execution_location TO removed_location");
    await assert.rejects(collector.configure({ ...input, expectedConfigVersion: before.configVersion }), /Unsupported sessions mapping.*174/);
    assert.deepEqual(await readFile(file), saved);
    app.db.exec("PRAGMA user_version=156; ALTER TABLE sessions RENAME COLUMN removed_location TO execution_location");
    await collector.configure({ ...input, pollSeconds: 15, expectedConfigVersion: before.configVersion });
    const current = await readFile(file), status = await collector.status();
    assert.equal(status.config.enabled, false, "Preference saves never implicitly resume");
    assert.notEqual(status.configVersion, before.configVersion);
    assert.equal(status.config.expectedConfigVersion, undefined, "Concurrency guard is not persisted as source permission");
    await assert.rejects(collector.configure({ ...input, expectedConfigVersion: before.configVersion }), /changed in another panel/);
    await assert.rejects(collector.setEnabled(true, before.configVersion), /changed in another panel/);
    assert.deepEqual(await readFile(file), current);
    assert.equal((await collector.status()).config.enabled, false);
    await collector.setEnabled(true, status.configVersion);
    assert.equal((await collector.status()).config.enabled, true);
});

for (const [earlierRun, lead] of [["contested-run", "no prompt"], ["contested-run", "an unrelated exchange"], ["unrelated-run", "no prompt"]])
test(`a charge read before any prompt starts its run still contests that run's count in a later collection (${earlierRun} after ${lead})`, async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("contested-retrieve");
    const run = "contested-run", messageId = "contested-message", turnId = "contested-turn", model = "example", apiCallId = "contested-charge";
    start.data.turnId = turnId;
    const base = Date.now() - 600000, at = (e, ms) => ({ ...e, timestamp: new Date(base + ms).toISOString() });
    // Invented: an earlier, different charge for the same run and model request, or for an unrelated one.
    const earlier = at(event("session.usage_record", { usage: { interactionId: earlierRun, model, inputTokens: 9000, outputTokens: 900,
        apiCallId: earlierRun === run ? apiCallId : "unrelated-charge" } }), 1000);
    const old = lead === "no prompt" ? [] : [at(event("user.message", { interactionId: "old-run", messageId: "old-message", delivery: "idle", content: "An older invented request." }), 0)];
    const prompt = (n, ms) => at(event("user.message", { interactionId: `next-run-${n}`, messageId: `next-message-${n}`, delivery: "idle", content: `A later invented request ${n}.` }), ms);
    const batch = [event("user.message", { interactionId: run, messageId, delivery: "idle", content: "Check the invented shipment." }),
        event("assistant.message", { interactionId: run, originatingMessageId: messageId, turnId, model, apiCallId, toolRequests: [{ toolCallId: start.data.toolCallId }] }),
        start, event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens: 150, outputTokens: 7 } }), prompt(1, 0)]
        .map((e, n) => at(e, 300000 + n * 100));
    const file = await logFor(app, id, [...old, earlier]);
    const collector = await createCollector(app.context, { timers: false });
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === "Check the invented shipment.");
    try {
        await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
        // A separate exchange closes before the contested prompt arrives.
        await appendFile(file, JSON.stringify(prompt(0, 2000)) + "\n"); await collector.collectNow();
        await appendFile(file, batch.map(e => JSON.stringify(e) + "\n").join("")); await collector.collectNow();
        const counted = await read();
        if (earlierRun === run) assert.deepEqual([counted.usage, counted.usageGap], [null, "invalid-receipt"], "A contested charge is not shown as a verified count");
        else assert.equal(counted.usage?.total, 157, "An unrelated earlier charge leaves a verified count unchanged");
        await appendFile(file, JSON.stringify(prompt(2, 400000)) + "\n"); await collector.collectNow();
        assert.deepEqual([(await read()).usage, (await read()).usageGap], [counted.usage, counted.usageGap], "A later collection keeps the same result");
    } finally { await collector.close(); }
});

for (const excluded of ["earlier prompt", "earlier prompt, checked prompt without a run", "steering prompt in the exchange", "tool request in an earlier exchange", "none"])
test(`history compatibility: checking one chat log counts an exchange in a chat where a credential was withheld elsewhere (${excluded})`, { timeout: 120000 }, async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("shipment-retrieve");
    const run = "shipment-run", messageId = "shipment-message", turnId = "shipment-turn", model = "example", apiCallId = "shipment-charge";
    start.data.turnId = turnId;
    const secret = "ghp_" + "z".repeat(36), base = Date.now() - 900000, at = (e, ms) => ({ ...e, timestamp: new Date(base + ms).toISOString() });
    const earlier = [];
    if (excluded.startsWith("earlier prompt")) earlier.push(event("user.message", { interactionId: "old-run", messageId: "old-message", delivery: "idle", content: `Use ${secret} for the invented note.` }));
    if (excluded === "tool request in an earlier exchange") earlier.push(event("user.message", { interactionId: "old-run", messageId: "old-message", delivery: "idle", content: "Open the invented note." }),
        { ...call("old-retrieve"), data: { ...call("old-retrieve").data, arguments: { entityUrls: [`/me/messages?token=${secret}`] } } });
    const exchange = [event("user.message", { interactionId: run, messageId, delivery: "idle", content: "Check the invented shipment." }),
        event("assistant.message", { interactionId: run, originatingMessageId: messageId, turnId, model, apiCallId, toolRequests: [{ toolCallId: start.data.toolCallId }] }),
        start, event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens: 150, outputTokens: 7 } })];
    if (excluded === "earlier prompt, checked prompt without a run") delete exchange[0].data.interactionId;
    if (excluded === "steering prompt in the exchange") exchange.push(event("user.message", { interactionId: run, messageId: "steer-message", delivery: "steering", content: `Also use ${secret}.` }));
    const events = [...earlier.map((e, n) => at(e, n * 100)), ...[...exchange,
        event("user.message", { interactionId: "next-run", messageId: "next-message", delivery: "idle", content: "A later invented request." })].map((e, n) => at(e, 10000 + n * 100))];
    await logFor(app, id, events);
    const collector = await createCollector(app.context, { timers: false });
    try {
        await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
    } finally { await collector.close(); }
    // As an earlier build left it: no saved count for the interaction.
    await replaceEvidence(app.context, records => ({ records: records.map(({ usageCalls, usageGap, ...r }) => r) }));
    const serve = async () => {
        let access;
        const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => {
            const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
            const data = await res.json(); assert.equal(res.status, 200, data.error); return data;
        };
        // Closed here if the session request fails, since the caller only receives close() on success.
        try { headers["X-Board-Capability"] = (await post("/api/session", {})).capability; }
        catch (error) { await runtime.close(); await access?.close(); throw error; }
        return { post, close: async () => { await runtime.close(); await access?.close(); } };
    };
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === "Check the invented shipment.");
    const before = (await loadBoardState(app.context)).evidence, scenarioId = (await read()).scenarioId;
    let server = await serve();
    try {
        const preview = await server.post("/api/usage-records/preview", { source: "chat-log", scenarioId });
        if (excluded === "earlier prompt" || excluded === "none") {
            assert.deepEqual([preview.refusals, preview.counts], [[], { interactions: 1, chats: 1, tokens: 157, refused: 0 }]);
            assert.deepEqual((await loadBoardState(app.context)).evidence, before, "Checking saves nothing");
            await server.post("/api/usage-records/confirm", { source: "chat-log", operationId: preview.operationId, confirmed: true });
        } else {
            assert.equal(preview.operationId, undefined, "No count is offered to save");
            assert.deepEqual([preview.refusals, preview.check], [[{ reason: "chat-not-ready", count: 1 }],
                excluded === "tool request in an earlier exchange" ? "fence-or-prompt" : "credential"]);
            assert.deepEqual((await loadBoardState(app.context)).evidence, before);
            return;
        }
    } finally { await server.close(); }
    server = await serve();
    try { assert.equal((await read()).usage?.total, 157, "The saved count reopens"); }
    finally { await server.close(); }
});

for (const spelling of ["plainly", "differently", "differently with a repeated key"])
test(`history compatibility: checking one chat log verifies a large structured entry spelled ${spelling}`, { timeout: 120000 }, async t => {
    const app = await installation(t, { profile: true }), id = app.session(), start = call("shipment-retrieve");
    const run = "shipment-run", messageId = "shipment-message", turnId = "shipment-turn", model = "example", apiCallId = "shipment-charge";
    start.data.turnId = turnId;
    const base = Date.now() - 900000, at = (e, ms) => ({ ...e, timestamp: new Date(base + ms).toISOString() });
    // An invented earlier tool result with many small fields, about 400 KiB.
    const results = Array.from({ length: 6000 }, (_, n) => ({ id: `item-${n}`, subject: "Caf\u00e9 invented note", size: n, read: true }));
    const dense = at(event("tool.execution_complete", { toolCallId: "other-call", success: true, result: { content: "", structuredContent: { results } } }), 0);
    let line = JSON.stringify(dense);
    if (spelling !== "plainly") line = line.replace(/\u00e9/g, "\\u00e9");
    if (spelling === "differently with a repeated key") line = line.replace('"read":true}', '"read":true,"read":false}');
    const exchange = [event("user.message", { interactionId: run, messageId, delivery: "idle", content: "Check the invented shipment." }),
        event("assistant.message", { interactionId: run, originatingMessageId: messageId, turnId, model, apiCallId, toolRequests: [{ toolCallId: start.data.toolCallId }] }),
        start, event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens: 150, outputTokens: 7 } }),
        event("user.message", { interactionId: "next-run", messageId: "next-message", delivery: "idle", content: "A later invented request." })].map((e, n) => at(e, 10000 + n * 100));
    const file = await logFor(app, id);
    await appendFile(file, line + "\n" + exchange.map(e => JSON.stringify(e) + "\n").join(""));
    const collector = await createCollector(app.context, { timers: false });
    try {
        await collector.configure({ ...app.config, approved: true, enabled: true, windowDays: 30, pollSeconds: 5 });
        await collector.collectNow();
    } finally { await collector.close(); }
    await replaceEvidence(app.context, records => ({ records: records.map(({ usageCalls, usageGap, ...r }) => r) }));
    const serve = async () => {
        let access;
        const runtime = await startServer(app.context, createExportController(app.context), { port: 0, collector: { timers: false },
            createAccess: async () => access = await createCopilotRuntimeAccess(app.context) });
        const origin = new URL(runtime.url).origin, headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, input) => {
            const res = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(input) });
            const data = await res.json(); assert.equal(res.status, 200, data.error); return data;
        };
        // Closed here if the session request fails, since the caller only receives close() on success.
        try { headers["X-Board-Capability"] = (await post("/api/session", {})).capability; }
        catch (error) { await runtime.close(); await access?.close(); throw error; }
        return { post, close: async () => { await runtime.close(); await access?.close(); } };
    };
    const read = async () => (await currentStatePayload(app.context, await loadBoardState(app.context))).scenarios.find(s => s.userPrompt?.text === "Check the invented shipment.");
    const before = (await loadBoardState(app.context)).evidence, scenarioId = (await read()).scenarioId;
    let server = await serve();
    try {
        const preview = await server.post("/api/usage-records/preview", { source: "chat-log", scenarioId });
        if (spelling === "differently with a repeated key") {
            assert.deepEqual([preview.refusals, preview.check, preview.operationId], [[{ reason: "chat-not-ready", count: 1 }], "reformatted-entry", undefined]);
            assert.deepEqual((await loadBoardState(app.context)).evidence, before);
            return;
        }
        assert.deepEqual([preview.refusals, preview.counts], [[], { interactions: 1, chats: 1, tokens: 157, refused: 0 }]);
        await server.post("/api/usage-records/confirm", { source: "chat-log", operationId: preview.operationId, confirmed: true });
    } finally { await server.close(); }
    server = await serve();
    try { assert.equal((await read()).usage?.total, 157, "The saved count reopens"); }
    finally { await server.close(); }
});

// Real 30-day backfill shape: the newest prompt is a prompt capture, which a checkpoint may hold beside its context, and the
// calls after it overflow the context, so an eviction marker lands after that prompt. The marker then counts as the newest
// prompt-or-gap and the capture's bytes count toward the context: backfill refused that checkpoint on every cycle.
test("a trimmed context still fits when an eviction marker follows a prompt capture", () => {
    const at = i => new Date(Date.UTC(2026, 10, 5, 0, 0, i)).toISOString();
    const events = [{ id: "prompt", type: "user.message", timestamp: at(0),
        data: { content: "Invented captured prompt " + "x".repeat(200000), wirePromptCapture: { version: 1 } } }];
    for (let i = 1; i <= 290; i++) events.push({ id: `start-${i}`, type: "tool.execution_start", timestamp: at(i),
        data: { toolCallId: `call-${i}`, toolName: "invented-tool", arguments: { text: "y".repeat(2000) } } });
    const diagnostics = { contextEvictions: 0 }, kept = contextAfter(events, diagnostics);
    assert.ok(diagnostics.contextEvictions > 0, "The context had to be trimmed");
    assert.ok(kept.some(e => e.type === "wire.history_gap" || e.data?.reason === "context-evicted"));
    assert.equal(kept.find(e => e.id === "prompt")?.id, "prompt", "The newest prompt is kept");
    assert.ok(contextFits(kept), `${Buffer.byteLength(JSON.stringify(kept))} bytes`);
});