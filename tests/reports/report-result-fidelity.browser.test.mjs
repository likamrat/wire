import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { fixture, privateFixture, selectActivityOption } from "../support/helpers.mjs";
import { selectReportFocus, clickReportOption, prepareLandingReport, prepareReportPreview, openReportSettings, closeReportSettings, chooseLandingReportDates } from "./report-journey-helpers.mjs";
import { openDatePicker } from "../analyze/analytics-date-picker.mjs";

function record(flag) {
    const value = fixture("result-browser");
    value.toolCalls[0].resultEvidence = { version: 1, source: "sdk-result", applicationError: flag,
        statusCode: null, resultCount: null, contentStatus: "body-excluded",
        ...(flag ? { diagnostic: { version: 1, source: "mcp-result-text", status: "recorded",
            message: "Required scope [Tasks.ReadWrite] is missing." } } : {}) };
    return value;
}

test("recorded error text is an independent masked report copy, not chat disclosure or an edit to the source", async t => {
    const source = record(true);
    source.capturedAt = source.toolCalls[0].startedAt = new Date().toISOString();
    const { context } = await privateFixture(t, [source]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(new URL("/reports", runtime.url).href);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await selectReportFocus(page, "all");
    await page.locator('[name=promptMode][value=none]').check();
    await page.getByRole("button", { name: /^Formats:/ }).click();
    await page.locator("#formatOptions input[value=json]").check();
    await page.keyboard.press("Escape");
    const rebuild = async act => {
        const [response] = await Promise.all([page.waitForResponse("**/api/preview"), act()]);
        const preview = await response.json();
        assert.ok(response.ok(), preview.error);
        await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "ready");
        return preview;
    };
    const initial = await rebuild(() => page.locator("#prepareReportPreview").click());
    assert.doesNotMatch(initial.previewHtml, /Required scope \[Tasks\.ReadWrite\] is missing/);
    await clickReportOption(page, "Change what's included");
    const withText = await rebuild(() => page.locator("#reportResultText").check());
    assert.equal(withText.snapshot.resultFacts.calls[0].observations[0].applicationError, true);
    await page.locator("#reportIncludeOptions").getByRole("button", { name: "Done" }).click();
    await selectActivityOption(page, "preparedReportView", "text");
    const copy = page.locator(".prompt-comparison").filter({ hasText: "Required scope" });
    while (!await copy.count()) await page.getByRole("button", { name: "Next report copies", exact: true }).click();
    await copy.getByText("Edit or omit this report copy", { exact: true }).click();
    await copy.locator("textarea").fill("Retained scope diagnostic for reviewer@example.invalid.");
    const edited = await rebuild(() => copy.getByRole("button", { name: "Update report copy" }).click());
    assert.equal(edited.snapshot.resultText.copies[0].representation, "edited-copy");
    assert.deepEqual(edited.snapshot.reportPopulation, initial.snapshot.reportPopulation);
    assert.doesNotMatch(edited.previewHtml, /reviewer@example\.invalid/);
    assert.match(edited.previewHtml, /Retained scope diagnostic/);
    assert.equal((await loadBoardState(context)).exports.length, 0);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    const state = await loadBoardState(context), [saved] = state.exports;
    assert.deepEqual(JSON.parse(await readFile(saved.files["product-report.json"], "utf8")).resultText, edited.snapshot.resultText);
    assert.equal(state.evidence[0].toolCalls[0].resultEvidence.diagnostic.message, source.toolCalls[0].resultEvidence.diagnostic.message);
});

