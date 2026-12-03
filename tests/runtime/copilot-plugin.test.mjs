import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { probeWire } from "../../plugin/com.github.copilot/extensions/wire/wire-runtime.mjs";
import { createWaitingPage } from "../../plugin/com.github.copilot/extensions/wire/waiting-page.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { safeView, views } from "../../plugin/com.github.copilot/extensions/wire/wire-views.mjs";
import { createInteropFetch, createWireFetch, isWsl } from "../../plugin/com.github.copilot/extensions/wire/wire-transport.mjs";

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

const BOOKMARK = "interaction-bookmark-v1-0123456789abcdef0123456789abcdef";
const CAPABILITY = "a".repeat(64);
const failedCall = (id, call, startedAt, message) => ({
    row: { scenarioId: id, toolCallId: call, startedAt, tool: "workiq-fetch", endpoint: { path: "/shares/{id}/driveItem", queryShape: [] },
        outcome: "failure", status: 403, workload: "Files", sourceOrigin: "app" },
    call: { toolCallId: call, toolSucceeded: false, failureEvidence: { reason: "error-code-recorded", code: "failure",
        diagnostic: { status: "recorded", code: "failure", message } }, resultEvidence: { statusCode: 403 } },
});

// A WIRE stand-in that records what the plugin asked for.
async function fakeWire({ conflicts = 0 } = {}) {
    const seen = [];
    const a = failedCall("s-1", "c-1", "2026-12-02T10:00:00Z", "No permission to access it.");
    const b = failedCall("s-2", "c-2", "2026-12-03T10:00:00Z", "No permission to access it.");
    const ok = { scenarioId: "s-3", toolCallId: "c-3", startedAt: "2026-12-01T10:00:00Z", tool: "workiq-fetch",
        endpoint: { path: "/shares/{id}/driveItem" }, outcome: "success", status: 200 };
    const scenario = (id, call) => ({ scenarioId: id, interactionBookmark: BOOKMARK, toolCalls: [call],
        userPrompt: { text: "secret prompt", provenance: "human-authored" } });
    const server = await listen(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        seen.push({ url: req.url, body: body ? JSON.parse(body) : null, capability: req.headers["x-board-capability"] });
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/session") return res.end(JSON.stringify({ capability: CAPABILITY }));
        if (req.url === "/api/session/release") return res.end("{}");
        if (conflicts-- > 0) { res.statusCode = 409; return res.end(JSON.stringify({ error: "The report draft source changed." })); }
        res.end(JSON.stringify({
            revision: 7,
            scenarios: [scenario("s-1", a.call), scenario("s-2", b.call), scenario("s-3", { toolCallId: "c-3" })],
            analytics: { unit: "Work IQ tool calls", totals: { total: 3, success: 1, failure: 2, unknown: 0, successRate: { percent: 33.333 } },
                calls: [a.row, b.row, ok] },
        }));
    });
    const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }), now: () => new Date("2026-12-03T12:00:00Z"),
        timeContext: () => ({ timeZone: "UTC", locale: "en-US" }) });
    return { evidence, seen, close: server.close, origin: server.origin };
}

test("WIRE agent tools report WIRE's counts and recorded reasons without prompt text", async () => {
    const wire = await fakeWire();
    try {
        const result = await wire.evidence.findFailures({ days: 7 });
        const read = wire.seen.find(item => item.url === "/api/snapshot");
        assert.deepEqual(read.body.filters, { scope: "history", from: "2026-11-27", to: "2026-12-03" });
        assert.equal(read.capability, CAPABILITY);
        assert.ok(wire.seen.some(item => item.url === "/api/session/release"), "the read session is released");
        assert.equal(result.totals.failed, 2, "totals come from WIRE");
        assert.deepEqual(result.failures.map(call => call.toolCallId), ["c-2", "c-1"], "newest first");
        assert.equal(result.groups.length, 1);
        assert.equal(result.groups[0].count, 2);
        assert.equal(result.groups[0].message, "No permission to access it.");
        assert.equal(result.failures[0].httpStatus, 403);
        assert.equal(result.failures[0].evidenceUrl, `${wire.origin}/request?record=${BOOKMARK}`);
        assert.doesNotMatch(JSON.stringify(result), /secret prompt/);

        const comparison = await wire.evidence.compareCall({ interactionId: "s-2" });
        assert.deepEqual(comparison.sameOperation.outcomes, { failure: 1, success: 1 });
        assert.equal(comparison.sameFailureReason.count, 1);
        assert.doesNotMatch(JSON.stringify(await wire.evidence.getInteraction({ interactionId: "s-1" })), /secret prompt/);
        assert.equal((await wire.evidence.promptText({ interactionId: "s-1" })).prompt.text, "secret prompt");
        await assert.rejects(wire.evidence.getInteraction({ interactionId: "missing" }), { code: "interaction_not_found" });
    } finally {
        await wire.close();
    }
});

