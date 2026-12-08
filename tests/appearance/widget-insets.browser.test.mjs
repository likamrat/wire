import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { usagePreview } from "../analyze/usage-preview-fixture.mjs";
import { chooseTheme, navigateMain, navigateSettings } from "../support/helpers.mjs";
import { paintedWidgetInsets } from "../support/color-measurements.mjs";
import { loadBoardState } from "../../lib/store.mjs";

const proof = process.env.WIRE_WIDGET_INSET_PROOFS;
const widgets = [
    ["time", ".analyze-chart-main"], ["outcomes", ".analyze-outcome-summary"], ["usage", "#analyzeUsage"],
    ...["tools", "models", "authors", "services"].map(key => [key, `[data-percentage-card="${key}"]`]),
];
async function ready(page) {
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
}
async function setup(t, frontend, sparse = false) {
    const cleanup = [], errors = [];
    let context, before;
    t.after(async () => {
        try {
            assert.deepEqual(errors, []);
            if (before) {
                const after = await loadBoardState(context);
                for (const key of ["evidence", "cards", "exports"]) assert.deepEqual(after[key], before[key], key);
            }
        } finally { for (const close of cleanup.reverse()) await close(); }
    });
    const app = await usagePreview({ after: close => cleanup.push(close) }, frontend, { sparse });
    context = app.context; before = await loadBoardState(context);
    const browser = await chromium.launch(); cleanup.push(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce", timezoneId: "UTC", hasTouch: sparse });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(app.runtime.url);
    await ready(page);
    if (frontend === "react") await expect(page.locator("body")).toHaveClass(/wire-frontend-react/);
    else await expect(page.locator("body")).not.toHaveClass(/wire-frontend-react/);
    return page;
}
async function measure(page, entries, prefix, readings) {
    await ready(page);
    await page.mouse.move(0, 0);
    // Go to top or bottom floats over the scrolled edge with its fade; it isn't part of any widget's paint.
    const floating = await page.addStyleTag({ content: ".scroll-jump {visibility:hidden !important}" });
    for (const [key, selector] of entries) {
        const card = page.locator(selector).first();
        await expect(card).toBeVisible();
        const name = `${prefix}-${key}`;
        if (proof) await mkdir(proof, { recursive: true });
        readings.push({ name, ...await paintedWidgetInsets(card, proof && path.join(proof, `${name}.png`)) });
    }
    await floating.evaluate(node => node.remove());
    if (proof) await writeFile(path.join(proof, `${prefix}.json`), JSON.stringify(readings, null, 2));
}
function balanced(readings) {
    for (const { name, top, bottom } of readings) {
        assert.ok(Math.abs(top - bottom) <= 4, `${name}: painted top ${top.toFixed(1)}px / bottom ${bottom.toFixed(1)}px`);
        assert.ok(top >= 28 && top <= 35, `${name}: shares the established ~32px peer inset (${top.toFixed(1)}px)`);
    }
}

for (const frontend of ["react", "bundled"]) test(`${frontend}: compiled Analyze widgets balance painted edges, not just CSS padding`, async t => {
    const page = await setup(t, frontend), readings = [], models = page.locator('[data-percentage-card="models"]');
    const content = await page.locator("#percentageCharts").innerText();
    for (const [width, theme] of [[1920, "dark"], [390, "light"]]) {
        await page.setViewportSize({ width, height: 1080 }); await chooseTheme(page, theme);
        await measure(page, widgets, `${frontend}-${width}-${theme}`, readings);
        const frames = await page.evaluate(() => [
            [".analyze-chart-main", ".time-column", ".time-chart", ".dimensional-time-labels a"],
            ["#analyzeUsage", ".token-column", ".token-axis", ".token-history-dates time"],
        ].map(([card, column, baseline, date]) => {
            const root = document.querySelector(card), style = getComputedStyle(root);
            const tick = document.createRange(); tick.selectNodeContents(root.querySelector(date));
            return { paper: style.backgroundColor, radius: style.borderRadius, column: root.querySelector(column).getBoundingClientRect().width,
                dateGap: Math.round(tick.getBoundingClientRect().top - root.querySelector(baseline).getBoundingClientRect().bottom) };
        }));
        assert.deepEqual(frames[1], frames[0], "Both daily charts use the same card, column width and baseline-to-date spacing");
        if (frontend === "react" && width === 390) {
            const tokenStrip = page.locator(".token-history-scroll");
            assert.ok(await tokenStrip.evaluate(n => n.scrollWidth <= n.clientWidth + 1), "Four fitting days aren't widened by the SVG's intrinsic size");
        }
        await models.getByRole("button", { name: "Token share", exact: true }).click();
        await measure(page, [["token-share", '[data-percentage-card="models"]']], `${frontend}-${width}-${theme}`, readings);
        await models.getByRole("button", { name: "Interactions", exact: true }).click();
        assert.equal(await page.locator("#percentageCharts").innerText(), content);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const target = models.locator(".analyze-trend-link");
        assert.ok((await target.boundingBox()).height >= 44, "Header target remains accessible");
        await target.focus(); await expect(target).toBeFocused();
        await page.mouse.move(0, 0);
        if (proof) {
            await page.evaluate(() => scrollTo(0, 0)); await ready(page);
            await page.screenshot({ path: path.join(proof, `${frontend}-${width}-context.png`), fullPage: true });
        }
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await navigateMain(page, "settings"); await navigateSettings(page, "analyze");
    await page.locator('#analyzeLayout [data-section="models"] [data-step="-1"]').click();
    await page.getByRole("link", { name: "View Analyze", exact: true }).click();
    await expect(page.locator(".analyze-ordered-widgets")).toBeVisible();
    await measure(page, widgets, `${frontend}-custom-order`, readings);
    balanced(readings);
});

for (const frontend of ["react", "bundled"]) test(`${frontend}: collapsed Trends rows center title ink with their controls`, async t => {
    const page = await setup(t, frontend), readings = [];
    await page.setViewportSize({ width: 1440, height: 1100 }); await chooseTheme(page, "light");
    await navigateMain(page, "trends");
    await page.getByRole("button", { name: "View chart", exact: true }).click();
    await page.getByRole("button", { name: "Show or hide charts", exact: true }).click();
    await page.getByRole("button", { name: "Open all charts", exact: true }).click();
    await page.getByRole("button", { name: "Collapse all", exact: true }).click();
    const cards = page.locator(".trends-panel[data-collapsed=true]");
    await expect(cards).toHaveCount(9); await ready(page); await page.mouse.move(0, 0);
    if (proof) await mkdir(proof, { recursive: true });
    for (const card of await cards.all()) {
        const title = await paintedWidgetInsets(card, undefined, ".trends-title-group h2");
        // A collapsed row has no plot, so its Download chart as PNG action is hidden (web/trends.mjs card.download.hidden).
        const icon = await paintedWidgetInsets(card, undefined, ".trends-sizing>button:not([hidden]) svg");
        readings.push({ name: await card.getAttribute("data-family"), title, icon });
        const controls = card.locator(".trends-sizing>button:not([hidden])");
        await expect(controls).toHaveCount(2);
        for (const control of await controls.all()) {
            const box = await control.boundingBox();
            assert.ok(box.width >= 44 && box.height >= 44, "Collapsed controls keep their hit areas");
        }
    }
    if (proof) {
        await page.evaluate(() => scrollTo(0, 0)); await ready(page);
        await page.screenshot({ path: path.join(proof, `${frontend}-trends-collapsed.png`) });
        await writeFile(path.join(proof, `${frontend}-trends-collapsed.json`), JSON.stringify(readings, null, 2));
    }
    for (const { name, title, icon } of readings) {
        assert.ok(Math.abs(title.height - 82) <= 1, `${name}: retains the compact 80px interior plus border`);
        assert.ok(Math.abs(title.top - title.bottom) <= 4, `${name}: title ink centered (${title.top.toFixed(1)} / ${title.bottom.toFixed(1)}px)`);
        assert.ok(Math.abs((title.top - title.bottom) - (icon.top - icon.bottom)) <= 4, `${name}: title and control ink align`);
    }
    const first = page.locator('.trends-panel[data-family="problems"]');
    await first.getByRole("button", { name: "Expand Errors & failures", exact: true }).click();
    await expect(first.locator(".trends-plot")).toBeVisible();
    balanced([{ name: "expanded again", ...await paintedWidgetInsets(first) }]);
    await first.getByRole("button", { name: "Collapse Errors & failures", exact: true }).click();
    await expect(first.locator(".trends-plot")).toBeHidden();
    const again = await paintedWidgetInsets(first, undefined, ".trends-title-group h2");
    assert.ok(Math.abs(again.height - readings[0].title.height) <= 1, "Repeated collapse preserves the compact row height");
    assert.ok(Math.abs(again.top - again.bottom) <= 4, "Repeated collapse centers the title");
});
