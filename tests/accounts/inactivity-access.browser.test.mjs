import test from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer, currentStatePayload } from "../../lib/server.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { assessmentRef } from "../../lib/assessment-read-model.mjs";
import { activityDeletionVersion } from "../../lib/deletion-identities.mjs";
import { createExportController } from "../../lib/export.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";

async function setup(t, view = "analyze", initialize) {
    const cleanup = [], requests = [], errors = [];
    let access, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); await runtime?.close(); await access?.close();
        for (const work of cleanup) await work();
        if (registered) assert.deepEqual(errors, []);
    });
    const { context } = await privateFixture({ after: work => cleanup.push(work) });
    access = await createCopilotRuntimeAccess(context);
    runtime = await startServer(context, createExportController(context), {
        port: 0, collector: { timers: false }, access,
    });
    browser = await chromium.launch({
        ...(process.env.WORKIQ_BROWSER_CHANNEL ? { channel: process.env.WORKIQ_BROWSER_CHANNEL } : {}),
    });
    const profile = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await profile.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (pathname.startsWith("/api/")) requests.push(pathname);
    });
    registered = true;
    if (initialize) await page.addInitScript(initialize);
    await page.goto(runtime.url + "#" + view);
    if (view === "analyze") await expect(page.locator("#activityList")).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator(view === "analyze" ? "#activityView" : "#reportsView")).toBeVisible();
    return { page, profile, requests, url: runtime.url };
}

async function visibility(page, hidden) {
    return page.evaluate(hidden => {
        // Headless pages do not become hidden on tab switches; use the real listener.
        Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => hidden ? "hidden" : "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
        return new Promise(resolve => requestAnimationFrame(() => resolve({
            workspace: !document.getElementById("workspace").hidden,
            checking: !document.getElementById("accessShell").hidden,
        })));
    }, hidden);
}

async function capture(page, name) {
    if (!process.env.WIRE_INACTIVITY_PROOFS) return;
    await mkdir(process.env.WIRE_INACTIVITY_PROOFS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.WIRE_INACTIVITY_PROOFS, name + ".png") });
}

for (const view of ["analyze", "reports"]) test(`still-authorized background return keeps ${view} painted without a replacement snapshot`, { timeout: 20000 }, async t => {
    const { page, requests } = await setup(t, view);
    const content = view === "analyze" ? page.locator(".card-glance-open").first()
        : page.locator("#reportsView").getByRole("button", { name: /^Activity source:/ });
    const owner = await content.elementHandle();
    const snapshots = requests.filter(value => value === "/api/snapshot").length;
    let navigations = 0;
    page.on("request", request => { if (request.isNavigationRequest()) navigations++; });
    await capture(page, `${view}-01-readable`);
    await visibility(page, true);
    // Longer than the unchanged five-second grant: only continuing real watches can keep it current.
    await page.waitForTimeout(6000);
    const held = Promise.withResolvers();
    await page.route("**/api/snapshot", async route => { await held.promise; await route.continue(); });
    try {
        const firstFrame = await visibility(page, false);
        await capture(page, `${view}-02-return-first-frame`);
        assert.deepEqual(firstFrame, { workspace: true, checking: false },
            "Returning to current authority must not paint the whole-page access-check shell.");
        if (view === "analyze") await expect(page.locator("#activityList")).toContainText("SYNTHETIC_PRIVATE_PROMPT");
        await expect(content).toBeVisible();
        assert.equal(await owner.evaluate(node => node.isConnected), true, "Keep the accepted view, not a reconstruction.");
        assert.equal(requests.filter(value => value === "/api/snapshot").length, snapshots);
        assert.equal(requests.filter(value => value === "/api/session").length, 0);
        assert.equal(navigations, 0);
        assert.equal(requests.some(value => value === "/api/access/command"), false);
    } finally { held.resolve(); }
});

