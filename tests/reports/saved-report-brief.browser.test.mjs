import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { mountSavedReportBrief } from "../../web/saved-report-brief.mjs";

const interactions = ["s1", "s2", "s3", "s4"], calls = ["c1", "c2", "c3", "c4", "c5", "c6"];
const text = `<main><p class="report-pattern-lead">4 of 9 interactions had recorded errors.</p><section id="patterns"></section>
<section id="examples">${interactions.map((id, i) => `<article id="${id}" data-report-scenario><h3>Invented interaction ${i + 1}</h3></article>`).join("")}</section>
<section id="recorded-result-facts">${calls.map((id, i) => `<section id="${id}"><h3>Report call ${i + 1}</h3></section>`).join("")}</section></main>`;
const group = (operation, signal, interactions, calls) => ({ operation, signal, returnedStatus: null, interactions, calls });
const brief = {
    groups: [
        group("workiq-retrieve", "Call failed", ["s1", "s2"], ["c1", "c2"]),
        group("workiq-fetch / /me/messages", "Call failed", ["s3"], ["c3"]),
        // A different saved signal set for the same operation that reads the same way.
        group("workiq-retrieve", "Call failed", ["s2", "s4"], ["c4", "c5"]),
        group("workiq-fetch / /me/events", "Status 400", ["s3"], ["c6"]),
    ],
    owners: [["c1", "s1"], ["c2", "s2"], ["c3", "s3"], ["c4", "s2"], ["c5", "s4"], ["c6", "s3"]],
    reasons: [], observations: [],
};

test("the Brief shows each pattern once and names the operation of the other patterns", async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent("<div id=host></div>");
    await page.addScriptTag({ content: `window.mountSavedReportBrief = ${mountSavedReportBrief.toString()};` });
    await page.evaluate(value => mountSavedReportBrief(document.getElementById("host"), value,
        { icon: () => document.createElement("span"), isCurrent: () => true }), { text, brief });
    const panel = page.locator(".brief-page");
    await expect(panel.locator("h2")).toHaveText("Call failed");
    await expect(panel.locator(".brief-operation")).toHaveText("workiq-retrieve");
    await expect(panel.getByRole("button", { name: "View 3 matching interactions" })).toBeVisible();
    const other = panel.locator("section", { has: page.getByRole("heading", { name: "Other patterns" }) }).getByRole("button");
    await expect(other).toHaveText([
        "workiq-fetch / /me/messages · Call failed · 1 interaction",
        "workiq-fetch / /me/events · Status 400 · 1 interaction",
    ]);
    await panel.getByRole("button", { name: "View 3 matching interactions" }).click();
    await expect(panel.locator("section", { has: page.getByRole("heading", { name: "Matching interactions" }) }).getByRole("button"))
        .toHaveText(["Invented interaction 1", "Invented interaction 2", "Invented interaction 4"]);
    assert.deepEqual(errors, []);
});
