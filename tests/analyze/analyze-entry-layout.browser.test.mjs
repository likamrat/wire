import test from "node:test";
import { openDatePicker } from "./analytics-date-picker.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { authorFilterFixture } from "./prompt-author-filter-fixture.mjs";
import { chooseTheme, selectActivityOption, closeAnalyzeFilters } from "../support/helpers.mjs";

const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");

async function setup(t, { nativeZoom = false, timezoneId } = {}) {
    const app = await authorFilterFixture(t, { serviceCases: true });
    const errors = [], denied = [], reads = [];
    const profile = nativeZoom ? await mkdtemp(path.join(os.tmpdir(), "wire-entry-zoom-")) : null;
    const browser = nativeZoom ? await chromium.launchPersistentContext(profile, {
        channel: "chrome", headless: true, viewport: null, reducedMotion: "reduce", args: ["--window-size=1440,1000"],
    }) : await chromium.launch();
    app.closeClient(async () => {
        await browser.close();
        if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        assert.deepEqual(errors, []); assert.deepEqual(denied, []);
    });
    const page = nativeZoom ? await browser.newPage()
        : await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce", timezoneId });
    let unzoomed;
    if (nativeZoom) {
        unzoomed = await page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio }));
        await page.goto("chrome://settings/appearance");
        await page.locator("select#zoomLevel").selectOption("2");
    }
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        const allowed = ["/api/snapshot", "/api/collection/status", "/api/assessment/overview", "/api/assessment/detail",
            "/api/evaluation/automatic/summary", "/api/report-artifacts/list", "/api/period-comparison"];
        if (url.origin !== new URL(app.runtime.url).origin || request.method() !== "GET" && !allowed.includes(url.pathname)) {
            denied.push(url.pathname);
            return route.abort();
        }
        if (url.pathname === "/api/snapshot" || url.pathname === "/api/period-comparison") reads.push(url.pathname);
        return route.continue();
    });
    await page.goto(app.runtime.url);
    await ready(page);
    return { ...app, page, reads, unzoomed };
}

async function geometry(page, compare = false) {
    return page.evaluate(compare => {
        const box = node => {
            const rect = node.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
        };
        const guide = document.getElementById("openChartReference"), filters = document.getElementById("openAnalyzeFilters");
        const control = node => {
            const bounds = box(node), face = getComputedStyle(node, "::before"), style = getComputedStyle(node);
            const icon = node.querySelector(".wire-icon"), label = node.querySelector(".analyze-entry-label");
            return { ...bounds, font: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight,
                paintTop: face.content === "none" ? 0 : parseFloat(face.top),
                paintBottom: face.content === "none" ? 0 : parseFloat(face.bottom),
                overflow: node.scrollWidth - node.clientWidth,
                icon: icon ? box(icon) : null, label: label ? box(label) : null };
        };
        // The command row belongs to the first widget: the figures above the list when they show, else the dashboard.
        const anchor = compare ? document.querySelector("#comparisonOptionsSlot")
            : document.querySelector("#analyzeFigures:not([hidden])") ?? document.querySelector(".analyze-dashboard");
        return { guide: control(guide), filters: control(filters), anchor: box(anchor),
            results: control(document.getElementById("analyzeResultsSection")), refresh: control(document.getElementById("analyzeRefresh")),
            strip: box(document.getElementById("analyzeReferenceEntry")), commands: box(document.getElementById("analyzeResultCommands")),
            scope: box(document.getElementById("analyzeResultScope")),
            title: box(document.getElementById("pageTitle")),
            row: box(document.getElementById("analyzeToolbar")), overflow: document.documentElement.scrollWidth - innerWidth };
    }, compare);
}

