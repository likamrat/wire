import test from "node:test";
import assert from "node:assert/strict";
import { createBoardTransport } from "../../lib/client-transport.mjs";

const runtimeId = "00000000-0000-4000-8000-000000000001";
const capability = "a".repeat(64);
const bootstrap = { schemaVersion: 1, mode: "enforced", runtimeId, maxWaitMs: 1000, freshnessMs: 5000 };
const unbound = { schemaVersion: 1, mode: "unbound", runtimeId };
const seed = (changes = {}) => ({ ...bootstrap, authorizationRevision: 0, generation: 0,
    wire: "signed-out", retained: false, collection: "enabled", ...changes });
const tick = () => new Promise(resolve => setImmediate(resolve));

test("edit admission rejects an undispatched Save without queuing it behind a later grant", async t => {
    const sent = [];
    t.mock.method(globalThis, "fetch", async path => { sent.push(path); return Response.json({}); });
    let editing = false;
    const api = createBoardTransport(capability, () => {}, unbound, () => editing);
    await assert.rejects(api("/api/export", {previewId:"original", confirmed:true}), {code:"request_rejected"});
    await api("/api/snapshot", {});
    editing = true;
    await tick();
    assert.deepEqual(sent, ["/api/snapshot"]);
    await api("/api/export", {previewId:"new-choice", confirmed:true});
    assert.deepEqual(sent, ["/api/snapshot", "/api/export"]);
});

test("lost action responses never advise repeating Save, collection or settings changes", async t => {
    const calls = [];
    let unreadable = false;
    t.mock.method(globalThis, "fetch", async path => {
        calls.push(path);
        if (unreadable) return new Response("Not JSON", { status: 200 });
        throw new TypeError("Invented lost local response");
    });
    const api = createBoardTransport(capability, () => {}, unbound);
    for (const invalid of [false, true]) {
        unreadable = invalid;
        for (const path of ["/api/export", "/api/collection/now", "/api/collection/configure", "/api/artifact-deletion/confirm"]) {
            const count = calls.length;
            await assert.rejects(api(path, {}), error => {
                assert.equal(error.code, "request_outcome_unknown");
                assert.equal(error.outcome, "unknown");
                assert.equal(error.reason, invalid ? "invalid_response" : "runtime_unavailable");
                assert.match(error.message, /may have completed/);
                assert.doesNotMatch(error.message, /then retry|try again|start.*again/i);
                return true;
            });
            assert.equal(calls.length, count + 1);
        }
        await assert.rejects(api("/api/report/open", {}), error => {
            assert.equal(error.code, undefined);
            assert.doesNotMatch(error.message, /action may have completed/);
            assert.match(error.message, /read.*again/i);
            return true;
        });
    }
});

test("a request refused before an update starts asks its owner again before every resend", async t => {
    const sent = [];
    let refusals = 2;
    t.mock.method(globalThis, "setTimeout", run => { setImmediate(run); });
    t.mock.method(globalThis, "fetch", async (path, options) => {
        if (path.endsWith("health")) return Response.json({ service: "workiq-evidence", runtimeId });
        sent.push(JSON.parse(options.body));
        return refusals-- > 0 ? Response.json({ code: "wire_update_restarting", error: "Restarting." }, { status: 503 }) : Response.json({ ok: true });
    });
    const api = createBoardTransport(capability, () => {}, unbound), answers = [{ hidden: ["one"] }, { hidden: ["one", "two"] }];
    await api("/api/preview", { hidden: [] }, { renew: () => answers.shift() });
    assert.deepEqual(sent.map(body => body.hidden), [[], ["one"], ["one", "two"]]);
    // The owner cancels at the second refusal: nothing more is sent, and it's known not to have started.
    sent.length = 0; refusals = 2;
    let asked = 0;
    await assert.rejects(api("/api/export", { save: 1 }, { renew: () => ++asked === 1 ? { save: 1 } : null }), { code: "request_rejected", reason: "report_visibility_changed" });
    assert.deepEqual([sent.length, asked], [2, 2]);
    // Requests that don't ask keep resending exactly what they sent.
    sent.length = 0; refusals = 2;
    await api("/api/export", { save: 2 });
    assert.deepEqual(sent, [{ save: 2 }, { save: 2 }, { save: 2 }]);
});

