import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { renderHtmlShell } from "../../lib/render.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { createControlHelp } from "../../lib/control-help.mjs";
import { serviceCategories } from "../../lib/service-categories.mjs";
import { fixture, exportCatalogFor, navigateSettings, chooseTheme, openAnalyzeFilters, automaticScoreOffSummary, UNBOUND_FIXTURE_BOOTSTRAP } from "../support/helpers.mjs";

const help = createControlHelp(serviceCategories);
const proofDir = process.env.WORKIQ_HELP_PROOFS;
const records = ["/me/events", "/me/messages", "/me/drive"].map((endpoint, index) => {
    const record = fixture(`synthetic-help-${index}`);
    record.sourceSessionName = "Synthetic contextual help examples";
    record.workflowState = index ? "captured" : "ready_to_export";
    record.projectId = index === 2 ? null : "synthetic-help-project";
    record.project = index === 2 ? null : "Synthetic help project";
    record.promptAssociation = "Nearest preceding recorded message; association is inferred.";
    record.coverageNote = "Synthetic source limits only.";
    record.toolCalls[0].requestedApiPath = endpoint;
    record.toolCalls[0].requestArgs = { entityUrls: [endpoint] };
    record.toolCalls[0].startedAt = "2026-09-30T12:00:00Z";
    return record;
});

async function setup(run, options = {}) {
    const errors = [], requests = [], rejected = [];
    const collectionStatus = { state: "needs-setup", config: { approved: false, enabled: false }, historyIssues: [] };
    const server = createServer(async (req, res) => {
        if (req.method === "GET" && req.url === "/") {
            res.setHeader("Content-Type", "text/html");
            res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'nonce-help-proof'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'");
            return res.end(renderHtmlShell("a".repeat(64), "help-proof", UNBOUND_FIXTURE_BOOTSTRAP));
        }
        if (req.method === "GET" && req.url === "/favicon.ico") return res.writeHead(204).end();
        if (req.method === "GET" && req.url === "/assets/marked.mjs") {
            res.setHeader("Content-Type", "text/javascript");
            return res.end(await readFile(new URL("../../node_modules/marked/lib/marked.esm.js", import.meta.url)));
        }
        if (req.method === "POST" && req.url === "/api/evaluation/automatic/summary") {
            let body = ""; for await (const part of req) body += part;
            const input = JSON.parse(body);
            if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
                rejected.push("Nonempty automatic-summary input");
                return res.writeHead(400).end('{"error":"Automatic summary only accepts an empty object."}');
            }
            res.setHeader("Content-Type", "application/json");
            return res.end(JSON.stringify(automaticScoreOffSummary()));
        }
        if (req.method === "POST" && ["/api/collection/status", "/api/record/status"].includes(req.url)) {
            res.setHeader("Content-Type", "application/json");
            return res.end(JSON.stringify(req.url === "/api/record/status" ? { attempt: null }
                : collectionStatus));
        }
        if (req.method !== "POST" || req.url !== "/api/snapshot") {
            rejected.push(`${req.method} ${req.url}`);
            return res.writeHead(403).end('{"error":"Help proof permits synthetic snapshot and status reads only."}');
        }
        let text = ""; for await (const part of req) text += part;
        const input = JSON.parse(text);
        requests.push(input);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({
            revision: 1, scenarios: records, exports: [], exportCatalog: exportCatalogFor(records),
            collection: collectionStatus,
            coverage: { since: "2026-09-01", until: "2026-09-30", notes: ["Synthetic help proof; no private collection is accessed."] },
            analytics: { ...buildActivityAnalytics(records, input), revision: 1 },
        }));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ viewport: { width: 1200, height: 1000 }, timezoneId: "America/Los_Angeles", reducedMotion: "reduce", ...options });
        context.setDefaultTimeout(5000);
        await context.addInitScript(() => {
            window.helpControlChanges = [];
            document.addEventListener("change", event => window.helpControlChanges.push({ id: event.target.id, value: event.target.value }));
            Object.defineProperty(navigator, "clipboard", { value: {
                readText() { throw new Error("Help proof must not read the clipboard."); },
                writeText() { throw new Error("Help proof must not write the clipboard."); },
            } });
        });
        context.on("page", page => {
            page.on("pageerror", error => errors.push(error.message));
            page.on("request", request => { if (new URL(request.url()).origin !== origin) rejected.push(request.url()); });
        });
        if (proofDir) await mkdir(proofDir, { recursive: true });
        await run({ context, origin, requests });
        assert.deepEqual(errors, []);
        assert.deepEqual(rejected, [], "No import, recording, privacy review, export, download or external traffic");
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
}
async function ready(page) {
    await page.locator("#workspace").waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#workspace").getAttribute("aria-busy") === "false");
}
const triggerFor = (page, id) => page.locator(`[data-select-id="${id}"]`);
async function openMoreFilters(page) {
    await openAnalyzeFilters(page);
    const more = page.locator("#moreFilters");
    if (!await more.evaluate(node => node.open)) await more.locator(":scope > summary").click();
}

