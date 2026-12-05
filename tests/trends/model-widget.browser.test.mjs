import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { privateFixture, chooseTheme, selectActivityOption, restoreLegacySearch, openAnalyzeFilters, closeAnalyzeFilters } from "../support/helpers.mjs";
import { modelRecords, modelNames } from "./model-widget-fixture.mjs";
import { createPercentageCharts } from "../../lib/percentage-charts.mjs";

const proof = process.env.WIRE_MODEL_PROOFS;
test("normal Analyze entry keeps Model counts, coverage and layout within the shared analytical scope", { timeout: 90000 }, async t => {
    const cleanup = [], records = modelRecords(), original = structuredClone(records), errors = [], denied = [], evidence = [];
    let root, context, before, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); await runtime?.close();
        if (registered) {
            const after = await loadBoardState(context);
            for (const key of ["evidence", "cards", "exports", "personalEvaluation"]) assert.deepEqual(after[key], before[key], key);
        }
        for (const fn of cleanup) await fn();
        if (registered) {
            assert.deepEqual(records, original);
            assert.deepEqual(errors, []); assert.deepEqual(denied, []);
        }
    });
    ({ root, context } = await privateFixture({ after: fn => cleanup.push(fn) }, records));
    before = await loadBoardState(context);
    runtime = await startServer(context, createExportController(context), {
        port: 0, collector: { timers: false }, search: { modelDirectory: path.join(root, "not-provisioned"), heartbeatMs: 60000 },
        evaluation: { evaluatorFactory: () => { throw Error("No evaluator in Model visualization proof"); } },
    });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, timezoneId: "UTC", reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    const reads = ["/api/snapshot", "/api/collection/status", "/api/assessment/overview", "/api/assessment/detail",
        "/api/evaluation/automatic/summary", "/api/report-artifacts/list"];
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(runtime.url).origin && (request.method() === "GET" || reads.includes(url.pathname))) return route.continue();
        denied.push(url.pathname); return route.abort();
    });
    registered = true;
    await page.clock.setFixedTime(new Date("2026-10-14T18:00:00Z"));
    await page.goto(runtime.url);
    const ready = async () => {
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    };
    await ready();
    const widget = page.locator('[data-percentage-card="models"]');
    const data = page.locator('[data-view-key="percentage:models:exact"]');
    const guideData = page.locator("#chartReferenceData");
    const openModelData = async () => {
        await closeAnalyzeFilters(page);
        await page.locator("#openChartReference").click();
        await page.locator('#chartReferenceTopics button[data-reference-topic="models"]').click();
        await page.locator("#chartReferenceShowData").click();
        await guideData.locator(".percentage-reference-notes>summary").click();
    };
    const closeModelData = async () => {
        await page.locator("#analyzeResultsSection").click();
        await expect(page.locator("#meaning")).toBeHidden();
    };
    const reset = async () => {
        await openAnalyzeFilters(page);
        await page.locator("#resetView").click();
        await closeAnalyzeFilters(page);
    };
    const exact = async (name, total, counts, calls) => {
        await ready();
        await expect(widget).toHaveAttribute("data-total", String(total));
        await expect(widget.locator(".percentage-denominator")).toHaveClass(/visually-hidden/);
        await expect(widget.locator(".percentage-denominator")).toHaveText(`${total} matching ${total === 1 ? "interaction" : "interactions"}`);
        await expect(widget.locator(".percentage-model-coverage")).toHaveCount(0);
        await expect(widget.locator(".percentage-content > :not(.percentage-legend,.percentage-empty)")).toHaveCount(0);
        await expect(widget.locator(".percentage-empty")).toHaveCount(Object.keys(counts).length ? 0 : 1);
        await expect(page.locator("#activityCount")).toHaveText(String(calls));
        const rows = await widget.locator(".percentage-legend-row").evaluateAll(nodes => nodes.map(node => ({
            model: node.dataset.category, count: Number(node.dataset.count),
            label: node.querySelector(".percentage-label").textContent,
            value: node.querySelector(".percentage-value").textContent,
            fraction: Number(node.querySelector(".percentage-bar").dataset.fraction),
            width: node.querySelector(".percentage-bar").style.width,
        })));
        assert.deepEqual(Object.fromEntries(rows.map(row => [row.model, row.count])), counts);
        for (const row of rows) {
            assert.equal(row.label, row.model, "Without a catalog, show the recorded ID once");
            assert.equal(row.value, `${createPercentageCharts().percent(row.count, total)} (${row.count})`);
            assert.equal(row.fraction, row.count / total);
            assert.ok(Math.abs(parseFloat(row.width) - row.count / total * 100) < .0001);
        }
        const chartCalls = await page.locator(".flat-time-column").evaluateAll(nodes => nodes.reduce((sum, node) => sum + Number(node.dataset.total), 0));
        assert.equal(chartCalls, calls);
        const accessible = await widget.ariaSnapshot();
        assert.ok(accessible.includes(`${total} matching ${total === 1 ? "interaction" : "interactions"}`));
        evidence.push({ name, total, calls, rows, definitions: await data.locator(".percentage-note").textContent(), accessible });
    };
    const allCounts = { [modelNames[1]]: 2, [modelNames[0]]: 2, [modelNames[2]]: 1, [modelNames[3]]: 1 };
    await expect(widget.locator("h3")).toHaveText("Response models");
    await exact("all", 9, allCounts, 11);
    const allDefinitions = "Share of all matching interactions, including those with missing model names; an interaction may use more than one model."
        + " 1 partial / 2 not recorded / 2 not verified / 1 conflicting.";
    await expect(data.locator(".percentage-note")).toHaveText(allDefinitions);
    assert.equal(await widget.locator(".percentage-content a").count(), Object.keys(allCounts).length);
    assert.equal(await widget.locator(".percentage-content :is(button,svg)").count(), 0, "No overlapping pie");
    assert.equal(await page.locator("#dateFilter").count(), 1);
    for (const [value, total, counts, calls] of [
        ["day", 4, { [modelNames[0]]: 2, [modelNames[1]]: 1 }, 6],
        ["week", 7, allCounts, 9],
        ["month", 8, allCounts, 10],
    ]) {
        await selectActivityOption(page, "dateFilter", value);
        await exact(value, total, counts, calls);
    }
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2026-10-12");
    await page.locator("#toFilter").fill("2026-10-12");
    await page.locator("#applyDates").click();
    await exact("custom", 1, { [modelNames[2]]: 1 }, 1);
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2026-09-30");
    await page.locator("#toFilter").fill("2026-09-30");
    await page.locator("#applyDates").click();
    await exact("historical absence is coverage", 1, {}, 1);
    await expect(widget.locator(".percentage-empty")).toHaveText("WIRE can’t tell which models these interactions used.");
    await openModelData();
    await expect(guideData.locator(".percentage-note")).toBeVisible();
    await expect(guideData.locator(".percentage-note")).toContainText("1 not recorded.");
    await expect(guideData.locator("caption")).toHaveText("1 interaction; models can overlap.");
    await expect(guideData.locator("tbody tr")).toHaveCount(0);
    await closeModelData();
    await reset();
    await exact("reset dates", 9, allCounts, 11);
    await selectActivityOption(page, "outcomeFilter", "failure");
    await selectActivityOption(page, "serviceAssociationFilter", "Mail");
    await selectActivityOption(page, "toolFilter", "workiq-fetch");
    await selectActivityOption(page, "promptAuthorFilter", "user");
    await exact("filter intersection", 1, { [modelNames[0]]: 1 }, 1);
    await reset();
    await restoreLegacySearch(page, "Invented model instruction 1");
    await exact("one multi-model interaction", 1, { [modelNames[1]]: 1, [modelNames[0]]: 1 }, 1);
    await reset();
    await restoreLegacySearch(page, "no-invented-model-match");
    await ready();
    await expect(page.locator("#homeView")).toHaveAttribute("data-empty", "true");
    await expect(widget).toBeHidden();
    await expect(widget).toHaveAttribute("data-total", "0");
    await expect(widget.locator(".percentage-empty")).toHaveText("No matching interactions.");
    await reset();
    await exact("reset no-match", 9, allCounts, 11);
    await openModelData();
    await expect(guideData.locator(".percentage-note")).toBeVisible();
    await expect(guideData.locator(".percentage-note")).toHaveText(allDefinitions);
    await expect(guideData.locator("tbody tr")).toHaveCount(4);
    assert.deepEqual(await guideData.locator("tbody th").allTextContents(), Object.keys(allCounts));
    assert.deepEqual(await guideData.locator("tbody td").allTextContents(), Object.values(allCounts).map(String));
    await expect(guideData.locator("caption")).toHaveText("9 interactions; models can overlap.");
    await closeModelData();
    let release;
    await page.route("**/api/snapshot", async route => {
        await new Promise(resolve => { release = resolve; });
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Invented Model snapshot failure" }) });
    });
    await selectActivityOption(page, "dateFilter", "day");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "true");
    await expect(widget).toHaveAttribute("data-total", "9");
    await expect.poll(() => typeof release).toBe("function");
    release();
    await ready();
    await expect(page.locator("#periodResult")).toContainText("Previous results");
    await expect(widget).toHaveAttribute("data-total", "9");
    await page.unroute("**/api/snapshot");
    await selectActivityOption(page, "dateFilter", "day");
    await exact("retry scope change", 4, { [modelNames[0]]: 2, [modelNames[1]]: 1 }, 6);
    await reset();
    await exact("reset failed scope change", 9, allCounts, 11);
    for (const [width, textSize, theme] of [[1600, "", "dark"], [1600, "", "light"], [1100, "", "dark"], [390, "", "dark"], [390, "200%", "light"]]) {
        await page.setViewportSize({ width, height: 1000 });
        await chooseTheme(page, theme);
        await page.evaluate(size => { document.documentElement.style.fontSize = size; scrollTo(0, 0); }, textSize);
        await ready();
        const geometry = await page.evaluate(() => {
            const box = selector => {
                const rect = document.querySelector(selector).getBoundingClientRect();
                return { x: rect.x, y: rect.y + scrollY, width: rect.width, bottom: rect.bottom + scrollY };
            };
            return { tools: box('[data-breakdown="tools"]'), services: box('[data-breakdown="services"]'),
                models: box('[data-breakdown="models"]'), outcome: box(".analyze-outcome-summary"), chart: box(".analyze-chart-main"),
                overflow: document.documentElement.scrollWidth > innerWidth + 1 };
        });
        assert.equal(geometry.overflow, false);
        const boxes = [geometry.models, geometry.tools, geometry.services, geometry.outcome, geometry.chart];
        for (const [index, a] of boxes.entries()) for (const b of boxes.slice(index + 1)) {
            const horizontal = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
            assert.ok(horizontal <= 1 || vertical <= 1, "The existing packed widgets do not overlap.");
        }
        const clipped = await widget.locator(".percentage-label,.percentage-value").evaluateAll(nodes =>
            nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent));
        assert.deepEqual(clipped, [], "Exact model labels and counts wrap without clipping");
        evidence.push({ name: `${width}-${textSize || "normal"}-${theme}`, geometry });
        if (proof) {
            await mkdir(proof, { recursive: true });
            const name = `${width}-${textSize || "normal"}-${theme}`;
            await page.screenshot({ path: path.join(proof, `${name}-full.png`), fullPage: true });
            await page.locator(".analyze-dashboard").screenshot({ path: path.join(proof, `${name}-widgets.png`) });
            await writeFile(path.join(proof, `${name}.txt`), await page.locator("body").ariaSnapshot());
        }
    }
    if (proof) await writeFile(path.join(proof, "numerical-and-layout.json"), JSON.stringify(evidence, null, 2));
});
