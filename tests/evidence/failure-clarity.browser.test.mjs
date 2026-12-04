import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { retainEvent } from "../../lib/collector.mjs";
import { extractScenarios, managedErrorServers } from "../../lib/history.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { recollectionFixture } from "../collection/recollection-fixture.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";

const cases = [
    ["unsaved", "text-excluded", null, "WIRE did not save the error details"],
    ["path", "text-excluded", "mcp-server-path-not-found", "Work IQ could not find the requested tool server"],
    ["signin", "text-excluded", "workiq-sign-in-required", "Work IQ required sign-in at the time"],
    ["absent", "not-supplied", null, "The tool did not provide an error reason"],
    ["privacy", "sensitive-excluded", null, "Error details omitted for privacy"],
    ["limit", "size-excluded", null, "Error details were too long to save"],
    ["format", "unsupported-format", null, "WIRE could not extract a readable reason from the recorded error"],
    ["legacy", "unqualified", null, "Failure reason unavailable"],
];

test("managed error completions and typed retrieval results keep separate reasons across collection, append and reader restart", async t => {
    const app = await recollectionFixture(t, { collectInitially: false });
    const db = new DatabaseSync(app.dbPath);
    const tools = ["search_paths", "fetch", "retrieve", "fetch", "retrieve", "retrieve", "retrieve"];
    try {
        db.exec(`CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL,
            display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
        for (const [i] of tools.entries()) db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)")
            .run(app.sourceId, `lookup-start-${i}`, "Work IQ");
    } finally { db.close(); }
    const now = Date.now() - 15000, prompt = "Review the invented workshop lookups.";
    const evt = (id, type, data, ms) => ({ id, type, data, timestamp: new Date(now + ms).toISOString() });
    const messages = ["The catalog version is not supported.", "This file version is stale.", "The search index is not ready.",
        null, "The selected search source is unavailable.", "The saved search view has expired.", null];
    const genericInvocation = { code: "ToolExecutionFailed", message: "The tool call did not complete." };
    const specificInvocation = { code: "ChannelClosed", message: "The connection closed while reading the reply." };
    const starts = tools.map((tool, i) => evt(`lookup-start-${i}`, "tool.execution_start", { toolCallId: `lookup-${i}`,
        toolName: `cc-invented-${tool}`, mcpServerName: "cc-invented", mcpToolName: tool,
        arguments: tool === "fetch" ? { entityUrls: ["/me/drive/root/children"] } : { query: "workshop" },
    }, i + 1));
    const retrieval = i => ({ "application/vnd.ms-workiq.retrieval": { results: [], resultCount: 0, stoppedReason: "error",
        error: messages[i], errorCode: `LookupError${i}` } });
    const ends = tools.map((_, i) => evt(`lookup-end-${i}`, "tool.execution_complete", { toolCallId: `lookup-${i}`, success: false,
        ...(i === 6 ? { error: genericInvocation } : i === 5 ? { error: genericInvocation,
            result: { isError: true, content: [{ type: "text", text: JSON.stringify(retrieval(i)) }] } }
        : i === 4 ? { error: specificInvocation, result: { isError: true, structuredContent: retrieval(i) } }
        : { error: { code: "failure", message: "MCP server 'cc-invented': " + JSON.stringify({
            sessionId: "EXCLUDED_SESSION", requestId: "EXCLUDED_REQUEST", ...(i === 3 ? { unexpected: { message: "EXCLUDED_BODY" } }
                : { error: { code: `LookupError${i}`, message: messages[i], innerError: { id: "EXCLUDED_INNER" } } }),
        }) } }),
    }, i + tools.length + 1));
    const append = rows => appendFile(app.files[0], rows.map(r => JSON.stringify(r) + "\n").join(""));
    await append([evt("lookup-prompt", "user.message", { content: prompt }, 0), ...starts]);
    await app.collector.collectNow();
    await append(ends);
    await app.collector.collectNow();
    await app.restart();
    await using browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(app.runtime.url);
    const card = page.locator("#activityList article").filter({ hasText: prompt });
    await expect(card).toContainText(messages[0]);
    for (const message of messages.slice(1).filter(Boolean)) await expect(card).toContainText(message);
    const returned = card.getByRole("listitem", { name: "Call #6 · workiq-retrieve", exact: true });
    await expect(returned).toContainText(`Result error: ${messages[5]} (LookupError5)`);
    await expect(returned).not.toContainText(genericInvocation.message);
    const both = card.getByRole("listitem", { name: "Call #5 · workiq-retrieve", exact: true });
    await expect(both).toContainText(specificInvocation.message);
    await expect(both).toContainText(`Result error: ${messages[4]} (LookupError4)`);
    const only = card.getByRole("listitem", { name: "Call #7 · workiq-retrieve", exact: true });
    await expect(only).toContainText(genericInvocation.message);
    await expect(only).not.toContainText("Result error:");
    await card.getByRole("link", { name: "7 tool calls failed" }).click();
    for (const [i, tool] of tools.entries()) {
        const row = page.locator(`[data-tool-call-id="lookup-${i}"]`);
        await expect(row.locator(".reader-entry-label")).toHaveText(`Call #${i + 1}`);
        const toggle = row.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(row).toContainText(`workiq-${tool}`);
        if (messages[i]) {
            await expect(row).toContainText(messages[i]);
            await expect(row).toContainText(`LookupError${i}`);
        } else if (i === 3) await expect(row.locator(".reader-call-summary")).toContainText("WIRE couldn’t read the error it sent");
        if (i >= 5) {
            await expect(row).toContainText(genericInvocation.code);
            await expect(row).toContainText(genericInvocation.message);
        }
        if (i === 4) await expect(row).toContainText(specificInvocation.message);
        for (const message of messages.filter(m => m && m !== messages[i])) await expect(row).not.toContainText(message);
    }
    const record = (await loadBoardState(app.context)).evidence.find(r => r.userPrompt.text === prompt);
    assert.doesNotMatch(JSON.stringify(record), /EXCLUDED_/);
    assert.ok(record.toolCalls.every(c => c.resultEvidence.statusCode === null && c.apiResults.length === 0));
});

test("Analyze opens each fetch's own returned error when its batch includes a session ID", async t => {
    const app = await searchFixture(t, { records: [], frontend: "react", reply: false });
    const sourceId = randomUUID(), connector = "cc-invented", db = new DatabaseSync(app.config.appDbPath);
    try {
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented file lookups", "chat", null, "local");
        db.exec(`CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL,
            display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
        for (const n of [1, 6]) db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)")
            .run(sourceId, `start-${n}`, "Work IQ");
    } finally { db.close(); }
    const prompt = "Find the invented workshop files.", now = Date.now() - 15000;
    const event = (id, type, data, offset) => ({ id, type, data, timestamp: new Date(now + offset).toISOString() });
    const errors = new Map([
        [1, { code: "ItemNotFound", message: "The workshop folder does not contain this file." }],
        [6, { code: "VersionNotFound", message: "The requested file version is unavailable." }],
    ]);
    const events = [event("session", "session.start", { version: 1, sessionId: sourceId }, 0),
        event("prompt", "user.message", { content: prompt }, 1)];
    for (let n = 1; n <= 6; n++) {
        const error = errors.get(n), toolCallId = `lookup-${n}`;
        events.push(event(`start-${n}`, "tool.execution_start", error ? {
            toolCallId, toolName: `${connector}-fetch`, mcpServerName: connector, mcpToolName: "fetch",
            arguments: { entityUrls: ["/me/drive/root/children", "/me/drive/items/invented"] },
        } : { toolCallId, toolName: "workiq-retrieve", arguments: { query: "Workshop files" } }, 2 * n),
        event(`end-${n}`, "tool.execution_complete", { toolCallId, success: !error, ...(error ? { error: { code: "failure",
            message: `MCP server '${connector}': ` + JSON.stringify({ results: [
                { statusCode: 200, data: { text: "EXCLUDED_FILE_BODY" } }, { statusCode: 404, error: { error } },
            ], sessionId: "EXCLUDED_SESSION", requestId: "EXCLUDED_REQUEST" }),
        } } : {}) }, 2 * n + 1));
    }
    const dir = path.join(app.config.sessionRoot, sourceId);
    await mkdir(dir);
    await writeFile(path.join(dir, "events.jsonl"), events.map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime.collector.collectNow();

    await using browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(app.runtime.url);
    const card = page.locator("#activityList article").filter({ hasText: prompt });
    const open = card.getByRole("link", { name: "2 tool calls failed" });
    await expect(open).toBeVisible();
    for (const { message } of errors.values()) await expect(card).toContainText(message);
    await open.press("Enter");
    for (const [n, { message, code }] of errors) {
        const row = page.locator(`[data-tool-call-id="lookup-${n}"]`);
        await expect(row.locator(".reader-entry-label")).toHaveText(`Call #${n}`);
        const toggle = row.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(row).toContainText("workiq-fetch");
        await expect(row).toContainText("Returned entry 2");
        await expect(row).toContainText(message);
        await expect(row).toContainText(code);
        await expect(row).toContainText("404");
        await expect(row).not.toContainText(errors.get(n === 1 ? 6 : 1).message);
    }
    const { evidence } = await loadBoardState(app.context);
    assert.doesNotMatch(JSON.stringify(evidence), /EXCLUDED_/);
    for (const call of evidence[0].toolCalls.filter(c => !c.toolSucceeded)) {
        assert.equal(call.resultEvidence.statusCode, null, "The 404 belongs to the entry, not the invocation.");
        assert.deepEqual(call.apiResults.map(e => e.statusCode), [200, 404]);
    }
});

test("Analyze explains a generic managed retrieval error and its reader preserves the provider's exact words", async t => {
    const message = "The retrieval request could not be completed. Contact support if the problem persists.";
    const envelope = { "application/vnd.ms-workiq.retrieval": {
        results: [], resultCount: 0, stoppedReason: "error", error: message,
        errorCode: "InternalError", recoveryAction: "None",
    }, sessionId: "PRIVATE_SESSION", requestId: "PRIVATE_REQUEST" };
    const events = [
        { id: "prompt", type: "user.message", timestamp: "2026-10-01T12:00:00.000Z",
            data: { content: "Find the workshop notes." } },
        { id: "start", type: "tool.execution_start", timestamp: "2026-10-01T12:00:01.000Z",
            data: { toolCallId: "workshop-search", toolName: "cc-invented-retrieve", mcpServerName: "cc-invented",
                mcpToolName: "retrieve", arguments: { query: "Workshop notes" } } },
        { id: "end", type: "tool.execution_complete", timestamp: "2026-10-01T12:00:02.000Z",
            data: { toolCallId: "workshop-search", success: false,
                error: { code: "failure", message: `MCP server 'cc-invented': ${JSON.stringify(envelope)}` } } },
    ];
    const ids = new Set(["start"]), servers = managedErrorServers(events, [], ids);
    const retained = events.map(e => retainEvent(e, {}, { managedWorkIqEventIds: ids, managedErrorServers: servers }));
    const { scenarios } = extractScenarios(retained, { sessionId: "invented-session", managedWorkIqEventIds: [...ids] },
        events[0].timestamp, events.at(-1).timestamp);
    const app = await searchFixture(t, { records: scenarios, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(app.runtime.url);
    const card = page.locator("#activityList article").filter({ hasText: "Find the workshop notes." });
    const link = card.getByRole("link", { name: /^1 tool call failed/ });
    await expect(link).toBeVisible();
    await expect(card).toContainText("Search requested");
    const reason = "Work IQ reported InternalError. The saved error doesn’t say why the search stopped.";
    await expect(card.locator(".problem-message")).toContainText(reason);
    await expect(card.locator(".problem-message")).toContainText("if it keeps failing, report it to Work IQ support");
    await expect(card).not.toContainText("Contact support");
    await link.press("Enter");
    const row = page.locator('[data-tool-call-id="workshop-search"]');
    await expect(row.locator(".reader-entry-label")).toHaveText("Call #1");
    const toggle = row.locator(".reader-call-toggle");
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await expect(row).toContainText("workiq-retrieve");
    await expect(row).toContainText("Search requested");
    await expect(row.locator(".reader-call-summary")).toContainText(reason);
    await expect(row.locator(".reader-error-message")).toHaveText(message);
    const call = scenarios[0].toolCalls[0];
    assert.equal(call.resultEvidence.statusCode, null);
    assert.equal(call.resultEvidence.resultCount, null);
    assert.equal(call.resultEvidence.contentStatus, "recorded-empty");
    assert.deepEqual(call.apiResults, []);
    assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_|recoveryAction/);
});

function record([id, status, signal]) {
    const value = fixture("failure-" + id);
    value.sourceSessionId = "invented-session-" + id;
    value.sourceSessionName = "Planning review";
    value.userPrompt = { text: `Check the planning feature (${id}).`, status: "full",
        sourceEventId: "invented-prompt-" + id, sourceTimestamp: "2026-10-01T12:00:00.000Z",
        authorship: { actor: "user", basis: "source-user" } };
    value.followUpPrompts = [];
    const count = id === "unsaved" ? 6 : 1;
    value.toolCalls = Array.from({ length: count }, (_, index) => {
        const failed = count === 1 || index >= 4;
        const startedAt = `2026-10-01T12:0${index}:01.000Z`;
        const durationMs = [11000, 7000, 325, 28000, 600, 1100][index];
        return {
            tool: id === "signin" ? "workiq-retrieve" : failed ? "workiq-get_schema" : "workiq-search_paths",
            toolCallId: `invented-${id}-${index + 1}`, startEventId: `invented-start-${id}-${index + 1}`,
            completionEventId: `invented-end-${id}-${index + 1}`, startedAt, durationMs,
            completedAt: new Date(Date.parse(startedAt) + durationMs).toISOString(),
            toolSucceeded: !failed, reportedOutcome: failed ? "failed" : "succeeded",
            requestArgs: id === "signin" ? { query: "Planning notes", capabilities: [{ name: "Email" }] }
                : failed ? { path: "/invented/planning", operationType: "fetch", format: "typescript" }
                    : { query: "planning feature" },
            apiResults: [], observedGraphHttp: false,
            ...(failed ? { failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure",
                messageStatus: status, messageSignal: signal,
                ...(signal === "mcp-server-path-not-found" ? { messageSource: "workiq-error-json" } : {}) } } : {}),
        };
    });
    return value;
}

// Invented copies of recorded Work IQ errors seen in real chats, plus one WIRE doesn't know.
test("a failed call's recorded reason says what happened, what it means and what the person can do", { timeout: 60000 }, async t => {
    const at = s => `2026-10-01T12:${String(s).padStart(2, "0")}:00.000Z`, server = "cc-invented";
    const call = (id, tool, s, ms, message) => [
        { id: `start-${id}`, type: "tool.execution_start", timestamp: at(s), data: { toolCallId: id, toolName: `${server}-${tool}`,
            mcpServerName: server, mcpToolName: tool, arguments: { query: "Invented core identity link" } } },
        { id: `end-${id}`, type: "tool.execution_complete", timestamp: new Date(Date.parse(at(s)) + ms).toISOString(),
            data: { toolCallId: id, success: false, error: { code: "failure", message: `MCP server '${server}': ${message}` } } }];
    const events = [
        { id: "prompt-1", type: "user.message", timestamp: at(0), data: { content: "Find the invented core identity link." } },
        ...call("slow-search", "retrieve", 1, 91091, "McpError: MCP error 1004: Work IQ took too long to respond"),
        ...call("slow-ask", "ask", 3, 90610, "McpError: MCP error 1004: Work IQ took too long to respond"),
        ...call("proxy", "fetch", 5, 333, "McpError: MCP error 1004: Connector proxy unavailable"),
        { id: "prompt-2", type: "user.message", timestamp: at(10), data: { content: "Summarize the invented launch notes." } },
        ...call("novel", "ask", 11, 1200, "McpError: MCP error 1099: Invented new condition"),
        { id: "prompt-3", type: "user.message", timestamp: at(14), data: { content: "Open the invented roadmap." } },
        ...call("unreached", "fetch", 15, 400, "MCP request failed: Transport send error: Client error: HTTP 404 Not Found: "
            + JSON.stringify({ message: "Not Found", documentation_url: "https://docs.example.invalid/rest", status: "404" })),
    ];
    const ids = new Set(events.filter(e => e.type === "tool.execution_start").map(e => e.id)), servers = managedErrorServers(events, [], ids);
    const retained = events.map(e => retainEvent(e, {}, { managedWorkIqEventIds: ids, managedErrorServers: servers }));
    const { scenarios } = extractScenarios(retained, { sessionId: "invented-session", managedWorkIqEventIds: [...ids] }, at(0), at(20));
    const app = await searchFixture(t, { records: scenarios, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await page.goto(app.runtime.url);
    const card = page.locator("#activityList article").filter({ hasText: "Find the invented core identity link." });
    const problem = card.locator(".card-problem-area");
    await expect(problem).toContainText("Work IQ reported “Work IQ took too long to respond” (MCP error 1004). Work IQ stopped waiting for the service to answer after 91 seconds.");
    await expect(problem).toContainText("after 91 seconds");
    await expect(problem).toContainText("Work IQ reported “Connector proxy unavailable” (MCP error 1004). A service Work IQ relies on couldn’t be reached when the call ran.");
    await expect(problem).toContainText("Nothing in WIRE can run the call again. To retry, ask Copilot again in that chat; a narrower request");
    await expect(problem).toContainText("Nothing in WIRE can fix this. To retry, ask Copilot again in that chat later.");
    await expect(problem).not.toContainText("MCP server 'cc-invented'");
    const novel = page.locator("#activityList article").filter({ hasText: "Summarize the invented launch notes." }).locator(".problem-message");
    await expect(novel).toContainText("Call #1 · workiq-ask failed.");
    await expect(novel).toContainText("Work IQ reported “Invented new condition” (MCP error 1099). WIRE doesn’t recognize this error, so it can’t say more about the cause.");
    await expect(novel).toContainText("The full error is in Call details.");
    // As on a real Dec 1 chat: Copilot's MCP client couldn't deliver the call, so Copilot is named as the reporter, not Work IQ.
    const unreached = page.locator("#activityList article").filter({ hasText: "Open the invented roadmap." }).locator(".problem-message");
    await expect(unreached).toContainText("Copilot reported “MCP request failed: Transport send error: Client error: HTTP 404 Not Found”. Copilot couldn’t deliver the call to Work IQ, so Work IQ never ran it.");
    await expect(unreached).not.toContainText("documentation_url");
    const shots = process.env.WIRE_FAILURE_SHOTS, { chooseTheme } = await import("../support/helpers.mjs");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await card.scrollIntoViewIfNeeded();
        if (shots) await card.screenshot({ path: path.join(shots, `card-recorded-reason-${theme}.png`) });
    }
    await chooseTheme(page, "light");
    await card.getByRole("link", { name: /^3 tool calls failed/ }).press("Enter");
    const row = page.locator('[data-tool-call-id="slow-search"]');
    await expect(row.locator(".reader-call-summary")).toContainText("MCP error 1004: Work IQ took too long to respond");
    await expect(row.locator(".reader-failure-guide")).toContainText("What this means: Work IQ stopped waiting for the service to answer after 91 seconds.");
    await expect(row.locator(".reader-failure-guide")).toContainText("What you can do: Nothing in WIRE can run the call again.");
    const toggle = row.locator(".reader-call-toggle");
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await expect(row.locator(".reader-error-message")).toContainText("MCP error 1004: Work IQ took too long to respond");
    await expect(page.getByRole("button", { name: "Ask the WIRE agent in chat" }), "browser WIRE never offers the Copilot action").toHaveCount(0);
    const asked = [], viewed = [];
    const panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => app.runtime.url,
        ask: async request => { asked.push(request); return { ok: true }; }, onView: (path, record) => viewed.push({ path, record }) });
    t.after(() => panels.close());
    const copilot = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await copilot.goto(await panels.panelUrl(null, { ready: true }));
    const wire = copilot.frameLocator("#wire");
    await wire.locator("#activityList article").filter({ hasText: "Find the invented core identity link." })
        .getByRole("link", { name: /^3 tool calls failed/ }).press("Enter");
    const framed = wire.locator('[data-tool-call-id="slow-search"]');
    const askAgent = framed.getByRole("button", { name: "Ask the WIRE agent in chat" });
    await expect(askAgent).toBeVisible();
    await expect(wire.getByRole("button", { name: "Ask the WIRE agent in chat" })).toHaveCount(3);
    if (process.env.WIRE_ASK_SHOT) { await framed.scrollIntoViewIfNeeded(); await copilot.screenshot({ path: process.env.WIRE_ASK_SHOT + "-before.png" }); }
    await askAgent.click();
    await expect(framed.locator(".reader-ask-agent-status")).toHaveText("Sent. The WIRE agent answers in your chat.");
    assert.equal(asked.length, 1);
    assert.equal(asked[0].toolCallId, "slow-search");
    assert.equal(asked[0].tool, "workiq-retrieve");
    assert.match(asked[0].record, /^interaction-bookmark-v1-[0-9a-f]{32}$/);
    assert.doesNotMatch(JSON.stringify(asked[0]), /invented core identity|took too long/i, "only references leave WIRE");
    await expect(framed.locator(".reader-failure-guide"), "the reader stays open").toBeVisible();
    if (process.env.WIRE_ASK_SHOT) await copilot.screenshot({ path: process.env.WIRE_ASK_SHOT + "-after.png" });
    await expect.poll(() => viewed.at(-1)?.record).toBe(asked[0].record);
    assert.ok(viewed.every(item => !/invented/i.test(JSON.stringify(item))), "the current view carries no recorded text");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await row.scrollIntoViewIfNeeded();
        if (shots) await row.screenshot({ path: path.join(shots, `reader-recorded-reason-${theme}.png`) });
    }
});