test("filter menus contain exact choices, not explanatory paragraphs or hover popups", { timeout: 40000 }, async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage();
    await page.goto(origin); await ready(page);
    const before = page.url(), reads = requests.length;
    await openMoreFilters(page);
    for (const id of ["toolFilter", "serviceFilter", "projectFilter", "layerFilter", "scopeFilter"]) {
        const trigger = triggerFor(page, id), selected = await page.locator("#" + id).inputValue();
        await trigger.click();
        const options = await page.locator("#" + id + " option").evaluateAll(nodes => nodes.map(node => ({ value: node.value, label: node.label })));
        for (const option of options) {
            const row = page.getByRole("option", { name: option.label, exact: true });
            await row.hover();
            assert.equal(await row.innerText(), option.label);
            assert.equal(await row.getAttribute("aria-describedby"), null);
            assert.equal(await row.locator(".select-option-description, .select-option-detail, [title], button, input, a").count(), 0);
            assert.equal(await page.getByRole("tooltip").isVisible(), false);
            assert.equal(await trigger.getAttribute("aria-describedby"), await page.locator("#" + id).getAttribute("aria-describedby"));
            assert.equal(await page.locator("#" + id).inputValue(), selected);
        }
        await page.keyboard.press("Escape");
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    }
    assert.equal(page.url(), before);
    assert.equal(requests.length, reads);
    assert.deepEqual(await page.evaluate(() => window.helpControlChanges), []);
}));

test("Evidence-layer names explain the selected unit and exploration commits only on Enter", { timeout: 25000 }, async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage();
    await page.goto(origin + "/#activity"); await ready(page);
    await openMoreFilters(page);
    assert.equal(await page.locator('label[for="layerFilter-control"]').innerText(), "Evidence layer");
    assert.equal(await page.locator("#filters .ux-help").count(), 0);
    await page.mouse.move(0, 0);
    const trigger = triggerFor(page, "layerFilter"), reads = requests.length;
    await trigger.focus(); await page.keyboard.press("ArrowDown"); await page.keyboard.press("End");
    const code = page.getByRole("option", { name: "Graph code references", exact: true });
    assert.equal(await code.innerText(), "Graph code references");
    assert.equal(await trigger.getAttribute("aria-activedescendant"), await code.getAttribute("id"));
    assert.equal(await trigger.getAttribute("aria-describedby"), null);
    assert.equal(await page.locator("#layerFilter").inputValue(), "tool");
    await page.keyboard.press("Escape");
    assert.equal(requests.length, reads);
    await trigger.press("Space"); await trigger.press("ArrowDown"); await trigger.press("Enter"); await ready(page);
    assert.equal(await page.locator("#layerFilter").inputValue(), "direct-request");
    assert.equal(await trigger.locator(".select-value").innerText(), "Graph API call sites");
    assert.deepEqual(await page.evaluate(() => window.helpControlChanges), [{ id: "layerFilter", value: "direct-request" }]);
    await trigger.click();
    assert.equal(await page.getByRole("option", { name: "Call sites with HTTP status", exact: true }).innerText(), "Call sites with HTTP status");
    await page.keyboard.press("Escape");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await page.getByRole("tooltip").count(), 0);
}));

test("touch sees a full choice label and selects it with one tap", { timeout: 20000 }, async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage();
    await page.goto(origin + "/#activity"); await ready(page);
    await openMoreFilters(page);
    const before = page.url(), reads = requests.length, trigger = triggerFor(page, "layerFilter");
    await trigger.tap();
    const row = page.getByRole("option", { name: "Call sites with HTTP status", exact: true });
    await row.scrollIntoViewIfNeeded();
    assert.equal(await row.innerText(), "Call sites with HTTP status");
    assert.equal(await row.locator(".select-option-description, .select-option-detail").count(), 0);
    assert.equal(page.url(), before);
    assert.equal(requests.length, reads);
    assert.deepEqual(await page.evaluate(() => window.helpControlChanges), []);
    await row.tap(); await ready(page);
    assert.equal(await page.locator("#layerFilter").inputValue(), "recorded-http");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await trigger.locator(".select-value").innerText(), "Call sites with HTTP status");
    assert.deepEqual(await page.evaluate(() => window.helpControlChanges), [{ id: "layerFilter", value: "recorded-http" }]);
}, { viewport: { width: 375, height: 900 }, isMobile: true, hasTouch: true }));

