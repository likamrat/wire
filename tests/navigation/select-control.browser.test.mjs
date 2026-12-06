import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { renderHtmlShell } from "../../lib/render.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { createSelectControls } from "../../web/select-control.mjs";
import { selectStyles } from "../../web/select-styles.mjs";
import { createEvidenceUX } from "../../web/ux.mjs";
import { uxIcons } from "../../web/ux-icons.mjs";
import { dimensionalIcons } from "../../web/dimensional-icons.mjs";
import { createDimensionalCharts } from "../../lib/dimensional-charts.mjs";
import { createPercentageCharts } from "../../lib/percentage-charts.mjs";
import { createServiceCategories } from "../../lib/service-categories.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { fixture, exportCatalogFor, chooseTheme, selectActivityOption, openAnalyzeFilters, navigateMain, navigateSettings, automaticScoreOffSummary, UNBOUND_FIXTURE_BOOTSTRAP } from "../support/helpers.mjs";

const proofDir = process.env.WORKIQ_SELECT_PROOFS;
const records = ["/me/events", "/me/messages", "/me/drive"].map((endpoint, index) => {
    const record = fixture(`synthetic-control-${index}`);
    record.project = index === 2 ? "A long synthetic project name that must remain fully readable in the option panel" : "Synthetic project " + (index + 1);
    record.projectId += index;
    record.toolCalls[0].requestedApiPath = endpoint;
    return record;
});
test("select pointer choices remain owned by ordinary, modal and popover surfaces", async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    for (const surface of ["main", "dialog", "section"]) {
        const page = await browser.newPage();
        await page.setContent(`<style>${selectStyles}</style><${surface}${surface === "section" ? ' popover="auto"' : ""}>
            <label for="scope">Scope</label><select id="scope"><option value="all">All activity</option>
            <option value="selected">Selected activity</option></select></${surface}>`);
        await page.addScriptTag({ content: `
            const ux = (${createEvidenceUX.toString()})(${JSON.stringify(uxIcons)});
            window.controls = (${createSelectControls.toString()})(ux);
            window.changes = 0;
            document.querySelector("select").addEventListener("change", () => window.changes++);
            document.querySelector("dialog")?.showModal();
            document.querySelector("[popover=auto]")?.showPopover();
        ` });
        await page.locator("#scope-control").click();
        await page.getByRole("option", { name: "Selected activity", exact: true }).click();
        assert.equal(await page.locator("#scope").inputValue(), "selected", surface);
        assert.equal(await page.evaluate(() => changes), 1, surface);
        if (surface === "dialog") assert.equal(await page.locator("dialog").evaluate(node => node.open), true);
        if (surface === "section") assert.equal(await page.locator("section").evaluate(node => node.matches(":popover-open")), true);
        await page.close();
    }
});

test("select replacement scrubs held attributes without publishing invalid SVG geometry", async t => {
    const errors = [];
    let browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); if (registered) assert.deepEqual(errors, []); });
    browser = await chromium.launch();
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error" && /^Error: <[\w:-]+> attribute [\w:-]+:/i.test(message.text())) errors.push(message.text());
    });
    registered = true;
    await page.setContent(`<style>${selectStyles}</style><label for="privateScope">Source</label>
        <select id="privateScope"><option value="private-first">First source</option><option value="private-second">Second source</option></select>`);
    await page.addScriptTag({ content: `
        const ux = (${createEvidenceUX.toString()})(${JSON.stringify(uxIcons)});
        window.controls = (${createSelectControls.toString()})(ux, {
            decorateOption(label) { label.prepend(ux.icon("search")); }
        });
        window.oldValue = document.querySelector("#privateScope-control .select-value").lastChild;
        window.oldSvg = document.querySelector("#privateScope-control .select-value svg");
        window.oldGeometry = ["width", "height", "viewBox"].map(name => oldSvg.getAttributeNode(name));
        const circle = oldSvg.querySelector("circle");
        window.oldCircleGeometry = ["cx", "cy", "r"].map(name => circle.getAttributeNode(name));
        circle.setAttribute("data-private-record", "private-circle");
        window.oldCirclePrivate = circle.getAttributeNode("data-private-record");
        const rect = document.createElementNS(oldSvg.namespaceURI, "rect");
        for (const [name, value] of Object.entries({x: 2, y: 2, rx: 1, ry: 1, width: 12, height: 12})) rect.setAttribute(name, value);
        rect.setAttribute("data-private-record", "private-shape");
        oldSvg.append(rect);
        window.oldRectGeometry = ["x", "y", "rx", "ry"].map(name => rect.getAttributeNode(name));
        window.oldRectPrivate = rect.getAttributeNode("data-private-record");
        oldSvg.setAttribute("data-private-record", "private-first");
        window.oldSvgPrivate = oldSvg.getAttributeNode("data-private-record");
        window.removedWithData = [];
        const remove = Element.prototype.removeAttribute;
        Element.prototype.removeAttribute = function (name) {
            const attribute = this.getAttributeNode(name);
            if ([window.oldOption, oldSvgPrivate, oldRectPrivate, oldCirclePrivate].includes(attribute) && attribute?.value) removedWithData.push(attribute.name);
            return remove.call(this, name);
        };
    ` });
    await page.locator("#privateScope-control").click();
    await page.evaluate(() => { window.oldOption = document.querySelector('.select-option[data-value="private-first"]').getAttributeNode("data-value"); });
    await page.getByRole("option", { name: "Second source", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => ({ value: oldValue.data, option: oldOption.value,
        privateSvg: oldSvgPrivate.value, privateRect: oldRectPrivate.value, rectGeometry: oldRectGeometry.map(attribute => attribute.value),
        privateCircle: oldCirclePrivate.value, circleGeometry: oldCircleGeometry.map(attribute => attribute.value), removedWithData,
        geometry: oldGeometry.map(attribute => attribute.value), attached: oldSvg.attributes.length })),
    { value: "", option: "", privateSvg: "", privateRect: "", rectGeometry: ["", "", "", ""],
        privateCircle: "", circleGeometry: ["", "", ""], removedWithData: [], geometry: ["", "", ""], attached: 0 });
    await page.evaluate(() => controls.withdrawAccess());
});

