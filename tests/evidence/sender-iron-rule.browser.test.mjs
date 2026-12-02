import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { promptWidgetRecords } from "../trends/prompt-widget-fixture.mjs";
import { buildSanitizedBundle } from "../../lib/export.mjs";
import { createPromptAuthorship } from "../../lib/prompt-authorship.mjs";
import { fixture } from "../support/helpers.mjs";

// Iron rule: every prompt is Human or Agent. A prompt whose sender WIRE couldn't read is a WIRE problem, never a third sender.
const thirdSender = /sender unclear|unclear sender|sender unknown|unknown sender|author unverified|author not verified|unverified prompts/i;
const problem = "WIRE couldn't read who sent this prompt. This is a problem in WIRE, not your data.";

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

    const defect = page.locator('#activityList .activity-card:has(.request-card-author[data-prompt-actor="unknown"])').first();
    await expect(defect.locator(".problem-message")).toContainText(problem);
    await defect.locator(".request-card-open").click();
    await expect(page.locator("#contextSidebar .reader-sender-problem")).toContainText(problem);
    await noThirdSender("reader");
    await page.locator("#closeContextSidebar").click();

    await page.goto(new URL("/trends?section=charts", app.runtime.url).href);
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Prompt authors", exact: true }).click();
    const trend = page.locator('.trends-panel[data-family="authors"]');
    await expect(trend).toContainText("WIRE couldn't read who sent 6 prompts.");
    await expect(trend.locator('[data-trend-mark][data-series="unknown"]')).toHaveCount(0);
    await noThirdSender("Trends");

    const unread = fixture("iron-rule-unread"), human = fixture("iron-rule-human");
    unread.userPrompt.authorship = { actor: "unknown", basis: "conflicting-source" };
    human.userPrompt.authorship = { actor: "user", basis: "source-user" };
    const bundle = await buildSanitizedBundle([unread, human], "a".repeat(64), { promptMode: "original", formats: ["html", "markdown"] });
    for (const name of ["product-report.html", "product-report.md"]) {
        assert.doesNotMatch(bundle.files[name], thirdSender, `new ${name}`);
        assert.match(bundle.files[name], /WIRE couldn(?:'|&#39;)t read who sent this prompt\. This is a problem in WIRE, not your data\./);
    }
});
