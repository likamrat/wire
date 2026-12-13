import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { seedRetainedReplies } from "../search/search-corpus-fixture.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { contrast } from "../support/color-measurements.mjs";
import { fixture, chooseTheme } from "../support/helpers.mjs";

const proofDir = process.env.WORKIQ_ACTION_TYPOGRAPHY_PROOFS;
const exactPath = "/me/messages/{MessageId}?$select=subject&$filter=contains(subject,'\u65e5\u672c\u8a9e <not-markup>')";
const longPath = "/me/messages/" + "LiteralCase{}Segment".repeat(35) + "?$select=Subject&x=\u65e5\u672c\u8a9e";

async function setup(t, record) {
    const app = await searchFixture(t, { records: [record], frontend: "react", reply: false });
    const errors = [], denied = [], requests = [];
    let browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); if (registered) { assert.deepEqual(errors, []); assert.deepEqual(denied, []); } });
    browser = await chromium.launch();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        const updateStatus = url.pathname === "/api/app-update" && request.method() === "POST" && request.postDataJSON()?.action === "status";
        if (url.origin !== new URL(app.runtime.url).origin || (request.method() !== "GET" && !updateStatus && ![
            "/api/snapshot", "/api/interaction/client-ids", "/api/assessment/detail", "/api/assessment/overview", "/api/collection/status",
            "/api/evaluation/automatic/summary",
        ].includes(url.pathname))) { denied.push(url.pathname); return route.abort(); }
        requests.push(url.pathname); return route.continue();
    });
    registered = true;
    await page.goto(app.runtime.url);
    // Each Analyze interaction is one glance row; its opener leads to the reader, where calls and their paths are read.
    const entry = page.locator("#activityList").getByRole("link", { name: /^Open interaction:/ });
    await entry.press("Enter");
    await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", `request:${record.scenarioId}`);
    return { page, entry, requests };
}

async function measure(page) {
    await page.evaluate(() => document.fonts.ready);
    return page.locator('[data-reader-section="activity"]').evaluate(activity => {
        const body = document.querySelector("#contextSidebarBody");
        const paths = [...activity.querySelectorAll("code.api-path")].filter(n => n.checkVisibility()).map(n => {
            const css = getComputedStyle(n);
            const clip = body.getBoundingClientRect(), range = document.createRange();
            range.selectNodeContents(n);
            const inside = [...range.getClientRects()].every(rect => rect.left >= clip.left - 1 && rect.right <= clip.right + 1);
            return { text: n.textContent, wrapped: inside && n.scrollWidth <= n.clientWidth + 1,
                role: Object.fromEntries(["fontFamily","fontSize","fontWeight","fontVariantLigatures","whiteSpace",
                    "overflowWrap","userSelect","backgroundColor","padding"].map(p => [p, css[p]])) };
        });
        return { paths, overflow: body.scrollWidth - body.clientWidth,
            headers: [...activity.querySelectorAll(".call-heading")].map(header => {
                const box = header.getBoundingClientRect(), button = header.querySelector("button").getBoundingClientRect();
                // A wrapper with no box of its own (the calls table lays out its children) is measured through them.
                const fit = n => { if (!n.getClientRects().length) return true; const r = n.getBoundingClientRect();
                    return r.x >= box.x - 1 && r.right <= box.right + 1 && n.scrollWidth <= n.clientWidth + 1; };
                return { tool: header.querySelector(".reader-tool-name").textContent, height: button.height,
                    fits: [...header.querySelectorAll(".reader-call-identity-line,.reader-tool-name,.reader-call-disclosure,.service-cue")].every(fit) };
            }) };
    });
}

