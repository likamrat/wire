import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { chooseTheme, fixture, navigateMain, navigateSettings, privateFixture } from "../support/helpers.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";

// Invented records: one interaction with a result Copilot handed over as a file and a failed call, and one saved before WIRE kept these facts.
function records() {
    const kept = fixture("facts-kept"), older = fixture("facts-older");
    const call = kept.toolCalls[0];
    kept.chatSetup = { version: 1, copilotVersion: "1.0.200", reasoningEffort: "high" };
    kept.toolCalls = [
        { ...call, toolCallId: "large", completionEventId: "large-end", completedAt: "2026-09-30T12:00:05.000Z", startedAt: "2026-09-30T12:00:01.000Z",
            copilotFacts: { version: 1, status: "recorded", savedToFile: { originalBytes: 33062 }, largeResultLimitBytes: 20480,
                contextTokenLimit: 200000, contextTokens: 38211 } },
        { ...call, toolCallId: "failed", startEventId: "failed-start", completionEventId: "failed-end", completedAt: "2026-09-30T12:00:09.000Z",
            startedAt: "2026-09-30T12:00:06.000Z", toolSucceeded: false, reportedOutcome: "failed", apiResults: [],
            failureEvidence: { version: 1, reason: "error-code-recorded", code: "InternalServerError", messageStatus: "not-supplied", messageSignal: null },
            copilotFacts: { version: 1, status: "recorded", failure: { category: "server_error", stage: "invoke" } } },
        // Copilot sent this result to a file too; WIRE measured only the text the call put in the chat.
        { ...call, toolCallId: "measured", startEventId: "measured-start", completionEventId: "measured-end", completedAt: "2026-09-30T12:00:12.000Z",
            startedAt: "2026-09-30T12:00:10.000Z", returnedTextBytes: 869, usageContextLinked: true,
            copilotFacts: { version: 1, status: "recorded", savedToFile: { originalBytes: 1354617 }, largeResultLimitBytes: 20480 } },
    ];
    older.toolCalls = [{ ...older.toolCalls[0], completionEventId: "older-end", completedAt: "2026-09-30T12:00:05.000Z" }];
    older.capturedAt = "2026-09-29T12:00:00.000Z";
    return [kept, older];
}