function checkAnalyzeGeometry(value, check) {
    const { results, guide, refresh, filters, anchor, strip, commands, scope, title, row } = value;
    check(title.bottom <= strip.top + 1 && strip.bottom <= commands.top + 1, "section strip sits between title and result commands");
    check(Math.abs(strip.left - anchor.left) <= 1 && Math.abs(strip.right - anchor.right) <= 1, "strip spans the widget frame");
    check(Math.abs(results.left - strip.left) <= 1 && results.right <= guide.left && guide.right <= strip.right + 1,
        "Results and Guide have separate targets at the start of the strip");
    check(Math.abs(results.top - guide.top) <= 1 && Math.abs(results.height - guide.height) <= 1, "section buttons align");
    check(Math.abs(commands.left - anchor.left) <= 1 && Math.abs(commands.right - anchor.right) <= 1, "command group spans the widget frame");
    check(Math.abs(filters.right - anchor.right) <= 1, "commands end at the widget edge");
    if (scope.bottom > row.top + 1 && row.bottom > scope.top + 1) check(scope.right <= row.left, "inline commands do not cover scope");
    check(anchor.top - commands.bottom >= 8 && anchor.top - commands.bottom <= 16, "command row stays attached to the widgets");
    for (const target of [results, guide, refresh, filters]) {
        check(target.height >= 44 && target.left >= anchor.left - 1 && target.right <= anchor.right + 1, "full targets inside widget edges");
        check(target.overflow <= 1, "unclipped control");
    }
    const fitsOneRow = refresh.width + filters.width + 8 <= row.width + 1;
    if (fitsOneRow) {
        check(refresh.right + 7 <= filters.left && Math.abs(refresh.top - filters.top) <= 1, "Refresh and Filters share a row");
    } else check(refresh.bottom <= filters.top, "commands reflow without overlap");
    check(Math.abs(refresh.height - filters.height) <= 1 && refresh.paintTop === filters.paintTop
        && refresh.paintBottom === filters.paintBottom, "command targets and painted faces align");
    check(refresh.fontSize === filters.fontSize && refresh.lineHeight === filters.lineHeight, "one command type scale");
    check(value.overflow <= 1, "no page overflow");
}

