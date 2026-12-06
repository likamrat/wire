import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { privateFixture, chooseTheme, navigateSettings, selectActivityOption } from "../support/helpers.mjs";

const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
const proofs = process.env.WIRE_CONNECTION_PROOFS;
async function capture(page, name) {
    if (!proofs) return;
    await mkdir(proofs, { recursive: true });
    await page.screenshot({ path: path.join(proofs, name + ".png"), fullPage: true });
}
async function setup(t, approved = true) {
    const cleanup = [];
    let app;
    if (approved) app = await searchFixture({ after: action => cleanup.push(action) }, { reply: false });
    else {
        const fixture = await privateFixture({ after: action => cleanup.push(action) });
        const runtime = await startServer(fixture.context, createExportController(fixture.context), { port: 0, collector: { timers: false } });
        app = { ...fixture, runtime };
        cleanup.unshift(() => runtime.close());
    }
    const before = await loadBoardState(app.context);
    const configPath = path.join(app.context.dataDir, "collector", "config.json");
    const savedConfig = approved ? await readFile(configPath) : null;
    const browser = await chromium.launch();
    const requests = [], errors = [];
    t.after(async () => {
        await browser.close();
        try {
            assert.deepEqual(errors, []);
            assert.equal(requests.some(url => /collection\/(configure|enabled|now)|assessment\/.*set|export|record/.test(url)), false);
            if (approved) assert.deepEqual(await readFile(configPath), savedConfig);
            else assert.equal((await app.runtime.collector.status()).config, null);
            const after = await loadBoardState(app.context);
            for (const key of ["evidence", "cards", "exports", "personalEvaluation"]) assert.deepEqual(after[key], before[key], key);
        } finally { for (const action of cleanup) await action(); }
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    await page.route("**/*", route => {
        if (new URL(route.request().url()).origin !== new URL(app.runtime.url).origin) {
            errors.push("Unexpected external request");
            return route.abort();
        }
        return route.continue();
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
    await page.goto(app.runtime.url + "#settings?section=connection");
    await ready(page);
    return { ...app, page, requests };
}

test("ordinary Connection shows source approval and history controls without exposing source paths", async t => {
    const { page, config } = await setup(t);
    await expect(page.locator("#approvedConnection")).toBeVisible();
    // This fixture saves collection paused; the source header reports that rather than claiming it is read.
    await expect(page.locator("#appRunState")).toHaveText("Collection paused");
    await expect(page.locator("#sourceCommit")).toBeHidden();
    await expect(page.locator("#collectionWindow-control")).toBeVisible();
    await expect(page.locator("#connectionStatus")).toHaveText("Paused");
    assert.equal(await page.locator(".permission-boundary").count(), 0);
    // 4a403aefa replaced the Pause/Resume collection button with the Collection switch; paused shows it off.
    const sourceActions = await page.locator("#approvedConnection .settings-actions :is(a,button,input):visible").evaluateAll(nodes =>
        nodes.map(node => node.getAttribute("role") === "switch" ? `${node.getAttribute("aria-label")} switch ${node.checked ? "on" : "off"}` : node.textContent));
    assert.deepEqual(sourceActions, ["Collection switch off"]);
    await expect(page.getByRole("switch", { name: "Collection" })).toBeEnabled();
    const reading = await page.locator(".settings-content").innerText();
    assert.ok(!reading.includes(config.appDbPath) && !reading.includes(config.sessionRoot));
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await page.evaluate(() => scrollTo(0, 0));
        await capture(page, `ordinary-${theme}-desktop`);
    }
    await page.setViewportSize({ width: 375, height: 900 });
    await page.evaluate(() => document.documentElement.style.fontSize = "200%");
    await navigateSettings(page, "connection");
    await expect(page.locator("#sourceDatabase")).toHaveValue(config.appDbPath);
    assert.ok((await page.locator("#connectionSourceToggle").boundingBox()).height >= 44);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await capture(page, "ordinary-dark-375-200");
    if (proofs) await writeFile(path.join(proofs, "ordinary-reading-order.json"), JSON.stringify({
        sourceActions, exactPathsVisibleOnCollection: false,
    }, null, 2));
});

test("unapproved setup still requires review and explicit approval after path inspection links", async t => {
    const { page, runtime } = await setup(t, false);
    await expect(page.locator("#connectionStatus")).toHaveText("Not connected");
    await expect(page.locator("#connectionSourceSummary")).toHaveText("Not connected");
    await expect(page.locator("#sourceCommitTitle")).toHaveText("What approving allows");
    await expect(page.locator("#approvedConnection")).toBeHidden();
    await page.goto(runtime.url + "#settings?section=connection&setting=source-paths"); await ready(page);
    await expect(page.locator("#sourceDatabase")).toBeFocused();
    await page.locator("#sourceDatabase").fill("C:\\invented-not-approved\\data.db");
    await page.locator("#sourceSessions").fill("C:\\invented-not-approved\\session-state");
    await page.locator("#sourceSessions").press("Enter");
    await selectActivityOption(page, "collectionWindow", "7");
    await expect(page.locator("#collectionWindow")).toHaveValue("7");
    await expect(page.locator("#approvalScope")).toContainText("Prompts are saved on this device");
    await expect(page.locator("#approvalScope")).toContainText("Last 7 days");
    await expect(page.locator("#connectCollection")).toHaveText("Approve source and start collection");
    await capture(page, "unapproved-source-review");
    await page.locator("#cancelSource").click();
    await expect(page.locator("#sourceDatabase")).toBeFocused();
    await expect(page.locator("#sourceDatabase")).not.toHaveValue("C:\\invented-not-approved\\data.db");
    await expect(page.locator("#collectionWindow")).toHaveValue("30");
});