test("enforced first false or absent grant sends no private request; only explicit unbound preserves legacy reads", async t => {
    const paths = [];
    t.mock.method(globalThis, "fetch", async path => {
        paths.push(path);
        return Response.json(path === "/api/access/watch" ? seed() : { private: true });
    });

    for (const descriptor of [undefined, null, {}, { ...bootstrap, schemaVersion: 2 }, { ...bootstrap, extra: true }, bootstrap]) {
        const api = createBoardTransport(capability, () => {}, descriptor);
        await assert.rejects(api("/api/snapshot", {}), error => error.reason === "wire_access_unavailable");
    }
    assert.deepEqual(paths, []);
    const api = createBoardTransport(capability, () => {}, unbound);
    assert.deepEqual(await api("/api/snapshot", {}), { private: true });
    assert.deepEqual(paths, ["/api/snapshot"]);
});

function watched(t, privateRequest, accessBootstrap = bootstrap) {
    const watches = [], requests = [], events = [];
    t.mock.method(globalThis, "fetch", (path, options) => {
        requests.push({ path, options });
        if (path === "/api/access/watch") {
            const pending = Promise.withResolvers();
            watches.push({ ...pending, input: JSON.parse(options.body), options });
            options.signal.addEventListener("abort", () => pending.reject(options.signal.reason), { once: true });
            return pending.promise;
        }

        if (privateRequest) return privateRequest(path, options);
        return Promise.resolve(Response.json({ private: "current" },
            { headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } }));
    });
    const api = createBoardTransport(capability, () => {}, accessBootstrap);
    api.subscribeAccess(value => events.push(value));
    api.startAccess();
    t.after(() => api.suspendAccess());
    return { api, watches, requests, events, async respond(value) {
        watches.at(-1).resolve(Response.json(value));
        await tick();
    } };
}

test("native save refusal requires the exact original request and never overrides unknown or withdrawn outcomes", async t => {
    const refusal = { outcome: "not-published", kind: "report", previewId: "original-preview",
        bundleId: "export-00000000-0000-4000-8000-000000000001" };
    let response = { error: "Guarded publication refused.", reportSave: refusal };
    const app = watched(t, () => Promise.resolve(Response.json(response,
        { status: 409, headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } })));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    await assert.rejects(app.api("/api/export", { previewId: refusal.previewId, confirmed: true }), error => {
        assert.deepEqual(error.reportSave, refusal);
        assert.notEqual(error.code, "request_rejected", "Only the report owner can match the original bundle identity.");
        return true;
    });
    for (const value of [
        { error: "Generic conflict." },
        { reportSave: { ...refusal, previewId: "another-preview" } },
        { reportSave: { ...refusal, unexpected: true } },
        { reportSave: refusal, outcome: "unknown" },
    ]) {
        response = value;
        await assert.rejects(app.api("/api/export", { previewId: refusal.previewId, confirmed: true }), error => {
            assert.equal(error.reportSave, undefined);
            assert.notEqual(error.code, "request_rejected");
            return true;
        });
    }
    response = { reportSave: refusal };
    await assert.rejects(app.api("/api/preview", { previewId: refusal.previewId }), error => error.reportSave === undefined);
    await app.respond(seed({ retained: false }));
    await assert.rejects(app.api("/api/export", { previewId: refusal.previewId, confirmed: true }), error => error.reportSave === undefined);
});

test("only matching exact-record refusals with a qualified HTTP status establish no save", async t => {
    const descriptor = { ...bootstrap, collectionMode: "copilot-only" };
    const input = { mode: "verified-records-only", confirmed: true, operationId: runtimeId };
    const refusal = { operationId: input.operationId, outcome: "not-saved" };
    let response, status;
    const app = watched(t, () => Promise.resolve(Response.json(response,
        { status, headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } })), descriptor);
    await app.respond(seed({ retained: true, wire: "signed-in", collectionMode: "copilot-only" }));
    for (const [http, changes, request, trusted] of [
        [409, {}, input, true], [413, {}, input, true], [422, {}, input, true],
        [500, {}, input, false], [422, { outcome: "unknown" }, input, false],
        [409, { recollection: { ...refusal, operationId: "00000000-0000-4000-8000-000000000002" } }, input, false],
        [422, { code: "RECOLLECTION_BASIS_CHANGED" }, input, false],
        [422, {}, { operationId: input.operationId, confirmed: true }, false],
    ]) {
        status = http; response = { code: "RECOLLECTION_NOT_QUALIFIED", recollection: refusal, ...changes };
        await assert.rejects(app.api("/api/recollection/confirm", request), error => {
            assert.deepEqual(error.recollection, trusted ? refusal : undefined);
            if (response.outcome === "unknown") assert.equal(error.outcome, "unknown");
            return true;
        });
    }
});

