import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, writeFile, appendFile, rm, readFile, readdir, copyFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID, randomBytes } from "node:crypto";
import { BOARD_ID } from "../../lib/evidence.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, resolveDataDir } from "../../lib/store.mjs";
import { captureIntentionsFor, commitToolIntentions, executeIntentionAction, intentionReadModel } from "../../lib/tool-intentions.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { selectPersonalEvaluationCleanup } from "../../lib/personal-evaluation.mjs";
import { finalizePersonalEvaluationCleanup } from "../../lib/assessment-read-model.mjs";

async function filesContaining(root, needle) {
    const found = [];
    for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath, entry.name);
        if ((await readFile(file, "utf8")).includes(needle)) found.push(path.relative(root, file));
    }
    return found;
}

// Synthetic, invented text only. The description is Copilot's documented one-line note on a tool request.
test("call descriptions are saved by default from the collector's start, stay off once turned off, and are removed everywhere when turned off or deleted", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-intention-"));
    const dbPath = path.join(root, "data.db"), sourceRoot = path.join(root, "session-state"), sourceId = randomUUID();
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Synthetic", "chat", null, "local");
    await mkdir(path.join(sourceRoot, sourceId), { recursive: true });
    const file = path.join(sourceRoot, sourceId, "events.jsonl"), context = { dataDir: path.join(root, "private") };
    const event = (type, data, id = randomUUID()) => ({ id, type, timestamp: new Date().toISOString(), data });
    const call = (toolCallId, intention) => [
        event("assistant.message", { messageId: randomUUID(), content: "", reasoningText: "SYNTH_REASONING_NEVER_KEPT",
            toolRequests: [{ toolCallId, name: "workiq-fetch", arguments: {}, intentionSummary: intention },
                { toolCallId: `${toolCallId}-shell`, name: "powershell", arguments: {}, intentionSummary: "SYNTH_OTHER_TOOL_INTENTION" }] }),
        event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, arguments: { entityUrls: ["/me/messages"] } }),
        event("tool.execution_complete", { toolCallId, success: true }),
    ];
    const lines = events => events.map(e => JSON.stringify(e) + "\n").join("");
    const reread = async () => writeFile(file, (await readFile(file, "utf8")).replace(/"success":true\}/, `"success":true,"rewritten":"${randomUUID()}"}`));
    await writeFile(file, lines([event("session.start", { sessionId: sourceId, version: 1 }), event("user.message", { content: "Artificial request" }, "prompt"),
        ...call("call-before", "SYNTH_INTENTION_BEFORE_START")]));
    const config = { appDbPath: dbPath, sessionRoot: sourceRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 };
    let collector = await createCollector(context, { timers: false });
    t.after(async () => { await collector.close(); db.close(); await rm(root, { recursive: true, force: true }); });
    await collector.configure(config);
    const source = state => collector.assessmentSource(state);
    assert.deepEqual((({ state, on, active }) => ({ state, on, active }))(intentionReadModel({}, { available: true, sourceConfigRef: "sourceconfig-" + "0".repeat(32) }, []).consent),
        { state: "default", on: true, active: true }, "With no stored choice the setting reads as on");
    await collector.collectNow();
    const deletion = createDeletionController(context, { selectPersonalEvaluationCleanup, finalizePersonalEvaluationCleanup });
    const options = { source, commitIntentionRevocation: deletion.commitIntentionRevocation };
    const read = async () => { const state = await loadBoardState(context); return intentionReadModel(state, source(state), state.evidence); };
    const kept = needle => filesContaining(resolveDataDir(context), needle);
    const change = async enabled => {
        const state = await loadBoardState(context);
        const input = { schemaVersion: 1, mutationRef: `mutation-${randomBytes(16).toString("hex")}`, receiptToken: randomBytes(32).toString("hex"),
            enabled, expectedRevision: state.toolIntentions?.consent.revision ?? 0,
            sourceConfigRef: enabled ? source(state).sourceConfigRef : null, confirmed: true };
        return { input, receipt: await executeIntentionAction(context, "owner", "set_tool_intention_consent", input, options) };
    };

    let state = await loadBoardState(context);
    assert.equal(state.evidence.length, 1, "The synthetic Work IQ call is collected");
    assert.equal(state.toolIntentions.consent.state, "enabled", "A fresh setup saves descriptions without an extra opt-in");
    assert.ok(Number.isFinite(Date.parse(state.toolIntentions.consent.grantedAt)), "Its start is recorded");
    assert.equal(state.toolIntentions.items.length, 0, "The first run keeps nothing Copilot recorded before the start (no backfill)");
    await reread();
    await collector.collectNow();
    assert.equal((await loadBoardState(context)).toolIntentions.items.length, 0, "A reread never adds a description recorded before the start");
    await assert.rejects(change(true), { status: 409 }, "On by default: there is nothing to turn on");

    await appendFile(file, lines(call("call-on", "  SYNTH_INTENTION_KEPT  ")));
    await collector.collectNow();
    state = await loadBoardState(context);
    assert.deepEqual(state.toolIntentions.items.map(item => item.text), ["SYNTH_INTENTION_KEPT"]);
    const scenario = state.evidence.find(record => record.toolCalls.some(c => c.toolCallId === "call-on")).scenarioId;
    assert.deepEqual((await read()).calls, { [scenario]: { "call-on": { text: "SYNTH_INTENTION_KEPT", completeness: "full-record" } } },
        "Shown only for the call it belongs to");
    for (const never of ["SYNTH_REASONING_NEVER_KEPT", "SYNTH_OTHER_TOOL_INTENTION", "SYNTH_INTENTION_BEFORE_START"]) {
        assert.deepEqual(await kept(never), [], `${never} is never written`);
    }

    // A recovery copy of the state, as a migration or prior snapshot leaves, is cleaned too.
    await copyFile(path.join(resolveDataDir(context), `${BOARD_ID}.state.json`), path.join(resolveDataDir(context), "prior-state.snapshot.json"));
    assert.equal((await kept("SYNTH_INTENTION_KEPT")).length, 2);
    const off = await change(false);
    assert.equal(off.receipt.phase, "complete");
    assert.equal(off.receipt.consent.state, "revoked");
    assert.deepEqual(await kept("SYNTH_INTENTION_KEPT"), [], "Turning it off leaves no copy");
    assert.ok((await loadBoardState(context)).evidence.some(record => record.toolCalls.some(c => c.toolCallId === "call-on")), "Turning it off keeps the calls");
    assert.deepEqual((await read()).calls, {});
    await assert.rejects(executeIntentionAction(context, "another-panel", "get_tool_intention_mutation_status",
        { schemaVersion: 1, mutationRef: off.input.mutationRef }, options), { status: 403 });
    assert.equal((await executeIntentionAction(context, "another-panel", "get_tool_intention_mutation_status",
        { schemaVersion: 1, mutationRef: off.input.mutationRef, receiptToken: off.input.receiptToken }, options)).phase, "complete");
    assert.deepEqual(await executeIntentionAction(context, "owner", "set_tool_intention_consent", off.input, options), off.receipt,
        "A repeated request returns the original receipt; nothing runs twice");

    // Reopened (a restart or an update): an explicit off stays off and nothing is saved.
    await collector.close();
    collector = await createCollector(context, { timers: false });
    await collector.configure(config);
    await appendFile(file, lines(call("call-off", "SYNTH_INTENTION_WHILE_OFF")));
    await collector.collectNow();
    state = await loadBoardState(context);
    assert.equal(state.toolIntentions.consent.state, "revoked", "WIRE never turns an explicit off back on");
    assert.deepEqual((await read()).consent.on, false);
    assert.deepEqual(await kept("SYNTH_INTENTION_WHILE_OFF"), []);

    // Turned back on: a new start, so a call made while it was off still gets none, even on a reread.
    await change(true);
    await reread();
    await collector.collectNow();
    assert.deepEqual(await kept("SYNTH_INTENTION_WHILE_OFF"), [], "Turning it back on doesn't reach back");
    await appendFile(file, lines(call("call-deleted", "SYNTH_INTENTION_DELETED_WITH_ACTIVITY")));
    await collector.collectNow();
    assert.deepEqual((await loadBoardState(context)).toolIntentions.items.map(item => item.text), ["SYNTH_INTENTION_DELETED_WITH_ACTIVITY"]);

    // A source withdrawn or replaced (or an account change) after a read: nothing from that read is committed or shown.
    state = await loadBoardState(context);
    const cycle = captureIntentionsFor(state, source(state)), late = text => ({ sourceSessionId: sourceId, toolCallId: "call-on", text, recordedAt: new Date().toISOString() });
    const superseded = Object.assign(new Error("Collection was superseded."), { code: "collection_acquisition_superseded" });
    await assert.rejects(commitToolIntentions(context, [late("SYNTH_SUPERSEDED_READ")], { ...cycle, assertCurrent: () => { throw superseded; } }), superseded);
    const replaced = { ...late("SYNTH_READ_FROM_REPLACED_SOURCE"), sourceConfigRef: `sourceconfig-${"f".repeat(32)}` };
    assert.equal((await commitToolIntentions(context, [replaced], cycle)).counts.excluded, 1, "A description carried from another source's read is dropped");
    for (const never of ["SYNTH_SUPERSEDED_READ", "SYNTH_READ_FROM_REPLACED_SOURCE"]) assert.deepEqual(await kept(never), [], `${never} is never written`);
    assert.equal((await commitToolIntentions(context, [late("SYNTH_CURRENT_READ")], cycle)).counts.captured, 1, "The same call from the current source's read is kept");

    // A newly approved or changed source moves the start to now: what's saved stays, and nothing that source recorded earlier is taken.
    const prior = (await loadBoardState(context)).toolIntentions, newSource = { available: true, sourceConfigRef: `sourceconfig-${"e".repeat(32)}` };
    const earlier = { ...late("SYNTH_NEW_SOURCE_EARLIER"), toolCallId: "call-off" };
    const newCycle = captureIntentionsFor(await loadBoardState(context), newSource);
    assert.equal(newCycle.start.kind, "source");
    earlier.recordedAt = new Date(Date.parse(newCycle.start.at) - 1).toISOString();
    assert.equal((await commitToolIntentions(context, [earlier], newCycle)).counts.excluded, 1, "A new source's description from before its start is never taken");
    const moved = (await loadBoardState(context)).toolIntentions;
    assert.equal(moved.consent.revision, prior.consent.revision);
    assert.equal(moved.consent.grantedAt, newCycle.start.at, "The start moves to the new source's first read");
    assert.deepEqual(moved.items, prior.items, "Saved descriptions stay");
    const preview = await deletion.preview("owner", { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("owner", { operationId: preview.operationId, confirmed: true });
    state = await loadBoardState(context);
    assert.equal(state.toolIntentions.items.length, 0, "Deleting the activity deletes its description");
    assert.equal(state.toolIntentions.consent.state, "enabled", "Deleting activity doesn't change the setting");
    assert.deepEqual(await kept("SYNTH_INTENTION_DELETED_WITH_ACTIVITY"), []);
});
// Synthetic, invented text only. Copilot can record a call's description in one read and the call itself in a later one, while a busy
// chat announces hundreds of other tools' descriptions that WIRE never keeps.
test("a description waits for its call's later read even when other tools' descriptions crowd the waiting list", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-intention-wait-"));
    const dbPath = path.join(root, "data.db"), sourceRoot = path.join(root, "session-state"), sourceId = randomUUID();
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Synthetic", "chat", null, "local");
    await mkdir(path.join(sourceRoot, sourceId), { recursive: true });
    const file = path.join(sourceRoot, sourceId, "events.jsonl"), context = { dataDir: path.join(root, "private") };
    const event = (type, data) => ({ id: randomUUID(), type, timestamp: new Date().toISOString(), data });
    const lines = events => events.map(e => JSON.stringify(e) + "\n").join("");
    await writeFile(file, lines([event("session.start", { sessionId: sourceId, version: 1 }), event("user.message", { content: "Artificial request" })]));
    const collector = await createCollector(context, { timers: false });
    t.after(async () => { await collector.close(); db.close(); await rm(root, { recursive: true, force: true }); });
    await collector.configure({ appDbPath: dbPath, sessionRoot: sourceRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const others = Array.from({ length: 300 }, (_, n) => ({ toolCallId: `other-${n}`, name: "powershell", arguments: {}, intentionSummary: `SYNTH_OTHER_${n}` }));
    const announce = (toolCallId, more = []) => event("assistant.message", { messageId: randomUUID(), content: "",
        toolRequests: [{ toolCallId, name: "workiq-fetch", arguments: {}, intentionSummary: `SYNTH_FOR_${toolCallId}` }, ...more] });
    const run = toolCallId => [event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, arguments: { entityUrls: ["/me/messages"] } }),
        event("tool.execution_complete", { toolCallId, success: true })];
    const saved = async () => (await loadBoardState(context)).toolIntentions.items.map(item => item.text);
    const step = async events => { await appendFile(file, lines(events)); await collector.collectNow(); };
    await step([announce("call-quiet")]);
    await step(run("call-quiet"));
    assert.deepEqual(await saved(), ["SYNTH_FOR_call-quiet"], "The call read later still gets its description");
    await step([announce("call-busy", others), ...others.map(other => event("tool.execution_start", { toolName: "powershell", toolCallId: other.toolCallId, arguments: {} }))]);
    await step(run("call-busy"));
    assert.deepEqual(await saved(), ["SYNTH_FOR_call-quiet", "SYNTH_FOR_call-busy"], "Other tools' started calls give way to it");
    assert.deepEqual(await filesContaining(resolveDataDir(context), "SYNTH_OTHER_"), [], "Other tools' descriptions are never written");
});
