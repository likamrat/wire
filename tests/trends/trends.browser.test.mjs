import test from "node:test";
import { openDatePicker } from "../analyze/analytics-date-picker.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { fixture, privateFixture, navigateMain, chooseTheme, fulfillFixtureUpdateStatus, selectActivityOption } from "../support/helpers.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { contrast, measureControlSurface } from "../support/color-measurements.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { SOURCE_PROFILE_ADAPTER } from "../../lib/source-profile.mjs";
import { profilePNG } from "../collection/source-profile-fixture.mjs";
import { randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

async function capture(page, name) {
    if (!process.env.WIRE_TRENDS_PROOFS) return;
    await mkdir(process.env.WIRE_TRENDS_PROOFS, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(process.env.WIRE_TRENDS_PROOFS, name + ".png"), fullPage: true });
    if (name === "overview-light") await page.screenshot({
        path: path.join(process.env.WIRE_TRENDS_PROOFS, "widgets-overview-light.png"),
    });
    if (name.startsWith("responsive-") || name.startsWith("dates-") || name.startsWith("point-") || name.startsWith("usability-")) await page.screenshot({
        path: path.join(process.env.WIRE_TRENDS_PROOFS, name + "-viewport.png"),
    });
    if (name === "responsive-enlarged") await page.locator('[data-family=tools]').screenshot({
        path: path.join(process.env.WIRE_TRENDS_PROOFS, "responsive-enlarged-tools.png"),
    });
    if (name === "overview-enlarged") await page.locator('[data-family=services]').screenshot({
        path: path.join(process.env.WIRE_TRENDS_PROOFS, "services-enlarged.png"),
    });
}

function records() {
    return Array.from({ length: 60 }, (_, index) => {
        const record = fixture(`trends-${index}`), day = String(index % 30 + 1).padStart(2, "0");
        record.sourceSessionId = `invented-chat-${index % 4}`;
        record.title = `Invented trend request ${index}`;
        record.userPrompt = { text: `Find the Cedar release notes for day ${day}.`, status: "full",
            sourceEventId: `trends-prompt-${index}`, sourceTimestamp: `2026-08-${day}T12:00:00Z`,
            authorship: index % 3 ? { actor: "user", basis: "source-user" } : { actor: "agent", basis: "source-agent" } };
        Object.assign(record.toolCalls[0], { startedAt: `2026-08-${day}T12:00:01Z`, completedAt: `2026-08-${day}T12:00:02Z`,
            durationMs: 1000, completionEventId: `trends-end-${index}`, tool: index % 4 ? "workiq-fetch" : "workiq-retrieve",
            requestArgs: { entityUrls: [index % 3 ? "/me/messages" : "/me/drive/root"] },
            toolSucceeded: index % 7 !== 0, reportedOutcome: index % 7 ? "succeeded" : "failed" });
        return record;
    });
}

function boundary(options) {
    let active = true, epoch = 0, held = false;
    const tokens = new WeakMap(), control = {};
    const publicationToken = () => { if (!active) return null; const token = {}; tokens.set(token, epoch); return token; };
    const api = Object.assign(async (...args) => {
        // Hold the next read started after hold(), not whichever earlier read happens to return next on a busy machine.
        const hold = held && args[0] === "/api/trends";
        if (hold) held = false;
        const value = await options.api(...args);
        if (hold) return new Promise(resolve => { control.release = () => resolve(value); });
        return value;
    }, { publicationToken, isCurrent: token => active && tokens.get(token) === epoch });
    const owner = assessmentFactories.mountTrends({ ...options, api, getContext: () => ({ ...options.getContext(), publication: publicationToken() }) });
    control.withdraw = () => { active = false; epoch++; owner.withdrawAccess(); };
    control.hold = () => { held = true; };
    control.update = () => owner.update();
    window.trendsBoundary = control;
    return owner;
}

async function setupIndex(t, withBoundary = false, options = {}) {
    let cleanup;
    const fixtures = options.records ?? records();
    const { context } = await privateFixture({ after: value => { cleanup = value; } }, fixtures);
    if (options.roster) await replaceEvidence(context, () => ({ records: fixtures,
        importCoverage: { counts: { includedSessions: 1, includedProjects: 1 }, roster: options.roster } }));
    const access = options.profile || options.enforced ? await createCopilotRuntimeAccess(context) : undefined;
    const before = await loadBoardState(context), errors = [], denied = [], reads = [];
    // Only the inline fixture can interpose on the controller publication boundary.
    const frontend = withBoundary ? undefined : process.env.WIRE_TEST_FRONTEND;
    let server, browser, page;
    const trace = process.env.WIRE_TRENDS_PROOFS && options.trace;
    t.after(async () => {
        try {
            if (trace && page) await page.context().tracing.stop({ path: path.join(process.env.WIRE_TRENDS_PROOFS, `${options.trace}.zip`) });
            await browser?.close(); await server?.close();
            const after = await loadBoardState(context);
            if (trace && page) {
                const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
                await writeFile(path.join(process.env.WIRE_TRENDS_PROOFS, `${options.trace}-receipt.json`), JSON.stringify({
                    test: t.name, browser: browser.version(), frontend: frontend ?? "inline", url: server.url,
                    fixtureHash: hash(fixtures), before: hash(before), after: hash(after), errors, denied,
                    build: frontend ? JSON.parse(await readFile(new URL("../../dist/client/wire-build.json", import.meta.url), "utf8")) : null,
                    stopped: true,
                }, null, 2));
            }
            assert.deepEqual(errors, []); assert.deepEqual(denied, []);
            assert.ok(isDeepStrictEqual(after, before), "Browsing Trends must not mutate the fixture board");
        }
        finally { await access?.close(); await cleanup(); }
    });
    server = await startServer(context, createExportController(context), {
        port: 0, access, frontend, collector: { timers: false },
        ...(options.profile ? { githubProfile: { readAppProfile: async () => ({ adapter: SOURCE_PROFILE_ADAPTER, state: "available", reason: null, selection: "default",
            account: { id: "cedar-profile", login: "synthetic-riley", host: "github.com", name: "Riley Chen", avatarUrl: "https://avatars.githubusercontent.com/u/70001" },
            revision: createHash("sha256").update("cedar-profile").digest("hex") }),
            fetch: async () => new Response(profilePNG, { headers: { "content-type": "image/png" } }) } } : {}),
    });
    browser = await chromium.launch({ channel: process.env.WIRE_FRONTEND_BROWSER });
    page = await browser.newPage({ viewport: options.viewport ?? { width: 1440, height: 1000 }, timezoneId: "UTC",
        reducedMotion: options.motion ?? "reduce", hasTouch: options.touch ?? false, deviceScaleFactor: options.scale ?? 1 });
    page.setDefaultTimeout(5000);
    if (trace) {
        await mkdir(process.env.WIRE_TRENDS_PROOFS, { recursive: true });
        await page.context().tracing.start({ screenshots: true, snapshots: true, sources: false });
    }
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
        if (await fulfillFixtureUpdateStatus(route, new URL(server.url).origin)) return;
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(server.url).origin || request.method() !== "GET" && ![
            "/api/session", "/api/access/watch", "/api/snapshot", "/api/collection/status", "/api/collection/sources/status", "/api/assessment/overview", "/api/assessment/detail",
            "/api/evaluation/automatic/summary", "/api/trends", "/api/report-artifacts/list", "/api/period-comparison",
        ].includes(url.pathname)) { denied.push(url.pathname); return route.abort(); }
        if (url.pathname === "/api/trends") reads.push(request.postDataJSON());
        if (withBoundary && url.pathname === "/") {
            const response = await route.fetch(), text = await response.text();
            return route.fulfill({ response, body: text.replace("const trendsUI = assessmentFactories.mountTrends({", `const trendsUI = (${boundary.toString()})({`) });
        }
        return route.continue();
    });
    await page.goto(new URL(options.direct ? "/trends" : "/", server.url).href);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    if (!options.direct) await navigateMain(page, "trends");
    await page.getByRole("navigation", { name: "Trends sections" }).getByRole("button", { name: "Charts", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#trendsPeriod")).toBeVisible();
    await expect(page.locator("#trendsPlot-rhythm svg")).toBeVisible();
    if (options.profile) await expect(page.locator("#wireAccountTrigger img")).toBeVisible();
    return { page, reads, url: server.url };
}

async function openAllCharts(page) {
    await page.getByRole("button", { name: "Show or hide charts", exact: true }).click();
    await page.getByRole("dialog", { name: "Show or hide charts" }).getByRole("button", { name: "Open all charts", exact: true }).click();
    await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
}

async function setupAllCharts(t, withBoundary = false, options = {}) {
    const fixture = await setupIndex(t, withBoundary, options);
    await openAllCharts(fixture.page);
    return fixture;
}

test("Trends opens one count chart with an errors-first visible index and compares named measures without changing the period", async t => {
    const { page, reads } = await setupIndex(t);
    const index = page.getByRole("navigation", { name: "Trend measures" });
    await expect(index.getByRole("button")).toHaveText(["Errors & failures", "Tool calls", "Tool usage", "Services", "Call duration", "Prompt authors", "Prompt size", "Response models", "Token usage"]);
    await expect(page.locator(".trends-panel:visible")).toHaveCount(1);
    await expect(page.locator(".trends-panel:visible")).toHaveAttribute("data-family", "rhythm");
    await expect(page.getByRole("button", { name: "Count", exact: true })).toHaveAttribute("aria-pressed", "true");
    const period = await page.locator("#trendsPeriod").innerText();
    const before = reads.length;
    await index.getByRole("button", { name: "Services", exact: true }).click();
    await expect(page.locator(".trends-panel:visible")).toHaveAttribute("data-family", "services");
    await page.getByRole("button", { name: "Show or hide charts", exact: true }).click();
    await page.getByRole("checkbox", { name: "Call duration", exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.locator(".trends-panel:visible")).toHaveCount(2);
    await expect(page.locator("[data-family=services]")).toBeVisible();
    await expect(page.locator("[data-family=timing]")).toBeVisible();
    assert.equal(await page.locator("#trendsPeriod").innerText(), period);
    assert.equal(reads.length, before, "Presentation changes must not read or change the accepted population");
});

test("lower selected-date values keep their own visible scope after scrolling past the chart context", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { trace: "lower-scope-trace" });
    await dates(page);
    const panel = page.locator('[data-family="tools"]');
    await panel.getByRole("button", { name: /Aug 15, 2026: fetch,/ }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    // The full daily table gives the reader content below the selected values to scroll into.
    await page.getByRole("button", { name: "View numbers", exact: true }).click();
    const measurements = [];
    for (const [theme, width, scale, mode, scope] of [
        ["light", 390, 1, "reach", "Interactions % · 2 interactions"],
        ["dark", 390, 1, "share", "Calls % · 2 calls"],
        ["light", 1024, 2, "count", "Calls · 2 calls"],
    ]) {
        await chooseTheme(page, theme);
        await page.setViewportSize({ width, height: scale === 2 ? 1000 : 844 });
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await selectMode(page, mode);
        await page.locator(".trends-inspection-caption").evaluate(node => {
            window.scrollBy(0, node.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom - 4);
        });
        await settle(page);
        const inspection = page.locator(".trends-inspection");
        const caption = inspection.getByRole("heading", { name: `Aug 15, 2026 · ${scope}`, exact: true });
        await expect(caption).toBeVisible();
        const geometry = await inspection.evaluate(node => {
            const box = target => target.getBoundingClientRect().toJSON();
            return { caption: box(node.querySelector("h3")), values: box(node.querySelector(".trends-inspection-body")),
                upper: box(document.querySelector(".trends-inspection-heading")),
                header: box(document.querySelector(".app-header")), viewport: innerHeight };
        });
        assert.ok(geometry.upper.bottom <= geometry.header.bottom,
            `${theme}/${width}/${scale}: upper context ends at ${geometry.upper.bottom}, fixed header ends at ${geometry.header.bottom}`);
        assert.ok(geometry.caption.top >= geometry.header.bottom && geometry.caption.bottom <= geometry.values.top,
            "The local scope is visible above the values, not hidden under the fixed header");
        assert.ok(geometry.values.bottom <= geometry.viewport, "Scope and selected-date values fit in the same viewport");
        await expect(inspection.getByRole("button")).toHaveCount(0);
        await expect(panel.getByRole("button", { name: "View evidence", exact: true })).toHaveCount(1);
        const dailyValue = inspection.locator('.trends-value-row[data-selected="true"] .trends-value');
        await expect(dailyValue).toHaveText(mode === "count" ? "1" : "50% (1)");
        const periodValue = panel.locator(".trends-legend-row").filter({
            has: page.getByRole("checkbox", { name: "Show fetch", exact: true }),
        }).locator(".trends-legend-value");
        assert.notEqual(await dailyValue.textContent(), await periodValue.textContent(), "The fixture distinguishes period and selected-day figures");
        measurements.push({ theme, width, scale, mode, scope, ...geometry });
        await capture(page, `usability-lower-scope-${theme}-${scale}`);
    }
    if (process.env.WIRE_TRENDS_PROOFS) await writeFile(path.join(process.env.WIRE_TRENDS_PROOFS, "lower-scope-measurements.json"),
        JSON.stringify(measurements, null, 2));
});

test("exact Trends numbers keep date and value text separate and scroll by keyboard at narrow and enlarged sizes", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords() });
    await dates(page, "2026-08-01", "2026-08-01");
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    await page.getByRole("button", { name: "View numbers", exact: true }).click();
    const exact = page.getByRole("region", { name: "Daily exact values", exact: true });
    const failures = [];
    for (const [theme, width, scale] of [["light", 390, 1], ["light", 1024, 2]]) {
        await chooseTheme(page, theme);
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await settle(page);
        const layout = await exact.evaluate(node => {
            const cells = [...node.querySelectorAll("tr")].at(-1).children;
            const bounds = cell => { const range = document.createRange(); range.selectNodeContents(cell); return range.getBoundingClientRect(); };
            const date = bounds(cells[0]), value = bounds(cells[1]);
            return { gap: value.left - date.right, width: node.clientWidth, content: node.scrollWidth, tabindex: node.tabIndex,
                headers: [...node.querySelectorAll("tr")][0].textContent };
        });
        if (layout.gap < 8) failures.push(`${theme}/${width}/${scale}: date/value gap ${layout.gap}`);
        if (layout.content <= layout.width) failures.push(`${theme}/${width}/${scale}: no local overflow`);
        if (layout.tabindex !== 0) failures.push(`${theme}/${width}/${scale}: not keyboard scrollable`);
        assert.match(layout.headers, /Date.*fetch.*retrieve.*Interactions.*Calls/);
        await capture(page, `usability-exact-${theme}-${scale}`);
        if (process.env.WIRE_TRENDS_PROOFS) await exact.screenshot({
            path: path.join(process.env.WIRE_TRENDS_PROOFS, `usability-exact-${theme}-${scale}-table.png`),
        });
    }
    assert.deepEqual(failures, []);
    await exact.focus(); await page.keyboard.press("ArrowRight");
    await expect.poll(() => exact.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
});

