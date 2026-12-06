import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { privateFixture, fixture, navigateMain, navigateSettings, selectActivityOption } from "../support/helpers.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { reportContents, chooseReportScope, chooseLandingReportDates, prepareLandingReport } from "../reports/report-journey-helpers.mjs";

test("anonymous local records are qualified in deletion preview, not presented as verified distinct tool calls", { timeout: 15000 }, async t => {
    const record = fixture("anonymous-preview");
    record.toolCalls = [{ tool: "unknown", startedAt: "2026-10-01T00:00:00.000Z", requestArgs: { method: "GET", path: "/synthetic" } }];
    const { context } = await privateFixture(t, [record]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await page.locator("#workspace[aria-busy=false]").waitFor();
    await openSettings(page);
    await previewAll(page);
    assert.match(await page.locator("#deleteBreakdown").innerText(), /1 local record without a source identifier/);
    assert.match(await page.locator("#deleteBreakdown").innerText(), /not verified distinct invocations/);
    assert.doesNotMatch(await page.locator("#deleteBreakdown").innerText(), /1 tool call/);
    await page.keyboard.press("Escape");
    assert.equal((await loadBoardState(context)).deletion, undefined);
});

test("deletion preview groups digits and makes every counted noun agree with its count", { timeout: 15000 }, async t => {
    const { context } = await privateFixture(t, [fixture("counted-preview")]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, locale: "en-US", reducedMotion: "reduce" });
    // Counts the real store showed, on top of this preview's own receipt.
    const counts = { records: 1137, requestGroups: 359, toolCalls: 837, graphRecords: 295, diagnostics: 2, other: 0,
        anonymousRecords: 3, anonymousToolCalls: 3, anonymousGraphRecords: 0, anonymousDiagnostics: 0,
        partialGroups: 1, retainedOnly: 1, undatedPreserved: 2, localCopies: 2913, savedReports: 1, savedComparisons: 2 };
    await page.route("**/api/deletion/preview", async route => {
        const response = await route.fetch(), body = await response.json();
        await route.fulfill({ response, json: { ...body, counts: { ...body.counts, ...counts },
            linkedInsights: { interactions: 1, capturedItems: 1, feedbackRevisions: 1200 } } });
    });
    await page.goto(runtime.url);
    await page.locator("#workspace[aria-busy=false]").waitFor();
    await openSettings(page);
    await previewAll(page);
    const text = id => page.locator(id).innerText();
    assert.equal(await text("#deleteSummary"), "All collected activity: 1,137 records across 359 current request groups.");
    assert.equal(await text("#deleteBreakdown"), "834 tool calls; 295 Graph records; 2 HTTP diagnostics; 3 local records without a source identifier."
        + " Unidentified local copies are matched by their retained start/request fingerprint, not verified distinct invocations."
        + " Ambiguous repeated occurrences cannot be deleted by this flow. 1 request group keeps its out-of-range records."
        + " 1 record exists only in retained local copies. 2 unknown-time records are preserved.");
    assert.equal(await text("#deleteCopies"), "2,913 supporting local files will be cleaned. 1 saved report stays available and retains its previous copies."
        + " 2 saved comparisons also keep their frozen copies.");
    assert.equal(await text("#deleteLinkedInsights"), "Dependent local data for 1 interaction will be cleared or recomputed.");
    assert.equal(await page.locator("#deleteLinkedDetails").textContent(),
        "Linked cleanup: 1 captured item and 1,200 historical annotation revisions. These are not additional source records.");
    assert.equal(await text("#deleteConfirm"), "Delete 1,137 records");
    await page.keyboard.press("Escape");
    assert.equal((await loadBoardState(context)).evidence.length, 1);
});