test("normal live-period selection carries the independent result change into reviewed report Save", { timeout: 90000 }, async t => {
    const records = [false, true].map((flag, index) => {
        const value = record(flag);
        value.scenarioId += index;
        value.toolCalls[0].toolCallId += index;
        value.toolCalls[0].startEventId += index;
        value.toolCalls[0].startedAt = `2026-10-0${index + 1}T12:00:00.000Z`;
        return value;
    });
    const { context } = await privateFixture(t, records);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, frontend: "react", collector: { timers: false } });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 980 }, timezoneId: "UTC", reducedMotion: "reduce" });
    page.setDefaultTimeout(12000);
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url + "#analyze?scope=all");
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await page.locator("#comparePeriods").click();
    await openDatePicker(page, "compare", "Custom dates");
    for (const [label, value] of [["Period A from", "2026-10-01"], ["Period A to", "2026-10-01"],
        ["Period B from", "2026-10-02"], ["Period B to", "2026-10-02"]]) await page.getByLabel(label, { exact: true }).fill(value);
    const pending = page.waitForResponse(response => response.url().endsWith("/api/period-comparison"));
    await page.locator("#applyPeriodComparison").click();
    const response = await pending, live = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(live));
    assert.equal(live.resultComparison.groups[0].applicationErrorDelta, 100);
    await page.getByRole("button", { name: "View numbers", exact: true }).click();
    const groups = page.getByRole("table", { name: "Recorded application/API errors" });
    for (const [index, count] of [[1, "0"], [2, "1"]]) {
        const row = groups.getByRole("row").nth(index);
        for (const label of ["Calls with errors in results", "Calls with a recorded error of any kind"])
            await expect(row.locator(`[data-label="${label}"]`)).toHaveText(count);
        await expect(row.locator('[data-label="Selected calls"]')).toHaveText("1");
    }
    await page.keyboard.press("Escape");
    await page.locator("#createPeriodReport").click();
    await expect(page.locator("#reportDeskDates")).toBeHidden();
    await clickReportOption(page, /^Report text:/);
    await page.locator('[name=promptMode][value=none]').check();
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await clickReportOption(page, "Change what's included");
    const responseWithErrors = page.waitForResponse(value => value.url().endsWith("/api/preview") && value.request().postDataJSON().options.resultText);
    await page.locator("#reportResultText").check();
    const prepared = await (await responseWithErrors).json();
    assert.deepEqual(prepared.snapshot.periodComparison.resultComparison, live.resultComparison);
    assert.equal(prepared.snapshot.resultFacts, undefined);
    await page.locator("#reportIncludeOptions").getByRole("button", { name: "Done", exact: true }).click();
    assert.equal((await loadBoardState(context)).exports.length, 0);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await page.locator("#reportsView[data-report-phase=saved]").waitFor();
    assert.equal((await loadBoardState(context)).exports.length, 1);
    assert.deepEqual(errors, []);
});

