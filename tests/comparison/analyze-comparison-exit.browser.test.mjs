import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { privateFixture, restoreLegacySearch } from "../support/helpers.mjs";
import { openDatePicker } from "../analyze/analytics-date-picker.mjs";
import { periodFixture, periodQuery } from "./period-comparison-fixture.mjs";

const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");

async function setup(t) {
    const cleanup = [], { records } = periodFixture();
    const { context } = await privateFixture({ after: action => cleanup.push(action) }, records);
    const before = await loadBoardState(context);
    const denied = [], errors = [];
    let runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            await browser?.close(); await runtime?.close();
            if (registered) {
                assert.deepEqual(errors, []); assert.deepEqual(denied, []);
                assert.deepEqual(await loadBoardState(context), before);
            }
        } finally { for (const action of cleanup) await action(); }
    });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch(); const profile = await browser.newContext({
        viewport: { width: 1440, height: 1000 }, timezoneId: "America/New_York", reducedMotion: "reduce",
    });
    const page = await profile.newPage();
    let snapshot;
    await page.context().route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(runtime.url).origin || request.method() !== "GET" && ![
            "/api/snapshot", "/api/collection/status", "/api/assessment/overview", "/api/assessment/detail",
            "/api/evaluation/automatic/summary", "/api/period-comparison",
        ].includes(url.pathname)) { denied.push(url.pathname); return route.abort(); }
        return route.continue();
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", async response => {
        if (response.ok() && response.url().endsWith("/api/snapshot")) snapshot = await response.json();
    });
    registered = true;
    await page.goto(runtime.url + "#analyze?range=custom&from=2026-03-07&to=2026-03-07&services=Files&includeMissingService=true");
    await ready(page); await restoreLegacySearch(page, periodQuery);
    const originalIds = snapshot.analytics.rows.map(row => row.id).sort();
    await page.locator("#comparePeriods").click();
    const picker = await openDatePicker(page, "compare", "Custom dates");
    for (const [id, value] of Object.entries({ comparisonAFrom: "2026-03-07", comparisonATo: "2026-03-07",
        comparisonBFrom: "2026-03-08", comparisonBTo: "2026-03-09" })) await picker.locator("#" + id).fill(value);
    await picker.getByRole("button", { name: "Apply dates", exact: true }).click();
    await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");
    return { page, originalIds, snapshot: () => snapshot };
}

async function analyzeLink(page) {
    const link = page.locator('.primary-navigation [data-nav="analyze"]');
    if (!await link.isVisible()) await page.locator("#navigationToggle").click();
    await expect(link).toBeVisible();
    return link;
}

function ordinaryAddress(url) {
    const target = new URL(url, "http://localhost");
    assert.equal(target.pathname, "/");
    for (const key of ["compare", "from", "to", "services", "includeMissingService"]) assert.equal(target.searchParams.has(key), false);
    assert.doesNotMatch(url, new RegExp(periodQuery));
}
async function ordinaryScope(page) {
    ordinaryAddress(page.url());
    await expect(page.locator("#periodResult")).toHaveText("3 Work IQ tool calls (Mar 7, 2026)");
    await expect(page.locator("#serviceAssociationFilter")).toHaveValue("Files");
    await expect(page.locator("#serviceFocusScope")).toContainText("Files + calls with missing service details");
}

for (const activation of ["click", "keyboard"]) test(`Analyze restores its own filters and Back restores the independent comparison (${activation})`, { timeout: 30000 }, async t => {
    const { page, originalIds, snapshot } = await setup(t);
    const comparison = page.url();
    await expect(page.locator("#activitySearch")).toHaveValue("");
    if (activation === "keyboard") {
        await page.setViewportSize({ width: 390, height: 1000 });
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    }
    const link = await analyzeLink(page);
    ordinaryAddress(await link.getAttribute("href"));
    if (activation === "keyboard") { await link.focus(); await link.press("Enter"); }
    else await link.click();
    await ready(page);
    await expect(page.locator("#periodComparisonSetup")).not.toBeVisible();
    await expect(page.locator("#activityView")).toBeVisible();
    await ordinaryScope(page);
    await expect(page.locator("#activitySearch")).toHaveValue(periodQuery);
    assert.deepEqual(snapshot().analytics.rows.map(row => row.id).sort(), originalIds);
    assert.ok(await page.evaluate(() => document.activeElement !== document.body && document.activeElement.checkVisibility()),
        "The native exit keeps a visible keyboard destination");
    await page.goBack(); await ready(page);
    await expect(page.locator("#periodComparisonSetup")).toBeVisible();
    assert.equal(page.url(), comparison);
    await expect(page.locator("#activitySearch")).toHaveValue("");
});

test("the sidebar opens a fresh Analyze tab without transferring the private comparison origin", { timeout: 30000 }, async t => {
    const { page } = await setup(t), comparison = page.url(), link = await analyzeLink(page);
    ordinaryAddress(await link.getAttribute("href"));
    await expect(link).toHaveAttribute("href", "/");
    const [opened] = await Promise.all([page.context().waitForEvent("page"), link.click({ modifiers: ["Control"] })]);
    await ready(opened);
    ordinaryAddress(opened.url());
    await expect(opened.locator("#periodComparisonSetup")).not.toBeVisible();
    await expect(opened.locator("#activitySearch")).toHaveValue("");
    await expect(opened.locator("#serviceAssociationFilter")).toHaveValue("all");
    await expect(opened.locator("#periodResult")).toContainText("All dates");
    const direct = await page.context().newPage();
    await direct.goto(opened.url()); await ready(direct);
    await expect(direct.locator("#activitySearch")).toHaveValue("");
    await direct.close();
    assert.equal(page.url(), comparison);
    await expect(page.locator("#periodComparisonSetup")).toBeVisible();
    await expect(page.locator("#activitySearch")).toHaveValue("");
    await opened.close();
});

test("Analyze from a comparison record uses the same ordinary origin rather than the selected side dates", { timeout: 30000 }, async t => {
    const { page, originalIds, snapshot } = await setup(t);
    await page.locator("#viewComparisonCalls").click();
    await page.locator("#comparisonRecordsB").click();
    await page.locator("#comparisonExactRecordsB a.text-link").first().click();
    await expect(page.locator("#contextSidebar")).toBeVisible();
    const link = await analyzeLink(page);
    ordinaryAddress(await link.getAttribute("href"));
    await link.click(); await ready(page);
    await expect(page.locator("#contextSidebar")).not.toBeVisible();
    await expect(page.locator("#periodComparisonSetup")).not.toBeVisible();
    await ordinaryScope(page);
    await expect(page.locator("#activitySearch")).toHaveValue(periodQuery);
    assert.deepEqual(snapshot().analytics.rows.map(row => row.id).sort(), originalIds);
    await expect(page.locator("#resultsLink")).toHaveCount(0);
});
