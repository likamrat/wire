import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { reviewRecords } from "../support/frontend-fixture.mjs";
import { chooseTheme, navigateMain, navigateSettings, openAnalyzeFilters, closeAnalyzeFilters } from "../support/helpers.mjs";
import { prepareLandingReport, openReportSettings } from "../reports/report-journey-helpers.mjs";
import { contrast, rgb, measureChartPaint, measureControlSurface, visibleInk } from "../support/color-measurements.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { searchTypeLabels } from "../../web/search-types.mjs";
import { serviceIconSources } from "../../web/icon-roles.mjs";

const glyphTestTimeout = 180000;
const searchStates = ["queued", "ready", "refreshing", "building", "searching", "partial", "stale", "changing", "unavailable",
    "disconnected", "closed", "superseded", "incomplete", "no-match"];

test("purpose, identity and selection glyphs keep their meaning on each palette", { timeout: glyphTestTimeout }, async t => {
    // Leave the test runner time to report a stuck Search as the Mail step's own failure.
    const searchDeadline = Date.now() + glyphTestTimeout - 2000;
    const app = await searchFixture(t, { records: reviewRecords(), reply: false, frontend: "react" });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: {width:1360, height:960}, reducedMotion:"reduce" });
    // The visible failure with Retry is an outcome even when the internal state hook still says queued.
    const searchOutcome = () => page.evaluate(() => document.getElementById("wireSearchRetry")?.hidden === false ? "failed"
        : document.getElementById("wireSearchPanel")?.dataset.searchState ?? null);
    // Failure detail only: Search's public state and result counts by type, from fixed labels; never query text or hits.
    const searchState = async () => JSON.stringify(await page.evaluate(({ states, types }) => {
        const panel = document.getElementById("wireSearchPanel"), counts = {};
        for (const hit of document.querySelectorAll(".wire-search-hit")) {
            const type = types.includes(hit.dataset.searchType) ? hit.dataset.searchType : "other";
            counts[type] = (counts[type] ?? 0) + 1;
        }
        const current = panel?.dataset.searchState;
        return { state: current === undefined ? null : states.includes(current) ? current : "other", panelHidden: panel?.hidden ?? null,
            hitTypes: counts, retryShown: document.getElementById("wireSearchRetry")?.hidden === false };
    }, { states: searchStates, types: Object.keys(searchTypeLabels) }).catch(() => "unavailable"));
    await page.clock.setFixedTime(new Date("2026-11-18T16:00:00Z"));
    const rows = [], output = process.env.WIRE_GLYPH_PROOFS;
    if (output) await mkdir(output, { recursive:true });
    const url = app.runtime.url + "compare?aFrom=2026-11-10&aTo=2026-11-12&bFrom=2026-11-14&bTo=2026-11-16";
    for (const palette of ["petrol","linen","blue","field","midnight","github","copilot","schematic"]) for (const mode of ["light","dark"]) {
        await page.goto(app.runtime.url+"settings?section=themes"); await chooseTheme(page,mode);
        await page.locator(`.palette-option:has(#palette-${palette})`).click();
        await page.goto(url);
        const trigger = page.locator("#comparisonQuickChoice-control"), menu = page.locator(".select-popup:visible");
        await trigger.click();
        const glyph = role => `[data-icon-role="${role}"]`;
        async function paint(node, token, state, control = node) {
            await expect(node).toBeVisible();
            const { role, ink, expected, name } = await node.evaluate((n, key) => {
                const probe = document.createElement("span"); probe.hidden = true;
                probe.style.color = `var(${key})`; n.parentElement.append(probe);
                const expected = getComputedStyle(probe).color; probe.remove();
                return {role:n.dataset.iconRole, name:n.dataset.lucideIcon, ink:getComputedStyle(n).color, expected};
            }, token);
            assert.deepEqual(rgb(ink),rgb(expected),`${palette}/${mode} ${role} ${state}`);
            const { face } = await control.evaluate(measureControlSurface);
            const ratio = contrast(ink,face);
            assert.ok(ratio >= 3,`${palette}/${mode} ${role} on ${face}: ${ratio}`);
            rows.push({palette,mode,role,name,state,ink,face,ratio});
        }
        const option = value => menu.locator(`[role=option][data-value="${value}"]`);
        for (const [value,role,token] of [["all","report-all","--ink"],["errors","scope-issues","--warning"],
            ["completed","result-success","--tool-positive"],["mine","author-user","--screen-prompt-user"],
            ["agent","author-agent","--screen-prompt-agent"]]) {
            await paint(option(value).locator(glyph(role)),token,"menu",option(value));
        }
        await option("mine").hover();
        await paint(option("mine").locator(glyph("author-user")),"--screen-prompt-user","hover",option("mine"));
        await paint(option("all").locator(glyph("select-check")),"--accent","selected",option("all"));
        if (output) {
            await page.screenshot({path:path.join(output,`${palette}-${mode}.png`)});
            await menu.screenshot({path:path.join(output,`${palette}-${mode}-menu.png`)});
        }
        await option("completed").click();
        await expect(trigger).toContainText("Completed calls");
        await trigger.press("Enter");
        const chosen = option("completed");
        await expect(chosen).toHaveAttribute("aria-selected","true");
        await paint(chosen.locator(glyph("result-success")),"--tool-positive","selected",chosen);
        await paint(chosen.locator(glyph("select-check")),"--accent","selected",chosen);
        assert.notEqual(await chosen.locator(glyph("result-success")).getAttribute("data-lucide-icon"),
            await chosen.locator(glyph("select-check")).getAttribute("data-lucide-icon"));
        await trigger.press("Escape"); await expect(trigger).toBeFocused();
        await page.locator("#wireSearch").fill("Mail");
        // Search has no latency contract. Wait for this query's own outcome, up to the test's deadline, then require a
        // usable Mail result whose service row carries the canonical Mail glyph.
        let outcome = null;
        try {
            await expect.poll(async () => outcome = await searchOutcome(), { timeout: Math.max(1, searchDeadline - Date.now()) })
                .not.toMatch(/^(?:queued|searching|building|refreshing)$/);
        } catch (error) {
            throw new Error(`${palette}/${mode}: the Mail search was still "${outcome}" at the test deadline. Search: ${await searchState()}`, { cause: error });
        }
        const mail = page.locator('.wire-search-hit[data-search-type=service] [data-icon-role="service:mail"]').first();
        assert.ok(["ready", "partial"].includes(outcome) && await page.locator("#wireSearch").inputValue() === "Mail" && await mail.count() === 1,
            `${palette}/${mode}: the Mail search ended "${outcome}" without a usable Mail service result. Search: ${await searchState()}`);
        assert.equal(await mail.getAttribute("data-lucide-icon"), serviceIconSources.Mail, `${palette}/${mode}: the Mail service result shows another glyph`);
        await paint(mail,"--chart-service-mail-label","search");
    }
    if (output) await writeFile(path.join(output,"glyphs.json"),JSON.stringify(rows,null,2));
});

