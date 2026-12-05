import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { promptWidgetRecords } from "./prompt-widget-fixture.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { chooseTheme, selectActivityOption, openAnalyzeFilters, closeAnalyzeFilters } from "../support/helpers.mjs";
import { contrast } from "../support/color-measurements.mjs";

const proof = process.env.WIRE_PROMPT_WIDGET_PROOFS;
async function settle(page) {
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => document.getAnimations().every(animation =>
        animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function setup(t, { completeSearch = false, disputedOrigin = false, qualifiedIssues = false, mixedLinks = false } = {}) {
    const records = promptWidgetRecords(), cleanups = [];
    if (disputedOrigin) records[1].userPrompt.sourceEventId = records[0].userPrompt.sourceEventId;
    if (qualifiedIssues) {
        records[14].userPrompt.authorship.issue = "body-boundary-v1";
        records[14].userPrompt.authorshipVersion = 10;
        records[11].userPrompt.authorship.issue = "host-wrapper-v1";
    }
    if (mixedLinks) {
        const record = records[2];
        record.promptAssociationEvidence = { version: 1, method: "explicit-message" };
        record.toolCalls[0].promptLink = { version: 1, promptEventId: record.userPrompt.sourceEventId, requestEventId: "invented-request" };
    }
    if (completeSearch) records[3].userPrompt = { ...records[3].userPrompt, status: "full", text: "Harbor review: read the mailbox updates." };
    // Invented detection: this machine's own Copilot CLI would otherwise raise the source-found notice mid-test.
    const cliDetection = { "cli-windows": { sessionRoot: null, available: false, reason: "not-found" }, "cli-wsl": { sessionRoot: null, available: false, reason: "not-found" } };
    const errors = [], denied = [];
    let app, before, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close();
        try {
            if (registered) {
                const after = await loadBoardState(app.context);
                for (const key of ["evidence", "cards", "exports", "personalEvaluation"]) assert.deepEqual(after[key], before[key], key);
                assert.deepEqual(errors, []); assert.deepEqual(denied, []);
            }
        } finally { for (const cleanup of cleanups.reverse()) await cleanup(); }
    });
    app = await searchFixture({ after: fn => cleanups.push(fn) }, { records, reply: completeSearch, cliDetection });
    before = await loadBoardState(app.context);
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: "en-US", timezoneId: "UTC" });
    page.on("pageerror", error => errors.push(error.message));
    const reads = ["/api/snapshot", "/api/collection/status", "/api/assessment/overview", "/api/assessment/detail",
        "/api/evaluation/automatic/summary", "/api/report-artifacts/list", "/api/search/events", "/api/search/query",
        "/api/search/status", "/api/search/open", "/api/session"];
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(app.runtime.url).origin && (request.method() === "GET" || reads.includes(url.pathname))) return route.continue();
        denied.push(url.pathname); return route.abort();
    });
    registered = true;
    await page.clock.setFixedTime(new Date("2026-10-14T18:00:00Z"));
    await page.goto(app.runtime.url);
    await settle(page);
    return { page, widget: page.locator('[data-breakdown="authors"]') };
}
async function exact(page, widget, counts, calls) {
    await settle(page);
    const total = counts.reduce((sum, count) => sum + count, 0);
    await expect(widget).toHaveAttribute("data-total", String(total));
    if (total) await expect(widget).toHaveAccessibleDescription(`${total} matching ${total === 1 ? "interaction" : "interactions"}`);
    await expect(widget.locator(".percentage-denominator")).toBeHidden();
    await expect(page.locator("#activityCount")).toHaveText(String(calls));
    const rows = await widget.locator(".percentage-legend-row").evaluateAll(nodes => nodes.map(node => ({
        actor: node.dataset.promptActor, count: Number(node.dataset.count), value: node.querySelector(".percentage-value").textContent,
        fraction: Number(node.querySelector(".percentage-bar").dataset.fraction), width: parseFloat(node.querySelector(".percentage-bar").style.width),
        label: node.querySelector(".percentage-label").textContent.trim(),
    })));
    if (total) {
        // Every prompt is Human or Agent. Prompts WIRE couldn't read are counted as a WIRE problem, never as a third row.
        // A sender with no matching prompts has no row; its definition stays in help and Filters.
        const shown = [["user", "Human prompts"], ["agent", "Agent prompts"]].filter((_, index) => counts[index] > 0);
        assert.deepEqual(rows.map(row => row.actor), shown.map(([actor]) => actor));
        assert.deepEqual(rows.map(row => row.count), counts.slice(0, 2).filter(count => count > 0));
        assert.deepEqual(rows.map(row => row.label), shown.map(([, label]) => label));
        const problem = widget.locator(".problem-message");
        if (counts[2]) await expect(problem).toContainText(`WIRE couldn't read who sent ${counts[2]} of these prompts.`);
        else await expect(problem).toHaveCount(0);
        for (const row of rows) {
            assert.equal(row.value, `${Number((row.count / total * 100).toFixed(1))}% (${row.count})`);
            assert.equal(row.fraction, row.count / total);
            assert.ok(Math.abs(row.width - row.fraction * 100) < .0001, "CSS percentage serialization keeps its available precision");
        }
    } else assert.deepEqual(rows, []);
    assert.equal(await widget.locator(".percentage-content a").count(), rows.length);
    assert.equal(await widget.locator(".percentage-content :is(button,svg:not([aria-hidden=true]))").count(), 0);
    if (total) await expect(widget.getByRole("link", { name: "View trend: Prompt authors" })).toBeVisible();
    return rows;
}
async function revealCard(page, index) {
    const card = page.locator(`[data-view-key="request:prompt-widget-${index}"]`);
    for (const direction of ["1", "1", "-1", "-1", "-1", "-1"]) {
        if (await card.count()) break;
        const button = page.locator(`#activityView [data-page-direction="${direction}"]`);
        if (await button.isEnabled()) { await button.click(); await settle(page); }
    }
    await expect(card).toHaveCount(1);
    return card;
}
async function reset(page) {
    await openAnalyzeFilters(page);
    await page.locator("#resetView").click();
    await closeAnalyzeFilters(page);
}
async function capture(page, name) {
    if (!proof) return;
    await mkdir(proof, { recursive: true });
    await page.evaluate(() => scrollTo(0, 0));
    await settle(page);
    await page.screenshot({ path: path.join(proof, name + "-context.png") });
    await page.locator(".analyze-dashboard").screenshot({ path: path.join(proof, name + "-dashboard.png") });
}

