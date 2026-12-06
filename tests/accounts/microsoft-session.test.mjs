import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createMicrosoftSession, MicrosoftSessionError } from "../../lib/microsoft-session.mjs";
import { sessionStorage } from "../../lib/microsoft-session-state.mjs";
import { atomicJson } from "../../lib/collector-io.mjs";
import { REPLACE_RETRY_DELAYS_MS } from "../../lib/store.mjs";

const PANEL_A = "synthetic-panel-owner-a", PANEL_B = "synthetic-panel-owner-b";
const authorizeSynthetic = () => true;
const deferred = () => Promise.withResolvers();
const code = expected => error => error instanceof MicrosoftSessionError && error.code === expected;

async function fixture(t, options = {}) {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "wire-ms-lifecycle-"));
    const context = { dataDir };
    const instances = [];
    const settings = { paused: false, windowDays: 14 };
    const config = { collection: settings, ...options };
    async function open(extra = {}) {
        const instance = await createMicrosoftSession(context, { ...config, ...extra });
        instances.push(instance);
        return instance;
    }
    t.after(async () => {
        for (const instance of instances.reverse()) {
            try { await instance.close(); }
            catch (error) { assert.ok(["cleanup-failed", "storage-failed", "authorization-listener-failed"].includes(error.code)); }
        }
        await rm(dataDir, { recursive: true, force: true });
    });
    const session = await open();
    return { context, session, open, file: path.join(dataDir, "microsoft-session", "session.json") };
}

async function operation(session, action, extra = {}) {
    return { action, operationId: randomUUID(), generation: (await session.status()).generation, ...extra };
}
async function act(session, action, extra) { return session.command(PANEL_A, await operation(session, action, extra), authorizeSynthetic); }
async function signIn(session) { return act(session, "wire-sign-in"); }

function lockRenamesTo(t, target) {
    const lock = { remaining: 0, refused: 0 }, rename = fs.rename;
    const hook = t.mock.method(fs, "rename", async (from, to) => {
        if (to === target && lock.remaining > 0) {
            lock.remaining--; lock.refused++;
            throw Object.assign(new Error("Synthetic Windows file lock"), { code: "EPERM", syscall: "rename" });
        }
        return rename(from, to);
    });
    syncBuiltinESMExports();
    t.after(() => { hook.mock.restore(); syncBuiltinESMExports(); });
    return lock;
}

test("a sign-in save that meets a brief file lock succeeds, and a lasting one fails once without blocking a later sign-in", async t => {
    const { session, file } = await fixture(t);
    const lock = lockRenamesTo(t, file);
    lock.remaining = 2;
    await signIn(session);
    assert.equal(lock.refused, 2);
    assert.equal(JSON.parse(await readFile(file, "utf8")).wire, "signed-in");
    await act(session, "wire-sign-out");
    const saved = await readFile(file, "utf8");
    lock.remaining = Infinity; lock.refused = 0;
    await assert.rejects(signIn(session), code("storage-failed"));
    assert.equal(lock.refused, 1 + REPLACE_RETRY_DELAYS_MS.length, "Retries are bounded");
    assert.equal(await readFile(file, "utf8"), saved);
    const failed = await session.status();
    assert.equal(failed.wire, "signed-out");
    assert.equal(failed.authorization.retained, false);
    lock.remaining = 0;
    await signIn(session);
    assert.equal((await session.status()).wire, "signed-in");
    assert.deepEqual((await readdir(path.dirname(file))).filter(name => name.endsWith(".tmp")), []);
});

test("a retried replacement checks its publication guard again before every attempt", async t => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "wire-replace-guard-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, "value.json");
    await writeFile(file, '{"saved":1}');
    const lock = lockRenamesTo(t, file);
    lock.remaining = 1;
    await assert.rejects(atomicJson(file, { saved: 2 }, { assertCurrent() {
        if (lock.refused) throw new Error("Synthetic revoked authority");
    } }), /Synthetic revoked authority/);
    assert.equal(lock.refused, 1);
    assert.equal(await readFile(file, "utf8"), '{"saved":1}');
    assert.deepEqual(await readdir(directory), ["value.json"]);
});

