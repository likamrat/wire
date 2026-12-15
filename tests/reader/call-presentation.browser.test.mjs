import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { fixture, privateFixture, tokenPairTotal } from "../support/helpers.mjs";

test("overlapping interactions list a shared call once and keep the other parent's full context", async t => {
    const owner = fixture("a-owner"), other = fixture("b-overlap");
    other.toolCalls.unshift(structuredClone(owner.toolCalls[0]));
    other.userPrompt.text = "Invented overlapping request";
    Object.assign(other.userPrompt, { sourceEventId: "overlap-prompt", sourceTimestamp: other.capturedAt });
    const ownCall = other.toolCalls[1];
    other.usageCalls = [{ apiCallId: "overlap-model", receiptId: "overlap-receipt", at: other.capturedAt, model: "example",
        tokens: { input: 20, freshInput: null, cacheRead: null, cacheWrite: null, output: 3 }, linkedToolStarts: [ownCall.startEventId] }];
    const alias = { ...structuredClone(other), scenarioId: "z-copy-of-b" };
    const { context } = await privateFixture(t, [owner, other, alias]);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(runtime.url); await expect(page.locator("#activityCount")).toHaveText("2");
    const card = page.locator('#activityList article[data-view-key="request:b-overlap"]');
    // The glance row counts only the call it owns; the reader it opens (9756a4e5f) states the matching-call count and lists both calls.
    await expect(card.locator(".card-glance-outcome .card-outcome")).toHaveText("1 tool call completed");
    await card.locator(".card-glance-open").press("Enter");
    await expect(page.locator("#requestContent")).toContainText("1 of 2 Work IQ tool calls match the current view. The full recorded interaction follows.");
    const rows = page.locator("#requestContent .reader-call-row");
    await expect(rows).toHaveCount(2);
    assert.deepEqual((await rows.evaluateAll(nodes => nodes.map(n => n.dataset.toolCallId))).sort(),
        ["test-call-a-owner", "test-call-b-overlap"]);
    await expect(rows.filter({ hasText: "Outside current view" })).toHaveAttribute("data-tool-call-id", "test-call-a-owner");
    const detail = page.locator(`.reader-call-row[data-tool-call-id="${ownCall.toolCallId}"]`);
    const closed = detail.locator('.reader-call-toggle[aria-expanded="false"]');
    if (await closed.count()) await closed.click();
    await expect(detail.locator("dd").filter({ hasText: "included in the interaction total" })).toHaveText("23 tokens (included in the interaction total)");
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(23);
    await expect(page.locator("[data-reader-section=usage] .usage-scope")).toContainText(/Across 1 model request(?!s)/);
});

test("Analyze does not count the same saved model receipt under two different prompts", async t => {
    const firstDay = new Date(Date.now() - 3 * 86400000).setUTCHours(12, 0, 0, 0);
    const records = ["shipping", "budget", "separate-chat"].map((id, i) => {
        const r = fixture(id), at = new Date(firstDay + (i === 1 ? 86400000 : 0) + i * 100).toISOString();
        if (i === 2) r.sourceSessionId = "other-chat";
        Object.assign(r.userPrompt, { text: `Read the invented ${id} note.`, sourceEventId: `${id}-prompt`, sourceTimestamp: at });
        Object.assign(r.toolCalls[0], { startedAt: at, completionEventId: id + "-done", completedAt: at });
        r.usageCalls = [{ apiCallId: i === 1 ? "another-provider-call" : "provider-call", receiptId: "journal-receipt", at: new Date(firstDay + 86401000).toISOString(), model: "example",
            tokens: { input: 20, freshInput: null, cacheRead: null, cacheWrite: null, output: 3 },
            linkedToolStarts: [r.toolCalls[0].startEventId] }];
        return r;
    });
    const { context } = await privateFixture(t, records);
    const before = (await loadBoardState(context)).evidence;
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(runtime.url);
    const cards = page.locator("#activityList .request-row"), day = page.locator("#analyzeUsage").getByRole("slider");
    await expect(day).toHaveAccessibleDescription("23 tokens in this period. 1 of 3 interactions measured.");
    await day.press("Home"); await expect(day).toHaveAttribute("aria-valuetext", /23 tokens \(partial\) · 1 of 2 measured$/);
    await day.press("End"); await expect(day).toHaveAttribute("aria-valuetext", /Token count unavailable · 0 of 1 measured$/);
    // Token readings moved from the glance row into the reader (9756a4e5f): each disputed prompt's reader withholds the shared charge,
    // and the separate chat keeps its own measured reading.
    const usage = page.locator("[data-reader-section=usage]"), withheld = [];
    for (const id of ["shipping", "budget", "separate-chat"]) {
        const card = cards.filter({ hasText: `invented ${id} note` });
        await card.locator(".card-glance-open").press("Enter");
        await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", await card.getAttribute("data-view-key"));
        await expect(usage.locator(".usage-explained,.problem-message[data-usage-gap]")).toHaveCount(1);
        if (await usage.locator('.problem-message[data-usage-gap="shared-model-charge"]').count()) withheld.push(id);
        if (id === "separate-chat") {
            await expect(usage.locator(".usage-input-unavailable")).toHaveText("Input unavailable");
            await expect(usage.locator(".usage-output")).toHaveText("Output 3");
        } else {
            await expect(usage.locator(".problem-message[data-usage-gap]")).toContainText("WIRE has no verified token count for this prompt.");
            await expect(usage).toContainText("Different prompts in this chat claim the same model charge.");
        }
        await page.keyboard.press("Escape"); await expect(card.locator(".card-glance-open")).toBeFocused();
    }
    assert.deepEqual(withheld, ["shipping", "budget"]);
    assert.deepEqual((await loadBoardState(context)).evidence, before, "Withholding a disputed reading must not rewrite either retained claim");
});