test("a disputed canonical origin is a WIRE problem through filters and the actual reader, never a third sender", { timeout: 45000 }, async t => {
    const { page, widget } = await setup(t, { disputedOrigin: true });
    await exact(page, widget, [5, 5, 7], 36);
    for (const index of [0, 1]) {
        const card = await revealCard(page, index);
        await expect(card.locator(".request-card-author")).toHaveText("Prompt");
        await expect(card.locator(".problem-message")).toContainText("WIRE couldn't read who sent this prompt.");
        await card.locator(".card-glance-open").press("Enter");
        await expect(page.locator("#contextSidebar")).toBeVisible();
        await expect(page.locator("#contextSidebar [data-prompt-actor=unknown]:not(.visually-hidden)")).toHaveText("Prompt");
        await page.locator("#closeContextSidebar").click();
        await expect(page.locator("#contextSidebar")).toBeHidden();
    }
    // A list opened while the read is pending stays open when it lands: same highlight and focus, new counts.
    let release;
    await page.route("**/api/snapshot", async route => { await new Promise(resolve => { release = resolve; }); await route.continue(); }, { times: 1 });
    await selectActivityOption(page, "promptAuthorFilter", "agent");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "true");
    const outcome = page.locator("[data-select-id=outcomeFilter]"), count = value => page.locator(`.select-popup .select-option[data-value=${value}] .select-option-count`);
    await outcome.click();
    await page.keyboard.press("ArrowDown");
    const highlighted = await outcome.getAttribute("aria-activedescendant");
    assert.ok(highlighted);
    await expect(count("failure")).toHaveText("18");
    await expect.poll(() => typeof release).toBe("function");
    release();
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(count("failure")).toHaveText("4");
    await expect(count("success")).toHaveText("6");
    await expect(outcome).toHaveAttribute("aria-expanded", "true");
    await expect(outcome).toHaveAttribute("aria-activedescendant", highlighted);
    await expect(outcome).toBeFocused();
    await page.keyboard.press("Escape");
    await selectActivityOption(page, "outcomeFilter", "failure");
    await exact(page, widget, [0, 2, 0], 4);
});

