import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probeWire } from "../../plugin/com.github.copilot/extensions/wire/wire-runtime.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";
import { askPrompts, createAgentHandoff, validateAsk } from "../../plugin/com.github.copilot/extensions/wire/wire-handoff.mjs";
import { createLauncher } from "../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { safeView, views } from "../../plugin/com.github.copilot/extensions/wire/wire-views.mjs";
import { createCurrentView } from "../../plugin/com.github.copilot/extensions/wire/wire-current-view.mjs";
import { createHiddenCards } from "../../plugin/com.github.copilot/extensions/wire/wire-hidden.mjs";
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

test("the start screen follows WIRE's start and hands over to the requested page", async () => {
    let state = { stage: "starting" }, wire = null;
    const panels = createPanelServer({ status: async () => state, wireUrl: async view => wire && `${wire}${view ?? "/"}` });
    try {
        const url = await panels.panelUrl("/trends?measure=problems", { ready: false });
        assert.equal(new URL(url).origin, new URL(await panels.panelUrl(null, { ready: false })).origin, "panels share one server");
        const page = await (await fetch(url)).text();
        assert.match(page, /Starting WIRE/);
        assert.match(page, /update-mark-light/, "the same mark motion as WIRE's update screen");
        assert.deepEqual(await (await fetch(new URL("/status", url))).json(), { stage: "starting", canInstall: false });
        const early = await fetch(url.replace("/?", "/panel?"), { redirect: "manual" });
        assert.equal(early.status, 303, "the frame waits for WIRE");
        wire = "http://127.0.0.1:4999";
        const framed = await fetch(url.replace("/?", "/panel?"));
        const html = await framed.text();
        assert.match(framed.headers.get("content-security-policy"), /frame-src http:\/\/127\.0\.0\.1:4999/);
        assert.match(html, /"wireUrl":"http:\/\/127\.0\.0\.1:4999\/trends\?measure=problems"/);
        assert.equal((await fetch(new URL("/install?target=windows", url), { method: "POST" })).status, 404, "no setup without an installer");
    } finally {
        await panels.close();
    }
});

test("only the panel's own page can hand a call to the WIRE agent", async () => {
    const asked = [];
    const panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => "http://127.0.0.1:4999/",
        ask: async request => { asked.push(request); return { ok: true }; } });
    try {
        const url = await panels.panelUrl(null, { ready: true });
        const origin = new URL(url).origin;
        const token = /"token":"([a-f0-9]+)"/.exec(await (await fetch(url)).text())[1];
        const post = headers => fetch(new URL("/ask", origin), { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: '{"interactionId":"s-1"}' });
        assert.equal((await post({ Origin: "http://127.0.0.1:4000", "X-Wire-Panel": token })).status, 403, "WIRE itself can't call the relay");
        assert.equal((await post({ Origin: origin })).status, 403, "the page token is required");
        assert.deepEqual(await (await post({ Origin: origin, "X-Wire-Panel": token })).json(), { ok: true });
        assert.deepEqual(asked, [{ interactionId: "s-1" }]);
    } finally {
        await panels.close();
    }
});

test("the WIRE agent receives references, not recorded text, and is selected first", async () => {
    assert.equal(validateAsk({ interactionId: "s 1" }), null);
    assert.equal(validateAsk({ interactionId: "s-1", record: "../x" }), null);
    assert.equal(validateAsk({ interactionId: "s-1", calls: [{ toolCallId: "bad id" }] }), null);
    assert.equal(validateAsk({ interactionId: "s-1", calls: Array.from({ length: 51 }, () => ({})) }), null);
    const ask = validateAsk({ interactionId: "history-a-b", record: BOOKMARK, calls: [
        { toolCallId: "call_1", tool: "workiq-ask", startedAt: "2026-12-03T22:54:00Z", number: 1 },
        { toolCallId: "call_3", tool: "workiq-ask", startedAt: "2026-12-03T23:04:00Z", number: 3 },
        { toolCallId: "call_11", tool: "workiq-fetch_blob", startedAt: "2026-12-03T23:21:00Z", number: 11 },
    ] });
    const { prompt, displayPrompt } = askPrompts(ask);
    assert.match(displayPrompt, /^Analyze all 3 problems on this WIRE card: workiq-ask, workiq-fetch_blob, /);
    assert.match(prompt, /all together in one answer/);
    assert.match(prompt, /interactionId: history-a-b\n- Call #1 · workiq-ask · toolCallId call_1\n- Call #3 · workiq-ask · toolCallId call_3\n- Call #11 · workiq-fetch_blob · toolCallId call_11/);
    assert.match(prompt, /don't open the WIRE canvas again/);
    const calls = [];
    const session = { rpc: { agent: { list: async () => ({ agents: [{ name: "other" }, { name: "wire:wire", displayName: "WIRE" }] }),
        select: async request => calls.push(["select", request.name]) } }, send: async options => calls.push(["send", options.displayPrompt]) };
    assert.deepEqual(await createAgentHandoff({ session: () => session }).ask({ interactionId: "history-a-b" }), { ok: true });
    assert.deepEqual(calls, [["select", "wire:wire"], ["send", "Analyze this WIRE card"]]);
    // The chat label names the card by the time the row shows, not its first failed call's time.
    const sent = [];
    const labelled = { ...session, send: async options => sent.push(options.displayPrompt) };
    const handoff = createAgentHandoff({ session: () => labelled, cardTime: async record => record === BOOKMARK ? "Dec 3, 2:54 PM" : null });
    await handoff.ask({ interactionId: "history-a-b", record: BOOKMARK, calls: [{ tool: "workiq-ask", startedAt: "2026-12-03T23:04:00Z" }] });
    await handoff.ask({ interactionId: "history-a-b", record: BOOKMARK });
    await createAgentHandoff({ session: () => labelled, cardTime: async () => { throw new Error("WIRE busy"); } })
        .ask({ interactionId: "history-a-b", record: BOOKMARK });
    assert.deepEqual(sent, ["Analyze the failed Work IQ call on this WIRE card: workiq-ask, Dec 3, 2:54 PM", "Analyze this WIRE card: Dec 3, 2:54 PM", "Analyze this WIRE card"]);
    // A clean card asks about the interaction itself and routes to wire-interaction; the problem wording above stays.
    const clean = askPrompts(validateAsk({ interactionId: "history-a-b", record: BOOKMARK, calls: [] }));
    assert.equal(clean.displayPrompt, "Analyze this WIRE card");
    assert.match(clean.prompt, /^Analyze this WIRE card: .*use the wire-interaction skill\.\ninteractionId: history-a-b\nWIRE view: \/request\?record=/);
    assert.doesNotMatch(clean.prompt, /problems on|all \d+ problems/);
});
test("the plugin's update mark is WIRE's own", async () => {
    const { updateMark } = await import("../../lib/branding.mjs");
    const copy = readFileSync(new URL("../../plugin/com.github.copilot/extensions/wire/update-mark.svg", import.meta.url), "utf8");
    assert.equal(copy.replaceAll("\r\n", "\n"), `${updateMark.trim()}\n`, "regenerate the copy from lib/branding.mjs");
});

async function fakeHost(port, { owned = false } = {}) {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-host-"));
    const home = path.join(root, "WIRE", "WindowsHost", "abc");
    await mkdir(home, { recursive: true });
    await writeFile(path.join(home, "binding.json"), JSON.stringify({ port, store: "C:\\store" }));
    await writeFile(path.join(home, "WIRE.exe"), "");
    const lock = owned ? await open(path.join(home, "owner"), "w") : null;
    return { appData: { windows: "C:\\Local", local: root }, home, lock, close: async () => { await lock?.close(); await rm(root, { recursive: true, force: true }); } };
}

test("the plugin starts WIRE once through its Windows host and waits for it", async () => {
    const host = await fakeHost(4000);
    let up = false, launches = [];
    const launcher = createLauncher({ port: 4000, appData: async () => host.appData, pollMs: 1, sleep: async () => {}, wsl: async () => false,
        findWire: async () => up ? { origin: "http://127.0.0.1:4000" } : null,
        launch: async exe => { launches.push(exe); setTimeout(() => { up = true; }, 5); } });
    try {
        const [first, second] = await Promise.all([launcher.ensure(), launcher.ensure()]);
        assert.equal(first.stage, "ready");
        assert.equal(second, first, "a second open joins the start under way");
        assert.deepEqual(launches, ["\"C:\\Local\\WIRE\\WindowsHost\\abc\\WIRE.exe\""]);
    } finally {
        await host.close();
    }
});

test("the plugin never starts WIRE for another port, and reports a failed start instead of retrying", async () => {
    const other = await fakeHost(4100);
    try {
        const launcher = createLauncher({ port: 4000, appData: async () => other.appData, wsl: async () => false, findWire: async () => null, launch: async () => assert.fail("launched") });
        assert.equal((await launcher.ensure()).stage, "missing");
    } finally {
        await other.close();
    }
    const host = await fakeHost(4000);
    try {
        let launches = 0;
        const launcher = createLauncher({ port: 4000, appData: async () => host.appData, pollMs: 1, sleep: async () => {}, wsl: async () => false,
            findWire: async () => null,
            launch: async () => { launches++; await writeFile(path.join(host.home, "last-error.txt"), "The data folder is in use."); } });
        const result = await launcher.ensure();
        assert.equal(result.stage, "failed");
        assert.equal(result.message, "The data folder is in use.");
        assert.equal(launcher.status().stage, "failed");
        assert.equal(launches, 1);
    } finally {
        await host.close();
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

// The facts WIRE's card shows for a failed request, passed to the agent unchanged.
const FACTS = { version: 1, unit: "Work IQ tool calls", retainedFrom: "2026-09-08T15:35:54Z", calls: { total: 11, completed: 8, failed: 3, noResult: 0, other: 0 },
    failures: [{ toolCallIds: ["c-2"], tool: "workiq-fetch", kind: "access",
        recurrence: { failed: 5, interactions: 3, toolCalls: 54, firstAt: "2026-11-10T00:17:30Z", lastAt: "2026-12-03T23:07:00Z" } }] };

// A WIRE stand-in that records what the plugin asked for.
const cardRef = id => `card-${id.replace(/\D/g, "").padStart(32, "0")}`;
async function fakeWire({ conflicts = 0, timeZone = "UTC", hidden = () => ({ refs: new Set(), unknown: false }) } = {}) {
    const seen = [];
    const a = failedCall("s-1", "c-1", "2026-12-02T10:00:00Z", "No permission to access it.");
    const b = failedCall("s-2", "c-2", "2026-12-03T10:00:00Z", "No permission to access it.");
    // One call carries WIRE's service reading; the others are as an older WIRE sends them.
    const ok = { scenarioId: "s-3", toolCallId: "c-3", startedAt: "2026-12-01T10:00:00Z", tool: "workiq-fetch",
        endpoint: { path: "/shares/{id}/driveItem" }, outcome: "success", status: 200, workload: "Copilot",
        serviceReading: { category: "Copilot", label: "Asked Copilot", nextStep: "Open the call to read the question Copilot was asked." } };
    const scenario = (id, call) => ({ scenarioId: id, interactionBookmark: BOOKMARK, toolCalls: [call], cardVisibilityRef: cardRef(id),
        userPrompt: { text: "secret prompt", provenance: "human-authored" }, ...(id === "s-2" && { failureFacts: FACTS }) });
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
            chatVisibility: { archived: true, deleted: false },
            scenarios: [scenario("s-1", a.call), scenario("s-2", b.call), scenario("s-3", { toolCallId: "c-3" })],
            analytics: { unit: "Work IQ tool calls", totals: { total: 3, success: 1, failure: 2, unknown: 0, successRate: { percent: 33.333 } },
                calls: [a.row, b.row, ok], serviceReadings: { Copilot: { category: "Copilot", label: "Asked Copilot", description: "Calls that asked Copilot a question." } },
                outcomeReadings: { success: { label: "Succeeded" }, failure: { label: "Failed" } } },
        }));
    });
    const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }), now: () => new Date("2026-12-03T12:00:00Z"),
        timeContext: () => ({ timeZone, locale: "en-US" }), hiddenCards: hidden });
    return { evidence, seen, close: server.close, origin: server.origin };
}