test("Copilot-only collection activates only from an enforced bootstrap and matching watch", async t => {
    const app = watched(t, undefined, { ...bootstrap, collectionMode: "copilot-only" });
    assert.equal(app.api.accessState().collectionMode, "copilot-only");
    assert.equal(app.api.publicationToken(), null);
    await app.respond(seed({ retained: true, wire: "signed-in", collectionMode: "copilot-only" }));
    assert.ok(app.api.publicationToken());
    assert.deepEqual(await app.api("/api/snapshot", {}), { private: "current" });
});

test("Copilot-only marker loss or mutation withdraws the runtime instead of falling back", async t => {
    for (const marker of [undefined, null, false, "native-only", "source-aware"]) {
        const app = watched(t, undefined, { ...bootstrap, collectionMode: "copilot-only" });
        await app.respond(seed({ retained: true, wire: "signed-in", collectionMode: "copilot-only" }));
        const token = app.api.publicationToken();
        await app.respond(seed({ retained: true, wire: "signed-in", authorizationRevision: 1,
            ...(marker === undefined ? {} : { collectionMode: marker }) }));
        assert.equal(app.api.isCurrent(token), false);
        assert.equal(app.api.accessState().collectionMode, "copilot-only");
        await assert.rejects(app.api("/api/collection/configure", {}), { code: "request_rejected" });
        app.api.suspendAccess();
    }
    for (const value of [{ ...unbound, collectionMode: "copilot-only" }, { ...bootstrap, collectionMode: null },
        { ...bootstrap, collectionMode: "source-aware" }]) {
        const api = createBoardTransport(capability, () => {}, value);
        assert.equal(api.accessState().mode, "unavailable");
        assert.equal(api.controlToken(), null);
    }
});

test("source status routes remain abortable reads rather than unknown mutations", async t => {
    const pending = [];
    const app = watched(t, (path, options) => {
        const held = Promise.withResolvers();
        pending.push({ ...held, options });
        options.signal.addEventListener("abort", () => held.reject(options.signal.reason), { once: true });
        return held.promise;
    }, { ...bootstrap, collectionMode: "copilot-only" });
    await app.respond(seed({ retained: true, wire: "signed-in", collectionMode: "copilot-only" }));
    const assertions = ["/api/collection/sources/status", "/api/artifact-deletion/eligibility"].map(path =>
        assert.rejects(app.api(path, {}), { reason: "wire_access_stale" }));
    try {
        app.api.suspendAccess();
        assert.ok(pending.every(call => call.options.signal.aborted));
    } finally {
        for (const call of pending) call.resolve(Response.json({}, { headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } }));
        await Promise.all(assertions);
    }
});

test("one seeded watch admits reading; Pause preserves a publication token and idle sign-out withdraws it", async t => {
    const app = watched(t);
    assert.equal(app.watches.length, 1);
    assert.deepEqual(app.watches[0].input, { schemaVersion: 1, after: null });
    await app.respond(seed());
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_unavailable" });
    assert.equal(app.requests.filter(request => request.path !== "/api/access/watch").length, 0);
    await app.respond(seed({ authorizationRevision: 1, retained: true, wire: "signed-in" }));
    const token = app.api.publicationToken();
    assert.ok(token);
    assert.deepEqual(await app.api("/api/snapshot", {}), { private: "current" });
    await app.respond(seed({ authorizationRevision: 2, retained: true, wire: "signed-in", collection: "paused" }));
    assert.equal(app.api.isCurrent(token), true);
    assert.deepEqual(app.watches.at(-1).input.after, { runtimeId, authorizationRevision: 2 });
    await app.respond(seed({ authorizationRevision: 3 }));
    assert.equal(app.api.isCurrent(token), false);
    assert.equal(app.api.publicationToken(), null);
    assert.equal(app.events.at(-1).readable, false);
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_unavailable" });
});