test("shipped icons and chart primitives retire without attribute parser errors", async t => {
    const errors = [];
    let browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); if (registered) assert.deepEqual(errors, []); });
    browser = await chromium.launch();
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error" && /^Error: <[\w:-]+> attribute [\w:-]+:/i.test(message.text())) errors.push(message.text());
    });
    registered = true;
    await page.setContent('<label for="icons">Icons</label><select id="icons"><option>First</option><option>Second</option></select>');
    await page.addScriptTag({ content: `
        const icons = ${JSON.stringify({ ...uxIcons, ...dimensionalIcons })}, ux = (${createEvidenceUX.toString()})(icons);
        const dimensional = (${createDimensionalCharts.toString()})();
        const chartHost = document.createElement("div");
        const chart = (${createPercentageCharts.toString()})({dimensional,
            categories: (${createServiceCategories.toString()})(), results: (${createRecordedResults.toString()})(),
            ux, icons: ${JSON.stringify(dimensionalIcons)}, createLink: () => {
                const link = document.createElement("a"); link.href = "#analyze?tool=private-tool"; return link;
            }}).mount(chartHost);
        chart.update(${JSON.stringify(buildActivityAnalytics([fixture("geometry-inventory")]))}, {layer: "tool", filters: {}});
        const flat = dimensional.flatSvg({total: 1, maximum: 1,
            values: {success: 1, failure: 0, unknown: 0, partial: 0, other: 0, transport: 0}});
        window.controls = (${createSelectControls.toString()})(ux, {
            decorateOption(label) {
                for (const name of Object.keys(icons)) label.append(ux.icon(name));
                for (const svg of chartHost.querySelectorAll("svg")) label.append(svg.cloneNode(true));
                label.append(new DOMParser().parseFromString(flat, "image/svg+xml").documentElement);
            }
        });
        const nodes = [...document.querySelectorAll("#icons-control .select-value svg, #icons-control .select-value svg *")];
        window.heldGeometry = nodes.flatMap(node => [...node.attributes]);
        const inventory = new Map();
        for (const node of nodes) {
            if (!inventory.has(node.localName)) inventory.set(node.localName, new Set());
            for (const attribute of node.attributes) inventory.get(node.localName).add(attribute.name);
        }
        window.svgInventory = Object.fromEntries([...inventory].sort().map(([tag, names]) => [tag, [...names].sort()]));
        window.privateRemovals = [];
        const remove = Element.prototype.removeAttribute;
        Element.prototype.removeAttribute = function (name) {
            const attribute = this.getAttributeNode(name);
            if (heldGeometry.includes(attribute) && /^(data-|href$|title$|aria-label$)/.test(name) && attribute.value) privateRemovals.push(name);
            return remove.call(this, name);
        };
        controls.withdrawAccess();
        chart.withdrawAccess();
    ` });
    assert.ok(await page.evaluate(() => heldGeometry.length > 100), "Exercise the actual complete installed icon set.");
    assert.equal(await page.evaluate(() => heldGeometry.every(attribute => attribute.value === "")), true);
    assert.deepEqual(await page.evaluate(() => privateRemovals), []);
    const inventory = await page.evaluate(() => svgInventory);
    assert.deepEqual(Object.keys(inventory), ["a", "circle", "defs", "ellipse", "g", "line", "linearGradient", "path", "polygon", "polyline", "rect", "stop", "svg"]);
    t.diagnostic(JSON.stringify(inventory));
});

async function setup(run, options = {}) {
    const errors = [], rejected = [], requests = [];
    const shell = renderHtmlShell("a".repeat(64), "select-proof", UNBOUND_FIXTURE_BOOTSTRAP);
    const server = createServer(async (req, res) => {
        if (req.method === "GET" && req.url === "/") {
            res.setHeader("Content-Type", "text/html");
            res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'nonce-select-proof'; style-src 'unsafe-inline'; font-src data:; connect-src 'self'; base-uri 'none'");
            return res.end(shell);
        }
        if (req.method === "GET" && req.url === "/favicon.ico") return res.writeHead(204).end();
        if (req.method === "GET" && req.url === "/assets/marked.mjs") {
            res.setHeader("Content-Type", "text/javascript");
            return res.end(await readFile(new URL("../../node_modules/marked/lib/marked.esm.js", import.meta.url)));
        }
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url === "/api/evaluation/automatic/summary") return res.end(JSON.stringify(automaticScoreOffSummary()));
        if (req.method !== "POST" || req.url !== "/api/snapshot") {
            rejected.push(`${req.method} ${req.url}`);
            return res.writeHead(403).end('{"error":"Only synthetic snapshot reads are permitted."}');
        }
        let body = ""; for await (const chunk of req) body += chunk;
        const input = JSON.parse(body);
        requests.push(input);
        res.end(JSON.stringify({
            revision: 1, scenarios: records, exports: [], exportCatalog: exportCatalogFor(records),
            coverage: { since: "2026-09-01", until: "2026-09-30", notes: ["Synthetic control proof only."] },
            analytics: { ...buildActivityAnalytics(records, input), revision: 1 },
        }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
        browser = await chromium.launch();
        const context = await browser.newContext({ colorScheme: "light", reducedMotion: "reduce", timezoneId: "America/Los_Angeles", ...options });
        context.setDefaultTimeout(5000);
        await context.addInitScript(() => {
            window.controlChanges = [];
            document.addEventListener("change", (event) => {
                if (event.target instanceof HTMLSelectElement) window.controlChanges.push({ id: event.target.id, value: event.target.value });
            });
            Object.defineProperty(navigator, "clipboard", { value: {
                readText: () => { throw new Error("Clipboard is excluded from control proof."); },
                writeText: () => { throw new Error("Clipboard is excluded from control proof."); },
            } });
        });
        context.on("page", (page) => {
            page.on("pageerror", (error) => errors.push(error.message));
            page.on("request", (request) => { if (new URL(request.url()).origin !== origin) rejected.push(request.url()); });
        });
        if (proofDir) await mkdir(proofDir, { recursive: true });
        await run({ context, origin, requests });
        assert.deepEqual(errors, [], "No browser errors");
        assert.deepEqual(rejected, [], "No external traffic, private evidence reads, mutations, import, export or clipboard");
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
    }
}
async function ready(page) {
    await page.locator("#workspace").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#workspace").getAttribute("aria-busy") === "false");
}
async function openFields(page) {
    await openAnalyzeFilters(page);
    if (!await page.locator("#moreFilters").evaluate(node => node.open)) await page.locator("#moreFilters > summary").click();
}
async function choose(page, id, value) {
    await selectActivityOption(page, id, value);
    await ready(page);
}
async function capture(page, name) {
    if (proofDir) await page.screenshot({ path: path.join(proofDir, name + ".png"), fullPage: false });
}
async function geometry(page) {
    return page.evaluate(() => {
        const rect = (node) => {
            const box = node.getBoundingClientRect(), style = getComputedStyle(node);
            return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom,
                radius: style.borderRadius, color: style.color, background: style.backgroundColor, padding: style.padding };
        };
        const trigger = document.querySelector("#layerFilter-control");
        const label = trigger.querySelector(".select-value"), icon = trigger.querySelector(".select-chevron");
        return {
            trigger: rect(trigger), label: rect(label), icon: rect(icon),
            fieldRadius: getComputedStyle(document.documentElement).getPropertyValue("--radius-field").trim(),
            paint: { top: getComputedStyle(trigger, "::before").top, bottom: getComputedStyle(trigger, "::before").bottom },
            popup: rect(document.querySelector(".select-popup")), peer: [...document.querySelectorAll("#filters .select-trigger")].filter(node => node.checkVisibility()).map(rect),
            rows: [...document.querySelectorAll(".select-option")].map((row) => {
                const label = row.querySelector(".select-option-label");
                return { ...rect(row), label: { ...rect(label), clipped: label.scrollHeight > label.clientHeight || label.scrollWidth > label.clientWidth } };
            }), overflow: document.documentElement.scrollWidth > innerWidth,
        };
    });
}
function contrast(foreground, background) {
    const luminance = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05);
}

