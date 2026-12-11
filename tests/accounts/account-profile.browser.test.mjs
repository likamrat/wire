import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { SOURCE_PROFILE_ADAPTER } from "../../lib/source-profile.mjs";
import { createMicrosoftSession } from "../../lib/microsoft-session.mjs";
import { createFixtureRuntimeAccess, createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { createBoardTransport } from "../../lib/client-transport.mjs";
import { privateFixture, chooseTheme } from "../support/helpers.mjs";

function syntheticImage() {
    const chunk = (type, data) => {
        const content = Buffer.concat([Buffer.from(type), data]), length = Buffer.alloc(4), crc = Buffer.alloc(4);
        length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(content));
        return Buffer.concat([length, content, crc]);
    };
    const header = Buffer.alloc(13); header.writeUInt32BE(32, 0); header.writeUInt32BE(32, 4); header[8] = 8; header[9] = 2;
    const rows = Buffer.alloc(32 * 97);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
        const color = x >= 8 && x < 24 && y >= 8 && y < 24 ? [165, 208, 222] : [45, 99, 123];
        Buffer.from(color).copy(rows, y * 97 + 1 + x * 3);
    }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
        chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const png = syntheticImage();
async function setup(t, { qualified = true, copilotOnly = false } = {}) {
    const cleanup = [], { context } = await privateFixture({ after: work => cleanup.push(work) });
    let lifecycle, access, runtime, browser;
    const errors = [], external = [], calls = [];
    t.after(async () => {
        await browser?.close(); await runtime?.close(); await access?.close(); await lifecycle?.close();
        for (const work of cleanup.reverse()) await work();
        assert.deepEqual(errors, []); assert.deepEqual(external, []);
    });
    lifecycle = copilotOnly ? null : await createMicrosoftSession(context, { collection: { paused: true, windowDays: 30 } });
    access = copilotOnly ? await createCopilotRuntimeAccess(context) : await createFixtureRuntimeAccess(context, { lifecycle });
    const host = { login: "synthetic-riley", name: "Riley Chen", selected: "selection-one", calls: 0, publicCalls: [] };
    // The selected Copilot app account; unqualified setups have no app profile source at all.
    const readAppProfile = qualified ? async () => { host.calls++; return ({ adapter: SOURCE_PROFILE_ADAPTER, state: "available", reason: null, selection: "default",
        account: { id: host.selected, login: host.login, host: "github.com", name: host.name, avatarUrl: "https://avatars.githubusercontent.com/u/70001?v=4" },
        revision: createHash("sha256").update(JSON.stringify([host.selected, host.login, host.name])).digest("hex") }); } : undefined;
    runtime = await startServer(context, createExportController(context), {
        port: 0, collector: { timers: false }, access,
        githubProfile: { readAppProfile, fetch: async url => {
            host.publicCalls.push(url);
            return url.startsWith("https://api.github.com/") ? Response.json({
                type: "User", id: 70001, login: host.login, name: host.name,
                email: "never-publish@example.invalid", avatar_url: "https://avatars.githubusercontent.com/u/70001",
            }) : new Response(png, { headers: { "content-type": "image/png" } });
        } },
    });
    const origin = new URL(runtime.url).origin;
    const session = await fetch(origin + "/api/session", { method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" }, body: "{}" }).then(response => response.json());
    if (!copilotOnly) await fetch(origin + "/api/access/command", { method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "X-Board-Capability": session.capability },
        body: JSON.stringify({ schemaVersion: 1, action: "wire-sign-in", operationId: randomUUID(), generation: (await lifecycle.status()).generation }) });
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
    async function panel(beforeNavigate) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", request => {
            const url = new URL(request.url());
            if (url.pathname.startsWith("/api/")) calls.push({ page, path: url.pathname, body: request.postDataJSON() });
        });
        await page.route(url => url.origin !== origin, route => { external.push(route.request().url()); return route.abort(); });
        if (beforeNavigate) await beforeNavigate(page);
        await page.goto(new URL(`/settings?section=${copilotOnly ? "source-access" : "connection"}`, runtime.url).href);
        await expect(page.locator(copilotOnly ? "#connectionSourceTitle" : "#connectionTitle")).toBeVisible();
        return page;
    }
    return { panel, host, calls, lifecycle, access, context, runtime };
}
async function gate(page, label) {
    if (await page.locator("#wireAccountTrigger").getAttribute("aria-expanded") !== "true") await page.locator("#wireAccountTrigger").click();
    await expect(page.locator("#wireAccountGate")).toHaveText(label);
    await expect(page.locator("#wireAccountGate")).toBeEnabled();
    await page.locator("#wireAccountGate").click();
    // Sign-out asks once before the gate runs its original guarded action.
    if (label === "Sign out") await page.locator("#wireAccountSignOutConfirm").click();
}
async function capture(page, name) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    if (!process.env.WIRE_ACCOUNT_PRESENTATION_PROOFS) return;
    await mkdir(process.env.WIRE_ACCOUNT_PRESENTATION_PROOFS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.WIRE_ACCOUNT_PRESENTATION_PROOFS, name + ".png") });
}

