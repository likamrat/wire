import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createMicrosoftSession, MicrosoftSessionError } from "../../lib/microsoft-session.mjs";
import { createFixtureRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { renderHtmlShell } from "../../lib/render.mjs";
import { createEvidenceUX } from "../../web/ux.mjs";
import { uxIcons } from "../../web/ux-icons.mjs";
import { mountThemeControl } from "../../web/theme-control.mjs";
import { accountSettingsStyles } from "../../web/account-settings-styles.mjs";
import { mountAccountSettingsPresentation } from "../../web/account-settings-presentation.mjs";
import { createNativeConnectionState } from "../../web/native-connection-state.mjs";
import { privateFixture } from "../support/helpers.mjs";
import { presentationFixture, verifiedGitHubProfile } from "./account-settings-presentation-fixture.mjs";

import { createBoardTransport } from "../../lib/client-transport.mjs";

function pageHtml(handshake) {
    const nonce = "actual-gate-control";
    let html = renderHtmlShell(handshake.capability, nonce, handshake.accessBootstrap);
    html = html.slice(0, html.lastIndexOf(`<script nonce="${nonce}">`)) + "</body></html>";
    html = html.replace(/<link rel="icon"[^>]*>/, "").replace("</head>", `<style>${accountSettingsStyles}</style></head>`);
    const script = `
const ux=(${createEvidenceUX.toString()})(${JSON.stringify(uxIcons).replaceAll("<", "\\u003c")});
document.getElementById("loading").hidden=true;
for(const link of document.querySelectorAll(".primary-navigation [data-nav]"))link.prepend(ux.icon("navigation-"+link.dataset.nav));
document.getElementById("navigationToggle").replaceChildren(ux.icon("menu"));
mountNavigation(ux);
(${mountThemeControl.toString()})(evidenceTheme,ux);
window.gateApi=(${createBoardTransport.toString()})(${JSON.stringify(handshake.capability)},()=>{},${JSON.stringify(handshake.accessBootstrap)});
window.gateFactory=${mountAccountSettingsPresentation.toString()};
window.gateConnectionChanges=0;
window.gateView=gateFactory({
 api:gateApi,ux,accountSlot:document.getElementById("wireAccountEntry"),connectionSlot:document.getElementById("microsoftConnectionHost"),
 createNativeConnectionState:${createNativeConnectionState.toString()},onConnectionChange:()=>{gateConnectionChanges++}
});
gateApi.subscribeAccess(value=>{
 if(!value.readable)gateView.withdrawAccess();
 gateView.receiveAccess(value);
});
gateApi.startAccess();
window.addEventListener("pagehide",()=>gateApi.suspendAccess());
document.body.dataset.gateReady="true";`;
    return html.replace("</body>", `<script nonce="${nonce}">${script}</script></body>`);
}

async function setup(t, { enforced = true, sessionTtlMs } = {}) {
    const cleanup = [], pages = [], errors = [], denied = [], calls = [], requests = [], deniedServices = [];
    let context, root, configFile, before, config, lifecycle, access, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            for (const page of pages) if (await page.evaluate(() => document.body.dataset.gateReady === "true")) {
                await page.evaluate(() => { gateApi.suspendAccess(); gateView.dispose(); });
            }
        } finally {
            await browser?.close();
            if (runtime?.server.listening) await runtime.close();
            access?.close(); await lifecycle?.close();
        }
        if (registered) {
            const after = await loadBoardState(context);
            assert.deepEqual(after.evidence, before.evidence); assert.deepEqual(after.cards, before.cards); assert.deepEqual(after.exports, before.exports);
            assert.deepEqual(await readFile(configFile), config);
        }
        for (const work of cleanup.reverse()) await work();
        if (registered) {
            assert.deepEqual(errors, []); assert.deepEqual(denied, []); assert.deepEqual(deniedServices, []);
            assert.equal(requests.some(route => route.startsWith("/api/profile/")), false);
        }
    });
    ({ context, root } = await privateFixture({ after: work => cleanup.push(work) }));
    await mkdir(path.join(context.dataDir, "collector"), { recursive: true });
    configFile = path.join(context.dataDir, "collector", "config.json");
    await writeFile(configFile, JSON.stringify({ schemaVersion: 1, approved: true, approvedAt: "2026-10-01T00:00:00Z",
        appDbPath: path.join(root, "never-read.db"), sessionRoot: path.join(root, "never-read-history"),
        enabled: false, windowDays: 30, pollSeconds: 60 }));
    before = await loadBoardState(context), config = await readFile(configFile);
    lifecycle = enforced ? await createMicrosoftSession(context, { collection: { paused: true, windowDays: 30 } }) : null;
    access = enforced ? await createFixtureRuntimeAccess(context, { lifecycle }) : undefined;
    runtime = await startServer(context, createExportController(context), {
        port: 0, collector: { timers: false }, access, sessionTtlMs,
        githubProfile: { fetch: async () => { deniedServices.push("profile-provider"); throw new Error("No profile provider in gate proof."); } },
    });
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
    const origin = new URL(runtime.url).origin;
    async function panel() {
        const response = await fetch(origin + "/api/session", { method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" }, body: "{}" });
        const handshake = await response.json();
        assert.equal(response.status, 200);
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        pages.push(page);
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", request => {
            requests.push(new URL(request.url()).pathname);
            if (new URL(request.url()).pathname.startsWith("/api/access/")) calls.push({
                page: pages.indexOf(page), path: new URL(request.url()).pathname,
                body: request.method() === "POST" ? request.postDataJSON() : null,
            });
        });
        await page.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) { denied.push(url.origin); return route.abort(); }
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: pageHtml(handshake) });
            return route.continue();
        });
        await page.goto(origin);
        assert.deepEqual(errors, []);
        await expect(page.locator("body")).toHaveAttribute("data-gate-ready", "true");
        return page;
    }
    registered = true;
    return { panel, lifecycle, runtime, calls, requests };
}