test("entry hover, keyboard, active counts and Compare keep their separate native behavior", { timeout: 60000 }, async t => {
    // The fixture's bounds are UTC civil days, including when the host is still on yesterday.
    const { page, reads, olderDay, newerDay } = await setup(t, { timezoneId: "UTC" });
    const proof = process.env.WIRE_ANALYZE_ENTRY_PROOFS;
    if (proof) await mkdir(proof, { recursive: true });
    const filter = page.locator("#openAnalyzeFilters"), guide = page.locator("#openChartReference");
    for (const theme of ["dark", "light"]) {
        await chooseTheme(page, theme);
        await page.mouse.move(0, 0);
        const baseline = await geometry(page);
        for (const entry of [guide, filter]) {
            const face = await entry.evaluate(node => getComputedStyle(node, "::before").backgroundColor);
            await entry.hover();
            assert.notEqual(await entry.evaluate(node => getComputedStyle(node, "::before").backgroundColor), face);
            await entry.focus();
            await page.keyboard.press("Tab");
            await page.keyboard.press("Shift+Tab");
            await expect(entry).toBeFocused();
            assert.ok(await entry.evaluate(node => {
                const own = getComputedStyle(node), face = getComputedStyle(node, "::before");
                return [own, face].some(style => style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2);
            }), "Keyboard focus remains visible");
        }
        const hovered = await geometry(page);
        assert.deepEqual(hovered, baseline, "Hover and focus never change geometry");
        const count = reads.length;
        await guide.press("Enter");
        await expect(page.locator("#meaning")).toBeVisible();
        await expect(guide).toBeFocused();
        await expect(page.locator("#analyzeResultCommands")).toBeHidden();
        await expect(page.locator("#analyzeFilterDialog")).not.toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.locator("#meaning")).toBeHidden();
        await expect(guide).toBeFocused();
        await filter.press("Enter");
        await expect(page.locator("#dateFilter-control")).toBeFocused();
        await expect(page.locator("#meaning")).not.toBeVisible();
        await page.keyboard.press("Escape");
        await expect(filter).toBeFocused();
        await page.evaluate(() => scrollTo(0, 20));
        const scroll = await page.evaluate(() => scrollY);
        for (const entry of [guide, filter]) {
            const box = await entry.boundingBox();
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await page.keyboard.press("Escape");
            await expect(entry).toBeFocused();
            await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll);
        }
        assert.equal(reads.length, count, "Help and panel disclosure do not read evidence");
    }
    await selectActivityOption(page, "serviceAssociationFilter", "Files"); await ready(page);
    await closeAnalyzeFilters(page);
    await expect(filter).toHaveAccessibleName("2 filters applied");
    await expect(filter).toHaveText("2 filters applied");
    await expect(filter).toHaveAccessibleDescription(/Service: Files/);
    await page.setViewportSize({ width: 375, height: 844 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; scrollTo(0, 0); });
    const active = await geometry(page);
    await expect(page.locator("#analyzeResultCommands #analyzeScopeSummary")).toBeVisible();
    checkAnalyzeGeometry(active, (ok, message) => assert.ok(ok, `${message}: ${JSON.stringify(active)}`));
    if (proof) {
        await page.screenshot({ path: path.join(proof, "375-2-light-active-overview.png") });
        await page.screenshot({ path: path.join(proof, "375-2-light-active-full.png"), fullPage: true });
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "100%"; });
    await page.locator("#comparePeriods").click();
    await expect(guide).toBeHidden();
    const calendar = await openDatePicker(page, "compare", "Custom dates");
    for (const side of ["A", "B"]) for (const bound of ["From", "To"]) {
        await calendar.locator(`#comparison${side}${bound}`).fill(side === "A" ? olderDay : newerDay);
    }
    await calendar.getByRole("button", { name: "Apply dates", exact: true }).click();
    await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");
    for (const theme of ["light"]) for (const width of [1920, 768, 375]) for (const scale of [1, 2]) {
        await page.setViewportSize({ width, height: width < 700 ? 844 : 1080 });
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; scrollTo(0, 0); }, scale);
        await chooseTheme(page, theme);
        const value = await geometry(page, true);
        await expect(guide).toBeHidden();
        await expect(filter).toBeVisible();
        assert.ok(value.filters.left >= value.anchor.left - 1 && value.filters.right <= value.anchor.right + 1);
        assert.ok(value.filters.height >= 44 && value.filters.overflow <= 1 && value.overflow <= 1);
        if (proof) {
            await page.screenshot({ path: path.join(proof, `${width}-${scale}-${theme}-compare-overview.png`) });
            await page.screenshot({ path: path.join(proof, `${width}-${scale}-${theme}-compare-full.png`), fullPage: true });
        }
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "100%"; });
    await page.locator("#viewComparisonCalls").click();
    await page.locator("#comparisonRecordsB").click();
    const count = reads.length;
    await page.getByRole("button", { name: "Back to comparison", exact: true }).click();
    await page.getByRole("button", { name: "View numbers", exact: true }).click();
    await expect(page.locator(".compare-inspection table").first()).toBeVisible();
    await page.getByRole("button", { name: "Back to comparison", exact: true }).click();
    await page.locator("#viewComparisonCalls").click();
    await expect(page.locator("#comparisonRecordsB")).toHaveAttribute("aria-selected", "true");
    assert.equal(reads.length, count);
});