test("reads bypass the browser cache, so open tabs never wait on each other's identical profile or access read", async t => {
    const app = watched(t);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    await app.api("/api/profile/github");
    await app.api("/api/snapshot", {});
    const sent = path => app.requests.find(request => request.path === path).options;
    assert.equal(sent("/api/profile/github").cache, "no-store");
    assert.equal(sent("/api/profile/github").method, "GET");
    assert.equal(sent("/api/snapshot").cache, undefined);
});

test("a watch carrying a Microsoft connection projection is not admitted", async t => {
    const app = watched(t);
    await app.respond(seed({ retained: true, wire: "signed-in",
        microsoft: { state: "disconnected", reason: null, actions: ["microsoft-connect"] } }));
    assert.equal(app.api.publicationToken(), null);
    assert.equal(app.api.accessState().readable, false);
});

test("a fresh watch decoded after its predecessor deadline preserves unretired authority", async t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const app = watched(t);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    now = 1000;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.publicationToken(), count = app.events.length;
    now = 5500;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken(), original,
        "The incoming watch is still within its own request-start deadline; no intervening withdrawal occurred.");
    assert.equal(app.events.slice(count).some(event => !event.readable), false);
    assert.equal(app.watches.at(-1).input.after, null, "The existing next watch must not wait on a nearly spent grant.");
    now = 6000;
    assert.equal(app.api.isCurrent(original), false, "Freshness still ends at the incoming request's original deadline.");
});

test("delayed delivery catches up through one immediate watch, then returns to normal long polling", async t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const app = watched(t);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    now = 1000;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.publicationToken();
    assert.deepEqual(app.watches.at(-1).input.after, { runtimeId, authorizationRevision: 0 });
    now = 4500;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken(), original);
    assert.equal(app.watches.at(-1).input.after, null);
    now = 4501;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken(), original);
    assert.deepEqual(app.watches.at(-1).input.after, { runtimeId, authorizationRevision: 0 });
    assert.equal(app.watches.length, 5);
    assert.ok(app.requests.every(request => request.path === "/api/access/watch"));
    now = 9500;
    assert.equal(app.api.isCurrent(original), false, "The catch-up response does not extend its own request-start deadline.");
});

test("request-start freshness expires at 5000 even with held timers and delayed watch delivery", async t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const app = watched(t);
    now = 4999;
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.publicationToken();
    assert.ok(original, "4999ms is still current");
    const delayed = app.watches.at(-1);
    now = 5000;
    assert.equal(app.api.isCurrent(original), false, "5000ms retires without a timer callback");
    now = 5001;
    delayed.resolve(Response.json(seed({ retained: true, wire: "signed-in" })));
    await tick();
    assert.equal(app.api.publicationToken(), null);
    assert.deepEqual(app.watches.at(-1).input.after, null);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.ok(app.api.publicationToken(), "new seed may recover the same backend generation");
    assert.equal(app.api.isCurrent(original), false, "same generation never revives the old local token");
    const late = app.watches.at(-1);
    now = 10001;
    late.resolve(Response.json(seed({ retained: true, wire: "signed-in" })));
    await tick();
    assert.equal(app.api.publicationToken(), null);
});

test("a fresh delayed watch still withdraws the predecessor on logout or generation replacement", async t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    for (const retained of [false, true]) {
        now = 0;
        const app = watched(t);
        await app.respond(seed({ retained: true, wire: "signed-in" }));
        now = 1000;
        await app.respond(seed({ retained: true, wire: "signed-in" }));
        const original = app.api.publicationToken(), count = app.events.length;
        now = 5500;
        await app.respond(seed({ retained, wire: retained ? "signed-in" : "signed-out",
            generation: 1, authorizationRevision: 1 }));
        assert.equal(app.api.isCurrent(original), false);
        assert.equal(app.events.slice(count).some(event => !event.readable), true);
        assert.equal(Boolean(app.api.publicationToken()), retained);
        app.api.suspendAccess();
    }
});