test("the reader shows Copilot's call facts and chat setup in its existing groups, and says when they weren't kept", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records());
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    const open = async id => {
        await page.locator(`.request-row[data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        await page.locator("#requestContent [data-tool-call-id]").first().waitFor();
    };
    await expect(page.locator("#activityList")).not.toContainText(/as a file|effort/i);
    await open("facts-kept");
    const reader = page.locator("#requestContent"), large = reader.locator('[data-tool-call-id="large"]'), failed = reader.locator('[data-tool-call-id="failed"]');
    await expect(large.locator(".reader-large-result")).toHaveText(/Result\s*Large \(32 KB\) · the AI got it as a file instead of reading it in the chat/);
    await expect(failed.locator(".reader-large-result")).toHaveCount(0);
    await expect(failed.locator(".reader-failure-kind")).toContainText("· Copilot recorded a server error during the call");
    for (const call of [large, failed]) if (await call.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await call.locator(".reader-call-toggle").click();
    await expect(large.locator(".reader-copilot-details")).toContainText("Copilot puts results over 20 KB in a file instead of in the chat.");
    await expect(large.locator(".reader-copilot-details")).toContainText("19.1% (38,211 of 200,000 tokens) when this call finished");
    await expect(failed.locator(".reader-copilot-details")).toContainText("Server error (server_error), during the call (invoke)");
    await expect(failed.locator(".reader-copilot-details")).toContainText("How full the chat wasNot recorded");
    // The file's original size never reads as the chat's returned text, and a result sent to a file never reads as size unavailable.
    const measured = reader.locator('[data-tool-call-id="measured"]');
    if (await measured.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await measured.locator(".reader-call-toggle").click();
    await expect(large.locator(".technical-detail")).toContainText("Returned textNot measured in the chat; the full result (32 KB) went to a file");
    await expect(measured.locator(".technical-detail")).toContainText("Returned text869 bytes (~217 tokens) in the chat; the full result (1.3 MB) went to a file");
    await expect(failed.locator(".technical-detail")).toContainText("Returned textSize unavailable");
    const usage = reader.locator('[data-reader-section="usage"]');
    const jump = page.locator(".reader-toolbar").getByRole("button", { name: "Tokens", exact: true });
    await jump.focus(); await jump.press("Enter");
    await expect(usage.locator("h2")).toBeFocused();
    await expect(usage).toContainText("Work IQ calls put 869 bytes (~217 tokens) of text in the chat. Measured for 1 of 3 calls. 2 calls' full results went to a file instead of the chat.");
    await expect(usage.locator(".usage-timeline")).toContainText("869 bytes (~217 tokens) of returned text in the chat; the full result (1.3 MB) went to a file");
    const source = reader.locator('[data-reader-section="source"]');
    await source.getByRole("button", { name: "Interaction details", exact: true }).click();
    // An absent request is not a recorded request that omitted its effort.
    await expect(source.locator(".interaction-model-fact .reader-model-effort")).toHaveText("WIRE has no matching model request for this prompt.");
    await expect(source).toContainText("Starting effortHigh");
    await expect(source).toContainText("Copilot version1.0.200");
    await page.locator("#closeContextSidebar").click();
    await open("facts-older");
    const older = reader.locator('[data-tool-call-id="test-call-facts-older"]');
    await expect(older.locator(".reader-large-result")).toHaveCount(0);
    if (await older.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await older.locator(".reader-call-toggle").click();
    await expect(older.locator(".reader-copilot-details")).toContainText("Not kept: WIRE saved this call before it kept these details.");
    await expect(source.locator(".interaction-model-fact .reader-model-effort")).toHaveText("WIRE has no matching model request for this prompt.");
    await expect(source).toContainText("Copilot versionNot kept");
    assert.deepEqual(errors, []);
});

// Invented Work IQ plugin records for the app source: the summary names only the latest check, and the full record an earlier one.
const plugin = { id: "workiq@copilot-plugins", name: "workiq", marketplace: "copilot-plugins", version: "3.0.0", enabled: true, mcpConfig: "read",
    servers: [{ name: "workiq", transport: "http", address: "https://workiq.example.test/mcp", enabled: true }] };
const earlier = { observedAt: "2026-09-30T11:00:00.000Z", confirmedAt: "2026-09-30T12:30:00.000Z", plugins: [plugin] };
const latest = { observedAt: "2026-09-30T13:00:00.000Z", confirmedAt: "2026-09-30T14:00:00.000Z", plugins: [] };
const workIq = details => ({ basis: "collection-time", recordedSince: "2026-09-29T20:00:00.000Z", current: latest, lastReadProblem: null,
    managedConnectorAddress: "not-in-local-configuration", ...(details ? { spans: [earlier, latest] } : { spans: [latest], spanCount: 2 }) });

for (const frontend of ["react", "bundled"]) test(`Sources keeps the server setting ahead of a wrapping Work IQ address (${frontend})`, async t => {
    const { runtime } = await searchFixture(t, { records: records(), reply: false, cliDetection: {}, frontend });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const address = "https://regional-workspace.services.example.test/teams/research-and-planning/shared-workspace/operations/calendar/mcp";
    const current = { ...latest, plugins: [{ ...plugin, servers: [{ ...plugin.servers[0], address, enabled: false }] }] };
    const withPlugin = data => ({ ...data, sources: { ...data.sources,
        app: { ...data.sources?.app, workIq: { ...workIq(false), current, spans: [current] } },
        "cli-windows": { ...data.sources?.["cli-windows"], workIq: { ...workIq(false), current: earlier, spans: [earlier] } },
    } });
    await page.route(/\/api\/(collection\/status|snapshot)$/, async route => {
        const response = await route.fetch(), body = await response.json();
        await route.fulfill({ response, json: body.collection ? { ...body, collection: withPlugin(body.collection) } : withPlugin(body) });
    });
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await navigateMain(page, "settings");
    await navigateSettings(page, "connection");
    const facts = page.locator("#sourceWorkIqFacts");
    await expect(facts).toBeVisible();
    const toggle = page.locator("#connectionSourceToggle");
    await toggle.press("Enter");
    await expect(facts).toBeHidden();
    await toggle.press("Enter");
    await expect(toggle).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    if (process.env.WIRE_VISUAL_PROOF) for (const theme of ["light", "dark"]) {
        await page.setViewportSize({ width: 1440, height: 960 });
        await chooseTheme(page, theme);
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 960 });
            await facts.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
            await page.screenshot({ path: `${process.env.WIRE_VISUAL_PROOF}\\${frontend}-sources-${width}-${theme}.png`, animations: "disabled" });
        }
    }
    await page.setViewportSize({ width: 390, height: 960 });
    await expect(facts.locator("dt")).toHaveText(["Plugin", "Plugin setting", "MCP server", "Server setting", "Connection type", "Address"]);
    await expect(facts.locator("dd")).toHaveText(["workiq@copilot-plugins 3.0.0", "On", "workiq", "Off in Copilot", "HTTP", address]);
    const where = facts.getByText(address, { exact: true });
    assert.ok(await where.evaluate(node => node.clientHeight > parseFloat(getComputedStyle(node).lineHeight) && node.scrollWidth <= node.clientWidth));
    assert.ok((await facts.getByText("Off in Copilot").boundingBox()).y < (await where.boundingBox()).y);
    await page.locator("#cliWindowsSourceToggle").press("Enter");
    await expect(page.locator("#cliWindowsWorkIqFacts dd")).toHaveText(["workiq@copilot-plugins 3.0.0", "On", "workiq", "On in Copilot", "HTTP", plugin.servers[0].address]);
});

test("Settings and the reader show each source's Work IQ plugin as collection checks recorded it, never today's value for an earlier call", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const [kept, older] = records();
    older.toolCalls[0].startedAt = "2026-09-29T12:00:01.000Z";
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [kept, older]);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    const detailed = [];
    await page.route("**/api/collection/status", async route => {
        const details = route.request().postDataJSON()?.details === true, response = await route.fetch(), body = await response.json();
        if (details) detailed.push(true);
        await route.fulfill({ response, json: { ...body, sources: { ...body.sources, app: { ...body.sources?.app, workIq: workIq(details) } } } });
    });
    await page.route("**/api/snapshot", async route => {
        const response = await route.fetch(), body = await response.json();
        await route.fulfill({ response, json: { ...body, collection: { ...body.collection,
            sources: { ...body.collection?.sources, app: { ...body.collection?.sources?.app, workIq: workIq(false) } } } } });
    });
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    const open = async id => {
        await page.locator(`.request-row[data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        await page.locator("#requestContent [data-tool-call-id]").first().waitFor();
    };
    const reader = page.locator("#requestContent"), source = reader.locator('[data-reader-section="source"]');
    await open("facts-kept");
    await source.getByRole("button", { name: "Interaction details", exact: true }).click();
    // The calls ran before the latest check the summary names, so the reader reads the full record instead of guessing.
    await expect(source.locator(".reader-workiq dt")).toHaveText(["Plugin", "Plugin setting", "MCP server", "Server setting", "Connection type", "Address"]);
    await expect(source.locator(".reader-workiq dd")).toHaveText(["workiq@copilot-plugins 3.0.0", "On", "workiq", "On in Copilot", "HTTP", plugin.servers[0].address]);
    assert.equal(detailed.length > 0, true);
    await page.locator("#closeContextSidebar").click();
    await open("facts-older");
    await expect(source.locator(".reader-workiq dd")).toHaveText(/^Not recorded: WIRE started noting this on Sep 29, 2026, 8:00\s?PM, after this call$/);
    await page.goto(new URL("/settings?section=connection", runtime.url).href);
    const app = page.locator("#sourceWorkIq");
    await expect(app).toBeVisible();
    await expect(app.locator("#sourceWorkIqSince")).toHaveText(/^Recorded since Sep 30, 2026, 1:00\s?PM$/);
    await expect(app.locator("#sourceWorkIqFacts")).toHaveText("PluginNone installed in this source's Copilot homeMCP serverNot on this device: a GitHub-managed Work IQ connection isn't defined locally");
    assert.deepEqual(errors, []);
});

