import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { fixture, privateFixture, chooseTheme, selectActivityOption, closeAnalyzeFilters } from "../support/helpers.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const proofs = process.env.WIRE_ACTIVITY_PROOFS;
const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
const settled = page => page.waitForFunction(() => !document.querySelector("#contextSidebar").getAnimations().length);
async function capture(page, name, fullPage = false) {
    if (!proofs) return;
    await mkdir(proofs, { recursive: true });
    await settled(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(proofs, name + ".png"), fullPage });
}

function activityRecord(size = 6) {
    const record = fixture("activity-reader");
    record.userPrompt = { text: "Find the workshop checklist.", status: "full",
        sourceEventId: "prompt", sourceTimestamp: "2026-10-01T12:00:00Z",
        authorship: { actor: "user", basis: "source-user" } };
    record.followUpPrompts = [];
    record.toolCalls = Array.from({ length: size }, (_, index) => {
        const failed = size === 6 ? index === 2 || index === 3 : index === size - 1;
        return { tool: index === 2 ? "workiq-retrieve" : "workiq-fetch", toolCallId: "activity-" + (index + 1),
            startEventId: "event-" + index, startedAt: new Date(Date.parse("2026-10-01T12:00:01Z") + index * 1000).toISOString(),
            durationMs: index * 39, toolSucceeded: !failed, reportedOutcome: failed ? "failed" : "succeeded",
            requestArgs: index === 2 ? { query: "PRIVATE_CALL_ARGUMENT_" + (index + 1) }
                : { entityUrls: ["/me/drive/items/PRIVATE_CALL_ARGUMENT_" + (index + 1)] }, apiResults: [],
            ...failed ? { failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure",
                messageStatus: "text-excluded", messageSignal: index === 2 ? "request-timeout" : "access-denial" } } : {} };
    });
    return record;
}

async function setup(t, record = activityRecord(), { namedDraft = false } = {}) {
    const cleanup = [];
    let context, before, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            await browser?.close(); await runtime?.close();
            if (registered) {
                const after = await loadBoardState(context);
                for (const key of ["evidence", "cards", "exports", "personalEvaluation"]) assert.deepEqual(after[key], before[key]);
            }
        } finally { for (const fn of cleanup) await fn(); }
    });
    ({ context } = await privateFixture({ after: fn => cleanup.push(fn) }, [record]));
    before = await loadBoardState(context);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    registered = true;
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const errors = [];
    let snapshot;
    page.on("response", async response => {
        if (response.ok() && response.url().endsWith("/api/snapshot")) snapshot = await response.json();
    });
    const denied = [];
    await page.context().route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(runtime.url).origin || request.method() !== "GET" && ![
            "/api/snapshot", "/api/collection/status", "/api/assessment/detail", "/api/assessment/overview", "/api/interaction/client-ids",
            "/api/preview", "/api/cancel-preview", "/api/evaluation/automatic/summary",
            "/api/search/query", "/api/search/status", "/api/search/events", "/api/search/cancel", "/api/search/open", "/api/search/membership",
            ...(namedDraft ? ["/api/report-drafts/list", "/api/report-drafts/edit"] : []),
        ].includes(url.pathname)) { denied.push(url.pathname); return route.abort(); }
        return route.continue();
    });
    await page.addInitScript(() => {
        window.testCopies = [];
        Object.defineProperty(navigator, "clipboard", { value: {
            readText() { throw Error("Native clipboard reads are forbidden."); },
            writeText(text) { window.testCopies.push(text); return Promise.resolve(); },
        } });
    });
    page.on("pageerror", error => errors.push(error.message));
    t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(denied, []); });
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    return { page, runtime, context, snapshot: () => snapshot,
        acceptFixtureChange: async () => { before = await loadBoardState(context); } };
}

