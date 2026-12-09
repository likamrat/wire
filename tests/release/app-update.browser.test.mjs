import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { loadBrowserAssets } from "../../lib/browser-assets.mjs";
import { renderHtmlShell } from "../../lib/render.mjs";
import { createExportController } from "../../lib/export.mjs";
import { startServer } from "../../lib/server.mjs";
import { progressLineMs, receiptKey, sameStepMinimumMs, stageMinimumMs, updatedNoticeMs } from "../../web/app-update.mjs";
import { toastLingerMs } from "../../web/toast.mjs";
import { buildActivityAnalytics, buildRequestActivity } from "../../lib/activity-analytics.mjs";
import { defaultConsent } from "../../lib/assessment-contract.mjs";
import { fixture, privateFixture, exportCatalogFor, UNBOUND_FIXTURE_BOOTSTRAP, automaticScoreOffSummary, chooseTheme, selectActivityOption } from "../support/helpers.mjs";
import { paintedLabelContrast, contrast, rgb } from "../support/color-measurements.mjs";

// No listener or real updater. Serve the normal built module and shell solely via intercepted requests.
const origin = "http://127.0.0.1:48197", capability = "c".repeat(64);
const old = "1".repeat(40), next = "2".repeat(40);
const originalRuntime = UNBOUND_FIXTURE_BOOTSTRAP.runtimeId, replacement = "00000000-0000-4000-8000-000000000002";
async function workspace(t, { renderer = "react", automatic = false, supported = true, manual = !supported, offer = next, pending, open = "/settings", prepare } = {}) {
    const actions = [], releases = [], errors = [], healthReads = [], pages = [];
    let browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); if (registered) assert.deepEqual(errors, []); });
    const assets = await loadBrowserAssets({ renderer });
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(6000);
    const state = { supported, automatic, installed: supported ? old : null, packageVersion: "1.0.0",
        candidate: manual ? null : offer, lastChecked: manual ? null : Date.UTC(2026, 10, 20, 20, 45), dismissed: null,
        phase: manual ? "manual" : offer ? "available" : "current", message: manual ? "Updates are managed manually." : offer ? "Update available." : "Up to date.",
        draftScope: "a".repeat(64) };
    const setup = { entry: assets.entry, runtimeId: originalRuntime, capability, health: { service: "workiq-evidence", protocol: 1, runtimeId: originalRuntime, build: old, clientEntry: assets.entry },
        apply: route => route.fulfill({ status: 409, json: { error: "Close the other WIRE panel first." } }) };
    const records = [{ ...fixture("app-update"), capturedAt: new Date().toISOString() }];
    const basis = { sourceRevision: 1, membershipRevision: 1, consentRevision: 0, overrideRevision: 0, deletionEpoch: 0 };
    const assessment = { schemaVersion: 1, basis, catalog: [], overview: { interactionRefs: [], metrics: [] }, consent: defaultConsent(),
        source: { available: true, sourceConfigRef: "config-" + "1".repeat(32), sourceConfigRevision: 1 }, capabilities: { answer: true } };
    const collection = { revision: 1, configVersion: 1, state: "paused", connected: true,
        config: { approved: true, enabled: false, appDbPath: "invented.db", sessionRoot: "invented", windowDays: 7, pollSeconds: 5 }, metrics: {},
        historyCoverage: { eligible: 1, readable: 1, unavailable: 0, limited: 0, affected: 0, pending: 0 }, historyIssues: [] };
    registered = true;
    page.on("pageerror", error => errors.push(error.message));
    if (pending) await page.addInitScript(key => sessionStorage.setItem(key, "pending"), pending);
    await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        assert.equal(url.origin, origin);
        const path = url.pathname;
        if (path === "/favicon.svg") return route.fulfill({ contentType: "image/svg+xml",
            body: await readFile(new URL("../../assets/wire-icon.svg", import.meta.url)) });
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
            pages.push(setup.entry);
            return route.fulfill({ contentType: "text/html", body: renderHtmlShell(setup.capability, "updates", { ...UNBOUND_FIXTURE_BOOTSTRAP, runtimeId: setup.runtimeId },
                { ...assets, entry: setup.entry }) });
        }
        if (path.startsWith("/assets/client/")) {
            const file = assets.get(path) || path === setup.health.clientEntry && assets.get(assets.entry);
            return file ? route.fulfill({ contentType: file.type, body: file.bytes }) : route.fulfill({ status: 404 });
        }
        if (path === "/assets/assessment-contract.mjs") return route.fulfill({ contentType: "text/javascript",
            body: await readFile(new URL("../../lib/assessment-contract.mjs", import.meta.url)) });
        if (path === "/health") { healthReads.push(setup.health.build); return route.fulfill({ json: setup.health }); }
        const input = request.postDataJSON() || {};
        if (path === "/api/app-update/release-panel") {
            assert.equal(request.method(), "POST"); assert.deepEqual(input, {});
            releases.push(request.headers()["x-board-capability"]); return route.fulfill({ json: { released: true } });
        }
        if (path === "/api/app-update") {
            assert.equal(request.method(), "POST");
            const answered = setup.update?.(route, input, request.headers()["x-board-capability"]);
            if (answered) return answered;
            assert.equal(request.headers()["x-board-capability"], setup.capability);
            actions.push(input);
            if (input.action === "status" && setup.status) return setup.status(route);
            if (input.action === "preferences") state.automatic = input.enabled;
            if (input.action === "dismiss") state.dismissed = input.candidate;
            if (input.action === "apply") return setup.apply(route);
            return route.fulfill({ json: state });
        }
        if (path === "/api/snapshot") return route.fulfill({ json: { revision: 1, scenarios: records, exports: [], coverage: { notes: [] }, collection, assessment,
            exportCatalog: exportCatalogFor(records), requestActivity: buildRequestActivity(records), analytics: { ...buildActivityAnalytics(records, input), revision: 1 } } });
        if (path === "/api/collection/status") return route.fulfill({ json: collection });
        if (path === "/api/assessment/consent") return route.fulfill({ json: { schemaVersion: 1, basis, data: { consent: assessment.consent, source: assessment.source, capabilities: assessment.capabilities } } });
        if (path === "/api/evaluation/automatic/summary") return route.fulfill({ json: automaticScoreOffSummary() });
        return route.fulfill({ status: 404, json: { error: "Not served by this offline fixture." } });
    });
    await prepare?.({ page, setup, state });
    await page.goto(origin + open);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect.poll(() => actions.length).toBeGreaterThan(0);
    return { page, state, setup, actions, releases, healthReads, pages };
}

test("What's new opens the offered version's notes in WIRE without installing or following preview branches", async t => {
    const {page,state,actions} = await workspace(t,{offer:null});
    Object.assign(state,{phase:"available",candidate:next,installWhenSafeV1:false,
        installedRelease:{tag:"v1.0.0",commit:old,notes:"### Added\n- Installed release notes.",url:"https://github.com/likamrat/wire/releases/tag/v1.0.0"},
        availableRelease:{tag:"v1.2.0",commit:next,notes:"## What's new in v1.2.0\n\n### Fixed\n- Saved reports reopen.",url:"https://github.com/likamrat/wire/releases/tag/v1.2.0"}});
    await page.getByRole("button",{name:"Check for updates",exact:true}).click();
    await expect(page.locator("#availableReleaseNotes")).toBeVisible();
    await expect(page.locator('[data-settings-section="general"]').getByRole("switch")).toHaveCount(1);
    const proof = process.env.WIRE_SETTINGS_GENERAL_PROOFS;
    if (proof) await mkdir(proof, { recursive: true });
    const capture = async name => { if (proof) await page.screenshot({path:path.join(proof, `release-links-${name}.png`)}); };
    const installed = page.getByRole("link", {name:"Release notes", exact:true});
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        for (const link of [page.locator("#availableReleaseNotes"), page.locator("#noticeReleaseNotes")]) {
            await expect(link).toBeVisible();
            await expect(link).toHaveCSS("text-decoration-line", "none");
            await expect(link.locator('[data-icon-role="forward"]')).toBeVisible();
            assert.ok((await link.boundingBox()).height >= 44);
        }
        // The installed notes are a pill beneath the card's action, the same size as it and inside the card.
        await expect(installed).toBeVisible();
        await expect(installed).toHaveCSS("text-decoration-line", "none");
        const [pill, action, card] = await Promise.all([installed, page.locator("#settingsAppUpdate"), page.locator(".app-version-card")].map(n => n.boundingBox()));
        assert.ok(pill.height >= 44 && pill.height === action.height && pill.width === action.width && pill.x === action.x && pill.y > action.y);
        assert.ok(pill.x >= card.x + 16 && pill.x + pill.width <= card.x + card.width - 16, JSON.stringify({ pill, card }));
        assert.ok(pill.width < card.width / 3, "the pills keep their own width beside the version text: " + JSON.stringify({ pill, card }));
        await installed.hover(); await capture(`${theme}-general`);
        // Hover and press tint the pill through a short transition; read each state once it has settled.
        const settled = () => page.waitForFunction(() => !document.getElementById("installedReleaseNotes").getAnimations({ subtree: true })
            .some(animation => animation.playState === "running"));
        const face = () => installed.evaluate(n => getComputedStyle(n, "::before").backgroundColor);
        await settled();
        const hover = await face(); assert.notEqual(hover, "rgba(0, 0, 0, 0)");
        await page.mouse.down(); await settled(); assert.notEqual(await face(), hover); await page.mouse.up();
        await expect(page.locator("#releaseReaderVersion")).toHaveText("v1.0.0");
        const back = page.locator(".release-reader a[href='/settings']"), github = page.locator("#releaseReaderGitHub");
        for (const link of [back, github]) await expect(link).toHaveCSS("text-decoration-line", "none");
        await expect(github).toHaveAttribute("href", state.installedRelease.url);
        await expect(github).toHaveAttribute("target", "_blank");
        await back.focus(); await page.keyboard.press("Tab");
        await expect(github).toBeFocused();
        assert.equal(await github.evaluate(n => getComputedStyle(n, "::before").outlineStyle), "solid");
        await capture(`${theme}-reader`);
        await back.focus(); await page.keyboard.press("Enter"); await expect(installed).toBeFocused();
    }
    await page.locator("#availableReleaseNotes").click();
    await expect(page).toHaveURL(/section=release-notes&release=v1\.2\.0/);
    await expect(page.locator("#releaseNotesBody li")).toHaveText("Saved reports reopen.");
    await expect(page.locator("#releaseReaderGitHub")).toHaveAttribute("href",state.availableRelease.url);
    await expect(page.locator("#releaseReaderVersion")).toHaveText("v1.2.0");
    await expect(page.locator("#releaseReaderApply")).toBeVisible();
    assert.equal(actions.some(r=>r.action==="apply"),false);
    await page.goBack();
    await expect(page.locator("#availableReleaseNotes")).toBeFocused();
    state.availableRelease.notes = "";
    await page.goto(origin+"/");
    const noticeNotes = page.locator("#noticeReleaseNotes");
    // The notice glides in from visibility:hidden; a link can't take focus until it is actually shown.
    await expect(noticeNotes).toBeVisible();
    await noticeNotes.focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#releaseNotesHeading")).toBeFocused();
    const restart = page.locator("#releaseReaderApply"), version = page.locator("#releaseReaderVersion");
    const exactNotes = page.getByRole("link",{name:"Read v1.2.0 release notes on GitHub"});
    await expect(exactNotes).toHaveAttribute("href",state.availableRelease.url);
    await expect(page.locator(".release-reader")).not.toContainText("aren't available");
    // Without notes the reader says so, why as far as WIRE knows, and points to the exact release.
    const missingNote = page.locator("#releaseNotesBody .problem-message");
    await expect(missingNote.locator(".problem-message-what")).toHaveText("WIRE couldn't get the v1.2.0 release notes.");
    await expect(missingNote).toContainText("GitHub didn't return them when WIRE checked.");
    await expect(missingNote.locator(".problem-message-next")).toHaveText("Read them on GitHub below. WIRE tries again in a few minutes.");
    await expect(page.locator(".release-reader a[target=_blank]")).toHaveCount(1);
    const [a,v] = await Promise.all([restart.boundingBox(),version.boundingBox()]);
    assert.ok(a.x > v.x+v.width && v.y+v.height/2 >= a.y && v.y+v.height/2 <= a.y+a.height,"restart beside version");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page,theme); await restart.hover(); await capture(`${theme}-available-missing`);
    }
    await page.setViewportSize({width:540,height:800});
    await page.evaluate(()=>document.documentElement.style.fontSize="200%");
    await restart.scrollIntoViewIfNeeded(); await capture("narrow-enlarged-reader");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    const back = page.locator("#releaseReaderBack");
    await back.focus(); await page.keyboard.press("Tab"); await expect(restart).toBeFocused();
    await page.keyboard.press("Tab"); await expect(exactNotes).toBeFocused();
    await back.focus(); await page.keyboard.press("Enter");
    await expect(page).toHaveURL(origin+"/");
    await expect(noticeNotes).toBeFocused();
    assert.equal(actions.some(r=>r.action==="apply"),false);
    Object.assign(state.installedRelease, { notes: "", notesUnavailable: "GitHub's release check rate limit was reached (HTTP 403)." });
    await page.setViewportSize({width:1280,height:900}); await page.evaluate(()=>document.documentElement.style.fontSize="");
    await page.goto(origin+"/settings?section=release-notes&release=v1.0.0");
    await expect(page.locator("#releaseReaderVersion")).toHaveText("v1.0.0");
    await expect(missingNote).toContainText("GitHub's release check rate limit was reached (HTTP 403).");
    await expect(page.getByRole("link",{name:"Read v1.0.0 release notes on GitHub"})).toHaveAttribute("href",state.installedRelease.url);
    for (const theme of ["light", "dark"]) { await chooseTheme(page,theme); await capture(`${theme}-installed-missing`); }
});

