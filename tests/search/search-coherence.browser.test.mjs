import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { searchFixture, searchRecords } from "./live-search-fixture.mjs";
import { chooseTheme, openSearchFilters, selectActivityOption } from "../support/helpers.mjs";
import { contrast } from "../support/color-measurements.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { uxIconSources } from "../../web/ux-icons.mjs";

test("Search removes caption recitals without merging the interaction and its real action", { timeout: 30000 }, async t => {
    const records = searchRecords(1), cleanup = [], errors = [], nonlocal = [], opens = [];
    records[0].userPrompt.text = "Who can review the dashboard layout for NOVA?";
    records[0].sourceSessionName = "Who can review the dashboard layout for NOVA";
    records[0].followUpPrompts = []; records[0].httpRecords = [];
    records[0].toolCalls[0] = { ...records[0].toolCalls[0], tool: "workiq-ask", requestArgs: {}, requestedApiPath: null, apiResults: [] };
    let app, browser, page, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close();
        for (const fn of cleanup) await fn();
        if (registered) { assert.deepEqual(errors, []); assert.deepEqual(nonlocal, []); }
    });
    app = await searchFixture({ after: fn => cleanup.push(fn) }, { records });
    browser = await chromium.launch(); page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.url().endsWith("/api/search/open")) opens.push(request.postDataJSON().id); });
    await page.route("**/*", route => {
        if (new URL(route.request().url()).origin !== new URL(app.runtime.url).origin) {
            nonlocal.push(route.request().url()); return route.abort();
        }
        return route.continue();
    });
    registered = true;
    await page.goto(app.runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => [...document.fonts].some(face => face.family.includes("Asta Sans") && face.status === "loaded")),
        "A declared family alone must not conceal a fallback font");
    const input = page.locator("#wireSearch"), rows = page.locator(".wire-search-hit");
    const interaction = rows.filter({ has: page.locator(".wire-search-title", { hasText: records[0].userPrompt.text }) });
    const action = rows.filter({ has: page.locator(".wire-search-title", { hasText: /^workiq-ask$/ }) });
    let identities;
    for (const theme of ["light", "dark"]) for (const [width, scale] of [[1440, 1], [375, 2]]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await chooseTheme(page, theme);
        await input.fill("NOVA"); await expect(rows).toHaveCount(2);
        const current = await rows.evaluateAll(nodes => nodes.map(node => node.dataset.searchId));
        if (identities) assert.deepEqual(current, identities); else identities = current;
        await expect(interaction.locator(".wire-search-source")).toHaveCount(0);
        await expect(interaction.locator(".wire-search-title mark")).toHaveText("NOVA");
        await expect(action.locator(".wire-search-source")).toHaveText(records[0].sourceSessionName);
        await expect(action.locator(".wire-search-source mark")).toHaveText("NOVA");
        await expect(action.locator(".wire-search-kind")).toHaveText("Work IQ tool call");
        await expect(action.locator(".wire-search-outcome")).toHaveText("Tool completed");
        await openSearchFilters(page);
        await expect(page.locator("#wireSearchOptions,#wireSearchFilterSummary")).toHaveCount(0);
        const filterLayout = await page.evaluate(() => {
            const filters = document.querySelector(".wire-search-filters").getBoundingClientRect();
            const matches = document.querySelector("#wireSearchMatches").getBoundingClientRect();
            const panel = document.querySelector("#wireSearchPanel").getBoundingClientRect();
            return { beforeResults: filters.bottom <= matches.top, inside: filters.x >= panel.x && filters.right <= panel.right };
        });
        assert.deepEqual(filterLayout, { beforeResults: true, inside: true });
        for (const id of ["wireSearchScope", "wireSearchType"]) {
            await expect(page.locator("#" + id)).toHaveAttribute("data-select-presentation", "filter");
            const trigger = page.locator(`[data-select-id=${id}]`);
            await expect(trigger).toHaveClass(/select-trigger-filter/);
            const shared = await trigger.evaluate(node => {
                const reference = document.querySelector("#toolFilter-control");
                const shape = control => {
                    const css = getComputedStyle(control);
                    return [css.borderRadius, css.padding, css.minHeight, css.fontFamily, css.fontSize, css.fontWeight];
                };
                return { actual: shape(node), expected: shape(reference) };
            });
            assert.deepEqual(shared.actual, shared.expected, "Search uses the same filter bubble as the main activity filters.");
            await trigger.click();
            const popup = page.locator(".select-popup-filter:visible");
            await expect(popup).toBeVisible();
            const value = trigger.locator(".select-value");
            assert.equal(await value.evaluate(n => n.scrollWidth > n.clientWidth), false, "The chosen value fits the control");
            if (id === "wireSearchType") {
                // Result types are independent toggles applied as they change: no Apply step or separate select-all row.
                assert.equal(await popup.getByRole("listbox").getAttribute("aria-multiselectable"), "true");
                await expect(popup.locator(".select-option .select-toggle")).toHaveCount(11);
                await expect(popup.locator(".select-footer:visible,.select-draft-hint:visible,.select-validation:visible,.select-all:visible")).toHaveCount(0);
                await expect(popup.locator('.select-option[data-value=""]')).toHaveAttribute("aria-selected", "true");
            } else {
                await expect(popup.locator(".select-toggle,.select-footer,.select-draft-hint,.select-validation")).toHaveCount(0);
                assert.equal(await popup.getByRole("listbox").getAttribute("aria-multiselectable"), null);
                await expect(popup.locator('[aria-selected="true"] .select-check')).toBeVisible();
            }
            await trigger.press("Escape");
            await expect(trigger).toBeFocused(); await expect(popup).toHaveCount(0);
        }
        const typography = await page.locator("#wireSearch,.wire-search-title,.wire-search-kind,.wire-search-source,.wire-search-outcome,.wire-search-filters .select-trigger").evaluateAll(nodes =>
            nodes.filter(node => node.checkVisibility()).map(node => {
                const css = getComputedStyle(node);
                return { role: node.id || node.className, family: css.fontFamily, size: css.fontSize, weight: css.fontWeight };
            }));
        for (const part of typography) {
            assert.match(part.family, /^"Asta Sans"/);
            assert.equal(part.size, `${14 * scale}px`, part.role);
            assert.equal(part.weight, "400", part.role);
        }
        await input.focus(); await input.press("ArrowDown"); await expect(interaction).toBeFocused();
        const before = await interaction.boundingBox();
        await action.hover();
        const paint = await action.evaluate(node => {
            const css = getComputedStyle(node), before = getComputedStyle(node, "::before");
            const title = getComputedStyle(node.querySelector(".wire-search-title"));
            const outcome = getComputedStyle(node.querySelector(".wire-search-outcome"));
            return { fill: css.backgroundColor, before: before.backgroundColor, decoration: title.textDecorationLine,
                outcome: outcome.color, paper: getComputedStyle(document.querySelector("#wireSearchPanel")).backgroundColor };
        });
        assert.equal(paint.decoration, "none", "Search titles use restrained color feedback, not underlines");
        const surface = [paint.before, paint.fill, paint.paper].find(color => color !== "rgba(0, 0, 0, 0)");
        assert.ok(contrast(paint.outcome, surface) >= 4.5);
        assert.deepEqual(await interaction.boundingBox(), before, "A neighboring hover cannot move the reading layout");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await input.press("Escape");
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await input.focus(); await input.press("ArrowDown"); await interaction.press("Enter");
    await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", "request:search-0");
    await page.goBack(); await expect(interaction).toBeFocused();
    await expect(rows).toHaveCount(2);
    await action.tap();
    await expect(page.locator("#selectedCall")).toBeVisible();
    const target = new URL(page.url()).searchParams;
    await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", "request:search-0");
    assert.equal(target.has("layer"), false);
    const call = `call:${JSON.stringify([records[0].sourceSessionId, records[0].toolCalls[0].toolCallId])}`;
    await expect(page.locator("#selectedCall")).toHaveAttribute("data-action-id", call);
    await page.goBack(); await expect(action).toBeFocused();
    assert.deepEqual(opens, identities);
    assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.dataset.searchId)), identities);
});