test("WIRE agent tools retry a read refused while collection updates", async () => {
    const wire = await fakeWire({ conflicts: 1 });
    try {
        assert.equal((await wire.evidence.findFailures()).totals.failed, 2);
        assert.equal(wire.seen.filter(item => item.url === "/api/snapshot").length, 2);
    } finally {
        await wire.close();
    }
});

test("WIRE agent tools say when WIRE isn't running", async () => {
    const evidence = createWireEvidence({ findWire: async () => null });
    await assert.rejects(evidence.findFailures(), { code: "wire_unavailable" });
    assert.deepEqual(await evidence.status(), { running: false });
});

test("the WIRE agent opens only WIRE pages it could have produced", () => {
    const analyze = views.analyze({ from: "2026-12-01", to: "2026-12-03", outcomes: ["failure"], workloads: ["Mail"], origins: ["app", "cli-wsl"] });
    assert.equal(analyze, "/analyze?from=2026-12-01&to=2026-12-03&origins=app%2Ccli-wsl&service=Mail&result=failure");
    assert.equal(safeView(analyze), analyze);
    assert.equal(safeView(views.request(BOOKMARK)), `/request?record=${BOOKMARK}`);
    for (const unsafe of ["https://example.com/analyze", "//example.com/analyze", "/api/export", "/analyze?token=x", "/request?record=../x",
        "/analyze?from=yesterday", "/analyze#x", "analyze"]) assert.equal(safeView(unsafe), null, unsafe);
});

test("WIRE agent trends are read at the revision WIRE just reported", async () => {
    const wire = await fakeWire();
    try {
        await wire.evidence.trends({ days: 14, measures: ["problems"] });
        const trends = wire.seen.find(item => item.url === "/api/trends");
        assert.equal(trends.body.expectedRevision, 7);
        assert.equal(trends.body.from, "2026-11-20");
        assert.equal(trends.body.to, "2026-12-03");
        await assert.rejects(wire.evidence.trends({ measures: ["made-up"] }), { code: "invalid_measure" });
    } finally {
        await wire.close();
    }
});

test("in WSL the plugin reaches the Windows WIRE through Windows curl when loopback can't connect", async () => {
    assert.equal(isWsl({ platform: "linux", release: "5.15.167.4-microsoft-standard-WSL2", env: {} }), true);
    assert.equal(isWsl({ platform: "win32", release: "10.0", env: {} }), false);
    const calls = [];
    const run = (file, args, options, done) => {
        calls.push({ file, args });
        let input = "";
        setImmediate(() => done(null, `{"ok":true,"echo":${input || "null"}}\n200`));
        return { stdin: { end: value => { input = value; } } };
    };
    const refused = async () => { throw new TypeError("fetch failed"); };
    const wireFetch = createWireFetch({ wsl: true, direct: refused, interop: () => createInteropFetch({ run, curl: "curl.exe" }) });
    const response = await wireFetch("http://127.0.0.1:4000/api/session", { method: "POST", headers: { Origin: "http://127.0.0.1:4000" }, body: "{\"a\":1}" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, echo: { a: 1 } });
    assert.equal(calls[0].file, "curl.exe");
    assert.ok(calls[0].args.includes("Origin: http://127.0.0.1:4000"));
    await assert.rejects(createWireFetch({ wsl: true, direct: refused, interop: () => createInteropFetch({ run, curl: "curl.exe" }) })("https://example.com/"));
});
