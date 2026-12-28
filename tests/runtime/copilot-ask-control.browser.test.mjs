import test from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { retainEvent } from "../../lib/collector.mjs";
import { extractScenarios, managedErrorServers } from "../../lib/history.mjs";
import { searchFixture, searchRecords } from "../search/live-search-fixture.mjs";
import { chooseTheme } from "../support/helpers.mjs";
import { contrast, measureControlSurface } from "../support/color-measurements.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { createCurrentView } from "../../plugin/com.github.copilot/extensions/wire/wire-current-view.mjs";

// One invented interaction whose three Work IQ calls failed, as on the Dec 3 card the user asked about.
// With `earlier`, a preceding request adds one more workiq-ask timeout and two workiq-fetch calls that
// worked, so the card's facts use each wording: a recurring share, "None of the other N" and "The one other".
function failedInteraction({ earlier = false } = {}) {
    const at = s => `2026-10-01T12:${String(s).padStart(2, "0")}:00.000Z`, server = "cc-invented";
    const call = (id, tool, s, ms, message) => [
        { id: `start-${id}`, type: "tool.execution_start", timestamp: at(s), data: { toolCallId: id, toolName: `${server}-${tool}`,
            mcpServerName: server, mcpToolName: tool, arguments: { query: "Invented core identity link" } } },
        { id: `end-${id}`, type: "tool.execution_complete", timestamp: new Date(Date.parse(at(s)) + ms).toISOString(),
            data: { toolCallId: id, success: false, error: { code: "failure", message: `MCP server '${server}': ${message}` } } }];
    const worked = (id, tool, s) => [
        { id: `start-${id}`, type: "tool.execution_start", timestamp: at(s), data: { toolCallId: id, toolName: `${server}-${tool}`,
            mcpServerName: server, mcpToolName: tool, arguments: { query: "Invented notes" } } },
        { id: `end-${id}`, type: "tool.execution_complete", timestamp: at(s + 1), data: { toolCallId: id, success: true, result: { content: "Invented result" } } }];
    const events = [
        ...(earlier ? [
            { id: "prompt-0", type: "user.message", timestamp: at(0), data: { content: "Summarize the invented launch notes." } },
            ...call("earlier-ask", "ask", 1, 90500, "McpError: MCP error 1004: Work IQ took too long to respond"),
            ...worked("earlier-fetch-1", "fetch", 3), ...worked("earlier-fetch-2", "fetch", 5),
        ] : []),
        { id: "prompt-1", type: "user.message", timestamp: at(10), data: { content: "Find the invented core identity link." } },
        ...call("slow-search", "retrieve", 11, 91091, "McpError: MCP error 1004: Work IQ took too long to respond"),
        ...call("slow-ask", "ask", 13, 90610, "McpError: MCP error 1004: Work IQ took too long to respond"),
        ...call("proxy", "fetch", 15, 333, "McpError: MCP error 1004: Connector proxy unavailable"),
        // One call that worked, so the reader opened on the failures also offers "Show full activity".
        ...worked("ok", "retrieve", 17),
    ];
    const ids = new Set(events.filter(e => e.type === "tool.execution_start").map(e => e.id)), servers = managedErrorServers(events, [], ids);
    const retained = events.map(e => retainEvent(e, {}, { managedWorkIqEventIds: ids, managedErrorServers: servers }));
    return extractScenarios(retained, { sessionId: "invented-session", managedWorkIqEventIds: [...ids] }, at(0), at(30)).scenarios;
}