async function fieldGeometry(page, selector = "#filters .filter-field:has(.select-trigger)") {
    return page.locator(selector).evaluateAll((fields) => {
        const box = (node) => {
            const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
            return { x, y, width, height, right, bottom };
        };
        const textBoxes = (node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()].map((rect) => box({ getBoundingClientRect: () => rect }));
        };
        return fields.filter(field => field.querySelector(".select-trigger")?.checkVisibility()).map((field) => {
            const label = field.querySelector("label"), trigger = field.querySelector(".select-trigger");
            const heading = label.closest(".help-heading"), help = heading?.querySelector(".ux-help");
            const paint = getComputedStyle(trigger, "::before");
            return {
                id: trigger.dataset.selectId, field: box(field), label: box(label), text: textBoxes(label),
                value: box(trigger.querySelector(".select-value")), valueText: textBoxes(trigger.querySelector(".select-value")),
                trigger: box(trigger), heading: heading ? box(heading) : null,
                help: help ? box(help) : null, icon: help ? box(help.querySelector("svg")) : null,
                inset: parseFloat(getComputedStyle(trigger).paddingLeft),
                paint: { left: trigger.getBoundingClientRect().left + parseFloat(paint.left),
                    top: trigger.getBoundingClientRect().top + parseFloat(paint.top),
                    height: trigger.getBoundingClientRect().height - parseFloat(paint.top) - parseFloat(paint.bottom) },
                lineHeight: parseFloat(getComputedStyle(label).lineHeight),
                fontSize: parseFloat(getComputedStyle(label).fontSize),
                valueFontSize: parseFloat(getComputedStyle(trigger).fontSize),
                labelFor: label.htmlFor, triggerId: trigger.id, labelId: label.id,
                labelledBy: trigger.getAttribute("aria-labelledby"),
            };
        });
    });
}

function assertFieldGeometry(fields, scale) {
    const center = (rect) => rect.y + rect.height / 2;
    for (const field of fields) {
        assert.equal(field.inset, Math.max(12, 8 * scale), "Label and value share a text-scaled painted-edge inset");
        assert.ok(Math.abs(field.text[0].x - field.valueText[0].x) <= 1, `${field.id}: label/value left edge`);
        assert.ok(Math.abs(field.valueText[0].x - field.paint.left - field.inset) <= 1, `${field.id}: shared painted-edge inset`);
        assert.equal(field.labelFor, field.triggerId);
        assert.ok(field.labelledBy.split(" ").includes(field.labelId));
        assert.ok(field.lineHeight >= field.fontSize * 1.4, "Readable label line height through text zoom");
        assert.ok(field.trigger.height >= 44);
        assert.ok(field.paint.height >= 36, "Wrapped selected values retain a complete painted field");
        assert.ok(field.field.x <= field.text[0].x && field.label.right <= field.field.right + 1);
        for (const line of field.text) assert.ok(line.x >= field.label.x - 1 && line.right <= field.label.right + 1, "Every wrapped label line stays inside its field");
        assert.ok(field.trigger.bottom <= field.field.bottom + 1, "Field owns its label and control");
        assert.ok(field.value.height >= field.valueFontSize * 1.4, "Selected value line box is not clipped by text zoom");
        if (field.help) {
            const last = field.text.at(-1);
            assert.ok(Math.abs(center(last) - center(field.icon)) <= 2, `${field.id}: info shares final label line`);
            assert.ok(field.help.x >= last.right + 3 && field.help.right <= field.field.right + 1, "Help target follows the final visible text line");
            for (const line of field.text) assert.ok(field.help.x >= line.right || field.help.y >= line.bottom || field.help.bottom <= line.y, "Help target cannot overlap any label line");
            assert.ok(field.help.bottom <= field.trigger.y - 3, "Help target is separate from dropdown");
            assert.ok(Math.abs(field.trigger.y - field.heading.bottom - 4) <= 1, "Shared field gap");
        }
        for (const peer of fields.filter((peer) => Math.abs(peer.trigger.y - field.trigger.y) <= 1)) {
            assert.ok(Math.abs(peer.text.at(-1).bottom - field.text.at(-1).bottom) <= 1, "Final text baselines align on each wrapped row");
        }
    }
}