test("withdrawal aborts reads and fences held decoding; a dispatched write stays unknown with no replay", async t => {
    const bodies = [], started = [];
    const app = watched(t, (path, options) => {
        const body = Promise.withResolvers();
        bodies.push(body); started.push({ path, signal: options.signal });
        return Promise.resolve({ ok: true, status: 200,
            headers: new Headers({ "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" }),
            json: () => body.promise });
    });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const read = app.api("/api/snapshot", {});
    const write = app.api("/api/export", { previewId: "original", confirmed: true });
    const readCheck = assert.rejects(read, { reason: "wire_access_stale" });
    const writeCheck = assert.rejects(write, { code: "request_outcome_unknown", outcome: "unknown" });
    await tick();
    await app.respond(seed({ authorizationRevision: 1, generation: 1 }));
    assert.equal(started[0].signal.aborted, true);
    for (const body of bodies) body.resolve({ private: "retired" });
    await Promise.all([readCheck, writeCheck]);
    await app.respond(seed({ authorizationRevision: 2, generation: 2, retained: true, wire: "signed-in" }));
    assert.deepEqual(started.map(call => call.path), ["/api/snapshot", "/api/export"]);
});

test("capability replacement closes publication before renewal and never retries the retired private call", async t => {
    const renewal = Promise.withResolvers();
    let app;
    app = watched(t, path => {
        if (path === "/api/session") {
            assert.equal(app.api.publicationToken(), null, "renewal must begin after withdrawal");
            return renewal.promise;
        }
        return Promise.resolve(Response.json({ code: "session_expired" }, { status: 403 }));
    });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.publicationToken();
    const pending = app.api("/api/snapshot", {});
    const rejected = assert.rejects(pending, { reason: "wire_access_stale" });
    await tick();
    renewal.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap }));
    await rejected;
    await tick();
    assert.equal(app.api.publicationToken(), null);
    assert.deepEqual(app.watches.at(-1).input.after, null);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.ok(app.api.publicationToken());
    assert.equal(app.api.isCurrent(original), false);
    assert.equal(app.requests.filter(request => request.path === "/api/snapshot").length, 1);
    assert.equal(app.watches.at(-1).options.headers["X-Board-Capability"], "b".repeat(64));
});

test("Search is gated before streaming and each buffered event is fenced after withdrawal", { timeout: 1000 }, async t => {
    let stream;
    const app = watched(t, () => Promise.resolve(new Response(new ReadableStream({ start(controller) { stream = controller; } }),
        { headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } })));
    const signal = new AbortController().signal;
    await assert.rejects(app.api.searchEvents(() => {}, { signal, schemaVersion: 3 }), { reason: "wire_access_unavailable" });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const events = [];
    const pending = app.api.searchEvents(event => {
        events.push(event);
        app.api.suspendAccess();
    }, { signal, schemaVersion: 3 });
    const rejected = assert.rejects(pending, { reason: "wire_access_stale" });
    await tick();
    stream.enqueue(new TextEncoder().encode('{"event":"first"}\n{"event":"retired"}\n'));
    await rejected;
    assert.deepEqual(events, [{ event: "first" }]);
    assert.equal(app.requests.filter(request => request.path === "/api/search/events").length, 1);
});

test("the dispatch guard runs after request preparation and never queues a refused call for readiness", async t => {
    const app = watched(t);
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    await assert.rejects(app.api("/api/export", { toJSON() {
        app.api.suspendAccess();
        return { previewId: "retired", confirmed: true };
    } }), { reason: "wire_access_unavailable", code: "request_rejected" });
    app.api.startAccess();
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.equal(app.requests.filter(request => request.path === "/api/export").length, 0);
});

