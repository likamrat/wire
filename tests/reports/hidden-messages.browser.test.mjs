import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { navigateMain, openAnalyzeFilters, selectActivityOption } from "../support/helpers.mjs";
import { clickReportOption, closeReportSettings, openReportSettings, reportDrawerSettled, selectReportFocus } from "./report-journey-helpers.mjs";
import { hiddenChat, markers } from "./hidden-messages-fixture.mjs";

const notice = "Some messages were left out because their interactions are hidden in Analyze.";
async function setup(t, frontend = "react", records = hiddenChat()) {
    const app = await searchFixture(t, { records, copilotAccess: true, frontend, reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: "UTC" }), errors = [], posts = [];
    async function open(path = "") {
        const page = await context.newPage(); page.setDefaultTimeout(15000);
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", request => { if (/api\/(preview|export)$/.test(request.url())) posts.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() }); });
        await page.goto(app.runtime.url + path); await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
        return page;
    }
    const row = (page, text) => page.locator("#activityList article").filter({ hasText: text });
    return { app, open, row, errors, posts, exports: async () => (await loadBoardState(app.context)).exports,
        sent: path => posts.filter(post => post.path === path).length,
        hide: async (page, text = markers.prompt) => { await row(page, text).getByRole("button", { name: "Hide this interaction", exact: true }).click(); await expect(row(page, text)).toHaveCount(0); },
        async draft(page, name = "Handoff") {
            // A click, because hiding a row moves keyboard focus to the next row's Hide button.
            await row(page, "Read the handoff notes.").locator(".card-glance-open").click();
            await page.locator("#contextSidebar .reader-toolbar .report-draft-trigger").click();
            const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
            await picker.getByRole("button", { name: "New draft", exact: true }).click();
            await picker.getByLabel("Draft name").fill(name);
            await picker.getByRole("button", { name: "Create draft and add" }).click();
            await page.getByRole("button", { name: /Open draft$/ }).click();
        },
        async prepare(page) { await page.locator("#prepareReportPreview").click(); await ready(page); } };
}
async function ready(page) {
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "ready");
    await expect(page.locator("iframe[title='Prepared report']")).toBeAttached();
    await reportDrawerSettled(page);
}
const report = page => page.frameLocator("iframe[title='Prepared report']").locator("body");
// Everything a prepared report still holds: text, field values and the documents and files behind previews. The list for
// choosing activity is Analyze's own and follows what is hidden now.
const held = page => page.evaluate(() => [...document.querySelectorAll("#reportStage3, #reportStage3 *, #reportPreviewDrawer *, #reportSettingsDrawer *, .report-save-warning *")]
    .filter(node => !node.closest("#reportRequests")).map(node => [node.value ?? "", node.defaultValue ?? "", node.srcdoc ?? "",
    ...[...node.childNodes].filter(child => child.nodeType === 3).map(child => child.data)].join(" ")).join("\n"));

// The leak first, then what the page says about it.
const gone = page => expect.poll(() => held(page), { message: "the prepared report no longer holds the hidden message" }).not.toContain("INVENTED_HIDDEN");
const leftOut = async page => { await gone(page); await expect(page.locator("#reportHiddenMessages")).toBeVisible(); };
const save = page => page.getByRole("button", { name: "Save report", exact: true });
const phase = (page, value) => expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", value);
async function openOriginal(page) {
    await page.locator("#preparedReportView").selectOption("text", { force: true });
    const text = page.locator("#reportTextInspection");
    await text.getByRole("button", { name: /next/i }).first().click(); await text.getByRole("button", { name: "Local original" }).click();
    await expect(text).toContainText(markers.prompt);
}
async function restore(page) {
    await page.locator("#analyzeHiddenSection").click();
    await page.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click();
}
// WIRE refuses one request as it does while it restarts for an update, then the same WIRE carries on.
async function updating(page, path) {
    let on = true;
    const refused = Promise.withResolvers();
    await page.route("**/health", async route => { const response = await route.fetch(); await route.fulfill({ json: { ...await response.json(), ...(on ? { updating: true } : {}) } }); });
    await page.route("**" + path, async route => {
        await route.fulfill({ status: 503, json: { code: "wire_update_restarting", error: "WIRE is restarting to install an update. This wasn't started." } }); refused.resolve();
    }, { times: 1 });
    return { refused: refused.promise, resume: () => { on = false; } };
}

for (const frontend of ["react", "bundled"]) test(`prepare, edit, hide, save, lose the answer, recover: no hidden text anywhere, the edit kept, saved once (${frontend})`, { timeout: 90000 }, async t => {
    const flow = await setup(t, frontend), page = await flow.open();
    await flow.draft(page); await flow.prepare(page);
    await expect(report(page)).toContainText(markers.prompt); await expect(page.locator("#reportHiddenMessages")).toBeHidden();
    await page.locator("#reportTitle").fill("Handoff review"); await expect.poll(() => flow.posts.at(-1).body.options.title).toBe("Handoff review"); await ready(page);
    // Reword the copy that will be hidden.
    await page.locator("#preparedReportView").selectOption("text", { force: true });
    await page.locator("#reportTextInspection").getByRole("button", { name: "Next report copies" }).or(page.locator("#reportTextInspection").getByRole("button", { name: /next/i })).first().click();
    await page.locator("#reportTextInspection .report-copy-editor > summary, #reportTextInspection details > summary").filter({ hasText: "Edit or omit" }).click();
    await page.locator("#reportTextInspection textarea").fill(`${markers.prompt} reworded`);
    let reply = page.waitForResponse(response => response.url().endsWith("/api/preview"));
    await page.getByRole("button", { name: "Update report copy", exact: true }).click(); const edited = await (await reply).json(); await ready(page);
    assert.match(edited.files["product-report.html"], /INVENTED_HIDDEN_PROMPT reworded/);
    await navigateMain(page, "analyze"); await page.locator("#closeContextSidebar").click({ timeout: 2000 }).catch(() => {});
    await flow.hide(page);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/, "the preview kept behind Back is cleared, not covered");
    await navigateMain(page, "reports");
    await expect(page.locator("#reportsView")).not.toContainText("INVENTED_HIDDEN");
    reply = page.waitForResponse(response => response.url().endsWith("/api/preview"));
    await page.getByRole("button", { name: "Resume preview", exact: true }).filter({ visible: true }).first().click();
    const rebuilt = await (await reply).json(); await ready(page);
    assert.equal(flow.posts.at(-1).body.rebuildFrom, edited.previewId);
    assert.deepEqual(flow.posts.at(-1).body.options.overrides.map(({ omit, text }) => [omit, text]), [[true, undefined]], "the reworded copy isn't sent again, and its recorded wording stays out");
    assert.deepEqual(rebuilt.snapshot.reportPopulation, edited.snapshot.reportPopulation);
    await expect(report(page)).toContainText("Message not included in this report.");
    await expect(page.locator("#reportHiddenMessages")).toHaveText(notice); await leftOut(page);
    assert.doesNotMatch(JSON.stringify(rebuilt) + await held(page), /INVENTED_HIDDEN/);
    await page.route("**/api/export", async route => { await route.fetch(); await route.abort("connectionreset"); }, { times: 1 });
    await save(page).click(); await page.getByRole("button", { name: "Check save status" }).click(); await phase(page, "saved");
    const saved = await flow.exports(); assert.deepEqual([flow.sent("/api/export"), saved.length], [1, 1], "one request, one saved report");
    for (const file of Object.values(saved[0].files)) assert.doesNotMatch(await readFile(file, "utf8"), /INVENTED_HIDDEN|hidden in Analyze/);
    assert.match(await readFile(saved[0].files["product-report.html"], "utf8"), /Handoff review/); assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    await navigateMain(page, "analyze"); await page.locator("#analyzeHiddenSection").click();
    await page.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click();
    const fresh = await flow.open("reports"); await fresh.locator("#reportDraftsPanel").getByRole("button", { name: /^Handoff\b/ }).click(); await flow.prepare(fresh);
    await expect(report(fresh)).toContainText(markers.prompt);
    assert.deepEqual(flow.errors, []);
});