test("What's new draws bold, code and links from notes the launcher saved as Markdown, and nothing else", async t => {
    const {page,state} = await workspace(t,{offer:null});
    // The published v0.2.8 notes exactly as GitHub returned them to the launcher (CRLF line ends).
    const notes = (await readFile(new URL("./v0.2.8-release-notes.md", import.meta.url), "utf8")).replace(/\r?\n/g, "\r\n");
    assert.equal(notes.length, 2368);
    const docs = "The user guide now covers the [archived and deleted chat switches](https://github.com/likamrat/wire/blob/v0.2.7/docs/user-guide.md#archived-and-deleted-chats) in **Settings > Sources**, and `/session delete`."
        + " Unsafe: [run](javascript:void0) ![diagram](https://example.invalid/x.png) <img src=x onerror=alert(2)> \\*\\*kept\\*\\*";
    Object.assign(state,{installedRelease:{tag:"v0.2.8",commit:old,notes,url:"https://github.com/likamrat/wire/releases/tag/v0.2.8"}});
    await page.goto(origin+"/settings?section=release-notes&release=v0.2.8");
    const body = page.locator("#releaseNotesBody");
    await expect(body.locator("h3").first()).toHaveText("Failed calls show their reason");
    await expect(body).not.toContainText("**");
    await expect(body.locator("h3")).toHaveText(["Failed calls show their reason", "Reloading a page with a private selection", "Create report for this chat", "Updates", "Known limits"]);
    await expect(body.locator("strong")).toContainText(["HTTP 404 Not Found", "Open this view without the private selection", "Create report for this chat", "Check for updates",
        "This page's update connection expired. Reload the page to check for updates; your unsaved changes are kept.", "Restart", "WIRE v0.2.8 is ready"]);
    await expect(body.locator("li", { hasText: "HTTP 404 Not Found" })).toContainText("the connector's address answered HTTP 404 Not Found, the card now quotes Copilot");
    const proof = process.env.WIRE_SETTINGS_GENERAL_PROOFS;
    if (proof) await mkdir(proof, { recursive: true });
    for (const theme of ["light", "dark"]) if (proof) { await chooseTheme(page, theme); await page.screenshot({ path: path.join(proof, `release-notes-v0.2.8-${theme}.png`), fullPage: true }); }
    state.installedRelease.notes = docs;
    await page.goto(origin+"/settings?section=release-notes&release=v0.2.8");
    const link = body.getByRole("link", { name: "archived and deleted chat switches" });
    await expect(link).toHaveAttribute("href", "https://github.com/likamrat/wire/blob/v0.2.7/docs/user-guide.md#archived-and-deleted-chats");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(body.locator("strong")).toHaveText("Settings > Sources");
    await expect(body.locator("code")).toHaveText("/session delete");
    // Only http(s) links navigate; images aren't loaded and raw HTML stays text.
    await expect(body.locator("a")).toHaveCount(1);
    await expect(body.locator("img")).toHaveCount(0);
    await expect(body).toContainText("Unsafe: run diagram <img src=x onerror=alert(2)> **kept**");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        const ratio = await paintedLabelContrast(link);
        assert.ok(ratio >= 4.5, `${theme} link contrast ${ratio}`);
        if (proof) await page.screenshot({ path: path.join(proof, `release-notes-links-${theme}.png`) });
    }
    // Notes GitHub refused still explain themselves plainly.
    Object.assign(state.installedRelease, { notes: "", notesUnavailable: "GitHub's release check rate limit was reached (HTTP 403)." });
    await page.goto(origin+"/settings?section=release-notes&release=v0.2.8");
    const missing = body.locator(".problem-message");
    await expect(missing.locator(".problem-message-what")).toHaveText("WIRE couldn't get the v0.2.8 release notes.");
    await expect(missing).toContainText("GitHub's release check rate limit was reached (HTTP 403).");
    await expect(missing.locator(".problem-message-next")).toHaveText("Read them on GitHub below. WIRE tries again in a few minutes.");
});

test("What's new draws italics, numbered steps and wrapped item lines as the publisher wrote them", async t => {
    const {page,state} = await workspace(t,{offer:null});
    const notes = ["## What's new in v0.2.9", "", "### Updates", "",
        "- Every step of the update screen now stays about *five seconds*, so",
        "  **Restart** no longer flashes by.",
        "- Notes keep _their emphasis_; names like snake_case_name and 2*3 stay as written.", "",
        "To move your data:", "",
        "1. Open **Settings > Sources**.",
        "2. Choose *120 days*, then",
        "   **Save preferences**.",
        "", "4. Done.", "", "Plain text after the list."].join("\r\n");
    Object.assign(state,{installedRelease:{tag:"v0.2.9",commit:old,notes,url:"https://github.com/likamrat/wire/releases/tag/v0.2.9"}});
    await page.goto(origin+"/settings?section=release-notes&release=v0.2.9");
    const body = page.locator("#releaseNotesBody");
    await expect(body.locator("ul > li")).toHaveText(["Every step of the update screen now stays about five seconds, so Restart no longer flashes by.",
        "Notes keep their emphasis; names like snake_case_name and 2*3 stay as written."]);
    await expect(body.locator("em")).toHaveText(["five seconds", "their emphasis", "120 days"]);
    await expect(body.locator("ol")).toHaveCount(1);
    await expect(body.locator("ol > li")).toHaveText(["Open Settings > Sources.", "Choose 120 days, then Save preferences.", "Done."]);
    await expect(body.locator("ol > li strong")).toHaveText(["Settings > Sources", "Save preferences"]);
    await expect(body.locator(":scope > p")).toHaveText(["To move your data:", "Plain text after the list."]);
    assert.equal(await body.locator("ol > li").evaluateAll(items => items.map(li => getComputedStyle(li).listStyleType).join()), "decimal,decimal,decimal");
    const proof = process.env.WIRE_SETTINGS_GENERAL_PROOFS;
    if (proof) for (const theme of ["light", "dark"]) {
        await mkdir(proof, { recursive: true }); await chooseTheme(page, theme);
        await page.screenshot({ path: path.join(proof, `release-notes-lists-${theme}.png`) });
    }
});

test("a first public release can follow a higher development package label without reinstalling the same commit", async t => {
    const {page,state,actions} = await workspace(t, { offer:null });
    const release = { tag:"v0.1.0", commit:next, notes:"## What's new in v0.1.0\n\nTest baseline.",
        url:"https://github.com/likamrat/wire/releases/tag/v0.1.0" };
    Object.assign(state, { packageVersion:"1.0.1", phase:"available", candidate:next, availableRelease:release });
    await page.getByRole("button",{name:"Check for updates",exact:true}).click();
    await expect(page.locator("#appUpdateVersion")).toHaveText("WIRE v1.0.1");
    await expect(page.locator("#appUpdateHeading")).toHaveText("WIRE v0.1.0 is available");
    Object.assign(state, { packageVersion:"0.1.0", installed:next, candidate:null, phase:"current", availableRelease:null, installedRelease:release });
    await page.reload();
    await expect(page.locator("#appUpdateVersion")).toHaveText("WIRE v0.1.0");
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    await expect(page.locator("#settingsAppUpdate")).toBeHidden();
    await page.locator("#installedReleaseNotes").click();
    await expect(page.locator("#releaseReaderVersion")).toHaveText("v0.1.0");
    await expect(page.locator("#releaseReaderGitHub")).toHaveAttribute("href",release.url);
    assert.equal(actions.some(r=>r.action==="apply"),false);
});

test("React Settings checks, opts in and out, dismisses only this build, and schedules checks without applying", async t => {
    const { page, state, actions } = await workspace(t, { offer: null });
    const auto = page.getByRole("switch", { name: "Automatically check for updates" });
    await expect(auto).not.toBeChecked(); assert.deepEqual(actions, [{ action: "status" }]);
    Object.assign(state, { phase: "available", candidate: next, message: "Update available." });
    await page.getByRole("button", { name: "Check for updates" }).click();
    await page.locator("#appUpdateDismiss").click();
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    await page.reload(); await expect(auto).toBeEnabled(); await expect(page.locator("#settingsAppUpdate")).toBeVisible();
    await auto.focus(); await page.keyboard.press("Space"); await expect(auto).toBeChecked();
    await page.clock.install();
    await page.reload(); await expect.poll(() => actions.at(-1).action).toBe("auto-check");
    await expect(auto).toBeEnabled();
    await page.locator("#appUpdateDismiss").click();
    await page.clock.fastForward("24:00:00");
    await expect.poll(() => actions.filter(a => a.action === "auto-check").length).toBe(2);
    await expect(auto).toBeEnabled(); await expect(page.locator("#appUpdateNotice")).toBeHidden();
    state.candidate = "3".repeat(40);
    // A pre-deadline launcher still owns its daily schedule.
    await page.clock.fastForward("00:05:00");
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    await page.clock.fastForward("23:55:00");
    await expect(page.locator("#appUpdateApply")).toBeVisible();
    await auto.uncheck(); await expect(auto).toBeEnabled();
    await page.clock.fastForward("24:00:00");
    assert.deepEqual(actions, ["status", "check", "status", { action: "preferences", enabled: true },
        "status", "auto-check", "auto-check", "auto-check", { action: "preferences", enabled: false }].map(a => typeof a === "string" ? { action: a } : a));
});