test("strict renewal rejects runtime disagreement and enforced downgrade without installing private authority", async t => {
    for (const invalid of [
        { capability: "b".repeat(64), runtimeId: "00000000-0000-4000-8000-000000000002", accessBootstrap: bootstrap },
        { capability: "b".repeat(64), runtimeId, accessBootstrap: unbound },
        { capability: "b".repeat(64), runtimeId: "00000000-0000-4000-8000-000000000002",
            accessBootstrap: { ...unbound, runtimeId: "00000000-0000-4000-8000-000000000002" } },
        { capability: "b".repeat(64), runtimeId, accessBootstrap: { ...bootstrap, freshnessMs: 5001 } },
        { capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap, extra: true },
    ]) {
        const app = watched(t, path => Promise.resolve(Response.json(path === "/api/session" ? invalid : { code: "session_expired" },
            path === "/api/session" ? {} : { status: 403 })));
        await app.respond(seed({ retained: true, wire: "signed-in" }));
        await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_stale" });
        assert.equal(app.api.publicationToken(), null);
        assert.equal(app.requests.filter(request => request.path === "/api/snapshot").length, 1);
        app.api.suspendAccess();
    }
});

test("a revoked read retires other held reads before the next watch, including retained old generation", async t => {
    const held = Promise.withResolvers();
    const app = watched(t, path => path === "/api/snapshot" ? held.promise
        : Promise.resolve(Response.json({ code: "wire_access_revoked" }, { status: 403 })));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const token = app.api.publicationToken(), pending = app.api("/api/snapshot", {});
    const rejected = assert.rejects(pending, { reason: "wire_access_stale" });
    await assert.rejects(app.api("/api/state"), { reason: "wire_access_stale" });
    assert.equal(app.api.isCurrent(token), false);
    held.resolve(Response.json({ private: "old" }, { headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "0" } }));
    await rejected;
    await tick();
    await app.respond(seed({ authorizationRevision: 1, retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken(), null, "an explicitly revoked readable generation cannot be resurrected");
});

test("a replacement runtime needs its own fresh seed even when its numeric generation is identical", async t => {
    const replacement = "00000000-0000-4000-8000-000000000002";
    const app = watched(t, path => Promise.resolve(path === "/api/session"
        ? Response.json({ capability: "b".repeat(64), runtimeId: replacement, accessBootstrap: { ...bootstrap, runtimeId: replacement } })
        : Response.json({ code: "session_expired" }, { status: 403 })));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.publicationToken();
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_stale" });
    await tick();
    assert.equal(app.api.publicationToken(), null);
    await app.respond(seed({ runtimeId: replacement, retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken().runtimeId, replacement);
    assert.equal(app.api.isCurrent(original), false);
});

test("private response stamps and decreasing control counters fail closed before private decoding", async t => {
    let decoded = false;
    const app = watched(t, () => Promise.resolve({ ok: true, status: 200,
        headers: new Headers({ "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "999" }),
        json: async () => { decoded = true; return { private: "wrong authority" }; } }));
    await app.respond(seed({ authorizationRevision: 5, retained: true, wire: "signed-in" }));
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_stale" });
    assert.equal(decoded, false);
    await tick();
    await app.respond(seed({ authorizationRevision: 4, retained: true, wire: "signed-in" }));
    assert.equal(app.api.publicationToken(), null);
});

test("validated current mode changes with a new runtime, never with an old bootstrap assumption", async t => {
    const replacement = "00000000-0000-4000-8000-000000000003", pending = Promise.withResolvers();
    t.mock.method(globalThis, "fetch", async path => {
        if (path === "/api/session") return Response.json({ capability: "b".repeat(64), runtimeId: replacement,
            accessBootstrap: { ...bootstrap, runtimeId: replacement } });
        if (path === "/api/access/watch") return pending.promise;
        return Response.json({ code: "session_expired" }, { status: 403 });
    });
    let observed;
    const api = createBoardTransport(capability, () => { observed = api.accessState().mode; }, unbound);
    t.after(() => { api.suspendAccess(); pending.resolve(Response.json(seed())); });
    const original = api.publicationToken();
    api.startAccess();
    await assert.rejects(api("/api/state"), { reason: "wire_access_stale" });
    assert.equal(observed, "enforced");
    assert.equal(api.accessState().mode, "enforced");
    assert.equal(api.isCurrent(original), false);
    assert.equal(api.publicationToken(), null);
});

test("a consumer clearance failure keeps publication closed rather than admitting a later ready state", async t => {
    const errors = [];
    t.mock.method(console, "error", (...values) => errors.push(values));
    const app = watched(t);
    let fail = false;
    app.api.subscribeAccess(change => {
        if (fail && !change.readable) { fail = false; throw new Error("Synthetic clearance failure"); }
    });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    fail = true;
    await app.respond(seed({ authorizationRevision: 1, generation: 1 }));
    assert.equal(app.api.accessState().reason, "clearance-failed");
    assert.equal(app.api.publicationToken(), null);
    const watches = app.watches.length;
    app.api.startAccess();
    await tick();
    assert.equal(app.watches.length, watches);
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_unavailable" });
    assert.equal(errors.length, 1);
});

test("original control ownership survives sign-out but cannot dispatch a receipt or replay a command under a new capability", async t => {
    const command = Promise.withResolvers();
    const app = watched(t, path => {
        if (path === "/api/access/command") return command.promise;
        if (path === "/api/session") return Promise.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap }));
        return Promise.resolve(Response.json({ operationId: "original", phase: "complete" }));
    });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const original = app.api.controlToken();
    const sent = app.api("/api/access/command", { operationId: "original", action: "wire-sign-out" }, { controlToken: original });
    const unknown = assert.rejects(sent, { code: "request_outcome_unknown", outcome: "unknown", reason: "wire_control_stale" });
    await app.respond(seed({ authorizationRevision: 1, generation: 1 }));
    assert.equal(app.api.publicationToken(), null);
    assert.equal(app.api.isControlCurrent(original), true);
    assert.equal((await app.api("/api/access/receipt", { operationId: "original" }, { controlToken: original })).phase, "complete");
    app.watches.at(-1).resolve(Response.json({ code: "session_expired" }, { status: 403 }));
    await tick();
    assert.equal(app.api.isControlCurrent(original), false);
    const before = app.requests.length;
    await assert.rejects(app.api("/api/access/receipt", { operationId: "original" }, { controlToken: original }),
        { code: "request_rejected", reason: "wire_control_stale" });
    assert.equal(app.requests.length, before);
    command.resolve(Response.json({ operationId: "original", phase: "complete" }));
    await unknown;
    assert.equal(app.requests.filter(request => request.path === "/api/access/command").length, 1);
});

test("explicit unbound renewal retains legacy publication lifetime but replaces runtime metadata and control ownership", async t => {
    const replacement = "00000000-0000-4000-8000-000000000004";
    t.mock.method(globalThis, "fetch", async (path, options) => {
        if (path === "/api/session") return Response.json({ capability: "b".repeat(64), runtimeId: replacement,
            accessBootstrap: { ...unbound, runtimeId: replacement } });
        return options.headers["X-Board-Capability"] === capability
            ? Response.json({ code: "session_expired" }, { status: 403 }) : Response.json({ current: true });
    });
    const api = createBoardTransport(capability, () => {}, unbound);
    const display = api.publicationToken(), owner = api.controlToken();
    assert.deepEqual(await api("/api/snapshot", {}), { current: true });
    assert.equal(api.isCurrent(display), true);
    assert.deepEqual(Object.keys(display), [], "legacy lifetime carries no stale runtime metadata");
    assert.equal(api.accessState().runtimeId, replacement);
    assert.equal(api.isControlCurrent(owner), false);
});

test("a visibility wake during renewal cannot attach a watch to the retired capability", async t => {
    const renewed = Promise.withResolvers();
    const app = watched(t, path => {
        assert.equal(path, "/api/session");
        return renewed.promise;
    });
    t.after(() => renewed.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap })));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    app.watches.at(-1).resolve(Response.json({ code: "session_expired" }, { status: 403 }));
    await tick();
    const count = app.watches.length;
    app.api.startAccess();
    assert.equal(app.watches.length, count, "renewal owns the connection until its descriptor is validated");
    renewed.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap }));
    await tick();
    assert.equal(app.watches.length, count + 1);
    assert.equal(app.watches.at(-1).options.headers["X-Board-Capability"], "b".repeat(64));
    assert.equal(app.watches.at(-1).input.after, null);
});