test("the ordinary client delivers the qualified existing-host profile and withdraws it across tabs, Pause and reload", { timeout: 60000 }, async t => {
    const app = await setup(t), first = await app.panel(), second = await app.panel();
    for (const page of [first, second]) {
        await expect(page.locator("#wireAccountTrigger")).toContainText("Riley Chen");
        await expect(page.locator("#wireAccountTrigger img")).toBeVisible();
        assert.equal(await page.locator("#wireAccountTrigger img").evaluate(image => image.complete && image.naturalWidth > 0), true);
        assert.doesNotMatch(await page.content(), /never-publish@example/);
        assert.match(await page.locator("#wireAccountTrigger img").getAttribute("src"), /^\/api\/profile\/github\/avatar\/[a-f0-9]{64}$/);
    }
    const board = await loadBoardState(app.context);
    await app.lifecycle.updateCollection({ paused: true, windowDays: 30 });
    await expect(first.locator("#wireAccountTrigger")).toContainText("Riley Chen");
    await expect(first.locator("#workspace")).toBeVisible();
    await second.evaluate(() => {
        const walker = document.createTreeWalker(document.getElementById("wireAccountEntry"), NodeFilter.SHOW_TEXT);
        window.profileNodes = [];
        while (walker.nextNode()) if (/Riley|synthetic-riley/.test(walker.currentNode.data)) profileNodes.push(walker.currentNode);
        window.profileImage = document.querySelector("#wireAccountTrigger img").getAttributeNode("src");
    });
    await gate(first, "Sign out");
    await expect(second.locator("#message")).toContainText("signed out");
    await expect(second.locator("#wireAccountTrigger")).not.toContainText("Riley");
    await expect(second.locator("#wireAccountTrigger img")).toHaveCount(0);
    assert.deepEqual(await second.evaluate(() => profileNodes.map(node => node.data)), [""]);
    assert.equal(await second.evaluate(() => profileImage.value), "");
    const reads = app.calls.filter(call => call.page === second && call.path === "/api/profile/github").length;
    await second.reload();
    await expect(second.locator("#message")).toContainText("signed out");
    assert.equal(app.calls.filter(call => call.page === second && call.path === "/api/profile/github").length, reads);
    await gate(first, "Sign in to WIRE");
    await expect(second.locator("#wireAccountTrigger")).toContainText("Riley Chen");
    assert.deepEqual(await loadBoardState(app.context), board);
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command").map(call => call.body.action),
        ["wire-sign-out", "wire-sign-in"]);
});