test("one minimal card opens the full log with private input owned by its exact disclosure", async t => {
    const { page } = await setup(t);
    await chooseTheme(page, "dark");
    await expect(page.locator("#activityTitle")).toHaveText("Activity");
    await expect(page.locator("[data-analyze-mode],#callSort")).toHaveCount(0);
    const card = page.locator(".card-glance-open");
    const excerpt = page.locator(".request-card-prompt");
    await expect(excerpt).toHaveText("Find the workshop checklist.");
    const metadataType = await excerpt.evaluate(node => {
        const time = getComputedStyle(node.closest("article").querySelector(".request-card-time"));
        const prompt = getComputedStyle(node);
        return { size: parseFloat(prompt.fontSize), timeSize: parseFloat(time.fontSize), weight: prompt.fontWeight };
    });
    assert.ok(metadataType.size > metadataType.timeSize);
    assert.equal(metadataType.weight, "400");
    await capture(page, "analyze-dark", true);
    await card.press("Enter");
    await settled(page);
    await page.getByRole("link", { name: "Show full activity" }).click();
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(6);
    const target = page.locator('[data-tool-call-id="activity-3"]');
    await expect(page.locator('[data-reader-section="activity"] .reader-section-heading')).toBeFocused();
    await expect(target.locator(".call-heading")).toContainText("The tool did not respond in time");
    await expect(target.locator(".call-heading")).not.toContainText("Tool failed");
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
    await capture(page, "six-call-dark");
    await target.locator(".reader-call-toggle").click();
    await expect(target).toContainText("PRIVATE_CALL_ARGUMENT_3");
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT_2");
    const copy = await target.getByRole("button", { name: "Copy recorded arguments", exact: true }).elementHandle();
    await capture(page, "exact-input");
    await target.locator(".reader-call-toggle").click();
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
    await copy.evaluate(node => node.click());
    assert.deepEqual(await page.evaluate(() => window.testCopies), []);
});

test("filtered homepage failure entry is gesture-only and does not override explicit targets or Back", async t => {
    const { page, runtime } = await setup(t);
    await page.goto(runtime.url + "#analyze?tool=workiq-fetch&result=failure"); await ready(page);
    const row = page.locator("#activityList .card-glance");
    await expect(row.locator(".card-glance-outcome .card-outcome")).toHaveText("1 tool call failed");
    const card = row.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ });
    await card.focus();
    const origin = (await card.boundingBox()).y;
    await page.keyboard.press("Enter"); await settled(page);
    await expect(page.locator('[data-tool-call-id="activity-4"]')).toBeFocused();
    await expect(page.locator('[data-tool-call-id="activity-3"]>.action-context')).toHaveText("Outside current view");
    await expect(page.locator(".reader-call-row")).toHaveCount(6);
    const first = await page.locator('[data-tool-call-id="activity-1"]').getAttribute("data-action-id");
    await capture(page, "filtered-failure");
    await page.goBack(); await ready(page); await settled(page);
    await expect(card).toBeFocused();
    assert.ok(Math.abs((await card.boundingBox()).y - origin) <= 1);
    await page.goto(runtime.url + "#request?" + new URLSearchParams({ request: "activity-reader", layer: "tool", call: first, result: "failure" }));
    await ready(page); await settled(page);
    await expect(page.locator("#selectedCall")).toHaveAttribute("data-tool-call-id", "activity-1");
    await expect(page.locator("#selectedCall")).toBeFocused();
    await expect(page.locator("#selectedCall")).toContainText("PRIVATE_CALL_ARGUMENT_1");
    await page.goto(runtime.url); await ready(page);
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    await page.reload(); await ready(page); await settled(page);
    await expect(page.locator("#message")).toContainText("This page was reloaded, so WIRE didn't bring back your Search, chat filter");
    await expect(page.locator("#contextSidebar")).not.toBeVisible();
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
});