test("Search action labels and glyphs use the real recorded-result layer contract", { timeout: 20000 }, async t => {
    const records = searchRecords(3), cleanup = [], results = createRecordedResults({ screen: true }), errors = [];
    records[0].toolCalls[0].toolSucceeded = false; records[0].toolCalls[0].reportedOutcome = "failed";
    records[1].toolCalls[0].toolSucceeded = null; records[1].toolCalls[0].reportedOutcome = "partial";
    records[2].toolCalls[0].toolSucceeded = null; records[2].toolCalls[0].reportedOutcome = "unknown";
    let app, browser, page, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); for (const fn of cleanup) await fn(); if (registered) assert.deepEqual(errors, []);
    });
    app = await searchFixture({ after: fn => cleanup.push(fn) }, { records, reply: false });
    browser = await chromium.launch(); page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        assert.equal(new URL(route.request().url()).origin, new URL(app.runtime.url).origin);
        return route.continue();
    });
    registered = true;
    await page.goto(app.runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    for (const [query, layer, key] of [["403", "http", "failure"], ["partial", "tool", "partial"], ["unknown", "tool", "unknown"]]) {
        await page.locator("#wireSearch").fill(query);
        await selectActivityOption(page, "wireSearchType", "action");
        const row = page.locator(".wire-search-hit"), expected = results.entries(layer, results.summarize([{ id: "fixture", outcome: key }]))[0];
        await expect(row).toHaveCount(1);
        await expect(row.locator(".wire-search-kind")).toHaveText(results.unit(layer, 1));
        await expect(row.locator(".wire-search-outcome")).toHaveText(expected.label);
        await expect(row.locator(".wire-search-outcome .wire-icon")).toHaveAttribute("data-lucide-icon", uxIconSources[expected.icon]);
        await expect(row.locator(".wire-search-outcome .wire-icon")).toHaveAttribute("data-icon-size", "16");
        await expect(row).toHaveAccessibleName(new RegExp(results.unit(layer, 1)));
        await expect(row).not.toContainText("#request");
        await expect(row).not.toContainText("call%3A");
        await expect(row.locator("mark")).not.toHaveCount(0);
    }
    await page.locator("#wireSearch").fill("success");
    const rows = page.locator(".wire-search-hit");
    await expect(rows).not.toHaveCount(0);
    const shown = await rows.evaluateAll(nodes => nodes.map(node => ({
        unit: node.querySelector(".wire-search-kind").textContent,
        outcome: node.querySelector(".wire-search-outcome").textContent.trim(),
    })));
    const layerForUnit = new Map(results.layers.map(layer => [results.unit(layer, 1), layer]));
    assert.ok(shown.some(row => row.unit === results.unit("reported-api", 1)));
    assert.ok(shown.some(row => row.unit === results.unit("http", 1)));
    for (const row of shown) assert.equal(row.outcome, results.labels(layerForUnit.get(row.unit)).success);
});