test("a still-fresh watch after a renderer stall keeps Reports painted without rereading", { timeout: 20000 }, async t => {
    const { page, requests } = await setup(t, "reports", () => {
        const nativeFetch = fetch.bind(window), nativeJSON = Response.prototype.json;
        const starts = new WeakMap();
        window.watchStall = { count: 0, armed: false };
        window.fetch = async (...args) => {
            const start = performance.now(), response = await nativeFetch(...args);
            if (response.url.endsWith("/api/access/watch")) starts.set(response, start);
            return response;
        };
        Response.prototype.json = async function () {
            const value = await nativeJSON.call(this);
            if (!starts.has(this)) return value;
            const start = starts.get(this), previousDeadline = window.watchStall.deadline;
            window.watchStall.count++;
            if (window.watchStall.armed) {
                window.watchStall.armed = false;
                const end = performance.now() + 3500;
                while (performance.now() < end) { /* Model queued work during a suspended renderer's return. */ }
                window.watchStall.returned = { at: performance.now(), previousDeadline, deadline: start + 5000 };
                const nextHeartbeats = window.watchStall.count + 2;
                window.watchStall.frames = [];
                const sample = () => {
                    window.watchStall.frames.push({
                        workspace: !document.getElementById("workspace").hidden,
                        checking: !document.getElementById("accessShell").hidden,
                    });
                    if (window.watchStall.count < nextHeartbeats) requestAnimationFrame(sample);
                    else window.watchStall.complete = true;
                };
                requestAnimationFrame(sample);
            }
            window.watchStall.deadline = start + 5000;
            return value;
        };
    });
    await page.waitForFunction(() => window.watchStall.count >= 2);
    const content = page.locator("#reportsView").getByRole("button", { name: /^Activity source:/ });
    const owner = await content.elementHandle(), snapshots = requests.filter(path => path === "/api/snapshot").length;
    const release = Promise.withResolvers();
    await page.route("**/api/snapshot", async route => { await release.promise; await route.continue(); });
    try {
        await page.evaluate(() => { window.watchStall.armed = true; });
        await page.waitForFunction(() => window.watchStall.complete);
        const { returned, frames } = await page.evaluate(() => window.watchStall);
        t.diagnostic(JSON.stringify({ returned, firstVisibleFrame: frames[0],
            blankFrames: frames.filter(frame => !frame.workspace || frame.checking).length }));
        assert.ok(returned.at >= returned.previousDeadline, "The predecessor deadline was crossed.");
        assert.ok(returned.at < returned.deadline, "The incoming watch itself remains fresh.");
        await capture(page, "reports-stall-first-frame");
        assert.ok(frames.every(frame => frame.workspace && !frame.checking),
            "Keep the first return frame and the following two watch deliveries painted.");
        assert.equal(await owner.evaluate(node => node.isConnected), true);
        assert.equal(requests.filter(path => path === "/api/snapshot").length, snapshots);
        assert.equal(requests.filter(path => path === "/api/session").length, 0);
    } finally { release.resolve(); }
});

