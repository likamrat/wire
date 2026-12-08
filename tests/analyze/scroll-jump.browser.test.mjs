import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { frontendRecords } from "../support/frontend-fixture.mjs";
import { chooseTheme, fulfillFixtureUpdateStatus } from "../support/helpers.mjs";

async function setup(t, frontend, options = {}) {
    const cleanups = [], errors = [];
    let browser;
    t.after(async () => {
        try { await browser?.close(); }
        finally { for (const cleanup of cleanups) await cleanup(); }
        assert.deepEqual(errors, []);
    });
    const { runtime } = await searchFixture({ after: fn => cleanups.push(fn) }, { frontend, reply: false, records: frontendRecords(12) });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 }, ...options });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/app-update", async route => {
        if (await fulfillFixtureUpdateStatus(route, new URL(runtime.url).origin)) return;
        errors.push("Unexpected app-update request");
        await route.abort();
    });
    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#activityList .activity-card").first()).toBeVisible();
    return { page, url: runtime.url };
}
const dock = (page, side) => page.locator(`.scroll-jump[data-edge=${side}]`);
const shown = (page, side) => dock(page, side).evaluate(node => node.dataset.visible === "true" && !node.inert);
// Records a property on every frame for a while, so motion is proven over time rather than from one still.
// "scroll" reads scrollY; a side reads that arrow's painted opacity.
function frames(page, what, ms = 700) {
    return page.evaluate(([what, ms]) => new Promise(resolve => {
        const read = () => what === "scroll" ? scrollY : Number(getComputedStyle(document.querySelector(`.scroll-jump[data-edge=${what}]`)).opacity);
        const values = [], start = performance.now();
        (function tick() {
            values.push(read());
            if (performance.now() - start < ms) requestAnimationFrame(tick); else resolve(values);
        })();
    }), [what, ms]);
}
const opacity = side => side;

for (const frontend of ["bundled", "react"]) test(`Analyze shows a fading go-to-top or bottom arrow in the scroll direction (${frontend})`, async t => {
    const { page, url } = await setup(t, frontend);
    // Hidden arrows are inert, so read their names from the button itself.
    await expect(dock(page, "bottom").locator("button")).toHaveAttribute("aria-label", "Go to bottom");
    await expect(dock(page, "top").locator("button")).toHaveAttribute("aria-label", "Go to top");
    assert.equal(await shown(page, "bottom"), false, "hidden at the very top");
    assert.equal(await shown(page, "top"), false);
    const focus = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

    // Scrolling down reveals Go to bottom with a gradual fade, without taking focus.
    await page.mouse.move(640, 400);
    const fadeIn = frames(page, opacity("bottom"));
    await page.mouse.wheel(0, 300);
    const rising = await fadeIn;
    assert.equal(await shown(page, "bottom"), true);
    assert.ok(rising[0] < .05 && rising.at(-1) > .99, JSON.stringify(rising));
    assert.ok(new Set(rising.filter(v => v > .02 && v < .98).map(v => v.toFixed(2))).size >= 3, `fades in over several frames: ${rising}`);
    assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), focus, "appearing never takes focus");
    assert.equal(await shown(page, "top"), false);

    // Scrolling up swaps to Go to top; the bottom arrow fades out in place.
    const fadeOut = frames(page, opacity("bottom"));
    await page.mouse.wheel(0, -120);
    const falling = await fadeOut;
    assert.equal(await shown(page, "top"), true);
    assert.equal(await shown(page, "bottom"), false);
    assert.ok(falling.some(v => v > .02 && v < .98) && falling.at(-1) < .01, `fades out over time: ${falling}`);

    // The control's face reads in both themes, and the content behind it fades into the page ground.
    for (const theme of ["dark", "light"]) {
        await chooseTheme(page, theme);
        const paint = await dock(page, "top").evaluate(node => ({
            fade: getComputedStyle(node, "::before").backgroundImage, face: getComputedStyle(node.querySelector("button"), "::before").backgroundColor,
            ink: getComputedStyle(node.querySelector("button")).color }));
        assert.match(paint.fade, /linear-gradient/);
        assert.notEqual(paint.face, paint.ink, `${theme}: the arrow stands out from its face`);
    }

    // Go to bottom scrolls smoothly and leaves once the page arrives.
    await page.mouse.wheel(0, 200);
    await expect.poll(() => shown(page, "bottom")).toBe(true);
    const travel = frames(page, "scroll", 1200);
    await dock(page, "bottom").getByRole("button").click();
    const ys = await travel;
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    assert.ok(new Set(ys.filter(y => y > ys[0] + 2 && y < max - 2)).size >= 3, `smooth travel: ${ys}`);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(max - 1);
    await expect.poll(() => shown(page, "bottom")).toBe(false);
    assert.equal(await shown(page, "top"), false, "hidden at the very bottom");

    // From the keyboard: reachable while shown, and the keyboard continues from the page title after Go to top.
    await page.mouse.wheel(0, -200);
    await expect.poll(() => shown(page, "top")).toBe(true);
    await dock(page, "top").getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("#pageTitle")).toBeFocused();
    await expect.poll(() => shown(page, "top")).toBe(false);

    // The reader keeps its own column; the arrow stays over the workspace beside it.
    await page.mouse.wheel(0, 300);
    await expect.poll(() => shown(page, "bottom")).toBe(true);
    await page.locator("#activityList .card-excerpt").first().click();
    await expect(page.locator("#contextSidebar")).toBeVisible();
    await page.waitForFunction(() => !document.getElementById("contextSidebar").getAnimations().length);
    const reader = await page.locator("#contextSidebar").boundingBox(), arrow = await dock(page, "bottom").getByRole("button").boundingBox();
    if (arrow) assert.ok(arrow.x + arrow.width <= reader.x + 1, "never covers the reader");
    await page.keyboard.press("Escape");

    // Narrow: the arrow stays inside the screen and the page doesn't scroll sideways.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.mouse.move(200, 400); await page.mouse.wheel(0, 200);
    await expect.poll(() => shown(page, "bottom")).toBe(true);
    const narrow = await dock(page, "bottom").getByRole("button").boundingBox();
    assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 390);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    // Other pages don't offer it.
    await page.goto(new URL("/reports", url).href);
    await expect(page.locator("#reportsView")).toBeVisible();
    await expect.poll(() => shown(page, "bottom")).toBe(false);
    assert.equal(await shown(page, "top"), false);
});

test("reduced motion jumps at once and a page that doesn't scroll shows no arrow", async t => {
    const { page } = await setup(t, "bundled", { reducedMotion: "reduce" });
    await page.mouse.move(640, 400); await page.mouse.wheel(0, 300);
    await expect.poll(() => shown(page, "bottom")).toBe(true);
    const travel = frames(page, "scroll", 400);
    await dock(page, "bottom").getByRole("button").click();
    const ys = await travel, max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    assert.deepEqual([...new Set(ys)].filter(y => y > ys[0] + 2 && y < max - 2), [], `no intermediate scroll positions: ${ys}`);
    await page.setViewportSize({ width: 1280, height: 8000 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
    assert.equal(await shown(page, "bottom"), false);
    assert.equal(await shown(page, "top"), false);
});