test("Search retires current review navigation without suppressing authorized frozen text", { timeout: 30000 }, async t => {
    const records = searchRecords(1), cleanup = [], errors = [], requests = [];
    records[0].userPrompt.text = "Historical note: AI reviews and Personal feedback were discussed during the invented release.";
    records[0].toolCalls[0].toolSucceeded = false;
    records[0].toolCalls[0].reportedOutcome = "failed";
    let app, browser, page, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close(); for (const fn of cleanup) await fn(); if (registered) assert.deepEqual(errors, []);
    });
    app = await searchFixture({ after: fn => cleanup.push(fn) }, { records, formats: ["html"], reply: false });
    const file = app.bundles[0].files["product-report.html"], bytes = await readFile(file);
    browser = await chromium.launch(); page = await browser.newPage({ reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await page.route("**/*", route => {
        assert.equal(new URL(route.request().url()).origin, new URL(app.runtime.url).origin);
        return route.continue();
    });
    registered = true;
    await page.goto(app.runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const input = page.locator("#wireSearch"), rows = page.locator(".wire-search-hit");
    for (const phrase of ["AI reviews", "Personal feedback"]) {
        for (const type of ["view", "setting"]) {
            await input.fill(phrase); await selectActivityOption(page, "wireSearchType", type);
            await expect(page.locator("#wireSearchStatus")).toHaveText(new RegExp(`^(?:No matches\\. Try different words\\.|No ${type}s match\\. \\d+ match(?:es are| is) in other types\\.)$`));
            await expect(rows).toHaveCount(0);
        }
        await selectActivityOption(page, "wireSearchType", "report");
        await expect(rows).toHaveCount(1);
        await expect(rows.locator(".wire-search-format")).toHaveCount(0);
        await expect(rows).toHaveAttribute("aria-label", /HTML/);
        await expect(rows.locator("mark")).toHaveText(phrase);
        await rows.click();
        await expect(page.frameLocator("#savedReportReader iframe").locator("body")).toContainText(records[0].userPrompt.text);
        assert.equal(requests.some(route => ["/api/report/open", "/api/artifact-file"].includes(route)), false);
        await page.getByRole("button", { name: "Back to search", exact: true }).click();
        await expect(rows).toBeFocused(); await expect(input).toHaveValue(phrase);
        await expect(page.locator("#wireSearchType")).toHaveValue("report");
        assert.deepEqual(await readFile(file), bytes);
    }
    await page.goto(app.runtime.url + "#analyze?layer=http");
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#layerFilter")).toHaveValue("http");
    await expect(page.locator("#activityListSummary")).toContainText("owned HTTP record");
    await input.focus();
    await input.fill("Failed calls"); await selectActivityOption(page, "wireSearchType", "view");
    await expect(rows).toHaveCount(1);
    await expect(rows.locator(".wire-search-title")).toHaveText("Failed calls");
    await rows.click();
    await expect(page.locator("#outcomeFilter")).toHaveValues(["failure"]);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(1);
    const destination = new URL(page.url()).searchParams;
    assert.equal(destination.has("mode") || destination.has("result"), false);
    await expect(page.locator("#layerFilter")).toHaveValue("tool");
    const call = `call:${JSON.stringify([records[0].sourceSessionId, records[0].toolCalls[0].toolCallId])}`;
    await expect(page.locator("#activityList article")).toHaveAttribute("data-view-key", "request:search-0");
    await expect(page.locator("#homeFindings")).toHaveCount(0);
    await page.goBack(); await expect(rows).toBeFocused();
    await expect(input).toHaveValue("Failed calls");
    await rows.click();
    await expect(page.locator("#outcomeFilter")).toHaveValues(["failure"]);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await page.locator("#activityList .card-glance-open").press("Enter");
    await expect(page.locator(`[data-action-id='${call}']`).first()).toBeVisible();
});
