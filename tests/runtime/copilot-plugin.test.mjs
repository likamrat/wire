import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { probeWire } from "../../plugin/com.github.copilot/extensions/wire/wire-runtime.mjs";
import { createWaitingPage } from "../../plugin/com.github.copilot/extensions/wire/waiting-page.mjs";

async function listen(handler) {
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

const json = body => (req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); };

test("the plugin accepts only a compatible WIRE runtime", async () => {
    const wire = await listen(json({ service: "workiq-evidence", protocol: 1, runtimeId: "r-1", build: "abc" }));
    const other = await listen(json({ service: "something-else", protocol: 1, runtimeId: "r-2" }));
    const newer = await listen(json({ service: "workiq-evidence", protocol: 2, runtimeId: "r-3" }));
    try {
        assert.deepEqual(await probeWire(wire.origin), { origin: wire.origin, runtimeId: "r-1", build: "abc" });
        assert.equal(await probeWire(other.origin), null);
        assert.equal(await probeWire(newer.origin), null);
    } finally {
        await Promise.all([wire.close(), other.close(), newer.close()]);
    }
    assert.equal(await probeWire(wire.origin), null, "a stopped WIRE is reported as missing, not an error");
});

test("the waiting page hands over to WIRE once it answers", async () => {
    let wire = null;
    const waiting = createWaitingPage(async () => wire);
    try {
        const url = await waiting.url();
        assert.equal(url, await waiting.url(), "panels opened while WIRE is stopped share one page");
        assert.match(await (await fetch(url)).text(), /WIRE isn't running/);
        assert.deepEqual(await (await fetch(new URL("/ready", url))).json(), { url: null });
        wire = { origin: "http://127.0.0.1:4999" };
        assert.deepEqual(await (await fetch(new URL("/ready", url))).json(), { url: "http://127.0.0.1:4999/" });
    } finally {
        await waiting.close();
    }
});