test("retained origin causes reach the reader without changing author shares or recorded outcomes", { timeout: 45000 }, async t => {
    const { page, widget } = await setup(t, { qualifiedIssues: true });
    await exact(page, widget, [6, 6, 6], 36);
    await page.locator("#openChartReference").click();
    await page.locator('#chartReferenceTopics button[data-reference-topic="authors"]').click();
    const summary = page.getByRole("region", { name: "Why WIRE couldn't read the sender" });
    await expect(summary).toContainText("Copilot saved this message in a layout WIRE can't check for a sender.");
    await expect(summary).toContainText("1 interaction (saved rule v10)");
    await expect(summary).toContainText(`View revision ${await page.locator("#promptAuthorSummary").getAttribute("data-revision")}`);
    await page.locator("#analyzeResultsSection").click();
    for (const [index, reason, width, theme] of [
        [14, "Copilot saved this message in a layout WIRE can't check for a sender.", 1440, "light"],
        [11, "Copilot added context before the prompt that WIRE can't check for a sender.", 390, "dark"],
    ]) {
        await chooseTheme(page, theme);
        await page.setViewportSize({ width, height: 1100 });
        const card = await revealCard(page, index);
        await expect(card.getByText(reason, { exact: true })).toBeVisible();
        await card.locator(".card-glance-open").press("Enter");
        await expect(page.locator("#contextSidebar")).toBeVisible();
        await expect(page.locator("#contextSidebar .reader-sender-problem .problem-message-detail")).toContainText(reason);
        const firstCall = page.locator("#contextSidebar .reader-call-toggle").first();
        await expect(firstCall).toContainText("Call #1");
        await expect(firstCall).toContainText(index === 14 ? "1 tool call completed" : "1 tool call failed");
        await page.getByRole("navigation", { name: "In this interaction" }).getByRole("button", { name: "Source", exact: true }).click();
        await expect(page.locator('[data-reader-section="source"]')).toContainText(index === 14 ? "Saved author rule v10" : "Author rule version unavailable");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await capture(page, `origin-issue-${index}-${width}`);
        await page.locator("#closeContextSidebar").click();
        await expect(page.locator("#contextSidebar")).toBeHidden();
    }
});

test("a direct link for one call does not verify the sender or the other calls in the group", async t => {
    const { page } = await setup(t, { mixedLinks: true });
    await (await revealCard(page, 2)).locator(".card-glance-open").press("Enter");
    const reader = page.locator("#contextSidebar");
    await reader.locator(".reader-section-jumps").getByRole("button", { name: "Source", exact: true }).click();
    await expect(reader.locator(".reader-record-limits").first()).toContainText("Copilot linked 1 of 3 tool calls directly to the prompt.");
    await expect(reader.locator(".reader-record-limits").first()).toContainText("No direct link was retained for the others.");
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator('[data-view-key="request:prompt-widget-2"] .request-card-author')).toHaveText("Prompt");
});