// This cap bounds a serial sweep of every field in 16 theme/width/zoom variants (about 28 s on a quiet machine),
// not a product deadline; each step keeps its 5 s wait, and parallel suite runs slow the whole sweep 2-3 times.
test("select fields share label/value insets and baselines through themes, wrapping and text zoom", { timeout: 120000 }, async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage(), measurements = [];
    for (const theme of ["light", "dark"]) for (const width of [375, 820, 1200, 1466]) for (const scale of [1, 2]) {
        await page.setViewportSize({ width, height: 1200 });
        await page.goto(origin); await ready(page); await chooseTheme(page, theme);
        await openFields(page);
        await page.evaluate((scale) => document.documentElement.style.fontSize = `${scale * 16}px`, scale);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => matchMedia("(max-width:699px)").matches ||
            parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-sidebar-width")) === document.querySelector("#sidebar").getBoundingClientRect().width);
        const beforeRequests = requests.length;
        const fields = await fieldGeometry(page);
        assert.ok(fields.some(field => field.id === "toolFilter") && fields.some(field => field.id === "projectFilter"),
            "Measure visible single-choice fields in both the primary and expanded filter groups.");
        assertFieldGeometry(fields, scale);
        if (width === 375 && scale === 2) for (const field of fields) {
            assert.ok(field.field.width >= 288, "Text zoom wraps complete fields instead of squeezing two narrow label columns");
        }
        measurements.push({ theme, width, scale, fields });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        for (const field of fields) {
            const trigger = page.locator(`#${field.triggerId}`);
            await trigger.scrollIntoViewIfNeeded();
            await trigger.focus(); await trigger.press("ArrowDown");
            const popup = await page.locator(".select-popup").boundingBox(), anchor = await trigger.boundingBox();
            const viewport = await page.evaluate(() => document.documentElement.getBoundingClientRect().width);
            assert.ok([anchor.x, anchor.x + anchor.width - popup.width].some(x =>
                Math.abs(popup.x - Math.max(8, Math.min(x, viewport - popup.width - 8))) <= 1),
            `${field.id}: menu aligns with a control edge within the available viewport`);
            assert.ok(popup.y >= 8 && popup.y + popup.height <= 1193);
            const side = await page.locator(".select-popup").getAttribute("data-side");
            assert.ok(Math.abs(side === "bottom" ? popup.y - anchor.y - anchor.height - 6 : anchor.y - popup.y - popup.height - 6) <= 1);
            assert.ok(await trigger.evaluate((node) => parseFloat(getComputedStyle(node, "::before").outlineWidth) >= 2), "Visible keyboard focus");
            await trigger.press("Escape");
        }
        assert.equal(await page.evaluate(() => window.controlChanges.length), 0);
        assert.equal(requests.length, beforeRequests, "Exploring help and lists cannot change query/filter state");
        await page.locator('label[for="projectFilter-control"]').evaluate((node) => {
            node.textContent = "GitHub Copilot project with a longer synthetic workspace label";
            document.querySelector("#projectFilter").selectedOptions[0].textContent =
                "A long synthetic selected project value that must remain accessible";
        });
        await page.waitForFunction(() => document.querySelector("#projectFilter-control").textContent.startsWith("A long synthetic"));
        assertFieldGeometry(await fieldGeometry(page), scale);
        await page.locator("#projectFilter-control").click();
        assert.equal(await page.getByRole("option", { name: "A long synthetic selected project value that must remain accessible", exact: true }).isVisible(), true);
        await page.keyboard.press("Escape");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        if (proofDir) await page.locator("#filters").screenshot({ path: path.join(proofDir, `fields-${theme}-${width}-${scale}x.png`) });
    }
    if (proofDir) await writeFile(path.join(proofDir, "field-geometry.json"), JSON.stringify(measurements, null, 2));
}));

test("Activity uses an actual rounded popup and proportionate closed control in both themes and three widths", { timeout: 60000 }, async () => setup(async ({ context, origin }) => {
    const measurements = [];
    for (const theme of ["light", "dark"]) for (const width of [375, 820, 1200]) {
        const page = await context.newPage();
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(origin + "/");
        await ready(page);
        await chooseTheme(page, theme);
        await openFields(page);
        const trigger = page.getByRole("combobox", { name: "Evidence layer", exact: true });
        await trigger.waitFor({ state: "visible" });
        assert.equal(await trigger.evaluate((node) => node.tagName), "BUTTON", "The regression fails for a merely rounded native select");
        await capture(page, `after-${theme}-${width}-closed`);
        await trigger.click();
        assert.equal(await trigger.getAttribute("aria-expanded"), "true");
        assert.equal(await page.getByRole("listbox", { name: "Evidence layer", exact: true }).count(), 1);
        assert.equal(await page.locator(".select-popup:popover-open").count(), 1, "Popup escapes scroll/chart clipping");
        await capture(page, `after-${theme}-${width}-open`);
        const metrics = await geometry(page);
        measurements.push({ theme, width, ...metrics });
        assert.equal(metrics.trigger.height, 44);
        assert.equal(metrics.trigger.radius, metrics.fieldRadius, "Trigger keeps the shared field styling");
        assert.deepEqual(metrics.paint, { top: "4px", bottom: "4px" }, "36px painted surface inside a 44px hit target");
        assert.equal(metrics.popup.radius, "12px", "The OPEN option surface, not only the trigger, is rounded");
        assert.ok(metrics.trigger.width <= 384, "Selected value does not inflate to fill a large track");
        assert.ok(Math.abs(metrics.label.y + metrics.label.height / 2 - metrics.icon.y - metrics.icon.height / 2) < 0.6);
        assert.ok(metrics.popup.x >= 8 && metrics.popup.right <= width - 7 && metrics.popup.bottom <= 993);
        assert.ok(!metrics.overflow);
        for (const peer of metrics.peer) assert.equal(peer.height, 44, "Related filters have equal hit heights");
        for (const peer of metrics.peer.filter((box) => Math.abs(box.y - metrics.trigger.y) < 20)) assert.equal(peer.y, metrics.trigger.y, "Peers on each filter track align");
        for (const row of metrics.rows) {
            assert.ok(row.height >= 36);
            const background = row.background === "rgba(0, 0, 0, 0)" ? metrics.popup.background : row.background;
            assert.ok(contrast(row.color, background) >= 4.5, "Option label has readable theme contrast");
            assert.equal(row.label.clipped, false, "Full choice identity is not cut off");
            assert.ok(row.label.x >= row.x && row.label.right <= row.right);
        }
        await page.keyboard.press("Escape");
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
        assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
        await page.close();
    }
    if (proofDir) await writeFile(path.join(proofDir, "geometry.json"), JSON.stringify(measurements, null, 2));
}));

test("open popup flips and repositions on window/visual viewport changes without clipping or focus theft", { timeout: 30000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(origin); await ready(page);
    await openFields(page);
    const trigger = page.locator("#scopeFilter-control");
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    for (const width of [820, 375, 1200]) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate(() => {
            window.dispatchEvent(new Event("resize"));
            window.visualViewport?.dispatchEvent(new Event("resize"));
            window.visualViewport?.dispatchEvent(new Event("scroll"));
        });
        if (await trigger.getAttribute("aria-expanded") === "true") await trigger.press("Escape");
        await trigger.scrollIntoViewIfNeeded();
        await trigger.click();
        const bounds = await page.locator(".select-popup").boundingBox();
        assert.ok(bounds.x >= 8 && bounds.x + bounds.width <= width - 7 && bounds.y >= 8 && bounds.y + bounds.height <= 693);
        const direction = await page.locator(".select-popup").getAttribute("data-side");
        assert.ok(["top", "bottom"].includes(direction));
        await trigger.press("Escape");
    }
    await page.evaluate(() => {
        const wrapper = document.querySelector('[data-select-for="scopeFilter"]');
        wrapper.style.cssText = "position:fixed;left:24px;bottom:20px;width:220px;z-index:7";
    });
    await trigger.click();
    assert.equal(await page.locator(".select-popup").getAttribute("data-side"), "top", "Bottom-edge trigger flips upward");
    const focused = await trigger.evaluate((node) => node === document.activeElement);
    assert.equal(focused, true);
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(() => document.querySelector(".select-popup").hidden);
    assert.equal(await page.evaluate(() => window.controlChanges.length), 0);
}));

