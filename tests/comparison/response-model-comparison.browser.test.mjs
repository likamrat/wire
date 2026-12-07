import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { createExportController } from "../../lib/export.mjs";
import { startServer } from "../../lib/server.mjs";
import { openAnalyzeFilters, privateFixture, selectActivityOption } from "../support/helpers.mjs";
import { records } from "./response-model-fixture.mjs";

test("Analyze filters by response model and Compare puts each model's Work IQ tool call results side by side", { timeout: 60000 }, async t => {
    const { context } = await privateFixture(t, records());
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    const ready = () => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");

    await page.goto(`${runtime.url}?scope=all&model=model-b`);
    await ready();
    await expect(page.locator("#activityCount")).toHaveText("2");
    await expect(page.locator("#filterChips")).toContainText("Model: model-b");
    assert.deepEqual(await page.locator("#modelFilter option").evaluateAll(nodes => nodes.map(node => node.value)), ["all", "model-a", "model-b"]);
    await openAnalyzeFilters(page);
    await page.getByRole("button", { name: "Remove model filter: model-b" }).click();
    await ready();
    await expect(page.locator("#activityCount")).toHaveText("6");

    await page.goto(`${runtime.url}compare?scope=all&aFrom=2026-10-13&aTo=2026-10-13&bFrom=2026-10-14&bTo=2026-10-14`);
    const models = page.locator(".compare-models");
    await expect(models).toBeVisible({ timeout: 20000 });
    const rows = await models.locator("table").first().locator("tbody tr").evaluateAll(nodes => nodes.map(row => [...row.cells].map(cell => cell.textContent.trim())));
    assert.deepEqual(rows.map(row => row.slice(0, 3)), [
        ["model-a", "No calls", "50% (1 of 2 Work IQ tool calls)"],
        ["model-b", "No calls", "100% (2 of 2 Work IQ tool calls)"],
        ["Several models", "No calls", "100% (1 of 1 Work IQ tool call)"],
        ["No model recorded", "No calls", "0% (0 of 1 Work IQ tool call)"],
    ]);
    await models.getByRole("button", { name: /^model-a, Selected: 50%/ }).click();
    await expect(page.locator(".compare-inspection h2")).toHaveText("model-a, Selected");
    await page.goto(`${runtime.url}compare?scope=all&model=model-b&aFrom=2026-10-13&aTo=2026-10-13&bFrom=2026-10-14&bTo=2026-10-14`);
    await expect(models.locator("tbody tr").first()).toContainText("100% (2 of 2 Work IQ tool calls)");
    await expect(page.locator("#createPeriodReport")).toBeEnabled();
    assert.deepEqual(errors, []);
});

test("Trends filters by response model with the same attribution as Analyze", { timeout: 60000 }, async t => {
    const { context } = await privateFixture(t, records());
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${runtime.url}trends?measure=rhythm&period=custom&from=2026-10-14&to=2026-10-14`);
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    assert.deepEqual(await page.locator("#trendsResponsemodel option").evaluateAll(nodes => nodes.map(node => node.value)), ["", "model-a", "model-b"]);
    await selectActivityOption(page, "trendsResponsemodel", "model-b");
    const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    const value = await (await response).json();
    assert.deepEqual([value.filters.model, value.totals.calls], ["model-b", 2]);
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByRole("button", { name: "1 filter applied", exact: true })).toHaveAttribute("title", "Model: model-b");
    assert.deepEqual(errors, []);
});