test("tool, returned issue and disclosure inks follow the evidence through each screen palette", {timeout:180000}, async t => {
    const app = await searchFixture(t, {records:reviewRecords(), reply:false, frontend:"react"});
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:1440,height:1000}, reducedMotion:"reduce", timezoneId:"UTC"});
    await page.clock.setFixedTime(new Date("2026-11-18T16:00:00Z"));
    const minimums = [], output = process.env.WIRE_ROLE_COLOR_PROOFS;
    if (output) await mkdir(output, {recursive:true});
    for (const palette of ["petrol","blue","linen","midnight","field","github","copilot","schematic"]) for (const mode of ["light","dark"]) {
        await page.goto(app.runtime.url+"settings?section=themes");
        await chooseTheme(page,mode); await page.locator(`.palette-option:has(#palette-${palette})`).click();
        await expect(page.locator("html")).toHaveAttribute("data-evidence-palette",palette);
        const paint = async (locator,role,property="color") => {
            if (property === "stroke") {
                // Horizontal SVG lines have no bounding-box height but still paint a stroke.
                assert.ok(await locator.evaluate(line => line.ownerSVGElement.checkVisibility()
                    && line.ownerSVGElement.getBoundingClientRect().height > 0 && line.getTotalLength() > 0
                    && parseFloat(getComputedStyle(line).strokeWidth) > 0));
            } else await expect(locator).toBeVisible();
            const expected=await locator.evaluate((n,role)=>getComputedStyle(n).getPropertyValue(role).trim(),role);
            const ink=await locator.evaluate((n,p)=>getComputedStyle(n)[p],property);
            assert.deepEqual(rgb(ink),rgb(expected),`${palette}/${mode} ${role}: ${await locator.textContent()}`);
            const p=await locator.evaluate(measureControlSurface);
            if(property==="color"){
                const ratio=contrast(p.ink,p.face);minimums.push({palette,mode,role,ratio});
                assert.ok(ratio>=4.5,`${palette}/${mode} ${role} ${ratio}`);
            } else assert.ok(contrast(ink,p.backdrop)>=3,`${palette}/${mode} ${role} against ${p.backdrop}`);
        };
        await page.goto(app.runtime.url+"#analyze?range=custom&from=2026-11-10&to=2026-11-16");
        const card=page.locator('[data-view-key="request:review-plural-activity"]');
        await paint(page.locator(".card-outcome.result-tone-success").first(),"--tool-positive");
        await paint(card.locator(".card-failure"),"--tool-negative");
        // The returned-entry issue is read in the reader the row opens.
        await card.locator(".card-glance-open").press("Enter");
        await paint(page.locator("#requestContent .recorded-result.result-tone-failure").filter({hasText:"Returned entry 2: Tool-reported HTTP 403: AccessDenied"}).first(),"--screen-returned-issue");
        await paint(page.locator("#requestContent .reader-call-summary .result-status.result-tone-failure, #requestContent .reader-call-summary .recorded-result.failure:not(.result-explained)").first(),"--tool-negative");
        const completed = page.locator("#requestContent .reader-call-summary .result-tone-success .card-outcome-face").first();
        await paint(completed,"--tool-positive");
        await page.locator("#closeContextSidebar").click();
        await page.goto(app.runtime.url+"trends?section=overview");
        await paint(page.locator("#trendsOverviewPlot [data-trend-line]").first(),"--tool-negative-mark","stroke");
        await page.goto(app.runtime.url+"compare?aFrom=2026-11-10&aTo=2026-11-12&bFrom=2026-11-14&bTo=2026-11-16");
        await paint(page.locator(".compare-outcome-paint.compare-mark-success").first(),"--tool-positive-mark","backgroundColor");
        await paint(page.locator(".compare-outcome-paint.compare-mark-failure").first(),"--tool-negative-mark","backgroundColor");
        await page.locator("#viewComparisonCalls").click();
        await paint(page.locator(".compare-record-failure:visible").first(),"--tool-negative");
        await navigateMain(page,"reports");
        await prepareLandingReport(page,"all");
        await openReportSettings(page);
        const choice=page.locator("#reportPrivacyChoice"); await choice.click();
        const option=page.locator('#reportPrivacyOptions .prompt-choice:has(input[value=original])');
        await option.click(); await paint(option.locator("strong"),"--disclosure-risk");
        await page.getByRole("button",{name:"Done",exact:true}).click();
        await paint(choice,"--disclosure-risk");
        const save=page.getByRole("button",{name:"Save report",exact:true});
        await expect(save).toBeEnabled();await paint(choice,"--disclosure-risk");
        await save.click();
        const warning=page.getByRole("dialog",{name:"Save details from your chats?"});
        await paint(warning.locator("h2 svg"),"--disclosure-risk");
        await paint(warning.getByRole("button",{name:"Save with chat details"}),"--disclosure-risk");
        if(output && palette==="blue")await page.screenshot({path:path.join(output,`disclosure-${mode}.png`)});
        await warning.getByRole("button",{name:"Go back"}).click();
        assert.equal((await loadBoardState(app.context)).exports.length,0);
    }
    if(output)await writeFile(path.join(output,"role-contrast.json"),JSON.stringify(minimums,null,2));
});

