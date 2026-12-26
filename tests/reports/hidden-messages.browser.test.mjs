import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { navigateMain, openAnalyzeFilters, selectActivityOption } from "../support/helpers.mjs";
import { closeReportSettings, openReportSettings, reportDrawerSettled } from "./report-journey-helpers.mjs";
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
        const flow = await setup(t, "react", hiddenChat({ failed: false })), page = await flow.open(), other = await flow.open(), answered = Promise.withResolvers();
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
    const all = hiddenChat({ failed: false }); delete all[0].followUpPrompts[0].sourceEventId;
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
    await expect(report(page)).toContainText("Typed note."); await expect(editor.getByText(pending)).toHaveCount(0);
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

