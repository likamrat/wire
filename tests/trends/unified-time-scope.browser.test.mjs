import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { fixture, privateFixture, selectActivityOption, navigateMain, navigateSettings, restoreLegacySearch, closeAnalyzeFilters } from "../support/helpers.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { openDatePicker } from "../analyze/analytics-date-picker.mjs";

const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
const sorted = values => [...values].sort();
function records() {
    const rows = [
        ["a", "A", ["2026-03-08T08:00:00Z", "2026-03-09T06:59:59.999Z"]],
        ["b", "A", ["2026-03-07T20:00:00Z"]],
        ["c", "B", ["2026-03-02T08:00:00Z"]],
        ["d", "C", ["2026-03-01T08:00:00Z"]],
        ["e", "C", ["2026-03-31T19:00:00Z"]],
        ["f", "D", ["2026-02-28T12:00:00Z"]],
        ["g", "E", [null]],
        ["h", "F", ["2026-03-09T07:00:00Z"]],
        ["i", "G", ["2026-03-08T07:59:59.999Z"]],
        ["j", "H", ["2026-04-01T07:00:00Z"]],
    ].map(([id, chat, stamps]) => {
        const record = fixture(`unified-${id}`);
        record.sourceSessionId = `unified-chat-${chat}`;
        record.capturedAt = stamps[0];
        record.userPrompt = { text: `Invented ${id === "a" || id === "c" ? "needle" : "scope"} request ${id}`,
            status: "full", authorship: { actor: id === "b" ? "agent" : "user", basis: "source-user" } };
        record.toolCalls = stamps.map((startedAt, index) => ({
            tool: "workiq-fetch", toolCallId: `${id}-${index}`, startEventId: `start-${id}-${index}`,
            requestArgs: { entityUrls: [index || id === "b" ? "/me/drive/root" : "/me/messages"] },
            startedAt, toolSucceeded: id !== "b" && id !== "d", reportedOutcome: id === "b" || id === "d" ? "failed" : "succeeded",
            durationMs: 100, completedAt: startedAt ? new Date(Date.parse(startedAt) + 100).toISOString() : null,
        }));
        return record;
    });
    rows[0].toolCalls.push(structuredClone(rows[0].toolCalls[0]));
    return [...rows, { ...structuredClone(rows[0]), scenarioId: "unified-legacy-alias", isLegacy: true }];
}
async function setup(t, source = records(), now = "2026-03-09T06:00:00Z") {
    let cleanup, context, before, runtime, browser, registered = false;
    const errors = [], denied = [], inputs = [];
    let snapshot, providers = 0;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            await browser?.close(); await runtime?.close();
            if (registered) {
                assert.deepEqual(errors, []); assert.deepEqual(denied, []); assert.equal(providers, 0);
                assert.deepEqual(await loadBoardState(context), before);
            }
        } finally { await cleanup?.(); }
    });
    ({ context } = await privateFixture({ after: fn => { cleanup = fn; } }, source));
    before = await loadBoardState(context);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false },
        evaluation: {
            evaluatorFactory: async () => { providers++; throw new Error("Provider use forbidden in time-scope proof."); },
            readSource: async () => { providers++; throw new Error("Source reads forbidden in time-scope proof."); },
        } });
    browser = await chromium.launch();
    registered = true;
    const page = await browser.newPage({ timezoneId: "America/Los_Angeles", reducedMotion: "reduce",
        viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(now));
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", async response => {
        if (response.ok() && response.url().endsWith("/api/snapshot")) snapshot = await response.json();
    });
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(runtime.url).origin || request.method() !== "GET" && ![
            "/api/snapshot", "/api/collection/status", "/api/assessment/overview", "/api/assessment/detail",
            "/api/evaluation/automatic/summary", "/api/period-comparison", "/api/preview", "/api/cancel-preview", "/api/report-artifacts/list",
        ].includes(url.pathname)) { denied.push(url.pathname); return route.abort(); }
        if (request.method() === "POST") inputs.push({ path: url.pathname, input: request.postDataJSON() });
        return route.continue();
    });
    await page.goto(runtime.url);
    await ready(page);
    return { page, inputs, snapshot: () => snapshot };
}