test("touch choices omit legacy explanatory paragraphs and preserve native form state", { timeout: 30000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.goto(origin + "/"); await ready(page);
    const description = "Recorded Work IQ tool attempts; a successful tool result does not prove the whole task was correct.";
    await openFields(page);
    await page.locator('#layerFilter option[value=tool]').evaluate((node, text) => node.dataset.description = text, description);
    const trigger = page.getByRole("combobox", { name: "Evidence layer", exact: true });
    await trigger.tap();
    const row = page.getByRole("option", { name: "Work IQ calls", exact: true });
    assert.equal(await row.innerText(), "Work IQ calls");
    assert.equal(await row.locator(".select-option-description, .select-option-detail").count(), 0);
    assert.equal(await page.evaluate(() => window.controlChanges.length), 0, "Opening choices cannot commit");
    assert.equal(await row.getAttribute("aria-describedby"), null);
    assert.ok((await row.boundingBox()).height >= 44);
    await page.getByRole("option", { name: "Graph API call sites", exact: true }).tap();
    await ready(page);
    assert.equal(await page.locator("#layerFilter").inputValue(), "direct-request");
    assert.equal(await page.evaluate(() => window.controlChanges.length), 1);
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
}, { hasTouch: true, isMobile: true, viewport: { width: 375, height: 820 } }));

test("single-choice filters retain their native values and dispatch each actual change once", { timeout: 60000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.goto(origin); await ready(page);
    for (const id of ["serviceFilter", "projectFilter", "layerFilter", "scopeFilter"]) {
        await openFields(page);
        const options = await page.locator("#" + id + " option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.label })));
        for (const option of options) {
            const prior = await page.locator("#" + id).evaluate(node => [...node.selectedOptions].map(option => option.value));
            const changes = await page.evaluate(() => window.controlChanges.length);
            await page.locator(`#${id}-control`).click();
            const actual = await page.getByRole("option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.dataset.value, label: node.querySelector("span").textContent })));
            const current = await page.locator("#" + id + " option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.label })));
            assert.deepEqual(actual, current, `${id}: every current option maps exactly`);
            await page.locator(`.select-option[data-value=${JSON.stringify(option.value)}]`).click();
            await ready(page);
            assert.equal(await page.locator("#" + id).inputValue(), option.value);
            assert.equal(await page.evaluate(() => window.controlChanges.length), changes + Number(prior.length !== 1 || prior[0] !== option.value), `${id}: no duplicate change`);
            if (option.label.length > 60) {
                const trigger = page.locator(`#${id}-control`);
                assert.equal(await trigger.locator(".select-value").textContent(), option.label, "Accessible selection preserves the complete label");
                assert.equal(await page.getByRole("tooltip").isVisible(), false, "Committing an option does not reopen help");
                await page.mouse.move(0, 0);
                await trigger.hover();
                assert.equal(await trigger.locator(".select-value").evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1), true,
                    "Long selections wrap visibly instead of requiring a truncation tooltip");
                await page.mouse.move(0, 0);
            }
        }
        if (id === "layerFilter") await choose(page, id, "tool");
        if (["serviceFilter", "projectFilter"].includes(id)) await choose(page, id, "all");
    }
}));

test("keyboard exploration, typeahead, Escape, Tab, labels and outside dismissal do not replay changes", { timeout: 30000 }, async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage();
    await page.goto(origin + "/"); await ready(page);
    await openFields(page);
    const trigger = page.getByRole("combobox", { name: "Evidence layer", exact: true });
    const count = requests.length;
    await page.locator('label[for="layerFilter-control"]').click();
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.press("ArrowDown");
    await trigger.press("End");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-5$/);
    await trigger.press("Home");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-0$/);
    await trigger.press("ArrowDown");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-1$/);
    await trigger.press("g");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-5$/);
    await trigger.press("g");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-1$/);
    await trigger.press("Escape");
    assert.equal(await page.locator("#layerFilter").inputValue(), "tool");
    assert.equal(requests.length, count, "Read-only exploration performs no fetch or mutation");
    await trigger.press("Space"); await trigger.press("End"); await trigger.press("Tab");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), false);
    assert.equal(await page.locator("#layerFilter").inputValue(), "tool", "Tab dismisses uncommitted exploration");
    await trigger.click();
    await page.evaluate(() => {
        window.underlyingClicks = 0;
        document.querySelector("#closeAnalyzeFilters").addEventListener("click", () => window.underlyingClicks++);
    });
    await page.locator("#closeAnalyzeFilters").click();
    assert.equal(await page.evaluate(() => window.underlyingClicks), 0, "First outside click only dismisses");
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    await trigger.press("ArrowDown"); await trigger.press("ArrowDown"); await trigger.press("Enter"); await ready(page);
    assert.equal(await page.locator("#layerFilter").inputValue(), "direct-request");
    assert.equal(await page.evaluate(() => window.controlChanges.length), 1);
}));