test("inside Copilot, one control on each row and the reader heading asks about all its problems at once", { timeout: 180000 }, async t => {
    const app = await searchFixture(t, { records: failedInteraction(), frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(app.runtime.url);
    const plain = page.locator("#activityList article").filter({ hasText: "Find the invented core identity link." });
    await expect(plain.locator(".card-failure .card-outcome-face")).toHaveText("3 of 4 tool calls failed");
    await expect(page.getByRole("button", { name: /Ask the WIRE agent/ }), "browser WIRE never offers the Copilot action").toHaveCount(0);

    const asked = [];
    const panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => app.runtime.url,
        ask: async request => { asked.push(request); return { ok: true }; } });
    t.after(() => panels.close());
    const copilot = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    copilot.on("pageerror", error => errors.push(error.message));
    await copilot.goto(await panels.panelUrl(null, { ready: true }));
    const wire = copilot.frameLocator("#wire");
    const card = wire.locator("#activityList article").filter({ hasText: "Find the invented core identity link." });
    const ask = card.locator(".card-glance-outcome").getByRole("button", { name: "Ask the WIRE agent about all 3 problems on this card" });
    await expect(ask).toBeVisible();
    await expect(card.getByRole("button", { name: /Ask the WIRE agent/ }), "one control per card").toHaveCount(1);

    // Hover shows what one click does; keyboard focus is visible and different from hover.
    await ask.hover();
    await expect(wire.locator("#evidence-tooltip")).toHaveText("Ask the WIRE agent about all 3 problems on this card. It answers in your Copilot chat.");
    const hovered = await ask.evaluate(measureControlSurface);
    await copilot.mouse.move(0, 0);
    const rest = await ask.evaluate(measureControlSurface);
    assert.notEqual(hovered.face, rest.face, "hover tints the face");
    assert.equal(await ask.evaluate(node => getComputedStyle(node).textDecorationLine), "none", "no underline on hover");
    const row = card.getByRole("link", { name: /^Open interaction: .*Opens on its failed calls$/ });
    await row.focus();
    await copilot.keyboard.press("Tab");
    await expect(ask).toBeFocused();
    const focused = await ask.evaluate(node => ({ visible: node.matches(":focus-visible"), outline: getComputedStyle(node).outlineStyle }));
    assert.deepEqual(focused, { visible: true, outline: "solid" });

    // One click sends every failed call on the card in one request, and focus stays on the control.
    await copilot.keyboard.press("Enter");
    await expect(card.locator(".ask-agent-status")).toHaveText("Sent. The WIRE agent answers in your chat.");
    await expect(ask).toHaveText("Sent to your chat");
    await expect(ask).toBeFocused();
    assert.equal(asked.length, 1);
    assert.match(asked[0].record, /^interaction-bookmark-v2-[0-9a-f]{32}$/);
    assert.deepEqual(asked[0].calls.map(call => [call.number, call.tool, call.toolCallId]),
        [[1, "workiq-retrieve", "slow-search"], [2, "workiq-ask", "slow-ask"], [3, "workiq-fetch", "proxy"]]);
    assert.doesNotMatch(JSON.stringify(asked), /invented core identity|took too long/i, "only references leave WIRE");
    await copilot.keyboard.press("Enter");
    assert.equal(asked.length, 1, "a sent request isn't sent twice");
    // The control sits under the outcome badge at its width, their glyphs on one vertical axis.
    const onHeadingLine = async () => {
        const [badge, control] = await Promise.all([card.locator(".card-outcome-face .wire-icon").boundingBox(), ask.locator(".wire-icon").boundingBox()]);
        return Math.abs((badge.x + badge.width / 2) - (control.x + control.width / 2)) < 1 && control.y > badge.y;
    };
    const shots = process.env.WIRE_ASK_SHOTS;
    if (shots) await mkdir(shots, { recursive: true });
    for (const mode of shots ? ["light", "dark"] : []) {
        await wire.locator("html").evaluate((node, mode) => { node.dataset.evidenceTheme = mode; }, mode);
        await card.screenshot({ path: path.join(shots, `layout-card-desktop-${mode}.png`) });
    }
    await wire.locator("html").evaluate(node => { node.dataset.evidenceTheme = "light"; });
    // WIRE_ASK_LAYOUT_BEFORE records screenshots of an earlier build without failing on its layout.
    const layout = process.env.WIRE_ASK_LAYOUT_BEFORE ? () => {} : assert.ok;
    layout(await onHeadingLine(), "desktop: control under the badge on one glyph axis");

    // The reader's failed-calls heading has the same single control; the per-call buttons are gone.
    await row.press("Enter");
    const reader = wire.locator('[data-tool-call-id="slow-search"]');
    await expect(reader.locator(".reader-failure-guide")).toBeVisible();
    const readerAsk = wire.locator(".reader-section-actions").getByRole("button", { name: "Ask the WIRE agent about all 3 problems on this card" });
    await expect(readerAsk).toBeVisible();
    await expect(wire.locator("#contextSidebar").getByRole("button", { name: /Ask the WIRE agent/ }), "one control in the reader").toHaveCount(1);
    await expect(wire.locator(".reader-failure-guide button")).toHaveCount(0);
    await readerAsk.click();
    await expect.poll(() => asked.length).toBe(2);
    assert.deepEqual(asked[1].calls.map(call => call.toolCallId), ["slow-search", "slow-ask", "proxy"]);
    await expect(readerAsk).toBeFocused();

    // With the reader open the row narrows: the control stays under the badge, and the reader
    // heading stays on one line while its actions wrap below it when they can't fit beside it.
    const heading = wire.locator('[data-reader-section="activity"] .reader-section-toggle>span');
    const oneLine = async node => node.evaluate(element => element.getClientRects().length === 1
        && element.getBoundingClientRect().height < parseFloat(getComputedStyle(element).lineHeight) * 1.5);
    for (const width of [1280, 1100]) {
        await copilot.setViewportSize({ width, height: 1000 });
        await expect(readerAsk).toBeVisible();
        await expect(wire.locator(".reader-section-actions").getByRole("link", { name: "Show full activity" })).toBeVisible();
        for (const mode of shots ? ["light", "dark"] : []) {
            await wire.locator("html").evaluate((node, mode) => { node.dataset.evidenceTheme = mode; }, mode);
            await copilot.screenshot({ path: path.join(shots, `layout-reader-open-${width}-${mode}.png`) });
        }
        await wire.locator("html").evaluate(node => { node.dataset.evidenceTheme = "light"; });
        layout(await oneLine(heading), `${width}: "3 failed calls" stays on one line`);
        layout(await onHeadingLine(), `${width}: the row's control stays under the badge on one glyph axis`);
    }
    await copilot.setViewportSize({ width: 1280, height: 1000 });

    // Readable in every palette, Light and Dark: label on its face, and the edge against the card.
    for (const palette of ["petrol", "linen", "blue", "field", "midnight", "github", "copilot", "schematic"]) for (const mode of ["light", "dark"]) {
        // The framed WIRE keeps its own appearance preference, so choose it there.
        const frame = copilot.frames().find(item => item.url().startsWith(app.runtime.url));
        await frame.goto(app.runtime.url + "settings?section=themes");
        await chooseTheme(frame, mode);
        await frame.locator(`.palette-option:has(#palette-${palette})`).click();
        await expect(frame.locator("html")).toHaveAttribute("data-evidence-palette", palette);
        await frame.goto(app.runtime.url);
        await expect(ask).toBeVisible();
        await expect(wire.locator("html")).toHaveAttribute("data-evidence-theme", mode);
        for (const state of ["rest", "hover"]) {
            if (state === "hover") await ask.hover(); else await copilot.mouse.move(0, 0);
            const paint = await ask.evaluate(measureControlSurface);
            assert.ok(contrast(paint.ink, paint.face) >= 4.5, `${palette}/${mode} ${state} label ${paint.ink} on ${paint.face}`);
            assert.ok(contrast(paint.border, paint.backdrop) >= 3, `${palette}/${mode} ${state} edge ${paint.border} on ${paint.backdrop}`);
        }
        if (shots && palette === "petrol") {
            await card.screenshot({ path: path.join(shots, `ask-card-${mode}.png`) });
        }
    }
    assert.deepEqual(errors, []);
});

