import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { extractScenarios } from "../../lib/history.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { resultData, toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";
import { chooseTheme, fixture, privateFixture } from "../support/helpers.mjs";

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
        await expect(call.locator(".reader-failure-kind")).toHaveText("WIRE calls this Timed out");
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
        "Later in this chat: 50% (1 of 2) of the calls in this request’s failure group started after another call in the group had failed. One later workiq-ask call outside this group completed. It started Nov 20, 2026, 5:00:21 PM, UTC, about 20 seconds after the first failed call in this group started. That later call finished Nov 20, 2026, 5:00:29 PM, UTC. First match per failed call: 1 failed (started after the failed call ended); 1 completed (started after the failed call ended).",
        "Timing: None of the 2 other workiq-ask calls WIRE kept since Nov 9 ran longer than these and completed."]);
});

test("a single timeout's comparison claims only recorded timeouts when another call's reason is missing", async t => {
    const { context } = await privateFixture(t, chat("run", 20, [["workiq-ask", timeout], ["workiq-ask", { code: "failure" }]]));
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.locator("#activityList article", { hasText: "Invented request run." }).getByRole("link", { name: /Opens on its failed calls$/ }).click();
    await expect(page.locator('[data-tool-call-id="run-call-0"] .reader-failure-comparison')).toContainText("1 saved. No recorded timeouts or completions longer than");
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
        "Later in this chat: A later workiq-fetch call to /me/calendarView completed, on the same path. It started Nov 20, 2026, 5:00:11 PM, UTC, about 10 seconds after the failed call started. That later call finished Nov 20, 2026, 5:00:13 PM, UTC. It started after the failed call ended.",
        "Arguments: The one completed workiq-fetch call to /me/calendarView WIRE kept since Nov 9 asked for the same fields and arguments as this one, with its own values."]);
});