async function gate(page, label) {
    if (!await page.locator("#wireAccountTrigger").isVisible()) await page.locator("#navigationToggle").click();
    if (!await page.locator("#wireAccountMenu").isVisible()) await page.locator("#wireAccountTrigger").click();
    await expect(page.locator("#wireAccountGate")).toHaveText(label);
    await expect(page.locator("#wireAccountGate")).toBeEnabled();
    return page.locator("#wireAccountGate");
}

test("the actual account button signs the real fixture gate in and out without Microsoft or profile calls", { timeout: 45000 }, async t => {
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await expect.poll(async () => (await app.lifecycle.status()).wire).toBe("signed-in");
    await expect.poll(() => page.evaluate(() => gateApi.accessState().readable)).toBe(true);
    await gate(page, "Sign out of this instance");
    const statusReads = app.calls.filter(call => call.path === "/api/access/status").length;
    const watches = app.calls.filter(call => call.path === "/api/access/watch").length;
    await page.waitForTimeout(2200);
    assert.equal(app.calls.filter(call => call.path === "/api/access/status").length, statusReads,
        "Watch heartbeats do not become an automatic status poll or keepalive.");
    assert.ok(app.calls.filter(call => call.path === "/api/access/watch").length > watches);
    const state = await page.evaluate(() => gateApi("/api/state"));
    assert.ok(state);
    await page.evaluate(() => { window.beforeSignOutPublication = gateApi.publicationToken(); });
    await (await gate(page, "Sign out of this instance")).click();
    await expect.poll(async () => (await app.lifecycle.status()).wire).toBe("signed-out");
    await expect.poll(() => page.evaluate(() => gateApi.accessState().readable)).toBe(false);
    await assert.rejects(page.evaluate(() => gateApi("/api/state")), /unavailable|retired|revoked/i);
    assert.equal(await page.evaluate(() => gateView.receive(null, beforeSignOutPublication)), false);
    await assert.rejects(page.evaluate(() => gateView.receive(null)), /original publication token/);
    await gate(page, "Sign in to WIRE");
    await page.locator("#wireAccountGate").evaluate(button => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })));
    await page.waitForTimeout(100);
    assert.equal((await app.lifecycle.status()).wire, "signed-out", "A delayed double-click cannot reopen the gate after the label changes.");
    const commands = app.calls.filter(call => call.path === "/api/access/command");
    assert.deepEqual(commands.map(call => call.body.action), ["wire-sign-in", "wire-sign-out"]);
    assert.ok(commands.every(call => Object.keys(call.body).sort().join(",") === "action,generation,operationId,schemaVersion"));
    assert.equal(await page.locator("#wireMicrosoftAction").isDisabled(), true);
    assert.equal(await page.locator("#wireAccountTrigger img").count(), 0);
});