async function setup(t, { frontend, savedReport = false, timezoneId = "UTC" } = {}) {
    const first = fixture("earlier"), second = fixture("later");
    first.toolCalls[0].startedAt = "2026-09-29T12:00:00Z";
    second.toolCalls[0].startedAt = "2026-09-30T12:00:00Z";
    const { context } = await privateFixture(t, [first, second]);
    const exports = createExportController(context);
    if (savedReport) {
        const state = await loadBoardState(context);
        const preview = await exports.preview("preserved-deletion-report", undefined, {
            saveMode: "local", promptMode: "masked", formats: ["json"],
        }, { kind: "all", revision: state.revision });
        await exports.confirm("preserved-deletion-report", preview.previewId, true, preview.snapshot.timeContext,
            { localSave: { ...preview.localSaveRequest, keepChatDetailsConfirmed: false } });
    }
    const saved = (await loadBoardState(context)).exports;
    const savedFiles = await Promise.all(saved.flatMap(bundle => Object.values(bundle.files))
        .map(async file => [file, await readFile(file)]));
    const errors = [];
    let runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); if (registered) { assert.deepEqual(errors, []); } });
    runtime = await startServer(context, exports, { port: 0, frontend, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, timezoneId, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    registered = true;
    await page.goto(runtime.url);
    await page.locator("#workspace[aria-busy=false]").waitFor();
    return { page, context, runtime, browser, async preservedSaved() {
        assert.deepEqual((await loadBoardState(context)).exports, saved);
        for (const [file, bytes] of savedFiles) assert.deepEqual(await readFile(file), bytes);
    } };
}
async function openSettings(page) {
    await navigateMain(page, "settings");
    await navigateSettings(page, "data");
    await page.locator("#deleteActivity").click();
}
async function previewAll(page) {
    await page.locator("#deleteAll").check();
    await page.locator("#deletePreview").click();
    await page.locator("#deleteConfirmation").waitFor({ state: "visible" });
}
async function prepareCurrentReport(page) {
    await navigateMain(page, "reports");
    await chooseLandingReportDates(page, "Custom dates");
    await page.locator("#reportDatefrom").fill("2026-09-29");
    await page.locator("#reportDateto").fill("2026-09-30");
    await page.locator("#reportCustomDates").getByRole("button", { name: "Apply dates", exact: true }).click();
    const preparing = page.waitForResponse(response => response.url().endsWith("/api/preview"));
    await prepareLandingReport(page, "all");
    assert.equal((await (await preparing).json()).records.length, 2);
}

test("native all/range confirmation, safe focus, Escape/cancel, invalid/empty, and exact committed counts", { timeout: 45000 }, async t => {
    const { page, context } = await setup(t, { timezoneId: "America/Los_Angeles" });
    const before = await loadBoardState(context);
    await openSettings(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), "deleteCancel");
    assert.equal(await page.locator("#deleteRange").isChecked(), true);
    assert.equal(await page.locator("#deleteFrom").inputValue(), "");
    await expect(page.locator("#deletePreview")).toBeDisabled();
    const deletionRequests=[];
    page.on("request",r=>{if(r.url().includes("/api/deletion/"))deletionRequests.push(r.url());});
    await page.locator("#deleteFrom").fill("2098-01-02"); await page.locator("#deleteTo").fill("2098-01-02");
    await expect(page.locator("#deleteCalendarStatus")).toContainText("today or an earlier date");
    await expect(page.locator("#deletePreview")).toBeDisabled();
    assert.deepEqual(deletionRequests,[]);
    assert.equal(await page.locator("#deleteConfirm").isEnabled(), false);
    await previewAll(page);
    assert.equal(await page.locator("#deleteConfirm").innerText(), "Delete 2 records");
    assert.equal(await page.evaluate(() => document.activeElement.id), "deleteCancel");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "deleteActivity");
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    await page.locator("#deleteActivity").click();
    await previewAll(page);
    await page.locator("#deleteChangeScope").click();
    await page.locator("#deleteRange").check();
    assert.equal(await page.locator("#deleteConfirm").isEnabled(), false);
    await page.locator("#deleteFrom").fill("2026-09-30");
    await page.locator("#deleteTo").fill("2026-09-30");
    await page.locator("#deletePreview").click();
    await page.locator("#deleteConfirmation").waitFor({ state: "visible" });
    assert.equal(await page.locator("#deleteConfirm").innerText(), "Delete 1 record");
    // The range reads as dates and a named time zone; the exact zone ID stays in Deletion details.
    await expect(page.locator("#deleteSummary")).toHaveText("Sep 30, 2026 (Los Angeles time): 1 record across 1 current request group.");
    await expect(page.locator("#deleteZone")).toContainText("Time zone: Los Angeles time (America/Los_Angeles).");
    await page.locator("#deleteConfirm").click();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    assert.deepEqual((await loadBoardState(context)).evidence.map(row => row.scenarioId), ["earlier"]);
    await page.locator("#deleteCancel").click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "deleteActivity");
    await page.locator("#deleteActivity").click();
    await previewAll(page);
    await page.locator("#deleteConfirm").click();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    assert.deepEqual((await loadBoardState(context)).evidence, []);
    await page.locator("#deleteCancel").click();
    await page.locator("#deleteActivity").click();
    await page.locator("#deleteAll").check();
    await page.locator("#deletePreview").click();
    await page.waitForFunction(() => document.querySelector("#deleteStatus").textContent.includes("Nothing to delete"));
    assert.equal(await page.locator("#deleteConfirm").isEnabled(), false);
});