test("one visible calendar range changes every widget, headline, row and current report together", { timeout: 40000 }, async t => {
    const app = await setup(t), { page, inputs } = app;
    const choose = async value => {
        await selectActivityOption(page, "dateFilter", value); await ready(page);
        const captions = { capture: "All dates", day: "Mar 8, 2026", week: "Mar 2–8, 2026", month: "Mar 1–8, 2026" };
        if (captions[value]) await expect(page.locator("#periodResult")).toContainText(`(${captions[value]})`);
    };
    async function scope(ids, interactions, chats, undated = 0) {
        const total = ids.length;
        await expect(page.locator("#activityCount")).toHaveText(String(total));
        assert.equal(new Set(app.snapshot().analytics.rows.map(row => row.sourceSessionId)).size, chats);
        await expect(page.locator("#activityListSummary")).toHaveText(`${interactions} interaction${interactions === 1 ? "" : "s"} · ${total} matching tool call${total === 1 ? "" : "s"}`);
        await expect(page.locator(".percentage-section")).toHaveAttribute("data-total", String(total));
        for (const key of ["tools", "outcomes", "services"]) await expect(page.locator(`[data-percentage-card="${key}"] .percentage-denominator`))
            .toHaveText(`${total} Work IQ tool call${total === 1 ? "" : "s"}`);
        await expect(page.locator('[data-percentage-card="models"]')).toHaveAttribute("data-total", String(interactions));
        assert.equal(await page.locator(".flat-time-column").evaluateAll(nodes => nodes.reduce((n, node) => n + Number(node.dataset.total), 0)), total - undated);
        // Each drawn column must be the accepted read's bucket, not an equal-sized column left from another period.
        const columns = await page.locator("#chart").evaluate(chart => {
            const dates = [...chart.querySelectorAll("[data-view-key^='chart:time:date:']")].map(node => node.dataset.viewKey.split(":").at(-1));
            const totals = [...chart.querySelectorAll(".time-slot")].map(slot => Number(slot.querySelector(".flat-time-column")?.dataset.total ?? 0));
            return dates.length === totals.length ? dates.map((date, index) => [date, totals[index]]).filter(([, count]) => count) : { dates, totals };
        });
        assert.deepEqual(columns, app.snapshot().analytics.timeSeries.points.filter(point => point.total).map(point => [point.date, point.total]));
        assert.deepEqual(sorted(app.snapshot().analytics.rows.map(row => row.toolCallId)), sorted(ids));
        if (interactions <= 8) {
            const shown = await page.locator("#activityList .request-row").evaluateAll(nodes => nodes.map(node => node.dataset.viewKey.slice(8)));
            assert.deepEqual(sorted(shown), sorted([...new Set(ids.map(id => `unified-${id[0]}`))]));
        }
    }
    const all = ["a-0", "a-1", "b-0", "c-0", "d-0", "e-0", "f-0", "g-0", "h-0", "i-0", "j-0"];
    await scope(all, 10, 8, 1);
    await expect(page.locator("#periodResult")).toHaveText("11 Work IQ tool calls (All dates)");
    await expect(page.locator("#dateFilter")).toHaveCount(1);
    await expect(page.locator("#bucketControl, #bucketFilter")).toHaveCount(0);
    await choose("day");
    await expect(page.locator("#dateFilter-control")).toBeFocused();
    await scope(["a-0", "a-1"], 1, 1);
    assert.deepEqual(app.snapshot().analytics.dateRange, {
        from: "2026-03-08T08:00:00.000Z", to: "2026-03-09T07:00:00.000Z", toExclusive: true,
    });
    assert.equal(inputs.findLast(row => row.path === "/api/snapshot").input.bucket, "day");
    await closeAnalyzeFilters(page);
    await navigateMain(page, "settings"); await navigateSettings(page, "regional");
    const utc = page.waitForResponse(r => r.ok() && r.url().endsWith("/api/snapshot")
        && r.request().postDataJSON().timeContext.timeZone === "UTC");
    await selectActivityOption(page, "displayTimeZone", "UTC"); await ready(page);
    assert.deepEqual(sorted((await (await utc).json()).analytics.rows.map(row => row.toolCallId)), ["a-1", "h-0"],
        "An equal-size cohort in another zone must still replace exact membership.");
    await navigateMain(page, "home"); await ready(page);
    await expect(page.locator("#periodResult")).toHaveText("2 Work IQ tool calls (Mar 9, 2026)");
    await navigateMain(page, "settings"); await navigateSettings(page, "regional");
    await selectActivityOption(page, "displayTimeZone", ""); await ready(page);
    await navigateMain(page, "home"); await ready(page);
    await scope(["a-0", "a-1"], 1, 1);
    await expect(page.locator("#periodResult")).toHaveText("2 Work IQ tool calls (Mar 8, 2026)");
    await choose("week");
    await scope(["a-0", "a-1", "b-0", "c-0", "i-0"], 4, 3);
    const weekUrl = page.url();
    await choose("month");
    await scope(["a-0", "a-1", "b-0", "c-0", "d-0", "i-0"], 5, 4);
    assert.equal(new URL(page.url()).search, "");
    await choose("week");
    assert.equal(page.url(), weekUrl);
    await scope(["a-0", "a-1", "b-0", "c-0", "i-0"], 4, 3);
    await expect(page.locator("#periodResult")).toHaveText("5 Work IQ tool calls (Mar 2–8, 2026)");
    // A legacy date-only address opens its exact week without re-exposing dates on reload.
    const publicWeek = new URL("/?range=custom&from=2026-03-02&to=2026-03-08", page.url());
    await page.goto(publicWeek.href); await ready(page); await page.reload(); await ready(page);
    await scope(["a-0", "a-1", "b-0", "c-0", "i-0"], 4, 3);
    await selectActivityOption(page, "outcomeFilter", "failure"); await ready(page);
    await scope(["b-0"], 1, 1);
    await selectActivityOption(page, "outcomeFilter", "all"); await ready(page);
    await restoreLegacySearch(page, "needle");
    await expect(page.locator("#activityCount")).toHaveText("3");
    await selectActivityOption(page, "serviceAssociationFilter", "Files"); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("1");
    await expect(page.locator("#activityListSummary")).toHaveText("1 interaction · 1 matching tool call");
    await selectActivityOption(page, "promptAuthorFilter", "agent"); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("0");
    await page.locator("#resetView").click(); await ready(page);
    await scope(all, 10, 8, 1);
    await expect(page.locator("#periodResult")).toHaveText("11 Work IQ tool calls (All dates)");
    await choose("custom");
    await page.locator("#fromFilter").fill("2026-03-08"); await page.locator("#toFilter").fill("2026-03-08");
    await page.locator("#applyDates").click(); await ready(page);
    await scope(["a-0", "a-1"], 1, 1);
    await expect(page.locator("#periodResult")).toHaveText("2 Work IQ tool calls (Mar 8, 2026)");
    await choose("day");
    await closeAnalyzeFilters(page); await navigateMain(page, "reports");
    await page.locator("#reportDeskActivity").click();
    const picker = page.getByRole("dialog", { name: "Choose activity" });
    await picker.getByRole("radio", { name: /^Current Analyze view/ }).check();
    await picker.getByRole("button", { name: "Use activity", exact: true }).click();
    await page.locator("#reportCustomSetup").click();
    const response = page.waitForResponse(response => response.url().endsWith("/api/preview"));
    await page.locator("#prepareReportPreview").click();
    assert.equal((await response).status(), 200);
    await expect(page.locator("#reportPreviewDrawer")).toBeVisible();
    const preview = inputs.findLast(row => row.path === "/api/preview").input;
    assert.deepEqual(preview.selection.scenarioIds, ["unified-a"]);
    assert.deepEqual(preview.options.dateSelection, { range: "day", from: "2026-03-08", to: "2026-03-08" });
    await page.keyboard.press("Escape");
    await navigateMain(page, "home");
    await choose("day");
    await closeAnalyzeFilters(page); await navigateMain(page, "compare");
    await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");
    const periods = await openDatePicker(page, "compare", "Custom dates");
    for (const [side, value] of [["A", "2026-02-28"], ["B", "2026-03-01"]]) {
        await periods.getByLabel(`Period ${side} from`, { exact: true }).fill(value);
        await periods.getByLabel(`Period ${side} to`, { exact: true }).fill(value);
    }
    const compared = page.waitForResponse(response => response.url().endsWith("/api/period-comparison") && response.ok());
    await periods.getByRole("button", { name: "Apply dates", exact: true }).click();
    const comparison = await (await compared).json();
    assert.deepEqual(comparison.periods.baseline.analytics.rows.map(row => row.toolCallId), ["f-0"]);
    assert.deepEqual(comparison.periods.later.analytics.rows.map(row => row.toolCallId), ["d-0"]);
    await navigateMain(page, "analyze"); await ready(page);
    await scope(["a-0", "a-1"], 1, 1);
    await choose("custom");
    await page.locator("#fromFilter").fill("2026-04-02"); await page.locator("#toFilter").fill("2026-04-02");
    await expect(page.locator("#applyDates")).toBeDisabled();
    await scope(["a-0", "a-1"], 1, 1);
    await choose("capture"); await scope(all, 10, 8, 1);
});