test("supporting calls keep Close available and restore the nineteenth call after reader return", { timeout: 45000 }, async t => {
    const many = records().slice(0, 23).map((record, index) => {
        record.userPrompt.text = `Inspect Cedar supporting call ${index + 1}.`;
        Object.assign(record.toolCalls[0], { tool: "workiq-fetch", startedAt: "2026-08-01T12:00:01Z",
            completedAt: "2026-08-01T12:00:02Z" });
        return record;
    });
    const { page } = await setupAllCharts(t, false, { records: many, touch: true, trace: "evidence-return-trace" });
    await dates(page, "2026-08-01", "2026-08-01");
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    await expect(page.locator(".trends-evidence-row a")).toHaveCount(23);
    const call = page.locator(".trends-evidence-row a").nth(18);
    await call.scrollIntoViewIfNeeded();
    const identity = await call.innerText();
    const close = await page.locator(".trends-dialog").getByRole("button", { name: "Close", exact: true }).boundingBox();
    const failures = [];
    if (close.y < 0 || close.y + close.height > 1000) failures.push("Close left the viewport");
    const origin = await call.boundingBox();
    await page.evaluate(() => {
        const plot = document.querySelector("#trendsPlot-tools"), samples = [];
        window.readerReturnFrames = { active:true, samples };
        (function tick() {
            if (!window.readerReturnFrames.active) return;
            samples.push([scrollY, plot.getBoundingClientRect().top, plot.scrollLeft, document.activeElement.id || document.activeElement.tagName,
                Boolean(document.querySelector("#contextSidebar[open]")), Boolean(document.querySelector(".trends-dialog[open]"))]);
            requestAnimationFrame(tick);
        })();
    });
    await call.click();
    await expect(page.locator("#requestContent")).toContainText("Inspect Cedar supporting call");
    await page.getByRole("button", { name: "Close interaction", exact: true }).click();
    await settle(page);
    const focus = await page.evaluate(() => document.activeElement.textContent);
    if (focus !== "View evidence") failures.push("Reader did not return focus to View evidence");
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    await settle(page);
    const returned = await call.boundingBox();
    const readerTrace = await page.evaluate(() => { window.readerReturnFrames.active = false; return window.readerReturnFrames.samples; });
    assert(readerTrace.length > 2 && readerTrace.some(row => row[4]) && readerTrace.at(-1)[5], "Frames include reader and restored evidence dialog");
    assert(Math.abs(origin.y - returned.y) <= 2 && Math.abs(readerTrace[0][0] - readerTrace.at(-1)[0]) <= 2,
        "Reader returns to the same evidence row and document position");
    if (process.env.WIRE_TRENDS_PERFORMANCE) await writeFile(path.join(path.dirname(process.env.WIRE_TRENDS_PERFORMANCE),"reader-return-frames.json"),
        JSON.stringify({columns:["scrollY","plotTop","plotScrollLeft","focus","readerOpen","evidenceOpen"],origin,returned,samples:readerTrace}));
    if (returned.y < 0 || returned.y + returned.height > 1000) failures.push("Nineteenth call was not restored");
    assert.equal(await call.innerText(), identity);
    await capture(page, "usability-evidence-return");
    assert.deepEqual(failures, []);
    await page.evaluate(() => { window.retiredTrendLink = document.querySelectorAll(".trends-evidence-row a")[18]; });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await dates(page, "2026-08-01", "2026-08-02");
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    assert.equal(await page.locator(".trends-dialog-body").evaluate(node => node.scrollTop), 0);
    await page.evaluate(() => window.retiredTrendLink.click());
    await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
    await expect(page.locator(".trends-dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseTheme(page, "dark");
    const evidence = page.getByRole("button", { name: "View evidence", exact: true });
    await evidence.tap();
    await call.scrollIntoViewIfNeeded(); await call.focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#requestContent")).toContainText("Inspect Cedar supporting call");
    await page.getByRole("button", { name: "Close interaction", exact: true }).focus();
    await page.keyboard.press("Enter"); await settle(page);
    await expect(evidence).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(call).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(evidence).toBeFocused();
    await evidence.tap();
    // Native touch highlight has no completion event and briefly outlives the modal open.
    await page.waitForTimeout(500);
    await capture(page, "usability-evidence-narrow-dark");
});

test("selected overview evidence is available without resizing", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords(), viewport: { width: 390, height: 844 }, touch: true });
    await dates(page, "2026-08-01", "2026-08-01");
    const panel = page.locator('[data-family="tools"]'), mark = panel.locator('[data-trend-mark][data-series="workiq-fetch"]');
    await mark.focus(); await settle(page);
    const before = await panel.boundingBox();
    await page.keyboard.press("Enter"); await page.keyboard.press("Escape"); await settle(page);
    const after = await panel.boundingBox();
    assert.equal(after.height, before.height);
    await expect(panel).toHaveAttribute("data-maximized", "false");
    await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
    await expect(panel.getByRole("button", { name: "View evidence", exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "View evidence", exact: true }).click();
    await expect(page.locator(".trends-evidence-row a")).toHaveCount(4);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await capture(page, "usability-selected-narrow");
});

test("short Trends legend pairs stay together at narrow widths", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords(), viewport: { width: 390, height: 844 } });
    await dates(page, "2026-08-01", "2026-08-01");
    for (const [family, label] of [["tools", "fetch"], ["timing", "Median"]]) {
        const row = page.locator(`[data-family="${family}"] .trends-legend-row`).filter({ has: page.getByRole("checkbox", { name: `Show ${label}`, exact: true }) });
        const target = row.locator(".trends-series");
        await target.hover();
        const layout = await row.evaluate(node => {
            const rect = selector => node.querySelector(selector).getBoundingClientRect();
            const name = rect(".trends-series-label"), value = rect(".trends-legend-value"), hit = rect("label"), input = rect("input");
            return { gap: Math.abs(name.y + name.height / 2 - value.y - value.height / 2),
                inset: input.left - hit.left, square: input.height === input.width, height: hit.height,
                paint: getComputedStyle(node.querySelector("label")).backgroundColor };
        });
        assert.ok(layout.gap < 2, `${label} and its value have separated by ${layout.gap}px`);
        assert.ok(layout.square && layout.height >= 44 && layout.inset === 8, JSON.stringify(layout));
        assert.notEqual(layout.paint, "rgba(0, 0, 0, 0)");
    }
});

test("duration shortcuts and checkboxes describe the same drawn series", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords() });
    await dates(page, "2026-08-01", "2026-08-01");
    const panel = page.locator('[data-family="timing"]');
    await panel.getByRole("button", { name: "Median", exact: true }).click();
    await expect(panel.getByRole("checkbox", { name: "Show Median", exact: true })).toBeChecked();
    await expect(panel.getByRole("checkbox", { name: "Show 95th percentile", exact: true })).not.toBeChecked();
    await panel.getByRole("checkbox", { name: "Show Median", exact: true }).uncheck();
    await expect(panel.locator("[data-trend-mark]")).toHaveCount(0);
    await panel.getByRole("checkbox", { name: "Show 95th percentile", exact: true }).check();
    await expect(panel.locator('[data-trend-mark][data-series="p95"]')).toHaveCount(1);
    await expect(panel.getByRole("button", { name: "95th percentile", exact: true })).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Both", exact: true }).click();
    await expect(panel.locator("[data-trend-mark]")).toHaveCount(2);
});

test("weekly shares name clipped calendar windows", { timeout: 30000 }, async t => {
    const { page } = await setupIndex(t);
    await dates(page, "2026-08-01", "2026-08-03");
    const panel = page.locator('[data-family="rhythm"]');
    await panel.getByRole("button", { name: "Share within week", exact: true }).click();
    const mark = panel.locator("[data-trend-mark]").last();
    await mark.focus();
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    await expect(page.locator("#trendsTooltip")).toContainText("Aug 3");
    await expect(page.locator("#trendsTooltip")).toContainText("Aug 9");
    await expect(page.locator("#trendsTooltip")).toContainText(/partial week/i);
    await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
    await expect(panel.locator(".trends-point")).toContainText("Aug 3");
    await expect(panel.getByRole("button", { name: "View 2 calls", exact: true })).toBeVisible();
    await openAllCharts(page);
    await expect(panel.locator(".trends-point")).toContainText(/partial week/i);
    await panel.scrollIntoViewIfNeeded();
    await capture(page, "usability-weekly-window");
});

test("pending Trends ranges visibly name the request and leave accepted facts intact", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t);
    await dates(page, "2026-08-01", "2026-08-03");
    const accepted = await page.locator(".trends-period-label").allTextContents();
    const held = [];
    t.after(() => held.forEach(read => read.release()));
    await page.route("**/api/trends", async route => {
        const response = await route.fetch();
        await new Promise(resolve => { held.push({ release: resolve }); });
        await route.fulfill({ response });
    });
    await openDatePicker(page, "trends", "Last 14 days");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#trendsView")).toContainText(/Loading.*14 days/);
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), accepted);
    await expect.poll(() => held.length).toBe(1);
    await capture(page, "usability-pending-range");
    await openDatePicker(page, "trends", "Last 30 days");
    await expect.poll(() => held.length).toBe(2);
    await expect(page.locator(".trends-pending")).toContainText("30 days");
    held[0].release();
    await expect(page.locator(".trends-pending")).toContainText("30 days");
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), accepted);
    held[1].release();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#trendsView")).not.toContainText(/Loading.*14 days/);
    const applied = await page.locator(".trends-period-label").allTextContents();
    await page.route("**/api/trends", route => route.fulfill({ status: 503, contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic stored-read failure" }) }));
    await openDatePicker(page, "trends", "Last 14 days");
    await expect(page.locator("#trendsView .trends-read-feedback .notice")).toContainText("Synthetic stored-read failure");
    await expect(page.locator(".trends-pending")).toBeEmpty();
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), applied);
    await page.unroute("**/api/trends");
    let ending = false;
    await page.route("**/api/trends", async route => {
        const response = await route.fetch();
        await new Promise(resolve => { if (ending) resolve(); else held.push({ release: resolve }); });
        await route.fulfill({ response });
    });
    await openDatePicker(page, "trends", "Last 7 days");
    await expect.poll(() => held.length).toBe(3);
    await navigateMain(page, "analyze"); await navigateMain(page, "trends");
    await expect(page.locator(".trends-pending")).toBeEmpty();
    held[2].release();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), applied);
    // A later read can still be inside the route when the test ends; let it finish before the browser closes.
    ending = true; held.forEach(read => read.release());
    await page.unrouteAll({ behavior: "wait" });
});

test("withdrawal scrubs selected context and evidence return while a built Trends range is pending", { timeout: 30000 }, async t => {
    const { page, url } = await setupAllCharts(t, false, { records: measureRecords(), enforced: true });
    await dates(page, "2026-08-01", "2026-08-01");
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    let release;
    t.after(() => release?.());
    await page.route("**/api/trends", async route => {
        const response = await route.fetch();
        await new Promise(resolve => { release = resolve; });
        await route.fulfill({ response });
    });
    await openDatePicker(page, "trends", "Last 14 days");
    await expect(page.locator(".trends-pending")).toContainText("14 days");
    await page.locator('[data-family="tools"]').getByRole("button", { name: "View evidence", exact: true }).click();
    await page.evaluate(() => {
        const walker = document.createTreeWalker(document.getElementById("trendsView"), NodeFilter.SHOW_TEXT), nodes = [];
        while (walker.nextNode()) if (/Cedar|Maple|Aug 1|Loading/.test(walker.currentNode.data)) nodes.push(walker.currentNode);
        window.heldTrendsText = nodes;
        window.retiredTrendLink = document.querySelector(".trends-evidence-row a");
        window.heldTrendsAttribute = document.querySelector("[data-trend-mark]").getAttributeNode("aria-label");
    });
    const origin = new URL(url).origin;
    const send = async (path, body, capability) => {
        const response = await fetch(origin + path, { method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1",
                ...(capability ? { "X-Board-Capability": capability } : {}) }, body: JSON.stringify(body) });
        assert.equal(response.status, 200); return response.json();
    };
    const session = await send("/api/session", {});
    const status = await fetch(origin + "/api/access/status", {
        headers: { "X-Board-Capability": session.capability },
    }).then(response => response.json());
    await send("/api/access/command", { schemaVersion: 1, action: "wire-sign-out",
        operationId: randomUUID(), generation: status.generation }, session.capability);
    await expect(page.locator("#workspace")).toBeHidden();
    const retired = await page.evaluate(() => ({ count: window.heldTrendsText.length,
        retained: window.heldTrendsText.filter(node => node.data).map(node => node.data), attribute: window.heldTrendsAttribute.value }));
    assert.ok(retired.count > 0);
    assert.deepEqual({ retained: retired.retained, attribute: retired.attribute }, { retained: [], attribute: "" });
    await expect(page.locator(".trends-dialog[open]")).toHaveCount(0);
    await expect.poll(() => Boolean(release)).toBe(true); release();
    await page.evaluate(() => window.retiredTrendLink.click());
    await expect(page.locator("#workspace")).toBeHidden();
    await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
    await send("/api/session/release", {}, session.capability);
});
async function dates(page, from = "2026-08-01", to = "2026-08-30") {
    const panel = await openDatePicker(page, "trends", "Custom dates");
    await panel.getByLabel("Trends from", { exact: true }).fill(from);
    await panel.getByLabel("Trends to", { exact: true }).fill(to);
    const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await panel.getByRole("button", { name: "Apply dates", exact: true }).click();
    const value = await (await response).json();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    return value;
}
async function selectMode(page, mode) {
    await page.locator(`.trends-panel[data-maximized=true] [data-trend-mode="${mode}"]`).click();
}

function measureRecords() {
    let callIndex = 0;
    return ["user", "agent", "unknown"].map((actor, index) => {
        const record = fixture(`measure-${index}`), stamp = "2026-08-01T12:00:00.000Z";
        record.sourceSessionId = "measure-chat";
        record.userPrompt = { text: `Find Cedar evidence for request ${index}.`, status: "full", sourceTimestamp: stamp,
            sourceEventId: `measure-origin-${index}`, authorship: { actor, basis: actor === "unknown" ? "missing-source" : `source-${actor}` } };
        const base = record.toolCalls[0];
        record.toolCalls = Array.from({ length: index === 0 ? 3 : 1 }, () => {
            const id = callIndex++, duration = [100, 200, null, 900, 0][id];
            const paths = id === 0 ? ["/me/messages", "/me/drive/root"] : id === 1 ? ["/me/messages"] : id < 4 ? ["/me/drive/root"] : [];
            const start = Date.parse(stamp) + id * 1000;
            return { ...structuredClone(base), toolCallId: `measure-call-${id}`, startEventId: `measure-start-${id}`,
                tool: id === 4 ? "workiq-retrieve" : "workiq-fetch", startedAt: new Date(start).toISOString(),
                completedAt: duration === null ? null : new Date(start + duration).toISOString(),
                durationMs: duration, completionEventId: duration === null ? null : `measure-end-${id}`,
                toolSucceeded: id !== 0, reportedOutcome: id === 0 ? "failed" : "succeeded",
                requestArgs: { entityUrls: paths }, requestedApiPath: paths.length === 1 ? paths[0] : null,
                apiResults: paths.map((path, index) => ({ index, path, statusCode: id === 1 ? 503 : 200 })) };
        });
        if (index !== 2) record.originalModelEvidence = {
            version: 1, sourceSessionId: record.sourceSessionId, promptEventId: record.userPrompt.sourceEventId,
            promptMessageId: `measure-message-${index}`, partial: false, ambiguous: false,
            responses: (index === 0 ? ["Cedar model", "Maple model"] : ["Maple model"]).map((model, number) => ({
                eventId: `measure-response-${index}-${number}`, apiCallId: `measure-api-${index}-${number}`,
                at: "2026-08-01T12:00:02.000Z", turnId: `measure-turn-${index}-${number}`, model, modelStatus: "recorded",
            })),
        };
        return record;
    });
}

async function inspectionBars(page) {
    return page.locator(".trends-value-row").evaluateAll(nodes => nodes.map(node => {
        const track = node.querySelector(".trends-value-track"), fill = node.querySelector(".trends-value-fill");
        return { label: node.querySelector(".trends-series-label").textContent,
            text: node.querySelector(".trends-value").textContent,
            percent: fill.getBoundingClientRect().width * 100 / track.getBoundingClientRect().width };
    }));
}

async function expectEvidence(page, calls) {
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    const ids = await evidenceCallIds(page, measureRecords());
    assert.deepEqual(ids.sort(), calls.map(id => `call:["measure-chat","measure-call-${id}"]`).sort());
    await expect(page.locator(".trends-dialog")).toContainText("Opening a call shows its full interaction.");
}

async function evidenceCallIds(page, records) {
    // Call identifiers are private route state. Distinct fixture timestamps let us identify
    // each actual call shown to the reader, even for repeated calls in the same interaction.
    const byStart = new Map();
    for (const record of records) for (const call of record.toolCalls) {
        const stamp = Date.parse(call.startedAt);
        assert.ok(!byStart.has(stamp), "Evidence fixtures need distinct visible call times");
        byStart.set(stamp, `call:${JSON.stringify([record.sourceSessionId, call.toolCallId])}`);
    }
    const links = await page.locator(".trends-evidence-row a").evaluateAll(nodes => nodes.map(link => ({
        path: link.pathname, query: link.search, time: link.querySelector(".trends-evidence-time").textContent,
    })));
    return links.map(({ path, query, time }) => {
        assert.equal(path, "/request");
        const params = new URLSearchParams(query);
        assert.equal(params.get("privateView"), "required");
        assert.ok(!params.has("call") && !params.has("request"));
        const id = byStart.get(Date.parse(time.replace(/^Call started: /, "")));
        assert.ok(id, `Unrecognized supporting call: ${time}`);
        return id;
    });
}