test("Analyze entry alignment and disclosure remain intact at actual 200% browser zoom", {
    timeout: 30000, skip: !process.env.WIRE_CHART_NATIVE_ZOOM,
}, async t => {
    const { page, unzoomed, reads } = await setup(t, { nativeZoom: true });
    const zoomed = await page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio }));
    assert.ok(Math.abs(zoomed.dpr / unzoomed.dpr - 2) < .01);
    assert.ok(Math.abs(zoomed.width / unzoomed.width - .5) < .01);
    const proof = process.env.WIRE_ANALYZE_ENTRY_PROOFS;
    if (proof) {
        await mkdir(proof, { recursive: true });
        await writeFile(path.join(proof, "native-zoom.json"), JSON.stringify({ unzoomed, zoomed }));
    }
    for (const theme of ["dark", "light"]) {
        await chooseTheme(page, theme);
        await page.evaluate(() => document.fonts.ready);
        const value = await geometry(page);
        checkAnalyzeGeometry(value, (ok, message) => assert.ok(ok, `${message}: ${JSON.stringify(value)}`));
        if (proof) {
            const capture = await page.context().newCDPSession(page);
            const image = await capture.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
            await capture.detach();
            await writeFile(path.join(proof, `native-200-${theme}.png`), Buffer.from(image.data, "base64"));
        }
        const count = reads.length;
        await page.locator("#openAnalyzeFilters").click();
        await expect(page.locator("#dateFilter-control")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(page.locator("#openAnalyzeFilters")).toBeFocused();
        await page.locator("#openChartReference").click();
        await expect(page.locator("#openChartReference")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(page.locator("#openChartReference")).toBeFocused();
        assert.equal(reads.length, count);
    }
});

test("the four figures share one row rhythm and Why calls failed lists each tool once", { timeout: 30000 }, async t => {
    const { page } = await setup(t);
    await expect(page.locator("#analyzeFigures .analyze-figure-reasons .analyze-figure-row").first()).toBeVisible();
    for (const theme of ["dark", "light"]) {
        await chooseTheme(page, theme);
        await page.mouse.move(0, 0);
        const figures = await page.evaluate(() => [...document.querySelectorAll("#analyzeFigures .analyze-figure")].map(figure => {
            const rows = [...figure.querySelectorAll(".analyze-figure-row, .analyze-figure-line")].map(row => {
                const box = row.getBoundingClientRect(), amount = row.querySelector(".analyze-figure-amount").getBoundingClientRect();
                return { top: box.top, height: box.height, amountMiddle: amount.top + amount.height / 2 };
            });
            return { top: figure.getBoundingClientRect().top, rows, value: figure.querySelector(".analyze-figure-value")?.textContent ?? null,
                tools: [...figure.querySelectorAll(".analyze-figure-tool-item")].map(item => item.dataset.tool) };
        }));
        assert.equal(figures.length, 4);
        assert.ok(figures.every(figure => Math.abs(figure.top - figures[0].top) <= 1), "four columns at this width");
        const reasons = figures[2];
        assert.ok(reasons.value, "Why calls failed states its failed-call total like its peers");
        // Row n starts at the same height in every figure, and the amounts share one line.
        for (let index = 0; index < 2; index++) {
            const rows = figures.map(figure => figure.rows[index]).filter(Boolean);
            assert.ok(rows.length >= 2, `row ${index + 1} appears in more than one figure`);
            for (const row of rows) {
                assert.ok(Math.abs(row.top - rows[0].top) <= 1 && Math.abs(row.height - rows[0].height) <= 1, `row ${index + 1} aligns: ${JSON.stringify(rows)}`);
                assert.ok(Math.abs(row.amountMiddle - rows[0].amountMiddle) <= 1, `row ${index + 1} amounts align: ${JSON.stringify(rows)}`);
            }
        }
        assert.ok(reasons.tools.length && new Set(reasons.tools).size === reasons.tools.length, `each tool appears once: ${JSON.stringify(reasons.tools)}`);
    }
});

