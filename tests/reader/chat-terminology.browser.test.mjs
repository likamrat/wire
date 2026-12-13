import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createCollectionStatus } from "../../lib/collection-status.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { contrast, measureControlSurface } from "../support/color-measurements.mjs";
import { fixture, privateFixture, chooseTheme, navigateMain, navigateSettings, openAnalyzeFilters, closeAnalyzeFilters, selectActivityOption } from "../support/helpers.mjs";

const original = "Original session question.\n" + "Retain this session wording exactly. ".repeat(12);
const title = "Historical session title";
async function setup(t, { name = title, includeUnlinked = false, colliding = false } = {}) {
    const records = ["one", "two", "unnamed"].map(id => {
        const row = fixture(id);
        row.sourceSessionId = `source-${id}` + (colliding && id !== "unnamed" ? "-12345678" : "");
        row.sourceSessionName = id === "unnamed" ? null : name;
        row.userPrompt.text = original;
        row.userPrompt.sourceTimestamp = row.toolCalls[0].startedAt = "2026-09-30T12:00:00Z";
        if (id !== "one") { row.projectId = null; row.project = null; }
        return row;
    });
    records[0].toolCalls.push({
        ...structuredClone(records[0].toolCalls[0]), toolCallId: "failed-call", startEventId: "failed-start",
        toolSucceeded: false, reportedOutcome: "failed", apiResults: [{ index: 0, statusCode: 403, errorCode: "Original session error" }],
    });
    if (includeUnlinked) records.push({ ...fixture("unlinked"), sourceSessionId: null, sourceSessionName: null, projectId: null, project: null });
    let cleanup;
    const errors = [], denied = [];
    let context, before, runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        try {
            await browser?.close(); await runtime?.close();
            if (registered) {
                assert.deepEqual(denied, []); assert.deepEqual(errors, []);
                assert.deepEqual(await loadBoardState(context), before);
            }
        } finally { await cleanup?.(); }
    });
    ({ context } = await privateFixture({ after: callback => { cleanup = callback; } }, records));
    before = await loadBoardState(context);
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const origin = new URL(runtime.url).origin;
    const reads = new Set(["/api/snapshot", "/api/collection/status", "/api/assessment/detail", "/api/assessment/overview",
        "/api/evaluation/automatic/summary", "/api/preview", "/api/cancel-preview"]);
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === origin && (request.method() === "GET" || request.method() === "POST" && reads.has(url.pathname))) return route.continue();
        denied.push(`${request.method()} ${url.pathname}`);
        return route.abort();
    });
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: {
        readText() { throw Error("Clipboard reads prohibited in terminology test."); },
        writeText() { throw Error("Clipboard writes prohibited in terminology test."); },
    } }));
    registered = true;
    return { page, url: runtime.url };
}