test("the reader shows how a request ended, who ended it, its history trims, model switches and each call's agent, from Copilot's record", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const [kept, older] = records();
    kept.runFacts = { version: 1, seenFromPrompt: true, gaps: false, closedBy: null, closedAt: null, lastWorkAt: "2026-09-30T12:00:12.000Z", omittedEvents: 0, events: [
        { eventId: "switch", at: "2026-09-30T12:00:00.500Z", kind: "model-switch", scope: "main", from: "invented-model-a", to: "invented-model-b", source: "model_picker" },
        { eventId: "trim", at: "2026-09-30T12:00:09.500Z", kind: "compaction", scope: "main", trigger: "threshold", success: true, preTokens: 150000, postTokens: 40000 },
        { eventId: "limit", at: "2026-09-30T12:00:13.000Z", kind: "error", scope: "main", errorType: "rate_limit", errorCode: "user_model_rate_limited", statusCode: 429,
            serviceRequestId: "invented-service-request", message: { status: "recorded", text: "Invented rate limit." } },
        { eventId: "skill", at: "2026-09-30T12:00:00.800Z", kind: "skill-loaded", scope: "main", skillName: "wire-analyze", source: "plugin", trigger: "agent-invoked", pluginName: "wire" },
    ], skillsFromPrompt: true, earlierSkills: { complete: true, omitted: 0, loads: [{ eventId: "earlier-skill", at: "2026-09-30T11:00:00.000Z", skillName: "workiq", source: "plugin", trigger: "agent-invoked", pluginName: "workiq" }] } };
    kept.toolCalls = kept.toolCalls.map(call => ({ ...call, ...(call.toolCallId === "large" ? { nextPage: { version: 1, status: "unavailable", reason: "saved-to-file" } } : {}),
        agentAttribution: call.toolCallId === "measured"
        ? { version: 1, scope: "sub-agent", basis: "sub-agent-start", agentName: "explore", agentDisplayName: "Explore" }
        : { version: 1, scope: "main", basis: "no-selection-recorded" } }));
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [kept, older]);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    const open = async id => {
        await page.locator(`.request-row[data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        await page.locator("#requestContent [data-tool-call-id]").first().waitFor();
    };
    await open("facts-kept");
    const reader = page.locator("#requestContent");
    await expect(reader.locator(".reader-run-ending")).toHaveText("How it endedStopped by a Copilot limit: Rate limit (user_model_rate_limited, HTTP 429): Invented rate limit.Ended byCopilot");
    const call = id => reader.locator(`[data-tool-call-id="${id}"]`);
    await expect(call("measured").locator(".reader-call-agent")).toHaveText("AgentSub-agent Explore");
    await expect(call("large").locator(".reader-call-agent")).toHaveCount(0);
    for (const id of ["large", "failed"]) if (await call(id).locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await call(id).locator(".reader-call-toggle").click();
    await expect(call("large").locator(".reader-call-run")).toContainText("AgentMain agent (Copilot recorded no agent selection in this chat)");
    await expect(call("large").locator(".reader-call-run")).toContainText("Next pageNext page unknown: the result went to a file, so WIRE couldn't read its page information");
    // The same request fetched again names the earlier call and what came between, as order only.
    const repeat = call("measured").locator(".reader-fetch-repeat");
    await expect(repeat).toContainText("FollowsCall #2 · Fetched again: the same request as an earlier call in this request, not a next page");
    await expect(repeat.locator(".reader-fetch-sequence")).toHaveText("Came after an earlier call to the same operation whose result was too large and went to a file. Copilot trimmed the chat history (compaction) between the earlier call and this one. WIRE shows the order these happened in, not the reason.");
    await repeat.getByRole("button", { name: "Call #2" }).click();
    await expect(call("failed").locator(".reader-call-toggle")).toBeFocused();
    await expect(call("failed").locator(".reader-call-run")).toContainText("Ended byThe Work IQ server");
    const source = reader.locator('[data-reader-section="source"]');
    await source.getByRole("button", { name: "Interaction details", exact: true }).click();
    const facts = source.locator(".reader-run-facts");
    await expect(facts).toContainText("Copilot summarized the chat history because the chat was getting full (150,000 → 40,000 tokens)");
    await expect(facts).toContainText("Model switched from invented-model-a to invented-model-b, by you");
    // Copilot's own error, with the IDs its server logs use, reads with how the run ended.
    // The skill Copilot loaded for this request, apart from one loaded earlier in the chat; never on a call.
    await expect(facts).toContainText(/Skills loaded[^;]*: wire-analyze \(plugin wire, Copilot chose it\)Loaded earlier in this chatworkiq \(plugin workiq, Copilot chose it\)/);
    await expect(reader.locator("[data-tool-call-id]").filter({ hasText: "wire-analyze" })).toHaveCount(0);
    await page.locator("#closeContextSidebar").click();
    await open("facts-older");
    await expect(reader.locator(".reader-run-ending")).toHaveText("How it endedNot kept: WIRE read this request before it kept how runs end");
    await reader.locator('[data-reader-section="source"]').getByRole("button", { name: "Interaction details", exact: true }).click();
    await expect(reader.locator(".reader-run-facts")).toHaveText("History trimmedNot keptModel switchesNot keptSkills loadedNot kept");
    assert.deepEqual(errors, []);
});

test("Call details gives Copilot's experiment signal for each call: present, no positive signal, or not available, even when its other details weren't recorded", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const [kept, older] = records();
    kept.toolCalls = kept.toolCalls.map(call => call.toolCallId === "large" ? { ...call, copilotFacts: { ...call.copilotFacts, experimentSignal: "on" } }
        : call.toolCallId === "failed" ? { ...call, copilotFacts: { version: 1, status: "not-recorded", experimentSignal: "off-or-not-reported" } } : call);
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [kept, older]);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await page.locator('.request-row[data-view-key="request:facts-kept"] .card-glance-open').press("Enter");
    const reader = page.locator("#requestContent"), call = id => reader.locator(`[data-tool-call-id="${id}"]`);
    await call("large").waitFor();
    for (const id of ["large", "failed", "measured"]) if (await call(id).locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await call(id).locator(".reader-call-toggle").click();
    const details = id => call(id).locator(".reader-copilot-details");
    await expect(details("large")).toContainText("Experiment signalSignal present: Copilot's service sent its experiment signal for the AI request behind this call. Copilot doesn't record which experiment.");
    await expect(details("failed")).toContainText("Copilot didn’t record the chat fullness, file size or failure details for this call.");
    await expect(details("failed")).toContainText("Experiment signalNo positive experiment signal reported for the AI request behind this call. That doesn't rule one out.");
    await expect(details("measured")).toContainText("Experiment signalNot available: WIRE has no record of Copilot's experiment signal for this call.");
    await expect(reader).not.toContainText(/treatment|assigned|experiment name/i);
    assert.deepEqual(errors, []);
});

test("the reader shows the effort Copilot recorded on each call's model request apart from the chat's starting effort", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const [kept, older] = records();
    // The debug-facts producer's per-request effort reading, as the snapshot carries it (its own test proves the production).
    const effort = { large: { status: "recorded", effort: "medium", model: "invented-model", at: "2026-09-30T12:00:00.800Z", plain: "Medium effort, recorded on the model request that made this call" },
        failed: { status: "not-recorded", effort: null, model: "invented-model", at: "2026-09-30T12:00:05.500Z", plain: "Not recorded: Copilot's record of the model request behind this call has no effort level" },
        measured: { status: "unlinked", reason: "no-link", effort: null, model: null, at: null, plain: "Not linked: Copilot's records don't tie this call to one model request" } };
    const summary = { requests: [{ at: "2026-09-30T12:00:00.800Z", model: "invented-model", effort: "medium", status: "recorded", linkedCalls: 1 },
        { at: "2026-09-30T12:00:05.500Z", model: "invented-model", effort: null, status: "not-recorded", linkedCalls: 1 }],
        distinct: ["medium"], plain: "Effort on this request's 2 model calls: medium (1), not recorded (1)" };    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [kept, older]);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/snapshot", async route => {
        const response = await route.fetch(), body = await response.json();
        await route.fulfill({ response, json: { ...body, scenarios: body.scenarios.map(s => s.scenarioId !== "facts-kept" ? s : { ...s, runFactsReading: { ...s.runFactsReading,
            requestEffort: summary, calls: Object.fromEntries(Object.entries(s.runFactsReading.calls).map(([id, value]) => [id, { ...value, requestEffort: effort[id] }])) } }) } });
    });
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await page.locator('.request-row[data-view-key="request:facts-kept"] .card-glance-open').press("Enter");
    const reader = page.locator("#requestContent"), call = id => reader.locator(`[data-tool-call-id="${id}"]`);
    await call("large").waitFor();
    for (const id of ["large", "failed", "measured"]) if (await call(id).locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await call(id).locator(".reader-call-toggle").click();
    await expect(call("large").locator(".reader-call-run")).toContainText("Effort usedMedium effort, recorded on the model request that made this call (invented-model)");
    await expect(call("failed").locator(".reader-call-run")).toContainText("Effort usedNot recorded: Copilot's record of the model request behind this call has no effort level");
    await expect(call("measured").locator(".reader-call-run")).toContainText("Effort usedNot linked: Copilot's records don't tie this call to one model request");
    await expect(reader.locator(".reader-call-agent, .reader-large-result").filter({ hasText: /effort/i })).toHaveCount(0);
    const source = reader.locator('[data-reader-section="source"]');
    await source.getByRole("button", { name: "Interaction details", exact: true }).click();
    // The prompt's model and effort come from its first model request; the chat's start and the differing requests stay secondary.
    const first = source.locator(".interaction-model-fact>div").filter({ hasText: "First model request" });
    await expect(first.locator(".model-name")).toHaveText("invented-model");
    await expect(first.locator(".reader-model-effort")).toHaveText("Medium effort");
    await expect(source).toContainText("Starting effortHigh");
    await expect(source.locator(".reader-effort-used")).toHaveText("Model requestsEffort on this request's 2 model calls: medium (1), not recorded (1)");
    assert.deepEqual(errors, []);
});
