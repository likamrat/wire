import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { extractScenarios } from "../../lib/history.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";

const timeout = { code: "failure", message: "MCP server 'workiq': McpError: MCP error 1004: Work IQ took too long to respond" };
function chat(id, day, calls) {
    const at = seconds => new Date(Date.UTC(2026, 10, day, 17, 0, seconds)).toISOString();
    return extractScenarios([
        { id, timestamp: at(0), type: "user.message", data: { content: `Invented request ${id}.`, source: "user" } },
        ...calls.flatMap(([tool, error], index) => [
            { id: `${id}-start-${index}`, timestamp: at(10 * index + 1), type: "tool.execution_start",
                data: { toolName: tool, toolCallId: `${id}-call-${index}`, arguments: { question: "Invented question." } } },
            { id: `${id}-end-${index}`, timestamp: at(10 * index + 9), type: "tool.execution_complete",
                data: { toolCallId: `${id}-call-${index}`, success: !error, ...(error && { error }) } },
        ]),
    ], { sessionId: `${id}-session`, name: `Invented ${id}`, projectId: "invented", project: "Invented project" }, at(0), at(60)).scenarios;
}

test("a failed request's card and calls reader show WIRE's counted failure facts", async t => {
    const records = [...chat("earlier", 9, [["workiq-ask", timeout]]),
        ...chat("run", 20, [["workiq-ask", timeout], ["workiq-ask"], ["workiq-retrieve"], ["workiq-retrieve"]])];
    const { context } = await privateFixture(t, records);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const card = page.locator("#activityList article", { hasText: "Invented request run." });
    // The row's badge says how many of the request's calls failed; the reader keeps WIRE's sentences word for word.
    await expect(card.locator(".card-failure .card-outcome-face")).toHaveText("1 of 4 tool calls failed");
    await expect(card.locator(".request-card-count, .card-problem-area")).toHaveCount(0);
    await card.getByRole("link", { name: /Opens on its failed call$/ }).click();
    await expect(page.locator(".reader-failure-run")).toHaveText("Tool calls completed in this request: 75% (3 of 4).");
    await expect(page.locator(".reader-failure-facts .reader-failure-sentences")).toHaveText("The other workiq-ask call in this request completed. "
        + "Of the workiq-ask calls WIRE kept since Nov 9, 66.7% (2 of 3) timed out, in 2 requests from Nov 9 to Nov 20.");
});

test("a failure group's counted facts appear once in the reader, on its first call, as the agent reads them", async t => {
    const records = [...chat("earlier", 9, [["workiq-ask", timeout]]),
        ...chat("pair", 20, [["workiq-ask", timeout], ["workiq-ask", timeout], ["workiq-ask"]])];
    const { context } = await privateFixture(t, records);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const card = page.locator("#activityList article", { hasText: "Invented request pair." });
    // The row opens the reader on both failed calls; each names its tool, what happened and the recorded code.
    await expect(card.locator(".card-failure .card-outcome-face")).toHaveText("2 of 3 tool calls failed");
    await card.getByRole("link", { name: /Opens on its failed calls$/ }).click();
    for (const id of ["pair-call-0", "pair-call-1"]) {
        const call = page.locator(`[data-tool-call-id="${id}"]`);
        await expect(call).toContainText("workiq-ask");
        await expect(call.locator(".reader-failure-kind")).toHaveText("Timed out");
        await expect(call).toContainText("MCP error 1004");
    }
    const facts = page.locator(".reader-failure-facts");
    await expect(facts).toHaveCount(1);
    await expect(facts.locator("strong")).toHaveText("Calls #1–2:");
    await expect(page.locator('[data-tool-call-id="pair-call-0"] .reader-failure-facts')).toHaveCount(1);
    await expect(facts.locator(".reader-failure-sentences")).toHaveText("They ran for 8 and 8 seconds. The other workiq-ask call in this request completed. "
        + "Of the workiq-ask calls WIRE kept since Nov 9, 75% (3 of 4) timed out, in 2 requests from Nov 9 to Nov 20.");
    // Further counted facts follow, each under its own lead, only where WIRE has them: no operation, so no Arguments line.
    await expect(page.locator('[data-tool-call-id="pair-call-0"] .reader-failure-insight')).toHaveText([
        "Later in this chat: Called again once after the first of these, failing the same way; a workiq-ask call completed 20 seconds after the first of these.",
        "Timing: None of the 2 other workiq-ask calls WIRE kept since Nov 9 ran longer than these and completed."]);
});

test("a failure its returned entries explain keeps WIRE's counted facts in the reader", async t => {
    const refused = (id, day, outcomes) => {
        const record = fixture(id), at = seconds => new Date(Date.UTC(2026, 10, day, 17, 0, seconds)).toISOString();
        Object.assign(record, { sourceSessionId: `${id}-session`, capturedAt: at(0) });
        Object.assign(record.userPrompt, { text: `Invented request ${id}.`, sourceEventId: `${id}-prompt`, sourceTimestamp: at(0),
            authorship: { actor: "user", basis: "source-user" } });
        record.toolCalls = outcomes.map((ok, index) => ({ ...structuredClone(record.toolCalls[0]), toolCallId: `${id}-call-${index}`,
            startEventId: `${id}-start-${index}`, startedAt: at(10 * index + 1), completedAt: at(10 * index + 3),
            toolSucceeded: ok, reportedOutcome: ok ? "succeeded" : "failed",
            apiResults: [{ index: 0, statusCode: ok ? 200 : 403, evidenceLevel: "intermediary-reported" }] }));
        return record;
    };
    const { context } = await privateFixture(t, [refused("earlier", 9, [false]), refused("run", 20, [false, true])]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.locator("#activityList article", { hasText: "Invented request run." }).getByRole("link", { name: /Opens on its failed call$/ }).press("Enter");
    const call = page.locator('[data-tool-call-id="run-call-0"]');
    await expect(call).toContainText("Returned entry 1: Tool-reported HTTP 403");
    await expect(call.locator(".reader-failure-facts .reader-failure-sentences")).toHaveText(/^The other workiq-fetch call in this request completed\. Of the workiq-fetch calls WIRE kept since Nov 9, .+ \(2 of 3\) .+, in 2 requests from Nov 9 to Nov 20\.$/);
    // The further counted lines follow the same facts when returned entries explain the failure.
    await expect(call.locator(".reader-failure-insight")).toHaveText([
        "Later in this chat: A workiq-fetch call to /me/calendarView completed 10 seconds after this one, on the same path.",
        "Arguments: The one completed workiq-fetch call to /me/calendarView WIRE kept since Nov 9 asked for the same fields and arguments as this one, with its own values."]);
});