test("chat scope preserves recorded text through outcome drilldown, report preview and history gaps", { timeout: 60000 }, async t => {
    const { page, url } = await setup(t);
    const coverage = createCollectionStatus().coverage([{ sessionId: "missing", name: title, eligible: true }],
        [{ sessionId: "missing", errorCode: "ENOENT", error: "Original session error", lastAttemptAt: "2026-10-05T01:00:00Z" }]);
    await page.route(new URL("/api/collection/status", url).href, route => {
        assert.equal(route.request().method(), "POST");
        return route.fulfill({ json: { revision: 1, connected: true, state: "collecting-on-interval", lastCheckedAt: "2026-10-05T01:00:00Z",
            config: { approved: true, enabled: true, appDbPath: "C:\\synthetic\\data.db", sessionRoot: "C:\\synthetic\\session-state", pollSeconds: 5, windowDays: 30 },
            historyCoverage: coverage.summary, historyIssues: coverage.issues, discovery: { counts: { sessions: 3, dispositions: { eligible: 1, archived: 2 } } } } });
    });
    await page.goto(url);
    await expect(page.locator("#pageTitle")).toHaveText("Analyze");
    await expect(page.locator("#activityCount")).toHaveText("4");
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2026-09-30");
    await page.locator("#toFilter").fill("2026-09-30");
    await page.getByRole("button", { name: "Apply dates", exact: true }).click();
    await selectActivityOption(page, "chatFilter", "source-one");
    const region = page.getByRole("region", { name: "Copilot chat analysis", exact: true });
    await expect(region).toContainText("1 request group with 2 Work IQ tool calls");
    for (const [outcome, description] of [["success", "with recorded completion"], ["failure", "needing attention"]]) {
        const link = region.getByRole("link", { name: `View 1 Work IQ tool call ${description} in chat ${title}. Current date, service and request scope.`, exact: true });
        await link.hover(); await expect(page.getByRole("tooltip")).toContainText("this Copilot chat and scope");
        await page.keyboard.press("Escape"); await openAnalyzeFilters(page);
        await link.click();
        await expect(page.locator("#chatFilter")).toHaveValue("source-one");
        await expect(page.locator("#outcomeFilter")).toHaveValues([outcome]);
        await expect(page.locator("#activityCount")).toHaveText("1");
    }
    await closeAnalyzeFilters(page);
    const card = page.locator("#activityList .card-glance-open");
    await expect(card).toHaveCount(1);
    await card.press("Enter");
    const reader = page.locator("#contextSidebar");
    await expect(reader).toBeVisible();
    assert.equal(await reader.locator('[aria-label="Exact recorded prompt text"]').textContent(), original);
    await expect(reader).toContainText("Tool-reported HTTP 403: Original session error");
    await page.goBack();
    await expect(reader).toBeHidden(); await expect(card).toBeFocused();
    await openAnalyzeFilters(page);
    await page.getByRole("button", { name: "Create report for this chat", exact: true }).click();
    const reports = page.getByRole("region", { name: "Reports", exact: true });
    await expect(reports.locator(".report-entry-context")).toContainText(title);
    await expect(reports.getByRole("button", { name: "Activity source: Selected interactions" })).toBeVisible();
    await page.locator("#reportCustomSetup").click();
    await expect(reports.getByRole("radio", { name: /^Mask detected details/ })).toBeChecked();
    await expect(reports.getByRole("radio", { name: "Keep chat details" })).not.toBeChecked();
    const response = page.waitForResponse(r => r.url() === new URL("/api/preview", url).href);
    await reports.getByRole("button", { name: "Prepare preview", exact: true }).click();
    const result = await response;
    assert.equal(result.status(), 200);
    const preview = await result.json();
    assert.equal(preview.promptMode, "masked");
    assert.equal(preview.snapshot.records.length, 1);
    assert.equal(preview.snapshot.records[0].toolCalls.length, 2);
    assert.equal(preview.privacy.reviewerConfirmed, false);
    await reports.getByRole("link", { name: "Back to Analyze", exact: true }).click();
    await expect(page.locator("#chatFilter")).toHaveValue("source-one");
    await navigateMain(page, "settings"); await navigateSettings(page, "connection"); await navigateMain(page, "collection-status");
    await page.locator(".history-reason > summary").click();
    await page.locator(".history-issue > summary").click();
    await expect(page.locator("#collectionIssueLabel")).toHaveText("1 chat with history gaps");
    await expect(page.locator("#collectionIssueCounts")).toContainText("1 unavailable");
    await expect(page.locator(".history-issue-detail")).toContainText("No evidence has been collected for this Copilot chat");
    await expect(page.locator(".history-issue-identity")).toContainText(title);
    await expect(page.locator(".history-issue-identity")).toContainText("Copilot chat without a project");
    await expect(page.locator("#sourceEditor")).toBeHidden();
});

