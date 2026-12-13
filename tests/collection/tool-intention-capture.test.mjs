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
import { executeIntentionAction, intentionReadModel } from "../../lib/tool-intentions.mjs";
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

// Synthetic, invented text only. The intention is Copilot's documented one-line note on a tool request.
test("call intentions are kept only with their own consent, for the kept call, and removed everywhere when withdrawn or deleted", async t => {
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
    await writeFile(file, lines([event("session.start", { sessionId: sourceId, version: 1 }), event("user.message", { content: "Artificial request" }, "prompt"),
        ...call("call-before", "SYNTH_INTENTION_BEFORE_CONSENT")]));
    const collector = await createCollector(context, { timers: false });
    t.after(async () => { await collector.close(); db.close(); await rm(root, { recursive: true, force: true }); });
    await collector.configure({ appDbPath: dbPath, sessionRoot: sourceRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const deletion = createDeletionController(context, { selectPersonalEvaluationCleanup, finalizePersonalEvaluationCleanup });
    const options = { source: state => collector.assessmentSource(state), commitIntentionRevocation: deletion.commitIntentionRevocation };
    const read = async () => { const state = await loadBoardState(context); return intentionReadModel(state, collector.assessmentSource(state), state.evidence); };
    const kept = needle => filesContaining(resolveDataDir(context), needle);
    const change = async enabled => {
        const state = await loadBoardState(context);
        const input = { schemaVersion: 1, mutationRef: `mutation-${randomBytes(16).toString("hex")}`, receiptToken: randomBytes(32).toString("hex"),
            enabled, expectedRevision: state.toolIntentions?.consent.revision ?? 0,
            sourceConfigRef: enabled ? collector.assessmentSource(state).sourceConfigRef : null, confirmed: true };
        return { input, receipt: await executeIntentionAction(context, "owner", "set_tool_intention_consent", input, options) };
    };

    let state = await loadBoardState(context);
    assert.equal(state.evidence.length, 1, "The synthetic Work IQ call is collected");
    assert.equal(state.toolIntentions, undefined, "Off by default: nothing is kept");
    assert.deepEqual((await read()).calls, {});
    assert.deepEqual(await kept("SYNTH_INTENTION_BEFORE_CONSENT"), []);

    const on = await change(true);
    assert.equal(on.receipt.phase, "complete");
    assert.equal(on.receipt.consent.state, "enabled");
    await collector.collectNow();
    assert.equal((await loadBoardState(context)).toolIntentions.items.length, 0, "Turning it on doesn't read history again (no backfill)");
    // A rewritten log is reread from the start; the call from before consent still gets no intention.
    await writeFile(file, (await readFile(file, "utf8")).replace(/"success":true\}/, '"success":true,"rewritten":true}'));
    await collector.collectNow();
    assert.equal((await loadBoardState(context)).toolIntentions.items.length, 0, "A reread never adds an intention recorded before consent");

    await appendFile(file, lines(call("call-on", "  SYNTH_INTENTION_KEPT  ")));
    await collector.collectNow();
    state = await loadBoardState(context);
    assert.deepEqual(state.toolIntentions.items.map(item => item.text), ["SYNTH_INTENTION_KEPT"]);
    const scenario = state.evidence.find(record => record.toolCalls.some(c => c.toolCallId === "call-on")).scenarioId;
    assert.deepEqual((await read()).calls, { [scenario]: { "call-on": { text: "SYNTH_INTENTION_KEPT", completeness: "full-record" } } },
        "Shown only for the call it belongs to");
    for (const never of ["SYNTH_REASONING_NEVER_KEPT", "SYNTH_OTHER_TOOL_INTENTION", "SYNTH_INTENTION_BEFORE_CONSENT"]) {
        assert.deepEqual(await kept(never), [], `${never} is never written`);
    }

    // A recovery copy of the state, as a migration or prior snapshot leaves, is cleaned too.
    await copyFile(path.join(resolveDataDir(context), `${BOARD_ID}.state.json`), path.join(resolveDataDir(context), "prior-state.snapshot.json"));
    assert.equal((await kept("SYNTH_INTENTION_KEPT")).length, 2);
    const off = await change(false);
    assert.equal(off.receipt.phase, "complete");
    assert.equal(off.receipt.consent.state, "revoked");
    assert.deepEqual(await kept("SYNTH_INTENTION_KEPT"), [], "Withdrawal leaves no copy");
    assert.deepEqual((await read()).calls, {});
    await assert.rejects(executeIntentionAction(context, "another-panel", "get_tool_intention_mutation_status",
        { schemaVersion: 1, mutationRef: off.input.mutationRef }, options), { status: 403 });
    assert.equal((await executeIntentionAction(context, "another-panel", "get_tool_intention_mutation_status",
        { schemaVersion: 1, mutationRef: off.input.mutationRef, receiptToken: off.input.receiptToken }, options)).phase, "complete");
    assert.deepEqual(await executeIntentionAction(context, "owner", "set_tool_intention_consent", off.input, options), off.receipt,
        "A repeated request returns the original receipt; nothing runs twice");

    await change(true);
    await appendFile(file, lines(call("call-deleted", "SYNTH_INTENTION_DELETED_WITH_ACTIVITY")));
    await collector.collectNow();
    assert.equal((await loadBoardState(context)).toolIntentions.items.length, 1);
    const preview = await deletion.preview("owner", { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("owner", { operationId: preview.operationId, confirmed: true });
    state = await loadBoardState(context);
    assert.equal(state.toolIntentions.items.length, 0, "Deleting the activity deletes its intention");
    assert.equal(state.toolIntentions.consent.state, "enabled", "Deleting activity doesn't change the setting");
    assert.deepEqual(await kept("SYNTH_INTENTION_DELETED_WITH_ACTIVITY"), []);
});