test("background logout still clears the accepted view and return never signs in", { timeout: 15000 }, async t => {
    const { page, profile, requests, url } = await setup(t);
    const oldText = await page.locator("#activityList .request-card-prompt .card-excerpt").first().evaluateHandle(node =>
        document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode());
    assert.match(await oldText.evaluate(node => node.data), /SYNTHETIC_PRIVATE_PROMPT/);
    const controller = await profile.newPage();
    await controller.goto(url);
    await expect(controller.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await visibility(page, true);
    await controller.locator("#wireAccountTrigger").click();
    await controller.locator("#wireAccountGate").click();
    await controller.locator("#wireAccountSignOutConfirm").click();
    await expect(controller.locator("#message")).toContainText("signed out");
    await expect(page.locator("#message")).toContainText("signed out");
    assert.equal(await oldText.evaluate(node => node.data), "");
    await visibility(page, false);
    await expect(page.locator("#workspace")).toBeHidden();
    await expect(page.locator("#message")).toContainText("signed out");
    assert.doesNotMatch(await page.content(), /SYNTHETIC_PRIVATE_PROMPT/);
    assert.equal(requests.some(value => value === "/api/access/command"), false);
});

test("a stale background watch still hides activity until fresh access is confirmed", { timeout: 20000 }, async t => {
    const { page } = await setup(t);
    let held = false;
    const release = Promise.withResolvers();
    await page.route("**/api/access/watch", async route => {
        held = true;
        await release.promise;
        await route.continue();
    });
    try {
        await visibility(page, true);
        await expect.poll(() => held).toBe(true);
        await expect(page.locator("#workspace")).toBeHidden({ timeout: 7000 });
        assert.doesNotMatch(await page.content(), /SYNTHETIC_PRIVATE_PROMPT/);
        const firstFrame = await visibility(page, false);
        assert.deepEqual(firstFrame, { workspace: false, checking: true },
            "Visibility is not authority when the existing freshness bound was lost.");
        release.resolve();
        await expect(page.locator("#activityList")).toContainText("SYNTHETIC_PRIVATE_PROMPT");
        await expect(page.locator("#workspace")).toBeVisible();
    } finally { release.resolve(); }
});

test("page departure still retires private content and cached-page return needs fresh authority", { timeout: 15000 }, async t => {
    const { page, requests } = await setup(t);
    const card = await page.locator(".card-glance-open").first().elementHandle();
    const snapshots = requests.filter(value => value === "/api/snapshot").length;
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await expect(page.locator("#workspace")).toBeHidden();
    assert.doesNotMatch(await page.content(), /SYNTHETIC_PRIVATE_PROMPT/);
    const release = Promise.withResolvers();
    let held = false;
    await page.route("**/api/access/watch", async route => {
        held = true; await release.promise; await route.continue();
    });
    try {
        await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
        await expect.poll(() => held).toBe(true);
        await expect(page.locator("#workspace")).toBeHidden();
        release.resolve();
        await expect(page.locator("#activityList")).toContainText("SYNTHETIC_PRIVATE_PROMPT");
        assert.equal(await card.evaluate(node => node.isConnected), false);
        assert.equal(requests.filter(value => value === "/api/snapshot").length, snapshots + 1);
        assert.equal(requests.some(value => value === "/api/access/command"), false);
    } finally { release.resolve(); }
});

test("an open page keeps its activity while another client reads a store with many recorded model responses", { timeout: 120000 }, async t => {
    const cleanup = [], errors = [];
    let access, runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); await runtime?.close(); await access?.close();
        for (const work of cleanup) await work();
        assert.deepEqual(errors, []);
    });
    // Every read checks each recorded response's IDs and model for credentials. The full privacy scanner made one read
    // of this store hold WIRE for 6-10 s, longer than an open page's 5-second access check could wait.
    const records = Array.from({ length: 60 }, (_, i) => {
        const record = fixture(`model-heavy-${i}`);
        record.userPrompt = { ...record.userPrompt, sourceEventId: `prompt-${i}` };
        record.originalModelEvidence = { version: 1, sourceSessionId: record.sourceSessionId, promptEventId: `prompt-${i}`,
            promptMessageId: `message-${i}`, partial: false, ambiguous: false,
            responses: Array.from({ length: 256 }, (_, j) => ({ eventId: `event-${i}-${j}`, apiCallId: `request-${i}-${j}`,
                turnId: `turn-${j}`, at: new Date(Date.UTC(2026, 10, 1, 12, 0, j)).toISOString(), modelStatus: "recorded", model: "invented-model-1" })) };
        return record;
    });
    const { context } = await privateFixture({ after: work => cleanup.push(work) }, records);
    access = await createCopilotRuntimeAccess(context);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false }, access });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await expect(page.locator("#activityList .card-glance-open").first()).toBeVisible({ timeout: 60000 });
    await page.evaluate(() => {
        window.blanked = 0;
        const blank = () => document.getElementById("workspace").hidden || !document.getElementById("accessShell").hidden;
        let was = blank();
        new MutationObserver(() => { const now = blank(); if (now && !was) window.blanked++; was = now; })
            .observe(document.body, { attributes: true, subtree: true, attributeFilter: ["hidden"] });
    });
    // A Copilot plugin tool's reads: its own short-lived session, a full activity read, then release.
    const origin = new URL(runtime.url).origin;
    const post = (route, body, capability) => fetch(origin + route, { method: "POST", body: JSON.stringify(body), headers: {
        Origin: origin, "Content-Type": "application/json", ...(capability && { "X-Board-Capability": capability }),
        ...(route === "/api/session" && { "X-Wire-Session-Protocol": "1" }) } });
    for (let read = 0; read < 3; read++) {
        const { capability } = await (await post("/api/session", {})).json();
        const snapshot = await post("/api/snapshot", { timeContext: { timeZone: "UTC", locale: "en-US" }, filters: { scope: "history" } }, capability);
        assert.equal(snapshot.status, 200);
        await snapshot.arrayBuffer();
        await post("/api/session/release", {}, capability);
    }
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => window.blanked), 0, "The open page dropped to 'Checking WIRE access' while another client read.");
    await expect(page.locator("#activityList .card-glance-open").first()).toBeVisible();
});