test("General owns the update card, legacy links and searchable controls without triggering an update", async t => {
    const { page, actions } = await workspace(t);
    const general = page.locator("#settingsCategoryNav [data-category=general]");
    await expect(general).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#settingsCategoryNav [data-category=updates]")).toHaveCount(0);
    await expect(page.locator("#generalTitle")).toBeVisible();
    const install = page.locator("#settingsAppUpdate");
    await expect(install).toBeVisible();
    await expect(page.locator("#appUpdateVersion")).toHaveText("WIRE v1.0.0");
    await expect(page.locator("#appUpdateVersion")).not.toHaveAttribute("title");
    await expect(page.locator("#appUpdateStatus")).toHaveText("Update available.");
    await expect.poll(() => page.locator(".app-version-card img").evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await page.locator("#settingsCategoryNav [data-category=themes]").click();
    await page.locator("#settingsSearch").fill("Check for WIRE updates");
    const result = page.locator('#settingsSearchResults [data-setting="app-update"]');
    await expect(page.locator(".settings-search-heading")).toContainText("General");
    await result.focus(); await page.keyboard.press("Enter");
    await expect(install).toBeFocused();
    await expect(page).toHaveURL(/section=general&setting=app-update/);
    await page.goBack();
    await expect(result).toBeFocused();
    await expect(page.locator("#settingsSearch")).toHaveValue("Check for WIRE updates");
    await page.goto(origin + "/settings?section=updates&setting=automatic-updates");
    await expect(page.locator("#generalTitle")).toBeVisible();
    await expect(general).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL(/section=general&setting=automatic-updates/);
    assert.ok(actions.every(({ action }) => action === "status"));
});

test("a manual check cannot publish an old offer after the page was suspended", async t => {
    const { page, state, actions } = await workspace(t, { offer: null });
    Object.assign(state, { phase: "available", candidate: next });
    const responded = page.waitForResponse(r => r.url().endsWith("/api/app-update") && r.request().postDataJSON()?.action === "check");
    await page.locator("#appUpdateCheck").click(); await responded;
    await expect(page.locator("#appUpdateCheck")).toHaveAttribute("aria-busy", "true");
    Object.assign(state, { phase: "current", candidate: null, message: "Up to date." });
    await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect(page.locator("#appUpdateStatus")).toContainText("Up to date.");
    await expect(page.locator("#appUpdateCheck")).toBeEnabled();
    await expect(page.locator("#settingsAppUpdate")).toBeHidden();
    assert.deepEqual(actions.map(a => a.action), ["status", "check", "status"]);
});

test("unsupported bundled runtime reads status only, even if a saved automatic preference is on", async t => {
    const { page, actions } = await workspace(t, { renderer: "bundled", automatic: true, supported: false });
    await expect(page.locator(".app-version-card .settings-row-copy")).toHaveText(/^\s*WIRE v1\.0\.0\s*$/, { useInnerText:true });
    await expect(page.locator("#availableReleaseNotes")).toBeHidden(); await expect(page.locator("#installedReleaseNotes")).toBeHidden();
    await expect(page.getByRole("link", { name: "Update instructions" })).toBeVisible();
    await expect(page.locator("#appUpdateCheck")).toBeHidden();
    await expect(page.locator("#appUpdateAuto")).toBeHidden();
    await expect(page.locator("#settingsAppUpdate")).toBeHidden(); await expect(page.locator("#appUpdateApply")).toBeHidden();
    await expect(page.locator("#appUpdateAuto")).toBeDisabled(); await expect(page.locator("#appUpdateNotice")).toBeHidden();
    assert.deepEqual(actions, [{ action: "status" }]);
});

for (const supported of [false, true]) test(`General keeps one edge below the ${supported ? "build" : "package"} card`, async t => {
    const { page, actions } = await workspace(t, { supported });
    const card = page.locator(".app-version-card"), next = card.locator("+ .settings-task-row"), appearance = page.locator(".general-appearance");
    const proof = process.env.WIRE_SETTINGS_GENERAL_PROOFS;
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        if (proof) {
            await mkdir(proof, { recursive: true });
            await page.screenshot({ path: path.join(proof, `general-${supported ? "build" : "package"}-${theme}.png`) });
        }
        await expect(card).toHaveCSS("border-bottom-width", "1px");
        await expect(next).toHaveCSS("border-top-width", "0px");
        await expect(next).toHaveCSS("border-bottom-width", "1px");
        await expect(appearance).toHaveCSS("border-top-width", "0px");
    }
    await next.evaluate(row => { row.hidden = true; });
    await expect(next).toBeHidden();
    assert.equal(await appearance.evaluate(node => node.getBoundingClientRect().top),
        await card.evaluate(node => node.getBoundingClientRect().bottom));
    await page.locator("#settingsCategoryNav [data-category=privacy]").click();
    await expect(page.locator("[data-settings-section=privacy] .settings-task-row").last()).toHaveCSS("border-top-width", "1px");
    if (proof) await page.screenshot({ path: path.join(proof, "privacy-dark.png") });
    assert.deepEqual(actions, [{ action: "status" }]);
});

test("General preference rows open canonical pages and return to updated values", async t => {
    const { page, actions } = await workspace(t, { supported: false });
    const current = page.getByRole("link", { name: "Change theme" }), zone = page.getByRole("link", { name: /Time zone.*Regional/ });
    const preview = current.locator(".palette-scene");
    await expect(preview).toBeVisible();
    const painted = node => [node, node.querySelector(".palette-rail"), node.querySelector(".palette-strip i")].map(n => getComputedStyle(n).backgroundColor);
    const initialPaint = await preview.evaluate(painted);
    const colors = current.locator(".palette-swatches i");
    const swatchPaint = () => colors.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).backgroundColor));
    const initialColors = await swatchPaint();
    assert.equal(new Set(initialColors).size, 6);
    assert.ok(!initialColors.includes("rgba(0, 0, 0, 0)"));
    const back = page.getByRole("button", { name: "Back to General" });
    await current.focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#themesTitle")).toBeFocused();
    await expect(page).toHaveURL(/\/settings\?section=themes$/);
    await chooseTheme(page, "dark"); await page.locator("label:has(#palette-field)").click();
    await expect(page.locator("#paletteSelection")).toBeHidden();
    await page.locator("#findPalette").click(); await page.locator("#paletteQuery").fill("linen");
    await expect(page.locator("#paletteSelection")).toHaveText("Active: Field notes");
    await expect(page.locator("#paletteSelection")).toBeVisible();
    await page.locator("#paletteQuery").press("Escape");
    const selectedPaint = await page.locator("label:has(#palette-field) .palette-scene:visible").evaluate(painted);
    await back.click(); await expect(current).toBeFocused(); await expect(current).toHaveAccessibleDescription("Field notes Dark");
    assert.deepEqual(await preview.evaluate(painted), selectedPaint);
    assert.notDeepEqual(selectedPaint, initialPaint);
    const selectedColors = await swatchPaint();
    assert.equal(new Set(selectedColors).size, 6);
    assert.notDeepEqual(selectedColors, initialColors);
    await page.goForward(); await expect(back).toBeVisible();
    await page.locator("#settingsCategoryNav [data-category=general]").click();
    await expect(zone).toContainText("Device default");
    await zone.click(); await expect(page.locator("#regionalTitle")).toBeFocused();
    await selectActivityOption(page, "displayTimeZone", "Asia/Tokyo");
    await page.goBack(); await expect(zone).toBeFocused(); await expect(zone).toContainText("Tokyo");
    await expect(zone).not.toContainText("Device default");
    if (process.env.WIRE_SETTINGS_GENERAL_PROOFS) {
        await mkdir(process.env.WIRE_SETTINGS_GENERAL_PROOFS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.WIRE_SETTINGS_GENERAL_PROOFS, "general-after-return.png") });
    }
    await page.goBack(); await expect(back).toBeVisible();
    await back.click(); await expect(current).toBeFocused();
    await page.goto(origin + "/settings?section=themes"); await expect(page.locator("#themesTitle")).toBeVisible();
    await expect(back).toBeHidden();
    assert.ok(actions.every(({ action }) => action === "status"));
});

test("General shortcut hover highlights only the destination and keeps its chevron centered", async t => {
    const { page } = await workspace(t, { supported: false });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const id of ["general-regional", "general-themes"]) {
        const row = page.locator("#" + id), destination = row.locator(".preference-destination");
        await row.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        const resting = await destination.boundingBox();
        // Hover the description, not the trailing action: the whole row is still a link.
        await row.hover({ position: { x: 5, y: 10 } });
        const paint = await row.evaluate(n => {
            const d = n.querySelector(".preference-destination"), icon = d.querySelector("svg");
            const rect = n.getBoundingClientRect(), arrow = icon.getBoundingClientRect(), face = d.getBoundingClientRect();
            return { hovered: n.matches(":hover"), row: getComputedStyle(n).backgroundColor, face: getComputedStyle(d).backgroundColor,
                arrowOffset: (arrow.top + arrow.bottom - rect.top - rect.bottom) / 2,
                endInset: face.right - arrow.right, height: rect.height };
        });
        if (process.env.WIRE_SETTINGS_GENERAL_PROOFS) {
            await mkdir(process.env.WIRE_SETTINGS_GENERAL_PROOFS, { recursive: true });
            await row.screenshot({ path: path.join(process.env.WIRE_SETTINGS_GENERAL_PROOFS, `${id}-hover.png`) });
        }
        assert.ok(paint.hovered && Math.abs(paint.arrowOffset) <= 1, `${id}: ${JSON.stringify(paint)}`);
        assert.equal(paint.row, "rgba(0, 0, 0, 0)", `${id}: row-wide hover`);
        assert.notEqual(paint.face, paint.row, `${id}: no visible destination cue`);
        assert.ok(paint.endInset >= 4 && paint.height >= 44,
            `${id}: ${JSON.stringify(paint)}`);
        assert.deepEqual(await destination.boundingBox(), resting);
    }
});

test("General shows the actual fallback zone and panel-only palette at narrow enlarged size", async t => {
    const { page, actions } = await workspace(t, { supported: false });
    await page.addInitScript(() => {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
            if (key === "workiq-evidence.palette.v1") throw new DOMException("Unavailable in fixture", "SecurityError");
            return read.call(this, key);
        };
        const format = Intl.DateTimeFormat;
        Intl.DateTimeFormat = new Proxy(format, { apply(target, self, args) {
            const result = Reflect.apply(target, self, args);
            if (!args.length) result.resolvedOptions = () => ({ locale: "en-US" });
            return result;
        } });
    });
    await page.setViewportSize({ width: 375, height: 850 }); await page.reload();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const current = page.locator("#general-themes"), zone = page.locator("#general-regional");
    await expect(current).toContainText(/Petrol & coral.*this panel only/);
    const thumbnail = await current.locator(".palette-scene").boundingBox();
    assert.ok(thumbnail.width >= 1.8 * thumbnail.height, "The miniature should stay landscape when text grows");
    const fit = await current.evaluate(n => {
        const row = n.getBoundingClientRect();
        return [...n.querySelectorAll(".palette-swatches i,#generalThemeAction,#generalMode")].every(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.left >= row.left - 1 && r.right <= row.right + 1;
        });
    });
    assert.ok(fit, "Theme swatches, mode and action must fit at enlarged text");
    await expect(zone).toContainText(/UTC.*fallback: browser timezone unavailable/);
    await zone.focus(); await page.keyboard.press("Enter"); await expect(page.locator("#regionalTitle")).toBeFocused();
    await expect(page.locator("#displayTimeZone option:checked")).toHaveText(/UTC.*fallback/);
    await page.getByRole("button", { name: "Back to General" }).click(); await expect(zone).toBeFocused();
    const geometry = await zone.evaluate(node => ({ row: node.offsetHeight, width: document.documentElement.scrollWidth, viewport: innerWidth }));
    assert.ok(geometry.row >= 44 && geometry.width <= geometry.viewport + 1, JSON.stringify(geometry));
    if (process.env.WIRE_SETTINGS_GENERAL_PROOFS) {
        await mkdir(process.env.WIRE_SETTINGS_GENERAL_PROOFS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.WIRE_SETTINGS_GENERAL_PROOFS, "general-fallback-narrow.png") });
    }
    assert.ok(actions.every(({ action }) => action === "status"));
});