for (const frontend of [undefined, "react"]) test(`the reader shows known prompt input and its sources (${frontend ?? "standalone"})`, async t => {
    const records = ["growth", "smaller"].map(id => {
        const record = fixture(id);
        record.sourceSessionId = `chat-${id}`;
        Object.assign(record.userPrompt, { text: `Read the ${id} report.`, sourceEventId: `${id}-prompt`, sourceTimestamp: record.capturedAt });
        record.usageBaseline = { input: 8400, at: "2026-09-30T11:59:00.000Z" };
        record.usageCalls = [
            { apiCallId: `${id}-first`, receiptId: `${id}-one`, at: "2026-09-30T12:00:01.000Z", model: "example",
                tokens: { freshInput: 5200, cacheRead: 8400, cacheWrite: 1120, output: 134 }, linkedToolStarts: [record.toolCalls[0].startEventId] },
            { apiCallId: `${id}-next`, receiptId: `${id}-two`, at: "2026-09-30T12:00:05.000Z", model: "example",
                tokens: id === "growth" ? { freshInput: 1260, cacheRead: 14720, cacheWrite: 0, output: 484 }
                    : { freshInput: 840, cacheRead: 9132, cacheWrite: 0, output: 350 }, linkedToolStarts: [] },
        ];
        return record;
    });
    const { context } = await privateFixture(t, records);
    const runtime = await startServer(context, createExportController(context), { port: 0, frontend, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(runtime.url);
    for (const record of records) {
        const open = page.locator("#activityList article", { hasText: record.userPrompt.text }).locator(".card-glance-open");
        await open.press("Enter");
        const usage = page.locator("[data-reader-section=usage] .usage-explained");
        const growth = record.scenarioId === "growth";
        await expect(usage.locator(".usage-lead")).toHaveText(growth ? "Input added 7,446" : "Input added 6,320");
        await expect(usage.locator(".usage-lead + .usage-sources li")).toHaveText([
            "Prompt and attached context 6,320", ...(growth ? ["workiq-fetch results 1,126"] : []),
        ]);
        await expect(usage.locator(".usage-output")).toHaveText(growth ? "Output 618" : "Output 484");
        await expect(usage.locator(".usage-output-parts")).toHaveCount(0);
        await page.keyboard.press("Escape"); await expect(open).toBeFocused();
    }
});

test("Input unavailable stays a short label; its ? gives the reason on keyboard focus", async t => {
    const record = fixture("unmetered"), at = "2026-11-20T17:00:00.000Z";
    Object.assign(record.userPrompt, { text: "Continue from where you left off.", sourceEventId: "unmetered-prompt", sourceTimestamp: at,
        authorship: { actor: "user", basis: "source-user" } });
    Object.assign(record.toolCalls[0], { startedAt: at, completionEventId: "unmetered-done", completedAt: at });
    record.usageCalls = [{ apiCallId: "unmetered-call", receiptId: "unmetered-receipt", at: "2026-11-20T17:00:05.000Z", model: "example",
        tokens: { input: 229730, freshInput: 229730, cacheRead: 0, cacheWrite: 0, output: 40508 }, linkedToolStarts: [record.toolCalls[0].startEventId] }];
    record.usageBaseline = { input: null, unmetered: true, at: "2026-11-20T16:59:00.000Z" };
    const { context } = await privateFixture(t, [record]);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await page.locator("#activityList article", { hasText: "Continue from where you left off." }).getByRole("link", { name: /^Open interaction:/ }).press("Enter");
    const usage = page.locator("[data-reader-section=usage]"), label = usage.locator(".usage-input-unavailable");
    await expect(label).toHaveText("Input unavailable");
    await expect(usage).toContainText("Copilot couldn't reuse its cache, so its first call sent its setup and the conversation in full: 229,730 tokens.");
    const help = label.getByRole("button", { name: "About input unavailable" });
    await help.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    await expect(help).toBeFocused();
    await expect(page.locator(".ux-tooltip:popover-open")).toContainText("That request has no token count");
    const box = await usage.boundingBox(), right = await label.evaluate(n => n.getBoundingClientRect().right);
    assert.ok(right <= box.x + box.width + 1, "The label stays inside the reader");
});
