import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { privateFixture } from "../support/helpers.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { createProfileSource } from "../collection/source-profile-fixture.mjs";

const installed = "0".repeat(40), candidate = "1".repeat(40);
async function managedFixture(t, { copilotOnly = false, statusValue = { phase: "available", installed, candidate }, ...options } = {}) {
    const { context, root } = await privateFixture(t);
    const channel = Object.assign(new EventEmitter(), { connected: true,
        env: { WIRE_UPDATE_LAUNCHER: "1", WIRE_UPDATE_BUILD: installed } });
    const calls = [];
    channel.send = msg => {
        if (msg.type === "wire-update-request") {
            calls.push(msg.request);
            const value = msg.request.action === "status" ? structuredClone(statusValue) : { phase: "preparing" };
            queueMicrotask(() => channel.emit("message", { type: "wire-update-response", id: msg.id, value }));
        } else channel.emit("launcher-reply", msg);
    };
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false }, updateChannel: channel,
        ...(copilotOnly ? { createAccess: () => createCopilotRuntimeAccess(context) } : {}), ...options });
    t.after(async () => { const stopped = runtime.close(); runtime.server.closeIdleConnections(); await stopped; });
    const origin = new URL(runtime.url).origin;
    const page = async () => {
        const html = await (await fetch(runtime.url)).text();
        const token = html.match(/\}\)\("([0-9a-f]{64})",/);
        assert.ok(token, "normal browser entry issues its own capability"); return token[1];
    };
    const post = (route, body, cap, extra = {}) => fetch(origin + route, { method: "POST", headers: {
        Origin: origin, "Content-Type": "application/json", ...(cap && { "X-Board-Capability": cap }), ...extra,
    }, body: JSON.stringify(body) });
    const apply = cap => post("/api/app-update", { action: "apply", candidate }, cap);
    const applies = () => calls.filter(c => c.action === "apply").length;
    // The launcher's final handoff request; the runtime answers once its work has drained.
    const prepare = async () => {
        const reply = once(channel, "launcher-reply");
        channel.emit("message", { type: "wire-update-quiesce", id: "fixture" });
        return (await reply)[0];
    };
    const until = async (check, ms = 5000) => {
        for (const end = Date.now() + ms; Date.now() < end; await delay(20)) if (await check()) return;
        assert.fail("condition not reached");
    };
    return { page, post, apply, applies, prepare, until, calls, origin, runtime, channel, root };
}

test("one click installs even when other registered views never answer, expired or asleep", { timeout: 15000 }, async t => {
    const { page, post, apply, applies, until } = await managedFixture(t, { sessionTtlMs: 300 });
    const closed = await page();
    await post("/api/app-update", { action: "status" }, closed);
    await delay(350);
    const caller = await page(), silent = await page(), frozen = await page();
    for (const cap of [caller, silent, frozen]) assert.equal((await post("/api/app-update", { action: "status" }, cap)).status, 200);
    void post("/api/app-update/watch", {}, frozen);
    const started = Date.now();
    const response = await apply(caller);
    const body = await response.json();
    assert.equal(response.status, 200, body.error);
    assert.equal(body.phase, "preparing");
    assert.ok(Date.now() - started < 3000, "no view vote is awaited");
    await until(() => applies() === 1);
    const again = await apply(silent);
    assert.equal(again.status, 200, "a second click joins the same update");
    assert.equal((await again.json()).operation, body.operation);
    await delay(100);
    assert.equal(applies(), 1, "the update installs once");
});

test("another view learns of the update from its watch and its status read", async t => {
    const { page, post, apply } = await managedFixture(t);
    const caller = await page(), other = await page();
    await post("/api/app-update", { action: "status" }, other);
    const watching = post("/api/app-update/watch", {}, other);
    const { operation } = await (await apply(caller)).json();
    assert.deepEqual(await (await watching).json(), { candidate, operation });
    const status = await (await post("/api/app-update", { action: "status" }, other)).json();
    assert.equal(status.phase, "preparing");
    assert.equal(status.operation, operation);
    assert.match(status.draftScope, /^[a-f0-9]{64}$/);
});