test("another panel scrubs held prepared report copies at accepted activity deletion", { timeout: 30000 }, async t => {
    const { page, browser, context, runtime } = await setup(t, { frontend: "react" });
    const second = await browser.newPage({ viewport: { width: 1200, height: 1000 }, timezoneId: "UTC" });
    await second.goto(runtime.url);
    await second.locator("#workspace[aria-busy=false]").waitFor();
    await prepareCurrentReport(second);
    await selectActivityOption(second, "preparedReportView", "text");
    await second.locator(".prompt-comparison").first().waitFor();
    await second.getByText("Edit or omit this report copy", { exact: true }).click();
    await second.locator(".prompt-comparison textarea").fill("SYNTHETIC_PRIVATE_UNSAVED_COPY");
    const held = await second.evaluate(() => {
        const root = document.querySelector("#reportReviewBody");
        window.heldReportText = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) heldReportText.push(walker.currentNode);
        window.heldReportAttributes = [...root.querySelectorAll("*")].flatMap(node => [...node.attributes])
            .filter(attribute => /^(data-|href$|srcdoc$|title$|aria-label$)/.test(attribute.name));
        window.heldReportField = root.querySelector(".prompt-comparison textarea");
        window.heldReportApply = root.querySelector(".report-copy-controls button");
        const replace = root.replaceChildren;
        root.replaceChildren = function (...children) {
            if (this.childElementCount && !children.length) window.reportBeforeDetach = {
                privateText: heldReportText.filter(node => node.data.includes("SYNTHETIC_PRIVATE")).length,
                privateField: Number(Boolean(heldReportField.value)),
            };
            return replace.apply(this, children);
        };
        return { text: heldReportText.filter(node => node.data.includes("SYNTHETIC_PRIVATE")).length,
            attributes: heldReportAttributes.length };
    });
    assert.ok(held.text >= 2, "Retain both original and masked report-copy Text objects, including the hidden original.");
    const proofs = process.env.WIRE_DELETION_PROOFS;
    if (proofs) { await mkdir(proofs, { recursive: true }); await second.screenshot({ path: path.join(proofs, "prepared-before-deletion.png") }); }
    await openSettings(page);
    await previewAll(page);
    const confirming = page.waitForResponse(response => response.url().endsWith("/api/deletion/confirm"));
    await page.locator("#deleteConfirm").click();
    const receipt = await (await confirming).json();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    await second.bringToFront();
    await second.waitForFunction(() => !document.querySelector("#reportReviewBody").childElementCount);
    assert.equal(await second.locator("[name=reportScope]:checked").inputValue(), "selected");
    await expect(second.locator("#previewSelectionSummary")).toHaveText("No interactions included");
    const retired = await second.evaluate(() => ({
        privateText: heldReportText.filter(node => node.data.includes("SYNTHETIC_PRIVATE")).length,
        privateAttributes: heldReportAttributes.filter(attribute => /SYNTHETIC_PRIVATE|email@example/.test(attribute.value)).length,
        privateField: Number(Boolean(heldReportField.value || heldReportField.defaultValue)),
    }));
    const beforeDetach = await second.evaluate(() => reportBeforeDetach);
    if (proofs) {
        await second.screenshot({ path: path.join(proofs, "prepared-after-deletion.png") });
        await writeFile(path.join(proofs, "held-copy-retirement.json"), JSON.stringify({
            held, retired, beforeDetach,
            receipt: { operationId: receipt.operationId, kind: receipt.kind, phase: receipt.phase,
                records: receipt.counts.records, savedReports: receipt.counts.savedReports },
            visibleReportCleared: true, selectedInteractions: 0,
        }, null, 2));
    }
    assert.deepEqual(retired, { privateText: 0, privateAttributes: 0, privateField: 0 });
    assert.deepEqual(beforeDetach, { privateText: 0, privateField: 0 });
    const callbacks = [];
    second.on("request", request => { if (/\/api\/(?:preview|export)$/.test(request.url())) callbacks.push(request.url()); });
    await second.evaluate(() => heldReportApply.click());
    await second.waitForTimeout(450); // Beyond the report-copy update debounce, not just the next paint.
    assert.deepEqual(callbacks, []);
    assert.equal((await loadBoardState(context)).evidence.length, 0);
    assert.equal((await loadBoardState(context)).exports.length, 0);
    await second.close();
});