test("Today follows a 25-hour civil day and refreshes its range after local midnight", async t => {
    const stamps = ["2026-11-01T06:59:59.999Z", "2026-11-01T07:00:00Z", "2026-11-01T08:30:00Z",
        "2026-11-01T09:30:00Z", "2026-11-02T07:59:59.999Z", "2026-11-02T08:00:00Z"];
    const source = stamps.map((startedAt, i) => {
        const record = fixture(`fall-${i}`); record.toolCalls[0].startedAt = startedAt; return record;
    });
    const app = await setup(t, source, "2026-11-02T07:00:00Z"), { page } = app;
    await selectActivityOption(page, "dateFilter", "day");
    await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("4");
    await expect(page.locator("#periodResult")).toHaveText("4 Work IQ tool calls (Nov 1, 2026)");
    assert.deepEqual(app.snapshot().analytics.dateRange, {
        from: "2026-11-01T07:00:00.000Z", to: "2026-11-02T08:00:00.000Z", toExclusive: true,
    });
    await page.clock.setFixedTime(new Date("2026-11-02T09:00:00Z"));
    await page.evaluate(() => dispatchEvent(new Event("focus"))); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("1");
    await expect(page.locator("#periodResult")).toHaveText("1 Work IQ tool call (Nov 2, 2026)");
});