test("Back returns to the panel link and Forward restores manual reading in the same interaction", async t => {
    const { page } = await setup(t, activityRecord(26));
    const card = page.locator(".card-glance-open"), body = page.locator("#contextSidebarBody");
    await card.press("Enter"); await settled(page);
    await expect(page.locator('[data-tool-call-id="activity-26"]')).toBeFocused();
    const reading = page.locator('[data-tool-call-id="activity-20"] .reader-call-toggle');
    await reading.click();
    await expect(reading).toBeFocused();
    const remembered = await body.evaluate(node => node.scrollTop);
    assert.ok(remembered > 0);
    await page.goBack(); await settled(page);
    await expect(card).toBeFocused();
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT_20");
    await page.goForward(); await expect(page.locator("#contextSidebar")).toBeVisible(); await settled(page);
    const restored = await body.evaluate(node => node.scrollTop);
    assert.ok(Math.abs(restored - remembered) <= 1, "Forward must restore the user's reader position.");
    await expect(reading).toBeFocused();
    await expect(reading).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[data-tool-call-id="activity-20"]')).toContainText("PRIVATE_CALL_ARGUMENT_20");
    await capture(page, "same-red-card-reopen");
});

test("the failure link opens the new failed call after the same interaction changes", async t => {
    const record = activityRecord(26), app = await setup(t, record), { page, context } = app;
    const row = page.locator("#activityList .card-glance");
    const card = row.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ }), body = page.locator("#contextSidebarBody");
    await expect(row.locator(".card-glance-outcome .card-outcome")).toHaveText("1 of 26 tool calls failed");
    await card.press("Enter"); await settled(page);
    await expect(page.locator('[data-tool-call-id="activity-26"]')).toBeFocused();
    const initial = await body.evaluate(node => node.scrollTop);
    await body.hover(); await page.mouse.wheel(0, -320);
    await expect.poll(() => body.evaluate(node => node.scrollTop)).toBeLessThan(initial);
    await page.locator('[data-tool-call-id="activity-20"] .reader-call-toggle').click();
    const remembered = await body.evaluate(node => node.scrollTop), original = app.snapshot();
    await page.locator("#closeContextSidebar").click(); await settled(page);
    Object.assign(record.toolCalls.at(-1), { reportedOutcome: "succeeded", toolSucceeded: true, failureEvidence: undefined });
    Object.assign(record.toolCalls[0], { reportedOutcome: "failed", toolSucceeded: false,
        failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: "access-denial" } });
    await replaceEvidence(context, () => ({ records: [record] }));
    await app.acceptFixtureChange();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => app.snapshot()?.revision).toBeGreaterThan(original.revision);
    await ready(page);
    await expect(row.locator(".card-glance-outcome .card-outcome")).toHaveText("1 of 26 tool calls failed");
    await card.press("Enter"); await settled(page);
    const target = page.locator('[data-tool-call-id="activity-1"]');
    await expect(target).toBeFocused(); await expect(target).toBeInViewport();
    await expect(target).toContainText("Access was denied");
    const top = await body.evaluate(node => node.scrollTop);
    assert.ok(Math.abs(top - remembered) > 1, "Stale reading must not displace the new entry target.");
});