test("reach, call-share and count bars use their chart scale while selected tool evidence keeps exact membership", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords() });
    const data = await dates(page, "2026-08-01", "2026-08-01");
    assert.equal(data.totals.calls, 5); assert.equal(data.totals.interactions, 3);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    const check = async (texts, widths) => {
        const rows = await inspectionBars(page);
        assert.deepEqual(rows.map(row => row.text), texts);
        rows.forEach((row, index) => assert.ok(Math.abs(row.percent - widths[index]) < .1, `${row.label}: ${row.percent}, expected ${widths[index]}`));
    };
    await selectMode(page, "reach");
    await check(["66.7% (2)", "33.3% (1)"], [200 / 3, 100 / 3]);
    await page.locator(".trends-panel[data-maximized=true] .trends-plot").getByRole("button", { name: /fetch,/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".trends-inspection-heading")).toContainText("fetch · Interactions %");
    await capture(page, "qualified-reach-membership");
    await expectEvidence(page, [0, 1, 2, 3]);
    await page.locator(".trends-evidence-row a").first().click();
    await expect(page.locator("#requestContent")).toContainText("Find Cedar evidence");
    await page.getByRole("button", { name: "Close interaction", exact: true }).click();
    await expect(page.locator(".trends-inspection-heading")).toContainText("fetch · Interactions %");
    await selectMode(page, "count");
    await check(["4", "1"], [100, 25]); // Grouped columns share the scale of the largest individual count.
    await expect(page.locator(".trends-inspection-heading")).toContainText("fetch · Calls");
    await expectEvidence(page, [0, 1, 2, 3]);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await selectMode(page, "share");
    await check(["80% (4)", "20% (1)"], [80, 20]);
    await selectMode(page, "reach");
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const checkbox = page.getByRole("checkbox", { name: "Show fetch", exact: true });
    await checkbox.scrollIntoViewIfNeeded(); await settle(page);
    const before = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
    await checkbox.click(); await settle(page);
    const after = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
    assert.ok(Math.abs(before.y - after.y) < 1, "Hiding the selected series must not bounce the plot");
    await expect(page.locator(".trends-inspection-heading")).toContainText("fetch (hidden) · Interactions %");
    await check(["33.3% (1)"], [100 / 3]);
    await expectEvidence(page, [0, 1, 2, 3]);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await selectMode(page, "count");
    await check(["1"], [25]);
});

test("maximized prompt-size coverage follows the same originals as View evidence", async t => {
    const human = ["Find the draft.", "Which caf\u00e9 notes should we send to the editor?",
        "List the decisions in the latest review and group the remaining questions by owner."];
    const prompts = ["Review yesterday's draft.", "Only the start", ...human, "Find notes.", "Read notes.", "List notes."];
    const records = currentRecords().slice(-prompts.length);
    for (const [i, record] of records.entries()) {
        const actor = i < 5 ? "user" : "agent";
        Object.assign(record.userPrompt, { text: prompts[i],
            status: i === 1 ? "partial" : "full", authorship: { actor, basis: actor === "user" ? "source-user" : "source-agent" } });
    }
    const { page } = await setupAllCharts(t, false, { records });
    await chooseTheme(page, "light");
    const maximize = page.getByRole("button", { name: "Maximize Prompt size", exact: true });
    await maximize.click();
    const panel = page.locator('.trends-panel[data-family="prompt-size"]');
    const caption = panel.locator(".trends-point-scope > span:not([aria-hidden])");
    const evidence = panel.getByRole("button", { name: "View evidence" });
    const originals = page.getByRole("dialog").locator(".trends-evidence-context");
    await expect(caption).toHaveText("Shown series · kB · 6 of 6 prompts measured");
    const showAgent = panel.getByRole("checkbox", { name: "Show Agent", exact: true });
    await showAgent.uncheck();
    await expect(caption).toHaveText("Shown series · kB · 3 of 3 prompts measured");
    await showAgent.check();
    await panel.getByRole("button", { name: /Human, 47 bytes$/ }).press("Enter");
    await expect(caption).toHaveText("Human · kB · 3 of 3 prompts measured");
    await expect(page.locator(".trends-inspection-caption")).toContainText("6 of 6 prompts measured");
    await expect(page.locator('.trends-value-row[data-selected="true"] .trends-value')).toHaveText("47 bytes");
    await evidence.click();
    assert.deepEqual((await originals.allTextContents()).sort(), [...human].sort());
    await originals.filter({ hasText: human[1] }).click();
    await expect(page.locator("#contextSidebar .prompt-size-value")).toHaveText("46 characters (47 bytes)");
    await page.goBack();
    await expect(evidence).toBeFocused();

    await chooseTheme(page, "dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await selectMode(page, "characters");
    await expect(page.locator('.trends-value-row[data-selected="true"] .trends-value')).toHaveText("46 characters");
    const showHuman = panel.getByRole("checkbox", { name: "Show Human", exact: true });
    await showHuman.uncheck();
    await expect(caption).toHaveText("Human (hidden) · Characters · 3 of 3 prompts measured");
    await evidence.click();
    assert.deepEqual((await originals.allTextContents()).sort(), [...human].sort());
    await page.keyboard.press("Escape");
    await expect(evidence).toBeFocused();
    await showHuman.check();
    await panel.getByRole("button", { name: /Human, 25 characters$/ }).press("Enter");
    await expect(caption).toHaveText("Human · Characters · 1 of 2 prompts measured; 1 partial");
    await page.getByRole("button", { name: "Back to all charts" }).click();
    await expect(maximize).toBeFocused();
});

test("author, overlapping service/model, error, timing and calendar marks open only their supporting calls", { timeout: 60000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords() });
    await dates(page, "2026-08-01", "2026-08-01");
    await page.locator('.trends-panel[data-family="authors"] .trends-sizing button[aria-label^="Maximize "]').click();
    const cases = [
        ["authors", "share", "Human prompts", [0, 1, 2], "33.3% (1)", 100 / 3],
        ["authors", "count", "Human prompts", [0, 1, 2], "1", 100],
        ["services", "share", "Mail", [0, 1], "40% (2)", 40],
        ["services", "count", "Mail", [0, 1], "2", 200 / 3],
        ["services", "share", "Files", [0, 2, 3], "60% (3)", 60],
        ["models", "share", "Cedar model", [0, 1, 2], "33.3% (1)", 100 / 3],
        ["models", "count", "Maple model", [0, 1, 2, 3], "2", 100],
        ["problems", "share", "Errors & failures", [0, 1], "33.3% (1)", 100 / 3],
        ["problems", "count", "Errors & failures", [0, 1], "1", 100],
        ["timing", "median", "Median", [0, 1, 3, 4], "150 ms", null], // 0, 100, 200 and 900 ms: the mean of 100 and 200.
        ["timing", "p95", "95th percentile", [0, 1, 3, 4], "900 ms", null],
        ["rhythm", "count", "Call activity", [0, 1, 2, 3, 4], "5", 500 / 6], // Count axis ticks 0, 2, 4, 6.
        ["rhythm", "share", "Call activity", [0, 1, 2, 3, 4], "100% (5)", 100],
    ];
    for (const [family, mode, label, calls, text, width] of cases) {
        await selectActivityOption(page, "trendsTrend", family);
        await selectMode(page, mode);
        const mark = family === "rhythm" ? page.locator(".trends-panel[data-family=rhythm] [data-trend-mark]") : page.locator(".trends-panel[data-maximized=true] .trends-plot").getByRole("button", { name: new RegExp(label + ",") });
        await mark.focus(); await page.keyboard.press("Enter");
        await expect(page.locator(".trends-inspection-heading")).toContainText(label);
        const selected = page.locator('.trends-value-row[data-selected="true"]');
        await expect(selected.locator(".trends-value")).toHaveText(text);
        if (width === null) await expect(selected.locator(".trends-value-track")).toHaveCSS("visibility", "hidden");
        else {
            const row = (await inspectionBars(page)).find(row => row.label === label);
            assert.ok(Math.abs(row.percent - width) < .1, `${family}/${mode}: ${row.percent}, expected ${width}`);
        }
        await expectEvidence(page, calls);
        await page.getByRole("button", { name: "Close", exact: true }).click();
    }
    await dates(page, "2026-08-01", "2026-08-02");
    await selectActivityOption(page, "trendsTrend", "timing");
    await page.locator(".trends-panel[data-maximized=true] .trends-plot").getByRole("button", { name: /Aug 2, 2026:/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('.trends-value-row[data-selected="true"] .trends-value')).toHaveText("Unavailable");
    await expect(page.getByRole("button", { name: "View evidence", exact: true })).toBeDisabled();
});

test("Trends opens normally, keeps 30 daily points and connects exact selected evidence to the existing reader", { timeout: 45000 }, async t => {
    const { page, reads } = await setupAllCharts(t);
    await expect(page.locator(".trends-panel")).toHaveCount(9);
    await expect(page.locator(".trends-panel .trends-plot svg:visible")).toHaveCount(7);
    await expect(page.locator('[data-family=models] .trends-no-activity')).toContainText("No recorded response models");
    await expect(page.locator('[data-family=usage] .trends-no-activity')).toContainText("No token counts available");
    const data = await dates(page);
    assert.equal(data.days.length, 30);
    assert.equal(data.totals.calls, 60);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    await expect(page.locator(".trends-panel[data-maximized=true] .trends-heading h2")).toHaveText("Tool usage");
    const marks = page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]");
    await expect(marks).toHaveCount(60);
    await selectMode(page, "reach");
    await capture(page, "trends-tools-light");
    await marks.first().focus();
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    await expect(page.locator("#trendsTooltip")).toContainText("1 of 2 interactions");
    await capture(page, "trends-reach-hover");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.locator(".trends-inspection-heading h3")).toHaveText("Aug 2");
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    await page.locator(".trends-evidence-row a").first().click();
    await expect(page.locator("#requestContent")).toContainText("Cedar release notes");
    await page.getByRole("button", { name: "Close interaction", exact: true }).click();
    await expect(page).toHaveURL(/\/trends\?section=charts$/);
    await expect(page.locator(".trends-panel[data-maximized=true] .trends-heading h2")).toHaveText("Tool usage");
    await expect(page.locator(".trends-period-label").first()).toHaveText("(Aug 1–30, 2026)");
    assert.ok(reads.every(read => !("scenarioIds" in read) && read.timeContext.timeZone === "UTC"));
});

test("series visibility does not rebase percentages, recreate controls or shift the chart at the page bottom", { timeout: 45000 }, async t => {
    const { page, reads } = await setupAllCharts(t);
    const value = await dates(page);
    await page.locator('.trends-panel[data-family="services"] .trends-sizing button[aria-label^="Maximize "]').click();
    await selectMode(page, "share");
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const checkbox = page.getByRole("checkbox", { name: "Show Files", exact: true });
    await checkbox.focus();
    const before = await page.evaluate(() => {
        window.trendsControl = document.querySelector('.trends-series input[data-series="Files"]');
        return { y: scrollY, top: document.querySelector('.trends-panel[data-maximized=true] .trends-plot').getBoundingClientRect().top };
    });
    const readCount = reads.length;
    await page.keyboard.press("Space");
    const after = await page.evaluate(() => ({ y: scrollY, top: document.querySelector('.trends-panel[data-maximized=true] .trends-plot').getBoundingClientRect().top,
        mounted: window.trendsControl.isConnected, focused: window.trendsControl === document.activeElement }));
    assert.equal(after.mounted, true); assert.equal(after.focused, true);
    assert.ok(Math.abs(after.top - before.top) < 1); assert.ok(Math.abs(after.y - before.y) < 1);
    assert.equal(reads.length, readCount);
    await page.getByRole("button", { name: "View numbers", exact: true }).click();
    await expect(page.getByRole("region", { name: "Daily exact values", exact: true })).toContainText("Files");
    assert.equal(value.totals.values.services.find(row => row.id === "Files").eligible, 60);
    await chooseTheme(page, "dark");
    await page.setViewportSize({ width: 440, height: 1000 });
    await expect(page.locator(".trends-panel[data-maximized=true] .trends-plot")).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await capture(page, "trends-services-dark-narrow");
});

test("the eight simultaneous charts, daily activity and population filters work through ordinary controls", { timeout: 45000 }, async t => {
    const { page, reads } = await setupAllCharts(t);
    await dates(page);
    await page.locator('.trends-panel[data-family=rhythm] .trends-sizing button[aria-label^="Maximize "]').click();
    await expect(page.locator(".trends-panel[data-family=rhythm] [data-trend-mark]")).toHaveCount(30);
    await page.locator(".trends-panel[data-family=rhythm] [data-trend-mark]").first().focus();
    await expect(page.locator("#trendsTooltip")).toContainText("calls");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.locator(".trends-inspection-heading h3")).toHaveText("Aug 2");
    for (const id of ["authors", "services", "problems", "timing", "models", "tools"]) {
        await selectActivityOption(page, "trendsTrend", id);
        await expect(page.locator(".trends-panel:visible")).toHaveCount(1);
        const maximized = page.locator(`.trends-panel[data-family="${id}"][data-maximized=true]`);
        if (id === "models") {
            await expect(maximized.locator(".trends-plot")).toBeHidden();
            await expect(maximized.locator(".trends-no-activity")).toContainText("No recorded response models");
        } else await expect(maximized.locator(".trends-plot svg")).toBeVisible();
        if (id === "problems") {
            const space = await page.locator(".trends-inspection-body").evaluate(node => ({
                body: node.getBoundingClientRect().height,
                row: node.firstElementChild.getBoundingClientRect().height,
            }));
            assert.ok(space.body <= space.row + 1, "A new single-measure view must not retain the prior service rows' empty space");
        }
    }
    const count = reads.length;
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await selectActivityOption(page, "trendsService", "Files");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(reads.length, count);
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await selectActivityOption(page, "trendsService", "Files");
    const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    const filtered = await (await response).json();
    assert.equal(filtered.days.length, 30);
    assert.equal(filtered.totals.calls, 20);
    await expect(page.locator(".trends-restrictions")).toContainText("Files");
    await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
    await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
    await expect(page.getByRole("button", { name: "1 filter applied", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(page.locator(".trends-restrictions")).toBeHidden();
});

test("withdrawal clears held chart content and refuses late Trends publication", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, true);
    await dates(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    await page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").first().focus();
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    await page.evaluate(() => {
        window.oldTrendMark = document.querySelector(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]");
        window.oldTrendLabel = window.oldTrendMark.getAttributeNode("aria-label");
        window.oldTrendText = document.querySelector("#trendsTooltip .trends-tip-caption").firstChild;
        window.trendsBoundary.hold();
    });

    await openDatePicker(page, "trends", "Last 14 days");
    await page.waitForFunction(() => typeof window.trendsBoundary.release === "function");
    await page.evaluate(() => { window.trendsBoundary.withdraw(); window.trendsBoundary.release(); });
    await expect(page.locator(".trends-panel[data-maximized=true] .trends-plot")).toBeEmpty();
    const retired = await page.evaluate(() => ({ label: window.oldTrendLabel.value, text: window.oldTrendText.data, tip: document.getElementById("trendsTooltip").textContent }));
    assert.deepEqual(retired, { label: "", text: "", tip: "" });
});

test("leaving a pending range read returns to the last accepted trend without a stuck loading state", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, true);
    await dates(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    await page.evaluate(() => window.trendsBoundary.hold());
    await openDatePicker(page, "trends", "Last 14 days");
    await page.waitForFunction(() => typeof window.trendsBoundary.release === "function");
    await navigateMain(page, "analyze");
    await navigateMain(page, "trends");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator(".trends-period-label").first()).toHaveText("(Aug 1–30, 2026)");
    await page.evaluate(() => window.trendsBoundary.release());
    await expect(page.locator(".trends-period-label").first()).toHaveText("(Aug 1–30, 2026)");
    await expect(page.locator(".trends-panel[data-maximized=true] .trends-heading h2")).toHaveText("Tool usage");
});