for (const mode of ["report", "html", "source"]) test(`activity deletion retires held ${mode} payloads and stale actions, not saved files`, { timeout: 30000 }, async t => {
    const app = await setup(t, { frontend: "react", savedReport: true }), { page, browser, runtime, context } = app;
    await prepareCurrentReport(page);
    if (mode === "report") {
        const frame = page.frameLocator(".report-contained-frame");
        await frame.locator(".wire-reading-interaction>summary").first().click();
        await frame.locator(".wire-example-editor summary").first().click();
        await frame.getByLabel("Your note", { exact: true }).first().fill("SYNTHETIC_PRIVATE_UNSAVED_NOTE");
    } else {
        await selectActivityOption(page, "preparedReportView", "product-report.html");
        if (mode === "source") await page.locator("#reportFileInspection").getByRole("button", { name: "Source", exact: true }).click();
        else await expect(page.frameLocator("#reportFileInspection iframe").locator("h1")).toBeVisible();
    }
    const retained = await page.evaluate(() => {
        const root = document.querySelector("#reportReviewBody");
        const frame = root.querySelector(".report-contained-frame");
        const nodes = [...root.querySelectorAll("*"), ...frame.contentDocument.querySelectorAll("*")];
        window.heldPreparedTexts = nodes.flatMap(node => [...node.childNodes].filter(child => child.nodeType === Node.TEXT_NODE));
        window.heldPreparedAttrs = nodes.flatMap(node => [...node.attributes])
            .filter(attribute => /^(data-|href$|srcdoc$|title$|aria-label$)/.test(attribute.name));
        window.heldPreparedFields = nodes.filter(node => node.matches("input,textarea"));
        window.heldPreparedSave = document.querySelector("#reportSaveActions button");
        window.heldPreparedEdit = frame.contentDocument.querySelector(".wire-example-editor button");
        return { text: heldPreparedTexts.filter(node => node.data.includes("SYNTHETIC_PRIVATE")).length,
            attributes: heldPreparedAttrs.filter(node => node.value.includes("SYNTHETIC_PRIVATE")).length };
    });
    assert.ok(retained.text + retained.attributes > 0);
    const controller = mode === "report" ? page : await browser.newPage();
    if (controller !== page) { await controller.goto(runtime.url); await controller.locator("#workspace[aria-busy=false]").waitFor(); }
    await openSettings(controller); await previewAll(controller);
    await controller.locator("#deleteCancel").click();
    assert.equal(await page.evaluate(() => heldPreparedTexts.some(node => node.data.includes("SYNTHETIC_PRIVATE"))
        || heldPreparedAttrs.some(node => node.value.includes("SYNTHETIC_PRIVATE"))), true, "Cancel is not retirement.");
    assert.equal((await loadBoardState(context)).evidence.length, 2, "Cancel does not delete retained activity.");
    await app.preservedSaved();
    await openSettings(controller); await previewAll(controller);
    const committed = controller.waitForResponse(response => response.url().endsWith("/api/deletion/confirm"));
    await controller.locator("#deleteConfirm").click();
    assert.equal((await committed).status(), 200);
    await page.bringToFront();
    await page.waitForFunction(() => !document.querySelector("#reportReviewBody").childElementCount);
    assert.deepEqual(await page.evaluate(() => ({
        text: heldPreparedTexts.filter(node => node.data.includes("SYNTHETIC_PRIVATE")).length,
        attributes: heldPreparedAttrs.filter(node => node.value !== "").length,
        fields: heldPreparedFields.filter(node => node.value || node.defaultValue).length,
    })), { text: 0, attributes: 0, fields: 0 });
    const writes = [];
    page.on("request", request => { if (/\/api\/(?:export|preview)$/.test(request.url())) writes.push(request.url()); });
    await page.evaluate(() => { heldPreparedEdit?.click(); heldPreparedSave.click(); });
    await page.waitForTimeout(450);
    assert.deepEqual(writes, [], "Detached editor and Save controls cannot republish or write deleted data.");
    assert.equal((await loadBoardState(context)).evidence.length, 0);
    await app.preservedSaved();
    await controller.locator("#deleteCancel").click();
    await navigateMain(page, "reports");
    await page.locator(".saved-report-name").first().click();
    await expect(page.frameLocator("#savedReportReader iframe").locator("body")).toContainText("SYNTHETIC_PRIVATE_PROMPT");
    await app.preservedSaved();
});