test("corrupt and null persisted state are errors, never signed-in/empty success-shaped defaults", async t => {
    const { session, file, open } = await fixture(t);
    await session.close();
    for (const text of ["null", "{broken", '{"version":99}', '{"token":"SYNTHETIC_SECRET"}']) {
        await writeFile(file, text);
        await assert.rejects(open(), code("state-invalid"));
        assert.equal(await readFile(file, "utf8"), text);
    }
});

test("receipt capacity fails closed rather than evicting no-replay history", async t => {
    const { session: initial, context, file, open } = await fixture(t);
    await signIn(initial);
    await initial.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    const original = saved.receipts[0];
    saved.receipts = Array.from({ length: 1024 }, () => ({ ...original, operationId: randomUUID() }));
    await writeFile(file, JSON.stringify(saved));
    const fresh = await open();
    await assert.rejects(act(fresh, "wire-sign-in"), code("receipt-limit"));
    assert.equal((await fresh.status()).wire, "signed-out");
    assert.equal((await fresh.status()).authorization.retained, false);
    assert.equal(JSON.parse(await readFile(file, "utf8")).wire, "signed-out");
    assert.equal(JSON.parse(await readFile(file, "utf8")).receipts.length, 1024);
    assert.equal(await sessionStorage(context).read().then(state => state.receipts.length), 1024);
});

