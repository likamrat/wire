import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { retirementFixture, retirementClient } from "../evaluation/ai-review-retirement-fixture.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";

const currentKey = "wire.responseCapture.pending";
const identity = () => ({ mutationRef: "mutation-" + randomBytes(16).toString("hex"), receiptToken: randomBytes(32).toString("hex") });
const receipt = (id, action = "set_assessment_consent") => JSON.stringify({ ...id, action });

async function setup(t) {
    const cleanups = [], writes = [], statusReads = [], errors = [];
    let fixture, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try { await browser?.close(); await runtime?.close(); if (registered) assert.deepEqual(errors, []); }
        finally { for (const action of cleanups.reverse()) await action(); }
    });
    fixture = await retirementFixture({ after: action => cleanups.push(action) });
    runtime = await startServer(fixture.context, createExportController(fixture.context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (pathname.endsWith("/consent/set") || pathname.endsWith("/feedback")) writes.push(pathname);
        if (pathname.endsWith("/mutation/status")) statusReads.push(request.postDataJSON());
    });
    registered = true;
    const api = await retirementClient(runtime);
    async function consent(enabled) {
        const current = (await api("/api/assessment/consent", { schemaVersion: 1 })).body, id = identity();
        const result = await api("/api/assessment/consent/set", {
            schemaVersion: 1, ...id, expectedSourceRevision: current.basis.sourceRevision,
            expectedConsentRevision: current.data.consent.revision, policyVersion: 1, enabled, categories: enabled ? ["answer"] : [],
            sourceConfigRef: current.data.source.sourceConfigRef, sourceConfigRevision: current.data.source.sourceConfigRevision, confirmed: true,
        });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        return id;
    }
    async function open(entries, unreadable = false) {
        await page.addInitScript(({ entries, unreadable, currentKey }) => {
            for (const [key, value] of Object.entries(entries)) sessionStorage.setItem(key, value);
            window.removedReceiptKeys = [];
            const remove = Storage.prototype.removeItem, get = Storage.prototype.getItem;
            Storage.prototype.removeItem = function (key) { window.removedReceiptKeys.push(key); return remove.call(this, key); };
            if (unreadable) Storage.prototype.getItem = function (key) {
                if (this === sessionStorage && key === currentKey) throw new Error("Invented unreadable receipt storage");
                return get.call(this, key);
            };
        }, { entries, unreadable, currentKey });
        await page.goto(runtime.url + "#settings?section=privacy");
        await expect(page.getByRole("switch", { name: "Save Copilot replies locally", exact: true })).toBeVisible();
    }
    return { ...fixture, page, writes, statusReads, consent, open };
}

test("a newer receipt cannot be cleared by a late read of an older terminal result", async t => {
    const f = await setup(t), oldId = await f.consent(false), replacement = receipt(identity());
    const before = await loadBoardState(f.context);
    await f.page.route("**/api/assessment/mutation/status", async route => {
        const response = await route.fetch();
        await f.page.evaluate(({ key, replacement }) => sessionStorage.setItem(key, replacement), { key: currentKey, replacement });
        await route.fulfill({ response });
    });
    await f.open({ [currentKey]: receipt(oldId) });
    await f.page.getByRole("button", { name: "Check response-saving result", exact: true }).click();
    await expect(f.page.locator("#message")).toContainText("receipt changed");
    assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), currentKey), replacement);
    assert.deepEqual(await f.page.evaluate(() => window.removedReceiptKeys), []);
    await expect(f.page.getByRole("switch", { name: "Save Copilot replies locally", exact: true })).toBeDisabled();
    assert.deepEqual(f.writes, []);
    assert.deepEqual(await loadBoardState(f.context), before);
});

for (const kind of ["malformed", "personal-action", "unreadable"]) test(`${kind} receipt is preserved and blocks new consent without guessing`, async t => {
    const f = await setup(t), before = await loadBoardState(f.context);
    const raw = kind === "malformed" ? "not-json" : kind === "personal-action"
        ? receipt(identity(), "set_personal_assessment")
        : receipt(identity());
    await f.open({ [currentKey]: raw }, kind === "unreadable");
    await expect(f.page.getByRole("switch", { name: "Save Copilot replies locally", exact: true })).toBeDisabled();
    await expect(f.page.locator(".assessment-recovery")).toContainText("could not be read");
    assert.deepEqual(await f.page.evaluate(() => window.removedReceiptKeys), []);
    if (kind !== "unreadable") assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), currentKey), raw);
    assert.deepEqual(f.writes, []); assert.deepEqual(f.statusReads, []);
    assert.deepEqual(await loadBoardState(f.context), before);
});

for (const field of ["mutationRef", "receiptToken"]) test(`array-valued ${field} cannot permit consent`, async t => {
    const f = await setup(t), before = await loadBoardState(f.context);
    const id = { mutationRef: f.personalMutationRef, receiptToken: f.receiptToken };
    const raw = receipt({ ...id, [field]: [id[field]] });
    await f.open({ [currentKey]: raw });
    const choice = f.page.getByRole("switch", { name: "Save Copilot replies locally", exact: true });
    if (await choice.isEnabled()) {
        await choice.check();
        const response = f.page.waitForResponse(result => result.url().endsWith("/api/assessment/consent/set"));
        await f.page.getByRole("button", { name: "Turn on response saving", exact: true }).click();
        await response;
    }
    assert.deepEqual(f.writes, [], "Malformed receipt storage must prevent a consent mutation, not merely display a warning.");
    assert.deepEqual(f.statusReads, []);
    assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), currentKey), raw);
    assert.deepEqual(await f.page.evaluate(() => window.removedReceiptKeys), []);
    assert.deepEqual(await loadBoardState(f.context), before);
    await expect(choice).toBeDisabled();
    await expect(f.page.locator(".assessment-recovery")).toContainText("could not be read");
});