test("a hide during preparation, the chat-details warning or Mask and save never shows or saves the message", { timeout: 90000 }, async t => {
    const flow = await setup(t), page = await flow.open(), other = await flow.open();
    await flow.draft(page);
    let release;
    const hold = () => { const held = Promise.withResolvers(); release = held.resolve;
        return page.route("**/api/preview", async route => { const response = await route.fetch(); await held.promise; await route.fulfill({ response }); }, { times: 1 }); };
    const restore = async () => { await other.locator("#analyzeHiddenSection").click(); await other.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click(); await expect(flow.row(other, markers.prompt)).toBeVisible(); };
    const clean = async () => { await ready(page); await leftOut(page); await ready(page); assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/); assert.equal((await flow.exports()).length, 0); };
    // The first answer was built before the hide, so it's dropped and prepared again.
    await hold(); await page.locator("#prepareReportPreview").click(); await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "scanning");
    await flow.hide(other); release(); await clean(); assert.equal(flow.sent("/api/preview"), 2);
    // Restoring rebuilds the open preview too.
    await restore(); await expect(report(page)).toContainText(markers.prompt); await expect(page.locator("#reportHiddenMessages")).toBeHidden();
    await openReportSettings(page); await page.getByRole("button", { name: /^Report text:/ }).click();
    await page.locator("#reportSettingsDrawer").getByText("Keep chat details", { exact: true }).click(); await closeReportSettings(page); await ready(page);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    const warning = page.locator("dialog.report-save-warning"); await expect(warning).toBeVisible();
    await flow.hide(other); await expect(warning).toHaveCount(0); await clean(); assert.equal(flow.sent("/api/export"), 0);
    await restore(); await expect(report(page)).toContainText(markers.prompt); await ready(page);
    await page.getByRole("button", { name: "Save report", exact: true }).click(); await expect(warning).toBeVisible();
    await hold(); await page.getByRole("button", { name: "Mask detected details and save", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "scanning");
    await flow.hide(other); release(); await clean(); assert.equal(flow.sent("/api/export"), 0, "the pending automatic save is cancelled");
    // Hiding something the report doesn't quote changes nothing.
    const prepared = flow.sent("/api/preview"); await flow.hide(other, "Check the room booking.");
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    assert.deepEqual([flow.sent("/api/preview"), flow.sent("/api/export"), (await flow.exports()).length], [prepared, 1, 1]);
    assert.deepEqual(flow.errors, []);
});

test("a prepared comparison is prepared again from the same accepted periods, on screen or after browser Back", { timeout: 60000 }, async t => {
    const flow = await setup(t), page = await flow.open("compare?result=failure&tool=workiq-fetch&aFrom=2026-10-01&aTo=2026-10-01&bFrom=2026-10-02&bTo=2026-10-02"), other = await flow.open();
    await expect(page.locator("#createPeriodReport")).toBeEnabled(); await page.locator("#createPeriodReport").click(); await ready(page);
    await expect(report(page)).toContainText(markers.prompt);
    await flow.hide(other);
    await leftOut(page); await ready(page);
    const [first, second] = flow.posts.map(post => post.body);
    assert.equal(second.rebuildFrom, undefined); assert.deepEqual(second.periodComparison, first.periodComparison);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    // Away from the report, the restored text is cleared the same way. Browser Back prepares the comparison again.
    await other.locator("#analyzeHiddenSection").click(); await other.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click();
    await expect(report(page)).toContainText(markers.prompt); await ready(page);
    await navigateMain(page, "analyze"); await flow.hide(other);
    await expect.poll(() => held(page)).not.toContain(markers.prompt);
    await page.goBack(); await leftOut(page); await ready(page);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    assert.deepEqual(flow.posts.at(-1).body.periodComparison, first.periodComparison);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    for (const file of Object.values((await flow.exports())[0].files)) assert.doesNotMatch(await readFile(file, "utf8"), /INVENTED_HIDDEN/);
    assert.deepEqual(flow.errors, []);
});

test("a hide that lands after Save is pressed, before it's sent, stops that save", { timeout: 60000 }, async t => {
    const flow = await setup(t), other = await flow.open();
    await flow.hide(other);
    const [key, value] = await other.evaluate(() => { const key = Object.keys(localStorage).find(name => name.startsWith("wire.hidden-card.")); const value = localStorage.getItem(key); localStorage.removeItem(key); return [key, value]; });
    await other.close();
    const page = await flow.open(); await flow.draft(page); await flow.prepare(page);
    await expect(report(page)).toContainText(markers.prompt);
    // Straight into storage, with no event: only a fresh read at the last moment can see it.
    await page.evaluate(([key, value]) => { const digest = crypto.subtle.digest.bind(crypto.subtle);
        crypto.subtle.digest = async (...args) => { crypto.subtle.digest = digest; const result = await digest(...args); localStorage.setItem(key, value); return result; }; }, [key, value]);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBe(value); await page.waitForTimeout(500);
    assert.deepEqual([flow.sent("/api/export"), (await flow.exports()).length], [0, 0], "the save isn't sent");
    await leftOut(page); await ready(page);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    assert.equal(flow.sent("/api/export"), 1);
    assert.deepEqual(flow.errors, []);
});