test("notes the launcher couldn't get arrive in open views from this version's own read", async t => {
    const url = "https://github.com/likamrat/wire/releases/tag/v1.0.0", gate = Promise.withResolvers(), reads = [];
    const { page, post } = await managedFixture(t, {
        statusValue: { supported: true, phase: "current", installed, candidate: null,
            installedRelease: { tag: "v1.0.0", commit: installed, notes: "", url, notesUnavailable: "GitHub's release check rate limit was reached (HTTP 403)." } },
        releaseNotesFetcher: async target => {
            reads.push(target); await gate.promise;
            return new Response(`<feed><entry><id>tag:github.com,2008:Repository/1/v1.0.0</id><link rel="alternate" type="text/html" href="${url}"/>`
                + `<content type="html">&lt;h3&gt;Fixed&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Saved reports reopen.&lt;/li&gt;&lt;/ul&gt;</content></entry></feed>`);
        } });
    const cap = await page();
    const first = await (await post("/api/app-update", { action: "status" }, cap)).json();
    assert.equal(first.installedRelease.notes, "", "the status read doesn't wait for GitHub");
    assert.match(first.installedRelease.notesUnavailable, /rate limit/);
    const watching = post("/api/app-update/watch", { statusRevision: first.statusRevision }, cap);
    gate.resolve();
    const { status } = await (await watching).json();
    assert.deepEqual(status.installedRelease, { tag: "v1.0.0", commit: installed, notes: "### Fixed\n- Saved reports reopen.", url });
    assert.deepEqual(reads, ["https://github.com/likamrat/wire/releases.atom"], "the rate-limited API isn't asked when the feed has the notes");
    assert.equal((await (await post("/api/app-update", { action: "status" }, cap)).json()).installedRelease.notes, status.installedRelease.notes);
    assert.equal(reads.length, 1);
});

test("notes edited on GitHub after they were saved replace the saved text, and a failed read keeps it", async t => {
    const url = "https://github.com/likamrat/wire/releases/tag/v1.0.0", saved = "### Fixed\n- Old wording.";
    const feed = `<feed><entry><id>tag:github.com,2008:Repository/1/v1.0.0</id><link rel="alternate" type="text/html" href="${url}"/>`
        + `<content type="html">&lt;h3&gt;Fixed&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Edited wording.&lt;/li&gt;&lt;/ul&gt;</content></entry></feed>`;
    const { page, post } = await managedFixture(t, {
        statusValue: { supported: true, phase: "current", installed, candidate: null, installedRelease: { tag: "v1.0.0", commit: installed, notes: saved, url } },
        releaseNotesFetcher: async () => new Response(feed) });
    const cap = await page();
    const first = await (await post("/api/app-update", { action: "status" }, cap)).json();
    assert.equal(first.installedRelease.notes, saved, "the saved text shows until GitHub answers");
    const { status } = await (await post("/api/app-update/watch", { statusRevision: first.statusRevision }, cap)).json();
    assert.deepEqual(status.installedRelease, { tag: "v1.0.0", commit: installed, notes: "### Fixed\n- Edited wording.", url });

    const offline = await managedFixture(t, {
        statusValue: { supported: true, phase: "current", installed, candidate: null, installedRelease: { tag: "v1.0.0", commit: installed, notes: saved, url } },
        releaseNotesFetcher: async () => new Response("", { status: 503 }) });
    const other = await offline.page();
    await offline.post("/api/app-update", { action: "status" }, other);
    await delay(100);
    assert.deepEqual((await (await offline.post("/api/app-update", { action: "status" }, other)).json()).installedRelease,
        { tag: "v1.0.0", commit: installed, notes: saved, url });
});

test("background collection pauses for the restart instead of refusing it", { timeout: 15000 }, async t => {
    const { runtime, page, post, apply, applies, prepare, until } = await managedFixture(t);
    const gate = Promise.withResolvers(), entered = Promise.withResolvers();
    const activity = runtime.collector.exclusiveActivity(async () => { entered.resolve(); await gate.promise; });
    await entered.promise;
    const cap = await page();
    assert.equal((await apply(cap)).status, 200);
    await delay(200);
    assert.equal(applies(), 0, "the restart waits for collection to reach a safe point");
    const waiting = await (await post("/api/app-update", { action: "status" }, cap)).json();
    assert.deepEqual(waiting.updateStage, { step: "waiting", waitingFor: "the current collection step" });
    gate.resolve(); await activity;
    await until(() => applies() === 1);
    const decision = await prepare();
    assert.equal(decision.ok, true, decision.error);
    await assert.rejects(runtime.collector.exclusiveActivity(() => assert.fail("post-fence writer acquired")), /updat/i);
    await assert.rejects(runtime.collector.collectNow(), /updat/i);
});