test("changing the applied outcome dismisses private detail and preserves reading without a new outside-failure target", async t => {
    const { page } = await setup(t);
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    await page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle').click();
    await selectActivityOption(page, "outcomeFilter", "success"); await ready(page); await settled(page);
    await expect(page.locator("#contextSidebar")).not.toBeVisible();
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
    // The row states the matching outcome; the reader's scope line below gives the "4 of 6" match.
    await expect(page.locator("#activityList .card-glance-outcome .card-outcome")).toHaveText("4 tool calls completed");
    await expect(page.locator(".activity-card .card-failure")).toHaveCount(0);
    await closeAnalyzeFilters(page);
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    // A clean row opens the whole interaction; the failed call outside this view is not the entry target.
    await expect(page.locator('[data-reader-section="activity"] .reader-section-heading')).toBeFocused();
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(6);
    await expect(page.getByRole("link", { name: "Show full activity" })).toHaveCount(0);
    await expect(page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle')).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT_3");
    await expect(page.locator(".reader-scope:not(.reader-failure-run)")).toContainText("4 of 6 Work IQ tool calls match the current view");
    await expect(page.locator('[data-tool-call-id="activity-3"]>.action-context')).toHaveText("Outside current view");
    await capture(page, "filtered-success-full-context");
});

test("hidden and closed readers scrub private bodies and invalidate detached Copy controls", async t => {
    const { page } = await setup(t);
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    const call = page.locator('[data-tool-call-id="activity-3"]');
    await call.locator(".reader-call-toggle").click();
    const oldCopy = await call.getByRole("button", { name: "Copy recorded arguments", exact: true }).elementHandle();
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
    await expect(page.locator("#requestContent .full-text-body")).toHaveCount(0);
    await oldCopy.evaluate(node => node.click());
    assert.deepEqual(await page.evaluate(() => window.testCopies), []);
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: false });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await ready(page); await settled(page);
    await expect(call).toContainText("PRIVATE_CALL_ARGUMENT_3");
    await page.locator("#closeContextSidebar").click(); await settled(page);
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
    await oldCopy.evaluate(node => node.click());
    assert.deepEqual(await page.evaluate(() => window.testCopies), []);
});

test("a failed current read after visibility loss cannot repopulate private argument bodies", async t => {
    const { page } = await setup(t);
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    await page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle').click();
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.route("**/api/snapshot", route => route.fulfill({ status: 503, json: { error: "Synthetic current-read failure" } }));
    const failedRead = page.waitForResponse(response => response.url().endsWith("/api/snapshot") && response.status() === 503);
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: false });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await failedRead; await ready(page);
    await expect(page.locator("#message")).toContainText("Synthetic current-read failure");
    assert.ok(!(await page.locator("#requestContent").innerHTML()).includes("PRIVATE_CALL_ARGUMENT"));
    await expect(page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle')).toBeDisabled();
});

test("changed retained evidence forgets the old private disclosure state", async t => {
    const record = activityRecord(), app = await setup(t, record), { page, context } = app;
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    await page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle').click();
    await expect(page.locator("#requestContent")).toContainText("PRIVATE_CALL_ARGUMENT_3");
    record.toolCalls[2].requestArgs.query = "PRIVATE_CHANGED_ARGUMENT";
    await replaceEvidence(context, () => ({ records: [record] }));
    await app.acceptFixtureChange();
    const read = page.waitForResponse(response => response.url().endsWith("/api/snapshot") && response.ok());
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await read; await ready(page); await settled(page);
    await expect(page.locator("#unavailableCall")).toHaveCount(0);
    await expect(page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle')).toHaveAttribute("aria-expanded", "false");
    assert.ok(!(await page.locator("#requestContent").innerHTML()).includes("PRIVATE_CHANGED_ARGUMENT"));
});

test("completed calls stay open across a collection cycle and a changed call says what changed", async t => {
    // The Analyze row opens counted calls only for failures ("3 failed calls"); the same per-call state is kept across a cycle.
    const record = activityRecord(3);
    for (const call of record.toolCalls) Object.assign(call, { toolSucceeded: false, reportedOutcome: "failed", failureEvidence: undefined });
    const app = await setup(t, record), { page, context } = app, original = app.snapshot();
    await page.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed calls$/ }).press("Enter"); await settled(page);
    await expect(page.locator('[data-reader-section="activity"] .reader-section-heading')).toContainText("3 failed calls");
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(3);
    const cycle = async change => {
        const before = app.snapshot().revision;
        await replaceEvidence(context, change);
        await app.acceptFixtureChange();
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await expect.poll(() => app.snapshot()?.revision).toBeGreaterThan(before);
        await ready(page);
    };
    const later = { ...fixture("collected-during-reading"), userPrompt: { text: "A later prompt.", status: "full", provenance: "human-authored" } };
    await cycle(() => ({ records: [record, later] }));
    assert.ok(app.snapshot().revision > original.revision);
    await expect(page.locator("#unavailableCall")).toHaveCount(0);
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(3);
    Object.assign(record.toolCalls[1], { toolSucceeded: true, reportedOutcome: "succeeded" });
    await cycle(() => ({ records: [record, later] }));
    const notice = page.locator("#unavailableCall");
    await expect(notice).toContainText("These failed calls are unavailable");
    await expect(notice).toContainText("1 workiq-fetch call is now recorded as completed.");
    await expect(notice).toContainText("Open the interaction again from Analyze to see its current calls.");
});

