import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { searchFixture, searchRecords } from "../search/live-search-fixture.mjs";
import { navigateMain, selectActivityOption } from "../support/helpers.mjs";
import { undoToastMs } from "../../web/toast.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { palettes } from "../../web/theme.mjs";
import { contrast, paintedLabelContrast } from "../support/color-measurements.mjs";
import { retainedContextFixture } from "../reader/request-context-fixture.mjs";
import { historicalComparison } from "../comparison/historical-comparison-fixture.mjs";

test("saved-file exposure cannot be determined from selected IDs alone", async t => {
    const records = retainedContextFixture().records;
    for (const record of records) for (const call of record.toolCalls) call.requestArgs = { entityUrls: ["/me/drive/root/children"] };
    const app = await searchFixture(t, { records, copilotAccess: true, frontend: "react", reply: false });
    async function save(index, title, recordedContext = false) {
        const preview = await app.exports.preview("file-boundary", undefined,
            { title: `Workshop review ${title}`, formats: ["html"], promptMode: "original", recordedContext },
            { kind: "selected", revision: (await loadBoardState(app.context)).revision, scenarioIds: [records[index].scenarioId] });
        await app.exports.review("file-boundary", preview.previewId, true);
        return { preview, entry: (await app.exports.confirm("file-boundary", preview.previewId, true)).bundle };
    }
    const selected = await save(0, "selected");
    const linked = await save(1, "linked", true);
    const other = await save(3, "separate");
    const { bundle: unknown } = await historicalComparison(app.context, selected.entry.bundleId, other.entry.bundleId,
        { title: "Workshop review comparison", formats: ["html"] });
    // Known at fixture preparation, without reading any original to decide whether it can open.
    assert.deepEqual(linked.entry.scenarioIds, [records[1].scenarioId]);
    assert.ok(JSON.stringify(linked.preview.snapshot.recordedContext).includes(records[0].userPrompt.text));
    assert.deepEqual(other.entry.scenarioIds, [records[3].scenarioId]);
    assert.ok(!JSON.stringify(other.preview.snapshot).includes(records[0].userPrompt.text));
    assert.ok(!Object.hasOwn(unknown, "scenarioIds"));
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage(); await page.goto(app.runtime.url);
    const hits = page.locator(".wire-search-hit[data-search-bundle]");
    async function find() { await page.locator("#wireSearch").click(); await page.locator("#wireSearch").fill("Workshop review"); }
    await find(); await expect(hits).toHaveCount(4, { timeout: 15000 });
    await page.locator("#wireSearch").press("Escape");
    await page.locator("#activityList article").filter({ hasText: records[0].userPrompt.text }).getByRole("button", { name: "Hide this interaction", exact: true }).click();
    await find(); await expect(page.locator("#wireSearchStatus")).toContainText("No visible matches"); await expect(hits).toHaveCount(0);
    const reads = [];
    page.on("request", req => { if (/\/api\/(?:artifact-file|report\/open|report-original|search\/open)/.test(req.url())) reads.push(req.url()); });
    for (const { bundleId } of [selected.entry, linked.entry, other.entry, unknown]) {
        await page.goto(new URL(`/reports?bundle=${bundleId}`, app.runtime.url).href);
        await expect(page.locator("#savedReportReader")).toContainText("all saved reports and comparisons closed");
    }
    assert.deepEqual(reads, []);
    await page.goto(app.runtime.url); await page.locator("#analyzeHiddenSection").click();
    await page.locator("#activityList").getByRole("button", { name: "Restore this interaction", exact: true }).click();
    await find(); await expect(hits).toHaveCount(4, { timeout: 15000 });
});