test("manual-only launcher shows instructions without printing its build ID or offering installation", async t => {
    const { page, actions } = await workspace(t, { automatic: true, manual: true });
    await expect(page.locator("#appUpdateVersion")).toHaveText("WIRE v1.0.0");
    await expect(page.locator("#appUpdateVersion")).not.toHaveAttribute("title");
    await expect(page.locator("#appUpdateGuide")).toBeVisible();
    await expect(page.locator("#appUpdateAuto")).toBeDisabled(); await expect(page.locator("#settingsAppUpdate")).toBeHidden();
    await expect(page.locator("#appUpdateApply")).toBeHidden();
    assert.deepEqual(actions, [{ action: "status" }]);
});

test("Settings and the notice offer the same restart; dismissing leaves the Settings action", async t => {
    const { page, state, actions } = await workspace(t);
    const check = page.locator("#appUpdateCheck"), install = page.locator("#settingsAppUpdate"), popup = page.locator("#appUpdateApply");
    const fill = button => button.evaluate(node => getComputedStyle(node, "::before").backgroundColor);
    for (const [theme, width] of [["dark", 1280], ["light", 390]]) {
        await page.setViewportSize({ width, height: 900 });
        await chooseTheme(page, theme);
        await page.waitForFunction(() => !document.getAnimations().some(animation =>
            animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)));
        await expect(popup).toBeVisible();
        await expect(install).toHaveAccessibleName("Update and restart");
        await expect(popup).toHaveAccessibleName("Update and restart");
        if (width === 1280) {
            const lines = await page.locator("#appUpdateDetail").evaluate(node => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return new Set([...range.getClientRects()].map(rect => rect.top)).size;
            });
            assert.equal(lines, 2, "All of the update copy fits on two lines");
            // The offer is a lower-right toast: Dismiss sits beside its heading, Update and What's new on the line below.
            const notice = await page.locator("#appUpdateNotice").boundingBox(), heading = await page.locator("#appUpdateHeading").boundingBox();
            const edge = await page.evaluate(() => document.querySelector(".app-header").getBoundingClientRect().right);
            assert.ok(Math.abs(edge - (notice.x + notice.width) - 24) <= 1 && Math.abs(900 - (notice.y + notice.height) - 24) <= 1, JSON.stringify({ edge, notice }));
            const dismiss = await page.locator("#appUpdateDismiss").boundingBox(), update = await popup.boundingBox();
            assert.ok(dismiss.y < update.y && dismiss.y <= heading.y && dismiss.x + dismiss.width <= notice.x + notice.width, JSON.stringify({ dismiss, update }));
            assert.ok(dismiss.width >= 44 && dismiss.height >= 44);
            await expect(page.locator("#appUpdateDismiss")).toHaveAccessibleName("Dismiss");
        } else {
            const search = page.locator("#settingsSearch");
            await search.scrollIntoViewIfNeeded();
            await search.click();
            await expect(search).toBeFocused();
            // On a narrow screen the toast spans the bottom edge and never covers the field in use.
            const notice = await page.locator("#appUpdateNotice").boundingBox(), field = await search.boundingBox();
            const edge = await page.evaluate(() => document.querySelector(".app-header").getBoundingClientRect().right);
            assert.ok(Math.abs(notice.x - 12) <= 1 && Math.abs(edge - (notice.x + notice.width) - 12) <= 1 && Math.abs(900 - (notice.y + notice.height) - 12) <= 1, JSON.stringify(notice));
            assert.ok(field.y + field.height <= notice.y, "the focused field stays above the toast");
        }
        const paint = await page.locator("#appUpdateApply").evaluate(node => {
            const color = getComputedStyle(node, "::before").backgroundColor;
            return { rgb: color.match(/\d+/g)?.map(Number), overflow: document.documentElement.scrollWidth > innerWidth,
                height: node.getBoundingClientRect().height };
        });
        assert.ok(paint.rgb && paint.rgb[1] > paint.rgb[0] && paint.rgb[1] > paint.rgb[2], `${theme}: ${paint.rgb}`);
        await expect(check).toBeHidden();
        assert.equal(await fill(install), await fill(popup));
        await install.hover(); await page.mouse.down();
        try {
            await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)));
            const painted = await paintedLabelContrast(install);
            assert.ok(painted >= 4.5, `${theme}: pressed update text against its painted face (${painted.toFixed(2)}:1)`);
        } finally { await page.mouse.move(1, 1); await page.mouse.up(); }
        await expect.poll(() => fill(install)).toBe(await fill(popup));
        assert.ok(paint.height >= 44);
        assert.equal(paint.overflow, false);
        if (process.env.WIRE_APP_UPDATE_PROOFS) {
            await mkdir(process.env.WIRE_APP_UPDATE_PROOFS, { recursive: true });
            await page.screenshot({ path: path.join(process.env.WIRE_APP_UPDATE_PROOFS, `${theme}-${width}.png`) });
        }
    }
    const availableFill = await fill(install);
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    await expect(install).toBeVisible(); await expect(check).toBeHidden();
    assert.equal(await fill(install), availableFill);
    await install.click();
    await expect(page.locator("#appUpdateStatus")).toContainText("Close the other WIRE panel first.");
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    await page.getByRole("link", { name: "Change theme" }).click();
    await expect(page.getByRole("complementary", { name: "Update not installed" })).toBeVisible();
    await expect(page.locator("#appUpdateDetail")).toHaveText("Close the other WIRE panel first.");
    await page.getByRole("button", { name: "Back to General" }).click();
    assert.deepEqual(actions.filter(a => a.action === "apply"), [{ action: "apply", candidate: next }]);
    Object.assign(state, { phase: "current", candidate: null, message: "Up to date." });
    await page.reload();
    for (const phase of ["current", "error", "unknown", "manual"]) {
        Object.assign(state, { phase, message: `Fixture ${phase}` });
        await check.click();
        await page.mouse.move(0, 0);
        if (phase === "manual") {
            await expect(page.locator("#appUpdateGuide")).toBeVisible();
            await expect(check).toBeHidden();
        } else {
            await expect(page.locator("#appUpdateStatus")).toContainText(state.message);
            await expect.poll(() => fill(check)).not.toBe(availableFill);
        }
    }
    assert.equal(actions.filter(a => a.action === "check").length, 4);
});

test("the offer fades and rises into the lower right without moving General or taking focus, fades out in place, and reduced motion keeps only the fade", async t => {
    const { page, state } = await workspace(t, { offer: null });
    const notice = page.locator("#appUpdateNotice"), card = page.locator(".app-version-card");
    for (const reduced of [false, true]) {
        await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
        Object.assign(state, { phase: "current", candidate: null, dismissed: null, message: "Up to date." });
        await page.reload();
        await expect(page.locator("#appUpdateStatus")).toContainText("Up to date.");
        await expect(notice).toBeHidden();
        const top = (await card.boundingBox()).y;
        await notice.evaluate(n => {
            const sample = () => {
                window.offerFrames.push({ y: n.getBoundingClientRect().y, inert: n.inert, alpha: Number(getComputedStyle(n).opacity),
                    painted: n.checkVisibility({ visibilityProperty: true }) });
                window.offerFrame = requestAnimationFrame(sample);
            };
            window.offerFrames = []; sample();
        });
        Object.assign(state, { phase: "available", candidate: next, message: "Update available." });
        await page.locator("#appUpdateCheck").click();
        await expect(notice).toHaveCSS("opacity", "1");
        await page.waitForFunction(() => document.querySelector("#appUpdateNotice").getAnimations().length === 0);
        const corner = await notice.boundingBox(), beforeDismiss = await card.boundingBox();
        assert.equal(beforeDismiss.y, top);
        const [edge, bottom] = await page.evaluate(() => [document.querySelector(".app-header").getBoundingClientRect().right, innerHeight]);
        const takesFocus = await notice.evaluate(n => n.contains(document.activeElement));
        assert.ok(!takesFocus && Math.round(edge - corner.x - corner.width) === 24 && Math.round(bottom - corner.y - corner.height) === 24,
            JSON.stringify({ takesFocus, corner }));
        // The sidebar doesn't carry it: collapsing navigation leaves the toast where it is.
        await page.locator("#navigationCollapse").click();
        await expect.poll(() => notice.boundingBox()).toEqual(corner);
        await page.locator("#navigationCollapse").click();
        await expect.poll(() => card.boundingBox()).toEqual(beforeDismiss);
        await page.locator("#appUpdateDismiss").click();
        await expect(notice).toBeHidden();
        assert.deepEqual(await card.boundingBox(), beforeDismiss);
        await expect(page.locator("#settingsAppUpdate")).toBeVisible();
        await page.waitForTimeout(500);
        const samples = await page.evaluate(() => { cancelAnimationFrame(window.offerFrame); return window.offerFrames; });
        // Entering, it rises as it fades in; leaving, it fades where it is. Reduced motion keeps both fades and drops the rise.
        const entering = samples.filter(f => !f.inert && f.alpha > 0 && f.alpha < 1), leaving = samples.filter(f => f.inert && f.alpha > 0 && f.alpha < 1);
        assert.equal(new Set(entering.filter(f => f.y > corner.y + .1).map(f => f.y)).size >= 2, !reduced, `entering rises, reduced=${reduced}`);
        assert.ok(entering.length >= 2 && leaving.length >= 2, `fades in and out, reduced=${reduced}: ${JSON.stringify({ entering, leaving })}`);
        assert.ok([...entering, ...leaving].every(f => f.painted), `every fading frame is painted, reduced=${reduced}`);
        assert.ok(leaving.every(f => Math.abs(f.y - corner.y) <= .1), `leaving stays in place: ${JSON.stringify(leaving)}`);
    }
});