async function checkMatrix(page, tools, expectedPaths, name) {
    const measurements = [];
    for (const [theme,width,scale] of [["light",820,1],["light",1200,1],["light",1200,2],["dark",2560,1],["dark",375,1],["dark",375,2]]) {
        await page.setViewportSize({ width, height: 1000 }); await chooseTheme(page, theme);
        await page.evaluate(scale => document.documentElement.style.fontSize = `${scale * 100}%`, scale);
        const result = await measure(page), label = `${theme}-${width}-${scale}`;
        assert.ok(result.overflow <= 1, `${label}: reader fits`);
        assert.deepEqual(result.headers.map(h => h.tool), tools);
        for (const header of result.headers) assert.ok(header.fits && header.height >= 44, `${label}: ${header.tool}`);
        assert.deepEqual(result.paths.map(p => p.text).sort(), [...expectedPaths].sort(), `${label}: literal path content`);
        for (const p of result.paths) {
            assert.ok(p.wrapped, `${label}: complete path fits`);
            assert.deepEqual(p.role, result.paths[0].role, `${label}: same path typography in request and return`);
            assert.match(p.role.fontFamily, /Cascadia Mono/i);
            assert.equal(p.role.fontWeight, "400"); assert.equal(p.role.userSelect, "text");
            assert.equal(p.role.overflowWrap, "anywhere");
        }
        if (scale === 2) assert.equal(parseFloat(result.paths[0].role.fontSize),
            2 * parseFloat(measurements.at(-1).paths[0].role.fontSize), `${label}: respects root text size`);
        measurements.push({ label, ...result });
        if (proofDir && ((width === 1200 && scale === 1) || (width === 375 && scale === 2))) {
            await mkdir(proofDir, { recursive: true });
            await page.locator("#contextSidebar").screenshot({ path: path.join(proofDir, `${name}-${label}.png`) });
        }
    }
    await expect(page.locator("not-markup")).toHaveCount(0);
    if (proofDir) { await mkdir(proofDir, { recursive: true }); await writeFile(path.join(proofDir, `${name}.json`), JSON.stringify(measurements)); }
}

test("requested and returned literal API paths share a readable type role in their owning call", async t => {
    const record = fixture("header-single"), call = record.toolCalls[0];
    call.requestedApiPath = exactPath; call.requestArgs = { entityUrls: [exactPath] };
    call.apiResults = [exactPath, longPath].map((path, index) => ({ index, statusCode: 200, path, evidenceLevel: "intermediary-reported" }));
    const { page, entry, requests } = await setup(t, record);
    const row = page.locator(`[data-tool-call-id="${call.toolCallId}"]`), disclosure = row.locator(".reader-call-toggle");
    await expect(row.locator(".api-result-entry code.api-path")).toHaveText([exactPath, longPath]);
    await disclosure.press("Enter");
    assert.equal(await row.locator(".technical-detail code.api-path").textContent(), exactPath);
    await checkMatrix(page, [call.tool], [exactPath, exactPath, longPath], "single");
    const reads = requests.length; await disclosure.scrollIntoViewIfNeeded(); await disclosure.hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toHaveText(await disclosure.getAttribute("aria-description"));
    await expect(disclosure).toHaveAttribute("aria-describedby", await tip.getAttribute("id"));
    await page.keyboard.press("Escape"); await expect(tip).toBeHidden();
    assert.equal(requests.length, reads, "Tool-purpose help does not read another record");
    await page.goBack(); await expect(entry).toBeFocused();
});

test("repeated and unbroken tool names wrap while each call keeps its own paths and service evidence", async t => {
    const record = fixture("header-multiple"), longName = "workiq-" + "LongToolIdentifier".repeat(12);
    record.toolCalls = [longPath, "/me/drive/root/children", null].map((p,i) => ({
        ...record.toolCalls[0], tool: i === 1 ? longName : "workiq-fetch", toolCallId: `multiple-${i}`,
        startEventId: `multiple-start-${i}`, startedAt: `2026-09-30T12:00:0${i}Z`, requestedApiPath: p,
        requestArgs: p ? { entityUrls: [p] } : {}, apiResults: [],
    }));
    const { page } = await setup(t, record);
    const rows = page.locator('[data-reader-section="activity"] .reader-call-row');
    await expect(rows).toHaveCount(3);
    for (const row of await rows.all()) await row.locator(".reader-call-toggle").click();
    assert.equal(await rows.nth(0).locator(".technical-detail code.api-path").textContent(), longPath);
    await expect(rows.nth(1).locator(".technical-detail code.api-path")).toHaveText("/me/drive/root/children");
    await expect(rows.nth(2).locator("code.api-path")).toHaveCount(0);
    await expect(rows.nth(2).locator(".reader-call-services")).toContainText(/not recorded/i);
    await checkMatrix(page, ["workiq-fetch",longName,"workiq-fetch"], [longPath,"/me/drive/root/children"], "multiple");
});