test("new activity keeps an open reader readable and in place; an older status read cannot retire it", { timeout: 60000 }, async t => {
    const record = activityRecord(26), app = await setup(t, record), { page, context } = app, body = page.locator("#contextSidebarBody");
    await page.locator(".card-glance-open").press("Enter"); await settled(page);
    const initial = await body.evaluate(node => node.scrollTop);
    await body.hover(); await page.mouse.wheel(0, -320);
    await expect.poll(() => body.evaluate(node => node.scrollTop)).toBeLessThan(initial);
    const remembered = await body.evaluate(node => node.scrollTop);
    await page.evaluate(() => {
        window.readerNotices = [];
        new MutationObserver(() => {
            const notice = document.querySelector("#requestContent>p.notice");
            if (notice) window.readerNotices.push(notice.textContent);
        }).observe(document.querySelector("#requestContent"), { childList: true });
    });
    // Collection records new activity right after the reader opened; the status poll sees it first.
    let revision = app.snapshot().revision;
    await replaceEvidence(context, () => ({ records: [record, { ...fixture("collected-later"), userPrompt: { text: "Later.", status: "full", provenance: "human-authored" } }] }));
    await app.acceptFixtureChange();
    await expect.poll(() => app.snapshot()?.revision, { timeout: 15000 }).toBeGreaterThan(revision);
    await ready(page); await settled(page);
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(26);
    const now = await body.evaluate(node => node.scrollTop);
    assert.ok(Math.abs(now - remembered) <= 1, `The re-read keeps the reader's place (${remembered} -> ${now}).`);
    // A status read that started before a newer snapshot finishes after it.
    let release, holding;
    const gate = new Promise(resolve => { release = resolve; }), held = new Promise(resolve => { holding = resolve; });
    await page.route("**/api/collection/status", async route => {
        const response = await route.fetch();
        holding();
        await gate;
        await route.fulfill({ response });
    }, { times: 1 });
    await held;
    revision = app.snapshot().revision;
    await replaceEvidence(context, () => ({ records: [record] }));
    await app.acceptFixtureChange();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => app.snapshot()?.revision).toBeGreaterThan(revision);
    await ready(page);
    const late = page.waitForResponse(response => response.url().endsWith("/api/collection/status"));
    release(); await late;
    await page.waitForResponse(response => response.url().endsWith("/api/collection/status"), { timeout: 10000 });
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(26);
    assert.deepEqual(await page.evaluate(() => window.readerNotices), []);
});

test("forced colors retain keyboard focus and readable failure text without a second list mode", async t => {
    // One failed call, so its row opens the reader on that call.
    const record = activityRecord();
    Object.assign(record.toolCalls[3], { toolSucceeded: true, reportedOutcome: "succeeded", failureEvidence: undefined });
    const { page } = await setup(t, record);
    await page.emulateMedia({ forcedColors: "active" });
    await page.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ }).focus();
    await page.keyboard.press("Enter"); await settled(page);
    const target = page.locator('[data-tool-call-id="activity-3"]');
    await expect(target).toBeFocused();
    const outline = await target.evaluate(node => ({ style: getComputedStyle(node).outlineStyle, width: parseFloat(getComputedStyle(node).outlineWidth) }));
    assert.notEqual(outline.style, "none"); assert.ok(outline.width >= 2);
    await expect(target).toContainText("The tool did not respond in time");
    await expect(target.locator(".reader-duration-label")).toHaveText("Call duration:");
    await expect(target.locator(".reader-duration-label")).toBeVisible();
    await expect(page.locator(".reader-timing-column")).toHaveCount(0);
    await expect(page.locator("[data-analyze-mode]")).toHaveCount(0);
    await capture(page, "forced-reader");
});