test("a pass that starts during staging delays the handoff, then the restart proceeds and resume reopens collection", async t => {
    const { page, apply, applies, until, runtime, prepare, channel } = await managedFixture(t);
    assert.equal((await apply(await page())).status, 200);
    await until(() => applies() === 1);
    const gate = Promise.withResolvers(), entered = Promise.withResolvers();
    const activity = runtime.collector.exclusiveActivity(async () => { entered.resolve(); await gate.promise; });
    await entered.promise;
    const deciding = prepare();
    await delay(150);
    gate.resolve(); await activity;
    assert.equal((await deciding).ok, true);
    channel.emit("message", { type: "wire-update-resume" });
    assert.equal(await runtime.collector.exclusiveActivity(() => true), true);
});

test("work that never finishes is named, and nothing restarts", async t => {
    const { page, post, apply, applies, until, runtime } = await managedFixture(t, { updateWaitMs: 300 });
    const gate = Promise.withResolvers(), entered = Promise.withResolvers();
    const activity = runtime.collector.exclusiveActivity(async () => { entered.resolve(); await gate.promise; });
    await entered.promise;
    const cap = await page();
    const { operation } = await (await apply(cap)).json();
    await until(async () => (await (await post("/api/app-update", { action: "status" }, cap)).json()).refusal?.operation === operation);
    const { refusal, phase } = await (await post("/api/app-update", { action: "status" }, cap)).json();
    assert.equal(phase, "available");
    assert.match(refusal.message, /the current collection step was still running/);
    assert.doesNotMatch(refusal.message, /view|window|Finish it/);
    assert.equal(applies(), 0);
    gate.resolve(); await activity;
});

test("unsaved edits are scoped to one WIRE sign-in; signed out there is no scope", async t => {
    const { page, post, origin } = await managedFixture(t, { copilotOnly: true });
    const cap = await page();
    const scope = async () => (await (await post("/api/app-update", { action: "status" }, cap)).json()).draftScope;
    const access = async action => {
        const { generation } = await (await fetch(origin + "/api/access/status", { headers: { "X-Board-Capability": cap } })).json();
        const response = await post("/api/access/command", { schemaVersion: 1, action, operationId: randomUUID(), generation }, cap);
        assert.equal(response.status, 200, (await response.json()).error);
    };
    const signedIn = await scope();
    assert.match(signedIn, /^[a-f0-9]{64}$/);
    assert.equal(await scope(), signedIn, "stable while the same sign-in lasts");
    await access("wire-sign-out");
    assert.equal(await scope(), undefined);
    await access("wire-sign-in");
    const again = await scope();
    assert.match(again, /^[a-f0-9]{64}$/);
    assert.notEqual(again, signedIn, "a new sign-in never reopens edits from before the sign-out");
});

for (const read of [true, false]) test(`final update handoff lets an admitted ${read ? "status read" : "collection change"} finish once`, { timeout: 10000 }, async t => {
    const { page, post, apply, applies, prepare, until, runtime, root } = await managedFixture(t, { copilotOnly: true });
    const { db, appDbPath, sessionRoot } = await createProfileSource(root); db.close();
    const cap = await page();
    const config = await post("/api/collection/configure", { appDbPath, sessionRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 30 }, cap);
    assert.equal(config.status, 200);
    assert.equal((await apply(cap)).status, 200);
    await until(() => applies() === 1);
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const method = read ? "status" : "setEnabled", original = runtime.collector[method];
    t.mock.method(runtime.collector, method, async function (...args) {
        entered.resolve(); await release.promise; return original.apply(this, args);
    }, { times: 1 });
    const pending = read ? post("/api/collection/status", {}, cap) : post("/api/collection/enabled", { enabled: true }, cap);
    try {
        await Promise.race([entered.promise, pending.then(response => assert.fail(`Collection request returned ${response.status} before entering the collector`))]);
        const deciding = prepare();
        await delay(100);
        release.resolve();
        assert.equal((await deciding).ok, true);
    } finally { release.resolve(); assert.equal((await pending).status, 200); }
    assert.equal((await fetch(new URL("/reports", runtime.url))).status, 409);
});

