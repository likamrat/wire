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
        const problem = card.locator(".problem-message, .card-problem-area");
        await expect(problem.locator(".card-problem-run")).toHaveText("Tool calls completed in this request: 75% (3 of 4).");
        await expect(problem.locator(".card-problem-facts")).toHaveText("The other workiq-ask call in this request completed. "
            + "Of the workiq-ask calls WIRE kept since Nov 9, 66.7% (2 of 3) timed out, in 2 requests from Nov 9 to Nov 20.");
        await card.getByRole("link", { name: /Open Call #1/ }).click();
        await expect(page.locator(".reader-failure-facts").first()).toContainText("66.7% (2 of 3) timed out");
        await page.close();
    }
});