test("Why calls failed keeps a used tool that never failed as an empty row, after the tools that failed", { timeout: 30000 }, async t => {
    const { page } = await setup(t);
    const figure = page.locator("#analyzeFigures .analyze-figure-reasons");
    await expect(figure.locator(".analyze-figure-row").first()).toBeVisible();
    const toggle = page.locator("#analyzeFigureReasonsToggle");
    if (await toggle.count()) await toggle.click();
    const rows = await figure.evaluate(node => [...node.querySelectorAll(".analyze-figure-tool-summary")].map(row => {
        const bar = row.querySelector(".analyze-figure-bar").firstElementChild;
        return { tool: row.closest("[data-tool]").dataset.tool, failed: row.classList.contains("analyze-figure-tool-clear") ? 0 : null,
            amount: row.querySelector(".analyze-figure-amount").textContent.trim(), opens: row.tagName === "SUMMARY",
            drawn: bar.getBoundingClientRect().width, label: row.getAttribute("aria-label") };
    }));
    const clear = rows.filter(row => row.failed === 0);
    assert.deepEqual(clear.map(row => row.tool).sort(), ["workiq-ask", "workiq-get_schema"], JSON.stringify(rows));
    assert.ok(rows.findIndex(row => row.failed === 0) > rows.findLastIndex(row => row.failed === null), "tools that failed come first");
    for (const row of clear) {
        assert.equal(row.amount, "0% (0)");
        assert.equal(row.opens, false, "an empty row has nothing to open");
        assert.equal(row.drawn, 0, "no paint for zero");
        assert.match(row.label, /: no failed calls in its 1 call$/);
    }
});

test("showing only failed calls keeps tools that never failed as empty rows in Work IQ tool calls", { timeout: 30000 }, async t => {
    const { page, runtime } = await setup(t);
    await page.goto(new URL("/?result=failure", runtime.url).href);
    await ready(page);
    const card = page.locator('#percentageCharts [data-breakdown="tools"]');
    await expect(card.locator("h3")).toHaveText("Failed Work IQ tool calls");
    const rows = await card.locator(".percentage-tool-list > li").evaluateAll(items => items.map(item => ({
        tool: item.querySelector(".percentage-label").textContent, clear: item.classList.contains("percentage-row-clear"),
        value: item.querySelector(".percentage-value").textContent.trim(), link: item.querySelector(".percentage-label").hasAttribute("href"),
        drawn: item.querySelector(".percentage-bar").getBoundingClientRect().width, label: item.querySelector(".percentage-label").getAttribute("aria-label") })));
    assert.deepEqual(rows.filter(row => row.clear).map(row => row.tool).sort(), ["workiq-ask", "workiq-get_schema"], JSON.stringify(rows));
    assert.ok(rows.filter(row => !row.clear).length && rows.findIndex(row => row.clear) > rows.findLastIndex(row => !row.clear), "failed tools come first");
    for (const row of rows.filter(row => row.clear)) {
        assert.equal(row.value, "0% (0)");
        assert.equal(row.link, false, "an empty row opens nothing");
        assert.equal(row.drawn, 0, "no paint for zero");
        assert.match(row.label, /: no failed calls in its 1 call\.$/);
    }
});