for (const frontend of ["react", "bundled"]) test(`card visibility keeps the reader, search and report copies covered (${frontend})`, async t => {
    const records = searchRecords();
    // Compare's default period ends on the viewer's local yesterday, so date the records at local noon on that day.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1); yesterday.setHours(12, 0, 0, 0);
    for (const record of records) {
        record.capturedAt = yesterday.toISOString();
        record.userPrompt.sourceTimestamp = record.capturedAt;
        record.toolCalls[0].startedAt = record.capturedAt;
    }
    const { runtime, bundles, context: store } = await searchFixture(t, { records, copilotAccess: true, frontend, reply: false, formats: ["html"] });
    const saved = bundles[0].files["product-report.html"], bytes = await readFile(saved);
    const browser = await chromium.launch(); t.after(() => browser.close());
    const context = await browser.newContext(), page = await context.newPage();
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    const row = page.locator("#activityList article").filter({ hasText: "The physician treated" });
    await expect(row).toBeVisible();
    // Add to report lives in the reader the row opens.
    await row.locator(".card-glance-open").press("Enter");
    await expect(page.locator("#requestContent")).toContainText("physician");
    const original = page.url();
    const readerAction = page.locator("#contextSidebar .reader-toolbar .report-draft-trigger");
    await readerAction.click();
    const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
    await picker.getByRole("button", { name: "New draft", exact: true }).click();
    await picker.getByLabel("Draft name").fill("Case review");
    await picker.getByRole("button", { name: "Create draft and add" }).click();
    await expect(readerAction).toContainText("Case review");
    const membership = (await loadBoardState(store)).namedReportDrafts;
    const prepared = frontend === "react" ? await context.newPage() : null;
    let previewReads = 0;
    if (prepared) {
        await prepared.goto(new URL("/reports", runtime.url).href);
        await prepared.locator("#reportDraftsPanel").getByRole("button", { name: /^Case review\b/ }).click();
        prepared.on("request", request => { if (new URL(request.url()).pathname === "/api/preview") previewReads++; });
        await prepared.locator("#prepareReportPreview").click();
        await expect(prepared.locator("#reportsView")).toHaveAttribute("data-report-phase", "ready");
        await page.bringToFront();
    }
    await expect(page.locator("#requestContent")).toContainText("physician");
    assert.equal(page.url(), original);
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#contextSidebar")).not.toBeVisible();
    const summary = await page.locator("#activityListSummary").textContent();
    await row.getByRole("button", { name: "Hide this interaction", exact: true }).press("Enter");
    if (prepared) { await expect(prepared.locator("#hiddenPreviewNotice")).toBeVisible(); await expect(prepared.locator("#reportStage3")).toBeHidden(); }
    await expect(row).toHaveCount(0);
    await expect(page.locator("#activityListSummary")).toHaveText(summary);
    // The row leaves the list. Undo shows at the lower right, and focus moves to the Hide of the row that took its place.
    const undo = page.locator("#hideUndoToast");
    await expect(undo).toContainText("Moved to the Hidden tab");
    await expect(undo).not.toContainText("physician");
    await expect(page.locator("#activityList [data-hide-action]:focus")).toHaveCount(1);
    const tab = page.locator("#analyzeHiddenSection");
    await expect(tab).toHaveText(/Hidden\s*\(1\)/);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(tab).toBeFocused();
    await expect(page.locator("#activityList")).not.toContainText("physician");
    await page.locator("#analyzeResultsSection").press("Enter");
    await expect(page.locator("#analyzeResultsSection")).toHaveAttribute("aria-current", "page");
    await page.locator("#wireSearch").click();
    await page.locator("#wireSearch").fill("physician");
    await expect(page.locator("#wireSearchStatus")).toContainText("No visible matches", { timeout: 15000 });
    await expect(page.locator(".wire-search-hit")).toHaveCount(0);
    // A counted-call link belongs to its original tab. Revisit its original history entry.
    await page.goForward();
    await expect(page.locator("#requestContent")).toContainText("You hid this interaction");
    assert.equal(page.url(), original);
    await expect(page.locator("#requestContent")).not.toContainText("physician");
    await navigateMain(page, "reports");
    await page.locator("#reportDraftsPanel").getByRole("button", { name: /^Case review\b/ }).click();
    await expect(page.locator("#prepareReportPreview")).toBeDisabled();
    await expect(page.locator("#prepareReportPreview")).toHaveAccessibleDescription(/hidden interaction/i);
    await page.goto(new URL(`/reports?bundle=${bundles[0].bundleId}`, runtime.url).href);
    await expect(page.locator("#savedReportReader")).toContainText("Saved file kept closed");
    assert.deepEqual(await readFile(saved), bytes);
    assert.deepEqual((await loadBoardState(store)).namedReportDrafts, membership);
    await page.goto(new URL("/compare", runtime.url).href);
    await page.locator("#viewComparisonCalls").click(); await page.locator("#comparisonRecordsB").click();
    await expect(page.locator("#comparisonExactRecordsB tbody tr")).toHaveCount(3);
    await expect(page.locator("#comparisonExactRecordsB tbody tr").filter({ hasText: "Hidden interaction" })).toHaveCount(1);
    await page.goto(new URL("/trends?section=charts&measure=rhythm", runtime.url).href);
    const chart = page.locator(".trends-panel[data-family=rhythm]");
    await chart.locator('[data-trend-mark][aria-label*="3 calls"]').first().press("Enter");
    await chart.getByRole("button", { name: "View 3 calls" }).click();
    await expect(page.locator(".trends-evidence-row")).toHaveCount(3);
    await expect(page.locator(".trends-evidence-row").filter({ hasText: "Hidden interaction" })).toHaveCount(1);
    await page.goto(new URL("/settings?section=analyze", runtime.url).href);
    await selectActivityOption(page, "defaultCardHideDuration", "tab");
    await navigateMain(page, "analyze");
    const mechanic = page.locator("#activityList article").filter({ hasText: "The mechanic repaired" });
    await mechanic.getByRole("button", { name: "Hide this interaction", exact: true }).click();
    await page.reload(); await expect(mechanic).toHaveCount(0);
    const other = await context.newPage(); await other.goto(runtime.url);
    await expect(other.locator("#activityList")).toContainText("The mechanic repaired");
    await expect(other.locator("#activityList")).not.toContainText("The physician treated");
    await page.locator("#analyzeHiddenSection").click();
    await page.getByRole("button", { name: "Restore all (2)" }).press("Enter");
    await expect(page.locator("#analyzeHiddenSection")).toHaveCount(0);
    await expect(page.locator("#analyzeResultsSection")).toBeFocused();
    await expect(row).toBeVisible(); await expect(mechanic).toBeVisible();
    if (prepared) { await expect(prepared.locator("#reportStage3")).toBeVisible(); await expect(prepared.locator("iframe[title='Prepared report']")).toBeAttached(); assert.equal(previewReads, 2, "hidden text is cleared, so restoring prepares it again"); }
    assert.deepEqual(errors, []);
});