test("a closing or reloading page doesn't open a replacement connection when the browser cancels its watch", async t => {
    const pagehide = [];
    globalThis.addEventListener = (type, listener) => { if (type === "pagehide") pagehide.push(listener); };
    t.after(() => { delete globalThis.addEventListener; });
    const app = watched(t, path => path === "/api/session"
        ? Promise.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap }))
        : Promise.resolve(Response.json({})));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    for (const listener of pagehide) listener({ persisted: false });
    app.watches.at(-1).reject(new TypeError("Failed to fetch"));
    await tick(); await tick();
    assert.deepEqual(app.requests.filter(request => request.path === "/api/session"), []);
});

test("failed renewal initiated by a private read recovers the watch without replaying that read", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let renewals = 0;
    const app = watched(t, path => {
        if (path === "/api/session") return ++renewals === 1
            ? Promise.reject(new TypeError("Synthetic connection loss"))
            : Promise.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: bootstrap }));
        return Promise.resolve(Response.json({ code: "session_expired" }, { status: 403 }));
    });
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    await assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_stale" });
    assert.equal(app.api.publicationToken(), null);
    t.mock.timers.tick(1000);
    await tick();
    assert.equal(renewals, 2);
    assert.equal(app.watches.at(-1).options.headers["X-Board-Capability"], "b".repeat(64));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    assert.ok(app.api.publicationToken());
    assert.equal(app.requests.filter(request => request.path === "/api/snapshot").length, 1);
});

