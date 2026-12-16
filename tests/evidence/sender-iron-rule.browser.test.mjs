import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { promptWidgetRecords } from "../trends/prompt-widget-fixture.mjs";
import { buildSanitizedBundle } from "../../lib/export.mjs";
import { createPromptAuthorship } from "../../lib/prompt-authorship.mjs";
import { fixture, openAnalyzeFilters, closeAnalyzeFilters, selectActivityOption } from "../support/helpers.mjs";
import { replaceEvidence, updateBoardState } from "../../lib/store.mjs";

// Iron rule: every prompt is Human or Agent. A prompt whose sender WIRE couldn't read is a WIRE problem, never a third sender.
const thirdSender = /sender unclear|unclear sender|sender unknown|unknown sender|author unverified|author not verified|unverified prompts/i;
const problem = "WIRE couldn't read who sent this prompt.";

test("no screen or new report can show a third sender; a sender WIRE couldn't read is a WIRE problem", { timeout: 90000 }, async t => {
    // Saved copies from every older rule that left the sender unread, including a legacy record with no sender fields.
    const records = promptWidgetRecords(), cleanups = [];
    assert.ok(records.some(record => record.userPrompt.authorship?.actor === "unknown") && records.some(record => !record.userPrompt.authorship));
    assert.deepEqual(createPromptAuthorship({ screen: true }).actors, ["user", "agent"]);
    const app = await searchFixture({ after: fn => cleanups.push(fn) }, { records, reply: false });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    await page.goto(app.runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const noThirdSender = async where => assert.doesNotMatch(await page.locator("body").innerText(), thirdSender, where);

    await noThirdSender("Analyze");
    assert.deepEqual(await page.locator("#promptAuthorFilter option").evaluateAll(nodes => nodes.map(node => node.value)), ["user", "agent"]);
    const widget = page.locator('[data-breakdown="authors"]');
    assert.deepEqual(await widget.locator(".percentage-legend-row").evaluateAll(nodes => nodes.map(node => node.dataset.promptActor)), ["user", "agent"]);
    await expect(widget.locator(".problem-message")).toContainText("WIRE couldn't read who sent 6 of these prompts.");
    await expect(widget.locator(".problem-message")).toContainText("Open a card to see why.");

    const defect = page.locator('#activityList .activity-card:has(.request-card-author[data-prompt-actor="unknown"])').first();
    await expect(defect.locator(".problem-message")).toContainText(problem);
    await defect.locator(".card-glance-when").click();
    await expect(page.locator("#contextSidebar .reader-sender-problem")).toContainText(problem);
    await noThirdSender("reader");
    await page.locator("#closeContextSidebar").click();
    await page.locator("#openChartReference").click();
    await page.getByRole("button", { name: "Recorded prompt authors", exact: true }).click();
    await expect(page.locator("#chartReferenceExplanation")).toContainText("counts the prompt in the total but not under Human or Agent");
    await expect(page.locator("#chartReferenceExplanation")).not.toContainText("recheck");

    await page.goto(new URL("/trends?section=charts", app.runtime.url).href);
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Prompt authors", exact: true }).click();
    const trend = page.locator('.trends-panel[data-family="authors"]');
    await expect(trend).toContainText("WIRE couldn't identify who sent 6 prompts. They count toward the total but not under Human or Agent.");
    await expect(trend).not.toContainText("This is a problem in WIRE");
    await expect(trend.locator('[data-trend-mark][data-series="unknown"]')).toHaveCount(0);
    await noThirdSender("Trends");

    const unread = fixture("iron-rule-unread"), human = fixture("iron-rule-human");
    unread.userPrompt.authorship = { actor: "unknown", basis: "conflicting-source" };
    human.userPrompt.authorship = { actor: "user", basis: "source-user" };
    const bundle = await buildSanitizedBundle([unread, human], "a".repeat(64), { promptMode: "original", formats: ["html", "markdown"] });
    for (const name of ["product-report.html", "product-report.md"]) {
        assert.doesNotMatch(bundle.files[name], thirdSender, `new ${name}`);
        assert.match(bundle.files[name], /WIRE couldn(?:'|&#39;)t identify who sent this prompt\. WIRE could not reconcile the recorded origin evidence\./);
        assert.doesNotMatch(bundle.files[name], /This is a problem in WIRE/);
    }
});

test("Prompt size on Trends and Compare counts a prompt whose sender WIRE couldn't read instead of shrinking the total", { timeout: 90000 }, async t => {
    // Twelve invented prompts with full text: eleven Human or Agent, one whose saved sender copies disagree (Oct 13, the selected period).
    const records = promptWidgetRecords().slice(0, 12).map((record, index) => ({ ...record,
        userPrompt: { ...record.userPrompt, status: "full", text: `Invented prompt ${index + 1} for planning.`,
            authorship: index === 5 ? { actor: "unknown", basis: "conflicting-source" }
                : index % 2 ? { actor: "agent", basis: "source-agent" } : { actor: "user", basis: "source-user" } } }));
    const cleanups = [], app = await searchFixture({ after: fn => cleanups.push(fn) }, { records, reply: false });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    await page.clock.setFixedTime(new Date("2026-10-14T18:00:00Z"));
    await page.goto(new URL("/trends?section=charts", app.runtime.url).href);
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Prompt size", exact: true }).click();
    const sizes = page.locator('.trends-panel[data-family="prompt-size"]');
    await expect(sizes).toContainText("11 of 11 prompts measured");
    await expect(sizes).toContainText("These sizes exclude 1 prompt because WIRE couldn't identify the sender.");
    await expect(sizes).not.toContainText("This is a problem in WIRE");
    assert.doesNotMatch(await sizes.innerText(), thirdSender);

    await page.goto(new URL("/compare?aFrom=2026-10-11&aTo=2026-10-12&bFrom=2026-10-13&bTo=2026-10-14", app.runtime.url).href);
    const compare = page.locator(".compare-prompt-size");
    await expect(compare.getByRole("table", { name: "Median size of retained original prompts" })).toBeVisible();
    await expect(compare).toContainText("Prompts excluded because WIRE couldn't identify the sender: 0 in Baseline, 1 in Selected.");
    await expect(compare).not.toContainText("This is a problem in WIRE");
    const measured = (await compare.getByRole("row").allInnerTexts()).join(" ").match(/\((\d+) of \d+ measured\)/g)
        .map(text => Number(text.match(/\d+/)[0])).reduce((sum, n) => sum + n, 0);
    assert.equal(measured + 1, 12, "The table's measured prompts and the named WIRE problem account for all twelve");
    assert.doesNotMatch(await compare.innerText(), thirdSender);
});

test("Compare's Prompt size says a period had no prompts from an author instead of reporting a failed measurement", { timeout: 90000 }, async t => {
    // Oct 13-14 (Selected) has only Human prompts; Oct 11-12 (Baseline) has both senders.
    const records = promptWidgetRecords().slice(0, 12).map((record, index) => ({ ...record,
        userPrompt: { ...record.userPrompt, status: "full", text: `Invented prompt ${index + 1} for planning.`,
            authorship: index < 6 || index % 2 === 0 ? { actor: "user", basis: "source-user" } : { actor: "agent", basis: "source-agent" } } }));
    const cleanups = [], app = await searchFixture({ after: fn => cleanups.push(fn) }, { records, reply: false });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    await page.clock.setFixedTime(new Date("2026-10-14T18:00:00Z"));
    await page.goto(new URL("/compare?aFrom=2026-10-11&aTo=2026-10-12&bFrom=2026-10-13&bTo=2026-10-14", app.runtime.url).href);
    const table = page.locator(".compare-prompt-size").getByRole("table", { name: "Median size of retained original prompts" });
    const agent = table.getByRole("row").filter({ hasText: /^Agent/ });
    await expect(agent).toContainText("(3 of 3 measured)");
    await expect(agent).toContainText("No agent prompts");
    await expect(agent).not.toContainText("Not measured");
    await expect(agent.locator("td").last()).toHaveText("—");
    await expect(table.getByRole("row").filter({ hasText: /^Human/ })).toContainText("(6 of 6 measured)");
});

test("chat status distinguishes new collection from a saved sender gap on the card and in the reader", { timeout: 90000 }, async t => {
    // Three invented copies an older rule couldn't read: one chat is archived in Copilot, one was deleted from it, one is active.
    const copy = (id, chat) => ({ ...fixture(id), sourceSessionId: chat, capturedAt: "2026-10-06T12:00:00.000Z",
        userPrompt: { text: `Invented request ${id}.`, status: "full", sourceEventId: `event-${id}`, sourceTimestamp: "2026-10-06T12:00:00.000Z",
            authorship: { actor: "unknown", basis: "unsupported-source" }, authorshipVersion: 10 }, followUpPrompts: [] });
    const archived = "aaaaaaaa-0000-4000-8000-000000000001", active = "bbbbbbbb-0000-4000-8000-000000000002", deleted = "cccccccc-0000-4000-8000-000000000003";
    // As on a real chat Copilot still lists but no longer links to a workspace: WIRE no longer collects it.
    const unlinked = "dddddddd-0000-4000-8000-000000000004";
    const cleanups = [], app = await searchFixture({ after: fn => cleanups.push(fn) },
        { records: [copy("archived", archived), copy("active", active), copy("deleted", deleted), copy("unlinked", unlinked)], reply: false });
    await replaceEvidence(app.context, records => ({ records, importCoverage: { dynamic: { counts: { skippedByLimit: 0 } }, counts: { includedSessions: 2, includedProjects: 1 },
        roster: [{ sessionId: archived, eligible: true, disposition: "included", archivedAt: "2026-10-05T09:00:00.000Z" },
            { sessionId: active, eligible: true, disposition: "included", archivedAt: null },
            { sessionId: unlinked, eligible: false, disposition: "unmapped-workspace-session", archivedAt: null }] } }));
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    await page.clock.setFixedTime(new Date("2026-10-07T12:00:00Z"));
    const card = text => page.locator("#activityList .activity-card").filter({ hasText: text });
    // Off by default: archived and deleted chats are hidden in every collection scope, not removed.
    await page.goto(app.runtime.url + "#analyze?scope=all");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#activityList .activity-card")).toHaveCount(2);
    await expect(card("Invented request active.")).toHaveCount(1);
    const notCollected = "WIRE no longer collects this chat because Copilot no longer links it to a workspace.";
    await expect(card("Invented request unlinked.").locator(".problem-message")).toContainText(notCollected);
    await expect(card("Invented request unlinked.").locator(".problem-message")).not.toContainText("rechecks");
    await updateBoardState(app.context, state => { state.chatVisibility = { archived: true, deleted: true }; state.evidenceRevision++; });
    await page.reload();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#activityList .activity-card")).toHaveCount(4);
    const saved = "WIRE won't fill in the sender later.";
    const gone = "This chat was deleted in the Copilot app. WIRE keeps the saved record as it is.";
    await expect(card("Invented request archived.").locator(".card-glance-when .chat-state-tag")).toHaveText("Archived chat");
    await expect(card("Invented request archived.").locator(".problem-message")).toContainText(saved);
    await expect(card("Invented request deleted.").locator(".card-glance-when .chat-state-tag")).toHaveText("Deleted chat");
    await expect(card("Invented request deleted.").locator(".problem-message")).toContainText(gone);
    await expect(card("Invented request active.").locator(".chat-state-tag")).toHaveCount(0);
    await expect(card("Invented request active.").locator(".problem-message")).toContainText(saved);
    await expect(page.locator("#activityList")).not.toContainText("unarchive");
    await card("Invented request archived.").locator(".card-glance-when").click();
    const reader = page.locator("#contextSidebar");
    await expect(reader.locator(".reader-source .chat-state-tag")).toHaveText("Archived chat");
    await expect(reader.locator(".reader-chat-state")).toHaveText("This chat was archived in the Copilot app on Oct 5, 2026. WIRE still checks this chat for new activity.");
    await expect(reader.locator(".reader-section-toggle .reader-chat-state-tag")).toHaveText("Archived chat");
    await expect(reader.locator(".reader-sender-problem")).toContainText(saved);
    await page.keyboard.press("Escape");
    await card("Invented request deleted.").locator(".card-glance-when").click();
    await expect(reader.locator(".reader-source .chat-state-tag")).toHaveText("Deleted chat");
    await expect(reader.locator(".reader-chat-state")).toHaveText("This chat was deleted from the Copilot app. WIRE kept what it had already collected but can't read the chat again.");
    await expect(reader.locator(".reader-section-toggle .reader-chat-state-tag")).toHaveText("Deleted chat");
    await page.keyboard.press("Escape");
    await card("Invented request unlinked.").locator(".card-glance-when").click();
    await expect(reader.locator(".reader-sender-problem")).toContainText(notCollected);
    assert.doesNotMatch(await page.locator("body").innerText(), thirdSender);
});

test("the chat filter appears only with archived or deleted chats included, keeps counts consistent and drops a hidden state from the address", { timeout: 90000 }, async t => {
    const copy = (id, chat) => ({ ...fixture(id), sourceSessionId: chat, capturedAt: "2026-10-06T12:00:00.000Z",
        userPrompt: { text: `Invented request ${id}.`, status: "full", sourceEventId: `event-${id}`, sourceTimestamp: "2026-10-06T12:00:00.000Z",
            authorship: { actor: "user", basis: "source-user" }, authorshipVersion: 10 }, followUpPrompts: [] });
    const archived = "aaaaaaaa-0000-4000-8000-000000000001", active = "bbbbbbbb-0000-4000-8000-000000000002", deleted = "cccccccc-0000-4000-8000-000000000003";
    const cleanups = [], app = await searchFixture({ after: fn => cleanups.push(fn) },
        { records: [copy("archived", archived), copy("active", active), copy("deleted", deleted)], reply: false });
    await replaceEvidence(app.context, records => ({ records, importCoverage: { dynamic: { counts: { skippedByLimit: 0 } }, counts: { includedSessions: 2, includedProjects: 1 },
        roster: [{ sessionId: archived, eligible: true, disposition: "included", archivedAt: "2026-10-05T09:00:00.000Z" },
            { sessionId: active, eligible: true, disposition: "included", archivedAt: null }] } }));
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    await page.clock.setFixedTime(new Date("2026-10-07T12:00:00Z"));
    const ready = () => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const cards = () => page.locator("#activityList .activity-card");
    await page.goto(app.runtime.url + "#analyze?scope=all"); await ready();
    await expect(page.locator("#chatStateSummary")).toBeHidden();
    await updateBoardState(app.context, state => { state.chatVisibility = { archived: true, deleted: true }; state.evidenceRevision++; });
    await page.reload(); await ready();
    await expect(cards()).toHaveCount(3);
    await openAnalyzeFilters(page);
    await expect(page.locator("#chatStateSummary")).toBeVisible();
    await expect(page.locator('label[for="chatStateFilter-control"]')).toHaveText("Chats");
    await selectActivityOption(page, "chatStateFilter", ["archived"]); await ready();
    await closeAnalyzeFilters(page);
    await expect(cards()).toHaveCount(1);
    await expect(cards().first()).toContainText("Invented request archived.");
    await expect(page.locator("#filterChips")).toContainText("Chats: Archived");
    // Opening an address that names the filter shows the same view.
    await page.goto("about:blank");
    await page.goto(app.runtime.url + "#analyze?scope=all&chatStates=archived"); await ready();
    await expect(cards()).toHaveCount(1);
    await expect(page.locator("#filterChips")).toContainText("Chats: Archived");
    // Turning archived chats off drops that state from the address instead of failing or showing an empty view.
    await updateBoardState(app.context, state => { state.chatVisibility = { archived: false, deleted: true }; state.evidenceRevision++; });
    // WIRE notices the changed store on its next check and reads it again.
    await expect(page.locator("#filterChips")).not.toContainText("Chats:", { timeout: 20000 });
    await expect(cards()).toHaveCount(2);
    await openAnalyzeFilters(page);
    await expect(page.locator('#chatStateFilter option[value="archived"]')).toHaveJSProperty("hidden", true);
});