test("an unsaved Settings edit survives a reload in its tab, and Update keeps it instead of refusing", async t => {
    const { page, setup, actions, state } = await workspace(t);
    const proof = process.env.WIRE_APP_UPDATE_PROOFS;
    if (proof) await mkdir(proof, { recursive: true });
    const kept = () => page.evaluate(() => sessionStorage.getItem("wire.unsaved-edits.v1"));
    const openConnection = () => page.locator('#settingsCategoryNav [data-category="connection"]').click();
    await openConnection();
    const sessions = page.locator("#sourceSessions"), saved = await sessions.inputValue();
    await sessions.fill(saved + "-unsaved");
    await expect.poll(kept).toContain("-unsaved");
    await page.reload();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await openConnection();
    await expect(sessions).toHaveValue(saved + "-unsaved");
    await expect(page.locator("#appUpdateEditStatus")).toHaveText("Your unsaved change is back. Save or cancel it.");
    if (proof) for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await page.screenshot({ path: path.join(proof, `restored-edit-${theme}.png`) });
    }
    await page.locator("#cancelSource").click();
    await expect(sessions).toHaveValue(saved);
    await expect.poll(kept).toBeNull();
    // Leaving straight after Cancel, before its pending save runs, must not bring the cancelled edit back.
    await sessions.fill(saved + "-cancelled");
    await expect.poll(kept).toContain("-cancelled");
    await page.locator("#cancelSource").click();
    await page.reload();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    assert.equal(await kept(), null);
    await openConnection();
    await expect(sessions).toHaveValue(saved);
    await sessions.fill(saved + "-again");
    await expect.poll(kept).toContain("-again");
    // The runtime reports what it waits for; this page shows that stage and keeps its edit.
    const sent = Promise.withResolvers(), waiting = { ...state, phase: "preparing", operation: "00000000-0000-4000-8000-0000000000aa",
        updateStage: { step: "waiting", waitingFor: "the current collection pass" } };
    setup.apply = route => { sent.resolve(); return route.fulfill({ json: waiting }); };
    setup.status = route => route.fulfill({ json: waiting });
    await page.locator("#appUpdateApply").click();
    await sent.promise;
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Waiting for the current collection pass");
    const hint = page.locator("#appUpdateHint");
    await expect(hint).toHaveText("WIRE installs the update as soon as it finishes. Your unsaved changes are kept.");
    // The line beneath a confirmed stage changes at a regular interval without being announced each time.
    await expect(hint).toHaveAttribute("aria-live", "off");
    await expect(hint).toHaveText("Nothing is installed yet. WIRE is still running this version.", { timeout: progressLineMs + 3000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(hint).toHaveText("If it's still running after 10 minutes, WIRE keeps this version and says why.", { timeout: progressLineMs + 3000 });
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Waiting for the current collection pass");
    if (proof) for (const theme of ["light", "dark"]) {
        await page.evaluate(value => { document.documentElement.dataset.evidenceTheme = value; }, theme);
        await page.screenshot({ path: path.join(proof, `update-waiting-${theme}.png`) });
    }
    assert.deepEqual(actions.filter(a => a.action === "apply"), [{ action: "apply", candidate: next }]);
});

test("a restored edit never overwrites what the person types next in the same field", async t => {
    const { page } = await workspace(t);
    const kept = () => page.evaluate(() => sessionStorage.getItem("wire.unsaved-edits.v1"));
    const openConnection = () => page.locator('#settingsCategoryNav [data-category="connection"]').click();
    await openConnection();
    const sessions = page.locator("#sourceSessions"), saved = await sessions.inputValue();
    await sessions.fill(saved + "-unsaved");
    await expect.poll(kept).toContain("-unsaved");
    await page.reload();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await openConnection();
    await expect(sessions).toHaveValue(saved + "-unsaved");
    // The person continues at once, before the restore has confirmed its value.
    await sessions.click(); await page.keyboard.press("End"); await page.keyboard.type("-mine");
    await page.waitForTimeout(1500);
    await expect(sessions).toHaveValue(saved + "-unsaved-mine");
    await expect.poll(kept).toContain("-unsaved-mine");
});

test("each update stage stays readable for its minimum time, and the mark's outline is visible on every palette", async t => {
    const { page, setup, state } = await workspace(t);
    const stage = step => ({ ...state, phase: step === "restarting" ? "restarting" : "preparing",
        operation: "00000000-0000-4000-8000-0000000000bb", updateStage: { step } });
    // The runtime moves on at once; the page still shows each stage long enough to read.
    setup.apply = route => route.fulfill({ json: stage("installing") });
    setup.status = route => route.fulfill({ json: stage("restarting") });
    await page.evaluate(() => {
        const title = document.getElementById("appUpdateFenceTitle");
        window.titles = [];
        new MutationObserver(() => window.titles.push([title.textContent, performance.now()]))
            .observe(title, { childList: true, characterData: true, subtree: true });
    });
    await page.locator("#appUpdateApply").click();
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Restarting WIRE", { timeout: 3 * stageMinimumMs });
    await expect(page.locator("#appUpdateActivity")).toHaveAttribute("data-step", "2");
    await expect(page.locator("#appUpdateSteps li[data-state=current]")).toHaveText("Restart");
    const titles = await page.evaluate(() => window.titles);
    assert.deepEqual(titles.map(([text]) => text), ["Starting the update", "Installing the update", "Restarting WIRE"]);
    for (let i = 1; i < titles.length; i++) assert.ok(titles[i][1] - titles[i - 1][1] >= stageMinimumMs - 50, JSON.stringify(titles));
    // A late answer naming an earlier stage doesn't move the screen back.
    let lateReads = 0;
    setup.status = route => { lateReads++; return route.fulfill({ json: stage("installing") }); };
    await expect.poll(() => lateReads, { timeout: 10000 }).toBeGreaterThan(1);
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Restarting WIRE");
    const measured = [];
    for (const palette of ["petrol", "midnight", "linen", "blue", "field", "github", "copilot", "schematic"]) for (const mode of ["light", "dark"]) {
        const { stroke, width, backdrop, under } = await page.evaluate(([palette, mode]) => {
            Object.assign(document.documentElement.dataset, { evidencePalette: palette, evidenceTheme: mode });
            const track = document.querySelector(".update-mark-track"), dialog = document.getElementById("appUpdateFence");
            return { stroke: getComputedStyle(track).stroke, width: track.getBoundingClientRect().width,
                backdrop: getComputedStyle(dialog, "::backdrop").backgroundColor, under: getComputedStyle(document.body).backgroundColor };
        }, [palette, mode]);
        // The backdrop is translucent page paint over the page; compose it before measuring.
        const alpha = Number(/\/\s*([\d.]+)\)$/.exec(backdrop)?.[1] ?? 1), [top, base] = [rgb(backdrop), rgb(under)];
        const surface = "#" + top.map((c, i) => Math.round(c * alpha + base[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("");
        const ratio = contrast(stroke, surface);
        measured.push({ palette, mode, ratio: Math.round(ratio * 100) / 100 });
        assert.ok(width > 0 && ratio >= 3, JSON.stringify({ palette, mode, stroke, surface, ratio }));
    }
    t.diagnostic(JSON.stringify(measured));
});

test("a restart that finishes between two reads still shows every step in order, each long enough to read", async t => {
    const { page, setup, state, pages } = await workspace(t);
    const installing = { ...state, phase: "preparing", operation: "00000000-0000-4000-8000-0000000000cc", updateStage: { step: "installing" } };
    setup.apply = route => route.fulfill({ json: installing });
    setup.status = route => route.fulfill({ json: installing });
    const titles = [];
    await page.exposeBinding("wireTitle", (_, title, at, step) => { titles.push([title, at, step]); });
    await page.evaluate(() => {
        const title = document.getElementById("appUpdateFenceTitle");
        new MutationObserver(() => window.wireTitle(title.textContent, performance.now(), document.querySelector("#appUpdateSteps li[data-state=current]")?.textContent))
            .observe(title, { childList: true, characterData: true, subtree: true });
    });
    await page.locator("#appUpdateApply").click();
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Installing the update", { timeout: 2 * stageMinimumMs });
    // The new version answers before this page ever saw WIRE stop.
    setup.health = { ...setup.health, build: next, runtimeId: replacement, clientEntry: "/assets/client/browser-newbuild1.js" };
    await expect.poll(() => pages.length, { timeout: 6 * stageMinimumMs }).toBe(2);
    assert.deepEqual(titles.map(([title, , step]) => [title, step]), [["Starting the update", "Prepare"], ["Installing the update", "Install"],
        ["Restarting WIRE", "Restart"], ["Opening WIRE", "Reconnect"]]);
    for (let i = 1; i < titles.length; i++) assert.ok(titles[i][1] - titles[i - 1][1] >= stageMinimumMs - 50, JSON.stringify(titles));
});

test("two messages in one step share its time, so every step lasts about as long as the others", async t => {
    const { page, setup, state, pages } = await workspace(t);
    const restarting = { ...state, phase: "restarting", operation: "00000000-0000-4000-8000-0000000000dd", updateStage: { step: "restarting" } };
    setup.apply = route => route.fulfill({ json: restarting });
    setup.status = route => route.fulfill({ json: restarting });
    const titles = [];
    await page.exposeBinding("wireTitle", (_, title, at, step) => { titles.push([title, Date.now(), step]); });
    page.on("request", request => { if (request.isNavigationRequest()) titles.push(["(reload)", Date.now(), null]); });
    await page.evaluate(() => {
        const title = document.getElementById("appUpdateFenceTitle");
        new MutationObserver(() => window.wireTitle(title.textContent, performance.now(), document.querySelector("#appUpdateSteps li[data-state=current]")?.textContent))
            .observe(title, { childList: true, characterData: true, subtree: true });
    });
    // WIRE stops answering while it restarts, then answers with the new version.
    setup.health = { ...setup.health, service: "stopped" };
    await page.locator("#appUpdateApply").click();
    await expect(page.locator("#appUpdateFenceTitle")).toHaveText("Reconnecting to WIRE", { timeout: 5 * stageMinimumMs });
    setup.health = { service: "workiq-evidence", protocol: 1, build: next, runtimeId: replacement, clientEntry: "/assets/client/browser-newbuild1.js" };
    await expect.poll(() => pages.length, { timeout: 3 * stageMinimumMs }).toBe(2);
    assert.deepEqual(titles.map(([title, , step]) => [title, step]), [["Starting the update", "Prepare"], ["Installing the update", "Install"],
        ["Restarting WIRE", "Restart"], ["Reconnecting to WIRE", "Reconnect"], ["Opening WIRE", "Reconnect"], ["(reload)", null]]);
    const at = Object.fromEntries(titles.map(([title, time]) => [title, time]));
    const restart = at["Reconnecting to WIRE"] - at["Restarting WIRE"], reconnect = at["(reload)"] - at["Reconnecting to WIRE"];
    assert.ok(restart >= stageMinimumMs - 50 && reconnect >= stageMinimumMs - 50 && reconnect < stageMinimumMs + 1500, JSON.stringify({ restart, reconnect }));
    assert.ok(at["Opening WIRE"] - at["Reconnecting to WIRE"] >= sameStepMinimumMs - 50 && at["(reload)"] - at["Opening WIRE"] >= sameStepMinimumMs - 50, JSON.stringify(titles));
});

test("the step row keeps one even rhythm: equal space between step names that doesn't move as the current step changes", async t => {
    const { page } = await workspace(t);
    // Visible step = its dot and name; the space between two steps runs from one name's end to the next dot.
    const measure = () => page.evaluate(() => [...document.querySelectorAll("#appUpdateSteps li")].map(li => {
        const range = document.createRange(); range.selectNodeContents(li);
        const text = range.getBoundingClientRect(), box = li.getBoundingClientRect();
        const dot = parseFloat(getComputedStyle(li, "::before").width) + parseFloat(getComputedStyle(li).columnGap);
        return { start: Math.round((text.left - dot) * 10) / 10, end: Math.round(text.right * 10) / 10, y: Math.round(text.top),
            x: Math.round(box.x * 10) / 10, w: Math.round(box.width * 10) / 10 };
    }));
    await page.evaluate(() => document.getElementById("appUpdateFence").showModal());
    for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const shapes = [];
        for (let step = 0; step < 5; step++) {
            await page.evaluate(step => [...document.getElementById("appUpdateSteps").children]
                .forEach((item, i) => { item.dataset.state = i < step ? "done" : i === step ? "current" : ""; }), step);
            shapes.push(JSON.stringify(await measure()));
        }
        assert.equal(new Set(shapes).size, 1, `width ${width}: steps moved as the current step changed`);
        const steps = JSON.parse(shapes[0]);
        const gaps = steps.slice(1).flatMap((s, i) => s.y === steps[i].y ? [s.start - steps[i].end] : []);
        assert.ok(gaps.length >= (width === 360 ? 3 : 4) && Math.max(...gaps) - Math.min(...gaps) <= 1, `width ${width}: uneven gaps ${gaps}`);
        const right = await page.evaluate(() => document.documentElement.clientWidth);
        assert.ok(steps.every(c => c.x >= 0 && c.x + c.w <= right), `width ${width}: a step overflows`);
        if (width === 360) {
            assert.deepEqual(steps.map(c => c.y > steps[0].y ? 2 : 1), [1, 1, 1, 2, 2], "narrow screens wrap the steps three over two");
            const line = rows => (Math.min(...rows.map(c => c.x)) + Math.max(...rows.map(c => c.x + c.w))) / 2;
            assert.ok(Math.abs(line(steps.slice(0, 3)) - line(steps.slice(3))) <= 1, "both lines are centered");
        }
        if (process.env.WIRE_APP_UPDATE_PROOFS) for (const theme of ["light", "dark"]) {
            await mkdir(process.env.WIRE_APP_UPDATE_PROOFS, { recursive: true });
            await page.evaluate(theme => { document.documentElement.dataset.evidenceTheme = theme; }, theme);
            await page.locator("#appUpdateFence").screenshot({ path: path.join(process.env.WIRE_APP_UPDATE_PROOFS, `steps-${width}-${theme}.png`), animations: "disabled" });
        }
    }
});

test("a page whose update permission lapsed reloads itself, runs the Check it asked for once, and never loops", async t => {
    const { page, setup, state, pages } = await workspace(t, { offer: null });
    const original = setup.capability, renewed = "e".repeat(64), checks = [];
    // WIRE retired this page's grant after 30 unused minutes; only a page load issues a new one.
    setup.capability = renewed;
    setup.update = (route, input, grant) => {
        if (grant !== renewed || setup.lapsed) return route.fulfill({ status: 403, json: { code: "session_expired", error: "Local panel connection expired." } });
        if (input.action !== "check") return null;
        checks.push(grant);
        Object.assign(state, { candidate: next, phase: "available", message: "Update available." });
        return route.fulfill({ json: state });
    };
    assert.notEqual(original, renewed);
    await page.locator("#appUpdateCheck").click();
    await expect.poll(() => pages.length).toBe(2);
    await expect(page.locator("#appUpdateHeading")).toHaveText("WIRE update available");
    await expect(page.locator("#appUpdateNotice")).toBeVisible();
    assert.deepEqual(checks, [renewed], "the refused Check ran once, from the reloaded page");
    // A grant that lapses again at once doesn't reload the page again; the page says what to do.
    setup.lapsed = true;
    await page.reload();
    await expect(page.locator("#appUpdateStatus")).toContainText("update connection expired");
    await page.waitForTimeout(1500);
    assert.equal(pages.length, 3);
});

test("a clean managed tab retains its capability for bfcache and releases only its original page on departure", async t => {
    const { page, releases, actions } = await workspace(t);
    await expect(page.locator("#appUpdateAuto")).toBeEnabled();
    await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect.poll(() => actions.length).toBe(2);
    await expect(page.locator("#appUpdateAuto")).toBeEnabled(); assert.deepEqual(releases, []);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    await expect.poll(() => releases).toEqual([capability]);
});

test("unsaved edits are not restored for another account or after sign-out", async t => {
    const { page, state } = await workspace(t, { offer: null });
    const kept = () => page.evaluate(() => sessionStorage.getItem("wire.unsaved-edits.v1"));
    const openConnection = () => page.locator('#settingsCategoryNav [data-category="connection"]').click();
    const sessions = page.locator("#sourceSessions");
    const edit = async () => {
        await openConnection();
        await sessions.fill(saved + "-account-a");
        await expect.poll(kept).toContain("-account-a");
    };
    const reload = async () => {
        await page.reload();
        await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        await openConnection();
    };
    await openConnection();
    const saved = await sessions.inputValue();
    // Account A's edit, then the runtime reports account B's scope.
    await edit();
    state.draftScope = "b".repeat(64);
    await reload();
    await page.waitForTimeout(1500);
    await expect(sessions).toHaveValue(saved);
    assert.equal(await kept(), null);
    await expect(page.locator("#appUpdateEditStatus")).toBeHidden();
    // Back on A: an edit, a sign-out (no scope), then A's scope again restores nothing.
    state.draftScope = "a".repeat(64);
    await reload();
    await edit();
    delete state.draftScope;
    await page.locator('#settingsCategoryNav [data-category="general"]').click();
    await page.getByRole("button", { name: "Check for updates", exact: true }).click();
    await expect.poll(kept).toBeNull();
    state.draftScope = "a".repeat(64);
    await reload();
    await page.waitForTimeout(1500);
    await expect(sessions).toHaveValue(saved);
    assert.equal(await kept(), null);
});

test("a preference change during a background check waits for it instead of being dropped", async t => {
    const { page, state, actions } = await workspace(t, { offer: null, automatic: true });
    const entered = Promise.withResolvers(), hold = Promise.withResolvers();
    await page.route("**/api/app-update", async route => {
        if (route.request().postDataJSON().action !== "auto-check") return route.fallback();
        entered.resolve(); await hold.promise; await route.fallback();
    });
    state.nextAutoCheckAt = Date.now() + 1000;
    await page.getByRole("button", { name: "Check for updates", exact: true }).click();
    await entered.promise;
    const auto = page.locator("#appUpdateAuto");
    await expect(auto).toBeEnabled();
    await expect(page.locator("#appUpdateStatus")).not.toContainText("Checking");
    await auto.click();
    hold.resolve();
    await expect.poll(() => actions.filter(a => a.action === "preferences")).toEqual([{ action: "preferences", enabled: false }]);
    await expect(auto).not.toBeChecked();
});

test("the offer stays put while WIRE is still checking the same release, and Update waits for the check", async t => {
    const { page, state, actions } = await workspace(t, { offer: null, automatic: true });
    const notice = page.locator("#appUpdateNotice"), apply = page.locator("#appUpdateApply");
    const held = Promise.withResolvers(), answer = Promise.withResolvers();
    let statusReads = 0, checking = true;
    await page.route("**/api/app-update", async route => {
        const { action } = route.request().postDataJSON();
        // The reply to a background check is lost while the installation is still checking.
        if (action === "auto-check") return route.abort("connectionreset");
        if (action === "status" && checking) {
            if (++statusReads === 2) { held.resolve(); await answer.promise; }
            return route.fulfill({ json: { ...state, phase: "checking", message: "Checking for updates…" } });
        }
        return route.fallback();
    });
    Object.assign(state, { phase: "available", candidate: next, message: "Update available.", nextAutoCheckAt: Date.now() + 2000 });
    await page.locator("#appUpdateCheck").click();
    await expect(notice).toHaveCSS("opacity", "1");
    await page.waitForFunction(() => !document.getElementById("appUpdateNotice").getAnimations().length);
    await apply.focus();
    await notice.evaluate(n => {
        window.offerFrames = [];
        (function frame() {
            const box = n.getBoundingClientRect(), style = getComputedStyle(n);
            window.offerFrames.push([n === document.getElementById("appUpdateNotice"), n.inert, style.visibility, +style.opacity,
                box.y, box.height, n.textContent, document.activeElement.id]);
            window.offerFrame = requestAnimationFrame(frame);
        })();
    });
    try {
        await held.promise;
        await expect(page.locator("#appUpdateStatus")).toHaveText("Checking for updates");
        await expect(apply).toHaveAttribute("aria-disabled", "true");
    } finally { checking = false; answer.resolve(); }
    await expect(page.locator("#appUpdateStatus")).toHaveText("Update available.", { timeout: 10000 });
    await expect(apply).not.toHaveAttribute("aria-disabled");
    const frames = await page.evaluate(() => { cancelAnimationFrame(window.offerFrame); return window.offerFrames; });
    assert.ok(actions.some(a => a.action === "auto-check") && actions.every(a => a.action !== "apply"));
    assert.deepEqual([...new Set(frames.map(f => JSON.stringify(f)))].map(f => JSON.parse(f)), [frames[0]]);
    assert.deepEqual([frames[0].slice(0, 4), frames[0][7]], [[true, false, "visible", 1], "appUpdateApply"]);
    // Update chosen during the next check runs once that check confirms the same release.
    checking = true;
    await expect(apply).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await expect(page.locator("#appUpdateDetail")).toHaveText("WIRE starts the update when this check finishes.");
    await expect(apply).toBeFocused();
    assert.ok(actions.every(a => a.action !== "apply"));
    checking = false;
    await expect.poll(() => actions.filter(a => a.action === "apply"), { timeout: 10000 }).toEqual([{ action: "apply", candidate: next }]);
});

async function managedWorkspace(t, initial = {}, records) {
    const cleanup = new AsyncDisposableStack();
    t.after(() => cleanup.disposeAsync());
    const { context } = await privateFixture({ after: close => cleanup.defer(close) }, records);
    const channel = Object.assign(new EventEmitter(), { connected: true, env: { WIRE_UPDATE_LAUNCHER: "1", WIRE_UPDATE_BUILD: old } });
    const actions = [], state = { supported: true, automatic: false, installed: old, candidate: null, dismissed: null,
        lastChecked: null, phase: "current", message: "Up to date.", ...initial };
    channel.send = ({ id, request }) => {
        actions.push(request.action);
        if (request.action === "check") Object.assign(state, { candidate: next, phase: "available", message: "Update available." });
        if (request.action === "dismiss") state.dismissed = request.candidate;
        channel.emit("message", { type: "wire-update-response", id, value: { ...state } });
    };
    const runtime = await startServer(context, createExportController(context), {
        port: 0, collector: { timers: false }, frontend: "react", updateChannel: channel,
        releaseNotesFetcher: async () => new Response("", { status: 404 }),
    });
    cleanup.defer(() => runtime.close());
    const browser = await chromium.launch(); cleanup.defer(() => browser.close());
    return { runtime, browser, actions };
}

test("a fresh document offers the same verified release even after a legacy dismissal", async t => {
    const tag = "v1.0.1";
    const {runtime, browser, actions} = await managedWorkspace(t, {automatic:true, phase:"available", candidate:next, dismissed:next,
        availableRelease:{ tag, commit:next, notes:"Fixture notes.", url:`https://github.com/likamrat/wire/releases/tag/${tag}` }});
    const context = await browser.newContext(), page = await context.newPage(), other = await context.newPage();
    const address = runtime.url + "settings", notice = p => p.getByRole("complementary", {name:`WIRE ${tag} is available`});
    await page.goto(address); await expect(notice(page)).toBeVisible();
    await page.locator("#appUpdateDismiss").click(); await expect(notice(page)).toBeHidden();
    await page.getByRole("link",{name:"Change theme"}).click();
    await page.getByRole("button",{name:"Back to General"}).click();
    await expect(page.locator("#settingsAppUpdate")).toBeEnabled(); await expect(notice(page)).toBeHidden();
    await other.goto(address); await expect(notice(other)).toBeVisible();
    await expect(notice(page)).toBeHidden();
    await other.locator("#appUpdateDismiss").click();
    await page.reload(); await expect(notice(page)).toBeVisible(); await expect(notice(other)).toBeHidden();
    await page.locator("#appUpdateDismiss").click(); await expect(notice(page)).toBeHidden();
    const devtools = await context.newCDPSession(page);
    await Promise.all([page.waitForNavigation(),devtools.send("Page.reload",{ignoreCache:true})]);
    await expect(notice(page)).toBeVisible(); await expect(notice(other)).toBeHidden();
    assert.ok(actions.every(action => ["status","auto-check"].includes(action)), actions.join(", "));
});

test("a lost opening update reply rejoins the peer watch in the original document", async t => {
    const { runtime, browser, actions } = await managedWorkspace(t);
    const page = await browser.newPage(), requests = [], documents = [];
    page.on("request", r => {
        if (r.isNavigationRequest() && r.frame() === page.mainFrame()) documents.push(r.url());
        const path = new URL(r.url()).pathname;
        if (path.startsWith("/api/app-update")) requests.push([path, r.headers()["x-board-capability"]]);
    });
    await page.route("**/api/app-update", async route => {
        assert.deepEqual(route.request().postDataJSON(), { action: "status" });
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        assert.equal((await response.json()).coordinated, true);
        await route.abort("connectionreset");
    }, { times: 1 });
    await page.goto(runtime.url + "settings");
    await expect.poll(() => requests.map(([path]) => path)).toEqual(["/api/app-update", "/api/app-update", "/api/app-update/watch"]);
    assert.deepEqual(actions, ["status", "status"]);
    assert.equal(new Set(requests.map(([, cap]) => cap)).size, 1);
    assert.deepEqual(documents, [runtime.url + "settings"]);
    await expect(page.locator("#appUpdateCheck")).toBeEnabled();
});

test("open tabs of one browser share a single update watch, follow its answers and take it over", async t => {
    const { runtime, browser } = await managedWorkspace(t);
    const context = await browser.newContext(); t.after(() => context.close());
    const [caller, peer] = await Promise.all([context.newPage(), context.newPage()]);
    const watch = "/api/app-update/watch", watchers = [];
    let open = 0, peak = 0;
    context.on("request", r => { if (r.url().endsWith(watch)) { watchers.push(r.frame().page()); peak = Math.max(peak, ++open); } });
    const settle = r => { if (r.url().endsWith(watch)) open--; };
    context.on("requestfinished", settle); context.on("requestfailed", settle);
    await Promise.all([caller.goto(runtime.url + "settings"), peer.goto(runtime.url + "settings")]);
    await expect(caller.locator("#appUpdateCheck")).toBeEnabled(); await expect(peer.locator("#appUpdateCheck")).toBeEnabled();
    await expect.poll(() => watchers.length).toBe(1);
    await caller.locator("#appUpdateCheck").click();
    await expect(caller.locator("#appUpdateNotice")).toBeVisible();
    await expect(peer.locator("#appUpdateNotice")).toBeVisible();
    assert.equal(peak, 1, "one watch connection for both tabs");
    const [leader] = watchers, other = leader === caller ? peer : caller;
    await Promise.all([other.waitForRequest(r => r.url().endsWith(watch)), leader.close()]);
});

test("a check publishes its offer to another open view but dismissal stays local", async t => {
    const { runtime, browser, actions } = await managedWorkspace(t);
    const [caller, peer] = await Promise.all([browser.newPage(), browser.newPage()]);
    const watch = "**/api/app-update/watch";
    await Promise.all([caller.waitForRequest(watch), peer.waitForRequest(watch),
        caller.goto(runtime.url + "settings"), peer.goto(runtime.url + "settings")]);
    await expect(peer.locator("#appUpdateNotice")).toBeHidden();
    const [own, shared] = await Promise.all([
        caller.waitForResponse(r => r.url().endsWith("/api/app-update") && r.request().postDataJSON().action === "check"),
        peer.waitForResponse(watch, { timeout: 5000 }), caller.locator("#appUpdateCheck").click(),
    ]);
    assert.equal(own.status(), 200); assert.equal(shared.status(), 200);
    const { draftScope, ...offer } = await own.json();
    assert.match(draftScope, /^[a-f0-9]{64}$/);
    assert.deepEqual(await shared.json(), { status: offer });
    assert.ok(offer.statusRevision > shared.request().postDataJSON().statusRevision);
    assert.equal(offer.candidate, next);
    await expect(peer.locator("#appUpdateNotice")).toBeVisible();
    await caller.locator("#appUpdateDismiss").click();
    await expect(caller.locator("#appUpdateNotice")).toBeHidden();
    await expect(caller.locator("#settingsAppUpdate")).toBeEnabled();
    await expect(peer.locator("#appUpdateNotice")).toBeVisible();
    assert.deepEqual(actions, ["status", "status", "check"]);
});

test("an opening status refusal or unreadable reply does not retry or release the document", async t => {
    const { page, setup, actions, releases } = await workspace(t, { offer: null });
    await expect(page.locator("#appUpdateAuto")).toBeEnabled();
    await page.clock.install();
    for (const [status, json, message] of [
        [403, { error: "Page permission expired." }, "Page permission expired."],
        [200, {}, "Update status could not be confirmed."],
    ]) {
        setup.status = route => route.fulfill({ status, json });
        const before = actions.length;
        await page.reload();
        await expect(page.locator("#appUpdateStatus")).toContainText(message);
        const releasedOnDeparture = releases.length;
        await page.clock.runFor(2500);
        assert.deepEqual(actions.slice(before), [{ action: "status" }]);
        assert.equal(releases.length, releasedOnDeparture);
    }
});

test("manual reload releases a clean page without releasing a suspended page or an uncertain operation", async t => {
    const cleanup = [], { context } = await privateFixture({ after: fn => cleanup.push(fn) }, [fixture("manual-departure")]);
    t.after(async () => { for (const fn of cleanup.reverse()) await fn(); });
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false }, frontend: "react" });
    cleanup.push(() => runtime.close());
    const responses = [];
    runtime.server.on("request", (req, res) => {
        if (req.url === "/api/session/release" || req.url === "/api/app-update/release-panel") res.on("finish", () => responses.push([req.url, res.statusCode]));
    });
    const browser = await chromium.launch(); cleanup.push(() => browser.close());
    const page = await browser.newPage();
    await page.goto(runtime.url + "settings");
    await expect(page.locator("#appUpdateGuide")).toBeVisible();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect(page.locator("#appUpdateGuide")).toBeVisible();
    assert.deepEqual(responses, []);
    await page.reload();
    await expect.poll(() => responses).toEqual([["/api/session/release", 200]]);
    await expect(page.locator("#appUpdateGuide")).toBeVisible();
    const pendingPage = await browser.newPage();
    await pendingPage.addInitScript(() => sessionStorage.setItem("workiq-evidence.source-check.v1", "pending"));
    await pendingPage.goto(runtime.url + "settings");
    await expect(pendingPage.locator("#appUpdateGuide")).toBeVisible();
    await expect(pendingPage.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await pendingPage.reload();
    await expect(pendingPage.locator("#appUpdateGuide")).toBeVisible();
    assert.deepEqual(responses, [["/api/session/release", 200]]);
});