test("Hide stays aligned with Add to report across states, text sizes and palettes", { timeout: 120000 }, async t => {
    const { runtime } = await searchFixture(t, { copilotAccess: true, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1340, height: 900 }, reducedMotion: "reduce" });
    await page.goto(runtime.url);
    const row = page.locator("#activityList .request-row").first();
    // The row keeps an icon-only Hide; it must show a keyboard focus ring and a non-text-contrast icon in Light and Dark.
    const rowHide = row.getByRole("button", { name: "Hide this interaction", exact: true });
    await expect(rowHide).toBeVisible();
    const startTheme = await page.evaluate(() => document.documentElement.dataset.evidenceTheme);
    for (const theme of ["light", "dark"]) {
        await page.evaluate(theme => { document.documentElement.dataset.evidenceTheme = theme; }, theme);
        await page.mouse.move(1, 1);
        await row.locator(".card-glance-open").focus(); await page.keyboard.press("Tab");
        await expect(rowHide).toBeFocused();
        const ring = await rowHide.evaluate(node => {
            const css = getComputedStyle(node);
            return { outline: css.outlineStyle, width: parseFloat(css.outlineWidth), shadow: css.boxShadow };
        });
        assert.ok((ring.outline !== "none" && ring.width > 0) || (ring.shadow !== "none" && /[1-9]/.test(ring.shadow.replace(/rgba?\([^)]*\)/g, ""))),
            `${theme}: row Hide has no visible keyboard focus ring ${JSON.stringify(ring)}`);
        await rowHide.evaluate(node => node.blur());
        const [ink, surface] = await rowHide.evaluate(node => {
            const rgba = value => { const v = value.match(/[\d.]+/g).map(Number); return [...v.slice(0, 3), v[3] ?? 1]; };
            const blend = (a, b) => a.slice(0, 3).map((n, i) => n * a[3] + b[i] * (1 - a[3]));
            const under = element => element ? blend(rgba(getComputedStyle(element).backgroundColor), under(element.parentElement)) : [255, 255, 255];
            const surface = under(node), icon = getComputedStyle(node.querySelector("svg"));
            const paint = icon.stroke && icon.stroke !== "none" ? icon.stroke : icon.color;
            return [`rgb(${blend(rgba(paint), surface).join(",")})`, `rgb(${surface.join(",")})`];
        });
        assert.ok(contrast(ink, surface) >= 3, `${theme}: row Hide icon ${ink} on ${surface} is below 3:1`);
    }
    await page.evaluate(theme => { if (theme == null) delete document.documentElement.dataset.evidenceTheme; else document.documentElement.dataset.evidenceTheme = theme; }, startTheme);
    // Add to report and the labelled Hide sit together in the reader the row opens.
    await row.locator(".card-glance-open").press("Enter");
    const jumps = page.locator("#contextSidebar .reader-toolbar");
    const hide = jumps.getByRole("button", { name: "Hide", exact: true }), add = jumps.locator(".report-draft-trigger");
    await expect(hide).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const metrics = control => control.evaluate(node => {
        const css = getComputedStyle(node), face = getComputedStyle(node, "::before");
        const icon = node.querySelector("svg"), glyph = icon.getBoundingClientRect(), box = node.getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(node.lastChild); const text = range.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height, faceHeight: parseFloat(face.height),
            top: glyph.top - box.top, glyph: glyph.width, textTop: text.top - box.top, gap: text.left - glyph.right,
            left: glyph.left - box.left, right: box.right - text.right, font: css.font, stroke: icon.getAttribute("stroke-width") };
    });

    const paint = control => control.evaluate(node => {
        const face = getComputedStyle(node, "::before"), style = getComputedStyle(node);
        return [face.backgroundColor, face.borderTopColor, style.outlineWidth, style.outlineStyle];
    });
    for (const [width, scale] of [[1340, 1], [390, 1.5], [390, 2]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(s => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
        await hide.scrollIntoViewIfNeeded();
        const peer = await metrics(add), own = await metrics(hide);
        for (const key of ["height", "top", "glyph", "textTop", "gap", "left", "font", "stroke"]) assert.equal(own[key], peer[key], `${width}/${scale}: ${key}`);
        assert.ok(own.height >= 44 && own.width >= 44 && own.faceHeight <= own.height, `Paint outside hit target: ${JSON.stringify(own)}`);
        assert.ok(Math.abs(own.left - own.right) <= 1, `Unbalanced padding: ${JSON.stringify(own)}`);
        const bounds = await jumps.boundingBox();
        assert.ok(own.x + own.width <= bounds.x + bounds.width - 8, "Hide must remain inside the reader's action strip with a trailing inset");
        if (own.y === peer.y) assert.ok(own.x - (peer.x + peer.width) >= 8, `${width}/${scale}: Separate adjacent hit targets ${JSON.stringify({ own, peer })}`);
        else assert.ok(own.x === peer.x && own.y >= peer.y + peer.height, "Wrapped commands retain their leading edge and separate targets");
        assert.equal(await hide.locator("svg").getAttribute("data-lucide-icon"), "eye-off");
        assert.equal(await hide.locator("svg").getAttribute("aria-hidden"), "true");
    }
    await page.setViewportSize({ width: 1340, height: 900 });
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    for (const palette of Object.keys(palettes)) for (const theme of ["light", "dark"]) {
        await page.evaluate(([palette, theme]) => Object.assign(document.documentElement.dataset, { evidencePalette: palette, evidenceTheme: theme }), [palette, theme]);
        await hide.scrollIntoViewIfNeeded(); await page.mouse.move(1, 1);
        const normal = await paint(hide), geometry = await metrics(hide), where = `${palette}/${theme}`;
        const checkInk = async () => assert.ok(await paintedLabelContrast(hide) >= 4.5, `${where}: label contrast`);
        await checkInk();
        await hide.hover(); const hover = await paint(hide); await checkInk();
        assert.notEqual(hover[0], normal[0], `${where}: hover must tint the face`);
        await page.mouse.down();
        const press = await paint(hide); await checkInk();
        assert.notEqual(press[0], hover[0], `${where}: pressed must differ from hover`);
        assert.deepEqual(await metrics(hide), geometry, `${where}: moving paint must not move the target or text`);
        await page.mouse.move(1, 1); await page.mouse.up();
        await add.focus(); await page.keyboard.press("Tab"); await expect(hide).toBeFocused();
        const [ink, surface, thickness] = await hide.evaluate(node => {
            const style = getComputedStyle(node);
            let surface = node.parentElement;
            while (surface.parentElement && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
            return [style.outlineColor, getComputedStyle(surface).backgroundColor, parseFloat(style.outlineWidth)];
        });
        assert.ok(thickness >= 2 && contrast(ink, surface) >= 3, `${where}: keyboard outline ${thickness}px ${ink} on ${surface}`);
        await checkInk(); await page.keyboard.press("Shift+Tab");
    }
});

test("Hidden tab and Restore stay reachable and match their peers across widths, text sizes and themes", { timeout: 120000 }, async t => {
    const { runtime } = await searchFixture(t, { copilotAccess: true, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    for (const [width, scale, theme] of [[1340, 1, "light"], [633, 1, "dark"], [390, 2, "dark"]]) {
        const touch = width < 500;
        const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: touch, reducedMotion: "reduce", colorScheme: theme });
        const activate = control => touch ? control.tap() : control.click();
        await page.goto(runtime.url);
        await page.evaluate(s => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
        const list = page.locator("#activityList"), hides = list.getByRole("button", { name: "Hide this interaction", exact: true });
        const reachable = async (control, icon) => {
            await expect(control.locator("svg")).toHaveAttribute("data-lucide-icon", icon);
            await control.scrollIntoViewIfNeeded();
            const bounds = await control.boundingBox();
            assert.ok(bounds.height >= 44 && bounds.width >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width, `Unreachable ${icon}: ${JSON.stringify(bounds)}`);
        };
        // Hide hands focus to the Hide that takes its place, in the same column; Undo is a full-size target in view.
        const rows = list.locator("article");
        await expect(hides.first()).toBeVisible();
        const total = await rows.count(), before = await hides.first().boundingBox();
        await activate(hides.first());
        await expect(rows).toHaveCount(total - 1);
        const next = list.locator("[data-hide-action]:focus");
        await expect(next).toHaveCount(1);
        // Focus WIRE moved for the person opens no tooltip: one would cover Undo on narrow screens.
        await page.waitForTimeout(400);
        await expect(page.locator("#evidence-tooltip")).toBeHidden();
        await reachable(next, "eye-off");
        const after = await next.boundingBox();
        assert.ok(Math.abs(after.x - before.x) <= 1 && Math.abs(after.width - before.width) <= 1, `Focus left Hide's column: ${JSON.stringify([before, after])}`);
        const undo = page.locator("#hideUndoToast").getByRole("button", { name: "Undo", exact: true }), bounds = await undo.boundingBox();
        assert.ok(bounds.height >= 44 && bounds.width >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 900, `Undo out of reach: ${JSON.stringify(bounds)}`);
        await activate(undo); await expect(rows).toHaveCount(total);
        // Two hidden: the Hidden tab matches Results, and its rows keep Results' columns.
        await activate(hides.first()); await activate(hides.nth(1));
        const tab = page.locator("#analyzeHiddenSection"), results = page.locator("#analyzeResultsSection");
        await expect(tab).toHaveText(/Hidden\s*\(2\)/);
        const tabs = await Promise.all([results, tab].map(n => n.evaluate(e => { const c = getComputedStyle(e), b = e.getBoundingClientRect(); return { y: Math.round(b.y), h: Math.round(b.height), font: c.fontSize, glyph: Math.round(e.querySelector("svg").getBoundingClientRect().width) }; })));
        if (scale > 1) { delete tabs[0].y; delete tabs[1].y; }
        assert.deepEqual(tabs[1], tabs[0], "Hidden matches the Results tab");
        const columns = sel => list.locator(sel).first().evaluate(r => [".card-glance-when", ".card-glance-tail"].map(c => { const b = r.querySelector(c).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; }));
        const resultsColumns = await columns(".card-glance:not(.hidden-slim)");
        await activate(tab);
        await expect(tab).toHaveAttribute("aria-current", "page");
        await expect(list.locator(".hidden-glance")).toHaveCount(2);
        assert.deepEqual(await columns(".hidden-glance"), resultsColumns, "Hidden rows share Results' columns");
        const all = page.getByRole("button", { name: "Restore all (2)" });
        await expect(all.locator("svg")).toHaveCount(0);
        assert.equal(await all.evaluate(n => getComputedStyle(n).textDecorationLine), "underline");
        // Restore all sits on the heading line, in view, with its right edge over the Restore column.
        const [bulk, firstRow, firstRestore] = await Promise.all([all, list.locator(".hidden-glance").first(), list.locator(".hidden-glance").first().getByRole("button", { name: "Restore this interaction" })].map(n => n.boundingBox()));
        assert.ok(bulk.y + bulk.height <= firstRow.y && (scale > 1 || bulk.y >= 0 && bulk.y + bulk.height <= 900), `Restore all out of view or below rows: ${JSON.stringify(bulk)}`);
        assert.ok(Math.abs(bulk.x + bulk.width - (firstRestore.x + firstRestore.width)) <= 1, "Restore all lines up with the Restore column");
        await activate(list.locator(".hidden-glance").first().getByRole("button", { name: "Restore this interaction" }));
        await expect(list.locator(".hidden-glance")).toHaveCount(1);
        await expect(list.locator(".hidden-restored")).toContainText("Back in Results");
        await expect(list.locator(".hidden-glance").getByRole("button", { name: "Restore this interaction" })).toBeFocused();
        await activate(list.locator(".hidden-glance").getByRole("button", { name: "Restore this interaction" }));
        await expect(tab).toHaveCount(0);
        await expect(results).toBeFocused();
        await expect(results).toHaveAttribute("aria-current", "page");
        await page.close();
    }
});

test("Undo after Hide fades in at the lower right without taking focus, stays while it's used and puts the rows back", { timeout: 120000 }, async t => {
    const { runtime } = await searchFixture(t, { copilotAccess: true, frontend: "react", reply: false });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1340, height: 900 } });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    const list = page.locator("#activityList"), rows = list.locator("article"), hides = list.locator("[data-hide-action]");
    await expect(rows.first()).toBeVisible();
    const total = await rows.count();
    const toast = page.locator("#hideUndoToast"), undo = toast.getByRole("button", { name: "Undo", exact: true });
    // Left alone it rises in, stays for its time and fades out where it is; focus never moves into it.
    await page.evaluate(() => {
        window.toastFrames = [];
        (function frame() {
            const node = document.getElementById("hideUndoToast");
            if (node) window.toastFrames.push({ at: performance.now(), alpha: Number(getComputedStyle(node).opacity), y: node.getBoundingClientRect().y,
                shown: !node.inert, focus: node.contains(document.activeElement), painted: node.checkVisibility({ visibilityProperty: true }) });
            window.toastFrame = requestAnimationFrame(frame);
        })();
    });
    const hidAt = Date.now();
    await hides.first().click();
    await expect(toast).toBeVisible();
    await expect(rows).toHaveCount(total - 1);
    await expect(toast).toHaveText(/Moved to the Hidden tab\s*Undo/);
    await expect(toast).toBeHidden({ timeout: undoToastMs + 2000 });
    const lifetime = Date.now() - hidAt;
    await page.waitForTimeout(500);
    const frames = await page.evaluate(() => { cancelAnimationFrame(window.toastFrame); return window.toastFrames; });
    const settled = frames.find(f => f.shown && f.alpha === 1)?.y;
    assert.ok(lifetime >= undoToastMs - 300 && lifetime <= undoToastMs + 1500, `Undo stayed ${lifetime} ms`);
    assert.ok(frames.some(f => f.shown && f.alpha > 0 && f.alpha < 1 && f.y > settled + .1), "Undo rises as it fades in");
    const leaving = frames.filter(f => !f.shown && f.alpha > 0 && f.alpha < 1);
    assert.ok(leaving.length >= 2 && leaving.every(f => Math.abs(f.y - settled) <= .1), "Undo fades out in place: " + JSON.stringify(leaving));
    // The fade is actually painted on the way in and out, not hidden by its container while its opacity changes.
    assert.ok(frames.filter(f => f.alpha > 0 && f.alpha < 1).every(f => f.painted), "every fading frame is painted: " + JSON.stringify(frames.filter(f => !f.painted && f.alpha > 0)));
    assert.ok(frames.every(f => !f.focus), "Undo never takes focus");
    await expect(rows).toHaveCount(total - 1);
    // Keyboard: Tab from the top of the page reaches Undo, focus holds it past its time, and Enter puts the row back and focuses it.
    await hides.first().focus(); await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(total - 2);
    await expect(list.locator("[data-hide-action]:focus")).toHaveCount(1);
    await page.locator("#main").focus(); await page.keyboard.press("Tab");
    await expect(undo).toBeFocused();
    await page.waitForTimeout(undoToastMs + 1000);
    await expect(toast).toBeVisible();
    // Undo holds its words and colour on every palette in Light and Dark, and its edge stands out from the notice, the card under it
    // and the page (3:1, the non-text contrast for a component's boundary), so it never blends into the row behind it.
    for (const palette of Object.keys(palettes)) for (const theme of ["light", "dark"]) {
        await page.evaluate(([palette, theme]) => Object.assign(document.documentElement.dataset, { evidencePalette: palette, evidenceTheme: theme }), [palette, theme]);
        await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)));
        const paint = await toast.evaluate(node => {
            const style = getComputedStyle(node), copy = getComputedStyle(node.querySelector(".wire-toast-copy"));
            const ground = element => { for (let n = element; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) return bg; } return "rgb(255, 255, 255)"; };
            return { paper: style.backgroundColor, card: ground(document.querySelector("#activityList .card-glance")), page: ground(document.body),
                edge: style.borderTopColor, edgeWidth: parseFloat(style.borderTopWidth),
                ink: copy.color, action: getComputedStyle(node.querySelector(".wire-toast-action")).color, shadow: style.boxShadow };
        });
        const where = `${palette}/${theme}: ${JSON.stringify(paint)}`;
        assert.ok(contrast(paint.ink, paint.paper) >= 4.5 && contrast(paint.action, paint.paper) >= 4.5, where);
        assert.match(paint.shadow, /\d+px \d+px \d+px/, where);
        assert.ok(paint.edgeWidth >= 1, "a visible border: " + where);
        for (const behind of [paint.paper, paint.card, paint.page]) assert.ok(contrast(paint.edge, behind) >= 3, `edge against ${behind}: ` + where);
        if (theme === "dark") assert.ok(contrast(paint.paper, paint.card) >= 1.1, "Dark: the toast is a raised surface, not the card's own paper: " + where);
    }
    await page.evaluate(() => { delete document.documentElement.dataset.evidencePalette; document.documentElement.dataset.evidenceTheme = "light"; });
    // Undo fades only once its row is back: started earlier, the fade would finish unseen while the list redraws.
    await toast.evaluate(node => node.addEventListener("transitionrun", event => {
        if (event.propertyName === "opacity" && node.inert) window.undoFadeRows ??= document.querySelectorAll("#activityList article").length;
    }));
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(total - 1);
    await expect(toast).toBeHidden();
    assert.equal(await page.evaluate(() => window.undoFadeRows), total - 1, "Undo's fade starts after the row is back");
    await expect(list.locator(".card-glance-open:focus")).toHaveCount(1);
    // With reduced motion it still fades in and out, over the same time, but doesn't rise.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
        window.calmFrames = [];
        (function frame() {
            const node = document.getElementById("hideUndoToast");
            window.calmFrames.push({ alpha: Number(getComputedStyle(node).opacity), y: node.getBoundingClientRect().y, shown: !node.inert,
                painted: node.checkVisibility({ visibilityProperty: true }) });
            window.calmFrame = requestAnimationFrame(frame);
        })();
    });
    await hides.first().click(); await expect(toast).toBeVisible();
    await page.waitForTimeout(600);
    await page.locator("#main").focus(); await page.keyboard.press("Tab"); await expect(undo).toBeFocused();
    await page.keyboard.press("Enter"); await expect(toast).toBeHidden();
    await page.waitForTimeout(500);
    const calm = await page.evaluate(() => { cancelAnimationFrame(window.calmFrame); return window.calmFrames; });
    const calmIn = calm.filter(f => f.shown && f.alpha > 0 && f.alpha < 1), calmOut = calm.filter(f => !f.shown && f.alpha > 0 && f.alpha < 1);
    const rest = calm.find(f => f.shown && f.alpha === 1)?.y;
    assert.ok(calmIn.length >= 2 && calmOut.length >= 2, "reduced motion keeps the fade: " + JSON.stringify({ calmIn, calmOut }));
    assert.ok([...calmIn, ...calmOut].every(f => f.painted && Math.abs(f.y - rest) <= .1), "reduced motion doesn't move it: " + JSON.stringify({ calmIn, calmOut }));
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(rows).toHaveCount(total - 1);
    await expect(list.locator(".card-glance-open:focus")).toHaveCount(1);
    // Two hides while it shows share one Undo, and Control+Z (Command+Z on a Mac) undoes both outside text fields.
    await hides.first().click(); await expect(rows).toHaveCount(total - 2);
    await hides.first().click(); await expect(rows).toHaveCount(total - 3);
    await expect(toast).toHaveText(/Moved 2 interactions to the Hidden tab/);
    const search = page.locator("#wireSearch");
    await search.click(); await expect(search).toBeFocused(); await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(300);
    await expect(rows).toHaveCount(total - 3);
    await search.press("Escape"); await page.locator("#main").focus(); await page.keyboard.press("ControlOrMeta+z");
    await expect(rows).toHaveCount(total - 1);
    await expect(toast).toBeHidden();
    // X (Dismiss) sits on Undo's line, comes after it from the keyboard and closes only the notice: the row stays hidden and
    // focus leaves the closed notice for the list.
    await hides.first().click(); await expect(rows).toHaveCount(total - 2); await expect(toast).toBeVisible();
    const dismiss = toast.getByRole("button", { name: "Dismiss", exact: true });
    const [undoBox, dismissBox] = await Promise.all([undo.boundingBox(), dismiss.boundingBox()]);
    assert.ok(dismissBox.width >= 44 && dismissBox.height >= 44 && dismissBox.x >= undoBox.x + undoBox.width - 1
        && Math.abs(dismissBox.y + dismissBox.height / 2 - (undoBox.y + undoBox.height / 2)) <= 1, "Dismiss beside Undo: " + JSON.stringify([undoBox, dismissBox]));
    await page.locator("#main").focus(); await page.keyboard.press("Tab"); await expect(undo).toBeFocused();
    await page.keyboard.press("Tab"); await expect(dismiss).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast).toBeHidden();
    await expect(rows).toHaveCount(total - 2);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "activityListSummary");
    assert.deepEqual(errors, []);
});