test("the ordinary account menu keeps a neutral fallback and action without a default tutorial", { timeout: 30000 }, async t => {
    const app = await setup(t, { qualified: false, copilotOnly: true }), page = await app.panel();
    await page.locator("#wireAccountTrigger").click();
    await expect(page.locator("#wireAccountProfileMessage")).toBeHidden();
    await expect(page.locator(".wire-account-list > p:visible")).toHaveCount(0);
    await expect(page.locator(".wire-account-identity")).toHaveText("Local WIRE access", { useInnerText: true });
    await expect(page.locator("#wireAccountTrigger")).toHaveText("Account");
    await expect(page.locator("#wireAccountTrigger")).toHaveAccessibleName("WIRE account: Local WIRE access, This instance");
    await expect(page.locator("#wireAccountProfileRetry")).toBeHidden();
    await expect(page.locator("#wireAccountGate")).toBeEnabled();
    await page.locator("#wireAccountGate").click();
    await expect(page.locator(".wire-account-confirm")).toHaveAccessibleName("Sign out? Nothing is deleted.");
    await expect(page.locator("#wireAccountSignOutCancel")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#wireAccountGate")).toBeFocused();
    await expect(page.locator("#wireAccountTrigger [data-lucide-icon='user-round']")).toBeVisible();
    assert.equal(app.host.calls, 0); assert.deepEqual(app.host.publicCalls, []);
    await capture(page, "ordinary-unbound-profile");
});

test("Copilot-only sign-out is instance-local and reentry restores retained access without a GitHub login", { timeout: 45000 }, async t => {
    const app = await setup(t, { qualified: false, copilotOnly: true });
    const independent = await setup(t, { qualified: false, copilotOnly: true });
    const first = await app.panel(), second = await app.panel(), other = await independent.panel();
    const before = await loadBoardState(app.context), otherBefore = await loadBoardState(independent.context);
    await gate(first, "Sign out");
    await expect(second.locator("#message")).toContainText("signed out");
    await expect(other.locator("#workspace")).toBeVisible();
    assert.equal((await app.access.status()).retained, false);
    assert.equal((await independent.access.status()).retained, true);
    await second.reload();
    await expect(second.locator("#message")).toContainText("signed out");
    await second.locator("#wireAccountTrigger").click();
    await expect(second.locator("#wireAccountGateScope")).toBeHidden();
    await expect(second.locator("#wireAccountGate")).toHaveText("Sign in to WIRE");
    await gate(first, "Sign in to WIRE");
    await expect(second.locator("#workspace")).toBeVisible();
    assert.equal((await app.access.status()).retained, true);
    assert.deepEqual(await loadBoardState(app.context), before);
    assert.deepEqual(await loadBoardState(independent.context), otherBefore);
    assert.equal(app.host.calls + independent.host.calls, 0);
    assert.deepEqual([...app.host.publicCalls, ...independent.host.publicCalls], []);
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command").map(call => call.body.action),
        ["wire-sign-out", "wire-sign-in"]);
    assert.equal(independent.calls.some(call => call.path === "/api/access/command"), false);
});