test("admit holds the state queue through awaited publication; queued sign-out wins over later stale admission", async t => {
    const { session, file } = await fixture(t);
    await signIn(session);
    const value = await session.lease("retained");
    const signout = await operation(session, "wire-sign-out");
    const entered = deferred(), finish = deferred(), events = [];
    const unsubscribe = session.subscribeAuthorizationChange(event => events.push(event));
    const initialEvents = events.length;
    let staleRan = false;
    const admitted = session.admit(value, async () => {
        entered.resolve();
        await finish.promise;
        assert.equal(events.length, initialEvents);
        assert.equal(JSON.parse(await readFile(file, "utf8")).wire, "signed-in");
        return "published-before-sign-out";
    });
    await entered.promise;
    const signedOut = session.command(PANEL_A, signout, authorizeSynthetic);
    const stale = assert.rejects(session.admit(value, () => { staleRan = true; }), code("lease-invalid"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(events.length, initialEvents);
    assert.equal(JSON.parse(await readFile(file, "utf8")).wire, "signed-in");
    finish.resolve();
    assert.equal(await admitted, "published-before-sign-out");
    assert.equal((await signedOut).outcome, "completed");
    await stale;
    assert.equal(staleRan, false);
    assert.equal(events.at(-1).retained, false);
    assert.ok(events.at(-1).generation > value.generation);
    unsubscribe();
});

test("failed or reentrant admission is explicit, sanitized, never replayed and does not poison later queue work", async t => {
    const { session } = await fixture(t);
    await signIn(session);
    const value = await session.lease("retained");
    const signout = await operation(session, "wire-sign-out");
    let calls = 0;
    await assert.rejects(session.admit(value, async () => {
        calls++;
        throw new Error("SYNTHETIC_SECRET callback");
    }), error => code("admission-failed")(error) && !error.message.includes("SYNTHETIC_SECRET"));
    for (const work of [
        () => session.status(),
        () => session.command(PANEL_A, signout, authorizeSynthetic),
        () => session.receipt(PANEL_A, signout.operationId),
        () => session.admit(value, () => undefined),
        () => session.updateCollection({ paused: true, windowDays: 14 }),
        () => session.close(),
        () => session.subscribeAuthorizationChange(() => undefined),
        async () => { await Promise.resolve(); return session.lease("retained"); },
    ]) await assert.rejects(session.admit(value, work), code("reentrant-call"));
    await assert.rejects(session.admit(value, null), code("invalid-request"));
    assert.equal(calls, 1);
    assert.equal(await session.admit(value, () => "usable"), "usable");
    assert.equal((await session.command(PANEL_A, signout, authorizeSynthetic)).outcome, "completed");
});

test("subscriptions synchronously seed and invalidate no-private authorization before publication, with Pause retained semantics", async t => {
    const { session } = await fixture(t);
    const events = [], controller = new AbortController();
    const unsubscribe = session.subscribeAuthorizationChange(event => { events.push(event); });
    assert.deepEqual(events, [{
        revision: 0, generation: 0, wire: "signed-out", collection: "enabled",
        retained: false, githubAcquisition: false,
    }]);
    await signIn(session);
    const retained = await session.lease("retained");
    const acquisition = await session.lease("github-acquisition");
    session.subscribeAuthorizationChange(event => {
        if (event.generation !== retained.generation || !event.retained) controller.abort();
    });
    await session.updateCollection({ paused: true, windowDays: 30 });
    assert.equal(events.at(-1).retained, true);
    assert.equal(events.at(-1).githubAcquisition, false);
    assert.equal(events.at(-1).generation, retained.generation);
    assert.equal(controller.signal.aborted, false);
    assert.equal(await session.admit(retained, () => "retained-publication"), "retained-publication");
    await assert.rejects(session.admit(acquisition, () => assert.fail("Paused acquisition")), code("lease-invalid"));
    await session.updateCollection({ paused: false, windowDays: 30 });
    assert.equal(events.at(-1).githubAcquisition, true);
    await act(session, "wire-sign-out");
    assert.equal(controller.signal.aborted, true);
    await assert.rejects(session.admit(retained, () => assert.fail("Signed-out publication")), code("lease-invalid"));
    for (const event of events) {
        assert.deepEqual(Object.keys(event).sort(), ["collection", "generation", "githubAcquisition", "retained", "revision", "wire"]);
        assert.ok(Object.isFrozen(event));
    }
    for (let i = 1; i < events.length; i++) assert.ok(events[i].revision > events[i - 1].revision);
    const before = events.length;
    assert.equal(unsubscribe(), true);
    assert.equal(unsubscribe(), false);
    await signIn(session);
    await session.close();
    assert.equal(events.length, before);
});

test("storage poisoning notifies before queued publication and close notifies before releasing authority", async t => {
    const { session: initial, context, open } = await fixture(t);
    await initial.close();
    const underlying = sessionStorage(context);
    let failing = false;
    const session = await open({ storage: { ...underlying, write: async value => {
        if (failing) throw new Error("SYNTHETIC_SECRET");
        await underlying.write(value);
    } } });
    await signIn(session);
    const value = await session.lease("retained");
    let last;
    session.subscribeAuthorizationChange(event => { last = event; });
    failing = true;
    const signout = session.command(PANEL_A, await operation(session, "wire-sign-out"), authorizeSynthetic);
    const stale = assert.rejects(session.admit(value, () => assert.fail("Poisoned publication")), code("storage-failed"));
    await assert.rejects(signout, code("storage-failed"));
    await stale;
    assert.equal(last.retained, false);
    assert.equal(last.githubAcquisition, false);
    const before = last.revision;
    await assert.rejects(session.close(), code("storage-failed"));
    assert.ok(last.revision > before);
    assert.equal(last.retained, false);
});

test("subscriber failures notify remaining consumers of poisoned authorization and surface only a fixed error", async t => {
    const { session } = await fixture(t);
    await signIn(session);
    const value = await session.lease("retained");
    let fail = false, last;
    const first = session.subscribeAuthorizationChange(() => {
        if (fail) throw new Error("SYNTHETIC_SECRET observer");
    });
    session.subscribeAuthorizationChange(event => { last = event; });
    fail = true;
    await assert.rejects(session.updateCollection({ paused: true, windowDays: 14 }), error =>
        code("authorization-listener-failed")(error) && !error.message.includes("SYNTHETIC_SECRET"));
    assert.equal(last.retained, false);
    assert.equal(last.githubAcquisition, false);
    await assert.rejects(session.admit(value, () => assert.fail("Failed invalidation publication")), code("authorization-listener-failed"));
    first();
});

test("async/reentrant subscription registration is refused without disturbing existing authorization", async t => {
    const { session } = await fixture(t);
    await signIn(session);
    assert.throws(() => session.subscribeAuthorizationChange(async () => { throw new Error("SYNTHETIC_SECRET"); }), code("authorization-listener-failed"));
    assert.throws(() => session.subscribeAuthorizationChange(() => session.status()), code("authorization-listener-failed"));
    assert.throws(() => session.subscribeAuthorizationChange(null), code("invalid-request"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await session.status()).authorization.retained, true);
});

test("receipts persist backend ownership and reject different owners before and after restart without exposing owner material", async t => {
    const { session, file, open } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    const result = await session.command(PANEL_A, input, authorizeSynthetic);
    assert.deepEqual(await session.command(PANEL_A, input, authorizeSynthetic), result);
    assert.deepEqual(await session.receipt(PANEL_A, input.operationId), result);
    await assert.rejects(session.command(PANEL_B, input, authorizeSynthetic), error => code("operation-owner")(error) && error.status === 403);
    await assert.rejects(session.receipt(PANEL_B, input.operationId), code("operation-owner"));
    await assert.rejects(session.command(PANEL_B, { ...input, action: "wire-sign-out" }, authorizeSynthetic), code("operation-owner"));
    await session.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    const expectedOwner = createHash("sha256").update(JSON.stringify(PANEL_A)).digest("hex");
    const entry = saved.receipts.find(row => row.operationId === input.operationId);
    assert.equal(entry.ownerHash, expectedOwner);
    assert.equal(entry.fingerprint, createHash("sha256").update(JSON.stringify({ ownerHash: expectedOwner, ...input })).digest("hex"));
    assert.doesNotMatch(JSON.stringify(result) + await readFile(file, "utf8"), new RegExp(PANEL_A));
    assert.ok(!Object.hasOwn(result, "ownerHash"));
    assert.ok(!Object.hasOwn(result, "fingerprint"));
    const fresh = await open();
    assert.deepEqual(await fresh.command(PANEL_A, input, authorizeSynthetic), result);
    assert.deepEqual(await fresh.receipt(PANEL_A, input.operationId), result);
    await assert.rejects(fresh.command(PANEL_B, input, authorizeSynthetic), code("operation-owner"));
    await assert.rejects(fresh.receipt(PANEL_B, input.operationId), code("operation-owner"));
});

test("legacy ownerless receipts are preserved but never adopted for lookup or replay by any panel", async t => {
    const { session, file, open } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    await session.command(PANEL_A, input, authorizeSynthetic);
    await session.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    const entry = saved.receipts[0];
    delete entry.ownerHash;
    entry.fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    await writeFile(file, JSON.stringify(saved));
    const fresh = await open();
    for (const owner of [PANEL_A, PANEL_B]) {
        await assert.rejects(fresh.command(owner, input, authorizeSynthetic), code("operation-owner"));
        await assert.rejects(fresh.receipt(owner, input.operationId), code("operation-owner"));
    }
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).receipts[0], entry);
    await act(fresh, "wire-sign-out");
    const after = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(after.receipts[0], entry);
    assert.ok(after.receipts[1].ownerHash);
});