function journeyRecords() {
    const names = ["gpt-5.4", "deployment/" + "ModelReference".repeat(9)];
    return Array.from({ length: 180 }, (_, index) => {
        const day = Math.floor(index / 6) + 1, slot = index % 6, stamp = `2026-08-${String(day).padStart(2, "0")}T12:00:00.000Z`;
        const record = fixture(`journey-${index}`);
        record.sourceSessionId = `invented-journey-${day % 3}`;
        record.title = `Invented Cedar request ${index}`;
        const actor = slot === 5 ? "unknown" : slot < day % 5 ? "agent" : "user";
        record.userPrompt = { text: `Find the Cedar release evidence for August ${day}.`, status: "full", sourceTimestamp: stamp,
            sourceEventId: `journey-prompt-${index}`, authorship: { actor, basis: actor === "unknown" ? "missing-source" : `source-${actor}` } };
        const tool = ["workiq-fetch", "workiq-retrieve", "workiq-fetch", "workiq-get_schema", "workiq-ask", "workiq-fetch"][slot];
        const target = slot === 0 ? "/me/drive/root" : slot === 2 || slot === 3 ? "/me/messages"
            : slot === 5 ? day % 2 ? "/me/calendarView" : "/teams/{id}/channels/{id}/messages" : null;
        const duration = day === 1 && slot === 1 ? 0 : 400 + day * 40 + slot * 110;
        const unknown = slot === 4 && day % 5 === 0, failure = slot === 4 && day % 3 === 0 && !unknown;
        Object.assign(record.toolCalls[0], { tool, startedAt: stamp,
            completedAt: unknown ? null : new Date(Date.parse(stamp) + duration).toISOString(),
            completionEventId: unknown ? null : `journey-end-${index}`, durationMs: unknown ? null : duration,
            requestArgs: target ? { entityUrls: [target] } : {}, requestedApiPath: target,
            toolSucceeded: unknown ? null : !failure, reportedOutcome: unknown ? "unknown" : failure ? "failed" : "succeeded",
            apiResults: target && slot !== 3 ? [{ index: 0, path: target, statusCode: slot === 2 && day % 7 === 0 ? 503 : 200 }] : [] });
        if (slot === 0) record.toolCalls.push({ ...structuredClone(record.toolCalls[0]), toolCallId: `journey-repeat-${index}`, startEventId: `journey-repeat-start-${index}` });
        if (slot !== 5) record.originalModelEvidence = {
            version: 1, sourceSessionId: record.sourceSessionId, promptEventId: record.userPrompt.sourceEventId,
            promptMessageId: `journey-message-${index}`, partial: slot === 4, ambiguous: false,
            responses: (slot === 0 ? names : [names[day < 15 ? 0 : 1]]).map((model, number) => ({
                eventId: `journey-response-${index}-${number}`, apiCallId: `journey-api-${index}-${number}`,
                at: new Date(Date.parse(stamp) + 2000 + number * 1000).toISOString(), turnId: `journey-turn-${index}-${number}`, model, modelStatus: "recorded",
            })),
        };
        return record;
    }).filter((_, index) => Math.floor(index / 6) !== 14);
}

async function settle(page) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => ["sidebar", "contextSidebar", "navigationDrawer"].every(id =>
        document.getElementById(id).getAnimations({ subtree: true }).every(animation => animation.playState !== "running")));
    await page.waitForFunction(() => document.getElementById("trendsView").getAnimations({ subtree: true })
        .every(animation => animation.playState !== "running"));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function pointerMark(page, index = 0) {
    await settle(page);
    const mark = page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").nth(index);
    await mark.scrollIntoViewIfNeeded();
    await settle(page);
    const box = await mark.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    await expect(page.locator("#trendsTooltip")).toHaveCSS("opacity", "1");
}

test("real pointer inspection supplies specific values for every chart and never activates blank plot space", { timeout: 60000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords(), motion: "no-preference" });
    await dates(page);
    await page.locator('.trends-panel[data-family="authors"] .trends-sizing button[aria-label^="Maximize "]').click();
    const cases = [
        ["authors", /Calls in these interactions/], ["tools", /Additional calls/], ["services", /another service/],
        ["problems", /Failed tool calls/], ["timing", /calls? timed/], ["models", /Interactions without a verified model/], ["rhythm", /Interactions/],
    ];
    for (const [family, expected] of cases) {
        if (family !== "authors") await selectActivityOption(page, "trendsTrend", family);
        const valid = await page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").evaluateAll(nodes =>
            nodes.findIndex(node => node.tagName.toLowerCase() !== "circle" || Number(node.getAttribute("cy")) > 44));
        await pointerMark(page, Math.max(0, valid));
        await expect(page.locator("#trendsTooltip")).toContainText(expected);
        const dimensions = await page.locator("#trendsTooltip").evaluate(node => {
            const box = node.getBoundingClientRect();
            return { left: box.left, right: box.right, bottom: box.bottom, top: box.top, width: innerWidth, height: innerHeight,
                overflow: node.scrollWidth > node.clientWidth + 1 };
        });
        assert.ok(dimensions.left >= 0 && dimensions.right <= dimensions.width && dimensions.top >= 0 && dimensions.bottom <= dimensions.height, family);
        assert.equal(dimensions.overflow, false, family + " tooltip text stays inside its card");
        await capture(page, `qualified-pointer-${family}`);
        await page.keyboard.press("Escape");
        await expect(page.locator("#trendsTooltip")).toBeHidden();
        await page.mouse.move(8, 8);
        await page.waitForTimeout(120);
        const blank = await page.locator(".trends-panel[data-maximized=true] .trends-plot svg").evaluate(svg => {
            const centers = [...new Set([...svg.querySelectorAll("[data-trend-mark]")].map(node => {
                const box = node.getBBox(); return box.x + box.width / 2;
            }))].sort((a, b) => a - b);
            const grid = [...svg.querySelectorAll(".trends-grid")].map(node => Number(node.getAttribute("y1")));
            const point = new DOMPoint((centers[0] + centers[1]) / 2, Math.min(...grid) + (Math.max(...grid) - Math.min(...grid)) * .1)
                .matrixTransform(svg.getScreenCTM());
            return { x: point.x, y: point.y };
        });
        await page.mouse.move(blank.x, blank.y);
        await expect(page.locator("#trendsTooltip")).toBeHidden();
    }
});

test("the left sidebar opens every peer and preserves Trends through collapse, expansion, drawer and reader transitions", { timeout: 90000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords(), motion: "no-preference" });
    await dates(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    for (const mode of ["expanded", "collapsed", "drawer"]) {
        if (mode === "collapsed") { await page.locator("#navigationCollapse").click(); await settle(page); }
        if (mode === "drawer") { await page.setViewportSize({ width: 440, height: 900 }); await settle(page); }
        for (const destination of ["analyze", "reports", "compare", "settings"]) {
            await navigateMain(page, destination); await settle(page);
            await expect(page.locator('nav [data-nav="' + destination + '"]')).toHaveAttribute("aria-current", "page");
            if (destination === "compare") await expect(page.locator("#periodComparison")).toBeVisible();
            await navigateMain(page, "trends"); await settle(page);
            await expect(page.locator(".trends-panel[data-maximized=true] .trends-heading h2")).toHaveText("Tool usage");
            await expect(page.locator(".trends-period-label").first()).toHaveText("(Aug 1–30, 2026)");
            const panel = await openDatePicker(page, "trends");
            const custom = panel.getByRole("button", { name: "Custom dates", exact: true });
            const seven = panel.getByRole("button", { name: "Last 7 days", exact: true });
            await expect(custom).toHaveAttribute("aria-pressed", "true");
            await expect(seven).toHaveAttribute("aria-pressed", "false");
            await page.mouse.move(8, 8);
            await settle(page);
            const selectedPaint = await custom.evaluate(measureControlSurface);
            const ordinaryPaint = await seven.evaluate(measureControlSurface);
            assert.ok(contrast(selectedPaint.border, ordinaryPaint.border) > 1.1, "The accepted period has a visibly distinct control face");
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            await page.keyboard.press("Escape");
        }
        await page.getByRole("button", { name: "View evidence", exact: true }).click();
        await page.locator(".trends-evidence-row a").first().click(); await settle(page);
        await expect(page.locator("#requestContent")).toContainText("Cedar release evidence");
        if (mode === "drawer") {
            await page.getByRole("button", { name: "Close interaction", exact: true }).click();
        } else {
            await navigateMain(page, "reports"); await settle(page);
            await navigateMain(page, "trends");
        }
        await settle(page);
        await expect(page.locator("#contextSidebar")).not.toBeVisible();
        await expect(page.locator(".trends-panel[data-maximized=true] .trends-heading h2")).toHaveText("Tool usage");
        await expect(page.locator(".trends-period-label").first()).toHaveText("(Aug 1–30, 2026)");
        await capture(page, `qualified-sidebar-${mode}`);
    }
});

test("series and measure changes stay stable at three widths and enlarged narrow text remains readable", { timeout: 60000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords() });
    await dates(page);
    await page.locator('.trends-panel[data-family="services"] .trends-sizing button[aria-label^="Maximize "]').click();
    const theme = "light";
    await chooseTheme(page, theme);
    for (const width of [1440, 776, 440]) {
        await page.setViewportSize({ width, height: 1000 }); await settle(page);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        for (const label of ["Teams", "Search and retrieval", "Calendar"]) {
            const control = page.getByRole("checkbox", { name: `Show ${label}`, exact: true });
            await control.scrollIntoViewIfNeeded(); await settle(page);
            const before = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
            await control.click(); await settle(page);
            const after = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
            assert.ok(Math.abs(before.y - after.y) < 1, `${theme}/${width}/${label} bounced: ${before.y} -> ${after.y}`);
        }
        const measureControl = page.locator('.trends-panel[data-maximized=true] .trends-modes');
        await measureControl.scrollIntoViewIfNeeded(); await settle(page);
        const measureBefore = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
        await selectMode(page, "count"); await settle(page);
        const measureAfter = await page.locator(".trends-panel[data-maximized=true] .trends-plot").boundingBox();
        assert.ok(Math.abs(measureBefore.y - measureAfter.y) < 1, `${theme}/${width}: Calls selection moved the plot ${measureBefore.y} -> ${measureAfter.y}`);
        await selectMode(page, "share"); await settle(page);
        await capture(page, `qualified-services-${theme}-${width}`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; }); await settle(page);
    const sizes = await page.evaluate(() => ({
        body: parseFloat(getComputedStyle(document.body).fontSize),
        chart: parseFloat(getComputedStyle(document.querySelector(".trends-panel[data-maximized=true] .trends-plot text")).fontSize),
        count: parseFloat(getComputedStyle(document.querySelector(".trends-stat-value")).fontSize),
        overflow: document.documentElement.scrollWidth > innerWidth,
    }));
    assert.equal(sizes.overflow, false, "200% text must not overflow the page");
    assert.ok(sizes.chart >= sizes.body * .8, `Enlarged chart labels stayed tiny: ${JSON.stringify(sizes)}`);
    assert.ok(sizes.count > sizes.body, "Period counts retain their visual hierarchy");
    await capture(page, "qualified-services-200percent");
});

test("enlarged chart text and long recorded model labels fit the working view", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords() });
    await dates(page);
    await page.locator('.trends-panel[data-family="models"] .trends-sizing button[aria-label^="Maximize "]').click();
    await page.setViewportSize({ width: 440, height: 1000 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; }); await settle(page);
    await page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").first().focus();
    await page.keyboard.press("Enter");
    const dateHeight = await page.locator(".trends-point:visible h3").evaluate(node => ({
        height: node.getBoundingClientRect().height, line: parseFloat(getComputedStyle(node).lineHeight),
    }));
    assert.ok(dateHeight.height <= dateHeight.line + 1, "The selected date must not be squeezed into a vertical letter column");
    await capture(page, "qualified-models-200percent");
    const size = await page.evaluate(() => ({
        body: parseFloat(getComputedStyle(document.body).fontSize),
        chart: parseFloat(getComputedStyle(document.querySelector(".trends-panel[data-maximized=true] .trends-plot text")).fontSize),
        document: document.documentElement.scrollWidth,
        viewport: innerWidth,
    }));
    assert.ok(size.chart >= size.body * .8, `Chart labels do not scale: ${JSON.stringify(size)}`);
    assert.equal(size.document <= size.viewport, true, `Long model names overflow: ${JSON.stringify(size)}`);
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    assert.equal(await page.locator(".trends-dialog").evaluate(node => node.scrollWidth > node.clientWidth + 1), false,
        "The selected model's exact name must wrap in the evidence dialog");
    await capture(page, "qualified-model-evidence-200percent");
});

test("daily activity bars retain contrast and gap dates have no invented bars in either theme", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords() });
    await dates(page);
    await page.locator('.trends-panel[data-family=rhythm] .trends-sizing button[aria-label^="Maximize "]').click();
    await selectMode(page, "count");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        const plot = page.locator(".trends-panel[data-family=rhythm] .trends-plot");
        const paint = await plot.evaluate(node => ({
            ink: getComputedStyle(node.querySelector("rect[data-trend-bar]")).fill,
            paper: getComputedStyle(node.closest(".trends-panel")).backgroundColor,
            gap: node.querySelector('[data-trend-mark][aria-label^="Aug 15, 2026:"]')?.getAttribute("aria-label"),
            gapBars: node.querySelector('[data-trend-mark][aria-label^="Aug 15, 2026:"]')?.querySelectorAll("[data-trend-bar]").length,
            dates: node.querySelectorAll("[data-date-tick]").length,
        }));
        assert.ok(contrast(paint.ink, paint.paper) >= 3, `${theme}: ${JSON.stringify(paint)}`);
        assert.match(paint.gap, /0 calls/i, "The empty day remains readable");
        assert.equal(paint.gapBars, 0, "A gap has no positive activity paint");
        assert.equal(paint.dates, 30);
        await capture(page, `qualified-calendar-counts-${theme}`);
    }
});

test("sidebar glide keeps the Trends plot and legend vertically steady through collapse and expansion", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: journeyRecords(), motion: "no-preference" });
    await dates(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    await page.evaluate(() => scrollTo(0, 0)); await settle(page);
    for (const phase of ["collapse", "expand"]) {
        await page.evaluate(() => {
            window.trendsMotionSamples = [];
            window.trendsMotionFinished = false;
            const end = performance.now() + 700;
            const sample = () => {
                window.trendsMotionSamples.push({
                    width: document.getElementById("sidebar").getBoundingClientRect().width,
                    plot: document.querySelector('.trends-panel[data-maximized=true] .trends-plot').getBoundingClientRect().top,
                    legend: document.querySelector(".trends-panel[data-maximized=true] .trends-legend").getBoundingClientRect().top,
                });

                if (performance.now() < end) requestAnimationFrame(sample);
                else window.trendsMotionFinished = true;
            };
            requestAnimationFrame(sample);
        });
        await page.locator("#navigationCollapse").click();
        await page.waitForFunction(() => window.trendsMotionFinished);
        const samples = await page.evaluate(() => window.trendsMotionSamples);
        const widths = samples.map(value => value.width), minimum = Math.min(...widths), maximum = Math.max(...widths);
        assert.ok(maximum - minimum > 100 && widths.some(width => width > minimum + 5 && width < maximum - 5), phase + " has an actual glide");
        for (const field of ["plot", "legend"]) {
            const positions = samples.map(value => value[field]);
            assert.ok(Math.max(...positions) - Math.min(...positions) < 1, `${phase}/${field}: ${Math.min(...positions)}–${Math.max(...positions)}`);
        }
    }
});

test("touch selects exact line and calendar dates without depending on hover", { timeout: 45000 }, async t => {
    const { page } = await setupIndex(t, false, { records: journeyRecords(), touch: true, viewport: { width: 440, height: 1000 } });
    await dates(page);
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Tool usage" }).tap();
    await page.getByRole("button", { name: "Lines", exact: true }).tap();
    await openAllCharts(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').tap();
    const mark = page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").first();
    await expect(page.locator("#trendsPlot-tools svg")).toHaveAttribute("data-chart-type", "lines");
    await mark.scrollIntoViewIfNeeded(); await settle(page);
    const box = await mark.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".trends-inspection-heading h3")).toHaveText("Aug 1");
    await page.getByRole("button", { name: "View evidence", exact: true }).tap();
    await expect(page.locator(".trends-evidence-row a").first()).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await selectActivityOption(page, "trendsTrend", "rhythm");
    await page.locator(".trends-panel[data-family=rhythm] [data-trend-mark]").nth(2).tap();
    await expect(page.locator(".trends-inspection-heading h3")).toHaveText("Aug 3");
});