test("activity deletion retires an in-flight prepared response before it can republish copies", { timeout: 30000 }, async t => {
    const { page, browser, runtime, context } = await setup(t, { frontend: "react" });
    const controller = await browser.newPage();
    await controller.goto(runtime.url); await controller.locator("#workspace[aria-busy=false]").waitFor();
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route("**/api/preview", async route => {
        const response = await route.fetch(); entered.resolve(); await release.promise; await route.fulfill({ response });
    }, { times: 1 });
    const preparing = prepareCurrentReport(page);
    await entered.promise;
    await openSettings(controller); await previewAll(controller); await controller.locator("#deleteConfirm").click();
    await controller.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    await page.bringToFront();
    await expect(page.locator("#previewSelectionSummary")).toHaveText("No interactions included");
    release.resolve(); await preparing;
    await expect(page.locator("#reportReviewBody")).toBeEmpty();
    await expect(page.getByRole("button", { name: "Save report", exact: true })).toBeHidden();
    assert.equal((await loadBoardState(context)).exports.length, 0);
});

test("lost mutation response and stale preview use read-only recovery, never automatic confirmation replay", { timeout: 30000 }, async t => {
    const { page, context } = await setup(t);
    const operations = [];
    page.on("request", request => {
        const endpoint = new URL(request.url()).pathname;
        if (["/api/deletion/confirm", "/api/deletion/status"].includes(endpoint)) operations.push([endpoint, request.postDataJSON().operationId]);
    });
    const offered = async () => {
        const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/deletion/preview")), previewAll(page)]);
        assert.ok(response.ok());
        const { operationId } = await response.json();
        assert.ok(operationId);
        return operationId;
    };
    await openSettings(page);
    const stale = await offered();
    await replaceEvidence(context, (records, importCoverage) => ({ records: [...records, fixture("concurrent")], importCoverage }));
    await page.locator("#deleteConfirm").click();
    await page.locator("#deleteCheck").waitFor({ state: "visible" });
    assert.equal((await loadBoardState(context)).evidence.length, 3);
    await page.locator("#deleteCheck").click();
    await page.waitForFunction(() => document.querySelector("#deleteStatus").textContent.includes("No committed deletion"));
    const committed = await offered();
    let commits = 0;
    await page.route("**/api/deletion/confirm", async route => {
        commits++;
        await route.fetch();
        await route.abort("failed");
    });

    await page.locator("#deleteConfirm").click();
    await page.locator("#deleteCheck").waitFor({ state: "visible" });
    await page.locator("#deleteCheck").click();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    assert.equal(commits, 1);
    assert.notEqual(committed, stale);
    assert.deepEqual(operations, [
        ["/api/deletion/confirm", stale], ["/api/deletion/status", stale],
        ["/api/deletion/confirm", committed], ["/api/deletion/status", committed],
    ]);
    assert.deepEqual((await loadBoardState(context)).evidence, []);
});