test("the reader keeps eight recorded failure reasons distinct without inventing a repair action", { timeout: 60000 }, async t => {
    const cleanup = [], errors = [], unexpected = [];
    const records = cases.map(record);
    const unverifiedPath = record(["unverified-path", "text-excluded", "mcp-server-path-not-found"]);
    delete unverifiedPath.toolCalls[0].failureEvidence.messageSource;
    const unverifiedSignIn = record(["unverified-signin", "sensitive-excluded", "workiq-sign-in-required"]);
    const unqualified = record(["unqualified", "unqualified", null]);
    delete unqualified.toolCalls[0].failureEvidence;
    unqualified.toolCalls[0].requestArgs = { path: "/invented/sign-in" };
    unqualified.toolCalls[0].apiResults = [{ statusCode: 401 }];
    records.push(unverifiedPath, unverifiedSignIn, unqualified, record(["timeout", "text-excluded", "request-timeout"]));
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records);
    const before = await loadBoardState(context);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(3000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(runtime.url).origin && (request.method() === "GET"
            || ["/api/snapshot", "/api/connect", "/api/collection/status", "/api/assessment/detail", "/api/assessment/overview"].includes(url.pathname))) return route.continue();
        unexpected.push(url.pathname); return route.abort();
    });
    t.after(async () => {
        try {
            await browser.close(); await runtime.close();
            assert.deepEqual(await loadBoardState(context), before);
            assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
        } finally { for (const fn of cleanup) await fn(); }
    });
    for (const [id,,,label] of cases) {
        await page.goto(runtime.url + "#request?" + new URLSearchParams({request:`failure-${id}`}));
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        const call = page.locator(`[data-tool-call-id="invented-${id}-${id === "unsaved" ? 5 : 1}"]`);
        const toggle = call.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(call.locator(".reader-call-summary")).toContainText("1 tool call failed");
        await expect(call).toContainText(label);
        await expect(call.getByRole("button",{name:/sign in|reconnect|retry/i})).toHaveCount(0);
    }
    for (const [id, forbidden] of [["unverified-path", /could not find the requested tool server/i],
        ["unverified-signin", /Work IQ required sign-in at the time/i], ["unqualified", /Work IQ required sign-in at the time/i]]) {
        await page.goto(runtime.url + "#request?" + new URLSearchParams({request:`failure-${id}`}));
        const row = page.locator(`[data-tool-call-id="invented-${id}-1"]`);
        await expect(row.locator(".reader-call-summary")).toContainText("1 tool call failed");
        const toggle = row.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(row).not.toContainText(forbidden);
    }
});