test("restart marks an ownerless interrupted receipt ambiguous without assigning a new owner", async t => {
    const { session, file, open } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    await session.command(PANEL_A, input, authorizeSynthetic);
    await session.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    const entry = saved.receipts[0];
    delete entry.ownerHash;
    entry.outcome = "pending";
    await writeFile(file, JSON.stringify(saved));
    const fresh = await open();
    await assert.rejects(fresh.receipt(PANEL_A, input.operationId), code("operation-owner"));
    await assert.rejects(fresh.command(PANEL_A, input, authorizeSynthetic), code("operation-owner"));
    const recovered = JSON.parse(await readFile(file, "utf8")).receipts[0];
    assert.equal(recovered.outcome, "ambiguous");
    assert.equal(recovered.reason, "restart-required");
    assert.equal(recovered.fingerprint, entry.fingerprint);
    assert.ok(!Object.hasOwn(recovered, "ownerHash"));
});

test("malformed persisted owner hashes are rejected instead of becoming adoptable legacy receipts", async t => {
    const { session, file, open } = await fixture(t);
    await signIn(session);
    await session.close();
    const saved = JSON.parse(await readFile(file, "utf8"));
    for (const invalid of [null, "", "not-a-hash", [], "a".repeat(63)]) {
        saved.receipts[0].ownerHash = invalid;
        await writeFile(file, JSON.stringify(saved));
        await assert.rejects(open(), code("state-invalid"));
    }
});