test("pending, superseded and failed date reads never mix accepted widget cohorts", async t => {
    const app = await setup(t), { page } = app;
    let release, entered;
    const held = new Promise(resolve => { entered = resolve; });
    t.after(() => release?.());
    await page.route("**/api/snapshot", async route => {
        const response = await route.fetch();
        await new Promise(resolve => { release = resolve; entered(); });
        await route.fulfill({ response });
    }, { times: 1 });
    await selectActivityOption(page, "dateFilter", "week"); await held;
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#activityCount")).toHaveText("11");
    await expect(page.locator("#periodResult")).toHaveText("11 Work IQ tool calls (All dates)");
    await expect(page.locator(".percentage-section")).toHaveAttribute("data-total", "11");
    await selectActivityOption(page, "dateFilter", "day"); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("2");
    await expect(page.locator("#periodResult")).toHaveText("2 Work IQ tool calls (Mar 8, 2026)");
    const late = page.waitForResponse(response => response.url().endsWith("/api/snapshot"));
    release(); await (await late).finished();
    await expect(page.locator("#activityCount")).toHaveText("2");
    await expect(page.locator(".percentage-section")).toHaveAttribute("data-total", "2");
    await expect(page.locator("#activityListSummary")).toHaveText("1 interaction · 2 matching tool calls");
    await expect(page.locator("#activityList article")).toHaveAttribute("data-view-key", "request:unified-a");
    await page.route("**/api/snapshot", route => route.fulfill({ status: 503,
        contentType: "application/json", body: '{"error":"Invented date read failure"}' }), { times: 1 });
    await selectActivityOption(page, "dateFilter", "month"); await ready(page);
    await expect(page.locator("#periodResult")).toHaveText("Previous results: 2 Work IQ tool calls (Mar 8, 2026)");
    await expect(page.locator(".percentage-section")).toHaveAttribute("data-total", "2");
    await expect(page.locator("#activityList article")).toHaveAttribute("data-view-key", "request:unified-a");
    assert.equal(app.inputs.filter(input => input.path === "/api/preview").length, 0);
    await page.locator("#resetView").click(); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("11");
    await expect(page.locator("#periodResult")).toHaveText("11 Work IQ tool calls (All dates)");
});