test("full option identities wrap rather than clip in both themes, narrow widths and enlarged text", { timeout: 40000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage(), proof = [];
    for (const [theme, width, scale] of [["light", 1200, 1], ["dark", 375, 2]]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.goto(origin + "/#activity"); await ready(page);
        await chooseTheme(page, theme);
        await page.evaluate(scale => document.documentElement.style.fontSize = `${scale * 100}%`, scale);
        await openMoreFilters(page);
        await triggerFor(page, "layerFilter").click();
        for (const [index, layer] of Object.keys(help.layers).entries()) {
            const row = page.locator(`.select-option[data-value="${layer}"]`);
            await row.hover();
            const measure = await row.evaluate(node => {
                const rect = value => { const b = value.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
                const label = node.querySelector(".select-option-label"), popup = node.closest(".select-popup");
                const css = getComputedStyle(label);
                return { row: rect(node), label: rect(label), popup: rect(popup), viewport: innerWidth,
                    overflow: document.documentElement.scrollWidth - innerWidth, textOverflow: label.scrollWidth - label.clientWidth,
                    clippedText: label.scrollHeight - label.clientHeight, whiteSpace: css.whiteSpace,
                    nestedActions: node.querySelectorAll("button,a,input").length };
            });
            assert.ok(measure.overflow <= 1, `${theme}/${width}: no page overflow`);
            assert.ok(measure.popup.left >= 7 && measure.popup.right <= width - 7);
            assert.ok(measure.label.left >= measure.popup.left && measure.label.right <= measure.popup.right);
            assert.ok(measure.label.bottom <= measure.row.bottom + 1);
            assert.ok(measure.clippedText <= 1 && measure.textOverflow <= 1, `${theme}/${width}/${scale}/${layer}: full identity wraps without truncation`);
            assert.notEqual(measure.whiteSpace, "nowrap");
            assert.equal(measure.nestedActions, 0);
            proof.push({ theme, width, scale, layer, ...measure });
            if (proofDir && [0, 5].includes(index)) await page.screenshot({ path: path.join(proofDir, `choices-${theme}-${width}-${scale}-${index === 0 ? "top" : "bottom"}.png`) });
        }
        await page.keyboard.press("Escape");
    }
    if (proofDir) await writeFile(path.join(proofDir, "help-measurements.json"), JSON.stringify(proof, null, 2));
}));

test("Settings choices stay concise with field-level limitations and explicit timezone identity", { timeout: 25000 }, async () => setup(async ({ context, origin }) => {
    const page = await context.newPage();
    await page.goto(origin + "/#settings?section=collection"); await ready(page);
    for (const [id, helpId, expected] of [
        ["collectionWindow", null, ["7 days", "30 days", "90 days", "120 days"]],
        ["collectionCadence", null, ["Every 5 seconds", "Every 15 seconds", "Every 30 seconds", "Every 60 seconds"]],
    ]) {
        const trigger = triggerFor(page, id);
        assert.equal(await trigger.getAttribute("aria-describedby"), helpId);
        if (helpId) assert.equal(await page.locator("#" + helpId).isVisible(), true);
        await trigger.click();
        assert.deepEqual(await page.getByRole("option").allInnerTexts(), expected);
        await page.keyboard.press("End"); await page.keyboard.press("Enter");
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        assert.equal(await page.getByRole("tooltip").isVisible(), false);
    }
    assert.equal(await page.locator("#historyWindowHelp").count(), 0);
    assert.equal(await page.locator("#eventCadenceHelp").count(), 0);
    assert.equal(await page.locator("#collectionPreferenceDetails").count(), 0);
    await navigateSettings(page, "regional");
    await triggerFor(page, "displayTimeZone").click();
    const automatic = page.getByRole("option", { name: "Device default (America/Los_Angeles)", exact: true });
    assert.equal(await automatic.locator(".select-option-detail").count(), 0);
    const names = await page.locator("#displayTimeZone option").evaluateAll(nodes => nodes.map(node => node.label));
    assert.deepEqual(await page.locator(".select-option-label").allTextContents(), names);
    await page.keyboard.press("Escape");
}));

test("Help explains report disclosure and recorded outcomes without starting a task", async () => setup(async ({ context, origin, requests }) => {
    const page = await context.newPage();
    await page.goto(origin); await ready(page);
    const before = requests.length;
    await page.getByRole("link", { name: "Help", exact: true }).click();
    const reports = page.getByRole("article", { name: "Prepare a report" });
    assert.match(await reports.innerText(), /keep, mask or leave out chat details/);
    assert.match(await reports.innerText(), /save writes the files on this device/i);
    const results = page.getByRole("navigation", { name: "Help topics" }).getByRole("link", { name: "Read tool results" });
    await results.press("Enter");
    const explanation = page.getByRole("article", { name: "Read tool results" });
    assert.match(await explanation.innerText(), /does not establish that the whole task finished/);
    assert.match(await explanation.innerText(), /no recorded result is not a failed call/);
    assert.equal(await reports.isVisible(), false);
    assert.equal(requests.length, before);
}));