test("long names, paths and identity details wrap in full without losing selection semantics", { timeout: 30000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    const choices = [
        { value: "project", label: "Synthetic project with a complete distinguishing name for a specific saved investigation" },
        { value: "path", label: "C:\\Synthetic\\Projects\\A-very-long-unbroken-project-folder-name-that-distinguishes-this-source\\session-state" },
        { value: "zone", label: "Los Angeles (America/Los_Angeles)" },
        { value: "report", label: "1 request group · No prompts · Prepared 30 Sep 2026, 12:00",
            detail: "HTML, JSON · Report ID: export-11111111-1111-4111-8111-111111111111" },
    ];
    for (const theme of ["light", "dark"]) for (const scale of [1, 2]) {
        await page.setViewportSize({ width: 375, height: 1000 });
        await page.goto(origin); await ready(page); await chooseTheme(page, theme);
        await page.evaluate(({ choices, scale }) => {
            document.documentElement.style.fontSize = `${scale * 100}%`;
            const field = document.createElement("label"), select = document.createElement("select");
            field.textContent = "Synthetic full identities"; select.id = "identityChoices";
            for (const choice of choices) {
                const option = new Option(choice.label, choice.value);
                if (choice.detail) option.dataset.detail = choice.detail;
                select.append(option);
            }
            field.append(select); document.querySelector("#workspace").append(field);
        }, { choices, scale });
        const trigger = page.locator("#identityChoices-control");
        await trigger.waitFor();
        assertFieldGeometry(await fieldGeometry(page, ".select-field:has(#identityChoices)"), scale);
        await trigger.click();
        for (const choice of choices) {
            const row = page.getByRole("option", { name: choice.label, exact: true });
            await row.scrollIntoViewIfNeeded();
            const metrics = await row.evaluate(node => [...node.querySelectorAll(".select-option-label, .select-option-detail")].map(text => {
                const box = text.getBoundingClientRect(), rowBox = node.getBoundingClientRect(), css = getComputedStyle(text);
                return { clipped: text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight,
                    inside: box.left >= rowBox.left && box.right <= rowBox.right && box.bottom <= rowBox.bottom,
                    ellipsis: css.textOverflow === "ellipsis", nowrap: css.whiteSpace === "nowrap" };
            }));
            assert.ok(metrics.every(item => !item.clipped && item.inside && !item.ellipsis && !item.nowrap));
            assert.equal(await row.innerText(), [choice.label, choice.detail].filter(Boolean).join("\n"));
        }
        const report = page.getByRole("option", { name: choices[3].label, exact: true });
        assert.equal(await report.getAttribute("aria-describedby"), await report.locator(".select-option-detail").getAttribute("id"));
        await trigger.press("Home"); await trigger.press("c"); await trigger.press("Enter");
        assert.equal(await page.locator("#identityChoices").inputValue(), "path", "Typeahead uses the full unchanged option identity");
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        assert.equal(await trigger.locator(".select-value").textContent(), choices[1].label);
    }
}));

test("dialog, scroll, disabled, empty, loading, stale and dynamically replaced options stay honest", { timeout: 30000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 375, height: 650 });
    await page.goto(origin); await ready(page);
    await page.evaluate(() => {
        const dialog = document.querySelector("#overlay");
        document.querySelector("#detail").innerHTML = '<label>Test scope<select id="testScope"><option value="0">First scope</option><option value="1" disabled data-disabled-reason="This saved scope is unavailable in the current snapshot.">Unavailable scope</option>' +
            Array.from({ length: 30 }, (_, i) => `<option value="${i + 2}">Synthetic scope ${i + 2} with a deliberately long descriptive label</option>`).join("") +
            '</select></label><button type="button" id="afterScope">After scope</button>';
        dialog.showModal();
    });
    const trigger = page.getByRole("combobox", { name: "Test scope", exact: true });
    await trigger.click(); await trigger.press("ArrowDown");
    assert.match(await trigger.getAttribute("aria-activedescendant"), /option-2$/, "Disabled option is skipped");
    const disabled = page.getByRole("option", { name: "Unavailable scope", exact: true });
    assert.equal(await disabled.getAttribute("aria-disabled"), "true");
    assert.equal(await disabled.locator(".select-option-detail").innerText(), "Unavailable: This saved scope is unavailable in the current snapshot.");
    assert.equal(await disabled.getAttribute("aria-describedby"), await disabled.locator(".select-option-detail").getAttribute("id"));
    await disabled.dispatchEvent("click");
    assert.equal(await page.locator("#testScope").inputValue(), "0");
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    await trigger.press("End");
    assert.ok(await page.locator(".select-popup").evaluate((node) => node.scrollTop > 0));
    assert.equal(await page.locator("#overlay .select-popup:popover-open").count(), 1, "Top-layer list remains inside dialog focus/inert scope");
    assert.equal(await page.locator(".select-option").last().evaluate((node) => {
        const box = node.getBoundingClientRect();
        return document.elementFromPoint(box.x + 5, box.y + box.height / 2)?.closest(".select-option") === node;
    }), true, "Actual option is on top and hit-testable");
    await trigger.press("Escape");
    assert.equal(await page.locator("#overlay").evaluate((node) => node.open), true, "Escape closes only the list");
    await trigger.click();
    await page.locator("#testScope").evaluate((node) => node.replaceChildren(new Option("Replacement scope", "fresh")));
    await page.waitForFunction(() => document.querySelector("#testScope-control").getAttribute("aria-expanded") === "false");
    assert.equal(await trigger.locator(".select-value").textContent(), "Replacement scope");
    assert.equal(await page.evaluate(() => window.controlChanges.length), 0, "Replacing options cannot commit a stale row");
    for (const state of ["loading", "stale"]) {
        await page.locator("#testScope").evaluate((node, state) => node.dataset.selectState = state, state);
        await page.waitForFunction(() => document.querySelector("#testScope-control").disabled);
        assert.match(await trigger.textContent(), state === "loading" ? /Loading/ : /Refresh to choose/);
    }
    await page.locator("#testScope").evaluate((node) => { delete node.dataset.selectState; node.replaceChildren(); });
    await page.waitForFunction(() => document.querySelector("#testScope-control").textContent.includes("No options"));
    assert.equal(await trigger.isDisabled(), true);
    await page.locator("#testScope").evaluate((node) => node.append(new Option("Available scope", "available")));
    await page.waitForFunction(() => !document.querySelector("#testScope-control").disabled);
    await trigger.click();
    await page.locator("#testScope").evaluate((node) => node.hidden = true);
    await page.waitForFunction(() => document.querySelector(".select-popup").hidden);
    assert.equal(await trigger.isVisible(), false);
    await page.locator("#overlay").evaluate((node) => node.close());
    assert.equal(await page.evaluate(() => window.controlChanges.length), 0);
}));