test("unidentified retained calls do not put private arguments into disclosure identities", async t => {
    const record = activityRecord(1), tool = record.toolCalls[0];
    delete tool.toolCallId; delete tool.startEventId;
    Object.assign(tool, { tool: "workiq-retrieve", reportedOutcome: "succeeded", toolSucceeded: true,
        requestArgs: { query: "PRIVATE_UNIDENTIFIED_ARGUMENT" }, failureEvidence: null });
    const { page, runtime } = await setup(t, record);
    await page.goto(runtime.url + "#request?request=activity-reader"); await ready(page); await settled(page);
    assert.ok(!(await page.locator("#requestContent").innerHTML()).includes("PRIVATE_UNIDENTIFIED_ARGUMENT"));
    await page.locator(".reader-call-toggle").click();
    await expect(page.locator(".technical-detail")).toContainText("PRIVATE_UNIDENTIFIED_ARGUMENT");
    const attributes = await page.locator("#requestContent [id],#requestContent [data-view-key]").evaluateAll(nodes =>
        nodes.map(node => [node.id, node.dataset.viewKey]).flat().filter(Boolean).join(" "));
    assert.ok(!decodeURIComponent(attributes).includes("PRIVATE_UNIDENTIFIED_ARGUMENT"));
});

test("late entry retains labelled per-call timing, identity and exact target without taking user scroll", async t => {
    const { page, runtime } = await setup(t, activityRecord(26)), evidence = [];
    const theme = "light";
    for (const [width, scale] of [[1440, 1], [390, 2]]) {
        await page.goto("about:blank");
        await page.goto(runtime.url); await ready(page);
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.evaluate(() => document.documentElement.style.fontSize = "100%");
        await chooseTheme(page, theme);
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(scale => document.documentElement.style.fontSize = `${scale * 100}%`, scale);
        await page.locator("#activityList .card-glance").getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ }).press("Enter"); await settled(page);
        const target = page.locator('[data-tool-call-id="activity-26"]');
        await expect(target).toBeFocused();
        await expect(page.locator("#contextSidebar")).toHaveAccessibleName("Interaction");
        await expect(page.locator('[data-reader-section="prompt"] .full-text-content')).toHaveText("Find the workshop checklist.");
        await expect(page.locator(".reader-call-row")).toHaveCount(26);
        const box = await page.locator("#contextSidebarBody").evaluate(body => {
            const rect = node => { const box = node.getBoundingClientRect(); return { top: box.top, bottom: box.bottom }; };
            return { viewport: rect(body), label: rect(body.querySelector('[data-tool-call-id="activity-26"] .reader-duration-label')),
                heading: rect(body.querySelector('[data-reader-section=activity]>.reader-section-heading')),
                target: rect(body.querySelector('[data-tool-call-id="activity-26"]')),
                callHeading: rect(body.querySelector('[data-tool-call-id="activity-26"] .call-heading')),
                identity: rect(document.querySelector("#contextSidebarTitle")), scroll: body.scrollTop };
        });
        assert.ok(box.label.top >= box.viewport.top && box.label.bottom <= box.viewport.bottom);
        assert.ok(box.heading.top >= box.identity.bottom && box.target.top >= box.heading.bottom + 4);
        assert.ok(box.callHeading.bottom <= box.viewport.bottom - 4, "Identity, outcome and timing stay visible; a longer explanation can continue below.");
        await expect(target.locator("data.call-duration")).toHaveAttribute("value", "975");
        await expect(page.locator(".reader-timing-column")).toHaveCount(0);
        await expect(page.locator(".reader-call-row .reader-duration-label")).toHaveCount(26);
        await capture(page, `late-${theme}-${width}-${scale}`);
        await page.locator("#contextSidebarBody").hover();
        await page.mouse.wheel(0, -220);
        await expect.poll(() => page.locator("#contextSidebarBody").evaluate(node => node.scrollTop)).toBeLessThan(box.scroll);
        await expect(target).toBeFocused();
        evidence.push({ theme, width, scale, ...box });
        const action = await target.getAttribute("data-action-id");
        await page.goto(runtime.url + "#request?" + new URLSearchParams({ request: "activity-reader", layer: "tool", call: action }));
        await ready(page); await settled(page);
        await expect(page.locator("#selectedCall")).toBeFocused();
        const exact = await page.locator("#selectedCall").evaluate(node => ({
            targetTop: node.getBoundingClientRect().top,
            headingBottom: document.querySelector('[data-reader-section=activity]>.reader-section-heading').getBoundingClientRect().bottom,
            readingBottom: node.querySelector(".call-heading").getBoundingClientRect().bottom,
            viewportBottom: document.querySelector("#contextSidebarBody").getBoundingClientRect().bottom,
        }));
        assert.ok(exact.targetTop >= exact.headingBottom + 4 && exact.readingBottom <= exact.viewportBottom);
        await expect(page.locator(".reader-timing-column")).toHaveCount(0);
        await expect(page.locator("#selectedCall .reader-duration-label")).toHaveText("Call duration:");
        evidence.push({ theme, width, scale, entry: "explicit", ...exact });
        await capture(page, `late-explicit-${theme}-${width}-${scale}`);
    }
    if (proofs) await writeFile(path.join(proofs, "late-entry.json"), JSON.stringify(evidence, null, 2));
});

