import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { extractScenarios } from "../../lib/history.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { privateFixture } from "../support/helpers.mjs";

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
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); await runtime.close(); });
    for (const colorScheme of ["light", "dark"]) {
        const page = await browser.newPage({ colorScheme, timezoneId: "UTC", reducedMotion: "reduce" });
        await page.goto(runtime.url);
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        const card = page.locator("#activityList article", { hasText: "Invented request run." });
        const problem = card.locator(".card-problem-area");
        // The badge says how many of the request's calls failed; the reader keeps WIRE's sentences word for word.
        await expect(card.locator(".card-failure .card-outcome-face")).toHaveText("1 of 4 tool calls failed");
        await expect(card.locator(".request-card-count")).toHaveCount(0);
        await expect(problem.locator(".card-problem-run, .card-problem-facts")).toHaveCount(0);
        await card.getByRole("link", { name: /Open Call #1/ }).click();
        await expect(page.locator(".reader-failure-run")).toHaveText("Tool calls completed in this request: 75% (3 of 4).");
        await expect(page.locator(".reader-failure-facts .reader-failure-sentences")).toHaveText("The other workiq-ask call in this request completed. "
            + "Of the workiq-ask calls WIRE kept since Nov 9, 66.7% (2 of 3) timed out, in 2 requests from Nov 9 to Nov 20.");
        await page.close();
    }
});

test("a failure group's counted facts appear once in the reader, on its first call, as the agent reads them", async t => {
    const records = [...chat("earlier", 9, [["workiq-ask", timeout]]),
        ...chat("pair", 20, [["workiq-ask", timeout], ["workiq-ask", timeout], ["workiq-ask"]])];
    const { context } = await privateFixture(t, records);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); await runtime.close(); });
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const card = page.locator("#activityList article", { hasText: "Invented request pair." });
    // One row for both calls: the tool leads, then what happened; the chip names the calls it opens.
    await expect(card.locator(".card-problem-tool")).toHaveText("workiq-ask");
    await expect(card.locator(".card-problem-kind")).toHaveText("Timed out");
    await expect(card.locator(".card-problem-codes")).toHaveText("MCP error 1004");
    await expect(card.locator(".card-failure .card-outcome-action")).toHaveText("Open Calls #1–2");
    await card.locator(".card-failure").click();
    const facts = page.locator(".reader-failure-facts");
    await expect(facts).toHaveCount(1);
    await expect(facts.locator("strong")).toHaveText("Calls #1–2:");
    await expect(page.locator('[data-tool-call-id="pair-call-0"] .reader-failure-facts')).toHaveCount(1);
    await expect(facts.locator(".reader-failure-sentences")).toHaveText("They ran for 8 and 8 seconds. The other workiq-ask call in this request completed. "
        + "Of the workiq-ask calls WIRE kept since Nov 9, 75% (3 of 4) timed out, in 2 requests from Nov 9 to Nov 20.");
});