test("pending confirmation is visible, cannot be duplicated or dismissed, and blocks background controls", { timeout: 20000 }, async t => {
    const { page, context } = await setup(t);
    await openSettings(page);
    await previewAll(page);
    let release, commits = 0;
    const gate = new Promise(resolve => { release = resolve; });
    t.after(() => release());
    await page.route("**/api/deletion/confirm", async route => { commits++; await gate; await route.continue(); });
    await page.locator("#deleteConfirm").click();
    await page.waitForFunction(() => document.querySelector("#deleteConfirm").getAttribute("aria-busy") === "true");
    assert.equal(await page.locator("#deleteCancel").isEnabled(), false);
    assert.equal(await page.locator("#deleteChangeScope").isEnabled(), false);
    assert.match(await page.locator("#deleteStatus").textContent(), /Deleting the confirmed records/);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#deleteDialog").evaluate(node => node.matches(":modal")), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), "deleteStatus");
    assert.equal((await loadBoardState(context)).evidence.length, 2);
    assert.equal(commits, 1);
    release();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    assert.equal(commits, 1);
});

test("a source choice previews and deletes only that source's records, with the app and Windows sharing the same session ID kept", { timeout: 30000 }, async t => {
    const raw = "00000000-0000-4000-8000-0000000000bb";
    const records = ["app", "cli-windows", "cli-wsl"].map(origin => {
        const record = fixture(`${origin}-record`);
        record.sourceSessionId = origin === "app" ? raw : `${origin}.${raw}`;
        if (origin !== "app") record.sourceOrigin = origin;
        record.toolCalls[0].startedAt = "2026-09-30T12:00:00Z";
        return record;
    });
    const { context } = await privateFixture(t, records);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, timezoneId: "UTC", reducedMotion: "reduce" });
    await page.goto(runtime.url);
    await page.locator("#workspace[aria-busy=false]").waitFor();
    await openSettings(page);
    const sources = page.locator("#deleteSources");
    await expect(sources).toBeVisible();
    await expect(sources.getByRole("checkbox")).toHaveCount(4);
    await sources.getByRole("checkbox", { name: "GitHub Copilot app" }).uncheck();
    await sources.getByRole("checkbox", { name: "GitHub Copilot CLI (Windows)" }).uncheck();
    assert.equal(await page.locator("#deleteSourcesAll").evaluate(box => box.indeterminate), true);
    await previewAll(page);
    await expect(page.locator("#deleteTitle")).toHaveText("Delete activity from these sources?");
    assert.equal(await page.locator("#deleteConfirm").innerText(), "Delete 1 record");
    await page.locator("#deleteConfirm").click();
    await page.waitForFunction(() => document.querySelector("#deleteTitle").textContent === "Collected activity deleted");
    assert.deepEqual((await loadBoardState(context)).evidence.map(row => row.sourceSessionId).sort(), [raw, `cli-windows.${raw}`].sort());
});