test("missing/invalid backend owners and frontend owner fields are rejected without creating receipts", async t => {
    const { session, file } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    for (const owner of [undefined, null, {}, "", "short", "x".repeat(257), "owner-with-?arbitrary"]) {
        await assert.rejects(session.command(owner, input, authorizeSynthetic), code("invalid-request"));
        await assert.rejects(session.receipt(owner, input.operationId), code("invalid-request"));
    }
    await assert.rejects(session.command(input), code("invalid-request"));
    await assert.rejects(session.command(PANEL_A, { ...input, owner: PANEL_B }, authorizeSynthetic), code("invalid-request"));
    await assert.rejects(session.command(PANEL_A, { ...input, ownerHash: "b".repeat(64) }, authorizeSynthetic), code("invalid-request"));
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).receipts, []);
});

for (const invalidation of ["released", "expired"]) {
    test(`a capability ${invalidation} while the request body is pending cannot sign in WIRE`, async t => {
        const { session, file } = await fixture(t);
        const input = await operation(session, "wire-sign-in");
        const body = deferred();
        let now = 100, released = false, checks = 0;
        const authorize = () => { checks++; return !released && now < 200; };
        assert.equal(authorize(), true, "Earlier request check is not command admission.");
        const request = body.promise.then(() => session.command(PANEL_A, input, authorize));
        const rejected = assert.rejects(request, error => code("command-unauthorized")(error) && error.status === 403);
        if (invalidation === "released") released = true;
        else now = 200;
        body.resolve();
        await rejected;
        assert.equal(checks, 2);
        assert.equal((await session.status()).wire, "signed-out");
        assert.equal(await session.receipt(PANEL_A, input.operationId), null);
        assert.deepEqual(JSON.parse(await readFile(file, "utf8")).receipts, []);
    });

    test(`a capability ${invalidation} while sign-in is queued is checked inside the serialized command admission`, async t => {
        const { session: initial, context, open, file } = await fixture(t);
        await initial.close();
        const underlying = sessionStorage(context);
        const writing = deferred(), finishWrite = deferred();
        let blockSignout = false, now = 100, released = false, checks = 0;
        const session = await open({ storage: { ...underlying, write: async value => {
            if (blockSignout && value.wire === "signed-out") {
                writing.resolve();
                await finishWrite.promise;
            }
            await underlying.write(value);
        } } });
        await signIn(session);
        const signout = await operation(session, "wire-sign-out");
        const signin = { action: "wire-sign-in", operationId: randomUUID(), generation: signout.generation + 1 };
        blockSignout = true;
        const signedOut = session.command(PANEL_A, signout, authorizeSynthetic);
        await writing.promise;
        const queued = session.command(PANEL_A, signin, () => { checks++; return !released && now < 200; });
        const rejected = assert.rejects(queued, code("command-unauthorized"));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(checks, 0, "Admission guard cannot run ahead of the lifecycle queue.");
        if (invalidation === "released") released = true;
        else now = 200;
        finishWrite.resolve();
        assert.equal((await signedOut).outcome, "completed");
        await rejected;
        assert.equal(checks, 1);
        assert.equal((await session.status()).wire, "signed-out");
        assert.equal(await session.receipt(PANEL_A, signin.operationId), null);
        assert.equal(JSON.parse(await readFile(file, "utf8")).wire, "signed-out");
    });
}

