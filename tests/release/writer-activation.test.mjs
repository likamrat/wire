import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createUpdateBridge } from "../../lib/update-bridge.mjs";

const build = "1".repeat(40), entry = "/assets/client/browser-abcd1234.js";
function owner(t, responses) {
    let reads = 0;
    const channel = Object.assign(new EventEmitter(), {
        connected: true, env: { WIRE_UPDATE_LAUNCHER: "1", WIRE_UPDATE_BUILD: build },
        send(message) {
            assert.deepEqual(message.request, { action: "status", writerRuntime: "fixture-runtime" });
            const response = responses[reads++];
            assert.ok(response);
            queueMicrotask(() => channel.emit("message", { type: "wire-update-response", id: message.id, ...response }));
        },
    });
    const bridge = createUpdateBridge({ channel });
    t.after(() => bridge.close());
    return { wait: () => bridge.waitForWriterActivation("fixture-runtime", entry), reads: () => reads, channel };
}
const status = fields => ({ value: { supported: true, installed: build, clientEntry: entry, candidate: null, phase: "current", ...fields } });

test("a managed writer waits for the owning fork beyond health and restarting, without replaying work", async t => {
    const old = owner(t, [
        { error: "The requesting WIRE runtime is no longer active." },
        status({ phase: "restarting" }),
        status({}),
    ]);
    await Promise.all([old.wait(), old.wait()]);
    assert.equal(old.reads(), 3);
    await old.wait();
    assert.equal(old.reads(), 3, "The proof belongs to this fork, not a wall-clock lease.");
    old.channel.connected = false;
    old.channel.emit("disconnect");
    await assert.rejects(old.wait(), /did not confirm/);
});

test("a transition receipt overrides legacy status, and a different fork or malformed receipt cannot admit a writer", async t => {
    const current = owner(t, [status({ writerSettledV1: false }), status({ writerSettledV1: true })]);
    await current.wait();
    assert.equal(current.reads(), 2);
    for (const fields of [
        { writerSettledV1: 1 }, { installed: "2".repeat(40) }, { clientEntry: null }, { candidate: build },
    ]) await assert.rejects(owner(t, [status(fields)]).wait(), /did not confirm/);
});