test("unchanged parent renders do not remount a chart or dismiss its inspected value", { timeout: 45000 }, async t => {
    const { page, reads } = await setupAllCharts(t, true);
    await dates(page);
    await page.locator('.trends-panel[data-family="tools"] .trends-sizing button[aria-label^="Maximize "]').click();
    await settle(page);
    await page.locator(".trends-panel[data-maximized=true] .trends-plot [data-trend-mark]").first().focus();
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    const readCount = reads.length;
    const result = await page.evaluate(() => {
        const chart = document.querySelector(".trends-panel[data-maximized=true] .trends-plot svg"), value = document.getElementById("trendsTooltip").textContent;
        window.trendsBoundary.update();
        return { sameChart: chart === document.querySelector(".trends-panel[data-maximized=true] .trends-plot svg"),
            sameValue: value === document.getElementById("trendsTooltip").textContent,
            visible: !document.getElementById("trendsTooltip").hidden };
    });
    assert.deepEqual(result, { sameChart: true, sameValue: true, visible: true });
    assert.equal(reads.length, readCount);
});

test("long ranges open at their latest daily page and page without rebasing full-period membership", { timeout: 45000 }, async t => {
    const { page } = await setupIndex(t, false, { records: journeyRecords() });
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Tool usage" }).click();
    const data = await dates(page, "2026-01-01", "2026-09-10");
    assert.equal(data.window.offset, 180);
    await expect(page.locator(".trends-paging")).toContainText("181–253 of 253 days");
    await expect(page.locator("#trendsPlot-tools [data-date-tick]")).toHaveCount(73);
    const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await page.getByRole("button", { name: "Earlier days", exact: true }).click();
    const earlier = await (await response).json();
    assert.deepEqual(earlier.totals, data.totals);
    assert.deepEqual(earlier.members, data.members);
    await expect(page.locator("#trendsPlot-tools [data-date-tick]")).toHaveCount(90);
    await expect(page.locator(".trends-paging")).toContainText("91–180 of 253 days");
    await page.getByRole("button", { name: "Later days", exact: true }).click();
    await expect(page.locator(".trends-paging")).toContainText("181–253 of 253 days");
});

function currentRecords({ emptyToday = false, many = false } = {}) {
    const today = new Date().toISOString().slice(0, 10), end = Date.parse(today + "T12:00:00Z");
    const tools = ["fetch", "fetch", "retrieve", "ask", "fetch", "get_schema", "retrieve", "call_function",
        "fetch", "do_action", "search_paths", "fetch_blob", "create_entity", "update_entity", "delete_entity", "list_agents"];
    const models = [1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return journeyRecords().filter(record => !emptyToday || !record.userPrompt.sourceTimestamp.startsWith("2026-08-30"))
        .map((record, index) => {
            const day = Number(record.userPrompt.sourceTimestamp.slice(8, 10));
            const stamp = new Date(end - (30 - day) * 86400000).toISOString();
            if (index % 6 === 0) record.usageCalls = [{receiptId:`usage-${index}`,apiCallId:`usage-call-${index}`,model:"gpt-4.1",at:stamp,
                tokens:{freshInput:day*10,cacheRead:0,cacheWrite:0,output:5}}];
            record.userPrompt.sourceTimestamp = stamp;
            record.userPrompt.text = `Find the Cedar release evidence for ${stamp.slice(0, 10)}.`;
            for (const [ordinal, call] of record.toolCalls.entries()) {
                const start = Date.parse(stamp) + (index * 2 + ordinal) * 1000;
                call.startedAt = new Date(start).toISOString();
                if (call.completedAt) call.completedAt = new Date(start + call.durationMs).toISOString();
                if (many) call.tool = "workiq-" + tools[(day * 3 + index % 6 * 5) % tools.length];
            }
            if (!many) {
                if (index % 6 === 1 && day % 3 === 0) record.toolCalls[0].tool = "workiq-fetch";
                if (index % 6 === 2 && day % 4 === 0) record.toolCalls[0].tool = "workiq-retrieve";
                if (record.toolCalls.length > 1 && day % 4 === 0) record.toolCalls.pop();
                if (record.originalModelEvidence) for (const response of record.originalModelEvidence.responses)
                    response.model = response.model === "gpt-5.4" ? "Cedar model" : "Maple model";
            }
            if (many && record.originalModelEvidence) for (const [responseIndex, response] of record.originalModelEvidence.responses.entries())
                response.model = `Cedar model ${models[(day * 5 + index % 6 * 3 + responseIndex * 7) % models.length]}`;
            return record;
        });
}

async function assertDailyAxes(page, count, scale = 1) {
    const axes = await page.locator("svg[data-time-axis]:visible").evaluateAll(nodes => nodes.map(svg => {
        const matrix = svg.getScreenCTM(), frame = svg.getBoundingClientRect();
        return { family: svg.dataset.timeAxis, left: frame.left, right: frame.right,
            ticks: [...svg.querySelectorAll("[data-date-tick]")].map(node => {
                const box = node.getBoundingClientRect();
                return { date: node.dataset.dateTick, label: node.textContent, left: box.left, right: box.right,
                    font: parseFloat(getComputedStyle(node).fontSize) * Math.hypot(matrix.a, matrix.b) };
            }) };
    }));
    assert.ok(axes.length);
    for (const axis of axes) {
        assert.equal(axis.ticks.length, count, axis.family + " keeps every date");
        for (const [index, tick] of axis.ticks.entries()) {
            assert.match(tick.label, /^(Today|[A-Z][a-z]{2} \d{1,2})$/);
            assert.ok(Math.abs(tick.font - 14 * scale) < .3, `${axis.family}: rendered label size ${tick.font}`);
            assert.ok(tick.left >= axis.left && tick.right <= axis.right, `${axis.family}: clipped endpoint`);
            if (index) {
                assert.equal(Date.parse(tick.date) - Date.parse(axis.ticks[index - 1].date), 86400000);
                assert.ok(tick.left - axis.ticks[index - 1].right >= 10 * scale - .5,
                    `${axis.family}: crowded ${axis.ticks[index - 1].label} / ${tick.label}`);
            }
        }
    }
}

test("chart-first entry retains period facts with empty Today and All charts preserves sizing, filters and daily dates", { timeout: 60000 }, async t => {
    const { page, reads } = await setupIndex(t, false, { records: currentRecords({ emptyToday: true }), viewport: { width: 1600, height: 1100 }, direct: true });
    await settle(page);
    assert.equal(await page.evaluate(() => scrollY), 0, "First publication does not compensate an anchor that was still hidden");
    const heading = await page.locator("#pageTitle").boundingBox(), header = await page.locator(".app-header").boundingBox();
    assert.ok(heading.y >= header.y + header.height, "Direct Trends entry keeps its heading below the header");
    await expect(page.locator(".trends-panel:visible")).toHaveCount(1);
    await expect(page.locator("#trendsPlot-rhythm [data-date-tick]").last()).toHaveText("Today");
    await expect(page.locator("[data-family=rhythm] .trends-index-scope")).toContainText(/[1-9][\d,]* dated calls in this period/);
    await openAllCharts(page);
    await expect(page.locator("#trendsView")).not.toContainText("No supported changes");
    await expect(page.locator("#trendsView")).not.toContainText("No comparable change");
    assert.ok(Number((await page.locator('[data-family=tools] .trends-stat-value').textContent()).replaceAll(",", "")) > 0);
    await expect(page.locator("#trendsPlot-tools [data-date-tick]").last()).toHaveText("Today");
    await capture(page, "overview-empty-today");
    for (const days of [14, 30, 7]) {
        await openDatePicker(page, "trends", `Last ${days} days`);
        await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false"); await settle(page);
        await assertDailyAxes(page, days);
        const ends = await page.locator(".trends-plot:visible").evaluateAll(nodes => nodes.map(node => node.scrollWidth - node.clientWidth - node.scrollLeft));
        assert.ok(ends.every(value => value < 2), "New periods open at their latest dates");
    }
    await capture(page, "overview-light");
    await openDatePicker(page, "trends", "Last 30 days");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false"); await settle(page);
    await page.locator("#trendsPlot-tools").evaluate(node => node.scrollLeft = 120);
    await settle(page);
    const checkbox = page.getByRole("checkbox", { name: "Show fetch", exact: true });
    await checkbox.uncheck();
    const calls = reads.length;
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click(); await settle(page);
    await assertDailyAxes(page, 30);
    await selectMode(page, "share"); await settle(page);
    assert.equal(await page.locator("#trendsPlot-tools").evaluate(node => node.scrollLeft), 120);
    await page.getByRole("button", { name: "Back to all charts", exact: true }).click(); await settle(page);
    await expect(checkbox).not.toBeChecked();
    await expect(page.locator('[data-family=tools] [data-trend-mode=share]')).toHaveAttribute("aria-pressed", "true");
    assert.equal(await page.locator("#trendsPlot-tools").evaluate(node => node.scrollLeft), 120);
    await page.getByRole("button", { name: "Collapse Tool usage", exact: true }).click();
    await expect(page.locator("#trendsPlot-tools")).toBeHidden();
    await page.getByRole("button", { name: "Expand Tool usage", exact: true }).click();
    await expect(checkbox).not.toBeChecked();
    await page.getByRole("button", { name: "Collapse all", exact: true }).click();
    await expect(page.locator(".trends-content:visible")).toHaveCount(0);
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    await expect(page.locator(".trends-content:visible")).toHaveCount(9);
    assert.equal(reads.length, calls, "Sizing, measure and visibility changes are display-only");
    for (const id of ["authors", "rhythm", "services", "problems", "models", "timing"]) {
        await page.locator(`[data-family="${id}"] .trends-sizing button[aria-label^="Maximize "]`).click(); await settle(page);
        await assertDailyAxes(page, 30);
        await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
    }
    await chooseTheme(page, "dark");
    await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
    await capture(page, "overview-dark");
    await page.setViewportSize({ width: 440, height: 1000 }); await settle(page);
    await page.evaluate(() => scrollTo(0, 0));
    await assertDailyAxes(page, 30); await capture(page, "overview-narrow-dark");
    await page.evaluate(() => document.documentElement.style.fontSize = "200%"); await settle(page);
    await assertDailyAxes(page, 30, 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const search = page.locator('[data-family=services] .trends-series-label').filter({ hasText: "Search and retrieval" });
    const label = await search.evaluate(node => ({ width: node.getBoundingClientRect().width, scroll: node.scrollWidth, whiteSpace: getComputedStyle(node).whiteSpace }));
    assert.equal(label.whiteSpace, "nowrap"); assert.ok(label.scroll <= label.width + 1);
    const values = await page.locator('[data-family=services] .trends-legend-value').evaluateAll(nodes => nodes.map(node => ({
        height: node.getBoundingClientRect().height, size: parseFloat(getComputedStyle(node).fontSize),
        width: node.clientWidth, scroll: node.scrollWidth,
    })));
    assert.ok(values.every(value => value.height <= value.size * 1.5 && value.scroll <= value.width + 1),
        "Narrow enlarged service values move below the label, rather than breaking into vertical digits");
    await capture(page, "overview-enlarged");
});

test("series identities scale beyond four tools and stay fixed across visibility, filters, modes and themes", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords({ many: true }), viewport: { width: 1600, height: 1100 } });
    await openDatePicker(page, "trends", "Last 30 days");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false"); await settle(page);
    const identities = () => page.locator('[data-family=tools] .trends-legend-row').evaluateAll(nodes => nodes.map(node => ({
        id: node.querySelector("input").dataset.series,
        color: node.querySelector("svg line").getAttribute("stroke"),
    })).sort((a, b) => a.id.localeCompare(b.id)));
    const initial = await identities();
    assert.equal(initial.length, 12);
    assert.equal(new Set(initial.map(row => row.color)).size, 12);
    await page.getByRole("checkbox", { name: "Show retrieve", exact: true }).uncheck();
    assert.deepEqual(await identities(), initial);
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await selectActivityOption(page, "trendsPromptauthors", "agent");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    assert.deepEqual(await identities(), initial);
    await selectMode(page, "count"); await chooseTheme(page, "dark"); await settle(page);
    assert.deepEqual(await identities(), initial);
    const fills = await page.locator("#trendsPlot-tools [data-trend-bar]").evaluateAll(nodes => nodes.map(node => node.getAttribute("fill")));
    assert.ok(fills.length && fills.every(fill => !fill.startsWith("url(")), "Call bars retain plain solid fills");
    await capture(page, "twelve-series");
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByRole("checkbox", { name: "Show retrieve", exact: true })).not.toBeChecked();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await selectActivityOption(page, "trendsPromptauthors", "agent");
    await selectActivityOption(page, "trendsTool", "workiq-get_schema");
    await selectActivityOption(page, "trendsService", "Files");
    let response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    const empty = await (await response).json();
    assert.equal(empty.totals.calls, 0);
    await expect(page.locator(".trends-panel:visible .trends-no-activity").first()).toContainText("No matching calls");
    await expect(page.locator('[data-family=tools]')).toHaveAttribute("data-maximized", "true");
    await page.getByRole("button", { name: "3 filters applied", exact: true }).click();
    await selectActivityOption(page, "trendsPromptauthors", "");
    await selectActivityOption(page, "trendsService", "Discovery");
    response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    const preparation = await (await response).json();
    assert.ok(preparation.totals.calls > 0);
    assert.equal(preparation.totals.preparationCalls, preparation.totals.calls);
    assert.equal(preparation.totals.missingServices, 0);
    await expect(page.locator(".trends-restrictions")).toContainText("Discovery / preparation");
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    // currentRecords() is anchored to today, so the custom ranges must be too.
    const day = offset => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
    for (const [from, to, count] of [[14, 8, 7], [1, 0, 2], [0, 0, 1]]) {
        await dates(page, day(from), day(to)); await settle(page); await assertDailyAxes(page, count);
    }
});

test("shared main headings keep the same focus node, use navigation icons and leave Settings undecorated", { timeout: 45000 }, async t => {
    const { page } = await setupIndex(t, false, { records: currentRecords(), motion: "no-preference" });
    await page.evaluate(() => window.originalPageHeading = document.getElementById("pageTitle"));
    for (const [destination, label] of [["analyze", "Analyze"], ["trends", "Trends"], ["reports", "Reports"], ["compare", "Compare"], ["settings", "Settings"]]) {
        await navigateMain(page, destination); await settle(page);
        await expect(page.locator("#pageTitle")).toHaveText(label);
        if (destination !== "settings") {
            const glyph = page.locator("#pageTitle svg");
            await expect(glyph).toHaveAttribute("data-icon-role", `navigation-${destination}`);
            await expect(glyph).toHaveAttribute("aria-hidden", "true");
            await expect(glyph).not.toHaveAttribute("title");
        } else await expect(page.locator("#pageTitle svg")).toHaveCount(0);
        assert.equal(await page.evaluate(() => window.originalPageHeading === document.getElementById("pageTitle")), true);
    }
});

test("Trends charts use ordinary solid lines and solid activity bars rather than a symbol code", { timeout: 30000 }, async t => {
    const { page } = await setupIndex(t, false, { records: currentRecords({ many: true }), viewport: { width: 2560, height: 1200 } });
    await expect(page.locator("#trendsPlot-rhythm [data-trend-bar]").first()).toBeVisible();
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Tool usage" }).click();
    await page.getByRole("button", { name: "Lines", exact: true }).click();
    await openAllCharts(page);
    await settle(page);
    const line = page.locator("#trendsPlot-tools line[data-series]").first();
    assert.ok(await line.evaluate(node => node.getTotalLength() > 0 && getComputedStyle(node).stroke !== "none"),
        "A painted line segment is present (horizontal SVG lines have a zero-height bounding box)");
    const marks = await page.locator(".trends-plot svg").evaluateAll(nodes => ({
        dashed: nodes.flatMap(svg => [...svg.querySelectorAll("line[data-series]")]).filter(line => {
            const dash = line.getAttribute("stroke-dasharray"); return dash && dash !== "none";
        }).length,
        shapes: nodes.flatMap(svg => [...svg.querySelectorAll("[data-series-marker]")]).length,
        hatch: nodes.flatMap(svg => [...svg.querySelectorAll("rect[data-trend-bar]")]).some(rect => rect.getAttribute("fill")?.startsWith("url(")),
    }));
    assert.deepEqual(marks, { dashed: 0, shapes: 0, hatch: false });
});

