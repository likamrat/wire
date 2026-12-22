import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { createTimingPresentation, createAssessmentWording } from "../../web/assessment-presentation.mjs";
import { createReportComparison } from "../../web/report-comparison.mjs";
import { compareFrozenReportFacts } from "../../lib/frozen-report-comparison.mjs";

// The change each one states, in milliseconds: negative is faster. Anything but its own amount, unit and direction fails.
const direction = { "\u2212": -1, "+": 1, faster: -1, slower: 1 };
const inMs = (amount, unit) => Math.round(Number(amount.replaceAll(",", "")) * (unit === "s" ? 1000 : 1));
function compareChange(text) {
    if (text === "Unchanged") return 0;
    const [, amount, unit, way] = /^([\d,.]+) (ms|s)\s(faster|slower)$/.exec(text) ?? assert.fail(`Compare's change: ${text}`);
    return direction[way] * inMs(amount, unit);
}
function spokenChange(text) {
    const [, zero, sign, amount, unit] = /Change: (?:(0 ms)|([\u2212+])([\d,.]+) (ms|s))\.$/.exec(text) ?? assert.fail(`Compare's spoken change: ${text}`);
    return zero ? 0 : direction[sign] * inMs(amount, unit);
}
function reportChange(text) {
    if (text === "Unchanged") return 0;
    const [, sign, amount, , secondSign, seconds] = /^([\u2212+])([\d,.]+) ms( \(([\u2212+])([\d,.]+) s\))?$/.exec(text) ?? assert.fail(`The report's change: ${text}`);
    const change = direction[sign] * inMs(amount, "ms");
    if (seconds) assert.equal(direction[secondSign] * inMs(seconds, "s"), change, "the report's own two units agree");
    return change;
}

test("live saved-report and period comparisons state the same change, each in its own wording", { timeout: 30000 }, async t => {
    const cases = [
        [-11850, "\u221211,850 ms (\u221211.85 s)"], [11850, "+11,850 ms (+11.85 s)"],
        [-325, "\u2212325 ms"], [325, "+325 ms"], [0, "Unchanged"],
    ];
    const records = cases.flatMap(([delta], index) => [12000, 12000 + delta].map((durationMs, side) => {
        const record = fixture(`invented-change-${index}-${side}`);
        const startedAt = `2026-01-${10 + index * 2 + side}T12:00:00.000Z`;
        record.userPrompt.sourceEventId = `invented-change-prompt-${index}-${side}`;
        record.userPrompt.sourceTimestamp = startedAt;
        record.followUpPrompts = [];
        Object.assign(record.toolCalls[0], { startedAt, durationMs,
            completedAt: new Date(Date.parse(startedAt) + durationMs).toISOString(), completionEventId: `invented-change-end-${index}-${side}` });
        return record;
    }));
    const cleanup = [], errors = [], denied = [];
    let context, before, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            await browser?.close(); await runtime?.close();
            if (registered) {
                assert.deepEqual(errors, []); assert.deepEqual(denied, []);
                assert.deepEqual(await loadBoardState(context), before);
            }
        } finally { for (const fn of cleanup) await fn(); }
    });
    ({ context } = await privateFixture({ after: fn => cleanup.push(fn) }, records));
    before = await loadBoardState(context);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ timezoneId: "UTC", reducedMotion: "reduce" });
    const saved = await browser.newPage();
    registered = true;
    page.on("pageerror", error => errors.push(error.message));
    saved.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(runtime.url).origin && (request.method() === "GET" || [
            "/api/snapshot", "/api/collection/status", "/api/assessment/overview",
            "/api/evaluation/automatic/summary", "/api/period-comparison",
        ].includes(url.pathname))) return route.continue();
        denied.push(url.pathname); return route.abort();
    });
    await saved.setContent("<main></main>");
    await saved.addScriptTag({ content: `const wording = (${createAssessmentWording.toString()})();
        const timing = (${createTimingPresentation.toString()})(() => {}, { compact: true });
        window.formatter = (${createReportComparison.toString()})(wording, timing.duration);` });
    for (const [index, [delta, expected]] of cases.entries()) {
        const from = `2026-01-${10 + index * 2}`, to = `2026-01-${11 + index * 2}`;
        await page.goto(runtime.url + `#analyze?compare=periods&aFrom=${from}&aTo=${from}&bFrom=${to}&bTo=${to}`);
        await page.locator("#createPeriodReport:visible").waitFor();
        await page.getByRole("button", { name: "Timing", exact: true }).click();
        const typical = page.locator(".compare-latency tbody tr").first();
        await expect.poll(async () => compareChange(await typical.locator(".compare-value-detail").textContent())).toBe(delta);
        const [spoken] = await typical.getByRole("button", { name: /Selected: / }).evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")));
        assert.equal(spokenChange(spoken), delta);
        const report = (id, value) => ({
            schemaVersion: 1, bundleId: `export-${id}`, snapshotHash: id.repeat(64), disclosureReviewed: true,
            patternVersion: 1, toolRows: [], patterns: [],
            metrics: [{ metric: "speed", kind: "duration", definitionId: "tool-duration", definitionVersion: 1,
                unit: "ms", basis: "observed", aggregation: "median", boundary: "tool-start-to-completion",
                state: "available", value, coverage: { count: 1, eligible: 1 } }],
            scope: { selectionKind: "selected", timeZone: "UTC", collectionDefinition: "synthetic", callTimesAvailable: false, historyComplete: false },
        });
        const model = compareFrozenReportFacts(report("a", 12000), report("b", 12000 + delta));
        await saved.evaluate(model => window.formatter.render(document.querySelector("main"), model), model);
        await expect(saved.locator(".comparison-delta")).toHaveText(expected);
        assert.equal(reportChange(await saved.locator(".comparison-delta").textContent()), delta);
    }
});