test("single activation stays fenced through transport loss until the authenticated status, runtime, health and executed target asset agree", async t => {
    const { page, actions, setup, state, pages, healthReads } = await workspace(t);
    const apply = page.locator("#appUpdateApply"), modal = page.locator("#appUpdateFence");
    await apply.click(); await expect(page.locator("#appUpdateStatus")).toContainText("Close the other WIRE panel first.");
    await expect(page.locator("#appUpdateNotice")).toBeHidden();
    const hold = Promise.withResolvers();
    setup.apply = async route => { await hold.promise; await route.abort("connectionreset"); };
    await page.locator("#settingsAppUpdate").focus();
    await page.keyboard.press("Enter"); await expect(modal).toBeVisible();
    const activity = page.locator("#appUpdateActivity");
    if (process.env.WIRE_APP_UPDATE_PROOFS) {
        await mkdir(process.env.WIRE_APP_UPDATE_PROOFS, { recursive: true });
        await modal.screenshot({ path: path.join(process.env.WIRE_APP_UPDATE_PROOFS, "keyboard-update-progress.png") });
    }
    assert.equal(await modal.locator("h2").evaluate(title => getComputedStyle(title, "::before").content), "none",
        "the focused update status must not paint a heading marker");
    await expect(modal).toBeFocused();
    await expect(page.locator("#appUpdateHint")).toHaveText("WIRE checks for unfinished work first.");
    const light = activity.locator(".update-mark-light");
    await expect(activity.locator(".update-mark")).toBeVisible();
    await expect(activity).toHaveAttribute("data-step", "0");
    await expect(page.locator("#appUpdateSteps li[data-state=current]")).toHaveText("Prepare");
    const travel = () => light.evaluate(path => getComputedStyle(path).strokeDashoffset);
    const start = await travel();
    await expect.poll(travel).not.toBe(start);
    await page.emulateMedia({ reducedMotion: "reduce" }); await expect(light).toBeHidden();
    await expect(modal.locator("h2")).toHaveText("Starting the update");
    await page.evaluate(() => {
        document.getElementById("settingsAppUpdate").click();
        document.querySelector('[data-category="themes"]').click();
        document.getElementById("appUpdateAuto").click();
    });
    await page.keyboard.press("Escape"); await expect(modal).toBeVisible();
    hold.resolve(); await expect.poll(() => healthReads.length).toBeGreaterThan(0);
    assert.equal(pages.length, 1); await expect(modal).toBeVisible();
    setup.health = { ...setup.health, build: next, runtimeId: replacement, clientEntry: "/assets/client/newbuild-12345678.js" };
    // The page first shows Restarting and Opening for their minimum time, then reloads.
    await expect(page.locator("#appUpdateHint")).toContainText("runtime identity", { timeout: 12000 + 2 * stageMinimumMs });
    await expect(modal).toBeVisible();
    await page.keyboard.press("Tab"); await expect(page.locator("#appUpdateRecover")).toBeFocused();
    setup.capability = "d".repeat(64); setup.runtimeId = replacement;
    // The shell still names the stale entry: an available JS file is not loaded-client proof.
    await page.reload();
    await expect(page.locator("#appUpdateHint")).toContainText("different browser build", { timeout: 12000 });
    await expect(activity).toBeHidden(); await expect(page.locator("#appUpdateRecover")).toBeVisible();
    await expect(modal).toBeVisible();
    setup.entry = setup.health.clientEntry;
    setup.status = route => route.fulfill({ status: 403, json: { code: "session_expired", error: "Page permission expired." } });
    await page.reload();
    await expect(page.locator("#appUpdateHint")).toContainText("could not verify");
    await expect(modal).toBeVisible(); await expect(page.locator("#appUpdateNotice")).toBeHidden();
    setup.status = route => route.abort("connectionreset");
    await page.locator("#appUpdateRecover").click();
    await expect(page.locator("#appUpdateHint")).toContainText("could not verify"); await expect(modal).toBeVisible();
    setup.status = null; state.phase = "current"; state.clientEntry = setup.entry;
    await page.locator("#appUpdateRecover").click();
    await expect(page.locator("#appUpdateHint")).toContainText("does not confirm"); await expect(modal).toBeVisible();
    state.installed = next; state.clientEntry = "/assets/client/wrong-12345678.js";
    await page.locator("#appUpdateRecover").click();
    await expect(page.locator("#appUpdateHint")).toContainText("does not confirm"); await expect(modal).toBeVisible();
    state.clientEntry = setup.entry;
    delete state.packageVersion;
    await page.locator("#appUpdateRecover").click();
    const notice = page.locator("#appUpdateNotice");
    // A confirmed update ends on a short ready moment before the notice, once Check has had its time.
    await expect(modal.locator("h2")).toHaveText("WIRE is ready", { timeout: stageMinimumMs + 2000 });
    await expect(activity).toHaveAttribute("data-step", "5");
    await expect(notice.getByRole("status")).toHaveText("WIRE updated", { useInnerText: true, timeout: 10000 });
    await expect(modal).not.toBeVisible();
    assert.deepEqual(actions.filter(a => a.action === "apply"), [{ action: "apply", candidate: next }, { action: "apply", candidate: next }]);
    assert.equal(actions.filter(a => a.action === "preferences").length, 0);
});