test("the reader uses one type scale: 16 px prose, 14 px body and 16 px semibold headings, in two weights", async t => {
    const record = fixture("type-scale"), call = record.toolCalls[0];
    record.toolCalls = [call, { ...call, toolCallId: "type-scale-failed", startEventId: "type-scale-failed-start", toolSucceeded: false, reportedOutcome: "failed",
        apiResults: [], failureEvidence: { version: 1, reason: "error-code-recorded", code: "InternalError", messageStatus: "text-excluded",
            diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "InternalError", message: "Work IQ reported InternalError." } } }];
    record.toolCalls.reverse();
    // Two retained replies, so each carries its own Response N heading.
    const app = await searchFixture(t, { records: [record], frontend: "react", reply: false });
    await seedRetainedReplies(app.context, app.runtime.collector.assessmentSource(await loadBoardState(app.context)),
        ["The lab results show a steady recovery.", "The follow-up visit is booked for next week."]);
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(app.runtime.url);
    await page.locator("#activityList").getByRole("link", { name: /^Open interaction:/ }).press("Enter");
    await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", `request:${record.scenarioId}`);
    const show = page.getByRole("link", { name: "Show full activity" }).filter({ visible: true });
    if (await show.count()) await show.click();
    // The retained reply is read either on its own or with Read response, whichever the reader offers first.
    const read = page.locator("#requestContent").getByRole("button", { name: /Read response/i }).filter({ visible: true });
    for (const text of ["The lab results show a steady recovery.", "The follow-up visit is booked for next week."]) {
        const reply = page.locator("#requestContent").getByText(text);
        await expect(async () => {
            if (!await reply.isVisible()) await read.first().click({ timeout: 1000 });
            await expect(reply).toBeVisible({ timeout: 1000 });
        }).toPass({ timeout: 15000 });
    }
    const replyHeadings = page.locator("#requestContent .full-text-header").getByRole("heading", { name: /^Response [12]$/ });
    await expect(replyHeadings).toHaveCount(2);
    // Each reply's heading is a section-heading peer in both themes: 16 px semibold, readable on the reader's paper.
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        for (const heading of await replyHeadings.all()) {
            const role = await heading.evaluate(node => {
                const css = getComputedStyle(node), peer = getComputedStyle(document.querySelector("#requestContent .reader-section-heading"));
                return { own: [css.fontSize, css.fontWeight, css.lineHeight], peer: [peer.fontSize, peer.fontWeight, peer.lineHeight],
                    ink: css.color, paper: getComputedStyle(document.getElementById("contextSidebar")).backgroundColor };
            });
            assert.deepEqual(role.own, role.peer, `${theme}: ${JSON.stringify(role)}`);
            assert.deepEqual(role.own, ["16px", "600", "24px"], `${theme}: ${JSON.stringify(role)}`);
            assert.ok(contrast(role.ink, role.paper) >= 4.5, `${theme}: ${JSON.stringify(role)}`);
        }
    }
    await expect(page.locator("#requestContent .call-reason-text")).toContainText("InternalError");
    for (const [width, scale] of [[1200, 1], [390, 2]]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(s => document.documentElement.style.fontSize = `${s * 100}%`, scale);
        await page.evaluate(() => document.fonts.ready);
        const styles = await page.evaluate(() => {
            const seen = new Map();
            // Controls (section jumps, disclosures, Copy, links that act) keep the shared control role; code keeps its monospace.
            const control = "nav,summary,a.text-link,button:not(.reader-call-toggle):not(.reader-section-toggle),code,pre.message-markdown-code,.visually-hidden,svg";
            for (const scope of [document.querySelector(".context-sidebar-header"), document.getElementById("requestContent")]) {
                const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
                for (let node; (node = walker.nextNode());) {
                    const element = node.parentElement;
                    if (!node.data.trim() || !element.checkVisibility() || element.closest(control)) continue;
                    const css = getComputedStyle(element), size = parseFloat(css.fontSize), key = `${size}/${css.fontWeight}/${parseFloat(css.lineHeight)}`;
                    if (!seen.has(key)) seen.set(key, { size, weight: css.fontWeight, ratio: parseFloat(css.lineHeight) / size, sample: node.data.trim().slice(0, 40) });
                }
            }
            return [...seen.values()];
        });
        const where = `${width}/${scale}: ${JSON.stringify(styles)}`;
        const base = 16 * scale;
        assert.ok(styles.length >= 3 && styles.length <= 5, "a handful of text styles: " + where);
        for (const style of styles) {
            assert.ok([0.875 * base, base].includes(style.size), "14 or 16 px only: " + where);
            assert.ok(["400", "600"].includes(style.weight), "regular or semibold only: " + where);
            const prose = Math.abs(style.ratio - 1.625) < .01, body = Math.abs(style.ratio - 1.5) < .01;
            assert.ok(body || prose && style.size === base, "body and headings at 1.5, prose 16 px at 1.625: " + where);
        }
        assert.ok(styles.some(s => s.size === base && s.weight === "600"), "16 px semibold section headings: " + where);
        assert.ok(styles.some(s => s.size === base && Math.abs(s.ratio - 1.625) < .01), "16 px prose for the prompt and reply: " + where);
    }
});