test("a tool's quick view opens in place with every reason and code uncut, in shares of all failed calls", { timeout: 60000 }, async t => {
    const { page } = await setup(t);
    const item = page.locator("#analyzeFigures .analyze-figure-tool-item").first(), summary = item.locator("summary");
    await expect(summary).toBeVisible();
    // Closed, a row is the tool and its share only.
    assert.equal(await item.locator(".analyze-figure-quick-line").first().isVisible(), false);
    assert.equal(await page.locator(".analyze-figure-reasons>.analyze-figure-quick-note").first().isVisible().catch(() => false), false);
    // Reduced motion opens it without a transition.
    assert.equal(await item.evaluate(node => getComputedStyle(node, "::details-content").transitionDuration.split(",").every(value => parseFloat(value) === 0)), true);
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(item).toHaveJSProperty("open", true);
    await expect(summary).toBeFocused();
    const read = () => page.evaluate(() => {
        const number = text => Number(text.replace(/[^0-9.]/g, ""));
        const amount = node => { const value = node.querySelector(".analyze-figure-amount"); return { percent: number(value.querySelector("strong").textContent), count: Number(/\(([\d,]+)\)/.exec(value.textContent)[1].replace(/,/g, "")), text: value.textContent.trim() }; };
        const figure = document.querySelector(".analyze-figure-reasons"), total = number(figure.querySelector(".analyze-figure-value").textContent);
        const tools = [...figure.querySelectorAll(".analyze-figure-tool-item")].map(node => ({ open: node.open, ...amount(node.querySelector("summary")),
            lines: [...node.querySelectorAll(".analyze-figure-quick-line")].map(line => ({ ...amount(line), title: line.querySelector(".analyze-figure-quick-title").textContent,
                codes: line.querySelector(".analyze-figure-quick-codes")?.textContent ?? null })) }));
        const right = figure.getBoundingClientRect().right;
        const cut = [...figure.querySelectorAll(".analyze-figure-tool-item[open] *")].filter(node => getComputedStyle(node).textOverflow === "ellipsis"
            || node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== "visible" || node.getBoundingClientRect().right > right + 0.5).map(node => node.className);
        return { total, tools, cut, text: figure.innerText, head: figure.querySelector(".analyze-figure-tool-item[open] .analyze-figure-quick-head")?.textContent };
    });
    for (const [width, theme] of [[1920, "dark"], [1920, "light"], [1400, "light"], [700, "dark"]]) {
        await page.setViewportSize({ width, height: 1080 });
        await chooseTheme(page, theme);
        const value = await read(), opened = value.tools.find(tool => tool.open);
        assert.deepEqual(value.cut, [], `nothing in the quick view is cut at ${width}px ${theme}`);
        assert.doesNotMatch(value.text, /…|\+\d+ more/, "no ellipsis or +N more");
        assert.equal(value.head, `Share of all ${value.total} failed calls`);
        // Every share has one base, the failed-call total: a tool's reasons add up to the tool, and the tools to the total.
        assert.equal(value.tools.reduce((sum, tool) => sum + tool.count, 0), value.total);
        assert.equal(opened.lines.reduce((sum, line) => sum + line.count, 0), opened.count);
        for (const row of [...value.tools, ...opened.lines]) {
            assert.match(row.text, /^\d+(\.\d)?% \(\d+\)$/, `percentage first, count in parentheses: ${row.text}`);
            assert.ok(Math.abs(row.percent - Math.round(1000 * row.count / value.total) / 10) < 0.051, `${row.text} is a share of ${value.total}`);
        }
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    // Choosing a reason filters to it and keeps its tool open; choosing it again removes the filter.
    const line = item.locator(".analyze-figure-quick-line").first();
    const lineId = await line.getAttribute("id");
    await line.click();
    await expect(page.locator(`#${lineId}`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator("#analyzeFigures .analyze-figure-tool-item").first()).toHaveJSProperty("open", true);
    const reason = await page.locator(`#${lineId} .analyze-figure-quick-title`).textContent();
    await expect(page.locator("#analyzeResultScope")).toContainText(reason);
    await page.locator(`#${lineId}`).click();
    await expect(page.locator(`#${lineId}`)).not.toHaveAttribute("aria-current", "true");
    await expect(page.locator("#analyzeResultScope")).not.toContainText(reason);
    // The keyboard closes it again.
    const again = page.locator("#analyzeFigures .analyze-figure-tool-item").first();
    await again.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(again).toHaveJSProperty("open", false);
});

test("each figure draws its shares, and its own actions look clickable", { timeout: 30000 }, async t => {
    const { page } = await setup(t);
    await expect(page.locator("#analyzeFigures .analyze-figure-reasons .analyze-figure-row").first()).toBeVisible();
    const read = () => page.evaluate(() => {
        const percent = node => Number(node.querySelector(".analyze-figure-amount strong")?.textContent.replace("%", ""));
        const bars = [...document.querySelectorAll(".analyze-figure-reasons .analyze-figure-tool-summary")].map(row => {
            const bar = row.querySelector(".analyze-figure-bar"), fill = bar?.firstElementChild;
            return { share: percent(row), drawn: bar ? 100 * fill.getBoundingClientRect().width / bar.getBoundingClientRect().width : null };
        });
        const strips = Object.fromEntries([...document.querySelectorAll("#analyzeFigures .analyze-figure")].map(figure =>
            [figure.className.split(" ").at(-1), figure.querySelectorAll(".analyze-figure-strip>span").length]));
        // This fixture has too few reasons and no token counts for the figures' own actions; style a stand-in like them.
        if (!document.querySelector("#analyzeFigures .analyze-action")) {
            const probe = document.createElement("button"); probe.className = "quiet analyze-action"; probe.dataset.probe = "";
            probe.append("Show more", document.querySelector("#analyzeFigures svg").cloneNode(true));
            document.querySelector("#analyzeFigures .analyze-figure").append(probe);
        }
        const actions = [...document.querySelectorAll("#analyzeFigures .analyze-action")].map(action => ({ text: action.textContent,
            icon: Boolean(action.querySelector("svg")), outline: getComputedStyle(action, "::before").borderTopColor }));
        return { bars, strips, actions, tools: document.querySelectorAll(".analyze-figure-tool-item").length };
    });
    const before = await read();
    assert.ok(before.bars.length && before.bars.every(bar => bar.drawn !== null && Math.abs(bar.drawn - bar.share) < 1), `each tool's bar is its share: ${JSON.stringify(before.bars)}`);
    for (const key of ["analyze-figure-interactions", "analyze-figure-calls"]) assert.ok(before.strips[key] > 0, `${key} has its split bar`);
    assert.ok(before.actions.length && before.actions.every(action => action.icon && action.outline !== "rgba(0, 0, 0, 0)"),
        `figure actions carry an icon and a visible outline: ${JSON.stringify(before.actions)}`);
    const toggle = page.locator("#analyzeFigureReasonsToggle");
    if (await toggle.count()) {
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(toggle).toBeFocused();
        const opened = await read();
        assert.ok(opened.tools > before.tools, "Show more lists every tool");
    }
});

async function clickOutside(page, dialog) {
    const box = await dialog.boundingBox();
    assert.ok(box.x > 16 || box.y > 16, "The modal has reachable outside space");
    const point = box.x > 16 ? { x: box.x - 8, y: box.y + 20 } : { x: box.x + 20, y: box.y - 8 };
    await page.mouse.click(point.x, point.y);
}

test("Filters consume nested outside clicks and Escape backs out of Guide exact data before exiting", { timeout: 30000 }, async t => {
    const { page, reads } = await setup(t);
    const dialog = page.locator("#analyzeFilterDialog"), guide = page.locator("#meaning");
    const count = reads.length, url = page.url();
    await page.locator("#openAnalyzeFilters").click();
    await page.locator("#outcomeFilter-control").click();
    await page.locator('.select-popup [data-value="failure"]').click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".select-popup")).not.toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#outcomeFilter-control")).toBeFocused();
    await expect(page.locator("#openAnalyzeFilters")).toHaveText("Filters");
    await page.locator("#toolFilter-control").click();
    await clickOutside(page, dialog);
    await expect(page.locator(".select-popup")).not.toBeVisible();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator("#main")).toBeFocused();
    assert.equal(reads.length, count);
    assert.equal(page.url(), url, "Dismissal cannot click a chart or navigation control through the backdrop");
    await page.locator("#openChartReference").click();
    await expect(guide).toBeVisible();
    assert.equal(await guide.evaluate(node => node.matches(":modal")), false);
    await page.keyboard.press("Escape");
    await expect(guide).not.toBeVisible();
    await expect(page.locator("#openChartReference")).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#openChartReference").click();
    await page.locator("#chartReferenceTopicToggle").click();
    await page.locator('#chartReferenceTopics button[data-reference-topic="outcomes"]').click();
    await page.locator("#chartReferenceShowData").click();
    await page.keyboard.press("Escape");
    await expect(guide).toBeVisible();
    await expect(page.locator("#chartReferenceExact")).not.toBeVisible();
    await expect(page.locator("#chartReferenceShowData")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(guide).not.toBeVisible();
    assert.equal(reads.length, count);
    await page.locator("#activityList .card-glance").first().locator(".card-glance-when").click();
    const reader = page.locator("#contextSidebar");
    await expect(reader).toBeVisible();
    assert.equal(await reader.evaluate(node => node.matches(":modal")), true);
    await reader.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    const narrowReader = await reader.boundingBox();
    assert.equal(narrowReader.x, 0);
    assert.equal(narrowReader.width, await page.locator(".app-header").evaluate(n => n.getBoundingClientRect().width), "The reader spans the same painted width as the header");
    await page.keyboard.press("Escape");
    await expect(reader).not.toBeVisible();
    await ready(page);
    assert.equal(page.url(), url);
    await page.setViewportSize({ width: 768, height: 844 });
    await page.locator("#activityList .card-glance").first().locator(".card-glance-when").click();
    await expect(reader).toBeVisible();
    assert.equal(await reader.evaluate(node => node.matches(":modal")), true);
    await reader.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    await clickOutside(page, reader);
    await expect(reader).not.toBeVisible();
    await ready(page);
    assert.equal(page.url(), url);
});