test("Create report for this chat reads as a sidebar action on every palette and state", { timeout: 60000 }, async t => {
    const { page, url } = await setup(t);
    await page.goto(url);
    await selectActivityOption(page, "chatFilter", "source-one");
    await closeAnalyzeFilters(page);
    const action = page.getByRole("button", { name: "Create report for this chat", exact: true });
    await expect(action).toBeVisible();
    const peer = page.locator('nav [data-nav="trends"]');
    const proof = [], paletteIds = ["petrol", "linen", "blue", "field", "midnight", "github", "copilot", "schematic"];
    for (const palette of paletteIds) for (const mode of ["light", "dark"]) {
        await page.evaluate(([p, m]) => Object.assign(document.documentElement.dataset, { evidencePalette: p, evidenceTheme: m }), [palette, mode]);
        for (const state of ["rest", "hover", "pressed", "focus"]) {
            await page.mouse.move(1100, 900);
            if (state === "rest") await action.evaluate(node => node.blur());
            if (state === "hover") await action.hover();
            if (state === "pressed") { await action.hover(); await page.mouse.down(); }
            if (state === "focus") { await action.focus(); await page.keyboard.press("Shift"); }
            const paint = await action.evaluate(measureControlSurface);
            const glyph = await action.evaluate(node => getComputedStyle(node.parentElement.querySelector(".wire-icon")).color);
            const outline = await action.evaluate(node => ({ style: getComputedStyle(node).outlineStyle,
                width: parseFloat(getComputedStyle(node).outlineWidth), color: getComputedStyle(node).outlineColor }));
            if (state === "pressed") { await page.mouse.move(1100, 900); await page.mouse.up(); }
            const label = `${palette}/${mode}/${state}`;
            proof.push({ label, text: contrast(paint.ink, paint.face), glyph: contrast(glyph, paint.face) });
            assert.ok(contrast(paint.ink, paint.face) >= 4.5, `${label}: label ${paint.ink} on ${paint.face}`);
            assert.ok(contrast(glyph, paint.face) >= 3, `${label}: glyph ${glyph} on ${paint.face}`);
            if (state === "rest") {
                const peerInk = await peer.evaluate(node => getComputedStyle(node).color);
                const ink = await action.evaluate(node => getComputedStyle(node).color);
                assert.ok(contrast(ink, paint.face) >= contrast(peerInk, paint.face), `${label}: at least as legible as Trends`);
            }
            if (state === "focus") assert.ok(outline.style !== "none" && outline.width >= 2 && contrast(outline.color, paint.backdrop) >= 3, label);
        }
    }
    assert.equal(proof.length, paletteIds.length * 2 * 4);
});