test("native close events dispose only a current selection inside that still-closed dialog", async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.goto(origin); await ready(page);
    await page.evaluate(() => {
        const owner = document.createElement("dialog"), unrelated = document.createElement("dialog");
        owner.id = "selectOwner";
        unrelated.id = "unrelatedOwner";
        owner.innerHTML = '<label>Owned scope<select id="ownedScope"><option value="a">First scope</option><option value="b">Second scope</option></select></label>';
        document.body.append(owner, unrelated);
        owner.showModal();
    });
    const trigger = page.getByRole("combobox", { name: "Owned scope", exact: true });
    await trigger.click();
    const closed = await page.evaluate(() => new Promise(resolve => {
        const owner = document.querySelector("#selectOwner");
        owner.addEventListener("close", event => resolve({ trusted: event.isTrusted, open: owner.open,
            popupHidden: document.querySelector(".select-popup").hidden,
            expanded: document.querySelector("#ownedScope-control").getAttribute("aria-expanded") }), { once: true });
        owner.close();
    }));
    assert.deepEqual(closed, { trusted: true, open: false, popupHidden: true, expanded: "false" });

    const reopened = await page.evaluate(() => new Promise(resolve => {
        const owner = document.querySelector("#selectOwner");
        owner.showModal();
        owner.addEventListener("close", event => resolve({ trusted: event.isTrusted, open: owner.open,
            popupHidden: document.querySelector(".select-popup").hidden,
            expanded: document.querySelector("#ownedScope-control").getAttribute("aria-expanded"),
            focused: document.activeElement.id }), { once: true });
        owner.close();
        owner.showModal();
        document.querySelector("#ownedScope-control").click();
    }));
    assert.deepEqual(reopened, { trusted: true, open: true, popupHidden: false, expanded: "true", focused: "ownedScope-control" },
        "A queued close cannot dispose a new selection after the same native dialog reopened");
    await trigger.press("Escape");
    const unrelated = await page.evaluate(() => new Promise(resolve => {
        const other = document.querySelector("#unrelatedOwner"), trigger = document.querySelector("#ownedScope-control");
        other.show();
        other.addEventListener("close", event => resolve({ trusted: event.isTrusted,
            popupHidden: document.querySelector(".select-popup").hidden, focused: document.activeElement.id }), { once: true });
        other.close();
        trigger.focus();
        trigger.click();
    }));
    assert.deepEqual(unrelated, { trusted: true, popupHidden: false, focused: "ownedScope-control" },
        "The current trigger's dialog owns the popup, not another closing dialog");
    await page.getByRole("option", { name: "Second scope", exact: true }).click();
    assert.equal(await page.locator("#ownedScope").inputValue(), "b");
    assert.deepEqual(await page.evaluate(() => window.controlChanges), [{ id: "ownedScope", value: "b" }]);
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
}));

