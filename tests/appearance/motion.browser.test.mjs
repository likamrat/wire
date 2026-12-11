import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { createExportController } from "../../lib/export.mjs";
import { startServer } from "../../lib/server.mjs";
import { privateFixture, chooseTheme } from "../support/helpers.mjs";
import { frontendRecords } from "../support/frontend-fixture.mjs";

// Records what the page actually runs: each transition's timing and starting keyframe, and each list-row entrance.
function recordMotion() {
    window.__transitions = []; window.__entrances = [];
    document.addEventListener("transitionrun", event => {
        const animation = event.target.getAnimations?.().find(item => item.transitionProperty === event.propertyName);
        if (!animation || !event.target.matches?.(".select-popup")) return;
        const { duration } = animation.effect.getTiming(), [from] = animation.effect.getKeyframes();
        window.__transitions.push({ property: event.propertyName, duration, from: from?.[event.propertyName] });
    }, true);
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
        if (this.matches?.("#activityList article")) window.__entrances.push({ key: this.dataset.viewKey, delay: options?.delay ?? 0, duration: options?.duration });
        return animate.call(this, keyframes, options);
    };
}

for (const frontend of [undefined, "react"]) {
    test(`motion: menus open from their control, presses tint without moving, new rows enter in turn, and reduced motion only fades (${frontend ?? "standalone"})`, async t => {
        const { context } = await privateFixture(t, frontendRecords(60));
        const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false }, frontend });
        t.after(() => runtime.close());
        const browser = await chromium.launch(); t.after(() => browser.close());
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC", reducedMotion: "no-preference" });
        page.setDefaultTimeout(7500);
        const errors = []; page.on("pageerror", error => errors.push(error.message));
        t.after(() => assert.deepEqual(errors, []));
        await page.addInitScript(recordMotion);
        await page.goto(runtime.url);
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        const rows = page.locator("#activityList article[data-view-key]");
        await expect(rows.first()).toBeVisible();

        // The first rows enter one after another from the shared tokens, at most eight of them.
        const first = await page.evaluate(() => window.__entrances);
        assert.equal(first.length, Math.min(8, await rows.count()));
        assert.deepEqual(first.map(entry => [entry.delay, entry.duration]), first.map((_, index) => [index * 50, 280]));
        // Another page is a new set of rows; coming back to rows already shown doesn't replay them.
        await page.evaluate(() => { window.__entrances = []; });
        await page.locator("#activityView").getByRole("button", { name: "Next", exact: true }).first().click();
        await expect.poll(() => page.evaluate(() => window.__entrances.length)).toBeGreaterThan(1);
        // Input wins over the entrance: moving focus settles every row at its real place at once.
        await rows.first().locator("a,button").first().focus();
        assert.equal(await page.evaluate(() => [...document.querySelectorAll("#activityList article")].some(row => row.getAnimations().length)), false);
        await page.evaluate(() => { window.__entrances = []; });
        await page.locator('a[href^="/reports"]:visible').first().click();
        await page.goBack();
        await expect(rows.first()).toBeVisible();
        await page.waitForTimeout(300);
        assert.deepEqual(await page.evaluate(() => window.__entrances), []);

        const trigger = page.locator("#activityUsageSort-control"), popup = page.locator(".select-popup");
        for (const theme of ["light", "dark"]) {
            await chooseTheme(page, theme);
            // Light opens below the trigger, Dark above it, so both placements are checked.
            await trigger.evaluate((node, block) => node.scrollIntoView({ block }), theme === "light" ? "center" : "end");
            await page.evaluate(() => { window.__transitions = []; });
            await trigger.focus(); await page.keyboard.press("Enter");
            await page.waitForFunction(() => document.querySelector(".select-popup:popover-open")?.getAnimations().length === 0);
            const opened = await page.evaluate(() => window.__transitions);
            const transform = opened.find(entry => entry.property === "transform"), opacity = opened.find(entry => entry.property === "opacity");
            assert.ok(transform && opacity, JSON.stringify(opened));
            assert.deepEqual([transform.duration, opacity.duration], [280, 260], theme);
            // It grows from a point just past the trigger edge (an 8px drop plus the scale), on whichever side it was placed.
            const side = await popup.evaluate(node => node.dataset.side);
            assert.equal(side, theme === "light" ? "bottom" : "top");
            assert.equal(transform.from, "scale(0.95)", theme);
            const [originY, height] = await popup.evaluate(node => [parseFloat(getComputedStyle(node).transformOrigin.split(" ")[1]), node.offsetHeight]);
            assert.ok(Math.abs(side === "top" ? originY - height - 160 : originY + 160) < 1, `${theme} origin ${originY} of ${height}`);
            // Placement uses layout sizes, so the settled menu sits its 6px gap from the trigger.
            const [box, menu] = await Promise.all([trigger.boundingBox(), popup.boundingBox()]);
            const gap = side === "top" ? box.y - (menu.y + menu.height) : menu.y - (box.y + box.height);
            assert.ok(Math.abs(gap - 6) < 1, `${theme} gap ${gap}`);
            assert.deepEqual(await popup.evaluate(node => [getComputedStyle(node).opacity, getComputedStyle(node).transform]), ["1", "none"]);
            // Escape returns keyboard focus to the trigger, still visibly focused.
            await page.keyboard.press("Escape");
            await expect(trigger).toBeFocused();
            assert.ok(await trigger.evaluate(node => node.matches(":focus-visible")));
        }

        // Closing fades out over 140 ms, but the menu takes no input from the moment it closes: the next key and wheel land
        // at once. The fade is slowed here only so each check happens inside it.
        await trigger.evaluate(node => node.scrollIntoView({ block: "center" }));
        await trigger.click();
        await page.waitForFunction(() => document.querySelector(".select-popup:popover-open")?.getAnimations().length === 0);
        const shown = await popup.boundingBox();
        await page.evaluate(() => {
            window.__transitions = [];
            document.addEventListener("transitionrun", event => {
                if (event.target.matches(".select-popup,.wire-local-choices")) for (const animation of event.target.getAnimations()) animation.playbackRate = .05;
            }, true);
        });
        const fading = () => popup.evaluate(node => !node.matches(":popover-open") && node.getAnimations().some(a => a.playState === "running")
            && Number(getComputedStyle(node).opacity) > 0);
        await page.keyboard.press("Escape");
        assert.ok(await fading(), "the menu fades out");
        assert.deepEqual((await page.evaluate(() => window.__transitions)).filter(entry => entry.property === "opacity").map(entry => entry.duration), [140]);
        await expect(trigger).toBeFocused();
        assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest(".select-popup")),
            { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 }), false, "pointers pass through the closing menu");
        await page.keyboard.press("Tab");
        assert.equal(await trigger.evaluate(node => node === document.activeElement), false, "the next key moves on at once");
        const scrolled = await page.evaluate(() => scrollY);
        await page.mouse.move(shown.x + shown.width / 2, shown.y + shown.height / 2); await page.mouse.wheel(0, 240);
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(scrolled);
        assert.ok(await fading(), "both landed while the menu was still fading");
        await page.evaluate(() => { for (const animation of document.getAnimations()) animation.finish(); });
        await expect(page.locator(".select-popup:visible")).toHaveCount(0);

        // Focus inside a menu that closes (as with Apply in a date panel) leaves it at once, so PageDown scrolls the page.
        await page.locator('a[href^="/trends"]:visible').first().click();
        await page.locator("#trendsView button.filter-entry").click();
        const panel = page.locator(".wire-local-choices:popover-open");
        await page.waitForFunction(() => document.querySelector(".wire-local-choices:popover-open")?.getAnimations().length === 0);
        await panel.locator("button").first().focus();
        await page.evaluate(() => { window.scrollTo({ top: 0, behavior: "instant" }); window.__closing = document.querySelector(".wire-local-choices:popover-open"); window.__closing.hidePopover(); });
        assert.ok(await page.evaluate(() => window.__closing.getAnimations().some(a => a.playState === "running")), "the panel fades out");
        assert.equal(await page.evaluate(() => window.__closing.contains(document.activeElement)), false, "focus leaves the closing panel");
        await page.keyboard.press("PageDown");
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
        assert.ok(await page.evaluate(() => window.__closing.getAnimations().some(a => a.playState === "running")), "PageDown landed during the fade");
        await page.evaluate(() => { for (const animation of document.getAnimations()) animation.finish(); });
        await page.locator(".primary-navigation a:visible").filter({ hasText: "Analyze" }).first().click();
        await expect(rows.first()).toBeVisible();
        // A held button tints quickly and keeps its exact geometry; releasing elsewhere doesn't activate it.
        const button = page.locator("#analyzeToolbar button").filter({ hasText: /^\s*Filters\s*$/ });
        await button.scrollIntoViewIfNeeded();
        const geometry = () => button.evaluate(node => [JSON.stringify(node.getBoundingClientRect()),
            node.nextElementSibling?.getBoundingClientRect().x ?? null, node.previousElementSibling?.getBoundingClientRect().x ?? null]);
        const before = await geometry(), area = await button.boundingBox();
        await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2); await page.mouse.down();
        assert.equal(await button.evaluate(node => getComputedStyle(node).transitionDuration.split(",")[0].trim()), "0.1s");
        await page.waitForTimeout(150);
        assert.deepEqual(await geometry(), before);
        assert.equal(await button.evaluate(node => getComputedStyle(node).transform), "none");
        await page.mouse.move(5, 5); await page.mouse.up();
        assert.equal(await button.evaluate(node => getComputedStyle(node).transitionDuration.split(",")[0].trim()), "0.2s");
        await expect(page.locator("#analyzeFilterDialog[open]")).toHaveCount(0);

        // Reduced motion: the menu only fades, a held button keeps its place and new rows appear at once.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.evaluate(() => { window.__transitions = []; window.__entrances = []; });
        await trigger.scrollIntoViewIfNeeded();
        await trigger.click();
        await expect(page.locator(".select-popup:popover-open")).toHaveCount(1);
        await page.waitForFunction(() => document.querySelector(".select-popup:popover-open")?.getAnimations().length === 0);
        assert.deepEqual((await page.evaluate(() => window.__transitions)).map(entry => [entry.property, entry.duration]), [["opacity", 120]]);
        assert.equal(await popup.evaluate(node => getComputedStyle(node).transform), "none");
        await page.keyboard.press("Escape");
        // Under reduced motion it closes at once.
        assert.equal(await page.locator(".select-popup:visible").count(), 0);
        await button.scrollIntoViewIfNeeded();
        const held = await button.boundingBox();
        await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2); await page.mouse.down();
        assert.equal(await button.evaluate(node => getComputedStyle(node).transform), "none");
        await page.mouse.move(5, 5); await page.mouse.up();
        await page.locator("#activityView").getByRole("button", { name: "Next", exact: true }).first().click();
        await page.waitForTimeout(200);
        assert.deepEqual(await page.evaluate(() => window.__entrances), []);
    });
}