test("a success with missing service evidence, partial result and missing prompt stay truthful without failure entry", async t => {
    for (const [outcome, cardLabel, readerLabel] of [
        ["succeeded", "1 tool call completed", "1 tool call completed"],
        ["partial", "Partial completion", "partly completed"],
        ["unknown", "No result recorded", "has no recorded result"],
    ]) {
        await t.test(outcome, async t => {
            const record = activityRecord(1);
            Object.assign(record.toolCalls[0], {
                tool: "workiq-ask", reportedOutcome: outcome, toolSucceeded: outcome === "succeeded" ? true : null,
                requestArgs: { question: "PRIVATE_CALL_ARGUMENT_1" }, failureEvidence: null,
            });
            if (outcome === "unknown") record.userPrompt = { text: null, status: "unavailable",
                authorship: { actor: "unknown", basis: "missing-source" } };
            const { page } = await setup(t, record);
            await expect(page.locator(".activity-card .card-glance-outcome")).toHaveText(cardLabel);
            if (outcome === "unknown") await expect(page.locator(".request-card-prompt")).toContainText("Prompt text unavailable");
            await page.locator(".card-glance-open").press("Enter"); await settled(page);
            await expect(page.locator('[data-reader-section="activity"] .reader-section-heading')).toBeFocused();
            await expect(page.locator(".reader-call-services")).toContainText("Asked Copilot");
            await expect(page.locator(".call-heading [data-outcome=failure]")).toHaveCount(0);
            await expect(page.locator(".call-heading .reader-call-summary")).toContainText(readerLabel);
            assert.ok(!(await page.locator("#requestContent").innerHTML()).includes("PRIVATE_CALL_ARGUMENT_1"));
            await capture(page, "one-call-" + outcome);
        });
    }
});