test("hiding during a save, after a lost answer or after it finished clears the text and keeps the save's own outcome", { timeout: 90000 }, async t => {
    for (const state of ["writing", "lost", "saved"]) {
        const flow = await setup(t), page = await flow.open(), other = await flow.open(), answered = Promise.withResolvers();
        t.after(() => answered.resolve());
        await flow.draft(page); await flow.prepare(page); await openOriginal(page);
        await page.route("**/api/export", async route => {
            const response = await route.fetch(); await answered.promise;
            if (state === "lost") await route.abort("connectionreset"); else await route.fulfill({ response });
        });
        await save(page).click(); await phase(page, "writing");
        if (state !== "writing") answered.resolve();
        const check = page.getByRole("button", { name: "Check save status" });
        if (state === "lost") await expect(check).toBeVisible(); if (state === "saved") await phase(page, "saved");
        await flow.hide(other); await gone(page);
        await expect(page.locator("#reportPreviewCleared")).toHaveText("The preview was cleared because the visibility of its messages may have changed.");
        if (state === "writing") { await expect(page.locator("#reportSavingStatus")).toContainText("Saving on this device."); answered.resolve(); }
        if (state === "lost") await check.click();
        await phase(page, "saved"); await expect(page.locator("#reportSaveBody")).toContainText("Saved on this device.");
        assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
        assert.deepEqual([flow.sent("/api/export"), (await flow.exports()).length], [1, 1], "one request, one saved report");
        assert.deepEqual(flow.errors, []);
    }
});

test("after an update refuses a request, WIRE checks what's hidden again before sending it", { timeout: 90000 }, async t => {
    const flow = await setup(t), page = await flow.open(), other = await flow.open(), answers = [];
    await flow.draft(page);
    page.on("response", response => { if (response.url().endsWith("/api/preview") && response.ok()) answers.push(response.text()); });
    let update = await updating(page, "/api/preview");
    await page.locator("#prepareReportPreview").click(); await update.refused; await flow.hide(other); update.resume();
    await expect.poll(() => answers.length).toBeGreaterThan(0);
    assert.doesNotMatch((await Promise.all(answers)).join(), /INVENTED_HIDDEN/, "no answer brings the hidden message to the page");
    await leftOut(page); await restore(other); await expect(report(page)).toContainText(markers.prompt); await ready(page);
    update = await updating(page, "/api/export");
    await save(page).click(); await update.refused; await flow.hide(other); update.resume();
    await phase(page, /^(ready|saved)$/);
    assert.deepEqual([flow.sent("/api/export"), (await flow.exports()).length], [1, 0], "the changed save isn't sent again");
    await leftOut(page); await ready(page);
    // Nothing changes this time, so the same save goes again.
    update = await updating(page, "/api/export"); update.resume();
    await save(page).click(); await phase(page, "saved");
    assert.deepEqual([flow.sent("/api/export"), (await flow.exports()).length], [3, 1]);
    for (const file of Object.values((await flow.exports())[0].files)) assert.doesNotMatch(await readFile(file, "utf8"), /INVENTED_HIDDEN/);
    assert.deepEqual(flow.errors, []);
});