test("WIRE agent tools report WIRE's counts and recorded reasons without prompt text", async () => {
    const wire = await fakeWire();
    try {
        const result = await wire.evidence.findFailures({ days: 7, details: true });
        const read = wire.seen.find(item => item.url === "/api/snapshot");
        assert.deepEqual(read.body.filters, { scope: "history", from: "2026-11-27", to: "2026-12-03" });
        assert.equal(read.capability, CAPABILITY);
        assert.ok(wire.seen.some(item => item.url === "/api/session/release"), "the read session is released");
        assert.equal(result.totals.failed, 2, "totals come from WIRE");
        assert.deepEqual(result.failures.map(call => call.toolCallId), ["c-2", "c-1"], "newest first");
        assert.equal(result.groups.length, 1);
        assert.equal(result.groups[0].count, 2);
        assert.equal(result.groups[0].message, "No permission to access it.");
        assert.equal(result.groups[0].when, "Dec 2–Dec 3", "each failure group carries its dates on WIRE's clock");
        assert.deepEqual(result.failures[0].failure.codes, [], "Copilot's generic failure marker is never presented as an error code");
        const { failureDetail } = await import("../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs");
        assert.deepEqual(failureDetail({}, { failureReading: { codes: ["InternalError"], mcpError: null, signalText: null, message: "The retrieval request could not be completed.",
            messageStatus: "recorded", codeRecorded: true, summary: "Recorded error code InternalError." } }),
            { codes: ["InternalError"], summary: "Recorded error code InternalError.", signal: null, message: "The retrieval request could not be completed.", messageStatus: "recorded", codeRecorded: true },
            "WIRE's failure reading names the service's own code and says it plainly");
        assert.match(result.chats, /^Includes archived chats, because Include archived chats is on in WIRE's Settings/,
            "counts that include archived chats say so, as WIRE's own view does");
        assert.equal(result.failures[0].httpStatus, 403);
        assert.equal(result.failures[0].evidenceUrl, `${wire.origin}/request?record=${BOOKMARK}`);
        assert.doesNotMatch(JSON.stringify(result), /secret prompt/);
        assert.deepEqual(result.interactions.map(item => [item.interactionId, item.failureFacts?.calls ?? null]), [["s-1", null], ["s-2", FACTS.calls]],
            "each failure's request carries WIRE's own facts");
        assert.deepEqual((await wire.evidence.getInteraction({ interactionId: "s-2" })).failureFacts, FACTS, "WIRE's facts pass through unchanged");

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

test("WIRE agent call times read on WIRE's clock, as the card shows them", async () => {
    const wire = await fakeWire({ timeZone: "America/Los_Angeles" });
    try {
        const result = await wire.evidence.getInteraction({ interactionId: "s-2" });
        assert.equal(result.timeZone, "America/Los_Angeles");
        assert.equal(result.calls[0].startedAt, "2026-12-03T10:00:00Z", "the exact instant stays");
        assert.match(result.calls[0].started, /^Dec 3, 2:00:00\sAM$/u, "not 10:00 UTC");
    } finally {
        await wire.close();
    }
});

test("interactions hidden in WIRE never reach the agent, and no count lets anyone work out how much is hidden", async () => {
    let state = { refs: new Set([cardRef("s-2")]), unknown: false };
    const wire = await fakeWire({ hidden: () => state });
    try {
        const failures = await wire.evidence.findFailures({ days: 7, details: true });
        assert.deepEqual(failures.failures.map(call => call.interactionId), ["s-1"]);
        assert.deepEqual(failures.interactions.map(item => item.interactionId), ["s-1"]);
        assert.equal(failures.totals.failed, failures.failures.length, "totals cover visible calls only, so the list can't be subtracted from them");
        assert.equal(failures.totals.calls, 2);
        assert.equal(failures.hidden.some, true);
        assert.doesNotMatch(JSON.stringify(failures.hidden), /\d/);
        assert.doesNotMatch(JSON.stringify(failures), /s-2|c-2/);
        for (const read of [() => wire.evidence.getInteraction({ interactionId: "s-2" }), () => wire.evidence.promptText({ interactionId: "s-2" }),
            () => wire.evidence.compareCall({ interactionId: "s-2" })]) await assert.rejects(read(), { code: "interaction_hidden" });
        const comparison = await wire.evidence.compareCall({ interactionId: "s-1" });
        assert.deepEqual(comparison.sameOperation.outcomes, { success: 1 }, "counts and examples both leave the hidden call out");
        assert.equal(comparison.sameFailureReason.count, 0);
        // A card hidden elsewhere changes every answer the same way, so the note never says where hidden activity is.
        state = { refs: new Set([cardRef("s-99")]), unknown: false };
        const elsewhere = await wire.evidence.findFailures({ days: 7, details: true });
        assert.equal(elsewhere.hidden.some, true);
        assert.equal(elsewhere.totals.failed, 2);
        const withheld = (await wire.evidence.getInteraction({ interactionId: "s-2" })).failureFacts.failures[0];
        assert.deepEqual([withheld.recurrence, withheld.laterInChat, withheld.arguments, withheld.durations], [null, null, null, null], "history counts are withheld");
        // WIRE couldn't read its hidden cards: like WIRE, every card counts as hidden.
        state = { refs: new Set(), unknown: true };
        await assert.rejects(wire.evidence.getInteraction({ interactionId: "s-1" }), { code: "interaction_hidden" });
    } finally {
        await wire.close();
    }
});

test("the WIRE panel's hidden cards carry over to the agent in later conversations", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "wire-hidden-"));
    try {
        const first = createHiddenCards({ directory }), later = createHiddenCards({ directory });
        assert.equal(later.current().reported, false);
        const view = createCurrentView({ evidence: { cards: async () => [] }, findWire: async () => null, hiddenCards: first });
        view.update("/", null, { cards: [], hidden: [cardRef("s-2"), "not a ref"], hiddenUnknown: false });
        assert.deepEqual([...later.current().refs], [cardRef("s-2")]);
        view.update("/", null, { cards: [], hidden: [] });
        assert.equal(later.current().refs.size, 0, "restoring a card in WIRE shows it to the agent again");
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("WIRE's tool results say how WIRE read the question and offer next prompts WIRE can answer", async () => {
    const { guide, rejectionOf } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    const wire = await fakeWire();
    try {
        const failures = guide("wire_find_failures", {}, await wire.evidence.findFailures({}));
        assert.equal(failures.responseType, "value");
        assert.match(failures.reading.interpretation, /^Failed Work IQ tool calls, Nov 27 to Dec 3, UTC \("last 7 days" counts today/);
        assert.deepEqual(failures.reading.alternatives.map(item => item.prompt), [
            "How did my Work IQ problems trend from Nov 27 to Dec 3?",
            "Which Work IQ calls had no recorded result from Nov 27 to Dec 3?",
            "What failed in Work IQ from Nov 23 to Nov 29?",
        ], "a rolling week can also mean the previous calendar week");
        assert.deepEqual(failures.suggestions, ["Why did workiq-fetch fail on Dec 3?", "Compare my Work IQ reliability from Nov 20 to Nov 26 with Nov 27 to Dec 3."]);
        const dated = guide("wire_find_failures", { from: "2026-12-01", to: "2026-12-03" }, await wire.evidence.findFailures({ from: "2026-12-01", to: "2026-12-03" }));
        assert.equal(dated.reading.alternatives.length, 2, "explicit dates have no calendar-week alternative");
        const oneDay = guide("wire_find_failures", { from: "2026-12-03", to: "2026-12-03" }, await wire.evidence.findFailures({ from: "2026-12-03", to: "2026-12-03" }));
        assert.deepEqual(oneDay.reading.alternatives.map(item => item.prompt), ["Which Work IQ calls had no recorded result on Dec 3?"],
            "one day reads \"on Dec 3\", and a trend over one day isn't offered");
        assert.doesNotMatch(JSON.stringify([oneDay.reading, oneDay.suggestions]), /from Dec 3 to Dec 3/);
        assert.match(dated.reading.rule, /names your choice, and one plain sentence names the other reading/, "a reading the agent chose itself is stated, with the other readings");
        assert.equal(guide("wire_report_drafts", {}, { drafts: [] }).suggestions, undefined, "no invented suggestions");
    } finally {
        await wire.close();
    }
    // Hidden activity is a rejection, said plainly; something broken is not. A rejection tells the agent not to rebuild the answer.
    const { next, ...hiddenRejection } = rejectionOf({ code: "interaction_hidden", message: "hidden" });
    assert.deepEqual(hiddenRejection, { responseType: "rejection", code: "interaction_hidden", message: "hidden", alternatives: [] });
    assert.match(next, /don't estimate or rebuild it from other WIRE results/);
    assert.equal(rejectionOf({ code: "wire_unavailable", message: "down" }), null);
});

test("WIRE agent results name services and outcomes as WIRE does, and keep the IDs WIRE filters by", async () => {
    const wire = await fakeWire();
    try {
        const byService = await wire.evidence.trends({ from: "2026-12-01", to: "2026-12-03", splitBy: "service" });
        assert.deepEqual(byService.series.map(series => [series.label, series.category ?? null]), [["Files", null], ["Asked Copilot", "Copilot"]],
            "WIRE's label is shown, its category kept for filters, and an older call without a reading keeps its raw name");
        const byOutcome = await wire.evidence.trends({ from: "2026-12-01", to: "2026-12-03", splitBy: "outcome" });
        assert.deepEqual(byOutcome.series.map(series => series.label).sort(), ["Failed", "Succeeded"]);
        const failures = await wire.evidence.findFailures({ days: 7, details: true });
        assert.equal(failures.failures[0].service, "Files", "a call without a reading keeps its category ID");
        assert.equal(failures.failures[0].serviceReading, undefined);
    } finally {
        await wire.close();
    }
});

test("WIRE compares any two scopes, each counted by WIRE with its own filters", async () => {
    const wire = await fakeWire();
    try {
        const result = await wire.evidence.compareScopes({ a: { label: "fetch", from: "2026-12-01", to: "2026-12-03", filters: { tools: ["workiq-fetch"] } },
            b: { label: "ask", days: 3, filters: { tools: ["workiq-ask"] } } });
        const reads = wire.seen.filter(item => item.url === "/api/snapshot");
        assert.deepEqual(reads.map(item => item.body.filters), [
            { scope: "history", tools: ["workiq-fetch"], from: "2026-12-01", to: "2026-12-03" },
            { scope: "history", tools: ["workiq-ask"], from: "2026-12-01", to: "2026-12-03" },
        ], "one WIRE read per side, each with its own filters");
        assert.equal(result.a.totals.failed, 2, "WIRE's own totals");
        assert.equal(result.difference.successPoints, 0);
        assert.equal(result.a.wireView, "/analyze?from=2026-12-01&to=2026-12-03&tool=workiq-fetch");
        await assert.rejects(wire.evidence.compareScopes({ a: { filters: { models: ["x"] } }, b: {} }), { code: "compare_unsupported_dimension" });
    } finally {
        await wire.close();
    }
});

test("WIRE trends split into one series per tool, service or outcome, per day or week", async () => {
    const wire = await fakeWire();
    try {
        const byOutcome = await wire.evidence.trends({ from: "2026-11-30", to: "2026-12-03", splitBy: "outcome", bucket: "week" });
        assert.deepEqual(byOutcome.series.map(series => [series.outcome, series.points.map(point => [point.bucket, point.calls, point.failed])]), [
            ["failure", [["2026-11-30", 2, 2]]], ["success", [["2026-11-30", 1, 0]]],
        ], "weeks start on Monday");
        const byDay = await wire.evidence.trends({ from: "2026-12-01", to: "2026-12-03", splitBy: "tool" });
        assert.deepEqual(byDay.series[0].points.map(point => point.bucket), ["2026-12-01", "2026-12-02", "2026-12-03"]);
        await assert.rejects(wire.evidence.trends({ splitBy: "models" }), { code: "invalid_split" });
        // Weeks a chart can label honestly: every week in the period, cut-off weeks and the current one marked.
        const { guide } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
        const weekly = await wire.evidence.trends({ days: 30, splitBy: "tool", bucket: "week" });
        assert.deepEqual(weekly.buckets.map(item => item.label), ["Nov 4–8 (partial)", "Nov 9–15", "Nov 16–22", "Nov 23–29", "Nov 30–Dec 3 (so far)"]);
        assert.deepEqual(weekly.series[0].points.map(point => [point.label, point.partial]), [["Nov 30–Dec 3 (so far)", true]]);
        assert.match(guide("wire_trends", { splitBy: "tool", bucket: "week" }, weekly).chart, /^Required: .*x = buckets\[\]\.label in the given order, oldest on the left/);
    } finally {
        await wire.close();
    }
});

test("WIRE's tool results put the chart in the reply, name a donut's Other slice and say what a partial collection check proves", async () => {
    const { guide } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    const group = (label, calls) => ({ label, calls, succeeded: calls, failed: 0 });
    const query = guide("wire_query", {}, { period: { from: "2026-12-01", to: "2026-12-06", timeZone: "UTC" }, groupBy: "tool", totals: { calls: 20 },
        groups: [group("workiq-retrieve", 13), group("workiq-fetch", 4), group("workiq-search_paths", 2), group("workiq-fetch_blob", 1)], otherGroup: null });
    assert.match(query.chart, /^Required: paste chartBlock into your reply exactly as written, before you end the turn.*completion summary, a status line or the WIRE panel never replaces it.*mentioned only when it's in your reply/,
        "a ready block is the default; a completion summary is never where the chart goes");
    const spec = result => JSON.parse(result.chartBlock.replace(/^```chart\n|\n```$/g, ""));
    assert.match(spec(query).chart_spec.title, /^workiq-retrieve led: 65% \(13 of 20\)/, "chart titles are percentage first"); 
    const byService = guide("wire_query", {}, { period: { from: "2026-11-23", to: "2026-11-29", timeZone: "America/Los_Angeles" }, groupBy: "workload", totals: { calls: 30 },
        groups: [group("Unknown", 3), group("Calendar", 20), group("Multiple workloads", 7)] });
    const served = spec(byService);
    assert.equal(served.chart_spec.encodings.y.sortBy, JSON.stringify(["Calendar", "Multiple workloads", "Unknown"]), "the ranking is an exact order on the category encoding, the leader first");
    assert.equal(served.chart_spec.encodings.y.field, "k", "long labels go on horizontal bars, never cut off");
    assert.deepEqual(served.field_display_names, { k: "Service", n: "Work IQ tool calls", result: "Result" }, "axes and legends read as words");
    assert.equal(served.chart_spec.chartProperties.showValueLabels, true, "few bars print their numbers");
    assert.deepEqual([served.semantic_types.result.colors.Succeeded, served.semantic_types.result.colors.Failed], ["#1a7f37", "#cf222e"], "outcomes keep fixed colours: Succeeded green, Failed red");
    assert.match(served.chart_spec.subtitle, /, Los Angeles time$/);
    assert.doesNotMatch(byService.chartBlock + byService.chart, /America\/Los_Angeles/, "zones read as WIRE's screens name them");
    const { timeZoneName } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    assert.deepEqual(["America/Los_Angeles", "America/Argentina/Buenos_Aires", "UTC", "Etc/GMT+5"].map(timeZoneName),
        ["Los Angeles time", "Buenos Aires time", "UTC", "Etc/GMT+5"], "time zones read as WIRE's screens name them");
    assert.deepEqual(JSON.parse(query.shareBlock.replace(/^```chart\n|\n```$/g, "")).data.values, [{ k: "workiq-retrieve", n: 13 }, { k: "workiq-fetch", n: 4 },
        { k: "workiq-search_paths", n: 2 }, { k: "workiq-fetch_blob", n: 1 }], "a single small tool keeps its name: Other only combines two or more");
    const services = guide("wire_query", {}, { period: { from: "2026-12-01", to: "2026-12-06", timeZone: "UTC" }, groupBy: "workload", totals: { calls: 20 },
        groups: [group("Search", 13), group("Files", 7)] });
    assert.equal(services.shareBlock, undefined, "overlapping groups never become a donut");
    assert.match(services.chart, /never a donut/);
    const weekly = guide("wire_trends", { splitBy: "tool", bucket: "week" }, { period: { from: "2026-11-07", to: "2026-12-06", timeZone: "UTC" }, splitBy: "tool", bucket: "week",
        countUnit: "Work IQ tool calls", series: [{ label: "workiq-fetch", points: [{ failed: 3 }] }, { label: "workiq-update_entity", points: [{ failed: 0 }] }] });
    assert.match(weekly.chart, /Keep every series given, including one with 0 in every bucket/);
    const collection = guide("wire_collection_status", {}, { status: { lastNewDataAt: "2026-12-06T15:41:10Z",
        lastCheck: { outcome: "partial", coverage: { eligible: 1062, unavailable: 18, limited: 105 } },
        lastFailure: { code: "COLLECTION_SOURCE_CHANGED", stage: "source-read", nextCompletedAt: "2026-12-06T15:41:11Z" } } });
    assert.equal(collection.reading.interpretation, "WIRE's last saved check result is partial: of the 1,062 chats it checks, 18 couldn't be read and 105 were only partly read, "
        + "so activity in them may be missing. Its last recorded failure: a chat's history changed while WIRE was reading it, so that check stopped. "
        + "A check completed after it, which shows collection carried on, not that the check read everything or that nothing was missed.");
    assert.doesNotMatch(JSON.stringify(collection.reading), /COLLECTION_|source-read/, "collection answers say what happened, not its codes");
    const oneFailure = guide("wire_find_failures", { from: "2026-11-23", to: "2026-11-29" }, { period: { from: "2026-11-23", to: "2026-11-29", timeZone: "America/Los_Angeles" },
        totals: { calls: 76, succeeded: 75, failed: 1 }, groups: [{ tool: "workiq-ask", codes: [], message: "Work IQ took too long to respond", count: 1 }] });
    assert.deepEqual(spec(oneFailure).field_display_names, { k: "Result", n: "Work IQ tool calls", result: "Result" }, "a period with one failure still gets a chart with WIRE's names");
    assert.doesNotMatch(JSON.stringify([oneFailure.reading, oneFailure.chart, oneFailure.chartBlock]), /America\/Los_Angeles/, "readings name the zone as WIRE's screens do");
    assert.match(oneFailure.reading.interpretation, /Los Angeles time/);
    const search = guide("wire_search", { query: "took too long" }, { total: 3, matches: [{ category: "Recorded actions" }, { category: "Recorded actions" }, { category: "Recorded actions" }] });
    assert.match(search.present, /^Required: .*even when there's only one: Recorded actions \(3\)\./, "Search matches sit under their category name and count");
    const compared = guide("wire_compare", {}, { countUnit: "Work IQ tool calls", a: { label: "Your prompts", period: { from: "2026-11-30", to: "2026-12-06", timeZone: "UTC" },
        totals: { calls: 19, succeeded: 13, failed: 6, successPercent: 68.4 } }, b: { label: "Agent prompts", period: { from: "2026-11-30", to: "2026-12-06", timeZone: "UTC" },
        totals: { calls: 1, succeeded: 1, failed: 0, successPercent: 100 } } });
    assert.deepEqual(compared.say.phrases, { "Your prompts": "68.4% (13 of 19 Work IQ tool calls) succeeded", "Agent prompts": "100% (1 of 1 Work IQ tool call) succeeded",
        change: "Agent prompts: 31.6 percentage points higher than Your prompts (100% against 68.4%)" },
        "rates and their point change come ready-made, percentage first");
    assert.match(compared.present, /never attribute the gap/, "a comparison never claims a cause WIRE didn't measure");
    assert.match(compared.present, /End with the result's suggestions/, "a comparison ends with WIRE's next prompts");
    const periods = guide("wire_compare_periods", {}, { timeZone: "UTC", baseline: { from: "2026-11-23", to: "2026-11-29", totals: { calls: 76, succeeded: 75, successPercent: 98.7 } },
        later: { from: "2026-11-30", to: "2026-12-06", totals: { calls: 20, succeeded: 14, successPercent: 70 } } });
    assert.equal(periods.say.phrases.change, "Nov 30 to Dec 6: 28.7 percentage points lower than Nov 23 to Nov 29 (70% against 98.7%)");
    const models = guide("wire_trends", { measures: ["models"] }, { period: { from: "2026-11-07", to: "2026-12-06", timeZone: "UTC" }, totals: { calls: 176, interactions: 47 },
        measures: { models: { overall: [], daily: [{ date: "2026-12-06", complete: false, values: [] }] } } });
    assert.match(models.present, /^Required: open with the limit.*can't compare how models did.*labelled as usage/, "model counts lead with the limit and read as usage");
    assert.equal(guide("wire_trends", {}, { period: { from: "2026-12-01", to: "2026-12-03", timeZone: "UTC" }, totals: { calls: 5, interactions: 2 } }).say, undefined,
        "no rate phrase without WIRE's success count");
    const failed = guide("wire_find_failures", { from: "2026-12-01", to: "2026-12-03" }, { period: { from: "2026-12-01", to: "2026-12-03", timeZone: "UTC" }, totals: { failed: 2 },
        groups: [{ tool: "workiq-fetch", codes: ["accessDenied"], httpStatus: null, signal: null, message: null, count: 1 }, { tool: "workiq-ask", codes: [], message: "Work IQ took too long to respond", count: 1 }] });
    assert.deepEqual(failed.groups.map(group => group.recorded), ["code accessDenied; no message recorded", "Work IQ took too long to respond"],
        "a failure without message text says so instead of null");
    assert.match(failed.present, /what the user can do next.*never left out/, "a diagnosis always ends with the user's next step");
    assert.match(failed.present, /one concrete step for every failure or failure group, even when the cause is unknown/, "no failure group goes without a next step");
    assert.match(failed.present, /never a cause WIRE didn't record/, "a diagnosis claims no cause beyond the evidence");
    const transport = guide("wire_find_failures", { days: 7 }, { period: { from: "2026-12-01", to: "2026-12-03", timeZone: "UTC" }, totals: { failed: 1 },
        groups: [{ tool: "workiq-fetch", codes: [], httpStatus: null, message: "MCP request failed: Transport send error: Client error: HTTP 404 Not Found", count: 1 }] });
    assert.deepEqual([transport.groups[0].httpStatus, transport.groups[0].statusInMessage], [null, 404], "a status read from the message is labelled as such, never as WIRE's httpStatus");
});

test("a completion summary can't stand in for a chart the reply never drew", async () => {
    const { createCompletionGuard } = await import("../../plugin/com.github.copilot/extensions/wire/wire-completion.mjs");
    const { guide } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    const guard = createCompletionGuard();
    const complete = summary => guard.preToolUse({ toolName: "task_complete", toolArgs: { summary } });
    // The shape of an autopilot comparison that skipped its chart twice and narrated its own reply.
    const result = guide("wire_compare_periods", {}, { timeZone: "America/Los_Angeles",
        baseline: { from: "2026-11-23", to: "2026-11-29", totals: { calls: 76, succeeded: 75, failed: 1, successPercent: 98.7 } },
        later: { from: "2026-11-30", to: "2026-12-06", totals: { calls: 20, succeeded: 14, failed: 6, successPercent: 70 } } });
    assert.match(result.chartBlock, /^```chart\n.*"title":"70% \(14 of 20\) succeeded, against 98.7% \(75 of 76\): 28.7 points lower".*Los Angeles time".*\n```$/s, "a ready chart block, percentage first");
    guard.userMessage();
    guard.toolResult(JSON.stringify(result));
    guard.assistantMessage("Work IQ success dropped this week to 70% (14 of 20 calls) from 98.7% last week.");
    const first = complete("The reply has the full answer and a chart comparing the two weeks.");
    assert.equal(first?.permissionDecision, "deny");
    assert.match(first.permissionDecisionReason, /no chart block, but this summary says it does/);
    assert.ok(first.permissionDecisionReason.includes(result.chartBlock), "the refusal hands back the exact chart block");
    assert.ok(first.permissionDecisionReason.includes(result.reading.interpretation), "and the reading line");
    guard.assistantMessage("Work IQ success fell from 98.7% to 70%. The rewrite of the narration lists every figure, so the user has the full comparison.");
    const second = complete("The full answer and chart are in the reply above.");
    assert.match(second?.permissionDecisionReason ?? "", /Not yet \(2 of 3\).*never describe your reply/s, "a second chartless, self-narrating reply is refused again");
    complete("Answered above.");
    assert.deepEqual(complete("The full answer and chart are in the reply above."), { modifiedArgs: { summary: "Answered in the reply above, without a chart." } },
        "after three refusals the agent may finish, but its summary can't claim a chart");
    // A reply that drew the chart completes at once; so does a question whose results asked for no chart.
    guard.userMessage();
    guard.toolResult(JSON.stringify({ chart: "Required: …" }));
    guard.assistantMessage("Reading this as …\n\n" + result.chartBlock);
    assert.equal(complete("Answered above."), undefined);
    guard.userMessage();
    guard.toolResult(JSON.stringify({ responseType: "value", matches: [] }));
    assert.equal(complete("Answered above."), undefined);
    assert.equal(guard.preToolUse({ toolName: "wire_query", toolArgs: {} }), undefined, "other tools are never held");
    // The share-question shape: two terse chartless replies, the second claiming "a pie chart … is attached" and promising one.
    const share = guide("wire_query", {}, { period: { from: "2026-12-01", to: "2026-12-06", timeZone: "America/Los_Angeles" }, groupBy: "tool", totals: { calls: 20 },
        groups: [{ label: "workiq-retrieve", calls: 13, succeeded: 11, failed: 2 }, { label: "workiq-fetch", calls: 4, succeeded: 1, failed: 3 },
            { label: "workiq-search_paths", calls: 2, succeeded: 1, failed: 1 }, { label: "workiq-fetch_blob", calls: 1, succeeded: 1, failed: 0 }] });
    assert.match(share.shareBlock, /"chartType":"Pie Chart".*"title":"workiq-retrieve: 65% \(13 of 20\) of Work IQ tool calls".*"innerRadius"/s, "a ready donut, percentage first");
    assert.doesNotMatch(share.shareBlock, /"Other"/, "a single small tool keeps its own slice");
    guard.userMessage();
    guard.toolResult(JSON.stringify(share));
    guard.assistantMessage("13 to workiq-retrieve, 4 to workiq-fetch.");
    assert.ok(complete("Done.").permissionDecisionReason.includes(share.shareBlock), "the refusal hands back the donut for a share question");
    guard.assistantMessage("14 of the 20 succeeded. A pie chart of the split is attached; I'm charting that breakdown next.");
    assert.match(complete("Answered with a pie chart.").permissionDecisionReason, /Not yet \(2 of 3\).*never promise or mention a chart that isn't in the reply/s);
    guard.assistantMessage(`Reading this as …\n\n${share.chartBlock.replace("#cf222e", "#d29922")}`);
    assert.match(complete("Answered above.").permissionDecisionReason, /Not yet \(3 of 3\).*your copy changed its outcome colours/s, "a recoloured copy of the block doesn't count");
    guard.assistantMessage(`Reading this as Work IQ tool calls by tool, Dec 1 to Dec 6.\n\n${share.shareBlock}`);
    assert.equal(complete("Answered above."), undefined, "pasting the block lets the agent finish");    // A collection-status answer offers a chart but never requires one: its completion is never held, and the check never asks to be mentioned.
    const status = guide("wire_collection_status", {}, { status: { lastNewDataAt: "2026-12-06T17:20:34Z",
        lastCheck: { outcome: "partial", coverage: { eligible: 1011, readable: 993, unavailable: 18, limited: 89 } } } });
    assert.equal(status.chartRequired, false);
    guard.userMessage();
    guard.toolResult(JSON.stringify(status));
    guard.assistantMessage("WIRE's last saved check was partial: 18 of the 1,011 chats couldn't be read and 89 were only partly read.");
    assert.equal(complete("WIRE is collecting; its last saved check was partial."), undefined, "an optional chart never holds completion");
    // A failure list answering about one request doesn't require its chart either; a period answer's refusal says never to mention the check.
    const oneRequest = guide("wire_find_failures", { from: "2026-12-03", to: "2026-12-03" }, { period: { from: "2026-12-03", to: "2026-12-03", timeZone: "UTC" },
        totals: { calls: 3, succeeded: 2, failed: 1 }, groups: [{ tool: "workiq-retrieve", codes: ["InternalError"], count: 1 }] });
    assert.equal(oneRequest.chartRequired, false);
    assert.match(oneRequest.chart, /an answer about one request goes without a chart/);
    guard.userMessage();
    guard.toolResult(JSON.stringify(result));
    guard.assistantMessage("Work IQ success dropped.");
    assert.match(complete("Done.").permissionDecisionReason, /Never mention this check, task_complete or finishing to the user/);
    // Side-sentence rates come ready-made too.
    assert.equal(oneRequest.say.phrases["workiq-retrieve · InternalError"], "100% (1 of 1 failed Work IQ tool call)");
    const problems = guide("wire_trends", { measures: ["problems"] }, { period: { from: "2026-11-07", to: "2026-12-06", timeZone: "UTC" }, totals: { calls: 176, interactions: 47 },
        measures: { problems: { overall: [{ count: 11, eligible: 47, percent: 23.4 }], daily: [{ date: "2026-12-06", complete: false, values: [] }] } } });
    assert.equal(problems.say.phrases.problems, "23.4% (11 of 47 interactions) had a problem");    // A one-request failure answer: no chart needed, but a terse reply without the recorded message and link is sent back with the skeleton.
    const single = guide("wire_find_failures", { from: "2026-12-03", to: "2026-12-03" }, { period: { from: "2026-12-03", to: "2026-12-03", timeZone: "America/Los_Angeles" },
        totals: { calls: 3, succeeded: 2, failed: 1 }, kinds: { service: "The service hit an error of its own while handling the call." },
        groups: [{ tool: "workiq-retrieve", codes: ["InternalError"], kind: "service", when: "Dec 3", count: 1, evidenceUrl: "http://127.0.0.1:4000/request?record=x",
            message: "The retrieval request could not be completed. Contact support if the problem persists." }] });
    assert.deepEqual(single.mustContain, ["The retrieval request could not be", "http://127.0.0.1:4000/request?record=x"], "the recorded message and link must stay");
    guard.userMessage();
    guard.toolResult(JSON.stringify(single));
    guard.assistantMessage("The Dec 3 request failed because the retrieval service hit an internal error. Retry it later.");
    const terse = complete("The full answer is in my reply above: what failed, what it likely means, what to do next, and what the evidence can't tell.");
    assert.ok(terse?.permissionDecisionReason.includes(single.answerBlock), "a terse failure answer gets the answer skeleton back");
    guard.assistantMessage(single.answerBlock.replace(/<[^>]+>/g, "filled"));
    assert.equal(complete("Answered above."), undefined, "a reply with the recorded message and link completes");    // Search: a ready match list, and a reply without it is sent back like a missing chart.
    const found = guide("wire_search", { query: "took too long" }, { total: 3, matches: [
        { category: "Recorded actions", title: "workiq-ask", recorded: "Nov 9, 4:16 PM", count: 2, evidenceUrl: "http://127.0.0.1:4000/request?record=a" },
        { category: "Recorded actions", title: "workiq-ask", recorded: "Nov 23, 2:38 PM", evidenceUrl: "http://127.0.0.1:4000/request?record=b" }] });
    assert.equal(found.listBlock, "**Recorded actions (3)**\n- workiq-ask · Nov 9, 4:16 PM · 2 matches · [Open in WIRE](http://127.0.0.1:4000/request?record=a)\n"
        + "- workiq-ask · Nov 23, 2:38 PM · [Open in WIRE](http://127.0.0.1:4000/request?record=b)");
    guard.userMessage();
    guard.toolResult(JSON.stringify(found));
    guard.assistantMessage("WIRE's records show 'took too long' in two workiq-ask failures, on Nov 9 and Nov 23.");
    assert.ok(complete("Answered above.")?.permissionDecisionReason.includes(found.listBlock), "a prose summary without the list gets the list back");
    guard.assistantMessage(`Found 3 matches.\n\n${found.listBlock}`);
    assert.equal(complete("Answered above."), undefined);    // An answer written only into the summary (no reply at all, as after a rejection) is sent back to become the reply.
    guard.userMessage();
    guard.toolResult(JSON.stringify({ responseType: "rejection", code: "compare_unsupported_dimension" }));
    const onlySummary = complete("WIRE records which response model answered your Work IQ requests, but it can't compare success rates, failures, or response times by model.\n- \"Show how my Work IQ usage by model changed over time.\"");
    assert.match(onlySummary?.permissionDecisionReason ?? "", /only into the completion summary/);
    guard.assistantMessage("WIRE records which model answered, but it can't compare how models did. Here's your usage by model: …");
    assert.equal(complete("Answered above."), undefined);
    const { rejectionOf } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    assert.match(rejectionOf({ code: "compare_unsupported_dimension", message: "x" }).next, /call wire_trends with measures \["models"\].*as usage/, "a model rejection leads on to WIRE's usage by model");
    // A collection answer must keep its two times and the link: a reply about coverage alone is sent back with the skeleton.
    const upToDate = guide("wire_collection_status", {}, { status: { lastNewDataAt: "2026-12-06T17:20:34Z", lastCheck: { outcome: "partial", coverage: { eligible: 1011, unavailable: 18, limited: 89 } } },
        times: { lastChecked: "Dec 6, 4:37 PM Los Angeles time", lastNewActivity: "Dec 6, 9:20 AM Los Angeles time" }, wireUrl: "http://127.0.0.1:4000/collection-status" });
    assert.deepEqual(upToDate.mustContain, ["4:37 PM", "9:20 AM", "http://127.0.0.1:4000/collection-status"]);
    guard.userMessage();
    guard.toolResult(JSON.stringify(upToDate));
    guard.assistantMessage("WIRE's last saved check was partial: 18 chats couldn't be read and 89 were only partly read, so some activity may be missing.");
    assert.ok(complete("I answered in the reply above: whether WIRE is collecting, when it last checked and last found new activity.")?.permissionDecisionReason.includes(upToDate.answerBlock),
        "a collection reply without its times is sent back with the skeleton");
    guard.assistantMessage(upToDate.answerBlock);
    assert.equal(complete("Answered above."), undefined);
    assert.doesNotMatch(upToDate.answerBlock, /</, "the collection answer is filled, with nothing left to write");
    // A reply that stays terse after the one refusal: the summary carries the times and link, never a bare pointer.
    guard.userMessage({ content: "Is WIRE up to date? When did it last pick up new activity?" });
    guard.toolResult(JSON.stringify(upToDate));
    guard.assistantMessage("WIRE's last check was only partial: 18 chats couldn't be read and 89 were partly read.");
    assert.match(complete("I answered in my reply above.")?.permissionDecisionReason ?? "", /^Not yet \(1 of 1\): post exactly this as your reply/, "the refusal opens with the answer to post");
    guard.userMessage({ content: "" });
    guard.assistantMessage("The last saved check is partial: 18 of 1,011 chats couldn't be read. Details are on the Collection status page.");
    assert.equal(complete("My reply above gives WIRE's last check time and when it last picked up new activity.")?.modifiedArgs?.summary, upToDate.answerBlock,
        "a second terse reply finishes with the filled answer as the summary");
    guard.userMessage({ content: "Is WIRE up to date?" });
    guard.toolResult(JSON.stringify(upToDate));
    guard.assistantMessage("WIRE's last check was only partial.");
    complete("Answered above.");
    assert.equal(complete("WIRE last checked at 4:37 PM and last picked up new activity at 9:20 AM; see [Collection status](http://127.0.0.1:4000/collection-status)."), undefined,
        "a summary that holds the times and link is kept");
    // The same for a Search answer whose list never reaches the reply: the summary becomes the list.
    guard.userMessage({ content: "Where have I seen \"took too long\"?" });
    guard.toolResult(JSON.stringify(found));
    guard.assistantMessage("Two failed workiq-ask calls, on Nov 9 and Nov 23, both returned \"Work IQ took too long to respond\".");
    complete("The full answer with links is in the reply above.");
    guard.assistantMessage("Two failed workiq-ask calls (Nov 9 and Nov 23) both timed out.");
    assert.equal(complete("The matches and their WIRE links are in the reply above.")?.modifiedArgs?.summary, found.listBlock, "the match list reaches the user after one refusal");
    // WIRE's own wording about "the user" and quoted report fields are not narration.
    guard.userMessage({ content: "What patterns show up in my failures?" });
    guard.toolResult(JSON.stringify({ responseType: "data" }));
    guard.assistantMessage("82% (9 of 11 interactions) had the user write again in the same request after the problem.\n\n```json\n{ \"suggested\": \"Explain the failure and direct the user to support\" }\n```");
    assert.equal(complete("The reply above lists each pattern with its share and evidence link, plus the report entries."), undefined, "WIRE's wording about the user isn't refused as narration");
    // Autopilot's nudge after a complete reply is not a new question: the reply still counts, and the first task_complete passes.
    guard.userMessage({ content: "What share of my calls went to each tool?" });
    guard.toolResult(JSON.stringify(share));
    guard.assistantMessage(`Reading this as Work IQ tool calls by tool.\n\n${share.chartBlock}`);
    guard.userMessage({ content: "", transformedContent: "You have not yet marked the task as complete using the task_complete tool." });
    assert.equal(complete("The reply above contains the WIRE-verified Work IQ breakdown by tool for Nov 23–29, with the chart, the evidence link and the next prompts to try."), undefined,
        "a complete reply followed by the autopilot nudge completes on the first try");
    // An answer written only into the summary is still sent back, nudge or not.
    guard.userMessage({ content: "Compare how the different models did." });
    guard.toolResult(JSON.stringify({ responseType: "rejection", code: "compare_unsupported_dimension" }));
    guard.userMessage({ content: "" });
    assert.match(complete("WIRE records which response model answered your Work IQ requests, but it can't compare success rates, failures, or response times by model. Try usage by model.")?.permissionDecisionReason ?? "",
        /only into the completion summary/);
    // Trends by tool carry each tool's own rate, percentage first.
    const split = guide("wire_trends", { splitBy: "tool", bucket: "week" }, { period: { from: "2026-11-07", to: "2026-12-06", timeZone: "UTC" }, splitBy: "tool", bucket: "week",
        countUnit: "Work IQ tool calls", series: [{ label: "workiq-fetch", points: [{ calls: 4, failed: 1 }] }, { label: "workiq-ask", points: [{ calls: 3, failed: 3 }] }] });
    assert.deepEqual([split.say.phrases["workiq-fetch"], split.say.phrases["workiq-ask"]], ["25% (1 of 4 Work IQ tool calls) failed", "100% (3 of 3 Work IQ tool calls) failed"]);
});
test("WIRE agent results give times in seconds and leave out WIRE's routine counting notes", async () => {
    const { readableDuration } = await import("../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs");
    assert.deepEqual([469, 11631, 75624].map(readableDuration), ["0.5 s", "11.6 s", "1 min 16 s"]);
    const wire = await fakeWire();
    try {
        const failures = await wire.evidence.findFailures({ days: 7, details: true });
        assert.ok(failures.failures.every(call => call.duration === undefined || / s$/.test(call.duration)));
        const query = await wire.evidence.query({});
        assert.equal(query.notes, undefined, "WIRE's counting notes are for its own screens");
    } finally {
        await wire.close();
    }
});

test("WIRE agent results stay well under the app's 20 KB read limit, with every failure group's kind first", async () => {
    // A live-shaped month: 40 failed calls across 20 requests and 30 days, every one with WIRE's card facts.
    const tools = ["workiq-fetch", "workiq-retrieve", "workiq-ask", "workiq-search_paths", "workiq-fetch_blob"];
    const messages = ["MCP request failed: Transport send error: Client error: HTTP 404 Not Found", "The retrieval request could not be completed. Contact support if the problem persists.",
        "MCP server 'cc-x': McpError: MCP error 1004: Work IQ took too long to respond", null];
    const rows = [], scenarios = [];
    for (let i = 0; i < 40; i++) {
        const id = `s-${i % 20}`, call = `c-${i}`, at = new Date(Date.UTC(2026, 10, 4 + (i % 30), 10)).toISOString();
        const message = messages[i % messages.length], tool = tools[i % tools.length];
        rows.push({ scenarioId: id, toolCallId: call, startedAt: at, tool, endpoint: { path: `/op/${i % 7}`, queryShape: ["$select"] }, outcome: "failure",
            workload: "Files", sourceOrigin: "app", durationMs: 1000 + i * 137 });
        let scenario = scenarios.find(item => item.scenarioId === id);
        if (!scenario) scenarios.push(scenario = { scenarioId: id, interactionBookmark: BOOKMARK, cardVisibilityRef: cardRef(id), toolCalls: [],
            failureFacts: { ...FACTS, failures: [] } });
        scenario.toolCalls.push({ toolCallId: call, toolSucceeded: false, failureEvidence: { reason: "error-code-recorded", code: message ? "failure" : "accessDenied",
            diagnostic: { status: message ? "recorded" : "text-excluded", code: "failure", message } } });
        scenario.failureFacts.failures.push({ ...FACTS.failures[0], toolCallIds: [call], tool, kind: ["delivery", "service", "timeout", "access"][i % 4],
            limit: "Copilot couldn't deliver the call to Work IQ, so Work IQ never ran it. The address Copilot uses for the Work IQ connector answered with this error." });
    }
    for (let i = 0; i < 200; i++) rows.push({ scenarioId: `s-${i % 20}`, toolCallId: `ok-${i}`, startedAt: new Date(Date.UTC(2026, 10, 4 + (i % 30), 12)).toISOString(),
        tool: tools[i % tools.length], endpoint: { path: `/op/${i % 7}` }, outcome: "success", workload: ["Files", "Search", "Mail"][i % 3], durationMs: 2000 + i });
    const server = await listen(async (req, res) => {
        for await (const chunk of req) void chunk;
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/session") return res.end(JSON.stringify({ capability: CAPABILITY }));
        const count = outcome => rows.filter(row => row.outcome === outcome).length;
        res.end(JSON.stringify({ revision: 1, scenarios, analytics: { unit: "Work IQ tool calls", calls: rows,
            totals: { total: rows.length, success: count("success"), failure: count("failure"), unknown: 0, successRate: { percent: count("success") / rows.length * 100 } },
            groups: tools.map(tool => ({ label: tool, total: rows.filter(row => row.tool === tool).length, success: rows.filter(row => row.tool === tool && row.outcome === "success").length,
                failure: rows.filter(row => row.tool === tool && row.outcome === "failure").length, duration: { p50Ms: 2400, p95Ms: 9000 } })),
            timeSeries: { bucket: "day", points: Array.from({ length: 30 }, (_, d) => ({ from: `2026-11-${String(4 + d).padStart(2, "0")}`, to: `2026-11-${String(4 + d).padStart(2, "0")}`, total: 8, success: 6, failure: 2 })) } } }));
    });
    try {
        const { guide } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
        const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }), now: () => new Date("2026-12-03T12:00:00Z"),
            timeContext: () => ({ timeZone: "America/Los_Angeles", locale: "en-US" }) });
        const size = value => JSON.stringify(value).length;
        for (const [name, tool, input, run] of [["failures, 30 days", "wire_find_failures", { days: 30 }, () => evidence.findFailures({ days: 30 })],
            ["failures, limit 1", "wire_find_failures", { days: 30, limit: 1 }, () => evidence.findFailures({ days: 30, limit: 1 })],
            ["Analyze, 30 days by tool", "wire_query", { days: 30 }, () => evidence.query({ days: 30 })]]) {
            const result = guide(tool, input, await run());
            assert.ok(size(result) <= 14 * 1024, `${name}: ${size(result)} bytes is over the 14 KB budget`);
        }
        const limited = guide("wire_find_failures", { days: 30, limit: 1 }, await evidence.findFailures({ days: 30, limit: 1 }));
        const every = [...limited.groups, ...(limited.otherGroups ?? [])];
        assert.equal(every.reduce((sum, group) => sum + group.count, 0), 40, "a limited result still lists every failure group");
        assert.ok(every.every(group => group.kind && limited.kinds[group.kind]), "and each group's kind, with what it means");
        assert.equal(limited.failures, undefined, "per-call details only when asked for");
        const detailed = guide("wire_find_failures", { days: 30, details: true }, await evidence.findFailures({ days: 30, details: true }));
        assert.ok(detailed.failures.length >= 1 && detailed.omitted === 40 - detailed.failures.length, "details lists the most recent calls and says how many it left out");
        assert.ok(size(detailed) <= 14 * 1024, `details: ${size(detailed)} bytes is over the 14 KB budget`);
    } finally {
        await server.close();
    }
});
test("every tool the plugin declares is registered with exactly the declared metadata, and has a handler", async () => {
    const manifest = JSON.parse(readFileSync(new URL("../../plugin/com.github.copilot/extensions/wire/extension.json", import.meta.url), "utf8"));
    const source = readFileSync(new URL("../../plugin/com.github.copilot/extensions/wire/extension.mjs", import.meta.url), "utf8");
    // The app withdraws a tool whose registration differs from its declaration, so registration must be the declaration itself.
    assert.match(source, /tools: \{ definitions: manifest\.tools\.map\(tool\) \}/, "tools are registered from extension.json, never redefined in code");
    assert.match(source, /function tool\(definition\) \{\s*return \{\s*\.\.\.definition,\s*handler:/, "registration only adds a handler to the declaration");
    const handlers = /const handlers = \{([\s\S]*?)\n\};/.exec(source)[1];
    const names = manifest.tools.map(item => item.name);
    assert.deepEqual([...handlers.matchAll(/^\s*(wire_\w+):/gm)].map(match => match[1]).sort(), [...names].sort(), "every declared tool has a handler, and no other");
    for (const item of manifest.tools) {
        assert.ok(item.description && item.parameters?.type === "object", `${item.name} declares a description and an object schema`);
        for (const [key, property] of Object.entries(item.parameters.properties ?? {})) assert.ok(property.type || property.enum || property.anyOf, `${item.name}.${key} has a type`);
    }
});
test("every plugin skill loads: its frontmatter is plain YAML and its references exist", async () => {
    const root = new URL("../../plugin/skills/", import.meta.url);
    const names = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
    assert.ok(names.length >= 9);
    for (const name of names) {
        const text = readFileSync(new URL(`${name}/SKILL.md`, root), "utf8").replaceAll("\r\n", "\n");
        const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
        assert.ok(front, `${name} has frontmatter`);
        const fields = Object.fromEntries(front.split("\n").map(line => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]));
        assert.equal(fields.name, name);
        // An unquoted ": " or " #" inside a plain YAML value breaks the whole skill, which then never loads.
        assert.doesNotMatch(fields.description, /: | #/, `${name}'s description is a plain YAML scalar`);
        for (const [, link] of text.matchAll(/\]\(((?:\.\.\/|references\/)[^)#]+)\)/g)) {
            await open(new URL(`${name}/${link}`, root)).then(file => file.close(), () => assert.fail(`${name} links to a missing ${link}`));
        }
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

test("WIRE agent tools say plainly when WIRE is too busy to answer, with WIRE's own reason", async () => {
    const { toolResult } = await import("../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs");
    const reason = "Too many active local panels. Close unused panels or wait for inactive panel connections to expire.";
    const server = await listen((req, res) => { res.statusCode = 429; json({ error: reason })(req, res); });
    try {
        const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }) });
        const result = await toolResult("wire_find_failures", {}, () => evidence.findFailures({}));
        assert.equal(result.resultType, "failure");
        assert.deepEqual(JSON.parse(result.textResultForLlm), {
            responseType: "error",
            message: "wire_busy: WIRE is busy right now and turned this request away.",
            recorded: `${reason} (WIRE answered 429.)`,
            next: "Close WIRE tabs and panels you aren't using, wait a minute, then ask again.",
        });
    } finally {
        await server.close();
    }
});

test("the WIRE agent opens only WIRE pages it could have produced", () => {
    const analyze = views.analyze({ from: "2026-12-01", to: "2026-12-03", outcomes: ["failure"], workloads: ["Mail"], origins: ["app", "cli-wsl"] });
    assert.equal(analyze, "/analyze?from=2026-12-01&to=2026-12-03&origins=app%2Ccli-wsl&service=Mail&result=failure");
    assert.equal(safeView(analyze), analyze);
    assert.equal(safeView(views.request(BOOKMARK)), `/request?record=${BOOKMARK}`);
    for (const unsafe of ["https://example.com/analyze", "//example.com/analyze", "/api/export", "/analyze?token=x", "/request?record=../x",
        "/analyze?from=yesterday", "/analyze#x", "analyze"]) assert.equal(safeView(unsafe), null, unsafe);
});

test("the WIRE panel's Analyze page, cards and last-clicked card resolve 'this card' from WIRE", async () => {
    const other = BOOKMARK.replace(/.$/, "1"), third = BOOKMARK.replace(/.$/, "2");
    const summaries = { [BOOKMARK]: { problems: 3 }, [other]: { problems: 0 }, [third]: { problems: 1 } };
    const read = [];
    const evidence = { cards: async records => { read.push(records); return records.map(record => ({ record, ...summaries[record] })); } };
    const view = createCurrentView({ evidence, findWire: async () => ({ origin: "http://127.0.0.1:4000" }) });
    assert.equal((await view.describe()).open, false);
    assert.match((await view.describe()).note, /Don't ask for a link, and don't look for it outside WIRE/);
    // WIRE shows Analyze at "/" with parameters the agent never produces; the page still counts.
    view.update("/?range=custom&from=2026-12-03&to=2026-12-03&chart=time&privateView=required", null, { cards: [other, BOOKMARK, "../x"] });
    let seen = await view.describe();
    assert.equal(seen.page, "Analyze");
    assert.equal(seen.view, "/analyze?from=2026-12-03&to=2026-12-03");
    assert.deepEqual(seen.cards.map(card => card.record), [other, BOOKMARK]);
    assert.equal(seen.cardsWithProblems, 1);
    assert.match(seen.note, /One card on screen has problems/);
    view.update("/", null, { cards: [BOOKMARK, third] });
    seen = await view.describe();
    assert.equal(seen.cardsWithProblems, 2);
    assert.match(seen.note, /ask_user.*choices.*Don't ask for a link/);
    view.update("/", null, { cards: [BOOKMARK, third], focused: third });
    seen = await view.describe();
    assert.equal(seen.focused.record, third);
    assert.match(seen.note, /card the user last clicked/);
    view.update(`/request?record=${BOOKMARK}`, BOOKMARK, { cards: [third] });
    seen = await view.describe();
    assert.equal(seen.focused.record, BOOKMARK);
    assert.match(seen.note, /open in the WIRE reader/);
    assert.deepEqual(read.at(-1), [BOOKMARK, third]);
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

test("WIRE agent Search runs WIRE's own literal search and says what it couldn't read", async () => {
    const seen = [];
    let streamResponse;
    const server = await listen(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        seen.push({ url: req.url, body: body ? JSON.parse(body) : null });
        if (req.url === "/api/session") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ capability: CAPABILITY })); }
        if (req.url === "/api/search/events") {
            streamResponse = res;
            res.writeHead(200, { "Content-Type": "application/x-ndjson" });
            return res.write(JSON.stringify({ event: "connected" }) + "\n");
        }
        if (req.url === "/api/search/query") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ state: "queued" }));
            const { requestId, query } = JSON.parse(body);
            if (query === "moving") {
                // Collection changed the activity mid-search the first time; the second answer is current.
                if (requestId === 1) return streamResponse.write(JSON.stringify({ event: "status", requestId, state: "stale" }) + "\n");
                streamResponse.write(JSON.stringify({ event: "results", requestId, matches: { total: 0, hits: [] } }) + "\n");
                return streamResponse.write(JSON.stringify({ event: "status", requestId, state: "complete" }) + "\n");
            }
            streamResponse.write(JSON.stringify({ event: "results", requestId: 1, matches: { total: 3, hits: [
                { type: "interaction", category: "Interactions", title: "Plan the review", excerpt: "…the review…", target: { kind: "route", href: "#request?request=history-a-b" } },
                { type: "interaction", category: "Interactions", title: "Plan the review", excerpt: "…the review…", target: { kind: "route", href: "#request?request=history-a-b" } },
                { type: "service", category: "Services", title: "Calendar", excerpt: "Calendar", target: { kind: "route", href: "#analyze?layer=tool&scope=all&services=Calendar" } }] } }) + "\n");
            streamResponse.write(JSON.stringify({ event: "status", requestId: 1, state: "partial", status: { corpus: { issues: [{ code: "unauthorized", types: ["reply"] }] } } }) + "\n");
            return;
        }
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/snapshot") return res.end(JSON.stringify({ scenarios: [{ scenarioId: "history-a-b", interactionBookmark: BOOKMARK,
            userPrompt: { sourceTimestamp: "2026-12-03T17:01:00Z" } }] }));
        res.end("{}");
    });
    try {
        const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }), timeContext: () => ({ timeZone: "UTC", locale: "en-US" }) });
        const result = await evidence.search({ query: "review" });
        assert.deepEqual(seen.find(item => item.url === "/api/search/query").body, { schemaVersion: 3, purpose: "navigation", query: "review", requestId: 1 });
        assert.equal(result.total, 3);
        assert.deepEqual(result.coverage.unreadableSources.map(({ userCan, ...rest }) => rest), [{ reason: "unauthorized", type: "reply", sources: 1 }]);
        assert.match(result.coverage.unreadableSources[0].userCan, /nothing needs fixing/, "says plainly what the user can do about text Search skipped");
        assert.deepEqual([result.matches.length, result.matches[0].count, result.matches[0].recorded, result.matches[0].evidenceUrl],
            [2, 2, "Dec 3, 5:01 PM", `${server.origin}/request?record=${BOOKMARK}`], "the same text twice in one interaction is one line, with its time and link");
        assert.equal(result.matches[0].interactionId, "history-a-b");
        assert.equal(result.matches[0].wireView, undefined, "WIRE's private interaction routes aren't reopened by address");
        assert.equal(result.matches[1].wireView, "/analyze?layer=tool&scope=all&services=Calendar");
        assert.ok(seen.some(item => item.url === "/api/session/release"));
        assert.equal(result.note, undefined);
        const moving = await evidence.search({ query: "moving" });
        assert.deepEqual([moving.state, moving.total, moving.coverage.complete], ["complete", 0, true], "a stale search is asked again");
        assert.match(moving.note, /no match.*don't look for it outside WIRE/i);
        await assert.rejects(evidence.search({ query: " " }), { code: "invalid_query" });
    } finally {
        streamResponse?.end();
        await server.close();
    }
});