test("an in-flight write finishes once before the restart; new work is refused as not started", { timeout: 15000 }, async t => {
    const { runtime, page, post, apply, prepare, until, applies, origin, channel } = await managedFixture(t);
    const first = await page();
    const adapter = (await (await post("/api/session", {}, null, { "X-Wire-Session-Protocol": "1" })).json()).capability;
    assert.equal((await apply(adapter)).status, 403, "only a browser page can start an update");
    assert.equal((await apply(first)).status, 200);
    await until(() => applies() === 1);
    const pending = request(origin + "/api/export", { method: "POST", headers: { Origin: origin,
        "Content-Type": "application/json", "X-Board-Capability": first } });
    const started = new Promise(resolve => runtime.server.once("request", resolve));
    pending.on("error", () => {}); pending.write("{"); await started;
    const deciding = prepare();
    await delay(100);
    const late = await post("/api/export", {}, first);
    assert.equal(late.status, 503);
    assert.equal((await late.json()).code, "wire_update_restarting");
    const finished = new Promise(resolve => pending.on("response", res => { res.resume(); res.on("end", () => resolve(res.statusCode)); }));
    pending.end("}");
    assert.notEqual(await finished, 503, "the admitted write completed instead of being cut off");
    assert.equal((await deciding).ok, true);
    assert.equal((await fetch(origin + "/reports")).status, 409);
    assert.equal((await post("/api/export", {}, first)).status, 409);
    const health = await (await fetch(origin + "/health")).json();
    assert.equal(health.build, channel.env.WIRE_UPDATE_BUILD);
    assert.equal(health.updating, true);
    channel.emit("message", { type: "wire-update-resume" });
    assert.equal((await fetch(origin + "/reports")).status, 200);
});

test("an admitted write still running at the handoff deadline is named; nothing restarts", async t => {
    const { runtime, page, apply, prepare, until, applies, origin } = await managedFixture(t, { updateDrainMs: 200 });
    const cap = await page();
    assert.equal((await apply(cap)).status, 200);
    await until(() => applies() === 1);
    const pending = request(origin + "/api/export", { method: "POST", headers: { Origin: origin,
        "Content-Type": "application/json", "X-Board-Capability": cap } });
    const started = new Promise(resolve => runtime.server.once("request", resolve));
    pending.on("error", () => {}); pending.write("{"); await started;
    const decision = await prepare();
    assert.equal(decision.ok, false);
    assert.equal(decision.reason, "request-active");
    pending.end("}");
    assert.equal((await fetch(origin + "/reports")).status, 200, "a refused handoff leaves WIRE running");
});

test("an automatic install dispatches once; a lost launcher response cannot replay it", async t => {
    const { page, post, channel, calls, until } = await managedFixture(t);
    const route = "/api/app-update", first = await page();
    const value = { phase:"available", automatic:true, installWhenSafeV1:true, installed, candidate, availableRelease:{commit:candidate} };
    channel.send = message => {
        if (message.type !== "wire-update-request") return;
        calls.push(message.request);
        queueMicrotask(() => channel.emit("message", { type:"wire-update-response", id:message.id,
            ...(message.request.action === "status" ? {value} : {error:"The launcher has not confirmed the result."}) }));
    };
    const attempt = () => post(route, { action:"auto-apply-v1", candidate }, first);
    const { operation } = await (await attempt()).json();
    await until(async () => (await (await post(route, { action:"status" }, first)).json()).refusal?.operation === operation);
    assert.equal((await (await post(route, { action:"status" }, first)).json()).autoAttempted, true);
    assert.equal((await attempt()).status, 409);
    assert.equal(calls.filter(r => r.action === "auto-apply-v1").length, 1);
});

test("releasing a page ends its pending update watch without publishing an offer or restoring authority", async t => {
    const { page, post, apply, applies, until, runtime } = await managedFixture(t);
    const departing = await page(), current = await page();
    await post("/api/app-update", { action: "status" }, departing);
    const listening = Promise.withResolvers();
    runtime.server.once("request", req => req.once("end", listening.resolve));
    const pending = post("/api/app-update/watch", {}, departing);
    await listening.promise;
    assert.equal((await post("/api/app-update/release-panel", {}, departing)).status, 200);
    const withdrawn = await pending;
    assert.equal(withdrawn.status, 403);
    assert.equal((await withdrawn.json()).code, "session_expired");
    assert.equal((await post("/api/app-update/watch", {}, departing)).status, 403);
    assert.equal((await apply(current)).status, 200);
    await until(() => applies() === 1);
});

test("an opening document may retire only its own live runtime grant", async t => {
    const { page, post, runtime } = await managedFixture(t);
    const cap = await page();
    assert.equal((await post("/api/app-update/release-panel", { startingRuntime: "different runtime" }, cap)).status, 403);
    assert.equal((await post("/api/app-update/release-panel", { startingRuntime: runtime.runtimeId }, cap)).status, 200);
    assert.equal((await post("/api/app-update", { action: "status" }, cap)).status, 403);
    assert.equal((await post("/api/app-update/release-panel", {}, cap)).status, 403);
});