test("the card and reader say once per failure that \"Service unavailable\" is WIRE's name for a recorded HTTP 503", async t => {
    const { context } = await privateFixture(t, chat("run", 20, [["workiq-ask", { code: "failure", statusCode: 503 }], ["workiq-retrieve", { code: "failure", statusCode: 503, message: "The invented gateway is closed." }]]));
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const card = page.locator("#activityList article", { hasText: "Invented request run." });
    await card.getByRole("link", { name: /Opens on its failed calls$/ }).click();
    const [silent, worded] = ["run-call-0", "run-call-1"].map(id => page.locator(`[data-tool-call-id="${id}"]`));
    for (const call of [silent, worded]) await expect(call.locator(".reader-failure-kind")).toHaveText("WIRE calls this Service unavailable");
    // Result lists both failures: the name once, then what each call itself recorded.
    await expect(page.locator(".reader-result-why")).toHaveText(["WIRE calls this Service unavailable. Recorded HTTP 503; no error message was recorded.",
        "WIRE calls this Service unavailable. Work IQ reported “The invented gateway is closed.” (HTTP 503)."]);
    // Nowhere else on the card or in the reader does the name stand alone or hold the recorded status.
    const shown = (await page.locator("#activityList article, #requestContent").allInnerTexts()).join("\n").split("\n").filter(line => /Service unavailable/.test(line));
    expect(shown.filter(line => !/WIRE calls this Service unavailable(?! \(HTTP)/.test(line))).toEqual([]);
});

test("the failure list and card reader use the same start-to-start gap and withhold unsupported times", async t => {
    const [mixed] = chat("mixed", 20, [["workiq-ask", timeout], ["workiq-ask", { code: "failure", message: "Service unavailable" }],
        ["workiq-ask"], ["workiq-ask"]]);
    // The call starting at :21 finishes at :46, after the :31 call finishes at :39.
    Object.assign(mixed.toolCalls[2], { completedAt: "2026-11-20T17:00:46.000Z", durationMs: 25000 });
    const [paths] = chat("paths", 25, [["workiq-fetch", timeout], ["workiq-fetch", timeout], ["workiq-fetch"]]);
    paths.toolCalls.forEach((call, i) => {
        call.requestedApiPath = `/chats/invented-${i ? "b" : "a"}/messages?$top=${i + 1}`;
        call.requestArgs = { entityUrls: [call.requestedApiPath] };
    });
    Object.assign(paths.toolCalls[0], { completedAt: "2026-11-25T17:00:16.000Z", durationMs: 15000 });
    const cases = [
        [mixed, "66.7% (2 of 3) of the later workiq-ask calls completed. Of the later matching calls that completed, the earliest start was Nov 20, 2026, 5:00:21 PM, UTC, about 20 seconds after the failed call started. That earliest call finished Nov 20, 2026, 5:00:46 PM, UTC. First match: failed (started after the failed call ended)."],
        [chat("pair", 21, [["workiq-ask", timeout], ["workiq-ask", timeout], ["workiq-ask"]])[0],
            "50% (1 of 2) of the calls in this request’s failure group started after another call in the group had failed. One later workiq-ask call outside this group completed. It started Nov 21, 2026, 5:00:21 PM, UTC, about 20 seconds after the first failed call in this group started. That later call finished Nov 21, 2026, 5:00:29 PM, UTC. First match per failed call: 1 failed (started after the failed call ended); 1 completed (started after the failed call ended)."],
        [chat("single", 22, [["workiq-ask", timeout], ["workiq-ask"]])[0],
            "A later workiq-ask call completed. It started Nov 22, 2026, 5:00:11 PM, UTC, about 10 seconds after the failed call started. That later call finished Nov 22, 2026, 5:00:19 PM, UTC. First match: completed (started after the failed call ended)."],
        [chat("empty", 23, [["workiq-ask", timeout]])[0], "WIRE kept no later workiq-ask call."],
        [chat("unknown", 24, [["workiq-fetch", timeout], ["workiq-fetch"]])[0],
            "A missing path prevents WIRE from checking every later call to the same tool against this operation."],
        [paths, "One later workiq-fetch call to /chats/{id}/messages outside this group completed. It started Nov 25, 2026, 5:00:21 PM, UTC, about 20 seconds after the first failed call in this group started. That later call finished Nov 25, 2026, 5:00:29 PM, UTC. First match per failed call: 1 failed (different recorded path, started before the failed call ended); 1 completed (same recorded path, started after the failed call ended)."],
    ];
    const { context } = await privateFixture(t, cases.map(([record]) => record));
    const runtime = await startServer(context, createExportController(context), { port: 0, frontend: "react", collector: { timers: false } });
    t.after(() => runtime.close());
    const origin = new URL(runtime.url).origin;
    const evidence = createWireEvidence({ findWire: async () => ({ origin }), timeContext: () => ({ timeZone: "UTC", locale: "en-US" }) });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    for (const [record, expected] of cases) {
        const day = record.toolCalls[0].startedAt.slice(0, 10);
        const input = { from: day, to: day, failureScope: "period" };
        const list = await toolResult("wire_find_failures", input, () => evidence.findFailures(input));
        expect(list.resultType).toBe("success");
        const lines = resultData(list.textResultForLlm).parts.map(part => part.line);
        expect(lines.join("\n")).toContain(`Later in this chat (same tool and operation): ${expected}`);
    }
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        if (theme === "dark") await page.setViewportSize({ width: 600, height: 850 });
        for (const [record, expected] of cases) {
            const card = page.locator("#activityList article", { hasText: record.userPrompt.text });
            const open = card.getByRole("link", { name: /Opens on its failed calls?$/ });
            if (theme === "dark") await open.press("Enter");
            else await open.click();
            const call = page.locator(`[data-tool-call-id="${record.toolCalls[0].toolCallId}"]`);
            const insight = call.locator('[data-insight="later"], .reader-failure-comparison dd').filter({ hasText: expected });
            await expect(insight).toHaveText(new RegExp(`^(Later in this chat: )?${RegExp.escape(expected)}$`));
            await expect(insight).toBeVisible();
            expect(await insight.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
            await page.goBack();
            await expect(card).toBeVisible();
            await expect(open).toBeFocused();
        }
    }
});