test("the whole interaction continues through report reading and returns with scope, selection and reader position", async t => {
    const { page, runtime } = await setup(t, activityRecord(), { namedDraft: true });
    await chooseTheme(page, "dark");
    await page.goto(runtime.url + "#analyze?tool=workiq-fetch&result=failure"); await ready(page);
    const originRow = page.locator("#activityList .card-glance");
    await expect(originRow.locator(".card-glance-outcome .card-outcome")).toHaveText("1 tool call failed");
    const origin = originRow.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ });
    const originURL = page.url();
    await origin.focus();
    const originY = (await origin.boundingBox()).y;
    await page.keyboard.press("Enter"); await settled(page);
    // The problem and the matching count moved from the card to the reader.
    await expect(page.locator('[data-tool-call-id="activity-4"]')).toContainText("Access was denied");
    await expect(page.locator("#requestContent .reader-scope:not(.reader-failure-run)")).toContainText("1 of 6 Work IQ tool calls match the current view");
    await page.locator('[data-tool-call-id="activity-3"] .reader-call-toggle').click();
    await page.locator("#contextSidebarBody").hover();
    const beforeWheel = await page.locator("#contextSidebarBody").evaluate(node => node.scrollTop);
    await page.mouse.wheel(0, 180);
    await expect.poll(() => page.locator("#contextSidebarBody").evaluate(node => node.scrollTop)).toBeGreaterThan(beforeWheel);
    const reader = page.locator("#contextSidebar");
    await reader.getByRole("button", { name: "Add to report", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
    await picker.getByRole("button", { name: "New draft", exact: true }).click();
    await picker.getByLabel("Draft name").fill("Workshop review");
    await picker.getByRole("button", { name: "Create draft and add" }).click();
    const open = page.getByRole("button", { name: "Added to Workshop review. Open draft", exact: true });
    await expect(open).toBeVisible();
    const body = page.locator("#contextSidebarBody");
    await body.hover(); await page.mouse.wheel(0, 170);
    await expect.poll(() => body.evaluate(n => n.scrollTop)).toBeGreaterThan(0);
    const top = await body.evaluate(n => n.scrollTop);
    await open.click();
    const report = page;
    await expect(report.locator("#namedReportDraft option:checked")).toHaveText("Workshop review");
    const preparing = report.waitForResponse(response => response.url().endsWith("/api/preview"));
    await report.getByRole("button", { name: "Prepare preview", exact: true }).click();
    const response = await preparing; assert.equal(response.status(), 200);
    const preview = await response.json();
    assert.equal(preview.snapshot.records.length, 1);
    assert.equal(preview.snapshot.records[0].toolCalls.length, 6);
    await expect(report.locator("#reportsView")).toHaveAttribute("data-report-phase", "ready");
    await expect(report.frameLocator("iframe.report-frame:visible").getByRole("row", { name: "Work IQ tool calls 6 4 completed / 2 failed" })).toBeVisible();
    await capture(report, "report-reading", true);
    await page.goBack(); await expect(report.locator("#namedReportDraft option:checked")).toHaveText("Workshop review");
    await page.goBack(); await expect(reader).toBeVisible(); await settled(page);
    await expect(reader.getByRole("button", { name: /In draft: Workshop review/ })).toBeVisible();
    await expect(page.locator("#toolFilter")).toHaveValue("workiq-fetch");
    await expect(page.locator("#outcomeFilter")).toHaveValues(["failure"]);
    const afterReading = await page.locator("#contextSidebarBody").evaluate(node => ({
        top: node.scrollTop, height: node.scrollHeight, viewport: node.clientHeight,
    }));
    assert.ok(Math.abs(afterReading.top - top) <= 1, JSON.stringify({ top, afterReading }));
    await expect(page.locator('[data-tool-call-id="activity-3"]')).toContainText("PRIVATE_CALL_ARGUMENT_3");
    await page.locator("#closeContextSidebar").click(); await settled(page);
    await expect(origin).toBeFocused();
    assert.equal(page.url(), originURL);
    assert.ok(Math.abs((await origin.boundingBox()).y - originY) <= 1);
    await expect(page.locator("#requestContent")).not.toContainText("PRIVATE_CALL_ARGUMENT");
});