test("the real one-button gate remains keyboard operable in the native narrow navigation", { timeout: 45000 }, async t => {
    const app = await setup(t), page = await app.panel();
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; evidenceTheme.setPreference("dark"); });
    const signIn = await gate(page, "Sign in to WIRE");
    await signIn.focus(); await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.lifecycle.status()).wire).toBe("signed-in");
    const signOut = await gate(page, "Sign out of this instance");
    await signOut.focus();
    if (process.env.WIRE_ACCOUNT_GATE_PROOF) {
        await mkdir(process.env.WIRE_ACCOUNT_GATE_PROOF, { recursive: true });
        await page.screenshot({ path: path.join(process.env.WIRE_ACCOUNT_GATE_PROOF, "actual-gate-dark-narrow-200.png") });
    }
    const box = await page.locator("#wireAccountMenu").boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 1000);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.keyboard.press(" ");
    await expect.poll(async () => (await app.lifecycle.status()).wire).toBe("signed-out");
    await gate(page, "Sign in to WIRE");
    await page.keyboard.press("Escape");
    await expect(page.locator("#wireAccountTrigger")).toBeFocused();
    await expect(page.locator("#navigationDrawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#navigationDrawer")).toBeHidden();
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command").map(call => call.body.action),
        ["wire-sign-in", "wire-sign-out"]);
});

test("explicit unbound mode retains the inactive native hosts and never activates a gate command", async t => {
    const app = await setup(t, { enforced: false }), page = await app.panel();
    await expect(page.locator("#wireAccountEntry")).toBeHidden();
    await expect(page.locator("#microsoftConnectionHost")).toBeHidden();
    await page.locator("#wireAccountGate").evaluate(button => button.click());
    assert.equal(await page.evaluate(() => gateView.receive(null, gateApi.publicationToken())), false);
    assert.equal(app.calls.some(call => call.path === "/api/access/command"), false);
    assert.ok(await page.evaluate(() => gateApi("/api/state")));
});