test("Trends says plainly when a saved chat couldn't be read, with where to see which and why", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), roster: [
        { sessionId: "older-chat-outside-selected-members", eligible: true, error: "PRIVATE_RETAINED_ERROR", errorCode: "EACCES",
            lastAttemptAt: "2025-01-01T12:00:00Z" },
    ] });
    const qualification = page.locator(".trends-qualification");
    await expect(page.locator('[data-family=models] .trends-limits')).toContainText("interactions with a verified model");
    await expect(qualification).toHaveText("WIRE couldn’t read 1 saved chat at all, so any activity in it is missing here. See which chats and why.");
    await expect(qualification.getByRole("link", { name: "See which chats and why" })).toHaveAttribute("href", "/collection-status?setting=issues");
    await expect(page.locator("#trendsView")).not.toContainText("PRIVATE_RETAINED_ERROR");
    await capture(page, "responsive-history");
    const data = await dates(page, "2026-03-01", "2026-03-02");
    assert.equal(data.coverage.historyNote.unreadableChats, 1);
    assert.equal(Object.hasOwn(data.coverage, "historySummary"), false);
    await expect(page.locator(".trends-panel:visible .trends-no-activity").first()).toContainText("No matching calls");
    await qualification.getByRole("link").click();
    await expect(page).toHaveURL(/\/collection-status\?setting=issues$/);
});

test("wide populated Trends stays readable through resizing, zoom, chart sizing and filtering", { timeout: 60000 }, async t => {
    const { page, reads } = await setupAllCharts(t, false, { records: currentRecords({ many: true, emptyToday: true }),
        viewport: { width: 3440, height: 1440 }, motion: "no-preference", scale: 2, direct: true });
    const geometry = async () => {
        await settle(page);
        const layout = await page.evaluate(() => {
            const view = document.getElementById("trendsView").getBoundingClientRect();
            const main = document.getElementById("main"), bounds = main.getBoundingClientRect(), style = getComputedStyle(main);
            const zoom = Number(getComputedStyle(document.documentElement).zoom);
            return { width: innerWidth, dpr: devicePixelRatio, zoom, view: { left: view.left, right: view.right },
                expected: { left: bounds.left + parseFloat(style.paddingLeft) * zoom, right: bounds.right - parseFloat(style.paddingRight) * zoom },
                overflow: document.documentElement.scrollWidth > innerWidth };
        });

        assert.ok(Math.abs(layout.view.left - layout.expected.left) < 2 && Math.abs(layout.view.right - layout.expected.right) < 2,
            `Whole workspace at actual CSS viewport: ${JSON.stringify(layout)}`);
        const panel = await openDatePicker(page, "trends");
        await expect(panel.getByRole("button", { name: "Custom dates", exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        assert.equal(layout.overflow, false);
        const values = await page.locator('[data-family=tools] .trends-legend-value').allTextContents();
        assert.ok(values.every((value, index) => !index || parseFloat(values[index - 1]) >= parseFloat(value)),
            "The period breakdown is ranked by the measure people are reading");
        await assertDailyAxes(page, 7, layout.zoom);
        return layout;
    };
    for (const [width, theme] of [[3440, "light"], [2560, "light"], [1920, "dark"], [3440, "dark"]]) {
        await page.setViewportSize({ width, height: 1440 }); await chooseTheme(page, theme);
        await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
        await geometry();
        const samples = await page.locator('[data-family=tools] .trends-legend-row svg line').evaluateAll(nodes => nodes.map(node => ({
            ink: getComputedStyle(node).stroke, paper: getComputedStyle(node.closest(".trends-panel")).backgroundColor,
        })));
        assert.equal(samples.length, 12);
        for (const sample of samples) assert.ok(contrast(sample.ink, sample.paper) >= 3, `${theme}: ${JSON.stringify(sample)}`);
        await capture(page, `responsive-${width}-${theme}`);
    }
    await navigateMain(page, "analyze"); await settle(page); await page.evaluate(() => scrollTo(0, 0));
    await capture(page, "responsive-analyze-reference");
    await navigateMain(page, "trends"); await settle(page);
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click(); await settle(page);
    await pointerMark(page);
    await page.setViewportSize({ width: 2560, height: 1200 }); await settle(page);
    await expect(page.locator("#trendsTooltip")).toBeHidden();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await selectActivityOption(page, "trendsPromptauthors", "agent");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator('[data-family=tools]')).toHaveAttribute("data-maximized", "true");
    const readsBefore = reads.length;
    await page.getByRole("checkbox", { name: "Show fetch", exact: true }).uncheck();
    assert.equal(reads.length, readsBefore);
    await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Show fetch", exact: true })).not.toBeChecked();
    await expect(page.locator(".trends-restrictions")).toContainText("Agent prompts");
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    for (const zoom of [.8, 1.25]) {
        await page.evaluate(value => document.documentElement.style.zoom = String(value), zoom);
        await geometry();
        await capture(page, `responsive-css-zoom-${zoom}`);
    }
    await page.evaluate(() => document.documentElement.style.zoom = "");
    await page.setViewportSize({ width: 440, height: 1000 }); await geometry();
    await capture(page, "responsive-narrow");
    await page.evaluate(() => document.documentElement.style.fontSize = "200%"); await settle(page);
    await assertDailyAxes(page, 7, 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const toolLabels = await page.locator('[data-family=tools] .trends-series-label').evaluateAll(nodes => nodes.map(node => ({
        height: node.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(node).lineHeight), text: node.textContent,
    })));
    await capture(page, "responsive-enlarged");
    assert.ok(toolLabels.every(label => label.height <= label.lineHeight * 2 + 1),
        `Enlarged tool names must not collapse into vertical letters: ${JSON.stringify(toolLabels)}`);
});

test("every overview chart exposes its measures without redundant subheaders", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), viewport: { width: 1920, height: 1080 } });
    await settle(page);
    await expect(page.locator(".trends-modes:visible")).toHaveCount(8);
    await expect(page.locator('[data-family=usage] .trends-modes')).toBeHidden();
    await expect(page.locator(".trends-unit:visible")).toHaveCount(0);
    await expect(page.locator('[data-family=rhythm] h2')).toHaveText("Tool calls");
    await expect(page.locator(".trends-plot svg:visible")).toHaveCount(9);
});

test("author names stay whole in overview and maximized reading without a vertical label column", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), viewport: { width: 3440, height: 1440 } });
    const check = async state => {
        await settle(page);
        const labels = await page.locator('[data-family=authors] .trends-series-label').evaluateAll(nodes => nodes.map(node => ({
            text: node.textContent, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
            lineHeight: parseFloat(getComputedStyle(node).lineHeight), clipped: node.scrollWidth > node.clientWidth + 1,
        })));
        assert.ok(labels.every(label => label.height <= label.lineHeight + 1 && !label.clipped),
            `${state} author labels must be complete single lines: ${JSON.stringify(labels)}`);
    };
    await page.getByRole("button", { name: "Maximize Prompt authors", exact: true }).click();
    await capture(page, "authors-maximized-repro");
    await check("maximized");
    await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
    await check("overview");
});

test("all nine full-width widgets retain readable labels and measures across sizing and orientation", { timeout: 90000 }, async t => {
    const { page, reads } = await setupAllCharts(t, false, { records: currentRecords({ many: true, emptyToday: true }),
        viewport: { width: 3440, height: 1440 }, motion: "no-preference", direct: true });
    await openDatePicker(page, "trends", "Last 30 days");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    const readCount = reads.length;
    const measure = async (panel, state) => {
        await settle(page);
        const layout = await panel.evaluate(node => {
            const box = node.getBoundingClientRect(), workspace = document.getElementById("trendsView").getBoundingClientRect();
            const plot = node.querySelector(".trends-plot");
            return { family: node.dataset.family, width: box.width, available: workspace.width,
                plotOverflowY: plot.scrollHeight - plot.clientHeight,
                plotWidth: plot.clientWidth, bodyWidth: node.querySelector(".trends-chart-body").clientWidth,
                labels: [...node.querySelectorAll(".trends-series-label")].map(label => ({
                    text: label.textContent, height: label.getBoundingClientRect().height,
                    line: parseFloat(getComputedStyle(label).lineHeight), clipped: label.scrollWidth > label.clientWidth + 1,
                })),
                values: [...node.querySelectorAll(".trends-legend-value")].map(label => ({
                    text: label.textContent, height: label.getBoundingClientRect().height,
                    line: parseFloat(getComputedStyle(label).lineHeight), clipped: label.scrollWidth > label.clientWidth + 1,
                })) };
        });
        assert.ok(Math.abs(layout.width - layout.available) < 2, state + " uses the full width");
        assert.ok(layout.plotOverflowY <= 1, `${state}/${layout.family}: unintended vertical chart scroll ${layout.plotOverflowY}px`);
        if (["rhythm", "problems"].includes(layout.family))
            assert.equal(layout.plotWidth, layout.bodyWidth, `${state}: a chart without a legend must not reserve an empty summary column`);
        assert.ok(layout.labels.every(label => !label.clipped && label.height <= label.line *
            (["authors", "services"].includes(layout.family) ? 1 : 2) + 1), `${state}: cramped label ${JSON.stringify(layout)}`);
        assert.ok(layout.values.every(label => !label.clipped && label.height <= label.line + 1), `${state}: cramped value ${JSON.stringify(layout)}`);
        await expect(panel.locator(".trends-modes")).toBeVisible();
        await expect(panel.locator("[data-date-tick]")).toHaveCount(30);
    };
    const captureWidget = async (panel, name) => {
        if (!process.env.WIRE_TRENDS_PROOFS) return;
        await panel.evaluate(node => window.scrollTo({ top: scrollY + node.getBoundingClientRect().top -
            document.querySelector(".app-header").getBoundingClientRect().bottom - 12, behavior: "instant" }));
        await settle(page);
        await page.screenshot({ path: path.join(process.env.WIRE_TRENDS_PROOFS, `widgets-${name}.png`) });
        if (name === "enlarged-authors-maximized") await panel.locator(".trends-summary").screenshot({
            path: path.join(process.env.WIRE_TRENDS_PROOFS, "widgets-enlarged-authors-legend.png"),
        });
    };
    for (const [orientation, viewport, theme, scale] of [
        ["landscape", { width: 3440, height: 1440 }, "light", 1],
        ["portrait", { width: 1080, height: 1920 }, "dark", 1],
        ["enlarged", { width: 440, height: 1000 }, "light", 2],
    ]) {
        await page.setViewportSize(viewport); await chooseTheme(page, theme);
        await page.evaluate(value => document.documentElement.style.fontSize = `${value * 100}%`, scale);
        await settle(page);
        await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
        for (const id of ["tools", "authors", "rhythm", "services", "problems", "models", "timing"]) {
            const panel = page.locator(`.trends-panel[data-family="${id}"]`);
            await measure(panel, `${orientation}/overview`);
            const modes = await panel.locator("[data-trend-mode]").evaluateAll(nodes => nodes.map(node => node.dataset.trendMode));
            const selected = modes.at(-1);
            await panel.locator(`[data-trend-mode="${selected}"]`).click();
            await expect(panel.locator(`[data-trend-mode="${selected}"]`)).toHaveAttribute("aria-pressed", "true");
            await captureWidget(panel, `${orientation}-${id}-overview`);
            await panel.locator('.trends-sizing button[aria-label^="Maximize "]').click();
            await measure(panel, `${orientation}/maximized`);
            await captureWidget(panel, `${orientation}-${id}-maximized`);
            await panel.locator(`[data-trend-mode="${modes[0]}"]`).click();
            await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
            await measure(panel, `${orientation}/restored`);
            await expect(panel.locator(`[data-trend-mode="${modes[0]}"]`)).toHaveAttribute("aria-pressed", "true");
            await panel.locator(".trends-sizing button").last().click();
            await expect(panel.locator(".trends-content")).toBeHidden();
            await panel.locator(".trends-sizing button").last().click();
            await measure(panel, `${orientation}/expanded`);
        }
        await assertDailyAxes(page, 30, scale);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    assert.equal(reads.length, readCount, "Overview measure, sizing and orientation changes do not request new populations");
});

test("sizing glyphs are centered in separated hover targets", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), viewport: { width: 1440, height: 1000 } });
    await page.getByRole("button", { name: "Collapse all", exact: true }).click(); await settle(page);
    for (const [theme, width, scale] of [["light", 1440, 1], ["dark", 1080, 1], ["light", 440, 2]]) {
        await chooseTheme(page, theme); await page.setViewportSize({ width, height: width === 1080 ? 1920 : 1000 });
        await page.evaluate(scale => document.documentElement.style.fontSize = `${scale * 100}%`, scale);
        await settle(page);
        const heights = await page.locator(".trends-panel").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
        assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `${theme}/${width}: collapsed rows keep the same height`);
        for (const id of ["tools", "authors", "rhythm", "services", "problems", "models", "timing"]) {
            const panel = page.locator(`[data-family="${id}"]`);
            const controls = panel.locator(".trends-sizing button:not(.chart-download)");
            for (const [index, control] of (await controls.all()).entries()) {
                await control.hover();
                const box = await control.evaluate(node => {
                    const target = node.getBoundingClientRect(), glyph = node.querySelector("svg").getBoundingClientRect();
                    return { dx: glyph.x + glyph.width / 2 - target.x - target.width / 2,
                        dy: glyph.y + glyph.height / 2 - target.y - target.height / 2,
                        width: target.width, height: target.height };
                });
                assert.ok(Math.abs(box.dx) < 1 && Math.abs(box.dy) < 1, `${id}: glyph is off-center ${JSON.stringify(box)}`);
                assert.ok(box.width >= 44 && box.height >= 44);
                if (process.env.WIRE_TRENDS_PROOFS) {
                    await mkdir(process.env.WIRE_TRENDS_PROOFS, { recursive: true });
                    await panel.screenshot({ path: path.join(process.env.WIRE_TRENDS_PROOFS, `collapse-hover-${theme}-${width}-${id}-${index}.png`) });
                    if (id === "authors") await panel.locator(".trends-sizing").screenshot({
                        path: path.join(process.env.WIRE_TRENDS_PROOFS, `collapse-controls-${theme}-${width}-${index}.png`),
                    });
                }
            }
            const gap = await controls.evaluateAll(nodes => nodes[1].getBoundingClientRect().left - nodes[0].getBoundingClientRect().right);
            assert.ok(gap >= 8, `${id}: adjacent hover targets need a clear gap, got ${gap}`);
        }
        await page.mouse.move(0, 0);
        await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
        await settle(page);
        await capture(page, `collapsed-rows-${theme}-${width}`);
    }
});

test("the entire collapsed row expands and the expanded header collapses without hijacking controls", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), viewport: { width: 1920, height: 1080 } });
    await page.getByRole("button", { name: "Collapse all", exact: true }).click();
    const panel = page.locator('[data-family=services]');
    await panel.click({ position: { x: 600, y: 20 } });
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(panel.locator(".trends-content")).toBeVisible();
    await panel.locator('[data-trend-mode=count]').click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await panel.locator(".trends-heading").click({ position: { x: 600, y: 20 } });
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await panel.getByRole("button", { name: "Expand Services", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(panel.locator('[data-trend-mode=count]')).toHaveAttribute("aria-pressed", "true");
    await panel.locator(".trends-sizing button").last().locator("svg").click();
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await panel.locator(".trends-sizing button").last().locator("svg").click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
});