test("actual account presentation handles profile failure, replacement identity and compact themed layouts", { timeout: 60000 }, async t => {
    const app = await setup(t, { copilotOnly: true }), page = await app.panel();
    await expect(page.locator("#wireAccountTrigger")).toContainText("Riley Chen");
    await page.route("**/api/profile/github", route => route.fulfill({ status: 503, json: { error: "PRIVATE ERROR" } }));
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await page.locator("#wireAccountTrigger").click();
    await expect(page.locator("#wireAccountProfileRetry")).toBeVisible();
    await expect(page.locator("#wireAccountTrigger img")).toHaveCount(0);
    assert.doesNotMatch(await page.locator("#wireAccountMenu").textContent(), /PRIVATE ERROR/);
    await capture(page, "ordinary-profile-error");
    await page.unroute("**/api/profile/github");
    app.host.login = "synthetic-morgan"; app.host.name = "Morgan Alexandra Rivera Singh"; app.host.selected = "selection-two";
    await expect(page.locator("#wireAccountProfileRetry")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#wireAccountTrigger")).toContainText("Morgan Alexandra Rivera Singh");
    await expect(page.locator("#wireAccountTrigger img")).toBeVisible();
    for (const theme of ["light", "dark"]) {
        await page.keyboard.press("Escape");
        await chooseTheme(page, theme);
        await page.locator("#wireAccountTrigger").hover();
        const hovered = await page.locator("#wireAccountTrigger").evaluate(node => getComputedStyle(node).backgroundColor);
        await page.mouse.down();
        const pressed = await page.locator("#wireAccountTrigger").evaluate(node => getComputedStyle(node).backgroundColor);
        assert.notEqual(pressed, hovered, "Existing pressed and hover faces remain distinct.");
        await page.mouse.up();
        await capture(page, `ordinary-account-${theme}-expanded`);
        await page.keyboard.press("Escape");
        await page.locator("#navigationCollapse").click();
        await page.locator("#wireAccountTrigger").click();
        await expect(page.locator("#wireAccountSources")).toBeFocused();
        await capture(page, `ordinary-account-${theme}-collapsed`);
        await page.keyboard.press("Escape");
        await page.locator("#navigationCollapse").click();
        for (const width of [768, 390, 320]) {
            await page.setViewportSize({ width, height: 1000 });
            if (width < 700) await page.locator("#navigationToggle").click();
            await page.locator("#wireAccountTrigger").click();
            await expect(page.locator("#wireAccountSources")).toBeFocused();
            await capture(page, `ordinary-account-${theme}-${width}`);
            await page.keyboard.press("Escape");
            await expect(page.locator("#wireAccountTrigger")).toBeFocused();
            if (width < 700) await page.keyboard.press("Escape");
        }
        await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.locator("#navigationToggle").click();
    await page.locator("#wireAccountTrigger").click();
    const bounds = await page.locator("#wireAccountMenu").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 1000);
    await capture(page, "ordinary-account-200-percent");
    await page.keyboard.press("Escape");
    await expect(page.locator("#wireAccountTrigger")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#navigationToggle")).toBeFocused();
});

test("the account menu opens WIRE's real destinations, live Collection state and Theme from the keyboard", { timeout: 60000 }, async t => {
    const app = await setup(t), page = await app.panel();
    const menu = page.locator("#wireAccountMenu"), themeMenu = page.locator("#wireAccountThemeMenu");
    await expect(page.locator("#wireAccountTrigger")).toContainText("Riley Chen");
    await expect(page.locator("#connectionStatus")).not.toHaveText("Checking connection");
    const state = await page.locator("#connectionStatus").textContent();
    // Rows fade and rise in from the account; reduced motion keeps only the fade.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator("#wireAccountTrigger").click();
    const opening = await menu.evaluate(node => ({ opacity: Number(getComputedStyle(node).opacity), transform: getComputedStyle(node).transform,
        running: node.getAnimations().map(animation => animation.transitionProperty) }));
    assert.ok(opening.opacity < 1 && opening.transform !== "none" && opening.running.includes("transform"), JSON.stringify(opening));
    await page.waitForFunction(() => document.getElementById("wireAccountMenu").getAnimations().length === 0);
    assert.equal(await menu.evaluate(node => getComputedStyle(node).opacity), "1");
    assert.deepEqual(await menu.locator("[role=menuitem]:visible").evaluateAll(items => items.map(item => item.getAttribute("aria-label") || item.textContent.trim())),
        ["Sources", `Collection status: ${state}`, "Theme", "Privacy & saved data", "Settings", "Help", "Sign out"]);
    await expect(page.locator(".wire-account-identity small")).toHaveText("@synthetic-riley");
    await expect(page.locator("#wireAccountSources")).toBeFocused();
    for (const theme of ["light", "dark"]) {
        await page.keyboard.press("Escape");
        await chooseTheme(page, theme);
        await page.locator("#wireAccountTrigger").click();
        await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
        await expect(page.locator("#wireAccountTheme")).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect(themeMenu).toBeVisible();
        await expect(themeMenu.getByRole("menuitemradio", { name: theme === "light" ? "Light" : "Dark" })).toBeFocused();
        await expect(themeMenu.getByRole("menuitemradio", { checked: true })).toHaveCount(2);
        await capture(page, `account-menu-theme-${theme}`);
        await page.keyboard.press("ArrowLeft");
        await expect(themeMenu).toBeHidden();
        await expect(page.locator("#wireAccountTheme")).toBeFocused();
    }
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowUp");
    await expect(themeMenu.getByRole("menuitemradio", { name: "Light" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-evidence-theme", "light");
    await expect(themeMenu.getByRole("menuitemradio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(themeMenu).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.locator("#wireAccountTrigger")).toBeFocused();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#wireAccountTrigger").click();
    assert.equal(await menu.evaluate(node => getComputedStyle(node).transform), "none");
    await page.locator("#wireAccountCollection").click();
    await expect(page).toHaveURL(/\/collection-status/);
    await expect(menu).toBeHidden();
    for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.locator("#navigationToggle").click();
        await page.locator("#wireAccountTrigger").click();
        await page.locator("#wireAccountTheme").click();
        for (const box of [await menu.boundingBox(), await themeMenu.boundingBox()]) {
            assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 900, `${width}: ${JSON.stringify(box)}`);
        }
        await capture(page, `account-menu-${width}`);
        await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    }
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command"), []);
});