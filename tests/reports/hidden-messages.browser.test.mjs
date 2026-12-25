import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { loadBoardState } from "../../lib/store.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { navigateMain } from "../support/helpers.mjs";
import { closeReportSettings, openReportSettings, reportDrawerSettled } from "./report-journey-helpers.mjs";
import { hiddenChat, markers } from "./hidden-messages-fixture.mjs";

const notice = "Some messages were left out because their interactions are hidden in Analyze.";
async function setup(t, frontend = "react") {
    const app = await searchFixture(t, { records: hiddenChat(), copilotAccess: true, frontend, reply: false });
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
        async draft(page) {
            await row(page, "Read the handoff notes.").locator(".card-glance-open").press("Enter");
            await page.locator("#contextSidebar .reader-toolbar .report-draft-trigger").click();
            const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
            await picker.getByRole("button", { name: "New draft", exact: true }).click();
            await picker.getByLabel("Draft name").fill("Handoff");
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
// Everything the report screens still hold: text, field values and the documents and files behind previews.
const held = page => page.evaluate(() => [...document.querySelectorAll("#reportStage3, #reportStage3 *, #reportPreviewDrawer *, #reportSettingsDrawer *, .report-save-warning *")].map(node => [node.value ?? "", node.defaultValue ?? "", node.srcdoc ?? "",
    ...[...node.childNodes].filter(child => child.nodeType === 3).map(child => child.data)].join(" ")).join("\n"));

for (const frontend of ["react", "bundled"]) test(`hiding after preparing withdraws the message, Resume rebuilds the same report, and restoring returns it (${frontend})`, { timeout: 90000 }, async t => {
    const flow = await setup(t, frontend), page = await flow.open();
    await flow.draft(page); await flow.prepare(page);
    await expect(report(page)).toContainText(markers.prompt); await expect(page.locator("#reportHiddenMessages")).toBeHidden();
    // Reword the copy that will be hidden, and add a note that must stay.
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
    assert.deepEqual(flow.posts.at(-1).body.options.overrides, [], "the reworded copy isn't sent again");
    assert.deepEqual(rebuilt.snapshot.reportPopulation, edited.snapshot.reportPopulation);
    await expect(report(page)).toContainText("Message not included in this report.");
    await expect(page.locator("#reportHiddenMessages")).toHaveText(notice); await expect(page.locator("#reportHiddenMessages")).toBeVisible();
    assert.doesNotMatch(JSON.stringify(rebuilt) + await held(page), /INVENTED_HIDDEN/);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    const [saved] = await flow.exports();
    for (const file of Object.values(saved.files)) assert.doesNotMatch(await readFile(file, "utf8"), /INVENTED_HIDDEN|hidden in Analyze/);
    assert.equal(flow.sent("/api/export"), 1);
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
    const clean = async () => { await expect(page.locator("#reportHiddenMessages")).toBeVisible(); await ready(page); assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/); assert.equal((await flow.exports()).length, 0); };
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
    await expect(page.locator("#reportHiddenMessages")).toBeVisible(); await ready(page);
    const [first, second] = flow.posts.map(post => post.body);
    assert.equal(second.rebuildFrom, undefined); assert.deepEqual(second.periodComparison, first.periodComparison);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    // Away from the report, the restored text is cleared the same way. Browser Back prepares the comparison again.
    await other.locator("#analyzeHiddenSection").click(); await other.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click();
    await expect(report(page)).toContainText(markers.prompt); await ready(page);
    await navigateMain(page, "analyze"); await flow.hide(other);
    await expect.poll(() => held(page)).not.toContain(markers.prompt);
    await page.goBack(); await expect(page.locator("#reportHiddenMessages")).toBeVisible(); await ready(page);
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
    await expect(page.locator("#reportHiddenMessages")).toBeVisible(); await ready(page);
    assert.deepEqual([flow.sent("/api/export"), (await flow.exports()).length], [0, 0]);
    assert.doesNotMatch(await held(page), /INVENTED_HIDDEN/);
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    assert.equal(flow.sent("/api/export"), 1);
    assert.deepEqual(flow.errors, []);
});