test("command admission fails closed for missing, false, non-boolean, throwing, async and reentrant guards", async t => {
    const { session, file } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    const before = await readFile(file, "utf8");
    for (const authorize of [
        undefined, null, true, () => false, () => undefined, () => 1, () => ({}),
        () => { throw new Error("SYNTHETIC_SECRET guard"); },
        async () => true,
        async () => { throw new Error("SYNTHETIC_SECRET async guard"); },
        () => session.status(),
        () => session.close(),
    ]) {
        await assert.rejects(session.command(PANEL_A, input, authorize), error =>
            code("command-unauthorized")(error) && error.status === 403 && !error.message.includes("SYNTHETIC_SECRET"));
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(await readFile(file, "utf8"), before);
    assert.equal((await session.status()).wire, "signed-out");
    assert.equal(await session.receipt(PANEL_A, input.operationId), null);
    assert.equal((await session.command(PANEL_A, input, authorizeSynthetic)).outcome, "completed");
});

test("revoked capabilities cannot use command replay to recover an existing receipt", async t => {
    const { session, file, open } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    const result = await session.command(PANEL_A, input, authorizeSynthetic);
    const before = await readFile(file, "utf8");
    await assert.rejects(session.command(PANEL_A, input, () => false), code("command-unauthorized"));
    assert.equal(await readFile(file, "utf8"), before);
    await session.close();
    const fresh = await open();
    await assert.rejects(fresh.command(PANEL_A, input, () => false), code("command-unauthorized"));
    assert.deepEqual(await fresh.command(PANEL_A, input, authorizeSynthetic), result);
    assert.deepEqual(await fresh.receipt(PANEL_A, input.operationId), result);
});

for (const invalidation of ["released", "expired"]) {
    test(`capability ${invalidation} after command admission preserves the started outcome and durable operation receipt`, async t => {
        const { session: initial, context, open, file } = await fixture(t);
        await initial.close();
        const underlying = sessionStorage(context);
        const writing = deferred(), finishWrite = deferred();
        let released = false, now = 100, checks = 0;
        const session = await open({ storage: { ...underlying, write: async value => {
            if (value.wire === "signed-in") {
                writing.resolve();
                await finishWrite.promise;
            }
            await underlying.write(value);
        } } });
        const input = await operation(session, "wire-sign-in");
        const started = session.command(PANEL_A, input, () => { checks++; return !released && now < 200; });
        await writing.promise;
        assert.equal(checks, 1);
        if (invalidation === "released") released = true;
        else now = 200;
        finishWrite.resolve();
        const receipt = await started;
        assert.equal(receipt.outcome, "completed");
        assert.equal(checks, 1, "An admitted operation is not retroactively made unstarted.");
        assert.equal((await session.status()).wire, "signed-in");
        assert.deepEqual(await session.receipt(PANEL_A, input.operationId), receipt);
        assert.equal(JSON.parse(await readFile(file, "utf8")).receipts.at(-1).operationId, input.operationId);
    });
}

test("the capability callback is backend-only and never enters request fingerprints or receipts", async t => {
    const { session, file } = await fixture(t);
    const input = await operation(session, "wire-sign-in");
    await assert.rejects(session.command(PANEL_A, { ...input, authorize: true }, authorizeSynthetic), code("invalid-request"));
    let calls = 0;
    const receipt = await session.command(PANEL_A, input, () => { calls++; return true; });
    assert.deepEqual(await session.command(PANEL_A, input, () => { calls++; return true; }), receipt);
    assert.equal(calls, 2);
    assert.doesNotMatch(await readFile(file, "utf8"), /authorize|capability|command-admission/);
});

test("authorization events and serialized status expose one coherent wire, collection and revision projection", async t => {
    const { session } = await fixture(t);
    const events = [];
    const unsubscribe = session.subscribeAuthorizationChange(event => { events.push(event); });
    assert.deepEqual(events, [{
        revision: 0, generation: 0, wire: "signed-out", collection: "enabled",
        retained: false, githubAcquisition: false,
    }]);
    async function assertCurrent(expected) {
        const before = events.length;
        const status = await session.status();
        assert.deepEqual(events.at(-1), expected);
        assert.equal(status.authorizationRevision, expected.revision);
        assert.equal(status.generation, expected.generation);
        assert.equal(status.wire, expected.wire);
        assert.equal(status.collection, expected.collection);
        assert.equal(status.authorization.retained, expected.retained);
        assert.equal(status.authorization.githubAcquisition, expected.githubAcquisition);
        assert.deepEqual(await session.status(), status);
        assert.equal(events.length, before, "Reading status must not advance authorization or emit updates.");
    }
    await assertCurrent(events[0]);
    await signIn(session);
    await assertCurrent({
        revision: 1, generation: 1, wire: "signed-in", collection: "enabled",
        retained: true, githubAcquisition: true,
    });
    const retained = await session.lease("retained");
    const changed = session.updateCollection({ paused: true, windowDays: 30 });
    const published = session.admit(retained, () => ({ ...events.at(-1) }));
    await changed;
    const paused = {
        revision: 2, generation: 1, wire: "signed-in", collection: "paused",
        retained: true, githubAcquisition: false,
    };
    assert.deepEqual(await published, paused, "The synchronous event must be complete before later publication.");
    await assertCurrent(paused);
    await session.updateCollection({ paused: false, windowDays: 30 });
    await assertCurrent({
        revision: 3, generation: 1, wire: "signed-in", collection: "enabled",
        retained: true, githubAcquisition: true,
    });
    assert.ok(events.every(Object.isFrozen));
    unsubscribe();
});

test("poisoned authorization retains truthful gate and Pause labels without restoring authority or losing revision coherence", async t => {
    const { session: initial, context, open } = await fixture(t);
    await initial.close();
    const storage = sessionStorage(context);
    let fail = false;
    const session = await open({ storage: { ...storage, write: async value => {
        if (fail) throw new Error("Synthetic storage failure.");
        await storage.write(value);
    } } });
    await signIn(session);
    await session.updateCollection({ paused: true, windowDays: 30 });
    const events = [];
    session.subscribeAuthorizationChange(event => { events.push(event); });
    const readable = events[0];
    fail = true;
    await assert.rejects(act(session, "wire-sign-out"), code("storage-failed"));
    const negative = events.at(-1), status = await session.status();
    assert.equal(negative.wire, "signed-in");
    assert.equal(negative.collection, "paused");
    assert.equal(negative.generation, readable.generation);
    assert.ok(negative.revision > readable.revision);
    assert.equal(negative.retained, false);
    assert.equal(negative.githubAcquisition, false);
    assert.equal(status.authorizationRevision, negative.revision);
    assert.equal(status.wire, negative.wire);
    assert.equal(status.collection, negative.collection);
    assert.equal(status.authorization.retained, false);
    await assert.rejects(signIn(session), code("storage-failed"));
    await assert.rejects(session.close(), code("storage-failed"));
    assert.ok(events.slice(1).every(event => !event.retained));
    assert.equal((await session.status()).authorizationRevision, events.at(-1).revision);
});