test("ordinary Analyze shows complete prompt origins through filters, paging, guide and composed layouts", { timeout: 120000 }, async t => {
    const { page, widget } = await setup(t), evidence = [];
    await expect(widget).toHaveAccessibleName("Prompt authors");
    evidence.push({ state: "all", rows: await exact(page, widget, [6, 6, 6], 36) });
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(8);
    await page.locator('#activityView [data-page-direction="1"]').click();
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(8);
    await exact(page, widget, [6, 6, 6], 36);
    await page.locator('#activityView [data-page-direction="1"]').click();
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(2);
    await exact(page, widget, [6, 6, 6], 36);
    await selectActivityOption(page, "dateFilter", "day");
    await exact(page, widget, [1, 1, 1], 6);
    await reset(page);
    await selectActivityOption(page, "outcomeFilter", "failure");
    await selectActivityOption(page, "serviceAssociationFilter", "Mail");
    await selectActivityOption(page, "toolFilter", "workiq-fetch");
    await exact(page, widget, [2, 1, 1], 7);
    await selectActivityOption(page, "promptAuthorFilter", "user");
    await exact(page, widget, [2, 0, 0], 2);
    await closeAnalyzeFilters(page);
    await expect(page.locator("#activityList [data-prompt-actor=user]")).toHaveCount(2);
    await reset(page);
    assert.deepEqual(await page.locator("#promptAuthorFilter option").allTextContents(), ["Human prompts", "Agent prompts"]);
    await capture(page, "unverified-light");
    await page.locator("#openChartReference").click();
    const topic = page.locator('#chartReferenceTopics button[data-reference-topic="authors"]');
    await topic.hover();
    await topic.focus();
    await expect(topic).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#chartReferenceExplanation")).toContainText("One originating prompt per matching interaction, across all pages.");
    await page.locator("#chartReferenceShowData").click();
    await expect(page.locator("#chartReferenceData tbody th")).toHaveText(["Human prompts", "Agent prompts"]);
    await expect(page.locator("#chartReferenceData tbody td")).toHaveText(["6", "33.3%", "6", "33.3%"]);
    await expect(page.locator("#chartReferenceData caption")).toContainText("WIRE couldn't read who sent 6 of them.");
    await page.locator("#chartReferenceData summary").click();
    await expect(page.locator("#chartReferenceData")).toContainText("missing text alone does not change authorship");
    await page.locator("#analyzeResultsSection").click();
    await expect(page.locator("#meaning")).toBeHidden();
    await expect(page.locator("#openChartReference")).toBeFocused();
    let release;
    await page.route("**/api/snapshot", async route => {
        await new Promise(resolve => { release = resolve; });
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Invented scope read failure" }) });
    }, { times: 1 });
    await selectActivityOption(page, "dateFilter", "day");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "true");
    await expect(widget).toHaveAttribute("data-total", "18");
    await expect.poll(() => typeof release).toBe("function");
    release();
    await settle(page);
    await expect(widget).toHaveAttribute("data-total", "18");
    await expect(page.locator("#periodResult")).toContainText("Previous results");
    await selectActivityOption(page, "dateFilter", "day");
    await exact(page, widget, [1, 1, 1], 6);
    await reset(page);
    for (const theme of ["light", "dark"]) for (const [width, scale] of [[1440, 100], [768, 100], [390, 100], [390, 200]]) {
        await page.setViewportSize({ width, height: 1100 });
        await chooseTheme(page, theme);
        await page.evaluate(scale => { document.documentElement.style.fontSize = scale + "%"; }, scale);
        await exact(page, widget, [6, 6, 6], 36);
        const geometry = await widget.evaluate(node => {
            const text = [...node.querySelectorAll(".percentage-label,.percentage-value,.percentage-denominator")];
            const boxes = [...document.querySelectorAll(".analyze-outcome-summary,.analyze-chart-main,#percentageCharts .percentage-card")]
                .map(item => ({ key: item.dataset.breakdown, ...item.getBoundingClientRect().toJSON() }));
            return { overflow: document.documentElement.scrollWidth > innerWidth + 1, boxes,
                clipped: text.filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.textContent),
                fontLoaded: document.fonts.check('16px "Asta Sans"'),
                background: getComputedStyle(node).backgroundColor,
                textColors: [...node.querySelectorAll("h3,.percentage-label,.percentage-value strong,.percentage-value span,.percentage-denominator")]
                    .map(item => ({ text: item.textContent, color: getComputedStyle(item).color })),
                labelColors: [...node.querySelectorAll(".percentage-label")].map(item => getComputedStyle(item).color),
                barColors: [...node.querySelectorAll(".percentage-bar")].map(item => getComputedStyle(item).backgroundColor) };
        });
        assert.equal(geometry.overflow, false); assert.deepEqual(geometry.clipped, []); assert.equal(geometry.fontLoaded, true);
        assert.deepEqual(geometry.barColors, geometry.labelColors, "Marks reuse the card's author colors");
        for (const { text, color } of geometry.textColors) {
            assert.ok(contrast(color, geometry.background) >= 4.5, `${theme}: ${text} remains readable`);
        }
        for (const [index, a] of geometry.boxes.entries()) for (const b of geometry.boxes.slice(index + 1)) {
            assert.ok(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);
        }
        evidence.push({ state: `${theme}-${width}-${scale}`, geometry });
        await capture(page, `${theme}-${width}-${scale}`);
    }
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await chooseTheme(page, "light");
    await page.locator("#activityList .card-glance-open").first().press("Enter");
    await expect(page.locator("#contextSidebar")).toBeVisible();
    await capture(page, "reader-light");
    await page.locator("#closeContextSidebar").click();
    await page.locator("#navigationCollapse").click();
    await capture(page, "sidebar-collapsed-light");
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2026-10-14");
    await page.locator("#toFilter").fill("2026-10-14");
    await page.locator("#applyDates").click();
    await selectActivityOption(page, "promptAuthorFilter", "user");
    await closeAnalyzeFilters(page);
    await exact(page, widget, [1, 0, 0], 1);
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme); await capture(page, "sparse-" + theme);
    }
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill("2020-01-01");
    await page.locator("#toFilter").fill("2020-01-02");
    await page.locator("#applyDates").click();
    await exact(page, widget, [0, 0, 0], 0);
    await expect(widget).toBeHidden();
    await expect(widget.locator(".percentage-empty")).toHaveText("No matching interactions.");
    if (proof) await writeFile(path.join(proof, "journey.json"), JSON.stringify(evidence, null, 2));
});

test("literal analytical Search admits whole prompt origins; unavailable coverage never becomes zero", { timeout: 60000 }, async t => {
    const { page, widget } = await setup(t, { completeSearch: true });
    await page.locator("#wireSearch").fill("planning item");
    await selectActivityOption(page, "wireSearchType", "interaction");
    await selectActivityOption(page, "wireSearchScope", "analysis");
    await page.locator("#wireSearch").focus();
    await expect(page.locator("#activityListScope")).toContainText("Search applied");
    await exact(page, widget, [5, 5, 6], 33);
    await page.locator("#wireSearch").fill("NO-CEDAR-MATCH");
    await expect(page.locator("#wireSearchStatus")).toContainText("No matches");
    await exact(page, widget, [0, 0, 0], 0);
    await page.locator("#wireSearchClear").click();
    await exact(page, widget, [6, 6, 6], 36);
    const partial = await setup(t);
    await partial.page.locator("#wireSearch").fill("Cedar");
    await selectActivityOption(partial.page, "wireSearchScope", "analysis");
    await partial.page.locator("#wireSearch").focus();
    await expect(partial.page.locator("#wireAnalysisSearchNotice")).toContainText("counts and Current reports aren't shown");
    await expect(partial.widget).toBeHidden();
});