test("Trends controls open each chart's selected calls across preset and custom ranges", { timeout: 180000 }, async t => {
    const records = currentRecords({ many: true, emptyToday: true });
    const { page, reads } = await setupAllCharts(t, false, { records,
        viewport: { width: 1920, height: 1080 }, motion: "no-preference", direct: true });
    const waitRead = () => page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    for (const [period, theme, ids] of [
        ["7", "light", ["tools", "rhythm"]], ["14", "dark", ["authors", "services"]],
        ["30", "light", ["models", "timing"]], ["custom", "dark", ["problems", "tools"]],
    ]) {
        await chooseTheme(page, theme);
        let data;
        if (period === "custom") {
            const day = offset => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
            data = await dates(page, day(10), day(2));
        } else {
            const response = waitRead();
            await openDatePicker(page, "trends", `Last ${period} days`);
            data = await (await response).json();
        }
        await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
        const readCount = reads.length;
        const datesPanel = await openDatePicker(page, "trends", "Custom dates");
        await datesPanel.getByRole("button", { name: "Cancel", exact: true }).click();
        assert.equal(reads.length, readCount, "Cancel dates preserves the accepted period");
        await page.getByRole("button", { name: "Collapse all", exact: true }).click();
        await expect(page.locator(".trends-content:visible")).toHaveCount(0);
        for (const id of ids) {
            const panel = page.locator(`.trends-panel[data-family="${id}"]`);
            await panel.click({ position: { x: 200, y: 8 } });
            await expect(panel).toHaveAttribute("data-collapsed", "false");
            const originalMode = await panel.locator('[data-trend-mode][aria-pressed=true]').getAttribute("data-trend-mode");
            for (const control of await panel.locator("[data-trend-mode]").all()) {
                await control.click();
                await expect(control).toHaveAttribute("aria-pressed", "true");
                await expect(panel).toHaveAttribute("data-collapsed", "false");
                await expect(page.locator("#trendsTooltip")).toBeHidden();
            }
            await panel.locator(`[data-trend-mode="${originalMode}"]`).click();
            for (const control of await panel.getByRole("checkbox").all()) {
                const row = control.locator("xpath=../.."), value = await row.locator(".trends-legend-value").textContent();
                await control.uncheck(); await expect(control).not.toBeChecked();
                await expect(row.locator(".trends-legend-value")).toHaveText(value);
                await control.check(); await expect(control).toBeChecked();
            }
            const controls = panel.locator(".trends-sizing button:not(.chart-download)");
            const overviewPlot = panel.locator(".trends-plot");
            await overviewPlot.scrollIntoViewIfNeeded(); await settle(page);
            const overviewMarks = overviewPlot.locator("[data-trend-mark]");
            const overviewIndex = await overviewMarks.evaluateAll(nodes => nodes.findIndex(node =>
                !/unavailable|, 0(?:%| |$)/i.test(node.getAttribute("aria-label"))));
            assert.ok(overviewIndex >= 0, `${period}/${id}: expected a selectable point with recorded activity`);
            const overviewMark = overviewMarks.nth(overviewIndex);
            await overviewMark.scrollIntoViewIfNeeded(); await settle(page);
            const pointBox = await overviewMark.boundingBox();
            const geometry = () => page.locator(".trends-panel").evaluateAll(nodes => ({
                scroll: scrollY, panels: nodes.map(node => {
                    const box = node.getBoundingClientRect();
                    return { id: node.dataset.family, max: node.dataset.maximized, x: box.x, y: box.y, width: box.width, height: box.height,
                        plotScroll: node.querySelector(".trends-plot").scrollLeft };
                }),
            }));
            const beforeSelection = await geometry();
            await page.mouse.click(pointBox.x + pointBox.width / 2, pointBox.y + pointBox.height / 2);
            await settle(page);
            assert.deepEqual(await geometry(), beforeSelection, `${period}/${id}: clicking the chart must not resize or navigate`);
            await expect(overviewPlot.locator('[data-trend-mark][aria-pressed=true]')).toHaveCount(1);
            await capture(page, `point-selection-${period}-${id}`);
            await controls.first().hover();
            await controls.first().click();
            await expect(panel).toHaveAttribute("data-maximized", "true");
            await settle(page);
            const marks = panel.locator(".trends-plot [data-trend-mark]");
            const index = await marks.evaluateAll(nodes => nodes.findIndex(node =>
                !/unavailable|, 0(?:%| |$)/i.test(node.getAttribute("aria-label"))));
            assert.ok(index >= 0, `${period}/${id}: fixture needs an actual supported point`);
            const mark = marks.nth(index);
            await mark.focus(); await expect(page.locator("#trendsTooltip")).toBeVisible();
            const label = await mark.getAttribute("aria-label"), series = await mark.getAttribute("data-series");
            const date = new Date(label.split(":")[0].replace(/^Today · /, "")).toISOString().slice(0, 10);
            await page.keyboard.press("Enter");
            const expected = data.days.find(day => day.date === date).values[id].find(value => value.id === (id === "timing" ? "timing" : series));
            await page.getByRole("button", { name: "View evidence", exact: true }).click();
            const actual = await evidenceCallIds(page, records);
            assert.deepEqual(actual.sort(), [...expected.rowIds].sort(), `${period}/${id}: exact selected calls`);
            await page.locator(".trends-evidence-row a").first().click();
            await expect(page.locator("#requestContent")).toContainText("Cedar");
            await page.getByRole("button", { name: "Close interaction", exact: true }).click();
            await expect(panel).toHaveAttribute("data-maximized", "true");
            await page.getByRole("button", { name: "View numbers", exact: true }).click();
            await expect(page.locator(".trends-exact tr")).toHaveCount(data.days.length + 1);
            await page.getByRole("button", { name: "Hide numbers", exact: true }).click();
            await page.getByRole("button", { name: "Chart guide", exact: true }).click();
            await expect(page.locator(".trends-guide")).toContainText(await panel.locator("h2").textContent());
            await page.goBack();
            await page.getByRole("button", { name: "Filters", exact: true }).click();
            await selectActivityOption(page, "trendsPromptauthors", "agent");
            await page.getByRole("button", { name: "Cancel", exact: true }).click();
            await controls.first().hover(); await controls.first().click();
            await expect(panel).toHaveAttribute("data-maximized", "false");
            await panel.locator("h2").click();
            await expect(panel).toHaveAttribute("data-collapsed", "true");
            await controls.last().focus(); await page.keyboard.press("Enter");
            await expect(panel).toHaveAttribute("data-collapsed", "false");
            await page.keyboard.press("Space");
            await expect(panel).toHaveAttribute("data-collapsed", "true");
            const collapsedText = await panel.innerText();
            assert.equal(collapsedText.trim().replace(/\s+/g, " "), (await panel.locator(".trends-title-group").innerText()).trim().replace(/\s+/g, " "));
        }
        assert.equal(reads.length, readCount, `${period}: chart controls must not change the population`);
        await capture(page, `all-controls-${period}-collapsed`);
        await page.getByRole("button", { name: "Expand all", exact: true }).click();
        await expect(page.locator(".trends-content:visible")).toHaveCount(9);
        await page.getByRole("button", { name: "Filters", exact: true }).click();
        await selectActivityOption(page, "trendsPromptauthors", "agent");
        let response = waitRead();
        await page.getByRole("button", { name: "Apply filters", exact: true }).click();
        const filtered = await (await response).json();
        assert.ok(filtered.totals.calls > 0 && filtered.totals.calls < data.totals.calls);
        response = waitRead();
        await page.getByRole("button", { name: "Clear filters", exact: true }).click();
        assert.deepEqual((await (await response).json()).totals, data.totals);
        await expect(page.locator(".trends-restrictions")).toBeHidden();
    }
});

test("a chat whose history file is gone, outside these numbers, doesn't become a Trends warning", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), roster: [
        { sessionId: "missing", eligible: true, error: "PRIVATE_MISSING", errorCode: "ENOENT" },
    ] });
    await expect(page.locator('[data-family=models] .trends-limits')).toContainText("interactions with a verified model");
    await expect(page.locator(".trends-qualification")).toBeHidden();
    await expect(page.locator("#trendsView")).not.toContainText("Saved-chat history gaps");
    await expect(page.locator("#trendsView")).not.toContainText("PRIVATE_");
});

test("Custom dates is visibly named and every widget names its applied range", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords(), viewport: { width: 1920, height: 1080 } });
    await expect(page.locator("#trendsPeriod")).toHaveAccessibleName(/^Dates: .+/);
    const panel = await openDatePicker(page, "trends");
    await expect(panel.getByRole("button", { name: "Custom dates", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    const expectRange = async text => {
        await expect(page.locator(".trends-period-label")).toHaveCount(9);
        for (const label of await page.locator(".trends-period-label").all()) await expect(label).toHaveText(text);
    };
    for (const period of ["7", "14", "30"]) {
        const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
        await openDatePicker(page, "trends", `Last ${period} days`);
        const value = await (await response).json();
        const first = new Date(value.from + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
        await expectRange(`(${first} – Today)`);
    }
    const data = await dates(page, "2026-10-28", "2026-11-04");
    await expectRange("(Oct 28–Nov 4, 2026)");
    assert.equal(data.from, "2026-10-28");
    assert.equal(data.to, "2026-11-04");
    await capture(page, "dates-overview");
    await page.getByRole("button", { name: "Collapse all", exact: true }).click();
    await expect(page.locator(".trends-period-label:visible")).toHaveCount(9);
    await capture(page, "dates-collapsed");
    await page.getByRole("button", { name: "Maximize Services", exact: true }).click();
    await expect(page.locator('[data-family=services] .trends-period-label')).toHaveText("(Oct 28–Nov 4, 2026)");
    await capture(page, "dates-maximized");
    for (const [from, to, text] of [
        ["2025-12-29", "2026-01-03", "(Dec 29, 2025–Jan 3, 2026)"],
        ["2026-11-04", "2026-11-04", "(Nov 4, 2026)"],
    ]) {
        await dates(page, from, to); await expectRange(text);
    }
});

test("widget dates retain the accepted range during drafts, pending reads and failed reads, and clear on withdrawal", { timeout: 45000 }, async t => {
    const { page } = await setupAllCharts(t, true, { records: currentRecords() });
    await dates(page, "2026-10-28", "2026-11-04");
    const accepted = await page.locator(".trends-period-label").allTextContents();
    await openDatePicker(page, "trends", "Custom dates");
    await page.getByLabel("Trends from", { exact: true }).fill("2026-01-01");
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), accepted);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), accepted);
    await page.evaluate(() => window.trendsBoundary.hold());
    const editor = await openDatePicker(page, "trends", "Custom dates");
    await editor.getByLabel("Trends from", { exact: true }).fill("2026-01-01");
    await editor.getByRole("button", { name: "Last 14 days", exact: true }).click();
    await page.waitForFunction(() => typeof window.trendsBoundary.release === "function");
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), accepted);
    await page.evaluate(() => window.trendsBoundary.release());
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    const applied = await page.locator(".trends-period-label").allTextContents();
    assert.notDeepEqual(applied, accepted);
    assert.equal(new Set(applied).size, 1);
    await page.route("**/api/trends", route => route.fulfill({ status: 503, contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic stored-read failure" }) }));
    await openDatePicker(page, "trends", "Last 30 days");
    await expect(page.locator("#trendsView .trends-read-feedback .notice")).toBeVisible();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    assert.deepEqual(await page.locator(".trends-period-label").allTextContents(), applied);
    const cleared = await page.evaluate(() => {
        const text = document.querySelector(".trends-period-label").firstChild;
        window.trendsBoundary.withdraw();
        return { held: text.data, labels: [...document.querySelectorAll(".trends-period-label")].map(node => node.textContent) };
    });
    assert.deepEqual(cleared, { held: "", labels: accepted.map(() => "") });
});

test("clicking an overview data point never maximizes or moves the workspace", { timeout: 30000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords(), viewport: { width: 1440, height: 1000 } });
    await dates(page, "2026-08-01", "2026-08-01");
    const plot = page.locator("#trendsPlot-tools");
    await plot.scrollIntoViewIfNeeded(); await settle(page);
    const mark = plot.locator('[data-series="workiq-retrieve"][data-trend-mark]');
    const box = await mark.boundingBox();
    const geometry = () => page.locator(".trends-panel").evaluateAll(nodes => ({
        scroll: scrollY, panels: nodes.map(node => {
            const box = node.getBoundingClientRect();
            return { id: node.dataset.family, max: node.dataset.maximized, x: box.x, y: box.y, width: box.width, height: box.height,
                plotScroll: node.querySelector(".trends-plot").scrollLeft };
        }),
    }));
    const before = await geometry();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator("#trendsTooltip")).toBeVisible();
    await capture(page, "point-click-before");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await settle(page);
    await capture(page, "point-click-after");
    assert.deepEqual(await geometry(), before, "Point selection must not change card sizes, sibling visibility or page position");
    await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
    await expect(page.locator(".trends-detail-bar")).toBeHidden();
    await expect(mark).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(8, 8);
    await expect(plot.locator(".trends-mark-selection > *")).toHaveCount(1);
    const blank = await plot.boundingBox();
    await page.mouse.click(blank.x + 3, blank.y + 3); await settle(page);
    assert.deepEqual(await geometry(), before, "Blank plot space cannot resize the workspace either");
    await expect(mark).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    await expect(page.locator(".trends-inspection-heading")).toContainText("retrieve · Calls");
    await expectEvidence(page, [4]);
});

test("touch and keyboard select every chart in place and preserve its point through explicit sizing", { timeout: 60000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: measureRecords(), viewport: { width: 1080, height: 1920 }, touch: true });
    await dates(page, "2026-08-01", "2026-08-01"); await chooseTheme(page, "dark");
    for (const id of ["tools", "authors", "rhythm", "services", "problems", "models", "timing"]) {
        const panel = page.locator(`.trends-panel[data-family="${id}"]`), plot = panel.locator(".trends-plot");
        await plot.scrollIntoViewIfNeeded(); await settle(page);
        const mark = plot.locator("[data-trend-mark]").first();
        const box = await mark.boundingBox();
        const geometry = () => panel.evaluate(node => {
            const box = node.getBoundingClientRect();
            return { scroll: scrollY, x: box.x, y: box.y, width: box.width, height: box.height };
        });
        const beforeTouch = await geometry();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); await settle(page);
        assert.deepEqual(await geometry(), beforeTouch, `${id}: touch must not resize or scroll the workspace`);
        await expect(panel).toHaveAttribute("data-maximized", "false");
        await mark.focus(); await expect(page.locator("#trendsTooltip")).toBeVisible();
        const beforeKeyboard = await geometry();
        await page.keyboard.press("Enter"); await settle(page);
        assert.deepEqual(await geometry(), beforeKeyboard, `${id}: Enter must not resize or scroll the workspace`);
        await expect(mark).toHaveAttribute("aria-pressed", "true");
        await page.keyboard.press("Space");
        await expect(mark).toHaveAttribute("aria-pressed", "true");
        const selectedLabel = await mark.getAttribute("aria-label");
        await page.mouse.move(8, 8);
        await expect(plot.locator(".trends-mark-selection > *")).toHaveCount(1);
        await panel.locator('.trends-sizing button[aria-label^="Maximize "]').click();
        await expect(panel).toHaveAttribute("data-maximized", "true");
        await expect(plot.locator('[data-trend-mark][aria-pressed=true]')).toHaveAttribute("aria-label", selectedLabel);
        await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
        await expect(plot.locator('[data-trend-mark][aria-pressed=true]')).toHaveAttribute("aria-label", selectedLabel);
    }
});

