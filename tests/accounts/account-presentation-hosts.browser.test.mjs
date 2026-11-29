import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { renderHtmlShell } from "../../lib/render.mjs";

test("account presentation hosts are real, empty and hidden before activation", async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ javaScriptEnabled: false });
    const requests = [];
    await page.route("**/*", route => {
        requests.push(route.request().url());
        return route.abort();
    });
    await page.setContent(renderHtmlShell("a".repeat(64), "account-hosts"));
    for (const id of ["wireAccountEntry", "microsoftConnectionHost"]) {
        const host = page.locator("#" + id);
        await expect(host).toHaveCount(1);
        await expect(host).toHaveAttribute("hidden", "");
        await expect(host).toBeHidden();
        await expect(host).toHaveText("");
        assert.equal(await host.locator(":scope > *").count(), 0);
    }
    assert.equal(await page.locator("#wireAccountEntry").evaluate(node =>
        node.parentElement.id === "navigationFooter" && node.parentElement.firstElementChild === node
        && node.closest("#navigationContent") !== null), true);
    assert.deepEqual(await page.locator('[data-settings-section="connection"]').evaluate(section =>
        [...section.querySelectorAll(":scope > :is(#settingsRefreshSlot, #microsoftConnectionHost, #sourceFoldControls, #connectionSource, #connectionPreferences)")]
            .map(node => node.id)),
    ["settingsRefreshSlot", "microsoftConnectionHost", "sourceFoldControls", "connectionSource", "connectionPreferences"],
    "Microsoft 365 follows the one-time check and stays outside Local sources and the shared schedule.");
    assert.deepEqual(requests, []);
});