test("a large Work IQ connector result is collected, and a result WIRE couldn't read says where its evidence ends", { timeout: 120000 }, async t => {
    const app = await searchFixture(t, { records: [], frontend: "react", reply: false });
    const connector = "cc-invented", chats = [randomUUID(), randomUUID()], db = new DatabaseSync(app.config.appDbPath);
    // Invented blob sizes: one completion line between 1 and 4 MiB, one over 4 MiB, and one whose entry
    // has a field WIRE doesn't recognize.
    const sizes = [600000, 4000000, 600000];
    try {
        db.exec(`CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL,
            display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
        for (const [i, id] of chats.entries()) {
            db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(id, `Invented files ${i}`, "chat", null, "local");
            for (const n of [0, 1, 2]) db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(id, `start-${n}`, "Work IQ");
        }
    } finally { db.close(); }
    const now = Date.now() - 15000, prompts = ["Read the invented workshop files.", "Read the invented budget file."];
    const event = (id, type, data, offset) => ({ id, type, data, timestamp: new Date(now + offset).toISOString() });
    const start = (n, arg) => event(`start-${n}`, "tool.execution_start", { toolCallId: `blob-${n}`, toolName: `${connector}-fetch_blob`,
        mcpServerName: connector, mcpToolName: "fetch_blob", arguments: { path: `/me/drive/items/${arg}/content` } }, 2 + n);
    const large = sizes.map((size, n) => {
        const text = JSON.stringify({ statusCode: 200, sizeBytes: size, base64Content: "A".repeat(Math.ceil(size * 4 / 3)) });
        return event(`end-${n}`, "tool.execution_complete", { toolCallId: `blob-${n}`, success: true, result: { content: text, detailedContent: text },
            ...(n === 2 ? { laterCopilotField: "invented" } : {}) }, 10 + n);
    });
    const sources = [[start(0, "workshop"), start(1, "agenda"), start(2, "minutes"), ...large], [start(0, "budget")]];
    for (const [i, id] of chats.entries()) {
        const dir = path.join(app.config.sessionRoot, id);
        await mkdir(dir);
        await writeFile(path.join(dir, "events.jsonl"), [event("session", "session.start", { version: 1, sessionId: id }, 0),
            event("prompt", "user.message", { content: prompts[i] }, 1), ...sources[i]].map(e => JSON.stringify(e) + "\n").join(""));
    }
    for (let n = 0; n < 8 && (await app.runtime.collector.collectNow()).metrics.backlogBytes; n++);
    const calls = new Map((await loadBoardState(app.context)).evidence.flatMap(r => r.toolCalls.map(c => [`${r.userPrompt.text}:${c.toolCallId}`, c])));
    assert.equal(calls.get(`${prompts[0]}:blob-0`).reportedOutcome, "succeeded");
    assert.equal(calls.get(`${prompts[0]}:blob-1`).reportedOutcome, "succeeded");
    assert.equal(calls.get(`${prompts[0]}:blob-2`).reportedOutcome, "unknown");

    await using browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(app.runtime.url);
    const read = async (prompt, expected) => {
        const card = page.locator("#activityList article").filter({ hasText: prompt });
        await card.getByRole("link", { name: /without a recorded result|No result recorded/ }).click();
        const row = page.locator(`[data-tool-call-id="${prompt === prompts[0] ? "blob-2" : "blob-0"}"]`);
        const toggle = row.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(row).toContainText("workiq-fetch_blob");
        for (const text of expected) await expect(row).toContainText(text);
        await expect(row).not.toContainText("The call may have finished");
        await page.goBack();
    };
    await read(prompts[0], ["A large entry in this chat’s Copilot history uses a field WIRE doesn’t recognize", "Copilot’s reply in that chat may show what the tool returned."]);
    await read(prompts[1], ["WIRE read all of this chat’s saved history and found no result."]);
});

test("current reader keeps succeeded, partial and unknown results with their call ordinals", { timeout: 15000 }, async t => {
    const value = fixture("reader-owned-outcomes"), original = value.toolCalls[0];
    value.userPrompt = { text: "Check the planning notes.", status: "full",
        sourceEventId: "invented-outcome-prompt", sourceTimestamp: "2026-10-01T12:00:00.000Z",
        authorship: { actor: "user", basis: "source-user" } };
    value.followUpPrompts = [];
    value.toolCalls = ["succeeded", "partial", "unknown"].map((reportedOutcome, index) => ({
        ...original, tool: "workiq-ask", toolCallId: `invented-outcome-${index + 1}`,
        startEventId: `invented-outcome-start-${index + 1}`,
        startedAt: `2026-10-01T12:0${index}:01.000Z`,
        reportedOutcome, toolSucceeded: reportedOutcome === "succeeded" ? true : null,
        requestArgs: { question: "Check the planning notes." }, apiResults: [],
    }));
    const cleanup = [], errors = [], unexpected = [];
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [value]);
    const before = await loadBoardState(context);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    const browser = await chromium.launch(), page = await browser.newPage({ reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(runtime.url).origin && (request.method() === "GET"
            || ["/api/snapshot", "/api/connect", "/api/collection/status", "/api/assessment/detail", "/api/assessment/overview"].includes(url.pathname))) return route.continue();
        unexpected.push(url.pathname); return route.abort();
    });
    t.after(async () => {
        try {
            await browser.close(); await runtime.close();
            assert.deepEqual(await loadBoardState(context), before);
            assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
        } finally { for (const fn of cleanup) await fn(); }
    });
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await page.locator(".request-card-open").click();
    const calls = page.locator("#requestContent .reader-call-row");
    await expect(calls).toHaveCount(3);
    await expect(calls.nth(0).getByRole("group", { name: "Tool completion: 1 Work IQ tool call", exact: true })).toHaveText("1 tool call completed");
    await expect(calls.nth(1).locator(".reader-call-summary")).toContainText("partly completed");
    await expect(calls.nth(2).locator(".reader-call-summary")).toContainText("has no recorded result");
    for (const [index, outcome] of ["success", "partial", "unknown"].entries()) {
        await expect(calls.nth(index).locator("[data-outcome]")).toHaveAttribute("data-outcome", outcome);
        await expect(calls.nth(index).locator(".reader-entry-label")).toHaveText(`Call #${index + 1}`);
    }
    await expect(calls.nth(1).locator(".result-cause")).toContainText("That flag alone does not say which part completed.");
    await expect(calls.nth(0).locator(".result-cause")).toHaveCount(0);
    await expect(calls.nth(2).locator(".result-cause")).toHaveCount(0);
    await expect(calls.locator(".reader-failure-guidance")).toHaveCount(0);
});