test("the WIRE panel tells the agent which cards are on screen and which one the user clicked", { timeout: 60000 }, async t => {
    const records = [...failedInteraction(), ...searchRecords(2)];
    const app = await searchFixture(t, { records, frontend: "react", reply: false });
    const views = [];
    const panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => app.runtime.url,
        onView: (...report) => { views.push(report); current.update(...report); } });
    t.after(() => panels.close());
    const origin = app.runtime.url.replace(/\/$/, "");
    const evidence = createWireEvidence({ findWire: async () => ({ origin }) });
    const current = createCurrentView({ evidence, findWire: async () => ({ origin }) });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const copilot = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await copilot.goto(await panels.panelUrl(null, { ready: true }));
    const wire = copilot.frameLocator("#wire");
    const card = wire.locator("#activityList article").filter({ hasText: "Find the invented core identity link." });
    await expect(card).toBeVisible();
    const record = await card.getAttribute("data-interaction-record");
    assert.match(record, /^interaction-bookmark-v2-[0-9a-f]{32}$/);
    // Analyze opens on Interactions with the cards in view: from the first report, before any scroll, the agent knows them.
    await expect.poll(() => views.at(-1)?.[2]?.cards?.includes(record)).toBe(true);
    assert.ok(views.at(-1)[2].listed.includes(record));
    let seen = await current.describe();
    assert.equal(seen.cardsWithProblems, 1);
    assert.match(seen.note, /^One card on screen has problems/);
    // Scrolled past the cards (to the charts below them): no card on screen, and the page's cards still stand in, said as out of view.
    const frame = copilot.frames().find(item => item.url().startsWith(app.runtime.url));
    await frame.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
    await expect.poll(() => views.at(-1)?.[2]?.cards?.length).toBe(0);
    assert.ok(views.at(-1)[2].listed.includes(record), "a card on the page but out of view is still listed");
    seen = await current.describe();
    assert.equal(seen.cardsWithProblems, 1);
    assert.match(seen.note, /^One card on this page but not in view right now has problems/);
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => views.at(-1)?.[2]?.cards?.includes(record)).toBe(true);
    assert.ok(views.every(([path]) => !/invented/i.test(path)), "the panel receives addresses, not recorded text");
    seen = await current.describe();
    assert.equal(seen.page, "Analyze");
    assert.equal(seen.cardsWithProblems, 1);
    assert.deepEqual(seen.cards.find(item => item.record === record) && { problems: seen.cards.find(item => item.record === record).problems,
        failed: seen.cards.find(item => item.record === record).failed }, { problems: 3, failed: 3 });
    assert.match(seen.note, /One card on screen has problems/);
    await card.locator(".card-outcome-face").click();
    await expect.poll(() => views.at(-1)?.[2]?.focused).toBe(record);
    seen = await current.describe();
    assert.equal(seen.focused.interactionId, records[0].scenarioId);
    assert.equal(seen.focused.calls, 4);
    assert.deepEqual(seen.focused.problemTools.sort(), ["workiq-ask", "workiq-fetch", "workiq-retrieve"]);
});