test("the WIRE agent builds report drafts through WIRE and never prepares or saves", async () => {
    const seen = [];
    let version = 1, drafts = [], conflictOnce = true;
    const server = await listen(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        const input = body ? JSON.parse(body) : null;
        seen.push({ url: req.url, input });
        res.setHeader("Content-Type", "application/json");
        const catalog = () => ({ version: `v${version}`, drafts: drafts.map(d => ({ ...d, unavailable: 0 })) });
        if (req.url === "/api/session") return res.end(JSON.stringify({ capability: CAPABILITY }));
        if (req.url === "/api/report-drafts/list") return res.end(JSON.stringify(catalog()));
        if (req.url === "/api/report-drafts/edit") {
            if (input.expected !== `v${version}`) { res.statusCode = 409; return res.end(JSON.stringify({ error: "The draft changed." })); }
            if (input.scenarioId === "s-2" && conflictOnce) { conflictOnce = false; version++; res.statusCode = 409; return res.end(JSON.stringify({ error: "The draft changed." })); }
            let draft = input.name ? null : drafts.find(d => d.id === input.id);
            if (input.name) { draft = { id: "d-1", name: input.name, scenarioIds: [] }; drafts.push(draft); }
            if (input.included && !draft.scenarioIds.includes(input.scenarioId)) draft.scenarioIds.push(input.scenarioId);
            version++;
            return res.end(JSON.stringify({ catalog: catalog(), draftId: draft.id }));
        }
        res.end("{}");
    });
    try {
        const evidence = createWireEvidence({ findWire: async () => ({ origin: server.origin }) });
        const result = await evidence.editReportDraft({ name: "Timeouts this week", interactionIds: ["s-1", "s-2"] });
        assert.deepEqual(result.draft, { id: "d-1", name: "Timeouts this week", interactions: 2, unavailable: 0 });
        assert.deepEqual(result.added, ["s-1", "s-2"]);
        assert.deepEqual(result.skipped, []);
        assert.equal(result.wireView, "/reports");
        const edits = seen.filter(item => item.url === "/api/report-drafts/edit").map(item => item.input);
        assert.deepEqual(edits[0], { name: "Timeouts this week", scenarioId: "s-1", expected: "v1", included: true });
        assert.equal(edits.at(-1).id, "d-1", "later edits target the created draft, not a second new one");
        assert.ok(seen.every(item => !["/api/preview", "/api/export"].includes(item.url)), "no preparation or Save");
        await assert.rejects(evidence.editReportDraft({ name: "timeouts THIS week", interactionIds: ["s-3"] }), { code: "draft_exists" });
        await assert.rejects(evidence.editReportDraft({ interactionIds: ["s-3"] }), { code: "invalid_draft" });
        assert.equal((await evidence.reportDrafts()).drafts[0].interactions, 2);
    } finally {
        await server.close();
    }
});