test("a save WIRE refuses because of hiding leaves nothing written and a report that can be saved", { timeout: 90000 }, async t => {
    const flow = await setup(t), page = await flow.open(), other = await flow.open();
    await flow.hide(other); const ref = await other.evaluate(() => Object.keys(localStorage).find(name => name.startsWith("wire.hidden-card.")).split(".").at(-1)); await restore(other);
    await flow.draft(page); await flow.prepare(page);
    for (const [change, message] of [[body => { body.visibility.hidden = [ref]; }, null], [body => { delete body.visibility; }, /couldn't check which interactions/], [body => { body.visibility.source = "another-account"; }, /current account/]]) {
        await page.route("**/api/export", route => { const body = route.request().postDataJSON(); change(body); return route.continue({ postData: JSON.stringify(body) }); }, { times: 1 });
        const answer = page.waitForResponse(response => response.url().endsWith("/api/export")); await save(page).click();
        assert.equal((await (await answer).json()).reportSave?.outcome, "not-published");
        if (message) { await phase(page, "blocked"); await expect(page.locator("#reportJourneyError")).toContainText(message); assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
            await page.getByRole("button", { name: "Back to Reports", exact: true }).or(page.getByRole("link", { name: "Back to Reports", exact: true })).first().click();
            await page.locator("#reportDraftsPanel").getByRole("button", { name: /^Handoff\b/ }).click(); await page.locator("#prepareReportPreview").click(); }
        await ready(page); await expect(report(page)).toContainText(markers.prompt);
        await expect(page.getByRole("button", { name: "Check save status" })).toHaveCount(0);
    }
    assert.equal((await flow.exports()).length, 0);
    await save(page).click(); await phase(page, "saved"); assert.equal((await flow.exports()).length, 1);
    assert.deepEqual(flow.errors, []);
});

test("an owner collected after preparing clears the preview, whether it's hidden after or was hidden before", { timeout: 120000 }, async t => {
    const all = hiddenChat(); delete all[0].followUpPrompts[0].sourceEventId;
    const flow = await setup(t, "react", [all[0], all[2]]), page = await flow.open(), old = await flow.open();
    await flow.draft(page); await flow.prepare(page); await expect(report(page)).toContainText(markers.prompt);
    await flow.draft(old, "Older tab"); await flow.prepare(old); await expect(report(old)).toContainText(markers.prompt);
    await replaceEvidence(flow.app.context, () => ({ records: all, importCoverage: { counts: {}, roster: [] } }));
    // The reporting page reads the newer activity itself and lists the new interaction before anything is hidden.
    const readActivity = async page => {
        await navigateMain(page, "analyze");
        if (await page.locator("#closeContextSidebar").isVisible()) await page.locator("#closeContextSidebar").click();
        await openAnalyzeFilters(page); await selectActivityOption(page, "toolFilter", "workiq-fetch"); await selectActivityOption(page, "toolFilter", "all");
    };
    await readActivity(page);
    await expect(flow.row(page, markers.prompt)).toHaveCount(1);
    assert.match(await held(page), /INVENTED_HIDDEN/, "newer activity alone doesn't clear a prepared report");
    const other = await flow.open(); await flow.hide(other);
    await expect.poll(() => held(page)).not.toContain(markers.prompt);
    await expect(page.locator("#reportsView iframe")).toHaveCount(0);
    // A tab that never read the newer activity is cleared and rebuilt too, from the same frozen interactions.
    await leftOut(old); await ready(old);
    assert.doesNotMatch(await held(old), /INVENTED_HIDDEN/); await expect(report(old)).toContainText("Read the handoff notes.");
    assert.deepEqual(flow.errors, []); await page.context().close();
    // Hidden first, and missing when the report is prepared. The third message is unrelated, so the rebuild keeps it.
    for (const [change, text, kept] of [[([a]) => { delete a.followUpPrompts[0].sourceEventId; }, markers.prompt, false],
        [([, h]) => { Object.assign(h, { scenarioId: "older-invented-473", isLegacy: true }); }, markers.prompt, false],
        [([a]) => { Object.assign(a.followUpPrompts[0], { sourceEventId: "no-call", text: "Book a table for lunch." }); }, "Book a table for lunch.", true]]) {
        const all = hiddenChat(); change(all);
        const flow = await setup(t, "react", all), first = await flow.open(); await flow.hide(first); await first.close();
        await replaceEvidence(flow.app.context, () => ({ records: [all[0], all[2]], importCoverage: { counts: {}, roster: [] } }));
        const page = await flow.open(); await flow.draft(page); await flow.prepare(page); await expect(report(page)).toContainText(text);
        await page.getByRole("button", { name: "Expand sections", exact: true }).click(); await report(page).locator(".wire-example-editor summary").first().click();
        await report(page).getByLabel("Your note").first().fill("Typed note.");
        await expect(page.locator("#analyzeHiddenSection")).toHaveCount(0);
        await replaceEvidence(flow.app.context, () => ({ records: all, importCoverage: { counts: {}, roster: [] } }));
        await readActivity(page); await expect(page.locator("#analyzeHiddenSection")).toBeVisible();
        await expect.poll(() => held(page), { message: "the page knows the hidden interaction now" }).not.toContain(text); await expect(page.locator("#reportsView iframe")).toHaveCount(0);
        await navigateMain(page, "reports"); await page.getByRole("button", { name: "Resume preview", exact: true }).filter({ visible: true }).first().click(); await ready(page);
        await (kept ? expect(report(page)).toContainText(text) : leftOut(page)); await expect(report(page).getByLabel("Your note").first()).toHaveValue("Typed note.");
        const [prepared, rebuilt] = flow.posts.map(post => post.body); assert.ok(rebuilt.rebuildFrom, "the same frozen interactions"); assert.deepEqual(rebuilt.options, prepared.options, "nothing typed is applied");
        await save(page).click(); await phase(page, "saved"); await page.waitForTimeout(700);
        assert.deepEqual([flow.sent("/api/preview"), flow.sent("/api/export"), (await flow.exports()).length], [2, 1, 1], "one rebuild, none after its own save");
        for (const file of Object.values((await flow.exports())[0].files)) assert.equal(/INVENTED_HIDDEN/.test(await readFile(file, "utf8")), false);
        assert.deepEqual(flow.errors, []); await page.context().close();
    }
});

test("hiding before preparing keeps the message out of the saved report, and the page says when WIRE isn't sure", { timeout: 60000 }, async t => {
    const records = hiddenChat(); delete records[0].followUpPrompts[0].sourceEventId; delete records[0].followUpPrompts[0].sourceTimestamp;
    const flow = await setup(t, "react", records), page = await flow.open(); await flow.hide(page);
    await flow.draft(page); await flow.prepare(page); await gone(page);
    await expect(page.locator("#reportHiddenMessages")).toHaveText("Some messages were left out because WIRE can't tell whether they belong to something hidden in Analyze.");
    await save(page).click(); await phase(page, "saved");
    for (const file of Object.values((await flow.exports())[0].files)) assert.doesNotMatch(await readFile(file, "utf8"), /INVENTED_HIDDEN/);
});

test("clearing a report keeps typed edits, unapplied, and drops only the hidden message's wording", { timeout: 90000 }, async t => {
    const flow = await setup(t), page = await flow.open(), other = await flow.open();
    await flow.draft(page); await flow.prepare(page);
    const editor = report(page).locator(".wire-example-editor").first(), text = page.locator("#reportTextInspection"), view = page.locator("#preparedReportView");
    const pending = "This change isn’t applied yet.", options = () => flow.posts.at(-1).body.options;
    await page.locator("#reportTitle").fill("Handoff review"); await expect.poll(() => options().title).toBe("Handoff review"); await ready(page);
    const open = async () => { const expand = page.getByRole("button", { name: "Expand sections", exact: true }); if (await expand.isVisible()) await expand.click(); if (await editor.getAttribute("open") === null) await editor.locator("summary").click(); };
    await open();
    await editor.getByLabel("Your note").fill("Applied note."); await editor.getByRole("button", { name: "Update note" }).click(); await expect.poll(() => options().reportNotes.length).toBe(1); await ready(page);
    await open();
    await editor.getByLabel("Your note").fill("Typed note."); await editor.getByLabel("Prompt in this report").fill("Typed prompt.");
    await view.selectOption("text", { force: true }); await text.getByRole("button", { name: /next/i }).first().click();
    await text.locator("summary").filter({ hasText: "Edit or omit" }).click(); await text.locator("textarea").fill(`${markers.prompt} typed`);
    await flow.hide(other); await leftOut(page); await ready(page);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    await view.selectOption("report", { force: true });
    await expect(editor.getByLabel("Your note")).toHaveValue("Typed note."); await expect(editor.getByLabel("Prompt in this report")).toHaveValue("Typed prompt.");
    await expect(editor).toHaveAttribute("open", ""); await expect(editor.getByText(pending)).toHaveCount(2);
    assert.deepEqual([options().title, options().reportNotes.map(note => note.text), options().overrides], ["Handoff review", ["Applied note."], []], "nothing typed is applied");
    // Restoring clears it again, and the typed note still waits. Applying it is the person's choice.
    await restore(other); await expect(report(page)).toContainText(markers.prompt); await ready(page);
    await expect(editor.getByLabel("Your note")).toHaveValue("Typed note.");
    await editor.getByRole("button", { name: "Update note" }).click(); await expect.poll(() => options().reportNotes[0].text).toBe("Typed note."); await ready(page);
    await expect(report(page)).toContainText("Typed note.");
    // Applying the note leaves the prompt waiting, not applied and not lost.
    await expect(editor.getByText(pending)).toHaveCount(1); await expect(editor.getByLabel("Prompt in this report")).toHaveValue("Typed prompt."); assert.equal(options().overrides.some(edit => edit.text === "Typed prompt."), false);
    await editor.getByRole("button", { name: "Update prompt copy" }).click(); await expect.poll(() => options().overrides.find(edit => edit.text)?.text).toBe("Typed prompt."); await ready(page);
    await expect(report(page)).toContainText("Typed prompt."); await expect(editor.getByText(pending)).toHaveCount(0);
    assert.deepEqual(flow.errors, []);
});

test("hiding while an applied edit is waiting to rebuild clears the old report and keeps the edit", { timeout: 60000 }, async t => {
    const flow = await setup(t), page = await flow.open(), other = await flow.open();
    await flow.draft(page); await flow.prepare(page);
    await page.evaluate(() => { const real = window.setTimeout; window.setTimeout = (run, wait, ...rest) => real(run, wait === 350 ? 60000 : wait, ...rest); });
    await page.locator("#reportTitle").fill("Renamed"); await phase(page, "draft");
    assert.match(await held(page), /INVENTED_HIDDEN/);
    await flow.hide(other); await leftOut(page); await ready(page);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/); assert.equal(flow.posts.at(-1).body.options.title, "Renamed");
    assert.deepEqual(flow.errors, []);
});

// Someone removes a private word, then something refreshes the preview before they choose Update.
const secret = "Larkspur", recorded = `Read the ${secret} handoff notes.`, short = "Read the handoff notes.", supportId = "4f6c2a8e-1b7d-4e3a-9c5f-2d8b6e0a7c13";
const waitingMark = "This change isn’t applied yet.", lostChange = "1 change you hadn't applied is gone, because what this report includes changed. Check the report's text before you save.";
function editable(prompt = recorded) {
    const records = hiddenChat(); records[0].userPrompt.text = prompt;
    records[0].toolCalls[0].apiResults = [{ index: 0, path: "/me/messages", statusCode: 503, indexKind: "response-array-position", errorCode: "ServiceUnavailable", evidenceLevel: "intermediary-reported",
        errorDiagnostic: { version: 1, source: "workiq-error-json", status: "recorded", code: "ServiceUnavailable", message: "The service is temporarily unavailable.", requestId: supportId } }];
    return records;
}
// The failed call a recipient investigates, as the reopened report must show it: the call's own facts, then its returned entry's.
const evidence = messages => [
    ["Tool: workiq-fetch", "Operation: Requested: /me/drive/root/children", "Outcome: Failed", "Status: None recorded for the call itself. Its returned entries have their own.",
        "Error code: None recorded for the call itself. Its returned entries have their own.", `Reason: ${messages ? "The mail service is unavailable." : "Left out: error messages are turned off in this report."}`,
        "Started: Oct 2, 2026, 9:00:01 AM GMT+0 (2026-10-02T09:00:01.000Z)", "Took: 1,000 ms (1 s)", "Request ID: Not known for the call. WIRE can't tell whether an ID saved with a returned entry is the call's."],
    ["Outcome: Failed", "Status: HTTP 503 (returned status)", "Error code: ServiceUnavailable", `Reason: ${messages ? "The service is temporarily unavailable." : "Left out: error messages are turned off in this report."}`,
        `Request ID: ${supportId}. Saved with this entry; WIRE can't tell who issued it, or whether it identifies this entry or the whole call.`]];
async function pdfText(bytes) {
    const file = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise, pages = [];
    for (let page = 1; page <= file.numPages; page++) pages.push((await (await file.getPage(page)).getTextContent()).items.map(item => item.str ?? "").join(" "));
    return pages.join(" ").replace(/\s+/g, " ");
}
async function editing(flow, name, { text = recorded, page, messages = false } = {}) {
    if (!page) {
        page = await flow.open(); await flow.row(page, text).locator(".card-glance-open").click();
        await page.locator("#contextSidebar .reader-toolbar .report-draft-trigger").click();
        const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
        await picker.getByRole("button", { name: "New draft", exact: true }).click(); await picker.getByLabel("Draft name").fill(name);
        await picker.getByRole("button", { name: "Create draft and add" }).click(); await page.getByRole("button", { name: /Open draft$/ }).click();
        await flow.prepare(page);
    }
    const editor = report(page).locator(".wire-example-editor").first(), view = page.locator("#preparedReportView"), panel = page.locator("#reportTextInspection");
    const ui = { page, editor, panel, box: editor.getByLabel("Prompt in this report"), leave: editor.getByLabel("Leave out this prompt"), note: editor.getByLabel("Your note"), area: panel.locator("textarea"),
        options: () => flow.posts.filter(post => post.path === "/api/preview").at(-1).body.options,
        // Runs something that refreshes the preview, and returns the new preview once it's on screen.
        async refresh(run) {
            const next = page.waitForResponse(response => response.url().endsWith("/api/preview") && response.ok());
            await run(); const preview = await (await next).json();
            await expect(page.locator("iframe[title='Prepared report']")).toBeAttached(); await ready(page); return preview;
        },
        async inline() {
            await view.selectOption("report", { force: true });
            const expand = page.getByRole("button", { name: "Expand sections", exact: true }); if (await expand.isVisible()) await expand.click();
            if (await editor.getAttribute("open") === null) await editor.locator("summary").click();
        },
        async text(copy = 0) {
            await view.selectOption("text", { force: true });
            const back = panel.getByRole("button", { name: "Previous report copies", exact: true }).first(); await expect(panel.locator(".prompt-comparison")).toBeVisible();
            while (await back.count() && await back.isEnabled()) await back.click();
            for (let i = 0; i < copy; i++) await panel.getByRole("button", { name: /next/i }).first().click();
            if (!await ui.area.isVisible()) await panel.locator("summary").filter({ hasText: "Edit or omit" }).click();
        },
        apply: () => ui.refresh(() => editor.getByRole("button", { name: "Update prompt copy" }).click()),
        rename: title => ui.refresh(() => page.locator("#reportTitle").fill(title)),
        async setting(open, run) { const preview = await ui.refresh(async () => { await clickReportOption(page, open); await run(); }); await page.keyboard.press("Escape"); await closeReportSettings(page); return preview; },
        async waits(value, message) { await ui.inline(); await expect(ui.box, message).toHaveValue(value); await expect(editor.getByText(waitingMark), message).toHaveCount(1); assert.equal(ui.options().overrides.length, 0, "nothing typed is applied"); },
        prompt: preview => preview.promptReview.find(copy => copy.kind === "origin"),
        // Holds the next preview's answer until released.
        async hold(run) {
            const held = Promise.withResolvers(), asked = Promise.withResolvers();
            await page.route("**/api/preview", async route => { const response = await route.fetch(); asked.resolve(); await held.promise; await route.fulfill({ response }); }, { times: 1 });
            await run(); await asked.promise; return held.resolve;
        } };
    if (messages) await ui.refresh(() => page.getByRole("button", { name: "Add masked error messages" }).click());
    return ui;
}
const notices = page => page.locator("#reportPreviewDrawer").getByText(/you hadn't applied/);

for (const [cause, messages] of [["hiding an interaction", true], ["applying a note", false]]) test(`a prompt shortened before ${cause} refreshes the preview is saved and reopened as if it had been applied at once`, { timeout: 90000 }, async t => {
    const flow = await setup(t, "react", editable()), other = await flow.open(), results = [];
    const refresh = ui => cause === "applying a note" ? ui.refresh(async () => { await ui.inline(); await ui.note.fill("Expected the notes."); await ui.editor.getByRole("button", { name: "Update note" }).click(); }) : ui.refresh(() => flow.hide(other));
    for (const waiting of [false, true]) {
        const ui = await editing(flow, waiting ? "Waiting" : "At once", { messages }), { page } = ui;
        for (const format of ["pdf", "json", "markdown"]) await ui.setting(/^Formats:/, () => page.locator(`#formatOptions input[value=${format}]`).check());
        if (!waiting) await refresh(ui);
        await ui.inline(); await ui.box.fill(short);
        if (waiting) { await refresh(ui); await ui.waits(short); }
        const preview = await ui.apply();
        assert.deepEqual(ui.options().overrides.map(({ omit, text }) => ({ omit, text })), [{ omit: false, text: short }]);
        await expect(notices(page)).toHaveCount(0);
        await save(page).click(); await phase(page, "saved");
        const { files } = (await flow.exports()).at(-1);
        assert.deepEqual(Object.keys(files).sort(), ["coverage-and-redaction-manifest.json", "product-report.html", "product-report.json", "product-report.md", "product-report.pdf"]);
        assert.deepEqual(Object.keys(preview.files).sort(), Object.keys(files).sort());
        for (const [name, file] of Object.entries(files)) {
            const bytes = await readFile(file), text = name.endsWith(".pdf") ? await pdfText(bytes) : bytes.toString("utf8"), prepared = preview.files[name];
            assert.equal(text.includes(secret), false, `${name} keeps the removed word out`);
            if (name.startsWith("product-report")) {
                assert.ok(text.includes(short), `${name} has the shortened prompt`);
                assert.deepEqual(bytes, typeof prepared === "string" ? Buffer.from(prepared) : Buffer.from(prepared.data, "base64"), `${name} is what was previewed`);
            }
        }
        // Saved reports stay closed while anything is hidden.
        if (cause === "hiding an interaction") { await restore(other); await expect(flow.row(other, markers.prompt)).toBeVisible(); }
        await page.getByRole("button", { name: "Open saved report", exact: true }).click(); await selectActivityOption(page, "savedReaderFormat", "document");
        const saved = page.locator("#savedReportReader").frameLocator("iframe:visible");
        await expect(saved.locator("h1")).toHaveText(waiting ? "Waiting" : "At once");
        await expect(saved.locator("[data-report-scenario]")).toHaveCount(1); await expect(saved.locator("[data-report-scenario] article.prompt pre").first()).toHaveText(short);
        await expect(saved.locator("body")).not.toContainText(secret);
        assert.deepEqual(await saved.locator("dl:has(> [data-fact])").evaluateAll(lists => lists.map(list => [...list.querySelectorAll(":scope > [data-fact]")]
            .map(row => `${row.querySelector("dt").textContent}: ${row.querySelector("dd").textContent}`))), evidence(messages));
        results.push({ prompts: preview.records.map(record => record.prompts), failedCalls: preview.snapshot.failedCalls, population: preview.snapshot.reportPopulation });
    }
    assert.deepEqual(results[1], results[0], "the same report as applying at once"); assert.deepEqual(flow.errors, []);
});

test("a shortened prompt waits through every ordinary refresh, and the latest typing wins", { timeout: 90000 }, async t => {
    const flow = await setup(t, "react", editable()), ui = await editing(flow, "Waiting"), { page } = ui;
    await ui.inline(); await ui.box.fill(short);
    const privacy = mode => () => ui.setting(/^Report text:/, () => page.locator(`[name=promptMode][value=${mode}]`).check());
    for (const [name, refresh] of Object.entries({
        rename: () => ui.rename("Renamed"), formats: () => ui.setting(/^Formats:/, () => page.locator("#formatOptions input[value=json]").check()),
        "error messages": () => ui.refresh(() => page.getByRole("button", { name: "Add masked error messages" }).click()),
        "a hidden word": () => ui.setting(/^Report text:/, async () => { await page.locator("#additionalMasking summary").click(); await page.locator("#manualTerms").fill("Unrelated"); }),
        "chat details": privacy("original"), masking: privacy("masked"),
    })) { await refresh(); await ui.waits(short, name); }
    // The old editors stay usable for a moment. Update there can't apply to a report that's being replaced.
    await ui.refresh(async () => { await page.locator("#reportTitle").fill("Renamed again"); await ui.box.fill("Read the notes."); await ui.editor.getByRole("button", { name: "Update prompt copy" }).click(); });
    await ui.waits("Read the notes."); await ui.apply();
    assert.deepEqual(ui.options().overrides.map(({ omit, text }) => ({ omit, text })), [{ omit: false, text: "Read the notes." }]);
    await expect(ui.editor.getByText(waitingMark)).toHaveCount(0); await expect(notices(page)).toHaveCount(0); assert.deepEqual(flow.errors, []);
});

test("each kind of change waits as the person made it, not as the box looks", { timeout: 120000 }, async t => {
    const flow = await setup(t, "react", editable()), other = await flow.open();
    for (const { name, leftOut, edit, box, left, sent, text } of [
        { name: "Emptied", edit: ui => ui.box.fill(""), box: "", left: false, sent: { omit: false, text: "" }, text: "" },
        { name: "Put back shorter", leftOut: true, edit: async ui => { await ui.leave.uncheck(); await ui.box.fill(short); }, box: short, left: false, sent: { omit: false, text: short }, text: short },
        { name: "Put back as recorded", leftOut: true, edit: ui => ui.leave.uncheck(), box: "", left: false, sent: { omit: false, text: undefined }, text: recorded },
        { name: "Left out", edit: ui => ui.leave.check(), box: recorded, left: true, sent: { omit: true, text: undefined }, text: null },
    ]) {
        const ui = await editing(flow, name); await ui.inline();
        if (leftOut) { await ui.leave.check(); await ui.apply(); await ui.inline(); }
        await edit(ui); await ui.refresh(() => flow.hide(other)); await ui.rename(name + " renamed"); await ui.inline();
        await expect(ui.box, name).toHaveValue(box); await expect(ui.leave, name).toBeChecked({ checked: left }); await expect(ui.editor.getByText(waitingMark), name).toHaveCount(1);
        const copy = ui.prompt(await ui.apply()), [choice] = ui.options().overrides;
        assert.deepEqual([{ omit: choice.omit, text: choice.text }, copy.text, copy.omitted, copy.edited], [sent, text, left, sent.text !== undefined], name);
        await restore(other); await expect(flow.row(other, markers.prompt)).toBeVisible(); await ui.page.close();
    }
    assert.deepEqual(flow.errors, []);
});

test("masking that makes a rewrite look like the report's own text doesn't undo it", { timeout: 60000 }, async t => {
    const address = "avery@example.invalid", rewritten = "Email [email identifier removed] the handoff notes.", text = `Email ${address} the handoff notes.`;
    const flow = await setup(t, "react", editable(text)), ui = await editing(flow, "Masked", { text: "the handoff notes." }), { page } = ui;
    const privacy = mode => ui.setting(/^Report text:/, () => page.locator(`[name=promptMode][value=${mode}]`).check());
    await privacy("original"); await ui.inline(); await expect(ui.box).toHaveValue(text); await ui.box.fill(rewritten);
    assert.equal(ui.prompt(await privacy("masked")).text, rewritten); await ui.waits(rewritten);
    await ui.apply(); assert.equal(ui.options().overrides[0].text, rewritten);
    assert.equal(ui.prompt(await privacy("original")).text, rewritten, "the address doesn't return"); assert.deepEqual(flow.errors, []);
});

test("Report text edits wait too, in a report and a comparison, and the latest choice for a message wins in both editors", { timeout: 90000 }, async t => {
    const flow = await setup(t, "react", editable()), other = await flow.open();
    const ui = await editing(flow, "Two editors"); await ui.inline(); await ui.box.fill("Older typing.");
    await ui.text(); await ui.area.fill(short); await ui.refresh(() => flow.hide(other)); await ui.rename("Renamed"); await ui.text(); await expect(ui.area).toHaveValue(short); await expect(ui.panel).toContainText(waitingMark);
    await ui.refresh(() => ui.panel.getByRole("button", { name: "Update report copy", exact: true }).click()); assert.equal(ui.options().overrides[0].text, short);
    await ui.inline(); await expect(ui.box).toHaveValue(short); await expect(ui.editor.getByText(waitingMark)).toHaveCount(0); await expect(notices(ui.page)).toHaveCount(0);
    await ui.text(); await ui.area.fill("Older typing."); await ui.inline(); await ui.box.fill("Read the notes."); await ui.apply();
    await ui.text(); await expect(ui.area).toHaveValue("Read the notes."); await expect(ui.panel).not.toContainText(waitingMark);
    await restore(other); await expect(flow.row(other, markers.prompt)).toBeVisible();
    const page = await flow.open("compare?result=failure&tool=workiq-fetch&aFrom=2026-10-01&aTo=2026-10-01&bFrom=2026-10-02&bTo=2026-10-02");
    await expect(page.locator("#createPeriodReport")).toBeEnabled(); await page.locator("#createPeriodReport").click(); await ready(page);
    const pair = await editing(flow, "", { page, messages: true }); await pair.text(); await pair.area.fill(short);
    for (const refresh of [() => pair.rename("Renamed"), () => pair.setting(/^Formats:/, () => page.locator("#formatOptions input[value=json]").check()), () => pair.refresh(() => flow.hide(other))]) {
        await refresh(); await pair.text(); await expect(pair.area).toHaveValue(short); await expect(pair.panel).toContainText(waitingMark); assert.equal(pair.options().overrides.length, 0);
    }
    const preview = await pair.refresh(() => pair.panel.getByRole("button", { name: "Update report copy", exact: true }).click());
    assert.equal(pair.options().overrides[0].text, short); assert.equal(JSON.stringify(preview.files).includes(secret), false); assert.deepEqual(flow.errors, []);
});

test("a change WIRE has to drop stays gone, is named before Save, and doesn't take other changes with it", { timeout: 150000 }, async t => {
    const flow = await setup(t, "react", editable()), other = await flow.open(), typed = `${markers.prompt} typed`;
    const start = async name => { const ui = await editing(flow, name, { messages: true }); await ui.inline(); await ui.box.fill(short); return ui; };
    const hidden = async (ui, message) => {
        await expect(notices(ui.page), message).toHaveText(lostChange); await expect(save(ui.page)).toBeEnabled(); await ui.waits(short, message);
        await ui.text(1); await expect(ui.area, message).toHaveValue(markers.prompt); assert.equal(JSON.stringify(flow.posts).includes(typed), false, message);
    };
    const back = async () => { await restore(other); await expect(flow.row(other, markers.prompt)).toBeVisible(); };
    // On screen, then while the answer is held back: the restore comes before WIRE has a new preview to check.
    let ui = await start("On screen"); await ui.text(1); await ui.area.fill(typed);
    await ui.refresh(() => flow.hide(other)); await expect(notices(ui.page)).toHaveText(lostChange); await ui.refresh(back); await hidden(ui, "on screen");
    // Making the choice again settles it.
    await ui.refresh(async () => { await ui.area.fill("Reworded."); await ui.panel.getByRole("button", { name: "Update report copy", exact: true }).click(); }); await expect(notices(ui.page)).toHaveCount(0);
    await ui.page.close(); ui = await start("Held"); await ui.text(1); await ui.area.fill(typed);
    let release = await ui.hold(() => ui.page.locator("#reportTitle").fill("Renamed")); await flow.hide(other); await back(); release(); await ready(ui.page); await hidden(ui, "held");
    // The same gap during "Mask detected details and save": the loss is something to read first.
    await ui.page.close(); ui = await start("Automatic"); await ui.setting(/^Report text:/, () => ui.page.locator("[name=promptMode][value=original]").check()); await ui.text(1); await ui.area.fill(typed);
    await save(ui.page).click(); release = await ui.hold(() => ui.page.getByRole("button", { name: "Mask detected details and save", exact: true }).click()); await flow.hide(other); await back(); release(); await ready(ui.page);
    await hidden(ui, "automatic save"); assert.equal(flow.sent("/api/export"), 0); await save(ui.page).click(); await phase(ui.page, "saved");
    for (const file of Object.values((await flow.exports())[0].files)) assert.doesNotMatch(await readFile(file, "utf8"), /you hadn't applied|typed/);
    // Error messages turned off and on again.
    await ui.page.close(); ui = await start("Messages"); await ui.text(4); await expect(ui.area).toHaveValue("The service is temporarily unavailable."); await ui.area.fill("Mail failed.");
    const messages = on => ui.setting("Change what's included", () => ui.page.locator("#reportResultText").setChecked(on));
    await messages(false); await expect(notices(ui.page)).toHaveText(lostChange); await ui.waits(short); await messages(true); await expect(notices(ui.page)).toHaveText(lostChange); await ui.waits(short);
    assert.equal(JSON.stringify(flow.posts).includes("Mail failed."), false);
    // The report's own interaction hidden and restored.
    await ui.page.close(); ui = await start("Own"); await flow.hide(other, recorded); await expect(ui.page.locator("#reportsView iframe")).toHaveCount(0);
    await ui.refresh(async () => { await other.locator("#analyzeHiddenSection").click(); await other.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click(); });
    await expect(notices(ui.page)).toHaveText(lostChange); await ui.inline(); await expect(ui.box).toHaveValue(recorded); assert.deepEqual(flow.errors, []);
});

test("a message whose owner WIRE can't settle loses its waiting change when what's hidden changes, even between previews", { timeout: 60000 }, async t => {
    const records = editable(); delete records[0].followUpPrompts[0].sourceEventId;
    const flow = await setup(t, "react", [records[0], records[2]]), other = await flow.open(), ui = await editing(flow, "Unsettled");
    await ui.inline(); await ui.box.fill(short); await ui.text(1); await ui.area.fill("Unsettled typing.");
    const release = await ui.hold(() => ui.page.locator("#reportTitle").fill("Renamed")); await flow.hide(other, "Check the room booking."); await restore(other); release(); await ready(ui.page);
    await expect(notices(ui.page)).toHaveText(lostChange); await ui.waits(short); await ui.text(1); await expect(ui.area).toHaveValue(markers.prompt); assert.deepEqual(flow.errors, []);
});

test("a waiting change ends with its report, its activity or WIRE's permission, and never reaches another report", { timeout: 120000 }, async t => {
    // Recent, because a new report starts with the last seven days.
    const day = ago => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10), dated = (records, date) => JSON.stringify(records).replaceAll("2026-10-02", date);
    const older = JSON.parse(dated(editable("An older request."), day(5)).replaceAll("invented-chat", "older-chat").replace(/"(first|second|third|addition)(-call)?"/g, '"older-$1$2"').replaceAll("INVENTED_HIDDEN", "OLDER"));
    const flow = await setup(t, "react", [...JSON.parse(dated(editable(), day(1))), older[2]]); let withdrawn = false;
    const status = page => page.route("**/api/collection/status", async route => {
        const response = await route.fetch(), value = await response.json(), { basis } = value.assessment ?? {};
        if (withdrawn && basis) value.assessment.basis = { ...basis, consentRevision: (basis.consentRevision ?? 0) + 1 };
        await route.fulfill({ response, json: value });
    });
    const original = async ui => { await ui.inline(); await expect(ui.box).toHaveValue(recorded); await expect(ui.editor.getByText(waitingMark)).toHaveCount(0); };
    const leave = ui => ui.page.getByRole("link", { name: "Back to Reports", exact: true }).or(ui.page.getByRole("button", { name: "Back to Reports", exact: true })).first().click();
    const prepareAgain = async ui => ui.refresh(() => ui.page.locator("#prepareReportPreview").filter({ visible: true }).click());
    // Different activity in the same report: it goes on, so WIRE says so.
    let ui = await editing(flow, "Activity"); await ui.inline(); await ui.box.fill(short);
    await ui.setting("Change what's included", () => selectActivityOption(ui.page, "reportOutcome", "errors"));
    await expect(notices(ui.page)).toHaveText(lostChange); await original(ui); await ui.page.close();
    // Permission changes while the answer is held back. WIRE reads its status every five seconds.
    ui = await editing(flow, "Permission", { messages: true }); await status(ui.page); await ui.inline(); await ui.box.fill(short);
    const release = await ui.hold(() => ui.page.locator("#reportTitle").fill("Renamed"));
    withdrawn = true;
    await expect(ui.page.locator("#reportsView")).not.toHaveAttribute("data-report-phase", "scanning", { timeout: 15000 }); withdrawn = false; release(); await ui.page.waitForTimeout(500);
    assert.equal(JSON.stringify(flow.posts).includes(short), false);
    await leave(ui); await prepareAgain(ui); await expect(notices(ui.page)).toHaveText(lostChange); await original(ui); await ui.page.close();
    // Another type for the same draft is still that report. Another draft, a new report or deleted activity gets nothing, not even the line.
    ui = await editing(flow, "Type"); await ui.inline(); await ui.box.fill(short); await leave(ui);
    await selectReportFocus(ui.page, "errors"); await prepareAgain(ui); await expect(notices(ui.page)).toHaveText(lostChange); await original(ui); await ui.box.fill(short); await leave(ui);
    await ui.page.locator("#reportDraftsPanel").getByRole("button", { name: /^Activity\b/ }).click(); await ui.page.getByRole("button", { name: "Switch draft", exact: true }).click(); await prepareAgain(ui); await expect(notices(ui.page)).toHaveCount(0); await original(ui); await ui.page.close();
    const fresh = await flow.open("reports"); await fresh.locator("#reportPreset-all").click(); await ready(fresh); ui = await editing(flow, "", { page: fresh });
    await ui.inline(); await ui.box.fill(short); await leave(ui); await ui.refresh(() => fresh.locator("#reportPreset-errors").click()); await expect(notices(fresh)).toHaveCount(0); await original(ui); await fresh.close();
    ui = await editing(flow, "Deleted"); await ui.inline(); await ui.box.fill(short);
    // Deleting other activity ends the report too. Recollection ends it through the same function.
    const deletion = createDeletionController(flow.app.context), range = { scope: "range", from: day(5), to: day(5), timeContext: { timeZone: "UTC", locale: "en-US" } };
    await deletion.confirm("fixture", { operationId: (await deletion.preview("fixture", range)).operationId, confirmed: true });
    await expect(ui.page.locator("#reportsView iframe")).toHaveCount(0, { timeout: 15000 }); await expect(ui.page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await ui.page.locator("#reportDraftsPanel").getByRole("button", { name: /^Deleted\b/ }).click(); await prepareAgain(ui); await expect(notices(ui.page)).toHaveCount(0); await original(ui);
    assert.equal(JSON.stringify(flow.posts).includes(short), false); assert.deepEqual(flow.errors, []);
});