test("keyboard selection distinguishes duplicate chat names at narrow and enlarged widths", { timeout: 60000 }, async t => {
    const name = `${title} ${"longunbrokentoken".repeat(10)} \u65e5\u672c\u8a9e \u2014 \u00e9vidence`;
    const { page, url } = await setup(t, { name, colliding: true });
    await page.goto(url);
    const chat = page.getByRole("combobox", { name: "Chat", exact: true });
    const list = page.getByRole("listbox", { name: "Chat", exact: true });
    for (const theme of ["light"]) {
        await chooseTheme(page, theme);
        for (const [width, size] of [[1200, 100], [375, 200]]) {
            await page.setViewportSize({ width, height: 950 });
            await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, size);
            await openAnalyzeFilters(page);
            if (!await page.locator("#moreFilters").evaluate(node => node.open)) await page.locator("#moreFilters > summary").click();
            await chat.scrollIntoViewIfNeeded();
            await chat.press("Enter");
            const options = list.getByRole("option").filter({ hasText: name });
            await expect(options).toHaveCount(2);
            const labels = await options.allTextContents();
            assert.equal(new Set(labels).size, 2, "Even colliding eight-character ID suffixes must distinguish chats");
            for (const option of await options.all()) {
                await expect(option).toBeVisible();
                const clipped = await option.locator(".select-option-label").evaluate(node =>
                    node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1);
                assert.equal(clipped, false, `${width}/${size}%/${theme}: full chat name and suffix must wrap`);
            }
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
            await chat.press("Escape");
            await expect(list).toBeHidden(); await expect(chat).toBeFocused();
            await expect(page.locator("#chatFilter")).toHaveValue("all");
            await closeAnalyzeFilters(page);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
    await openAnalyzeFilters(page);
    await chat.scrollIntoViewIfNeeded(); await chat.press("Enter");
    await chat.press("ArrowDown"); await chat.press("ArrowDown");
    await chat.press("Enter");
    await expect(page.locator("#chatFilter")).toHaveValue("source-two-12345678");
    await expect(chat).toBeFocused();
    await closeAnalyzeFilters(page);
    await expect(page.locator("#activityCount")).toHaveText("1");
    await expect(page.locator("#pageProject")).toContainText(name);
    const card = page.locator("#activityList .card-glance-open");
    await card.press("Enter");
    await expect(page.locator("#contextSidebar")).toBeVisible();
    await expect(page.locator('#contextSidebar [data-tool-call-id="test-call-two"]').first()).toBeVisible();
    await page.locator("#closeContextSidebar").click();
    await expect(card).toBeFocused();
    await expect(page.locator("#chatFilter")).toHaveValue("source-two-12345678");
});

test("Close restores the outcome link directly and after visiting the chat from Source", async t => {
    const { page, url } = await setup(t);
    await page.goto(url);
    // The outcome is a plain status on the row; the row's one opener opens the reader on its failed call.
    const row = page.locator("#activityList .request-row").filter({ has: page.locator(".card-glance-outcome .card-outcome", { hasText: /^1 of 2 tool calls failed$/ }) });
    await expect(row).toHaveCount(1);
    const panel = row.getByRole("link", { name: /^Open interaction: .+\. Opens on its failed call$/ });
    const reader = page.locator("#contextSidebar");
    for (const visitChat of [false, true]) {
        await panel.press("Enter");
        await expect(reader).toBeVisible();
        if (visitChat) {
            await reader.getByRole("button", { name: "Interaction details", exact: true }).press("Enter");
            const chat = reader.getByRole("link", { name: `Filter to chat: ${title}`, exact: true });
            await chat.press("Enter");
            await expect(page.locator("#chatFilter")).toHaveValue("source-one");
            await page.goBack();
            await expect(chat).toBeFocused();
        }
        await reader.getByRole("button", { name: "Close interaction", exact: true }).press("Enter");
        await expect(reader).toBeHidden();
        await expect(panel).toBeFocused();
    }
});

test("an unnamed chat can be selected; an interaction without a chat cannot supply a source link", async t => {
    const { page, url } = await setup(t, { includeUnlinked: true });
    await page.goto(url);
    await selectActivityOption(page, "chatFilter", "source-unnamed");
    await expect(page.getByRole("combobox", { name: "Chat", exact: true })).toContainText("Copilot chat name not recorded (Chat ...-unnamed)");
    await expect(page.locator("#activityCount")).toHaveText("1");
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2026-10-01");
    await page.locator("#toFilter").fill("2026-10-01");
    await page.getByRole("button", { name: "Apply dates", exact: true }).click();
    await closeAnalyzeFilters(page);
    await expect(page.locator("#activityCount")).toHaveText("0");
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(0);
    await page.goto(url + "#request?request=unlinked");
    const reader = page.locator("#contextSidebar");
    await expect(reader).toContainText("Chat identity was not retained; surrounding groups cannot be linked.");
    await reader.getByRole("button", { name: "Interaction details", exact: true }).click();
    for (const field of ["Chat", "Project"]) {
        const label = reader.getByText(field, { exact: true }).filter({ visible: true }).last();
        await expect(label.locator("..").locator("dd")).toHaveText("Not recorded");
    }
    await expect(reader.getByRole("link", { name: /chat/i })).toHaveCount(0);
});