test("an interaction link opens its card after a restart and a new sign-in, including a link from before v0.2.15, but not while signed out or in another store", { timeout: 90000 }, async t => {
    const cleanup = [], errors = [];
    let access, runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); await runtime?.close(); await access?.close();
        for (const work of cleanup) await work();
        assert.deepEqual(errors, []);
    });
    const restart = async context => {
        await runtime?.close(); await access?.close();
        access = await createCopilotRuntimeAccess(context);
        runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false }, access });
        return new URL(runtime.url).origin;
    };
    const { context } = await privateFixture({ after: work => cleanup.push(work) });
    let origin = await restart(context);
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    const reader = page.locator("#requestContent");
    const open = async address => { await page.goto(origin + address); await expect(reader).not.toBeEmpty(); };
    const gate = async label => {
        if (await page.locator("#wireAccountTrigger").getAttribute("aria-expanded") !== "true") await page.locator("#wireAccountTrigger").click();
        await expect(page.locator("#wireAccountGate")).toHaveText(label);
        await page.locator("#wireAccountGate").click();
        if (label === "Sign out") await page.locator("#wireAccountSignOutConfirm").click();
    };
    await page.goto(origin + "/");
    const card = page.locator('.card-glance-open[href*="record="]').first();
    const href = new URL(await card.getAttribute("href"), origin), link = href.pathname + href.search;
    const record = href.searchParams.get("record");
    assert.match(record, /^interaction-bookmark-v2-[0-9a-f]{32}$/);
    await open(link);
    await expect(reader).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    // The form v0.2.14 published: it also named the WIRE sign-in ("initial" before any) and the source binding.
    const state = await loadBoardState(context), deletion = activityDeletionVersion(state);
    const identity = item => [item.sourceHost ?? null, item.sourceSessionId ?? null, item.userPrompt?.sourceEventId ?? null, item.scenarioId];
    const scenario = (await currentStatePayload(context, state)).scenarios.find(item =>
        assessmentRef(state, "interaction-bookmark-v2", [["copilot-local"], deletion, ...identity(item)]) === record);
    const before = `/request?record=${assessmentRef(state, "interaction-bookmark-v2", [["copilot-local", "initial"], null, deletion, ...identity(scenario)])}`;

    // A restart starts a new access generation, which v1 links were bound to.
    origin = await restart(context);
    await open(link);
    await expect(reader).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    await open(before);
    await expect(reader).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    await expect(page).toHaveURL(new RegExp(`/request\\?record=${record}$`));

    await open("/request?record=interaction-bookmark-v1-" + "0".repeat(32));
    await expect(reader).toContainText("This link was made before a WIRE update");
    await expect(reader).not.toContainText("SYNTHETIC_PRIVATE_PROMPT");

    await page.goto(origin + "/");
    await gate("Sign out");
    await expect(page.locator("#message")).toContainText("signed out");
    for (const address of [link, before]) {
        await page.goto(origin + address);
        await expect(page.locator("#accessShell")).toBeVisible();
        await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE_PROMPT");
    }
    await page.goto(origin + "/");
    await gate("Sign in to WIRE");
    await expect(page.locator(".card-glance-open").first()).toBeVisible();
    for (const address of [link, before]) {
        await open(address);
        await expect(reader).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    }

    const other = await privateFixture({ after: work => cleanup.push(work) });
    origin = await restart(other.context);
    for (const address of [link, before]) {
        await open(address);
        await expect(reader).toContainText("This interaction is unavailable");
        await expect(reader).not.toContainText("SYNTHETIC_PRIVATE_PROMPT");
    }
});