async function measureSidebarMotion(page, { keyboard = false, reverse = false } = {}) {
    const button = page.locator("#navigationCollapse");
    if (keyboard) await button.focus();
    else await button.hover();
    await page.evaluate(reverse => {
        const sidebar = document.getElementById("sidebar"), plots = [...document.querySelectorAll(".trends-plot")];
        const avatar = document.querySelector("#wireAccountTrigger img");
        const result = { frames: [], longTasks: [], plotRebuilds: 0, started: null, ended: null, inputTimes: [] };
        window.sidebarPerformance = result;
        const observer = new MutationObserver(entries => {
            for (const entry of entries) if (plots.includes(entry.target))
                result.plotRebuilds += [...entry.addedNodes].filter(node => node.nodeName.toLowerCase() === "svg").length;
        });
        plots.forEach(plot => observer.observe(plot, { childList: true }));
        const tasks = new PerformanceObserver(list => result.longTasks.push(...list.getEntries().map(entry => ({
            start: entry.startTime, duration: entry.duration,
        }))));
        tasks.observe({ type: "longtask" });
        const trigger = document.getElementById("navigationCollapse");
        // The reversal activates the same toggle 110ms into the visible motion. It is dispatched here, on
        // the page's own frame clock, because a second harness input can arrive hundreds of ms late on a
        // loaded host, after the first motion has already finished.
        let reversalDue = reverse, motionStarted = null;
        const click = () => {
            const now = performance.now();
            result.inputTimes.push(now);
            if (result.started !== null) return;
            result.started = now;
            const initialWidth = sidebar.getBoundingClientRect().width;
            const sample = () => {
                const at = performance.now(), width = sidebar.getBoundingClientRect().width;
                if (motionStarted === null && Math.abs(width - initialWidth) > .5) motionStarted = at;
                if (reversalDue && motionStarted !== null && at - motionStarted >= 110) { reversalDue = false; trigger.click(); }
                const animations = sidebar.getAnimations({ subtree: true }).filter(animation => animation.playState === "running");
                result.frames.push({ at, width, avatarSame: avatar === document.querySelector("#wireAccountTrigger img") && (!avatar || avatar.isConnected),
                    animations: animations.length, durations: animations.filter(animation => animation.effect.target === sidebar)
                        .map(animation => animation.effect.getTiming().duration) });
                if (at - result.started < 1000) requestAnimationFrame(sample);
                else {
                    observer.disconnect(); tasks.disconnect(); trigger.removeEventListener("click", click, true);
                    result.ended = at;
                }
            };
            result.frames.push({ at: now, width: sidebar.getBoundingClientRect().width, animations: 0 });
            requestAnimationFrame(sample);
        };
        trigger.addEventListener("click", click, true);
        // Bubbles to the window after the page's own click handling: the toggle's synchronous work, apart from frame scheduling.
        window.addEventListener("click", () => { result.handled ??= performance.now(); }, { once: true });
    }, reverse);
    if (keyboard) await page.keyboard.press("Enter");
    else {
        const box = await button.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await page.waitForFunction(() => window.sidebarPerformance.ended !== null);
    return page.evaluate(() => {
        const result = window.sidebarPerformance, frames = result.frames, first = frames[0], last = frames.at(-1);
        const changed = frames.find(frame => Math.abs(frame.width - first.width) > .5);
        const reached = frames.findLastIndex(frame => Math.abs(frame.width - last.width) > .5);
        const gaps = frames.slice(1).map((frame, index) => frame.at - frames[index].at);
        return {
            firstMotionMs: changed ? changed.at - first.at : null,
            handlerMs: result.handled == null ? null : result.handled - first.at, firstMotionFrame: changed ? frames.indexOf(changed) : null,
            completionMs: reached >= 0 ? frames[Math.min(reached + 1, frames.length - 1)].at - first.at : 0,
            maxFrameGapMs: Math.max(...gaps), framesOver50ms: gaps.filter(gap => gap > 50).length,
            longTaskCount: result.longTasks.length, longTaskMs: result.longTasks.reduce((sum, task) => sum + task.duration, 0),
            plotRebuilds: result.plotRebuilds,
            intermediateFrames: frames.filter(frame => frame.width > Math.min(...frames.map(frame => frame.width)) + 1
                && frame.width < Math.max(...frames.map(frame => frame.width)) - 1).length,
            widthSpan: Math.max(...frames.map(frame => frame.width)) - Math.min(...frames.map(frame => frame.width)),
            initialWidth: first.width, finalWidth: last.width, inputCount: result.inputTimes.length,
            secondInputMs: result.inputTimes.length > 1 ? result.inputTimes[1] - first.at : null,
            avatarPreserved: frames.every(frame => frame.avatarSame !== false),
            focusPreserved: document.activeElement === document.getElementById("navigationCollapse"),
            motionDurations: [...new Set(frames.flatMap(frame => frame.durations ?? []))],
            plotsAtLatest: [...document.querySelectorAll(".trends-plot")].map(node => node.scrollWidth - node.clientWidth - node.scrollLeft),
        };
    });
}

test("populated Trends sidebar motion stays responsive without rebuilding eight plots every animation frame", { timeout: 60000 }, async t => {
    const { page } = await setupAllCharts(t, false, { records: currentRecords({ many: true }), viewport: { width: 1920, height: 1080 },
        motion: "no-preference", direct: true, profile: true });
    const results = [];
    for (const route of ["analyze", "reports", "trends7", "trends30"]) {
        await navigateMain(page, route.startsWith("trends") ? "trends" : route);
        if (route.startsWith("trends")) {
            await openDatePicker(page, "trends", route === "trends7" ? "Last 7 days" : "Last 30 days");
            await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
            await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
        }
        await page.evaluate(() => scrollTo(0, 0)); await settle(page);
        const profiler = process.env.WIRE_TRENDS_PROFILE && route === "trends30" ? await page.context().newCDPSession(page) : null;
        if (profiler) { await profiler.send("Profiler.enable"); await profiler.send("Profiler.start"); }
        for (let repeat = 0; repeat < (route.startsWith("trends") ? 2 : 1); repeat++)
            for (const phase of ["collapse", "expand"])
                results.push({ route, phase, repeat, ...await measureSidebarMotion(page, { keyboard: phase === "expand" }) });
        if (profiler) {
            const { profile } = await profiler.send("Profiler.stop");
            await writeFile(process.env.WIRE_TRENDS_PROFILE, JSON.stringify(profile));
            await profiler.detach();
            const nodes = new Map(profile.nodes.map(node => [node.id, node])), totals = new Map();
            for (const [index, id] of profile.samples.entries()) {
                const node = nodes.get(id), key = `${node.callFrame.functionName || "(anonymous)"}:${node.callFrame.lineNumber + 1}`;
                totals.set(key, (totals.get(key) ?? 0) + profile.timeDeltas[index] / 1000);
            }
            console.log("Sidebar CPU self time", [...totals].sort((a, b) => b[1] - a[1]).slice(0, 18));
        }
    }
    results.push({ route: "trends30", phase: "reversal", ...await measureSidebarMotion(page, { reverse: true }) });
    await capture(page, "sidebar-motion-wide-30");
    await page.setViewportSize({ width: 1080, height: 1920 }); await settle(page);
    for (const phase of ["collapse", "expand", "reversal"])
        results.push({ route: "trends30-portrait", phase, ...await measureSidebarMotion(page, { keyboard: true, reverse: phase === "reversal" }) });
    await capture(page, "sidebar-motion-portrait-30");
    if (process.env.WIRE_TRENDS_PERFORMANCE) await writeFile(process.env.WIRE_TRENDS_PERFORMANCE, JSON.stringify(results, null, 2));
    for (const result of results.filter(row => row.route.startsWith("trends"))) {
        assert.equal(result.inputCount, result.phase === "reversal" ? 2 : 1, "The real toggle must receive each activation");
        // How many frames headless Chromium paints in 320ms depends on the host's load; the glide itself is checked below.
        assert.ok(result.widthSpan > 100 && result.intermediateFrames >= 3, `${result.route}/${result.phase}: painted frames must show the sidebar partway, not a jump`);
        assert.equal(result.plotRebuilds, 0, `${result.route}/${result.phase}: width changes must reuse mounted charts`);
        assert.ok(result.avatarPreserved && result.focusPreserved, "The selected avatar and active sidebar control remain mounted");
        assert.deepEqual(result.motionDurations, [320], "The native sidebar duration is preserved, not shortened or disabled");
        // Responsiveness, split in two so a busy host's frame scheduling isn't charged to WIRE: the toggle's own
        // click handling stays within 120 ms, and the glide shows by the 4th frame painted after the click.
        assert.ok(result.handlerMs !== null && result.handlerMs < 120, `${result.route}/${result.phase}: ${result.handlerMs}ms of click handling`);
        assert.ok(result.firstMotionFrame !== null && result.firstMotionFrame <= 4, `${result.route}/${result.phase}: first motion on painted frame ${result.firstMotionFrame} (${result.firstMotionMs}ms)`);
        assert.ok(result.maxFrameGapMs < 100, `${result.route}/${result.phase}: ${result.maxFrameGapMs}ms frame gap`);
        assert.ok(result.completionMs < 650, `${result.route}/${result.phase}: ${result.completionMs}ms to complete; second input at ${result.secondInputMs}ms`);
    }
    const latest = await page.locator(".trends-plot").evaluateAll(nodes => nodes.map(node => ({
        id: node.id, remaining: node.scrollWidth - node.clientWidth - node.scrollLeft,
    })));
    assert.ok(latest.every(plot => plot.remaining < 2), `Sidebar reflow preserves latest-date reading: ${JSON.stringify(latest)}`);
    // The glide, sampled at fixed points of its own timeline rather than at whatever frames the host paints.
    const curve = await page.evaluate(async () => {
        const sidebar = document.getElementById("sidebar"), from = sidebar.getBoundingClientRect().width;
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        document.getElementById("navigationCollapse").click();
        let glide;
        for (let wait = 0; !glide && wait < 30; wait++) {
            glide = sidebar.getAnimations().find(animation => animation.effect.target === sidebar && animation.playState !== "finished");
            if (!glide) await frame();
        }
        if (!glide) return null;
        glide.pause();
        const duration = glide.effect.getTiming().duration, widths = [];
        for (let step = 1; step <= 9; step++) { glide.currentTime = duration * step / 10; widths.push(sidebar.getBoundingClientRect().width); }
        glide.finish(); await frame(); await frame(); await frame();
        return { from, to: sidebar.getBoundingClientRect().width, duration, widths };
    });
    assert.ok(curve, "The sidebar toggle must start a glide");
    const low = Math.min(curve.from, curve.to), high = Math.max(curve.from, curve.to), sign = Math.sign(curve.to - curve.from);
    assert.ok(high - low > 100 && curve.widths.every(width => width > low + .5 && width < high - .5)
        && curve.widths.every((width, i) => !i || (width - curve.widths[i - 1]) * sign > .5),
        `Sidebar must actually animate through intermediate widths: ${JSON.stringify(curve)}`);
});

test("sidebar reflow keeps all chart nodes, evidence text, selection and reading while updating hit geometry", { timeout: 60000 }, async t => {
    const records = currentRecords({ many: true });
    const { page, reads } = await setupAllCharts(t, false, { records, viewport: { width: 1440, height: 1080 },
        motion: "no-preference", direct: true });
    const response = page.waitForResponse(response => response.url().endsWith("/api/trends") && response.ok());
    await openDatePicker(page, "trends", "Last 30 days");
    const data = await (await response).json(); await settle(page);
    await page.getByRole("checkbox", { name: "Show retrieve", exact: true }).uncheck();
    const marks = page.locator("#trendsPlot-tools [data-trend-mark]");
    const index = await marks.evaluateAll(nodes => nodes.findIndex(node => !/unavailable|, 0(?:%| |$)/i.test(node.getAttribute("aria-label"))));
    const mark = marks.nth(index);
    await mark.focus(); await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
    const selected = await mark.getAttribute("aria-label"), selectedSeries = await mark.getAttribute("data-series");
    const snapshot = async () => page.locator(".trends-panel").evaluateAll(nodes => nodes.map(node => ({
        id: node.dataset.family, heading: node.querySelector(".trends-identity").textContent,
        choices: [...node.querySelectorAll("input")].map(input => [input.dataset.series, input.checked]),
        mode: node.querySelector("[data-trend-mode][aria-pressed=true]")?.dataset.trendMode,
        marks: [...node.querySelectorAll("[data-trend-mark]")].map(node => [node.getAttribute("aria-label"), node.getAttribute("aria-pressed")]),
        dates: [...node.querySelectorAll("[data-date-tick]")].map(node => node.textContent),
    })));
    await page.evaluate(() => {
        window.keptTrendSvgs = [...document.querySelectorAll(".trends-panel .trends-plot>svg")];
        for (const plot of document.querySelectorAll(".trends-panel .trends-plot")) plot.scrollLeft = 120;
    });
    await settle(page);
    const before = await snapshot(), readCount = reads.length;
    for (const phase of ["collapse", "expand", "reversal"]) {
        const result = await measureSidebarMotion(page, { reverse: phase === "reversal" });
        assert.equal(result.plotRebuilds, 0);
        const after = await snapshot();
        assert.deepEqual(after.map(card => card.id), before.map(card => card.id));
        for (const [index, card] of after.entries()) for (const key of Object.keys(card)) {
            assert.ok(isDeepStrictEqual(card[key], before[index][key]), `${phase}/${card.id}: ${key} changed during sidebar reflow`);
        }
        assert.equal(reads.length, readCount);
        const mounted = await page.evaluate(() => ({
            same: window.keptTrendSvgs.every((node, index) => node === document.querySelectorAll(".trends-panel .trends-plot>svg")[index]),
            scrolls: [...document.querySelectorAll(".trends-panel .trends-plot")].map(node => node.scrollLeft),
        }));
        assert.equal(mounted.same, true); assert.ok(mounted.scrolls.every(value => Math.abs(value - 120) < 1), JSON.stringify(mounted));
    }
    const toolPlot = page.locator("#trendsPlot-tools");
    // Tool usage isn't the top row. Put the wheel over the plot before
    // starting the glide; clicking the sidebar first leaves the pointer there.
    await page.locator("#navigationCollapse").focus();
    await toolPlot.scrollIntoViewIfNeeded();
    await toolPlot.evaluate(node => {
        node.scrollLeft = 300;
        window.userPlotScroll = null;
        node.addEventListener("scroll", () => {
            if (document.getElementById("sidebar").hasAttribute("data-navigation-moving") && node.scrollLeft < 290)
                window.userPlotScroll = node.scrollLeft;
        });
    });
    await settle(page);
    const toolBox = await toolPlot.boundingBox();
    await page.mouse.move(toolBox.x + toolBox.width / 2, toolBox.y + 40);
    assert.ok(await toolPlot.evaluate(node => node.matches(":hover")), "Horizontal wheel must reach the visible Tool usage plot");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("sidebar").hasAttribute("data-navigation-moving"));
    await page.mouse.wheel(-100, 0);
    await page.waitForFunction(() => window.userPlotScroll !== null);
    await settle(page);
    const reading = await toolPlot.evaluate(node => ({ actual: node.scrollLeft, requested: window.userPlotScroll }));
    assert.ok(reading.actual < 290 && Math.abs(reading.actual - reading.requested) < 1,
        `User scrolling during the glide replaces the old reading anchor: ${JSON.stringify(reading)}`);
    await page.getByRole("button", { name: "Maximize Tool usage", exact: true }).click();
    await expect(page.locator("#trendsPlot-tools [aria-pressed=true]")).toHaveAttribute("aria-label", selected);
    await page.getByRole("button", { name: "View evidence", exact: true }).click();
    const day = new Date(selected.split(":")[0].replace(/^Today · /, "")).toISOString().slice(0, 10);
    const expected = data.days.find(value => value.date === day).values.tools.find(value => value.id === selectedSeries).rowIds;
    const actual = await evidenceCallIds(page, records);
    assert.deepEqual(actual.sort(), [...expected].sort());
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Back to all charts", exact: true }).click();
    await openDatePicker(page, "trends", "Last 7 days");
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false"); await settle(page);
    for (const id of ["tools", "authors", "rhythm", "services", "problems", "models", "timing"]) {
        const plot = page.locator(`#trendsPlot-${id}`);
        // A middle date stays in the drawable area at both widths. The first
        // date can be visually covered by the pinned y axis when scrolled.
        const marks = plot.locator("[data-trend-mark]:has(rect[data-trend-bar])");
        const mark = marks.nth(Math.floor(await marks.count() / 2));
        const glyph = mark.locator("rect[data-trend-bar]");
        await plot.scrollIntoViewIfNeeded(); await settle(page);
        const prior = await plot.boundingBox();
        await page.locator("#navigationCollapse").click(); await settle(page);
        await mark.scrollIntoViewIfNeeded(); await settle(page);
        const box = await glyph.boundingBox();
        const resized = await plot.boundingBox();
        assert.ok(Math.abs(resized.width - prior.width) > 100, `${id}: sidebar must resize the actual plot`);
        const hit = await page.evaluate(({ x, y }) => {
            const node = document.elementFromPoint(x, y), plot = node?.closest(".trends-plot");
            return { tag: node?.tagName, label: node?.closest("[data-trend-mark]")?.getAttribute("aria-label"),
                plot: plot?.id, within: plot && x - plot.getBoundingClientRect().left, scroll: plot?.scrollLeft, x, y, height: innerHeight };
        }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
        assert.ok(hit.y > 76 && hit.y < hit.height, `${id}: pointer proof must reach a visible mark: ${JSON.stringify(hit)}`);
        assert.equal(hit.label, await mark.getAttribute("aria-label"), `${id}: ${JSON.stringify(hit)}`);
        await page.mouse.move(8, 8);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(page.locator("#trendsTooltip"), `${id}: ${JSON.stringify(hit)}`).toBeVisible();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(plot.locator("[data-trend-mark][aria-pressed=true]")).toHaveCount(1);
        await expect(mark).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator(`.trends-panel[data-family="${id}"]`)).toHaveAttribute("data-maximized", "false");
        await page.keyboard.press("Escape");
    }
});