test("WIRE updated stays while it's in use, leaves a few seconds after, fades in place, links its notes, and X still closes it at once", { timeout: 90000 }, async t => {
    const notes = "### Fixed\n- Saved reports reopen.";
    const { page } = await workspace(t, { offer: null, prepare: async ({ page, setup, state }) => {
        Object.assign(state, { installed: next, clientEntry: setup.entry, installedRelease: { tag: "v1.2.0", commit: next, notes,
            url: "https://github.com/likamrat/wire/releases/tag/v1.2.0" } });
        setup.runtimeId = replacement;
        setup.health = { ...setup.health, build: next, runtimeId: replacement };
        // The document that reopens after the restart holds the receipt its predecessor saved.
        await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value),
            [receiptKey, JSON.stringify({ candidate: next, previous: old, runtimeId: originalRuntime, origin })]);
    } });
    const notice = page.locator("#appUpdateNotice"), dismiss = page.locator("#appUpdateDismiss"), check = page.locator("#appUpdateCheck");
    await expect(notice.getByRole("status")).toHaveText("WIRE updated to v1.2.0", { useInnerText: true, timeout: 15000 });
    await expect(notice.locator("#noticeReleaseNotes")).toHaveAttribute("href", "/settings?section=release-notes&release=v1.2.0");
    // It appears without taking focus.
    assert.equal(await notice.evaluate(n => n.contains(document.activeElement)), false);
    await page.evaluate(() => {
        const box = document.getElementById("appUpdateNotice");
        window.fade = [];
        new MutationObserver((_, observer) => {
            if (!box.hasAttribute("data-fading")) return;
            observer.disconnect();
            const began = performance.now(), start = box.getBoundingClientRect();
            const sample = () => {
                const rect = box.getBoundingClientRect();
                window.fade.push({ at: performance.now() - began, opacity: Number(getComputedStyle(box).opacity), moved: rect.top !== start.top || rect.left !== start.left });
                if (performance.now() - began < 700) requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        }).observe(box, { attributes: true, attributeFilter: ["data-fading"] });
    });
    // Keyboard focus inside holds it past its time; after focus moves on, a few seconds remain to come back.
    await page.waitForTimeout(updatedNoticeMs - 2000);
    await dismiss.focus();
    await page.waitForTimeout(4000);
    await expect(notice).toBeVisible();
    await check.focus();
    const released = Date.now();
    await page.waitForTimeout(toastLingerMs - 800);
    await expect(notice).toBeVisible();
    await expect(notice).toBeHidden({ timeout: 3000 });
    const elapsed = Date.now() - released;
    // Let the fade finish sampling before reading it.
    await page.waitForTimeout(800);
    const fade = await page.evaluate(() => window.fade);
    assert.ok(elapsed >= toastLingerMs - 100 && elapsed <= toastLingerMs + 1800, `left ${elapsed} ms after focus moved on`);
    assert.ok(fade.some(s => s.opacity > 0.05 && s.opacity < 0.95), "the notice fades rather than vanishing: " + JSON.stringify(fade));
    assert.ok(fade.filter(s => s.opacity > 0).every(s => !s.moved), "the notice fades in place: " + JSON.stringify(fade));
    await expect(check).toBeFocused();
    // After the update, the installed notes pill is highlighted until it's opened once.
    const pill = page.locator("#installedReleaseNotes");
    await expect(pill).toHaveText("What's new in v1.2.0");
    await expect(pill).toHaveAttribute("data-fresh", "");
    const neutral = await check.evaluate(n => getComputedStyle(n, "::before").backgroundColor);
    assert.notEqual(await pill.evaluate(n => getComputedStyle(n, "::before").backgroundColor), neutral);
    await pill.click();
    await expect(page.locator("#releaseNotesBody li")).toHaveText("Saved reports reopen.");
    await page.goBack();
    await expect(pill).toHaveText("Release notes");
    await expect(pill).not.toHaveAttribute("data-fresh", "");
    // X closes a fresh notice at once, without waiting for the fade.
    await page.reload();
    await expect(notice.getByRole("status")).toHaveText("WIRE updated to v1.2.0", { useInnerText: true, timeout: 15000 });
    await dismiss.click();
    await expect(notice).toBeHidden({ timeout: 1000 });
    // Left alone, it leaves after its time. A pointer resting where it appears (after Update in the offer) doesn't hold it,
    // and reduced motion still fades it out, without movement.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await expect(notice.getByRole("status")).toHaveText("WIRE updated to v1.2.0", { useInnerText: true, timeout: 15000 });
    const shown = Date.now(), box = await notice.boundingBox();
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
    await page.waitForTimeout(updatedNoticeMs - 1500);
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute("data-fading", "", { timeout: 3500 });
    assert.ok(Date.now() - shown <= updatedNoticeMs + 2500, "left on time");
    const leaving = await notice.evaluate(box => [getComputedStyle(box).transform, Number(getComputedStyle(box).opacity)]);
    assert.ok(leaving[0] === "none" && leaving[1] > 0, "fading, not moving: " + JSON.stringify(leaving));
    await expect(notice).toBeHidden();
});