test("the WIRE agent gets the card's own Problem sentences, word for word", { timeout: 60000 }, async t => {
    const records = failedInteraction({ earlier: true });
    const app = await searchFixture(t, { records, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await page.goto(app.runtime.url);
    const card = page.locator("#activityList article").filter({ hasText: "Find the invented core identity link." });
    // The badge counts the failures; the completion sentence and each group's counted facts are in the calls reader.
    await expect(card.locator(".card-problem-area")).toHaveCount(0);
    await card.getByRole("link", { name: /Opens on its failed calls$/ }).click();
    await expect(page.locator(".reader-failure-facts .reader-failure-sentences").first()).toBeVisible();
    const run = await page.locator(".reader-failure-run").textContent();
    const shownInWire = await page.locator(["slow-search", "slow-ask", "proxy"].map(id => `[data-tool-call-id="${id}"] .reader-failure-facts .reader-failure-sentences`).join(",")).allTextContents();
    const origin = app.runtime.url.replace(/\/$/, "");
    const evidence = createWireEvidence({ findWire: async () => ({ origin }) });
    const facts = (await evidence.getInteraction({ record: await card.getAttribute("data-interaction-record") })).failureFacts;
    // The agent's sentences are WIRE's sentences: one formatter, no copy that can drift.
    assert.equal(facts.shown.completion, run);
    assert.deepEqual(facts.shown.failures.map(entry => entry.sentences.join(" ")).filter(Boolean).sort(), shownInWire.map(text => text.trim()).sort());
    const ids = ["slow-search", "slow-ask", "proxy"];
    const insightsInWire = await page.locator(ids.map(id => `[data-tool-call-id="${id}"] .reader-failure-insight`).join(",")).allTextContents();
    assert.ok(insightsInWire.length > 0);
    assert.deepEqual(facts.shown.failures.filter(entry => entry.toolCallIds.some(id => ids.includes(id)))
        .flatMap(entry => entry.insights.map(({ lead, text }) => `${lead}: ${text}`)).sort(), insightsInWire.map(text => text.trim()).sort());
    // Each wording, with its verb: a recurring share, "in the one other …" and "among the other N …".
    const all = shownInWire.join("\n");
    assert.match(run, /^Tool calls completed in this request: 25% \(1 of 4\)\.$/);
    assert.match(all, /Of the workiq-ask calls WIRE kept since \w+ \d+, 100% \(2 of 2\) timed out, in 2 requests/);
    assert.match(all, /WIRE found no recorded match for this failure in the one other workiq-retrieve call WIRE kept since \w+ \d+\./);
    assert.match(all, /WIRE found no recorded match for this failure among the other 2 workiq-fetch calls WIRE kept since \w+ \d+\./);
    assert.doesNotMatch(all, /workiq-fetch calls WIRE kept since \w+ \d+, \d/, "a first-time failure isn't presented as a recurring share");
});