test("a lost sign-out response recovers only its real original receipt and duplicate clicks never replay", { timeout: 45000 }, async t => {
    const held = Promise.withResolvers(), admitted = Promise.withResolvers();
    t.after(() => held.resolve());
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await gate(page, "Sign out of this instance");
    await page.evaluate(() => { window.originalOwner = gateApi.controlToken(); });
    let original;
    await page.route("**/api/access/command", async route => {
        const response = await route.fetch();
        original = route.request().postDataJSON();
        assert.equal((await response.json()).outcome, "completed");
        admitted.resolve();
        await held.promise;
        await route.abort("failed");
    }, { times: 1 });
    await page.locator("#wireAccountGate").click();
    await admitted.promise;
    await page.locator("#wireAccountGate").evaluate(button => {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 2);
    held.resolve();
    await gate(page, "Check sign-out");
    assert.equal(await page.evaluate(() => gateApi.isControlCurrent(originalOwner)), true);
    assert.equal(await page.evaluate(() => gateApi.publicationToken()), null);
    const malformedOwner = await page.evaluate(() => {
        const original = gateApi.isControlCurrent;
        try {
            gateApi.isControlCurrent = () => Promise.resolve(false);
            gateView.receiveAccess();
            const disabled = document.getElementById("wireAccountGate").disabled;
            document.getElementById("wireAccountGate").dispatchEvent(new MouseEvent("click", { bubbles: true }));
            return disabled;
        } finally { gateApi.isControlCurrent = original; gateView.receiveAccess(); }
    });
    assert.equal(malformedOwner, true, "A promise is not original-owner authorization.");
    assert.equal(app.calls.filter(call => call.path === "/api/access/receipt").length, 0);
    await gate(page, "Check sign-out");
    await page.locator("#wireAccountGate").click();
    await gate(page, "Sign in to WIRE");
    const receipts = app.calls.filter(call => call.path === "/api/access/receipt");
    assert.deepEqual(receipts.map(call => call.body), [{ schemaVersion: 1, operationId: original.operationId }]);
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 2);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("owner replacement leaves the original action unknown and sends no receipt or command under the new owner", { timeout: 45000 }, async t => {
    const held = Promise.withResolvers(), admitted = Promise.withResolvers();
    t.after(() => held.resolve());
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await gate(page, "Sign out of this instance");
    await page.evaluate(() => { window.originalOwner = gateApi.controlToken(); });
    await page.route("**/api/access/command", async route => {
        const response = await route.fetch();
        admitted.resolve();
        await held.promise;
        await route.fulfill({ response });
    }, { times: 1 });
    await page.locator("#wireAccountGate").click();
    await admitted.promise;
    await page.evaluate(() => gateApi("/api/session/release", {}));
    await expect.poll(() => page.evaluate(() => gateApi.controlToken() !== null && !gateApi.isControlCurrent(originalOwner))).toBe(true);
    held.resolve();
    if (!await page.locator("#wireAccountMenu").isVisible()) await page.locator("#wireAccountTrigger").click();
    await expect(page.locator("#wireAccountGate")).toHaveText("Check sign-out");
    await expect(page.locator("#wireAccountGate")).toBeDisabled();
    await expect(page.locator("#wireAccountGateMessage")).toContainText("unconfirmed");
    await page.locator("#wireAccountGate").evaluate(button => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await page.waitForTimeout(200);
    assert.equal(app.calls.filter(call => call.path === "/api/access/receipt").length, 0);
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 2);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("an old Sign out click cannot turn into Sign in after another real panel changes the gate", { timeout: 45000 }, async t => {
    const held = Promise.withResolvers(), entered = Promise.withResolvers();
    t.after(() => held.resolve());
    const app = await setup(t), a = await app.panel(), b = await app.panel();
    await (await gate(a, "Sign in to WIRE")).click();
    await gate(a, "Sign out of this instance"); await gate(b, "Sign out of this instance");
    await a.route("**/api/access/status", async route => {
        const response = await route.fetch();
        entered.resolve();
        await held.promise;
        await route.fulfill({ response });
    }, { times: 1 });
    await a.locator("#wireAccountGate").click();
    await entered.promise;
    await b.locator("#wireAccountGate").click();
    await expect.poll(async () => (await app.lifecycle.status()).wire).toBe("signed-out");
    await expect.poll(() => a.evaluate(() => gateApi.accessState().state?.wire)).toBe("signed-out");
    held.resolve();
    await gate(a, "Sign in to WIRE");
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command").map(call => call.body.action),
        ["wire-sign-in", "wire-sign-out"]);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("a malformed enforced status is not an unbound fallback and retry remains read-only", { timeout: 45000 }, async t => {
    const app = await setup(t), page = await app.panel();
    await gate(page, "Sign in to WIRE");
    await page.route("**/api/access/status", route => route.fulfill({ json: {
        schemaVersion: 1, mode: "unbound", runtimeId: "00000000-0000-0000-0000-000000000000",
    } }), { times: 1 });
    await page.locator("#wireAccountGate").click();
    await gate(page, "Check connection");
    await expect(page.locator("#wireAccountGateMessage")).toContainText("could not be read");
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 0);
    assert.equal(await page.evaluate(() => gateApi.accessState().mode), "enforced");
    await page.locator("#wireAccountGate").click();
    await gate(page, "Sign in to WIRE");
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 0);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("missing or mismatched receipts stay unknown until the original real receipt is read", { timeout: 45000 }, async t => {
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await gate(page, "Sign out of this instance");
    await page.route("**/api/access/command", async route => {
        await route.fetch();
        await route.abort("failed");
    }, { times: 1 });
    await page.locator("#wireAccountGate").click();
    await gate(page, "Check sign-out");
    await page.route("**/api/access/receipt", route => route.fulfill({ json: null }), { times: 1 });
    await page.locator("#wireAccountGate").click();
    await gate(page, "Check sign-out");
    await expect(page.locator("#wireAccountGateMessage")).toContainText("unconfirmed");
    await page.route("**/api/access/receipt", async route => {
        const response = await route.fetch(), value = await response.json();
        await route.fulfill({ response, json: { ...value, operationId: "00000000-0000-0000-0000-000000000000" } });
    }, { times: 1 });
    await page.locator("#wireAccountGate").click();
    await gate(page, "Check sign-out");
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 2);
    await page.locator("#wireAccountGate").click();
    await gate(page, "Sign in to WIRE");
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 2);
    const ids = app.calls.filter(call => call.path === "/api/access/receipt").map(call => call.body.operationId);
    assert.equal(ids.length, 3); assert.equal(new Set(ids).size, 1);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("backend-projected actions stay authoritative and Pause leaves the private publication current", { timeout: 45000 }, async t => {
    const app = await setup(t), page = await app.panel();
    await gate(page, "Sign in to WIRE");
    const beforeMalformed = app.calls.length;
    const malformedTokens = await page.evaluate(() => {
        const capture = gateApi.controlToken, current = gateApi.isControlCurrent, facts = [];
        try {
            gateApi.isControlCurrent = () => true;
            for (const token of [undefined, null, Promise.resolve(capture()), { then() {} }]) {
                gateApi.controlToken = () => token;
                gateView.receiveAccess();
                facts.push(document.getElementById("wireAccountGate").disabled);
                document.getElementById("wireAccountGate").dispatchEvent(new MouseEvent("click", { bubbles: true }));
            }
        } finally { gateApi.controlToken = capture; gateApi.isControlCurrent = current; }
        return facts;
    });
    assert.deepEqual(malformedTokens, [true, true, true, true]);
    assert.equal(app.calls.slice(beforeMalformed).some(call => call.path !== "/api/access/watch"), false);
    await page.evaluate(() => gateView.receiveAccess());
    await gate(page, "Sign in to WIRE");
    await page.route("**/api/access/status", async route => {
        const response = await route.fetch(), value = await response.json();
        await route.fulfill({ response, json: { ...value, actions: [] } });
    }, { times: 1 });
    await page.locator("#wireAccountGate").click();
    await expect(page.locator("#wireAccountGate")).toHaveText("Sign in to WIRE");
    await expect(page.locator("#wireAccountGate")).toBeDisabled();
    assert.equal(app.calls.some(call => call.path === "/api/access/command"), false);
    await app.lifecycle.updateCollection({ paused: false, windowDays: 30 });
    await (await gate(page, "Sign in to WIRE")).click();
    await gate(page, "Sign out of this instance");
    await page.evaluate(() => { window.beforePause = gateApi.publicationToken(); window.ownerBeforePause = gateApi.controlToken(); });
    await app.lifecycle.updateCollection({ paused: true, windowDays: 30 });
    await expect.poll(() => page.evaluate(() => gateApi.accessState().state?.collection)).toBe("paused");
    assert.equal(await page.evaluate(() => gateApi.isCurrent(beforePause)), true);
    assert.equal(await page.evaluate(() => gateApi.isControlCurrent(ownerBeforePause)), true);
    await gate(page, "Sign out of this instance");
    assert.equal(app.calls.filter(call => call.path === "/api/access/command").length, 1);
    assert.equal(await page.locator("#wireMicrosoftAction").isDisabled(), true);
});

test("a gesture begun on Sign out cannot activate Sign in after an external gate change", { timeout: 45000 }, async t => {
    const app = await setup(t), a = await app.panel(), b = await app.panel();
    await (await gate(a, "Sign in to WIRE")).click();
    await gate(a, "Sign out of this instance"); await gate(b, "Sign out of this instance");
    const box = await a.locator("#wireAccountGate").boundingBox();
    await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await a.mouse.down();
    await b.locator("#wireAccountGate").click();
    await expect.poll(() => a.evaluate(() => gateApi.accessState().state?.wire)).toBe("signed-out");
    await expect(a.locator("#wireAccountGate")).toHaveText("Sign in to WIRE");
    await expect(a.locator("#wireAccountGate")).toBeEnabled();
    await a.mouse.up();
    await a.waitForTimeout(200);
    assert.deepEqual(app.calls.filter(call => call.path === "/api/access/command").map(call => call.body.action),
        ["wire-sign-in", "wire-sign-out"]);
    assert.equal((await app.lifecycle.status()).wire, "signed-out");
});

test("missing or partial shared API rejects before any host or DOM mutation", async t => {
    const app = await setup(t), page = await app.panel();
    const results = await page.evaluate(() => {
        gateView.dispose();
        const methods = ["accessState", "publicationToken", "isCurrent", "controlToken", "isControlCurrent"];
        const variants = [["missing", undefined], ["null", null], ["not-callable", Object.fromEntries(methods.map(name => [name, gateApi[name]]))]];
        for (const missing of methods) {
            const partial = (...args) => gateApi(...args);
            for (const name of methods) if (name !== missing) partial[name] = gateApi[name];
            variants.push([missing, partial]);
        }
        return variants.map(([name, api]) => {
            const before = document.body.innerHTML;
            let mounted, error;
            try {
                mounted = gateFactory({ api, ux, accountSlot: document.getElementById("wireAccountEntry"),
                    connectionSlot: document.getElementById("microsoftConnectionHost") });
            } catch (failure) { error = failure.message; }
            const unchanged = before === document.body.innerHTML;
            mounted?.dispose();
            return { name, error, unchanged };
        });
    });
    for (const result of results) {
        assert.match(result.error || "", /shared access and original-owner interfaces/, result.name);
        assert.equal(result.unchanged, true, result.name + ": no partial mount");
    }
    assert.equal(app.requests.some(route => route.startsWith("/api/profile/")), false);
});

test("missing and stale profile tokens paint nothing and request no image under a current grant", async t => {
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await gate(page, "Sign out of this instance");
    await page.evaluate(() => {
        window.staleProfileToken = gateApi.publicationToken();
        gateApi.suspendAccess(); gateApi.startAccess();
    });
    await expect.poll(() => page.evaluate(() => gateApi.publicationToken() !== null && !gateApi.isCurrent(staleProfileToken))).toBe(true);
    await gate(page, "Sign out of this instance");
    const result = await page.evaluate(() => {
        const forbidden = { github: { phase: "ready", profile: {
            schemaVersion: 1, provider: "github", generation: "forbidden-old-result",
            identity: { state: "verified", reason: null, host: "github.com", login: "forbidden-profile" },
            displayName: { value: "PRIVATE_PROFILE_MUST_NOT_PAINT", source: "github-public-profile", freshness: "current" },
            avatar: { state: "current", reason: null, url: "/api/profile/github/avatar/" + "a".repeat(64), expiresAt: Date.now() + 60000 },
            fallback: { kind: "initials", text: "F", source: "verified-login" }, issues: [],
        } }, lifecycle: null };
        const owned = () => ["wireAccountEntry", "wireAccountMenu", "microsoftConnectionHost"]
            .map(id => document.getElementById(id).outerHTML).join("");
        let inspected = 0;
        const delivery = { get github() { inspected++; return forbidden.github; }, lifecycle: null };
        const before = owned();
        let missing;
        try { gateView.receive(delivery); } catch (error) { missing = error.message; }
        const denied = gateView.receive(delivery, null);
        const stale = gateView.receive(delivery, staleProfileToken);
        const original = gateApi.isCurrent, token = gateApi.publicationToken(), malformed = [];
        try {
            for (const result of [Promise.resolve(false), 1]) {
                gateApi.isCurrent = () => result;
                malformed.push(gateView.receive(delivery, token));
            }
            gateApi.isCurrent = () => true;
            for (const invalid of [Promise.resolve(token), { then() {} }]) malformed.push(gateView.receive(delivery, invalid));
        } finally { gateApi.isCurrent = original; }
        dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        return { missing, denied, stale, malformed, inspected, unchanged: before === owned(), text: owned() };
    });
    assert.match(result.missing, /original publication token/);
    assert.equal(result.denied, false); assert.equal(result.stale, false); assert.equal(result.unchanged, true);
    assert.equal(result.inspected, 0, "Rejected delivery never reads or captures the private payload.");
    assert.deepEqual(result.malformed, [false, false, false, false]);
    assert.doesNotMatch(result.text, /PRIVATE_PROFILE_MUST_NOT_PAINT|forbidden-profile|avatar\/a{64}/);
    await page.waitForTimeout(100);
    assert.equal(app.requests.some(route => route.startsWith("/api/profile/")), false);
});

test("profile delivery retires cleanly when the real transport deadline withdraws synchronously", async t => {
    const app = await setup(t), page = await app.panel();
    await (await gate(page, "Sign in to WIRE")).click();
    await expect.poll(() => page.evaluate(() => gateApi.accessState().readable)).toBe(true);
    const result = await page.evaluate(snapshot => {
        const token = gateApi.publicationToken(), original = gateApi.isCurrent;
        window.retiredDeliveryToken = token;
        let now = performance.now(), calls = 0, error = null, delivered;
        Object.defineProperty(performance, "now", { configurable: true, value: () => now });
        gateApi.isCurrent = value => {
            if (++calls === 2) now += 6000;
            return original(value);
        };
        try { delivered = gateView.receive(snapshot, token); }
        catch (failure) { error = failure.message; }
        finally { gateApi.isCurrent = original; delete performance.now; }
        return { error, delivered, calls, access: gateApi.accessState(),
            profile: document.getElementById("wireAccountTrigger").textContent,
            connection: document.getElementById("wireMicrosoftStatus").textContent };
    }, presentationFixture(null, verifiedGitHubProfile));
    assert.ok(result.calls >= 2);
    assert.equal(result.error, null);
    assert.equal(result.delivered, false);
    assert.equal(result.access.readable, false);
    assert.equal(result.access.reason, "freshness-expired");
    assert.doesNotMatch(result.profile, /Riley|riley-chen/);
    assert.equal(result.connection, "");
    await expect.poll(() => page.evaluate(() => gateApi.accessState().readable)).toBe(true);
    assert.equal(await page.evaluate(() => gateApi.isCurrent(retiredDeliveryToken)), false);
    await page.evaluate(() => {
        dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.locator("#wireAccountTrigger")).not.toContainText("Riley");
    assert.equal(app.requests.some(route => route.startsWith("/api/profile/")), false);
});