// Production-root setup for the dropdown tests: an approved, paused WIRE whose evidence and collector config must not change.
async function productionSetup(t) {
    const cleanup = [], requests = [], errors = [];
    let browser, app, before, configPath, savedConfig, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => {
        await browser?.close();
        try {
            if (registered) {
                assert.deepEqual(errors, []);
                assert.equal(requests.some(url => /collection\/(configure|enabled|now)|assessment\/.*set|export|record/.test(url)), false);
                assert.deepEqual(await readFile(configPath), savedConfig);
                const after = await loadBoardState(app.context);
                for (const key of ["evidence", "cards", "exports", "personalEvaluation"]) assert.deepEqual(after[key], before[key], key);
            }
        } finally { for (const action of cleanup) await action(); }
    });
    app = await searchFixture({ after: action => cleanup.push(action) }, { reply: false });
    before = await loadBoardState(app.context);
    configPath = path.join(app.context.dataDir, "collector", "config.json");
    savedConfig = await readFile(configPath);
    browser = await chromium.launch();
    registered = true;
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    await page.route("**/*", route => {
        if (new URL(route.request().url()).origin !== new URL(app.runtime.url).origin) {
            errors.push("Unexpected external request");
            return route.abort();
        }
        return route.continue();
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
    await page.goto(app.runtime.url + "#settings?section=connection");
    await ready(page);
    return { ...app, page, requests };
}

const dropdownContexts = [
    { name: "light-desktop", theme: "light", width: 1440, scale: 1 },
    { name: "dark-desktop", theme: "dark", width: 1440, scale: 1 },
    { name: "dark-narrow-200", theme: "dark", width: 375, scale: 2 },
    { name: "light-asta-metrics", theme: "light", width: 820, scale: 1, font: '"Asta Sans", sans-serif' },
];
async function dropdownContext(page, context) {
    await chooseTheme(page, context.theme);
    await page.setViewportSize({ width: context.width, height: 1000 });
    await page.evaluate(({ scale, font }) => {
        document.documentElement.style.fontSize = `${scale * 100}%`;
        if (font) document.documentElement.style.setProperty("--font", font);
        else document.documentElement.style.removeProperty("--font");
    }, context);
    if (context.font) assert.ok(await page.evaluate(async font => (await document.fonts.load(`600 16px ${font}`)).length > 0, context.font), "The bundled alternate font is actually loaded");
    await page.evaluate(() => document.fonts.ready);
}
async function dropdownGeometry(page, id, name) {
    const result = await page.evaluate(id => {
        const box = node => {
            const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
            return { x, y, width, height, right, bottom };
        };
        const trigger = document.getElementById(id + "-control"), popup = document.querySelector(".select-popup");
        const label = trigger.querySelector(".select-value");
        return {
            trigger: box(trigger), label: box(label), menu: box(popup),
            font: getComputedStyle(trigger).fontFamily,
            labelClipped: label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1,
            chevron: box(trigger.querySelector(".select-chevron")),
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            scrollHeight: popup.querySelector('[role=listbox]')?.scrollHeight ?? popup.scrollHeight, scrollTop: popup.querySelector('[role=listbox]')?.scrollTop ?? popup.scrollTop, clientHeight: popup.querySelector('[role=listbox]')?.clientHeight ?? popup.clientHeight,
            actions: [...popup.querySelectorAll("button")].filter(node => node.checkVisibility()).map(node => ({
                ...box(node), text: node.textContent, clipped: node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1,
            })),
            rows: [...popup.querySelectorAll(".select-option")].map(node => {
                const label = node.querySelector(".select-option-label");
                return { ...box(node), text: label.textContent, label: box(label), check: node.querySelector(".select-check") ? box(node.querySelector(".select-check")) : null,
                    clipped: label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1 };
            }),
        };
    }, id);
    if (proofDir) {
        await mkdir(proofDir, { recursive: true });
        await page.screenshot({ path: path.join(proofDir, name + ".png"), fullPage: false });
    }
    return result;
}
function assertDropdownGeometry(result, width) {
    assert.ok(result.trigger.height >= 44 && result.rows.every(row => row.height >= 44), "Usable row targets");
    assert.equal(result.labelClipped, false, "Selected identity remains readable without ellipsis");
    assert.equal(result.overflow, false, "Controls do not widen the page");
    assert.ok(result.menu.x >= 8 && result.menu.right <= width - 7 && result.menu.y >= 8 && result.menu.bottom <= 993, "Popup stays within the viewport");
    assert.ok(result.label.right <= result.chevron.x, "Selected text does not overlap its chevron");
    for (const action of result.actions) {
        assert.ok(action.height >= 44 && !action.clipped, `Visible action ${action.text} ${action.height}px, clipped=${action.clipped}; usable targets must remain readable`);
        assert.ok(action.x >= result.menu.x && action.right <= result.menu.right, "Actions stay inside the menu");
    }
    for (const row of result.rows) {
        assert.equal(row.clipped, false, row.text);
        assert.ok(row.label.x >= row.x && row.label.right <= (row.check?.x ?? row.right) + 1 && row.label.bottom <= row.bottom, "Full option text leaves room for its checkmark");
    }
}

test("short Settings choices use their content rather than the form column", async t => {
    const { page, requests } = await productionSetup(t), measurements = [];
    for (const context of dropdownContexts) {
        await dropdownContext(page, context);
        const trigger = page.locator("#collectionWindow-control");
        await trigger.click();
        const geometry = await dropdownGeometry(page, "collectionWindow", "history-" + context.name);
        geometry.cadence = await page.locator("#collectionCadence-control").boundingBox();
        measurements.push({ ...context, ...geometry });
        assertDropdownGeometry(geometry, context.width);
        const reads = requests.filter(path => path === "/api/snapshot").length;
        await trigger.press("Home"); await trigger.press("9");
        await expect(page.locator(".select-option[data-active=true]")).toHaveText("90 days");
        await expect(page.locator("#collectionWindow")).toHaveValue("30");
        assert.equal(requests.filter(path => path === "/api/snapshot").length, reads, "Exploring the history window cannot apply a preference or request a snapshot");
        await trigger.press("Escape");
        await expect(trigger).toBeFocused();
    }
    if (proofDir) await writeFile(path.join(proofDir, "dropdown-geometry.json"), JSON.stringify(measurements, null, 2));
    for (const geometry of measurements) {
        if (geometry.width === 1440) assert.ok(Math.abs(geometry.menu.x - geometry.trigger.x) <= 1, "Proximal Settings fields keep their menu on the control's leading edge");
    }
    await dropdownContext(page, dropdownContexts[2]);
    const wrapper = page.locator('[data-select-for="collectionWindow"]'), trigger = page.locator("#collectionWindow-control");
    await wrapper.evaluate(node => node.style.cssText = "position:fixed;right:8px;bottom:8px");
    await trigger.click();
    await expect(page.locator(".select-popup")).toHaveAttribute("data-side", "top");
    const edge = await dropdownGeometry(page, "collectionWindow", "history-bottom-right");
    assertDropdownGeometry(edge, 375);
    assert.equal(await page.locator(".select-option").first().evaluate(node => {
        const box = node.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(".select-option") === node;
    }), true, "The real portaled option is hit-testable at the viewport edge");
    await trigger.press("Escape");
    await wrapper.evaluate(node => node.style.cssText = `position:fixed;left:0;top:${1 - node.getBoundingClientRect().height}px`);
    await trigger.focus(); await page.keyboard.press("ArrowDown");
    assertDropdownGeometry(await dropdownGeometry(page, "collectionWindow", "history-partial-top-left"), 375);
    await page.keyboard.press("Escape");
    await wrapper.evaluate(node => node.removeAttribute("style"));
});

test("dropdown proportions retain long lists and multiselect drafts in the production root", async t => {
    const { page, requests } = await productionSetup(t), measurements = [];
    for (const context of dropdownContexts) {
        await dropdownContext(page, context);
        await navigateSettings(page, "regional");
        const zone = page.locator("#displayTimeZone-control");
        await zone.click(); await zone.press("End");
        const long = await dropdownGeometry(page, "displayTimeZone", "time-zone-" + context.name);
        assert.ok(long.rows.length > 100 && long.scrollHeight > long.clientHeight && long.scrollTop > 0, "The actual many-option list scrolls");
        await page.evaluate(() => window.dispatchEvent(new Event("resize")));
        await expect(page.locator(".select-option[data-active=true]")).toBeInViewport();
        await zone.press("Escape"); await expect(zone).toBeFocused();
        const longest = await page.locator("#displayTimeZone option").evaluateAll(options =>
            options.reduce((longest, option) => option.label.length > longest.label.length ? { label: option.label, value: option.value } : longest, { label: "", value: "" }));
        await selectActivityOption(page, "displayTimeZone", longest.value); await ready(page);
        await zone.click();
        const selected = await dropdownGeometry(page, "displayTimeZone", "selected-zone-" + context.name);
        await zone.press("Escape");
        await selectActivityOption(page, "displayTimeZone", "");
        await navigateMain(page, "analyze"); await ready(page);
        for (const [id, name] of [["promptAuthorFilter", "author"], ["outcomeFilter", "outcome"]]) {
            await openAnalyzeFilters(page);
            const trigger = page.locator("#" + id + "-control"), popup = page.locator(".select-popup");
            await trigger.click();
            const reads = requests.filter(path => path === "/api/snapshot").length;
            const value = await popup.locator('.select-option[aria-disabled=false]').first().getAttribute("data-value");
            const all = popup.locator(".select-all"), apply = popup.getByRole("button", { name: "Apply", exact: true });
            await all.click(); await expect(apply).toBeDisabled();
            await all.click(); await expect(apply).toBeEnabled();
            await all.click();
            await popup.locator(`.select-option[data-value="${value}"]`).click();
            await expect(apply).toBeEnabled();
            assert.equal(requests.filter(path => path === "/api/snapshot").length, reads, "Draft, All and Clear do not apply any filter");
            const multiple = await dropdownGeometry(page, id, id + "-" + context.name);
            await popup.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(trigger).toBeFocused();
            assert.equal(await page.locator("#" + id).evaluate(node => node.selectedOptions.length === node.options.length), true);
            await trigger.click(); await popup.locator(".select-all").click();
            await popup.locator(`.select-option[data-value="${value}"]`).click();
            await trigger.press("Tab"); await expect(apply).toBeFocused();
            await page.keyboard.press("Enter"); await ready(page);
            assert.deepEqual(await page.locator("#" + id).evaluate(node => [...node.selectedOptions].map(option => option.value)), [value]);
            await page.getByRole("button", { name: new RegExp(`^Remove ${name} filter:`) }).click(); await ready(page);
            assert.equal(await page.locator("#" + id).evaluate(node => node.selectedOptions.length === node.options.length), true);
            measurements.push({ context, id, multiple });
        }
        measurements.push({ context, long, selected });
        await navigateMain(page, "settings"); await ready(page);
    }
    if (proofDir) await writeFile(path.join(proofDir, "long-and-multiple-geometry.json"), JSON.stringify(measurements, null, 2));
    for (const { context, long, selected, multiple } of measurements) {
        for (const geometry of [long, selected, multiple].filter(Boolean)) assertDropdownGeometry(geometry, context.width);
    }
});
