import test from "node:test";
import assert from "node:assert/strict";
import { privateFixture, fixture } from "../support/helpers.mjs";
import { loadBoardState, replaceEvidence, updateBoardState } from "../../lib/store.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { editNamedDrafts, namedDraftCatalog, assertNamedSelection } from "../../lib/named-report-drafts.mjs";
import { startServer } from "../../lib/server.mjs";
import { collectorFor } from "../../lib/collector.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createProfileSource, profileProjectId } from "../collection/source-profile-fixture.mjs";

async function runWriter(context, run) {
    const access = await createCopilotRuntimeAccess(context);
    const runtime = await startServer(context, createExportController(context), { port: 0, access, collector: { timers: false } });
    try {
        const base = new URL(runtime.url).origin, headers = { Origin: base, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async (route, body = {}, status = 200) => {
            const response = await fetch(base + route, { method: "POST", headers, body: JSON.stringify(body) });
            const value = await response.json();
            assert.equal(response.status, status, value.error);
            return value;
        };
        headers["X-Board-Capability"] = (await post("/api/session")).capability;
        return await run(post, { base, headers });
    } finally { await runtime.close(); await access.close(); }
}

test("a fresh authorized runtime on the same store can reopen the same named draft", async t => {
    const { context } = await privateFixture(t, [fixture("x")]);
    const first = await runWriter(context, async post => {
        const catalog = await post("/api/report-drafts/list");
        return (await post("/api/report-drafts/edit", { expected: catalog.version, scenarioId: "x", name: "Notebook", included: true })).catalog;
    });
    const reopened = await runWriter(context, post => post("/api/report-drafts/list"));
    assert.deepEqual(reopened.drafts, first.drafts);
});

test("drafts survive restart for their approved source and account, not another account or copied source", async t => {
    const cleanups = [];
    const { context, root } = await privateFixture({ after: work => cleanups.push(work) }, [fixture("x"), fixture("y")]);
    const a = await createProfileSource(root), otherRoot = path.join(root, "other");
    await mkdir(otherRoot); const b = await createProfileSource(otherRoot);
    t.after(async () => { a.db.close(); b.db.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const configDir = path.join(context.dataDir, "collector"); await mkdir(configDir, { recursive: true });
    const use = source => writeFile(path.join(configDir, "config.json"), JSON.stringify({ schemaVersion: 1, approved: true,
        approvedAt: "2026-10-01T12:00:00.000Z", appDbPath: source.appDbPath, sessionRoot: source.sessionRoot,
        enabled: false, windowDays: 30, pollSeconds: 60 }));
    const list = post => post("/api/report-drafts/list");
    const selectAccount = id => a.db.prepare("UPDATE projects SET github_account_id=? WHERE id=?").run(id, profileProjectId);
    await use(a);
    const first = await runWriter(context, async post => {
        let catalog = await list(post);
        for (const [scenarioId, name] of [["x", "Notebook"], ["y", "Calendar"]]) {
            ({ catalog } = await post("/api/report-drafts/edit", { expected: catalog.version, scenarioId, name, included: true }));
        }
        return catalog;
    });
    assert.deepEqual(first.drafts.map(d => [d.name, d.scenarioIds]), [["Notebook", ["x"]], ["Calendar", ["y"]]]);
    const deletion = { action: "delete", expected: first.version, id: first.drafts[0].id };
    const otherAccount = await runWriter(context, async post => {
        assert.deepEqual((await list(post)).drafts, first.drafts);
        selectAccount("default");
        assert.deepEqual((await list(post)).drafts, []);
        await post("/api/report-drafts/edit", { expected: first.version, scenarioId: "x", id: first.drafts[0].id, included: false }, 409);
        await post("/api/report-drafts/edit", deletion, 409);
        await post("/api/report-drafts/edit", { ...deletion, expected: (await list(post)).version }, 409);
        const { catalog } = await post("/api/report-drafts/edit", { expected: (await list(post)).version, scenarioId: "y", name: "Notebook", included: true });
        selectAccount("workspace");
        assert.deepEqual((await list(post)).drafts, first.drafts);
        return catalog.drafts;
    });
    await use(b);
    await runWriter(context, async post => {
        assert.deepEqual((await list(post)).drafts, []);
        await post("/api/report-drafts/edit", deletion, 409);
    });
    await use(a);
    assert.deepEqual((await runWriter(context, list)).drafts, first.drafts);
    await runWriter(context, async post => {
        const changed = await post("/api/report-drafts/edit", { expected: first.version, scenarioId: "y", id: deletion.id, included: true });
        await post("/api/report-drafts/edit", deletion, 409);
        const confirmed = await post("/api/report-drafts/edit", { ...deletion, expected: changed.catalog.version });
        assert.deepEqual(confirmed.catalog.drafts, first.drafts.slice(1));
    });
    assert.deepEqual((await runWriter(context, list)).drafts, first.drafts.slice(1));
    selectAccount("default");
    assert.deepEqual((await runWriter(context, list)).drafts, otherAccount);
});

test("an activity read overlapping a Copilot app write keeps its drafts; a source that keeps changing reports it", async t => {
    const cleanups = [];
    const { context, root } = await privateFixture({ after: work => cleanups.push(work) }, [fixture("x")]);
    const a = await createProfileSource(root);
    t.after(async () => { a.db.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const configDir = path.join(context.dataDir, "collector"); await mkdir(configDir, { recursive: true });
    await writeFile(path.join(configDir, "config.json"), JSON.stringify({ schemaVersion: 1, approved: true,
        approvedAt: "2026-10-01T12:00:00.000Z", appDbPath: a.appDbPath, sessionRoot: a.sessionRoot,
        enabled: false, windowDays: 30, pollSeconds: 60 }));
    let writes = 0;
    const appWrite = () => { writes--; a.db.prepare("INSERT OR REPLACE INTO app_state(key,value,updated_at) VALUES('lastActive',?,?)").run(String(Math.random()), new Date().toISOString()); };
    await runWriter(context, async post => {
        const { catalog } = await post("/api/report-drafts/edit", { expected: (await post("/api/report-drafts/list")).version, scenarioId: "x", name: "Notebook", included: true });
        const collector = collectorFor(context), bind = collector.draftSourceBinding, names = collector.screenModelNames;
        // The Copilot app commits while WIRE builds the read or just after it confirmed the draft owner, as it does while a chat runs.
        collector.screenModelNames = async ids => { const result = await names(ids); if (writes > 0) appWrite(); return result; };
        collector.draftSourceBinding = async () => { const binding = await bind(); if (writes > 0) appWrite(); return binding; };
        const snapshot = { layer: "tool", groupBy: "workload", bucket: "day", filters: { scope: "all" }, limit: 8 };
        writes = 2;
        const read = await post("/api/snapshot", snapshot);
        assert.equal(writes, 0);
        assert.deepEqual(read.scenarios.map(s => s.scenarioId), ["x"]);
        assert.deepEqual(read.namedDrafts.drafts, catalog.drafts);
        writes = 1;
        assert.deepEqual((await post("/api/report-drafts/list")).drafts, catalog.drafts);
        writes = Infinity;
        const failed = await post("/api/snapshot", snapshot, 409);
        assert.match(failed.error, /Copilot app kept updating its database while WIRE confirmed which account owns your report drafts/);
    });
});

test("a new WIRE sign-in never orphans drafts kept without an approved source, including drafts from before v0.2.15", async t => {
    const { context } = await privateFixture(t, [fixture("x"), fixture("y")]);
    // v0.2.14 kept these drafts under the WIRE sign-in that made them: "initial" before any sign-in.
    const before = JSON.stringify(["named-owner-v2", ["copilot-local", "initial"], ["retained-store"]]);
    await editNamedDrafts(context, before, { expected: namedDraftCatalog(await loadBoardState(context), before).version,
        name: "Before the update", scenarioId: "x", included: true });
    await runWriter(context, async (post, { base, headers }) => {
        const signIn = async action => {
            const { generation } = await (await fetch(base + "/api/access/status", { headers })).json();
            await post("/api/access/command", { schemaVersion: 1, action, operationId: randomUUID(), generation });
        };
        const list = async () => (await post("/api/report-drafts/list")).drafts.map(d => [d.name, d.scenarioIds]);
        assert.deepEqual(await list(), [["Before the update", ["x"]]]);
        const { catalog } = await post("/api/report-drafts/edit", { expected: (await post("/api/report-drafts/list")).version,
            name: "Notebook", scenarioId: "y", included: true });
        await signIn("wire-sign-out");
        await post("/api/report-drafts/list", {}, 403);
        await signIn("wire-sign-in");
        assert.deepEqual(await list(), [["Before the update", ["x"]], ["Notebook", ["y"]]]);
        const { catalog: removed } = await post("/api/report-drafts/edit", { action: "delete", expected: (await post("/api/report-drafts/list")).version,
            id: catalog.drafts.find(d => d.name === "Notebook").id });
        assert.deepEqual(removed.drafts.map(d => d.name), ["Before the update"]);
    });
    // The edit moved the earlier drafts into the store's own partition; nothing was copied twice.
    const partitions = Object.values((await loadBoardState(context)).namedReportDrafts.partitions);
    assert.deepEqual(partitions.map(group => group.drafts.map(d => d.name)), [["Before the update"]]);
});

test("one interaction can belong to two drafts; removal is local to one draft after reload", async t => {
    const { context } = await privateFixture(t, [fixture("x"), fixture("y")]);
    const read = async () => namedDraftCatalog(await loadBoardState(context), "test-source");
    const edit = async (input) => editNamedDrafts(context, "test-source", { ...input, expected: (await read()).version }, () => {});
    await edit({ name: "Launch review", scenarioId: "x", included: true });
    const { id: a, createdAt } = (await read()).drafts[0];
    assert.equal(new Date(createdAt).toISOString(), createdAt);
    await edit({ id: a, scenarioId: "y", included: true });
    await edit({ name: "Handoff", scenarioId: "y", included: true });
    await edit({ id: a, scenarioId: "y", included: false });
    assert.deepEqual((await read()).drafts.map(d => [d.name, d.scenarioIds]), [["Launch review", ["x"]], ["Handoff", ["y"]]]);
    const state = await loadBoardState(context);
    assert.equal((await read()).drafts[0].createdAt, createdAt);
    // Pre-date records remain readable without manufacturing a creation instant.
    delete Object.values(state.namedReportDrafts.partitions)[0].drafts[0].createdAt;
    assert.equal(Object.hasOwn(namedDraftCatalog(state, "test-source").drafts[0], "createdAt"), false);
    assert.equal(state.evidence.length, 2);
    assert.deepEqual(state.exports, []);
    assert.deepEqual(namedDraftCatalog(state, "different-source").drafts, []);
});

test("another panel cannot overwrite a newer edit or prepare stale, substituted or cross-source members", async t => {
    const { context } = await privateFixture(t, [fixture("x"), fixture("y")]);
    const read = async () => namedDraftCatalog(await loadBoardState(context), "source");
    const base = await read();
    const added = await editNamedDrafts(context, "source", { expected: base.version, name: "Review", included: true, scenarioId: "x" });
    const command = { expected: added.catalog.version, id: added.draftId, included: true, scenarioId: "y" };
    await editNamedDrafts(context, "source", command);
    await assert.rejects(editNamedDrafts(context, "source", { ...command, scenarioId: "x", included: false }), { status: 409 });
    await assert.rejects(editNamedDrafts(context, "another", { ...command, expected: (await read()).version }), { status: 409 });
    const state = await loadBoardState(context), binding = { id: added.draftId, revision: 2 }, two = { kind: "selected", scenarioIds: ["y", "x"] };
    assert.doesNotThrow(() => assertNamedSelection(state, "source", binding, two));
    for (const invalid of [
        ["another", binding, two], ["source", { ...binding, revision: 1 }, two], ["source", binding, { ...two, scenarioIds: ["y"] }],
    ]) assert.throws(() => assertNamedSelection(state, ...invalid), { status: 409 });
});

test("deleting collected activity retires its draft memberships but preserves the named draft", async t => {
    const { context } = await privateFixture(t, [fixture("x")]);
    const read = async () => namedDraftCatalog(await loadBoardState(context), "source");
    await editNamedDrafts(context, "source", { expected: (await read()).version, name: "Launch", included: true, scenarioId: "x" });
    const controller = createDeletionController(context);
    const preview = await controller.preview("panel", { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } });
    await controller.confirm("panel", { operationId: preview.operationId, confirmed: true });
    const [draft] = (await read()).drafts;
    assert.equal(draft.name, "Launch"); assert.deepEqual(draft.scenarioIds, []); assert.equal(draft.unavailable, 0);
});

test("a draft with an archived chat's interaction says the Settings switch hides it, and works again when it's on", async t => {
    const archived = "aaaaaaaa-0000-4000-8000-000000000001", active = "bbbbbbbb-0000-4000-8000-000000000002";
    const { context } = await privateFixture(t, [{ ...fixture("x"), sourceSessionId: archived }, { ...fixture("y"), sourceSessionId: active }]);
    await replaceEvidence(context, records => ({ records, importCoverage: { dynamic: { counts: { skippedByLimit: 0 } }, counts: { includedSessions: 2, includedProjects: 1 },
        roster: [{ sessionId: archived, eligible: true, disposition: "included", archivedAt: "2026-10-05T09:00:00.000Z" },
            { sessionId: active, eligible: true, disposition: "included", archivedAt: null }] } }));
    const show = archivedChats => updateBoardState(context, state => { state.chatVisibility = { archived: archivedChats, deleted: false }; state.evidenceRevision++; });
    const read = async () => namedDraftCatalog(await loadBoardState(context), "source");
    await show(true);
    const added = await editNamedDrafts(context, "source", { expected: (await read()).version, name: "Launch", included: true, scenarioId: "x" });
    await editNamedDrafts(context, "source", { expected: added.catalog.version, id: added.draftId, included: true, scenarioId: "y" });
    const selection = { kind: "selected", scenarioIds: ["x", "y"] };
    await show(false);
    const [hidden] = (await read()).drafts;
    assert.deepEqual([hidden.scenarioIds, hidden.unavailable, hidden.hiddenChats], [["y"], 1, { archived: 1 }]);
    const state = await loadBoardState(context);
    assert.throws(() => assertNamedSelection(state, "source", { id: hidden.id, revision: hidden.revision }, selection),
        { status: 409, code: "CHAT_HIDDEN_BY_SETTING", message: /archived in the Copilot app.*Include archived chats is off in Settings/ });
    await assert.rejects(createExportController(context).preview("panel", undefined, { promptMode: "none", formats: ["json"] },
        { kind: "selected", revision: state.revision, scenarioIds: ["x", "y"] }), { status: 409, code: "CHAT_HIDDEN_BY_SETTING" });
    // Hiding never removed the membership.
    await show(true);
    const [shown] = (await read()).drafts;
    assert.deepEqual([[...shown.scenarioIds].sort(), shown.unavailable, Object.hasOwn(shown, "hiddenChats")], [["x", "y"], 0, false]);
    const current = await loadBoardState(context);
    assert.doesNotThrow(() => assertNamedSelection(current, "source", { id: shown.id, revision: shown.revision }, selection));
});