test("a retained generation replacement clears first, then allows new reads without inventing WIRE sign-out", async t => {
    const held = Promise.withResolvers();
    let reads = 0;
    const app = watched(t, () => ++reads === 1 ? held.promise
        : Promise.resolve(Response.json({ current: true }, { headers: { "X-Wire-Runtime": runtimeId, "X-Wire-Generation": "1" } })));
    await app.respond(seed({ retained: true, wire: "signed-in" }));
    const previous = app.api.publicationToken();
    const retired = assert.rejects(app.api("/api/snapshot", {}), { reason: "wire_access_stale" });
    await app.respond(seed({ authorizationRevision: 1, generation: 1, retained: true, wire: "signed-in" }));
    assert.deepEqual(app.events.slice(-2).map(event => [event.readable, event.reason]),
        [[false, "generation-changed"], [true, "ready"]]);
    assert.equal(app.api.isCurrent(previous), false);
    assert.equal(app.api.accessState().state.wire, "signed-in");
    held.resolve(Response.json({ old: true }));
    await retired;
    assert.deepEqual(await app.api("/api/snapshot", {}), { current: true });
    assert.equal(reads, 2);
    assert.equal(app.requests.filter(request => request.path === "/api/access/command").length, 0);
});

test("an explicit expired-connection refusal stays not replayed whether or not the renewal succeeds", async t => {
    for (const [mode, renews] of [["enforced", false], ["enforced", true], ["unbound", false], ["unbound", true]]) {
        const sent = [];
        const respond = path => {
            if (path === "/api/session") return renews
                ? Promise.resolve(Response.json({ capability: "b".repeat(64), runtimeId, accessBootstrap: mode === "enforced" ? bootstrap : unbound }))
                : Promise.reject(new TypeError("Synthetic renewal loss"));
            sent.push(path);
            return Promise.resolve(Response.json({ code: "session_expired", error: "Local panel connection expired. No action was replayed." }, { status: 403 }));
        };
        let api;
        if (mode === "enforced") {
            const app = watched(t, respond);
            await app.respond(seed({ retained: true, wire: "signed-in" }));
            api = app.api;
        } else {
            t.mock.method(globalThis, "fetch", respond);
            api = createBoardTransport(capability, () => {}, unbound);
        }
        await assert.rejects(api("/api/collection/now", {}), error => {
            assert.equal(error.code, "request_rejected", `${mode}, renewal ${renews ? "succeeded" : "failed"}`);
            assert.equal(error.outcome, undefined);
            assert.match(error.message, /This action was not replayed\./);
            if (!renews) assert.match(error.message, /could not renew the connection/);
            return true;
        });
        assert.deepEqual(sent, ["/api/collection/now"]);
        api.suspendAccess();
        t.mock.restoreAll();
    }
});