test("WIRE updated is one readable line with What's new, never the notes themselves, at narrow, short and wide windows", { timeout: 90000 }, async t => {
    const notes = Array.from({ length: 8 }, (_, i) => `### Section ${i + 1}\n- ${"A long release note line that wraps across the notice. ".repeat(3)}\n- Another **bold** item.`).join("\n\n");
    const { page } = await workspace(t, { offer: null, prepare: async ({ page, setup, state }) => {
        Object.assign(state, { installed: next, clientEntry: setup.entry, installedRelease: { tag: "v1.2.0", commit: next, notes,
            url: "https://github.com/likamrat/wire/releases/tag/v1.2.0" } });
        setup.runtimeId = replacement;
        setup.health = { ...setup.health, build: next, runtimeId: replacement };
        await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value),
            [receiptKey, JSON.stringify({ candidate: next, previous: old, runtimeId: originalRuntime, origin })]);
        await page.setViewportSize({ width: 633, height: 1600 });
    } });
    const notice = page.locator("#appUpdateNotice");
    for (const [viewport, theme] of [[{ width: 633, height: 1600 }, "light"], [{ width: 633, height: 560 }, "dark"], [{ width: 1440, height: 900 }, "dark"], [{ width: 1440, height: 900 }, "light"]]) {
        if (viewport.width !== 633 || viewport.height !== 1600) { await page.setViewportSize(viewport); await page.reload(); }
        await expect(notice.getByRole("status")).toHaveText("WIRE updated to v1.2.0", { useInnerText: true, timeout: 15000 });
        await chooseTheme(page, theme);
        const shape = await notice.evaluate(box => {
            const r = n => n.getBoundingClientRect(), heading = document.getElementById("appUpdateHeading"), link = document.getElementById("noticeReleaseNotes");
            const style = getComputedStyle(box);
            return { box: r(box).toJSON(), headingHeight: r(heading).height, lines: parseFloat(getComputedStyle(heading).lineHeight), link: r(link).toJSON(),
                close: r(document.getElementById("appUpdateDismiss")).toJSON(), lists: box.querySelectorAll("ul,ol,h3").length,
                ink: getComputedStyle(heading).color, linkInk: getComputedStyle(link).color, paper: style.backgroundColor, shadow: style.boxShadow };
        });
        const where = JSON.stringify({ viewport, theme, ...shape });
        assert.ok(shape.headingHeight < 2 * shape.lines, "heading stays on one line: " + where);
        assert.ok(shape.link.height < 60 && shape.link.width > 60 && shape.link.right <= shape.close.left + 1, "What's new sits on the heading's line, before X: " + where);
        assert.ok(Math.abs(shape.link.top + shape.link.height / 2 - (shape.close.top + shape.close.height / 2)) <= 1, "What's new and X share one line: " + where);
        assert.equal(shape.lists, 0, "the notes open from What's new instead of crowding the notice: " + where);
        assert.ok(shape.box.height < 80, "one line: " + where);
        assert.ok(shape.box.left >= 0 && shape.box.right <= viewport.width && shape.box.top >= 0 && shape.box.bottom <= viewport.height, "notice stays in view: " + where);
        assert.ok(contrast(shape.ink, shape.paper) >= 4.5 && contrast(shape.linkInk, shape.paper) >= 4.5, "text contrast on the notice: " + where);
        assert.match(shape.shadow, /\d+px \d+px \d+px/, "the notice floats on a visible shadow: " + where);
    }
});

test("the replacement shell shows recovery before its module loads and stops on a failed entry", async t => {
    const { page, setup, actions } = await workspace(t);
    await page.evaluate(receipt => sessionStorage.setItem("wire.app-update.expected", JSON.stringify(receipt)), {
        previous: old, candidate: next, runtimeId: originalRuntime, targetRuntime: replacement, entry: setup.entry, origin,
    });
    setup.runtimeId = replacement;
    const hold = Promise.withResolvers();
    await page.route(origin + setup.entry, async route => { await hold.promise; await route.abort("failed"); });
    try {
        await page.reload({ waitUntil: "commit" });
        await expect(page.getByRole("dialog", { name: "Checking the new version" })).toBeVisible();
        await expect(page.getByRole("dialog", { name: "Checking the new version" })).toBeFocused();
        await expect(page.locator("#loading")).toBeHidden();
        await expect(page.locator("#appUpdateActivity")).toBeVisible();
    } finally { hold.resolve(); }
    await expect(page.locator("#appUpdateHint")).toContainText("Reload this tab to check the restart");
    await expect(page.locator("#appUpdateActivity")).toBeHidden();
    assert.ok(!actions.some(a => a.action === "apply"));
});

test("expired original permission on bfcache restore cannot release an unverified page interlock", async t => {
    const { page, setup, actions, releases, pages } = await workspace(t);
    await expect(page.locator("#appUpdateAuto")).toBeEnabled();
    setup.status = route => route.fulfill({ status: 403, json: { code: "session_expired", error: "Page permission expired." } });
    await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    // The restored page reloads once for a new permission; if that one is refused too, it says so and stays.
    await expect(page.locator("#appUpdateStatus")).toHaveText("This page's update connection expired. Reload the page to check for updates; your unsaved changes are kept.");
    assert.equal(pages.length, 2);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    assert.deepEqual(releases, []); assert.ok(actions.every(a => a.action === "status"), JSON.stringify(actions));
});