test("the built workbench carries each palette through screens and nested reading states", { timeout: 360000 }, async t => {
    const cleanups = [], errors = [], proof = [], output = process.env.WIRE_PALETTE_PROOFS;
    let app, before, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close();
        try {
            if (registered) {
                const after = await loadBoardState(app.context);
                for (const key of ["evidence", "exports", "collection"]) assert.deepEqual(after[key], before[key], key);
                assert.deepEqual(errors, []);
            }
        } finally { for (const work of cleanups.reverse()) await work(); }
    });
    app = await searchFixture({ after: work => cleanups.push(work) }, { records: reviewRecords(), reply: false, frontend: "react" });
    before = await loadBoardState(app.context); browser = await chromium.launch();
    const profile = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "UTC", reducedMotion: "reduce" });
    const page = await profile.newPage();
    await page.clock.setFixedTime(new Date("2026-11-16T20:00:00Z"));
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => assert.equal(new URL(request.url()).origin, new URL(app.runtime.url).origin));
    registered = true;
    if (output) await mkdir(output, { recursive: true });
    const ready = () => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const settle = () => page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running"));
    async function inspect(name, theme) {
        await settle();
        const ink = await page.evaluate(visibleInk);
        const failures = ink.filter(value => contrast(value.ink, value.background) < 4.5
            || value.placeholder && contrast(value.placeholder, value.background) < 4.5);
        assert.deepEqual(failures, [], `${theme} ${name}: actual composed text contrast`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, name);
        proof.push({ name, theme, textCount: ink.length, minimum: Math.min(...ink.map(value => contrast(value.ink, value.background))) });
        if (output) await page.screenshot({ path: path.join(output, `${theme}-${name}.png`) });
    }
    for (const palette of ["petrol", "linen", "blue", "field", "midnight", "github", "copilot", "schematic"]) for (const mode of ["light", "dark"]) {
        const theme = `${palette}-${mode}`;
        await page.goto(app.runtime.url + "#analyze?range=custom&from=2026-11-10&to=2026-11-16");
        await ready(); await chooseTheme(page, mode);
        await navigateMain(page, "settings"); await navigateSettings(page, "themes");
        const option = page.locator(`.palette-option:has(#palette-${palette})`);
        await option.click();
        await expect(page.locator("html")).toHaveAttribute("data-evidence-palette", palette);
        await expect(option.getByRole("radio")).toBeChecked();
        await expect(option.locator('.palette-active svg[data-icon-role="select-check"][aria-hidden="true"]')).toBeVisible();
        await option.getByRole("radio").focus();
        // Simulate denial for the next palette write only; the app must keep the new
        // choice locally, announce the failure, and save it on deliberate retry.
        await page.evaluate(() => {
            const write = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (key !== "workiq-evidence.palette.v1") return write.call(this, key, value);
                Storage.prototype.setItem = write;
                throw new DOMException("Test quota", "QuotaExceededError");
            };
        });
        await page.keyboard.press("ArrowRight"); await expect(page.locator("#paletteStorageNotice")).toBeVisible();
        await page.locator("#retryPalette").click(); await expect(page.locator("#paletteStorageNotice")).toBeHidden();
        await page.keyboard.press("ArrowLeft");
        await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowLeft");
        await expect(option.getByRole("radio")).toBeChecked();
        const ring = await option.evaluate(node => ({ width:parseFloat(getComputedStyle(node).outlineWidth),
            color:getComputedStyle(node).outlineColor, backdrop:getComputedStyle(node.closest(".settings-section")).backgroundColor,
            paper:getComputedStyle(document.documentElement).getPropertyValue("--paper").trim() }));
        assert.ok(ring.width >= 2 && contrast(ring.color,ring.paper) >= 3);
        await option.hover(); await inspect("palette-hover",theme); await page.mouse.down();
        try { await inspect("palette-pressed",theme); } finally { await page.mouse.up(); }
        await page.locator("#paletteEmpty").waitFor({state:"hidden"});
        await page.emulateMedia({forcedColors:"active"});
        await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowLeft");
        await expect(option.getByRole("radio")).toBeChecked();
        assert.equal(await option.evaluate(n => getComputedStyle(n).outlineStyle),"dashed");
        await page.emulateMedia({forcedColors:"none"});
        await page.goto(app.runtime.url + "#analyze?range=custom&from=2026-11-10&to=2026-11-16");
        await ready(); await page.evaluate(() => document.fonts.ready);
        await inspect("analyze", theme);
        const counts = await page.locator("#outcomeChart .percentage-legend-row").evaluateAll(nodes =>
            nodes.map(node => ({ category: node.dataset.category, count: node.dataset.count, percentage: node.dataset.percentage })));
        const expected = Object.fromEntries(await page.locator("html").evaluate((node) =>
                [["success","--tool-positive"],["failure","--tool-negative"],["partial","--warning"],["unknown","--unknown"]]
                    .map(([id,role]) => [id, getComputedStyle(node).getPropertyValue(role).trim()])));
        const colors = await page.locator("#outcomeChart .percentage-legend-row").evaluateAll(nodes => nodes.map(node => ({
            category: node.dataset.category, ink: getComputedStyle(node.querySelector(".percentage-label")).color,
        })));
        for (const { category, ink } of colors) if (expected[category]) assert.deepEqual(rgb(ink), rgb(expected[category]), category);
        assert.ok(colors.some(value => value.category === "partial") && colors.some(value => value.category === "unknown"));
        const marks = await page.evaluate(measureChartPaint, ".percentage-face,.percentage-bar,.flat-time-segment");
        for (const mark of marks) {
            assert.ok(mark.local && mark.opacity === 1, JSON.stringify(mark));
            for (const color of mark.colors) assert.ok(contrast(color, mark.background) >= 3, JSON.stringify(mark));
        }
        await page.locator("#wireSearch").focus();
        const field = await page.locator("#wireSearch").evaluate(measureControlSurface);
        assert.ok(field.focusWidth >= 2 && contrast(field.focus, field.face) >= 3);
        assert.ok(contrast(field.border, field.face) >= 3);
        proof.push({ name:"chart and control", theme, chart:Math.min(...marks.flatMap(mark => mark.colors.map(ink => contrast(ink,mark.background)))),
            edge:contrast(field.border,field.face), focus:contrast(field.focus,field.face) });
        await page.keyboard.press("Escape");
        await openAnalyzeFilters(page);
        await page.locator("#outcomeFilter-control").click();
        await inspect("outcome-menu", theme);
        const states = await page.locator(".select-popup .result-option-label").evaluateAll(nodes => nodes.map(node => ({
            text: node.textContent, ink: getComputedStyle(node).color,
            icon: node.closest(".select-option").querySelector("svg").dataset.lucideIcon,
        })));
        assert.equal(new Set(states.map(state => state.icon)).size, 6, "All recorded outcomes retain their distinct icons");
        await page.locator(".select-popup .select-all").click();
        const apply = page.locator(".select-popup .select-apply");
        await expect(apply).toBeDisabled();
        const disabled = await apply.evaluate(measureControlSurface);
        assert.ok(contrast(disabled.ink, disabled.face) >= 4.5);
        await page.keyboard.press("Escape"); await closeAnalyzeFilters(page);
        await page.locator("#activityList article").filter({ hasText: /Cedar/ }).first().locator(".card-glance-open").press("Enter");
        await expect(page.locator("#contextSidebar[open]")).toBeVisible();
        await inspect("reader", theme);
        await page.locator("#requestContent .reader-call-toggle").first().hover();
        await inspect("reader-hover", theme);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.style.fontSize = "200%");
        await inspect("reader-narrow-enlarged", theme);
        await page.locator("#closeContextSidebar").click();
        await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.locator("#wireSearch").fill("Cedar");
        await expect(page.locator(".wire-search-hit").first()).toBeVisible();
        await inspect("search", theme); await page.keyboard.press("Escape");
        await navigateMain(page, "trends");
        await page.locator("#trendsPeriod").click();
        await page.locator("#trendsView").getByRole("button", { name: "Custom dates", exact: true }).click();
        await page.getByLabel("Trends from", { exact: true }).fill("2026-11-10");
        await page.getByLabel("Trends to", { exact: true }).fill("2026-11-16");
        await page.getByRole("button", { name: "Apply dates", exact: true }).click();
        await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
        await inspect("trends", theme);
        const trendInks = await page.locator("#trendsView [data-trend-line],#trendsView [data-trend-bar]").evaluateAll(nodes => nodes.filter(n => n.checkVisibility())
            .map(n => { const css = getComputedStyle(n), rect = n.closest(".trends-plot");
                let surface = rect;
                while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
                return { ink: n.hasAttribute("data-trend-line") ? css.stroke : css.fill, bg: getComputedStyle(surface).backgroundColor }; }));
        assert.ok(trendInks.length, "Rendered series in current Trends");
        const minTrend = Math.min(...trendInks.map(mark => contrast(mark.ink,mark.bg)));
        assert.ok(minTrend >= 3, `${theme}: Trends marks ${minTrend}`); proof.push({name:"trends marks",theme,minTrend});
        await page.goto(app.runtime.url + "#analyze?compare=periods&aFrom=2026-11-10&aTo=2026-11-12&bFrom=2026-11-14&bTo=2026-11-16");
        await ready(); await expect(page.locator(".compare-period-key p")).toHaveCount(2);
        await inspect("compare", theme);
        await navigateMain(page, "reports"); await inspect("reports", theme);
        await prepareLandingReport(page, "errors");
        await expect(page.locator(".report-frame")).toBeVisible();
        await inspect("report-reading", theme);
        const editorFrame = page.locator("iframe.report-frame").first();
        const editorBody = editorFrame.contentFrame().locator("body"), frameId = await editorFrame.elementHandle();
        await expect(editorBody).toBeVisible();
        const previous = await editorBody.innerText();
        const control = await profile.newPage();
        await control.goto(new URL("/settings?section=display", app.runtime.url).href);
        const alternate = palette === "linen" ? "blue" : "linen";
        await control.locator(`.palette-option:has(#palette-${alternate})`).click();
        const sheet = await control.locator("html").evaluate(n => getComputedStyle(n).getPropertyValue("--report-sheet").trim());
        await expect.poll(() => editorBody.evaluate(n => n.ownerDocument.documentElement.style.getPropertyValue("--report-sheet").trim())).toBe(sheet);
        assert.ok(await editorFrame.evaluate((n,original) => n === original,frameId));
        assert.equal(await editorBody.innerText(),previous);
        await control.locator(`.palette-option:has(#palette-${palette})`).click(); await control.close();
        await navigateMain(page, "settings");
        for (const category of ["connection", "privacy", "themes", "regional"]) {
            await navigateSettings(page, category);
            await inspect(`settings-${category}`, theme);
        }
        await navigateSettings(page, "privacy");
        await page.locator("#deleteActivity").click();
        await expect(page.locator("#deleteDialog")).toBeVisible();
        await inspect("settings-dialog", theme); await page.locator("#deleteCancel").click();
        await navigateSettings(page, "themes"); await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.style.fontSize = "200%");
        await inspect("settings-narrow", theme);
        await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.goto(app.runtime.url + "#analyze?range=custom&from=2026-11-10&to=2026-11-16");
        await ready();
        assert.deepEqual(await page.locator("#outcomeChart .percentage-legend-row").evaluateAll(nodes =>
            nodes.map(node => ({ category: node.dataset.category, count: node.dataset.count, percentage: node.dataset.percentage }))), counts);
        if (output && palette === "petrol") {
            await page.evaluate(() => scrollTo(0, 0));
            await settle();
            const cdp = await page.context().newCDPSession(page);
            for (const type of ["protanopia", "deuteranopia", "tritanopia"]) {
                await cdp.send("Emulation.setEmulatedVisionDeficiency", { type });
                await page.screenshot({ path: path.join(output, `${theme}-${type}.png`) });
            }
            await cdp.send("Emulation.setEmulatedVisionDeficiency", { type: "none" }); await cdp.detach();
        }
    }
    if (output) await writeFile(path.join(output, "contrast.json"), JSON.stringify(proof, null, 2));
});