test("Filters glide reversibly and preserve drafts and sidebar policy across motion media changes", { timeout: 30000 }, async t => {
    const { page, reads, olderDay } = await setup(t);
    const proof = process.env.WIRE_ANALYZE_ENTRY_PROOFS;
    if (proof) await mkdir(proof, { recursive: true });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const dialog = page.locator("#analyzeFilterDialog"), trigger = page.locator("#openAnalyzeFilters");
    const count = reads.length;
    await trigger.click();
    const animation = await dialog.evaluate(node => {
        const animation = node.getAnimations().find(item => item.effect.target === node);
        animation.pause(); animation.currentTime = 120;
        const matrix = new DOMMatrix(getComputedStyle(node).transform);
        return { duration: animation.effect.getTiming().duration, easing: animation.effect.getTiming().easing,
            transform: getComputedStyle(node).transform, opacity: getComputedStyle(node).opacity, x: matrix.m41, y: matrix.m42 };
    });
    assert.equal(animation.duration, 320);
    assert.equal(animation.easing, "cubic-bezier(0.2, 0, 0, 1)");
    assert.equal(Number(animation.opacity), 1);
    assert.ok(animation.x > 40); assert.equal(animation.y, 0);
    if (proof) await page.screenshot({ path: path.join(proof, "filter-opening-midpoint.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    const exit = await dialog.evaluate(node => {
        const animation = node.getAnimations().find(item => item.effect.target === node);
        animation.pause(); animation.currentTime = 0;
        return { start: animation.effect.getKeyframes()[0].transform, opacity: getComputedStyle(node).opacity };
    });
    assert.equal(exit.start, animation.transform, "Reversal starts at the painted position, not a reset endpoint");
    assert.equal(Number(exit.opacity), Number(animation.opacity));
    if (proof) await page.screenshot({ path: path.join(proof, "filter-reversed-midpoint.png") });
    await trigger.evaluate(node => node.click());
    await expect(page.locator("#dateFilter-control")).toBeFocused();
    await dialog.evaluate(node => node.getAnimations().filter(item => item.effect.target === node).forEach(item => item.finish()));
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveAttribute("data-closing", "");
    await expect(page.locator("#analyzeFilterPanel")).not.toHaveAttribute("inert", "");
    await selectActivityOption(page, "dateFilter", "custom");
    await page.locator("#fromFilter").fill(olderDay);
    await page.keyboard.press("Escape");
    await expect(page.locator("#dateFilter-control")).toBeFocused();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#dateFilter")).toHaveValue("capture");
    await expect(page.locator("#analyzeDates")).toBeHidden();
    await dialog.evaluate(node => {
        window.heldFilterMotion = node.getAnimations().find(item => item.effect.target === node);
        window.heldFilterMotion.pause(); window.heldFilterMotion.currentTime = 80;
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await dialog.evaluate(node => node.getAnimations().includes(window.heldFilterMotion)), true);
    await dialog.evaluate(() => window.heldFilterMotion.finish());
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await trigger.click();
    await expect(dialog).toBeVisible();
    assert.equal(await dialog.evaluate(node => node.getAnimations().find(item => item.effect.target === node)?.effect.getTiming().duration), 320);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    assert.equal(reads.length, count);
});