test("the same failure reads the same from Reports and from a draft, and what a person hides or leaves out holds through Save", { timeout: 90000 }, async t => {
    const id = "11111111-2222-4333-8444-555555555555", source = fixture("denied"), call = source.toolCalls[0], now = new Date().toISOString();
    source.capturedAt = source.userPrompt.sourceTimestamp = now; source.userPrompt.text = "Open the Falcon plan for Nadia Brook.";
    source.followUpPrompts = [{ text: "CANARY keep this out", status: "full", provenance: "human-authored", sourceEventId: "canary", sourceTimestamp: now }];
    Object.assign(call, { startedAt: now, toolSucceeded: false, reportedOutcome: "failed", requestIds: { version: 1, call: [id], error: [], entries: [] },
        requestArgs: { entityUrls: ["/me/drive/root:/Falcon/plan.docx:/content"] }, requestedApiPath: "/me/drive/root:/Falcon/plan.docx:/content",
        apiResults: [{ index: 0, statusCode: 200, evidenceLevel: "intermediary-reported", errorCode: null, errorDiagnostic: { version: 1, source: "result-error", status: "recorded", statusCode: 409, message: "The entry changed." } }],
        resultEvidence: { version: 1, source: "sdk-result", applicationError: true, statusCode: 403, resultCount: null, contentStatus: "body-excluded",
            diagnostic: { version: 1, source: "result-error", status: "recorded", code: "accessDenied", message: "Access denied to the Falcon plan for Nadia Brook." } } });
    const { context } = await privateFixture(t, [source]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ reducedMotion: "reduce" }), notices = page.locator("#reportNotices"), saves = [];
    page.on("request", request => { if (request.url().endsWith("/api/export")) saves.push(request.url()); });
    const open = async route => { await page.goto(new URL(route, runtime.url).href); await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false"); };
    const prepare = async act => {
        const [response] = await Promise.all([page.waitForResponse("**/api/preview"), act()]), preview = await response.json();
        assert.ok(response.ok(), preview.error);
        await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "ready");
        return preview;
    };
    const text = preview => Object.values(preview.files).filter(file => typeof file === "string").join("\n");

    await open("/");
    await page.locator("#activityList .card-glance-open").first().press("Enter");
    await page.locator("#contextSidebar .report-draft-trigger").click();
    const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
    await picker.getByRole("button", { name: "New draft" }).click();
    await picker.locator("input").last().fill("Denied document");
    await picker.locator("input").last().press("Enter");
    await expect.poll(async () => Object.keys((await loadBoardState(context)).reportDrafts ?? (await loadBoardState(context)).namedReportDrafts ?? {}).length).toBeGreaterThan(0);
    await open("/reports");
    await page.locator("[data-report-draft]").filter({ hasText: "Denied document" }).click();
    // Error messages start on only for Errors & failures. Elsewhere the page says so beside Save, and adding them never saves.
    const quiet = await prepare(() => prepareReportPreview(page));
    assert.doesNotMatch(text(quiet), /Access denied to/);
    await expect(notices).toContainText("Error messages are off for 1 failed call.");
    const drafted = await prepare(() => notices.getByRole("button", { name: "Add masked error messages" }).click());
    await expect(notices).toBeHidden(); assert.equal(saves.length, 0);
    await open("/reports");
    const reported = await prepare(() => prepareLandingReport(page, "errors"));
    assert.deepEqual(drafted.snapshot.failedCalls, reported.snapshot.failedCalls);
    assert.match(text(reported), new RegExp(id)); assert.match(text(reported), /CANARY/);
    await expect(page.frameLocator("iframe[title='Prepared report']").locator("#failed-calls")).toContainText("Access denied to the Falcon plan");

    const leaveOut = async () => {
        await selectActivityOption(page, "preparedReportView", "text");
        const copy = page.locator(".prompt-comparison").filter({ hasText: "CANARY" });
        while (!await copy.count()) await page.getByRole("button", { name: "Next report copies", exact: true }).click();
        await copy.getByText("Edit or omit this report copy", { exact: true }).click();
        await copy.getByRole("checkbox").check();
        assert.doesNotMatch(text(await prepare(() => copy.getByRole("button", { name: "Update report copy" }).click())), /CANARY/);
    };
    await leaveOut();
    assert.doesNotMatch(text(await prepare(() => chooseLandingReportDates(page, "Last 14 days"))), /CANARY/);
    await closeReportSettings(page);
    await page.getByText("Back to Reports").first().click();
    assert.doesNotMatch(text(await prepare(() => prepareLandingReport(page, "all"))), /CANARY/);
    // A draft keeps its own choices when it's opened again.
    await page.getByText("Back to Reports").first().click();
    const drafts = page.locator("[data-report-draft]").filter({ hasText: "Denied document" }), change = page.getByRole("button", { name: "Switch draft" });
    await drafts.click(); await change.click();
    assert.match(text(await prepare(() => prepareReportPreview(page))), /CANARY/, "Another report's choice doesn't apply here");
    await leaveOut();
    await page.getByText("Back to Reports").first().click();
    await selectActivityOption(page, "namedReportDraft", ""); await change.click();
    await drafts.click();
    assert.doesNotMatch(text(await prepare(() => prepareReportPreview(page))), /CANARY/);

    await openReportSettings(page);
    await page.locator("#reportPrivacyChoice").click();
    await page.locator("#additionalMasking summary").click();
    const hidden = await prepare(() => page.locator("#manualTerms").fill("Falcon\nNadia Brook\nworkiq-fetch"));
    assert.doesNotMatch(text(hidden), /Falcon|Nadia Brook/);
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await closeReportSettings(page);
    assert.doesNotMatch(hidden.files["product-report.html"], /workiq-fetch/);
    await expect(notices).toContainText("“workiq-fetch” is part of the tool name workiq-fetch. WIRE left it out of the HTML. The manifest file (coverage-and-redaction-manifest.json) still has it");

    await openReportSettings(page);
    await page.locator("#reportPrivacyChoice").click();
    await prepare(() => page.locator("[name=promptMode][value=original]").check());
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await closeReportSettings(page);
    await page.locator("#reportSaveActions").getByRole("button", { name: "Save report" }).click();
    const saved = page.waitForResponse("**/api/export"), response = page.waitForResponse("**/api/preview");
    await page.getByRole("button", { name: "Mask detected details and save" }).click();
    const preview = await (await response).json();
    assert.equal(preview.nothingAdded, true);
    assert.ok((await saved).ok());
    const entry = (await loadBoardState(context)).exports[0];
    assert.equal(saves.length, 1);
    for (const [name, file] of Object.entries(entry.files)) {
        const bytes = await readFile(file, "utf8");
        assert.doesNotMatch(bytes, /Falcon|Nadia Brook|CANARY/, name);
        if (!name.startsWith("coverage")) { assert.equal(bytes, preview.files[name], name); continue; }
        const [before, after] = [preview.files[name], bytes].map(value => ({ ...JSON.parse(value), privacyReview: null }));
        assert.deepEqual(after, before, "Only the Save confirmation is added");
    }
    // Brief's first view shows the entry whose statuses disagree, not only the call.
    await page.getByRole("button", { name: "Open saved report", exact: true }).click();
    await expect(page.getByRole("article", { name: "Report brief" }).locator("h3", { hasText: "Returned entry 1" }).locator("+ dl")).toContainText("Returned status: 200; Its error: 409");
});