test("setup uses Node.js only when nodejs.org's published checksum matches", async () => {
    const { ensureNode } = await import("../../plugin/com.github.copilot/extensions/wire/wire-setup.mjs");
    const toolsDir = await mkdtemp(path.join(os.tmpdir(), "wire-node-"));
    const body = Buffer.from("not really node");
    const fetchImpl = async url => ({
        ok: true, status: 200,
        json: async () => [{ version: "v24.9.0", lts: "Krypton" }],
        text: async () => `${"0".repeat(64)}  node-v24.9.0-win-x64.zip\n`,
        arrayBuffer: async () => body,
    });
    try {
        await assert.rejects(ensureNode({ toolsDir, platform: "win32", arch: "x64", fetchImpl, useSystem: false }), /didn't match its published checksum/);
        assert.deepEqual(await readdir(toolsDir), [], "a mismatched download is never written");
    } finally {
        await rm(toolsDir, { recursive: true, force: true });
    }
});

test("setup finds the Git that the Copilot app installs", async () => {
    const { findGit } = await import("../../plugin/com.github.copilot/extensions/wire/wire-setup.mjs");
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-git-"));
    try {
        for (const version of ["github-copilot-git-2.53.0-3", "github-copilot-git-2.56.1-7"]) {
            await mkdir(path.join(root, version, "cmd"), { recursive: true });
            await writeFile(path.join(root, version, "cmd", "git.exe"), "");
        }
        const found = await findGit({ platform: "linux-without-git", localAppData: root });
        assert.equal(found, null, "the bundled Git is a Windows fallback only");
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("the plugin's version and marketplace pin follow the WIRE release", async () => {
    const { marketplaceFor, pluginReleaseProblems } = await import("../../lib/plugin-release.mjs");
    const manifest = JSON.parse(readFileSync(new URL("../../plugin/plugin.json", import.meta.url), "utf8"));
    const marketplace = JSON.parse(readFileSync(new URL("../../.github/plugin/marketplace.json", import.meta.url), "utf8"));
    const tag = marketplace.plugins[0].source.ref;
    assert.deepEqual(pluginReleaseProblems(tag, manifest, marketplace), [], "the committed files agree on one release");
    assert.deepEqual(pluginReleaseProblems("v9.9.9", manifest, marketplace).length, 3);
    assert.deepEqual(marketplaceFor("v1.2.3", "d").plugins[0].source, { source: "github", repo: "likamrat/wire", ref: "v1.2.3", path: "plugin" });
    assert.throws(() => marketplaceFor("main", "d"), /release tag/);
    assert.equal(marketplaceFor("v1.2.4-plugin.1", "d").plugins[0].version, "1.2.4-plugin.1");
    assert.throws(() => marketplaceFor("v1.2.4-beta.1", "d"), /release tag/);
});
