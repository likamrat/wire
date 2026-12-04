import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { frontendRecords, reviewRecords, overviewGeometry } from "../support/frontend-fixture.mjs";
import { scanSourceForExport } from "../../lib/privacy.mjs";
import { chooseTheme, navigateMain, selectActivityOption, openAnalyzeFilters, closeAnalyzeFilters, fulfillFixtureUpdateStatus } from "../support/helpers.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { palettes } from "../../web/theme.mjs";
import { contrast } from "../support/color-measurements.mjs";

const proofs = process.env.WIRE_FRONTEND_PROOFS;
const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
async function setup(t, frontend = "react", records = frontendRecords()) {
    const cleanup = [], errors = [], requests = [];
    const app = await searchFixture({ after: work => cleanup.push(work) }, { records, reply: false, frontend });
    const before = await loadBoardState(app.context);
    const browser = await chromium.launch(process.env.WIRE_FRONTEND_BROWSER ? { channel: process.env.WIRE_FRONTEND_BROWSER } : {});
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, timezoneId: "UTC", reducedMotion: "no-preference" });
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
        window.frontendMeasurements = { acceptedViewMs: null, inputToFrameMs: null, queryToResultsMs: null, longTasks: [] };
        let queryAt = null;
        const observer = new MutationObserver(() => {
            const measured = window.frontendMeasurements;
            if (measured.acceptedViewMs === null && document.getElementById("workspace")?.getAttribute("aria-busy") === "false"
                && document.querySelector("#activityList .card-glance-open")) measured.acceptedViewMs = performance.now();
            if (queryAt !== null && measured.queryToResultsMs === null && document.querySelector(".wire-search-hit")) {
                measured.queryToResultsMs = performance.now() - queryAt;
            }
        });
        observer.observe(document, { subtree: true, childList: true, attributes: true });
        document.addEventListener("input", event => {
            if (event.target.id !== "wireSearch") return;
            const started = performance.now();
            queryAt = started;
            window.frontendMeasurements.queryToResultsMs = null;
            requestAnimationFrame(() => {
                if (queryAt === started) window.frontendMeasurements.inputToFrameMs = performance.now() - started;
            });
        }, { capture: true });
        if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
            new PerformanceObserver(list => window.frontendMeasurements.longTasks.push(
                ...list.getEntries().map(entry => ({ startTime: entry.startTime, duration: entry.duration })),
            )).observe({ type: "longtask", buffered: true });
        }
    });
    page.on("pageerror", error => errors.push(error.message));
    const allowed = new Set(["/api/session", "/api/snapshot", "/api/collection/status", "/api/assessment/overview",
        "/api/assessment/detail", "/api/evaluation/automatic/summary", "/api/search/events", "/api/search/query",
        "/api/search/open", "/api/search/cancel", "/api/search/close", "/api/period-comparison", "/api/trends",
        "/api/report-artifacts/list"]);
    await page.route("**/*", async route => {
        if (await fulfillFixtureUpdateStatus(route, new URL(app.runtime.url).origin)) return;
        const request = route.request(), url = new URL(request.url());
        const updateStatus = url.pathname === "/api/app-update" && request.method() === "POST" && request.postDataJSON()?.action === "status";
        if (url.origin !== new URL(app.runtime.url).origin || request.method() !== "GET" && !allowed.has(url.pathname) && !updateStatus) {
            errors.push(`Unexpected request: ${url.pathname}`);
            return route.abort();
        }
        requests.push(url.pathname);
        return route.continue();
    });
    t.after(async () => {
        await browser.close();
        try {
            assert.deepEqual(await loadBoardState(app.context), before);
            assert.deepEqual(errors, []);
        } finally { for (const work of cleanup.reverse()) await work(); }
    });
    const response = await page.goto(app.runtime.url + "#analyze?range=custom&from=2026-11-10&to=2026-11-16");
    const htmlBytes = Buffer.byteLength(await response.text());
    await ready(page);
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(8);
    await page.evaluate(() => document.fonts.ready);
    await chooseTheme(page, "light");
    return { ...app, page, requests, htmlBytes, browserVersion: browser.version() };
}
async function capture(page, name) {
    if (!proofs) return;
    await mkdir(proofs, { recursive: true });
    await page.waitForFunction(() => !document.getAnimations().some(animation => animation.playState === "running"));
    await page.screenshot({ path: path.join(proofs, `${name}.png`) });
}

function compactCardRecords() {
    const source = reviewRecords();
    return [source.at(-1), source[0], source[1], source[5], source[7], source[12], source[17], source[23]].map((record, index) => {
        const stamp = `2026-11-16T${String(20 - index).padStart(2, "0")}:00:00.000Z`;
        record.capturedAt = stamp; record.userPrompt.sourceTimestamp = stamp;
        if (index === 5) record.userPrompt = { ...record.userPrompt, text: "", status: "unavailable" };
        for (const [ordinal, call] of record.toolCalls.entries()) call.startedAt = new Date(Date.parse(stamp) + ordinal * 5000).toISOString();
        return record;
    });
}

test("recognized Exchange ID conversions open their own call, including the earliest member of a group", async t => {
    const records = compactCardRecords();
    for (const [index, total] of [[0, 1], [1, 2]]) {
        const record = records[index];
        record.toolCalls = Array.from({ length: total + 1 }, (_, i) => ({
            tool: "workiq-do_action", toolCallId: `exchange-${index}-${i}`, startEventId: `exchange-start-${index}-${i}`,
            requestArgs: { actionUrl: i === total ? "/me/{id}" : i ? "/users/person/translateExchangeIds" : "/me/translateExchangeIds" },
            startedAt: new Date(Date.parse(record.capturedAt) - i * 1000).toISOString(),
            toolSucceeded: true, reportedOutcome: "succeeded", apiResults: [],
        }));
    }
    const { page } = await setup(t, "react", records);
    for (const [index, total] of [[0, 1], [1, 2]]) {
        await chooseTheme(page, index ? "dark" : "light");
        await page.setViewportSize({ width: index ? 390 : 1440, height: 1000 });
        const card = page.locator(`[data-view-key="request:${records[index].scenarioId}"]`);
        const role = '[data-icon-role="operation-exchange-id-conversion"]';
        // Operations are named in the reader the glance row opens, not on the row.
        const link = card.locator(".card-glance-open");
        await expect(card.locator(role)).toHaveCount(0);
        await link.focus(); await link.press("Enter");
        const reader = page.locator("#requestContent");
        const conversions = reader.locator("[data-tool-call-id]").filter({ has: page.locator(`.reader-call-services ${role}`) });
        await expect(conversions).toHaveCount(total);
        await expect(conversions.first()).toHaveAttribute("data-tool-call-id", `exchange-${index}-${total - 1}`);
        await expect(conversions.locator(`.reader-call-services ${role}`).first()).toHaveAttribute("data-lucide-icon", "arrow-right-left");
        await expect(conversions.locator(".reader-call-services").first()).toContainText("Exchange ID conversion");
        await expect(reader.locator(`[data-tool-call-id="exchange-${index}-${total}"] .reader-call-services [data-icon-role="service:unknown"]`).first()).toBeVisible();
        const call = reader.locator(`[data-tool-call-id="exchange-${index}-${total - 1}"]`);
        await call.locator(".reader-call-toggle").click();
        await expect(call.locator(role).first()).toBeVisible();
        await expect(call).toContainText("Exchange item IDs");
        await page.goBack(); await expect(link).toBeFocused();
        if (proofs) { await link.scrollIntoViewIfNeeded(); await capture(page, `exchange-${total}-card`); }
    }
});

test("discovery, schema, agent, retrieval and named Graph actions retain distinct roles through reading", async t => {
    const records = compactCardRecords();
    const inputs = [
        ["search_paths", {query:"Find paths"}, "API discovery"],
        ["get_schema", {path:"/me/messages/{id}/send"}, "Schema lookup"],
        ["list_agents", {}, "Agent discovery"],
        ["retrieve", {query:"Find notes"}, "Search requested"],
        ["ask", {question:"Ask for notes"}, "Asked Copilot"],
        ["do_action", {actionUrl:"/me/messages/{id}/microsoft.graph.replyAll"}, "Reply to all"],
        ["call_function", {functionUrl:"/me/calendar/getSchedule"}, "Calendar availability"],
    ];
    for (const [i,[tool, args]] of inputs.entries()) records[i].toolCalls = [{
        tool:`workiq-${tool}`, requestArgs:args, startEventId:`op-start-${i}`, toolCallId:`op-call-${i}`,
        startedAt:records[i].capturedAt, toolSucceeded:true, reportedOutcome:"succeeded", apiResults:[],
    }];
    const { page } = await setup(t, "react", records);
    const toolChart = page.locator('[data-breakdown="tools"] .percentage-tool-list');
    await expect(toolChart.getByText("workiq-ask", {exact:true})).toBeVisible();
    await expect(toolChart.locator(".percentage-label svg")).toHaveCount(0);
    for (const [i,[tool,,label]] of inputs.entries()) {
        const card = page.locator(`[data-view-key="request:${records[i].scenarioId}"]`);
        // The row no longer lists tools or operations; the reader names both for the call.
        await expect(card.locator(".card-tool-name,.service-cue")).toHaveCount(0);
        await card.locator(".card-glance-open").press("Enter");
        const call = page.locator(`#requestContent [data-tool-call-id="op-call-${i}"]`);
        await expect(call.locator(".reader-tool-name")).toHaveText(`workiq-${tool}`);
        await expect(call.locator(".reader-tool-name svg")).toHaveCount(0);
        const operation = call.locator(".reader-call-services .service-cue").filter({hasText:label});
        await expect(operation).toHaveCount(1);
        const subject = await operation.locator("svg").getAttribute("data-icon-role");
        assert.ok(subject.startsWith("operation-"));
        await expect(call.locator(`.reader-call-services [data-icon-role="${subject}"]`)).toBeVisible();
        if (tool === "get_schema") await expect(call.locator('[data-icon-role="operation-graph-send"]')).toHaveCount(0);
        await page.goBack(); await expect(card.locator(".card-glance-open")).toBeFocused();
    }
    if (proofs) await capture(page, "named-operation-roles");
});

test("Analyze groups exact tool names and links each name to its own call", async t => {
    const records = compactCardRecords();
    const [mixed, repeated, single, example] = records;
    const long = ["workiq-call_function", "workiq-update_entity"];
    for (const [i, name] of long.entries()) mixed.toolCalls.push({
        ...mixed.toolCalls[0], tool: name, toolCallId: `long-${i}`, startEventId: `start-long-${i}`, completionEventId: `end-long-${i}`,
    });
    repeated.toolCalls.push({ ...repeated.toolCalls[0], toolCallId: "second-read", startEventId: "start-second-read", completionEventId: "end-second-read" });
    const retrieve = records.flatMap(record => record.toolCalls).find(c => c.tool === "workiq-retrieve" && c.toolSucceeded);
    example.userPrompt.text = "Find the latest studio move checklist and tell me which packing tasks are still open.";
    example.toolCalls = [retrieve, retrieve, single.toolCalls[0]].map((call, i) => ({
        ...call, toolCallId: `checklist-${i}`, startEventId: `checklist-start-${i}`, completionEventId: `checklist-end-${i}`,
        startedAt: new Date(Date.parse(example.capturedAt) + i * 5000).toISOString(),
        completedAt: new Date(Date.parse(example.capturedAt) + i * 5000 + call.durationMs).toISOString(),
    }));
    const { page } = await setup(t, "react", records);
    const cards = page.locator("#activityList .activity-card");
    const report = process.env.WIRE_TOOL_GROUP_PROOFS;
    if (report) await mkdir(report, { recursive: true });
    const card = cards.filter({ hasText: example.userPrompt.text });
    const reader = page.locator("#requestContent"), names = reader.locator(".reader-call-row .reader-tool-name");
    // The glance row no longer lists tools; the reader it opens names every call's exact tool, in order.
    await expect(cards.locator(".card-tool-name,.card-tool-item,.card-tool-count")).toHaveCount(0);
    const tally = async () => (await names.allTextContents()).reduce((sum, name) => ({ ...sum, [name]: (sum[name] ?? 0) + 1 }), {});
    for (const [index, expected] of [[0, { "workiq-call_function": 1, "workiq-update_entity": 1, "workiq-fetch": 3, "workiq-retrieve": 1 }],
        [1, { [repeated.toolCalls[0].tool]: 2 }], [2, { [single.toolCalls[0].tool]: 1 }]]) {
        await cards.nth(index).locator(".card-glance-open").press("Enter");
        await expect(reader.locator(".reader-call-row")).toHaveCount(Object.values(expected).reduce((a, b) => a + b));
        assert.deepEqual(await tally(), expected);
        await page.goBack(); await expect(cards.nth(index).locator(".card-glance-open")).toBeFocused();
    }
    const panel = card.locator(".card-glance-open");
    for (const theme of ["light", "dark"]) for (const [width, scale] of [[1440, 1], [390, 2]]) {
        await page.setViewportSize({ width, height: 900 }); await chooseTheme(page, theme);
        await page.evaluate(n => document.documentElement.style.fontSize = `${n * 100}%`, scale);
        await panel.press("Enter");
        await expect(names).toHaveText(example.toolCalls.map(c => c.tool));
        assert.deepEqual(await reader.locator(".reader-call-row").evaluateAll(ns => ns.map(n => n.dataset.toolCallId)), ["checklist-0", "checklist-1", "checklist-2"]);
        assert.ok(await names.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth + 1
            && item.getBoundingClientRect().right <= item.closest(".reader-call-row").getBoundingClientRect().right + 1)),
        `${theme}/${width}: exact tool names fit within their call`);
        if (report) await page.screenshot({ path: path.join(report, `after-reader-${theme}-${width}.png`) });
        await page.locator("#closeContextSidebar").press("Enter");
        await expect(panel).toBeFocused();
    }
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await page.setViewportSize({ width: 1440, height: 900 });
    await panel.focus(); await page.keyboard.press("Shift");
    await expect(panel).toBeFocused();
    await expect(panel).toHaveCSS("outline-style", "solid");
});

test("Analyze chart, controls and grouped interactions share the available workspace", { timeout: 60000 }, async t => {
    const records = reviewRecords();
    const { page } = await setup(t, "react", [records.at(-1), ...records.slice(0, 7)]);
    const list = page.locator("#activityList"), card = list.locator(".activity-card").first();
    const opener = card.locator(".card-glance-open"), measurements = [], failures = [];
    const captureDir = process.env.WIRE_ANALYZE_FRAME_PROOFS;
    if (captureDir) await mkdir(captureDir, { recursive: true });
    for (const state of ["wide", "narrow", "resized", "reader"]) {
        const narrow = state === "narrow";
        await page.setViewportSize({ width: narrow ? 390 : 1900, height: narrow ? 900 : 1080 });
        if (state === "resized") {
            await chooseTheme(page, "dark");
            const handle = page.locator(".navigation-resize");
            await handle.press("End");
            await expect(handle).toHaveAttribute("aria-valuenow", await handle.getAttribute("aria-valuemax"));
        }
        if (state === "reader") {
            await opener.press("Enter");
            await expect(page.locator("body")).toHaveAttribute("data-context-docked", /.*/);
            await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(4);
        }
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== "running"));
        const value = await page.evaluate(() => {
            const el = selector => document.querySelector(selector);
            const edges = node => {
                const { left, right } = node.getBoundingClientRect();
                return [left, right];
            };
            const surface = node => {
                const s = getComputedStyle(node);
                return [s.borderTopLeftRadius, s.borderTopWidth, s.borderTopColor, s.backgroundColor, s.boxShadow];
            };
            const chart = el(".analyze-chart-main"), list = el("#activityList"), rows = [...list.querySelectorAll(".activity-card")];
            return {
                frame: edges(el("#workspace")), chart: edges(chart), heading: edges(el("#workspace > .page-heading")),
                commands: edges(el("#analyzeResultCommands")), filters: edges(el("#openAnalyzeFilters")),
                toolbar: edges(el("#analyzeToolbar")), stacked: el("#analyzeResultScope").getBoundingClientRect().bottom <= el("#analyzeToolbar").getBoundingClientRect().top + 1,
                listHeading: edges(el("#activityListContext")), list: edges(list),
                rows: rows.map(edges), chartSurface: surface(chart), listSurface: surface(list),
                borders: rows.map(row => [getComputedStyle(row).borderTopWidth, getComputedStyle(row).borderBottomWidth].map(parseFloat)),
                rowShadows: rows.map(row => getComputedStyle(row).boxShadow),
                contents: [...rows[0].querySelectorAll(".card-glance-when,.card-glance-prompt,.card-glance-outcome,.card-glance-tail,.card-glance-open")].map(edges),
                overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
        });
        measurements.push({ state, ...value });
        const check = (ok, label) => { if (!ok) failures.push(`${state}: ${label}`); };
        for (const key of ["chart", "heading", "commands", "listHeading", "list"]) {
            check(value[key].every((x, i) => Math.abs(x - value.frame[i]) <= 1), `${key} edges ${value[key]} vs ${value.frame}`);
        }
        if (value.stacked) check(Math.abs(value.toolbar[0] - value.commands[0]) <= 1, "wrapped toolbar starts at the widget edge");
        else check(Math.abs(value.filters[1] - value.chart[1]) <= 1, "Filters ends the inline command row at the widget edge");
        check(value.rows.every(row => row.every((x, i) => Math.abs(x - value.frame[i]) <= 1)), "row edges");
        check(value.chartSurface[0]===value.listSurface[0] && value.chartSurface[1]===value.listSurface[1]
            && value.chartSurface[4]===value.listSurface[4], "chart and list share corner, edge width and elevation");
        check(value.borders[0][0] === 0 && value.borders.at(-1)[1] === 0
            && value.borders.slice(1).every(([top], i) => value.borders[i][1] + top === 1), "only inter-row dividers");
        check(value.rowShadows.every(x => x === "none") && value.overflow <= 0, "flat rows, no page overflow");
        check(value.contents.every(([left, right]) => left >= value.list[0] && right <= value.list[1] && right > left),
            "time, prompt, outcome and actions fit within the row");
        // The row's tools and targets moved into the reader it opens.
        if (state === "reader") {
            await expect(page.locator("#requestContent .reader-call-row .reader-tool-name")).toHaveCount(4);
            await expect(page.locator("#requestContent .reader-call-services").first()).toContainText("Mail");
        }
        await expect(opener).toBeVisible();
        if (captureDir) {
            await page.screenshot({ path: path.join(captureDir, `${state}.png`) });
            if (state === "wide") {
                await list.locator(".activity-card").last().scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(captureDir, "list-end.png") });
            }
            if (narrow) {
                await page.locator("#activityListContext").evaluate(node => scrollBy(0,
                    node.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().height - 12));
                await page.screenshot({ path: path.join(captureDir, "narrow-list.png") });
            }
        }
        if (narrow) {
            const scroll = page.locator("#chart .dimensional-scroll");
            await scroll.press("ArrowRight");
            await expect.poll(() => scroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
        }
    }
    await page.locator("#closeContextSidebar").press("Enter");
    await expect(opener).toBeFocused();
    await expect(opener).toHaveCSS("outline-style", "solid");
    assert.ok(await opener.evaluate(node => {
        const outline = getComputedStyle(node), outset = parseFloat(outline.outlineWidth) + parseFloat(outline.outlineOffset);
        const ring = node.getBoundingClientRect(), group = node.closest("#activityList").getBoundingClientRect();
        return ring.left - outset >= group.left && ring.right + outset <= group.right
            && ring.top - outset >= group.top && ring.bottom + outset <= group.bottom;
    }), "the group does not clip the restored keyboard focus ring");
    if (captureDir) await writeFile(path.join(captureDir, "geometry.json"), JSON.stringify(measurements, null, 2));
    assert.deepEqual(failures, []);
});

test("React and retained controls paint the same light outline from compact status to page heading", async t => {
    const { page } = await setup(t, "react", compactCardRecords());
    const selectors = [
        "#wireSearchHome [data-icon-role=search]", "#openAnalyzeFilters [data-icon-role=filter]",
        ".primary-navigation [data-icon-role=navigation-analyze]", "#pageTitle [data-icon-role=navigation-analyze]",
        "#activityList .card-outcome [data-icon-role]",
        // Service cues are read in the interaction reader the row opens.
        "#requestContent .service-cue [data-icon-role]",
    ];
    for (const selector of selectors) {
        if (selector.startsWith("#requestContent")) await page.locator("#activityList .card-glance-open").first().press("Enter");
        const icon = page.locator(selector).first();
        await expect(icon).toBeVisible();
        const result = await icon.evaluate(svg => {
            const shape = svg.firstElementChild, style = getComputedStyle(shape);
            return { weight: parseFloat(style.strokeWidth), stroke: style.stroke, ink: getComputedStyle(svg).color,
                scale: svg.getScreenCTM().a, box: svg.viewBox.baseVal.width, size: svg.getBoundingClientRect().width };
        });
        assert.equal(result.stroke, result.ink, selector);
        assert.equal(result.box, 24, selector);
        assert.equal(result.weight, 1.5, selector);
        assert.ok(result.weight * result.scale >= 1, `${selector}: readable stroke at ${result.size}px`);
    }
});

test("completed status opens every counted call and no uncounted sibling", {timeout:60000}, async t => {
    const records=compactCardRecords(), group=records[0];
    for (const call of group.toolCalls) {
        call.toolSucceeded=true; call.reportedOutcome="succeeded"; delete call.failureEvidence;
    }
    const {page}=await setup(t,"react",records);
    // The outcome badge is a plain status; the row's link opens the reader on the interaction.
    const unknownRow=page.locator('#activityList [data-view-key="request:search-5"]'), unknown=unknownRow.locator(".card-glance-open");
    await expect(unknownRow.locator(".card-outcome")).toContainText("No result recorded");
    await expect(unknownRow.locator("a.card-outcome,.card-outcome a")).toHaveCount(0);
    await unknown.press("Enter");
    await expect(page.locator("#requestContent .reader-call-summary")).toContainText("has no recorded result");
    await page.keyboard.press("Escape"); await expect(unknown).toBeFocused();
    const card=page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const link=card.locator(".card-glance-open"), status=card.locator(".card-outcome-face");
    await expect(card.locator(".request-card-prompt a,.card-reading-actions,[data-icon-role=read]")).toHaveCount(0);
    const activity=page.locator('#requestContent [data-reader-section=activity]');
    const list=activity.locator(".reader-call-row");
    if (proofs) {await mkdir(proofs,{recursive:true}); await card.screenshot({path:path.join(proofs,"completed-card.png")});}
    await expect(status).toHaveText("4 tool calls completed");
    async function check(ids) {
        const shown=await list.evaluateAll(ns=>ns.map(n=>n.dataset.toolCallId));
        assert.ok(ids.every(id=>shown.includes(id)), `Every counted call is in the reader: ${shown}`);
        assert.doesNotMatch(page.url(),/review-call|review-plural/);
        assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(history.state)),/review-call|review-plural/);
    }
    await link.press("Enter");
    await expect(list).toHaveCount(4);
    await check(group.toolCalls.map(c=>c.toolCallId));
    await page.goBack();await expect(link).toBeFocused();
    for(const [tool,wanted] of [["workiq-fetch",[0,2,3]],["workiq-retrieve",[1]]]) {
        await selectActivityOption(page,"toolFilter",tool);await ready(page);await closeAnalyzeFilters(page);
        await expect(status).toHaveText(`${wanted.length} tool ${wanted.length===1?"call":"calls"} completed`);
        await link.focus();await page.keyboard.press("Enter");
        await expect(list.first()).toBeVisible();
        await check(wanted.map(i=>group.toolCalls[i].toolCallId));
        if(proofs)await capture(page,`completed-reader-${wanted.length}`);
        await page.goBack();await expect(link).toBeFocused();
        if(wanted.length===1) {
            await page.goForward();await check([group.toolCalls[1].toolCallId]);
            await page.goBack();await expect(link).toBeFocused();
        }
    }
    await chooseTheme(page,"dark");await page.setViewportSize({width:390,height:844});
    const cdp=await page.context().newCDPSession(page);
    try {
        await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
        const when=card.locator(".card-glance-when");
        await when.scrollIntoViewIfNeeded();const box=await when.boundingBox();
        await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
        await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        await expect(list.first()).toBeVisible();
        await check([group.toolCalls[1].toolCallId]);
        await page.locator("#closeContextSidebar").click();await expect(link).toBeFocused();
    } finally {await cdp.detach();}
});

test("failed-call and returned-entry cards keep all counted evidence, exact destinations and reading order", { timeout: 90000 }, async t => {
    const records = compactCardRecords(), [ask, fetch, mixed] = records;
    const original = ask.toolCalls[1];
    ask.userPrompt.authorship = { actor: "agent", basis: "source-agent" };
    ask.userPrompt.text = "Read the Cedar handover and the planning notes. Identify the decisions that still need an owner and include the dates from the original documents. Keep the two reviews separate, and distinguish an agreed date from a proposed date.";
    const message = "The archive could not load the collection policy for the Cedar planning notes. The request stopped before the notes were opened.";
    ask.toolCalls = [ask.toolCalls[0], ...[0,1].map(i => ({
        ...original, tool: "workiq-ask", toolCallId: "ask-" + i, startEventId: "start-ask-" + i,
        failureEvidence: { ...original.failureEvidence, code: "PolicyUnavailable",
            diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "PolicyUnavailable", message, details: [] } },
    }))];
    ask.toolCalls[0].apiResults = [];
    mixed.toolCalls = ["NotReady", null].map((code,i) => ({ ...original, toolCallId: "mixed-"+i, startEventId: "mixed-start-"+i,
        startedAt: mixed.capturedAt, failureEvidence: code ? { ...original.failureEvidence, code } : undefined }));
    fetch.userPrompt.authorship = { actor: "user", basis: "source-user" };
    fetch.userPrompt.text = "Read the Cedar release decisions from the message and the two attached notes. Identify the agreed milestones, then flag the entries that still need review.";
    const call = fetch.toolCalls[0];
    call.tool = "workiq-fetch"; call.requestArgs = { entityUrls: ["/me/messages", "/me/events"] }; delete call.requestedApiPath;
    call.failureEvidence = { ...original.failureEvidence, code: "BadRequest" };
    call.apiResults = [200, 400, 400].map((statusCode, index) => ({ index, statusCode, ...(index ? {
        errorCode: "BadRequest", errorDiagnostic: { version: 1, source: "result-error", status: "recorded", code: "BadRequest",
            message: `The ${index === 1 ? "date" : "owner"} field was rejected.`, details: [] },
    } : {}) }));
    const { page } = await setup(t, "react", records);
    const cardFor = record => page.locator(`#activityList [data-view-key="request:${record.scenarioId}"]`);
    const top = cardFor(ask), lower = cardFor(fetch);
    const reader = page.locator("#requestContent [data-reader-section=activity]");
    const open = card => card.locator(".card-glance-open");
    // The glance row reads when, prompt, then outcome; the Problem details are read in the reader the row opens.
    for (const [theme, width, scale] of [["light", 1440, 1], ["dark", 390, 2]]) {
        await chooseTheme(page, theme);
        await page.setViewportSize({ width, height: 980 });
        await page.evaluate(n => document.documentElement.style.fontSize = `${n * 100}%`, scale);
        if (proofs) {
            await mkdir(proofs, { recursive: true });
            await top.locator(".request-card-author").evaluate(n=>n.closest("article").scrollIntoView({block:"start"}));
            await capture(page, `failure-cards-${theme}`);
            await open(top).press("Enter");
            await expect(reader.locator(".reader-call-row").first()).toBeVisible();
            await capture(page, `failure-reader-${theme}`);
            await page.goBack(); await expect(open(top)).toBeFocused();
        }
    }
    await chooseTheme(page, "light"); await page.setViewportSize({ width: 1440, height: 980 });
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    await expect(top.locator(".card-failure .card-outcome-face")).toHaveText("2 of 3 tool calls failed");
    await expect(open(top)).toHaveAccessibleName(/\. Opens on its failed calls$/);
    await expect(page.locator("#activityList .card-problem-area,#activityList .returned-issue-ink")).toHaveCount(0);
    await expect(cardFor(records[7]).locator(".card-failure")).toHaveCount(0);
    const layout = await top.evaluate(n => {
        const box = s=>n.querySelector(s).getBoundingClientRect();
        return { metadataFirst: box(".card-glance-when").right <= box(".card-excerpt").left,
            promptBeforeOutcome: box(".card-excerpt").right <= box(".card-failure").left };
    });
    assert.deepEqual(layout, {metadataFirst:true,promptBeforeOutcome:true});
    await open(top).focus(); await page.keyboard.press("Enter");
    await expect(reader.locator(".reader-section-heading")).toContainText("2 failed calls");
    assert.deepEqual(await reader.locator(".reader-call-row").evaluateAll(ns=>ns.map(n=>n.dataset.toolCallId)),["ask-0","ask-1"]);
    await expect(reader.locator(".reader-call-row .reader-call-identity-line")).toContainText(["Call #2", "Call #3"]);
    await expect(reader.locator(".reader-call-row .reader-tool-name")).toHaveText(["workiq-ask", "workiq-ask"]);
    for (const id of ["ask-0", "ask-1"]) {
        const failed = reader.locator(`[data-tool-call-id="${id}"]`);
        await expect(failed).toContainText(`Recorded reason: ${message} (PolicyUnavailable)`);
    }
    await page.goBack(); await expect(open(top)).toBeFocused();
    await open(cardFor(mixed)).press("Enter");
    await expect(reader.locator(".reader-section-heading")).toContainText("2 failed calls");
    await expect(reader.locator(".reader-call-row .reader-call-identity-line")).toContainText(["Call #1", "Call #2"]);
    await expect(reader.locator(".reader-call-row .reader-tool-name")).toHaveText(["workiq-retrieve", "workiq-retrieve"]);
    await expect(reader.locator('[data-tool-call-id="mixed-0"]')).toContainText("NotReady");
    await expect(reader.locator('[data-tool-call-id="mixed-1"]')).toContainText("No failure reason was saved.");
    await expect(reader.locator("a").filter({hasText:"No failure reason was saved."})).toHaveCount(0);
    await page.goBack(); await expect(open(cardFor(mixed))).toBeFocused();
    await expect(lower).not.toContainText(/Recorded reason:|Entry error:|BadRequest/);
    await open(lower).press("Enter");
    const parent = reader.locator(`[data-tool-call-id="${call.toolCallId}"]`);
    const entries = parent.locator(".api-result-entry");
    for (const [offset,word] of [[1,"date"],[2,"owner"]]) {
        await expect(entries.nth(offset)).toContainText(`Returned entry ${offset+1}`);
        await expect(entries.nth(offset)).toContainText("HTTP 400");
        await expect(entries.nth(offset)).toContainText(`The ${word} field was rejected.`);
    }
    await page.goBack(); await expect(open(lower)).toBeFocused();
});

test("reader outcomes keep the card’s status icon without borrowing its total or a returned HTTP error", async t => {
    const records = compactCardRecords(), mixed = records[0];
    mixed.toolCalls.push({ ...mixed.toolCalls[1], toolCallId: "another-failure", startEventId: "another-start" });
    const { page } = await setup(t, "react", records);
    const row = page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const leftFailure = row.locator(".card-outcome-face");
    await expect(leftFailure).toHaveText("2 of 5 tool calls failed");
    const leftSuccess = page.locator("#activityList .card-outcome.result-tone-success .card-outcome-face").first();
    await row.locator(".card-glance-open").press("Enter");
    await page.getByRole("link", { name: "Show full activity", exact: true }).click();
    const reader = page.locator("#requestContent"), call = i => reader.locator(`[data-tool-call-id="review-call-${i}"]`);
    const failed = call(1).locator(".reader-call-summary .card-outcome-face"), completed = call(0).locator(".reader-call-summary .card-outcome-face");
    await expect(failed).toHaveText("1 tool call failed");
    await expect(completed).toHaveText("1 tool call completed");
    await expect(call(0)).toContainText("403"); await expect(call(1)).toContainText("ToolUnavailable");
    await expect(call(2).locator(".reader-call-summary")).toContainText(/partly completed/i);
    await expect(call(3).locator(".reader-call-summary")).toContainText(/no recorded result/i);
    await expect(reader.locator(".card-outcome :is(a,button,[data-icon-role=forward]), .card-outcome:is(a,button,[tabindex])")).toHaveCount(0);
    await expect(failed.locator(".wire-icon")).toHaveAttribute("data-icon-role", await leftFailure.locator(".wire-icon").getAttribute("data-icon-role"));
    await expect(completed.locator(".wire-icon")).toHaveAttribute("data-icon-role", await leftSuccess.locator(".wire-icon").getAttribute("data-icon-role"));
    const dockedToggle = await call(1).locator(".reader-call-toggle").elementHandle();
    await page.locator("#expandInteraction").press("Enter");
    const inspect = call(1).getByRole("button", { name: "Call details: Call #2", exact: true });
    await expect(inspect).toBeVisible();
    await expect(call(1).locator(".expanded-call-lead")).toContainText("1 tool call failed");
    const reason = call(1).getByText(/ToolUnavailable/).filter({ visible: true }).first();
    await expect(reason).toBeVisible();
    assert.equal(await reason.evaluate(n => !n.closest("button")), true, "The recorded reason is readable, not part of the disclosure button");
    await inspect.press("Enter"); await expect(inspect).toBeFocused();
    await page.locator("#expandInteraction").press("Enter");
    assert.ok(await dockedToggle.evaluate(n => n.isConnected && n.checkVisibility()), "Restore keeps the original disclosure");
    await page.goBack(); await expect(row.locator(".card-glance-open")).toBeFocused();
});

test("compact summaries name the scoped causes and open the full diagnostic in the exact reader", { timeout: 60000 }, async t => {
    const { page } = await setup(t, process.env.WIRE_TEST_FRONTEND ?? "react", compactCardRecords());
    if (proofs) {
        await mkdir(proofs, { recursive: true });
        await page.screenshot({ path: path.join(proofs, `compact-light-full.png`), fullPage: true });
    }
    const card = page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const promptLink = card.locator(".card-glance-open");
    await expect(card).toContainText("Review the Cedar handover");
    // The glance row keeps the count of failed calls; each scoped cause is read in the reader the row opens.
    await expect(card.locator(".card-outcome-face")).toHaveText("1 of 4 tool calls failed");
    await expect(card).not.toContainText(/Partial completion|No result recorded|Read more|More services/i);
    await expect(card).not.toContainText(/Requested:|WIRE interpretation|flag alone|completion event|end time/);
    await expect(card.locator(".call-reason-list,[data-interpretation],.request-card-reasons,.card-problem-area")).toHaveCount(0);
    await expect(card.locator(".request-card-prompt a,.card-panel-link")).toHaveCount(0);
    await promptLink.focus(); await page.keyboard.press("Enter");
    const reader = page.locator("#requestContent");
    await expect(reader.locator(".reader-call-row")).toHaveCount(4);
    await expect(reader.locator(".reader-tool-name")).toHaveText(["workiq-fetch", "workiq-retrieve", "workiq-fetch", "workiq-fetch"]);
    const failedCall = reader.locator('[data-tool-call-id="review-call-1"]'), entryCall = reader.locator('[data-tool-call-id="review-call-0"]');
    await expect(failedCall.locator(".reader-call-identity-line")).toContainText("Call #2");
    await expect(failedCall).toContainText("Recorded reason: ToolUnavailable");
    await expect(entryCall.locator(".reader-call-identity-line")).toContainText("Call #1");
    await expect(entryCall.locator(".api-result-entry").nth(1)).toContainText("Returned entry 2: Tool-reported HTTP 403: AccessDenied");
    await expect(entryCall.locator(".reader-call-services")).toContainText("Mail");
    const detailSize = await failedCall.locator(".reader-call-duration").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const reasons = await reader.locator(".call-reason-text").evaluateAll(nodes => nodes.map(el => parseFloat(getComputedStyle(el).fontSize)));
    assert.ok(reasons.length && reasons.every(size => size >= detailSize), "Failure explanations must read at least at the size of the call's details, not as captions.");
    await expect(reader).toContainText("AccessDenied");
    await expect(reader).toContainText("ToolUnavailable");
    await expect(reader).toContainText("WIRE interpretation");
    const partial = reader.locator('[data-tool-call-id="review-call-2"]').first();
    await expect(partial).toContainText("The call was saved as partial.");
    await expect(partial).toContainText("No completion event or end time is retained.");
    await expect(reader).toContainText("No path returned for this batch entry.");
    await expect(reader.locator('[data-tool-call-id="review-call-3"] .reader-call-summary')).toContainText("has no recorded result");
    await expect(reader.getByRole("button", { name: /Copy/ }).first()).toBeVisible();
    await page.locator("#closeContextSidebar").click();
    await expect(promptLink).toBeFocused();
    await page.locator('#outcomeChart li[data-category="partial"] a').click(); await ready(page);
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(1);
    await expect(card.locator(".card-glance-outcome")).toContainText("Partial completion");
    await expect(card).not.toContainText(/WIRE interpretation|flag alone|Call #|Requested:/);
    await promptLink.press("Enter");
    await expect(reader.locator(".reader-call-row")).toHaveCount(4);
    await expect(partial).toContainText("The call was saved as partial.");
    await page.locator("#closeContextSidebar").click();
    await expect(promptLink).toBeFocused();
    await page.goBack(); await ready(page);
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(8);
    await page.locator("#wireSearch").fill("Cedar handover");
    const hit = page.locator('.wire-search-hit').filter({ hasText: "Review the Cedar handover" }).first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(reader).toContainText("AccessDenied");
    await expect(reader).toContainText("WIRE interpretation");
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#wireSearch")).toHaveValue("Cedar handover");
});

test("heterogeneous summary cards stay readable in complete Light Dark narrow and enlarged compositions", { timeout: 60000 }, async t => {
    const { page } = await setup(t, "react", compactCardRecords());
    for (const [theme, width, scale] of [["light", 1440, 1], ["dark", 1440, 1], ["dark", 390, 1], ["light", 1024, 2]]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await chooseTheme(page, theme); await page.mouse.move(0, 0);
        await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running"));
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator("#activityList .card-glance-open")).toHaveCount(8);
        await expect(page.locator("#activityList")).not.toContainText(/WIRE interpretation|The call was saved as partial|Requested:/);
        await expect(page.locator("#activityList .card-outcome-face").first()).toHaveText("1 of 4 tool calls failed");
        await expect(page.locator("#activityList .card-problem-area")).toHaveCount(0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (proofs) {
            await page.screenshot({ path: path.join(proofs, `compact-after-${theme}-${width}-text${scale}-full.png`), fullPage: true });
            const first = page.locator("#activityList .activity-card").first();
            await first.screenshot({ path: path.join(proofs, `recognition-${theme}-${width}-text${scale}-row.png`) });
            await first.scrollIntoViewIfNeeded();
            await capture(page, `compact-after-${theme}-${width}-text${scale}-reading`);
        }
    }
    // The first row's recorded reason is read in the reader it opens.
    await page.locator("#activityList .card-glance-open").first().press("Enter");
    await expect(page.locator('#requestContent [data-tool-call-id="review-call-1"]')).toContainText("Recorded reason: ToolUnavailable");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("card dates sit in the details group and share its value edge when wide and wrapped", async t => {
    const { page } = await setup(t, "react", compactCardRecords());
    const card = page.locator("#activityList .activity-card").first();
    for (const [width, scale] of [[1440, 1], [390, 2]]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(n => { document.documentElement.style.fontSize = `${n * 100}%`; }, scale);
        await page.evaluate(() => document.fonts.ready);
        // The date leads the row's when column, with the author and source, and starts on the column's edge.
        const details = card.locator(".card-glance-when");
        await expect(details.locator(".request-card-time")).toHaveCount(1);
        if (proofs) {
            await mkdir(proofs,{recursive:true});
            await details.screenshot({path:path.join(proofs,`date-line-${width}.png`)});
        }
        const edges = await details.evaluate(column => {
            const time = column.querySelector(".request-card-time"), start = column.getBoundingClientRect().left + parseFloat(getComputedStyle(column).paddingInlineStart);
            return { first: column.firstElementChild === time, start, left: time.getBoundingClientRect().left,
                // Nothing in the column runs under the Hide control beside it.
                within: [...column.children].every(child => child.getBoundingClientRect().right <= Math.min(column.getBoundingClientRect().right,
                    column.parentElement.querySelector(".card-glance-tail").getBoundingClientRect().left) + 1),
                peers: [...column.children].map(child => child.className) };
        });
        assert.ok(edges.first && Math.abs(edges.left - edges.start) <= 1 && edges.within, `${width}: ${JSON.stringify(edges)}`);
        assert.ok(edges.peers.includes("request-card-author") && edges.peers.includes("request-card-source"), JSON.stringify(edges.peers));
    }
});

test("wrapped card identities keep their value edge, named counts and distinct origin and failure cues", { timeout: 90000 }, async t => {
    const records = compactCardRecords(), mixed = records[0], failed = mixed.toolCalls[1];
    records[1].userPrompt.status = "partial";
    records[1].userPrompt.text = "Review this reference:\n\n> https://example.invalid/" + "workshop-notes/".repeat(90);
    records[2].userPrompt.authorship = { actor: "unknown", basis: "missing-source" };
    records[2].toolCalls[0].apiResults = [{ index: 0, path: "/me/messages", statusCode: 403, evidenceLevel: "intermediary-reported" }];
    mixed.toolCalls.push(...Array.from({ length: 10 }, (_, i) => ({ ...mixed.toolCalls[0],
        toolCallId: `repeat-${i}`, startEventId: `repeat-start-${i}`, completionEventId: `repeat-end-${i}`, apiResults: [] })));
    mixed.toolCalls.push({ ...failed, tool: "workiq-search_paths", toolCallId: "prepare", startEventId: "prepare-start",
        completionEventId: "prepare-end", toolSucceeded: true, reportedOutcome: "succeeded", failureEvidence: undefined });
    const { page } = await setup(t, "react", records);
    const row = page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const failure = row.locator(".card-failure"), author = row.locator(".request-card-author");
    await expect(failure.locator(".card-outcome-face")).toHaveText("1 of 15 tool calls failed");
    await expect(row.locator(".card-glance-open")).toHaveAccessibleName(/\. Opens on its failed call$/);
    await expect(author).toContainText("Human prompt"); await expect(author.locator("svg")).toHaveCount(1);
    await expect(failure.locator(".card-failure-face svg")).toHaveCount(1);
    await expect(row.locator(".request-card-source")).toHaveText("GitHub Copilot app");
    await expect(page.locator("#activityList .request-card-author").filter({hasText:"Agent prompt"}).first()).toBeVisible();
    const partial = page.locator("#activityList .activity-card").filter({hasText:"Part of the prompt was retained."});
    const resultOnly = page.locator("#activityList .activity-card").filter({has:page.locator('.request-card-author[data-prompt-actor="unknown"]')});
    await expect(resultOnly).toHaveCount(1); await expect(resultOnly.locator(".card-failure")).toHaveCount(0);
    await expect(resultOnly.locator(".card-glance-outcome .result-tone-success")).toContainText("1 tool call completed");
    await expect(partial.locator(".card-quotation")).toHaveCount(0);
    // Named tool counts and returned-entry failures are read in the reader each row opens.
    const reader = page.locator("#requestContent");
    await row.locator(".card-glance-open").press("Enter");
    const names = await reader.locator(".reader-call-row .reader-tool-name").allTextContents();
    assert.equal(names.length, 15); assert.equal(names.filter(name => name === "workiq-fetch").length, 13);
    await expect(reader.locator('[data-tool-call-id="review-call-0"] .api-result-entry').nth(1)).toContainText("HTTP 403");
    await page.goBack(); await expect(row.locator(".card-glance-open")).toBeFocused();
    await resultOnly.locator(".card-glance-open").press("Enter");
    await expect(reader.locator(".api-result-entry").filter({hasText:"403"})).toHaveCount(1);
    await expect(reader.locator(".api-result-entry").filter({hasText:"403"})).toContainText("/me/messages");
    await page.goBack(); await expect(resultOnly.locator(".card-glance-open")).toBeFocused();
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const palette of Object.keys(palettes)) for (const mode of ["dark","light"]) {
        await chooseTheme(page, mode);
        await page.evaluate(id => document.documentElement.dataset.evidencePalette = id, palette);
        for (const [width, scale] of [[1440,1],[1170,1],[390,2]]) {
            await page.setViewportSize({width,height:1000}); await page.evaluate(n => document.documentElement.style.fontSize = `${n * 100}%`, scale);
            const measured = await row.evaluate(node => {
                const face = node.querySelector(".card-failure-face");
                return {paper:getComputedStyle(node.closest("#activityList")).backgroundColor,
                    failure:getComputedStyle(face).color, failPaper:getComputedStyle(face).backgroundColor,
                    author:getComputedStyle(node.querySelector(".request-card-author")).color,
                    clipped:node.scrollWidth > node.clientWidth + 1};
            });
            assert.equal(measured.clipped, false, `${palette}/${mode} ${width}: the row is not clipped`);
            assert.ok(contrast(measured.author,measured.paper)>=4.5 && contrast(measured.failure,measured.failPaper)>=4.5, JSON.stringify(measured));
            const clipped = await partial.locator(".card-excerpt").evaluate(n => n.clientHeight < n.scrollHeight && n.clientHeight <= parseFloat(getComputedStyle(n).lineHeight)*4+1);
            assert.ok(clipped, "An incomplete URL and quotation cannot grow past the home preview.");
            const slots = await page.locator("#activityList .card-glance-outcome:has(.card-outcome)").evaluateAll(nodes => nodes.map(n => {
                const r=n.getBoundingClientRect(), status=n.querySelector(".card-outcome"), face=status.firstElementChild, b=face.getBoundingClientRect();
                return {x:b.x-r.x, y:b.y-r.y, ink:getComputedStyle(face).color, paper:getComputedStyle(face).backgroundColor, key:status.className};
            }));
            const success = slots.find(s=>s.key.includes("result-tone-success")), failed = slots.find(s=>s.key.includes("result-tone-failure"));
            assert.ok(Math.abs(success.x-failed.x)<1 && Math.abs(success.y-failed.y)<1, `${palette}/${mode}: stable outcome slot at ${width}`);
            assert.ok(contrast(success.ink,success.paper)>=4.5 && contrast(failed.ink,failed.paper)>=4.5);
        }
    }
});

test("reading a retained prompt never paints or underlines the passage or floats a title over it", async t => {
    const { page } = await setup(t, "react", compactCardRecords());
    const card = page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const link = card.locator(".card-glance-open");
    const passage = card.locator(".card-excerpt"), original = await passage.textContent();
    for (const [mode, width, scale] of [["light", 1440, 1], ["dark", 390, 2]]) {
        await chooseTheme(page, mode); await page.setViewportSize({width, height: 900});
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await passage.scrollIntoViewIfNeeded(); await passage.hover(); await capture(page, `reading-action-${mode}`);
        const area = await passage.boundingBox();
        await expect(passage).toHaveCSS("background-color","rgba(0, 0, 0, 0)",{timeout:1000});
        await expect(passage).toHaveCSS("text-decoration-line","none");
        assert.equal(await passage.getAttribute("title"),null);
        await page.mouse.down();
        try {
            await expect(passage).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
            assert.deepEqual(await passage.boundingBox(),area);
        } finally { await page.mouse.move(0, 0); await page.mouse.up(); }
        await link.focus(); await page.keyboard.press("Enter");
        const reader = page.locator("#requestContent");
        await reader.getByRole("navigation", { name: "In this interaction" }).getByRole("button", { name: "Prompt", exact: true }).click();
        await expect(reader.locator('[data-reader-section="prompt"] .full-text-content')).toHaveText(original);
        await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
            value: { writeText: async text => window.copiedPrompt = text } }));
        await reader.getByRole("button", { name: "Copy prompt", exact: true }).click();
        assert.equal(await page.evaluate(() => window.copiedPrompt), original);
        await page.goBack(); await expect(link).toBeFocused();
    }
});

test("decorated selected values and list options align their glyph to the first label line", async t => {
    const {page} = await setup(t, "react", compactCardRecords());
    await openAnalyzeFilters(page);
    await selectActivityOption(page, "promptAuthorFilter", "agent");
    await selectActivityOption(page, "outcomeFilter", "failure");
    await ready(page);
    const trigger = page.locator("#promptAuthorFilter-control");
    async function spacing(value) {
        return value.evaluate(node => {
            const icon = node.querySelector("svg").getBoundingClientRect(), text = node.lastElementChild;
            const label = text.getBoundingClientRect(), height = parseFloat(getComputedStyle(node).lineHeight);
            return {gap:label.left-icon.right, offset:icon.y+icon.height/2-label.y-height/2, width:icon.width};
        });
    }
    for (const [width,scale] of [[1440,1],[390,2]]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await trigger.scrollIntoViewIfNeeded(); await capture(page, `decorated-filters-${width}`);
        const author = await spacing(trigger.locator(".select-value"));
        const outcome = await spacing(page.locator("#outcomeFilter-control .select-value"));
        assert.ok(author.gap >= 6 && Math.abs(author.gap - outcome.gap) <= 1, JSON.stringify({author,outcome}));
        assert.ok(Math.abs(author.width - outcome.width) <= 1 && Math.abs(author.offset) <= 1.5, JSON.stringify({author,outcome}));
        await trigger.focus(); await page.keyboard.press("Enter");
        const active = page.locator('.select-popup [data-value="agent"]');
        await active.hover(); await expect(active).toHaveAttribute("aria-selected","true");
        const row = await spacing(active.locator(".select-option-label"));
        assert.ok(Math.abs(row.gap-author.gap) <= 1 && Math.abs(row.width-author.width) <= 1);
        await page.keyboard.press("Escape"); await expect(trigger).toBeFocused();
    }
});

test("exact evidence links keep hover and press paint off the full hit target", async t => {
    const { page } = await setup(t, "react", compactCardRecords());
    const card = page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    // The row's single link replaces the card's evidence links; the failed call and the returned HTTP 403 are read in the reader.
    const link = card.locator(".card-glance-open"), when = card.locator(".card-glance-when");
    await expect(card.locator(".returned-issue-ink,a.card-failure,.card-outcome a")).toHaveCount(0);
    for (const [mode, width, scale] of [["light", 1440, 1], ["dark", 390, 2]]) {
        await page.setViewportSize({width, height: 900});
        await chooseTheme(page, mode);
        await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; }, scale);
        await link.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        await expect(link).toHaveAccessibleName(/^Open interaction: .*\. Opens on its failed call$/);
        await when.hover();
        if (proofs) { await mkdir(proofs, {recursive:true}); await card.screenshot({path:path.join(proofs, `evidence-hover-${mode}.png`)}); await when.hover(); }
        const box = await link.boundingBox();
        assert.ok(box.height >= 44 && box.width >= 44);
        await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)", {timeout: 1000});
        await expect(link).toHaveCSS("text-decoration-line", "none");
        await page.mouse.down();
        try {
            assert.deepEqual(await link.boundingBox(), box);
            await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        } finally { await page.mouse.move(0, 0); await page.mouse.up(); }
        await link.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
        assert.ok(await link.evaluate(n => n.matches(":focus-visible") && parseFloat(getComputedStyle(n).outlineWidth) >= 2));
        await page.keyboard.press("Enter");
        // A single failed call opens the reader on that call.
        await expect(page.locator('#requestContent [data-tool-call-id="review-call-1"]')).toBeFocused();
        await expect(page.locator('#requestContent [data-tool-call-id="review-call-1"] .call-heading')).toBeInViewport();
        await expect(page.locator('#requestContent [data-tool-call-id="review-call-0"] .api-result-entry').nth(1)).toContainText("403");
        await page.goBack(); await expect(link).toBeFocused();
    }
});

test("the failed outcome shows a tip without changing size and restores focus on close and Back", {timeout:60000}, async t => {
    const {page} = await setup(t,"react",compactCardRecords());
    const row=page.locator('#activityList [data-view-key="request:review-plural-activity"]');
    const panel=row.locator(".card-glance-open"), when=row.locator(".card-glance-when");
    // The badge says how many of the card's calls failed, so no separate count line repeats it.
    await expect(row.locator(".request-card-count")).toHaveCount(0);
    await expect(row.locator(".card-outcome-face")).toHaveText("1 of 4 tool calls failed");
    const settle=()=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=="running" || a.effect?.getTiming().iterations===Infinity));
    await panel.scrollIntoViewIfNeeded(); await settle(); await expect(panel).toHaveAccessibleName(/^Open interaction: .*\. Opens on its failed call$/);
    const initial=await panel.boundingBox(); await when.hover(); await page.mouse.down();
    assert.deepEqual(await panel.boundingBox(),initial);
    await page.mouse.up(); await expect(panel).toHaveAttribute("aria-expanded","true"); await settle();
    await expect(row).toHaveAttribute("data-detail-active", "");
    await expect(page.locator('[data-tool-call-id="review-call-1"]')).toBeFocused();
    await expect(page.locator('[data-tool-call-id="review-call-1"] .call-heading')).toBeInViewport();
    const calls=page.locator('[data-reader-section="activity"] .reader-call-row');
    for (const [ordinal,key] of [[0,"success"],[1,"failure"],[2,"partial"],[3,"unknown"]]) {
        const toggle=calls.nth(ordinal).locator(".reader-call-toggle");
        await expect(toggle.locator(".reader-call-identity-line + .reader-call-summary")).toHaveCount(1);
        await expect(toggle.locator(`.recorded-result[data-outcome="${key}"]`)).toHaveCount(1);
    }
    await expect(calls.nth(0).locator(".api-result-entry").nth(1)).toContainText("403");
    await page.keyboard.press("Escape"); await expect(panel).toHaveAttribute("aria-expanded","false");
    await expect(panel).toBeFocused(); await settle();
    const cdp=await page.context().newCDPSession(page);
    try {
        await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
        await page.setViewportSize({width:390,height:844}); await panel.scrollIntoViewIfNeeded(); await settle();
        async function tap(target) {
            await target.scrollIntoViewIfNeeded();
            const box=await target.boundingBox();
            await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
            await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        }
        await tap(when);
        await expect(page.locator("#contextSidebar[open]")).toBeVisible();
        await expect(page.locator('#requestContent [data-tool-call-id="review-call-0"] .api-result-entry').nth(1)).toContainText("403");
        await page.locator("#closeContextSidebar").click(); await expect(panel).toBeFocused();
    } finally {await cdp.detach();}
});

test("partial outcome opens the exact retained call and explains its limited provenance", async t => {
    const { page } = await setup(t, "react", reviewRecords());
    const card = page.locator('#outcomeChart [data-percentage-card="outcomes"]');
    await expect(card.locator(".percentage-total-value")).toHaveText("244");
    await expect(card.locator('li[data-category="partial"]')).toHaveAttribute("data-count", "1");
    await card.locator('li[data-category="partial"] a').click(); await ready(page);
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(1);
    await page.locator("#activityList .card-glance-open").press("Enter");
    const call = page.locator('#contextSidebar [data-tool-call-id="review-call-2"]').first();
    await expect(call).toContainText("The call was saved as partial.");
    await expect(call).toContainText("That flag alone does not say which part completed.");
    await expect(call).toContainText("No completion event or end time is retained.");
    await expect(call).toContainText("Tool-reported HTTP 200");
    await expect(call).toContainText("No status recorded");
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#activityList .card-glance-open")).toHaveCount(1);
    await expect(card.locator('li[data-category="partial"]')).toHaveAttribute("data-count", "1");
});

test("the richer review fixture satisfies the unchanged report privacy producer contract", () => {
    const records = reviewRecords(), scan = scanSourceForExport(records, Buffer.alloc(32, 7));
    assert.equal(scan.allSelectedFieldsScanned, true);
    assert.equal(scan.toolArgumentObjects, records.reduce((sum, record) => sum + record.toolCalls.length, 0));
    assert.equal(scan.selectedScenarioCount, records.length);
});

test("the populated overview gives its total breathing room, completes its own divider and uses sentence-case headings", async t => {
    const { page } = await setup(t);
    const geometry = await overviewGeometry(page), defects = [];
    assert.ok(geometry.ring, "The reproduced wide overview must actually show the donut.");
    if (Math.min(geometry.ring.value.clearance, geometry.ring.unit.clearance) < 4) {
        defects.push(`Total/unit lacks one 4px spacing step inside the painted ring: ${JSON.stringify(geometry.ring)}`);
    }
    if (geometry.divider.inline > 0) {
        const gap = geometry.grid.bottom - geometry.gridBorder.bottom - geometry.summary.bottom;
        if (Math.abs(gap) > 1) defects.push(`The overview's own divider ends ${gap}px before its enclosing frame.`);
    }
    const uppercase = geometry.headings.filter(heading => heading.transform === "uppercase");
    if (uppercase.length) defects.push(`Screen headings are forced uppercase: ${uppercase.map(heading => heading.text).join(", ")}`);
    assert.deepEqual(defects, []);
});

test("the normal-entry overview keeps a long total readable in both themes", { timeout: 60000 }, async t => {
    const { page } = await setup(t, "react", frontendRecords(1000));
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        const geometry = await overviewGeometry(page);
        assert.equal(geometry.ring.value.text, "1,000");
        assert.ok(Math.min(geometry.ring.value.clearance, geometry.ring.unit.clearance) >= 4, JSON.stringify(geometry.ring));
        await capture(page, "visual-long-total-" + theme);
    }
});

test("the prompt leads and a separate evidence link names the scoped failure", async t => {
    const { page } = await setup(t);
    await selectActivityOption(page, "outcomeFilter", "failure"); await closeAnalyzeFilters(page);
    await ready(page);
    // On the glance row the prompt column comes before the outcome column, at reading size.
    const geometry = await page.locator("#activityList .activity-card").first().evaluate(node => {
        const box = selector => node.querySelector(selector).getBoundingClientRect();
        return { gap: box(".card-outcome").left - box(".request-card-prompt").right, top: Math.abs(box(".card-glance-outcome").top - box(".card-glance-prompt").top),
            promptSize: parseFloat(getComputedStyle(node.querySelector(".request-card-prompt")).fontSize),
            contextSize: parseFloat(getComputedStyle(node.querySelector(".card-outcome")).fontSize) };
    });
    assert.ok(geometry.gap >= 0 && geometry.top <= 1 && geometry.promptSize > geometry.contextSize, JSON.stringify(geometry));
    await expect(page.locator("#activityList .activity-card").first().locator(".request-card-exception").first()).toContainText(/failed/);
    await expect(page.locator("#activityList")).not.toContainText(/WIRE interpretation|Requested:/);
    await capture(page, "visual-failure-rows");
});

test("a failed call keeps its returned entries in order and gives the concrete diagnostic once", async t => {
    const records = compactCardRecords(), [scenario] = records;
    const call = scenario.toolCalls[0];
    const message = "Syntax error: character ':' is not valid at position 16 in 'tag:cedar:review'.";
    Object.assign(call, { durationMs: 2422, reportedOutcome: "failed", toolSucceeded: false,
        failureEvidence: { version: 1, reason: "error-code-recorded", code: "BadRequest" },
        apiResults: [{ index: 0, statusCode: 200 }, { index: 1, statusCode: 400, errorCode: "BadRequest",
            errorDiagnostic: { version: 1, status: "recorded", source: "result-error", code: "BadRequest", message, details: [] } }] });
    const { page } = await setup(t, "react", records);
    const jump = page.locator('#activityList [data-view-key="request:review-plural-activity"] .card-glance-open');
    await expect(jump).toHaveAccessibleName(/\. Opens on its failed calls$/);
    await jump.press("Enter");
    const parent = page.locator('#requestContent [data-tool-call-id="review-call-0"]');
    await expect(parent.locator(".reader-call-duration")).toHaveText("Call duration: 2.422 s");
    await expect(parent.locator(".api-result-entry .recorded-result-label")).toHaveText([
        /Returned entry 1: Tool-reported HTTP 200/, /Returned entry 2: Tool-reported HTTP 400: BadRequest/,
    ]);
    await expect(parent.locator(".reader-batch-gap")).toHaveText("No per-entry paths or durations were recorded for this batch.");
    await expect(parent).not.toContainText("This status alone does not identify");
    const selected = parent.locator(".api-result-entry").nth(1);
    // Both failed calls open together; this one keeps its returned entries in order.
    await expect(page.locator('#requestContent [data-reader-section="activity"] .reader-section-heading')).toContainText("2 failed calls");
    await expect(selected.locator(".reader-entry-problem")).toHaveText("Invalid colon at position 16.");
    assert.ok(!(await parent.innerText()).includes(message));
    await selected.getByText("Full diagnostic", { exact: true }).click();
    await expect(selected.locator(".reader-error-message")).toHaveText(message);
    await page.goBack(); await expect(jump).toBeFocused();
});

test("plural reading groups call identities and each call's returned evidence without singleton paging", async t => {
    const { page } = await setup(t, "react", reviewRecords());
    await page.locator('#activityList [data-view-key="request:review-plural-activity"] .card-glance-open').press("Enter");
    const calls = page.locator('#requestContent [data-reader-section=activity] .reader-call-row');
    await expect(calls).toHaveCount(4);
    await expect(calls.first().locator(".reader-call-identity-line")).toContainText("Call #1");
    await expect(calls.first().locator(".returned-api-entries")).toContainText("AccessDenied");
    await expect(calls.nth(2).locator(".returned-api-entries")).toContainText("No path returned for this batch entry.");
    await expect(page.locator("#requestContent .returned-api-entries .list-pager")).toHaveCount(0);
    await expect(page.locator("#requestContent .returned-entries-heading")).toHaveCount(2);
    await capture(page, "visual-reader-plural");
    for (const theme of ["light", "dark"]) {
        await page.locator("#closeContextSidebar").click();
        await page.setViewportSize({ width: 1440, height: 1000 });
        await chooseTheme(page, theme);
        await page.locator('#activityList [data-view-key="request:review-plural-activity"] .card-glance-open').press("Enter");
        await page.setViewportSize({ width: 390, height: 844 });
        await calls.nth(2).locator(".reader-call-toggle").evaluate(node => node.scrollIntoView({ block: "start" }));
        await capture(page, "visual-reader-long-narrow-" + theme);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        await page.setViewportSize({ width: 1024, height: 1000 });
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await calls.nth(2).locator(".reader-call-toggle").evaluate(node => node.scrollIntoView({ block: "start" }));
        await capture(page, "visual-reader-long-enlarged-" + theme);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator('#activityList [data-view-key="request:review-plural-activity"] .card-glance-open')).toBeFocused();
});

test("narrow outcomes align three readable rows and four breakdowns form paired columns", async t => {
    const { page } = await setup(t);
    const columns = await page.locator("#frontendBreakdowns .percentage-card").evaluateAll(nodes =>
        [...new Set(nodes.map(node => Math.round(node.getBoundingClientRect().left)))]);
    assert.equal(columns.length, 2);
    await page.setViewportSize({ width: 390, height: 844 });
    const rows = await page.locator("#outcomeChart .percentage-legend-row").evaluateAll(nodes =>
        nodes.map(node => { const box = node.getBoundingClientRect(); return { left: box.left, top: box.top, bottom: box.bottom }; }));
    assert.equal(new Set(rows.map(row => Math.round(row.left))).size, 1);
    assert.ok(rows.every((row, i) => !i || row.top >= rows[i - 1].bottom));
    await expect(page.locator("#activityList article").first().locator(".request-card-prompt")).toBeVisible();
    await capture(page, "visual-analyze-mobile");
});

test("Trends exact evidence is recognizable before opening and Compare keeps both periods compact", async t => {
    const { page } = await setup(t, "react", reviewRecords());
    await navigateMain(page, "trends");
    await page.getByRole("button", { name: "Charts", exact: true }).click();
    await page.locator("#trendsPeriod").click();
    await page.locator("#trendsView").getByRole("button", { name: "Custom dates", exact: true }).click();
    await page.getByLabel("Trends from", { exact: true }).fill("2026-11-10");
    await page.getByLabel("Trends to", { exact: true }).fill("2026-11-16");
    await page.getByRole("button", { name: "Apply dates", exact: true }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Tool usage", exact: true }).click();
    await page.locator(".trends-panel[data-family=tools] .trends-plot").getByRole("button", { name: /Nov 15.*fetch,/ }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "View 23 calls", exact: true }).click();
    const links = page.locator(".trends-evidence-row a");
    await expect(links).toHaveCount(23);
    assert.ok(new Set(await links.allTextContents()).size > 1);
    await expect(links.first().locator(".trends-evidence-time")).toContainText("Call started:");
    await expect(links.first().locator(".trends-evidence-time")).toContainText("Nov 15, 2026");
    await capture(page, "visual-trends-evidence");
    await links.first().click();
    await expect(page.locator("#contextSidebar[open]")).toBeVisible();
    await expect(page.locator("#selectedCall")).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.has("call"), false);
    await page.locator("#closeContextSidebar").click();
    await navigateMain(page, "compare");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".compare-period-key p")).toHaveCount(2);
    const buttons = await page.locator(".comparison-chart-views button").evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().top));
    assert.equal(new Set(buttons.map(Math.round)).size, 1);
    await capture(page, "visual-compare-mobile");
});

test("peer destinations show their own date basis and consistent heading typography", async t => {
    const { page, runtime } = await setup(t);
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const headers = [];
        for (const target of ["reports", "trends?period=custom&from=2026-11-10&to=2026-11-16",
            "compare?aFrom=2026-11-03&aTo=2026-11-09&bFrom=2026-11-10&bTo=2026-11-16"]) {
            await page.goto(runtime.url + target);
            await ready(page);
            if (target === "reports") await expect(page.locator("#reportDeskDates")).toHaveText(/\d.*\d{4}/);
            if (target.startsWith("trends")) await expect(page.locator("#trendsPeriod")).toContainText("Nov 10–16, 2026");
            if (target.startsWith("compare")) await expect(page.locator(".compare-period-key")).toContainText(/Nov 3–9, 2026.*Nov 10–16, 2026/);
            await expect(page.locator("#pageIntro")).toBeHidden();
            headers.push(await page.locator("#pageTitle").evaluate(title => ({
                font: getComputedStyle(title).fontSize,
                icon: title.querySelector("svg").getBoundingClientRect().width,
            })));
        }
        assert.deepEqual(headers[0], headers[1]);
        assert.deepEqual(headers[0], headers[2]);
    }
});

test("the selected evaluation layout retains complete membership, native reading, paging and peer routes", { timeout: 60000 }, async t => {
    const { page, requests } = await setup(t);
    await expect(page.locator("#activityListSummary")).toContainText("240 interactions");
    const heading = await page.locator("#pageTitle").boundingBox();
    assert.ok(heading.width > 60 && heading.height > 25, "Analyze keeps its visible page heading.");
    const order = await page.evaluate(() => {
        const box = id => document.getElementById(id).getBoundingClientRect();
        return { overview: box("homeView").top, rows: box("activityView").top, breakdowns: box("frontendBreakdowns").top };
    });
    assert.ok(order.overview < order.rows && order.rows < order.breakdowns);
    await expect(page.locator("#analyzeResultCommands #analyzeToolbar #openAnalyzeFilters")).toBeVisible();
    await expect(page.locator("#pageIntro")).toBeHidden();
    await expect(page.locator("#analyzeResultCommands #analyzeScopeSummary #analyzeScopeCaption")).toContainText("Nov 10–16, 2026");
    await expect(page.locator("#activityListScope")).toBeHidden();
    await expect(page.locator("#activityList .activity-card")).toHaveCount(8);
    await capture(page, "react-analyze-light");
    await page.locator("#activityPager").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator("#activityPager")).toContainText("9-16 of 240");
    const link = page.locator("#activityList .card-glance-open").first();
    const origin = page.url(), name = await link.getAttribute("aria-label"), reads = requests.filter(url => url === "/api/snapshot").length;
    await link.evaluate(node => { window.retainedActivityLink = node; });
    await link.press("Enter");
    await expect(page.locator("#contextSidebar[open]")).toBeVisible();
    await capture(page, "react-reader-light");
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
    await expect(page).toHaveURL(origin);
    await expect(page.locator("#activityPager")).toContainText("9-16 of 240");
    await expect(link).toHaveAccessibleName(name);
    await expect(link).toBeFocused();
    if (requests.filter(url => url === "/api/snapshot").length === reads) {
        assert.equal(await page.evaluate(() => window.retainedActivityLink === document.querySelector("#activityList .card-glance-open")), true);
    }
    for (const destination of ["trends", "reports", "settings", "compare"]) {
        await navigateMain(page, destination);
        await expect(page.locator("#frontendBreakdowns")).toBeHidden();
    }
    await navigateMain(page, "analyze");
    await ready(page);
    await expect(page.locator("#frontendBreakdowns")).toBeVisible();
    await chooseTheme(page, "dark");
    await page.locator("#activityList .card-glance-open").first().press("Enter");
    await expect(page.locator("#contextSidebar[open]")).toBeVisible();
    await capture(page, "react-reader-dark");
    await page.locator("#closeContextSidebar").click();
    await page.setViewportSize({ width: 768, height: 1000 });
    await page.evaluate(() => scrollTo(0, 0));
    await capture(page, "react-analyze-narrow");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.evaluate(() => { window.originalBrand = document.getElementById("shellBrand"); window.originalSearch = document.getElementById("wireSearch"); });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#navigationToggle").click();
    await expect(page.locator("#navigationDrawer")).toBeVisible();
    await page.locator("#closeNavigation").click();
    await capture(page, "react-analyze-mobile");
    assert.equal(await page.evaluate(() => document.getElementById("shellBrand") === window.originalBrand
        && document.getElementById("wireSearch") === window.originalSearch), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.setViewportSize({ width: 1024, height: 1000 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; scrollTo(0, 0); });
    await capture(page, "react-analyze-enlarged");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
});

test("closing the interaction reader retires its retained response host", async t => {
    const { page } = await setup(t);
    await page.locator("#activityList .card-glance-open").first().press("Enter");
    const response = page.locator("#requestContent .reader-response-availability").first();
    await expect(response).toContainText("No assistant reply was saved");
    await response.evaluate(node => { window.retiredResponseHost = node; });
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
    assert.deepEqual(await page.evaluate(() => ({
        text: window.retiredResponseHost.textContent,
        identity: window.retiredResponseHost.getAttribute("data-context-group"),
        insight: window.retiredResponseHost.getAttribute("data-insight-key"),
    })), { text: "", identity: null, insight: null });
});

test("repeated complete journeys retain one shell and retire prior private presentations", { timeout: 120000 }, async t => {
    const { page } = await setup(t);
    const cdp = await page.context().newCDPSession(page);
    await page.evaluate(() => {
        window.shellNodes = ["wireReactShell", "shellBrand", "navigationContent", "wireAccountEntry", "wireSearch",
            "analyzeFilterPanel", "contextSidebarBody"].map(id => [id, document.getElementById(id)]);
    });
    async function cycle() {
        await selectActivityOption(page, "toolFilter", "workiq-fetch");
        await closeAnalyzeFilters(page); await ready(page);
        await expect(page.locator("#activityListSummary")).toContainText("160 interactions");
        await page.locator("#activityList .card-glance-open").first().press("Enter");
        await expect(page.locator("#contextSidebar[open]")).toBeVisible();
        await page.locator("#closeContextSidebar").click();
        await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
        await page.locator("#wireSearch").fill("Cedar");
        const hit = page.locator(".wire-search-hit[data-search-type=interaction]").first();
        await expect(hit).toBeVisible();
        await hit.focus(); await hit.press("Enter");
        await expect(page.locator("#contextSidebar[open]")).toBeVisible();
        await page.locator("#closeContextSidebar").click();
        await expect(hit).toBeFocused();
        await page.locator("#wireSearchClear").click();
        await selectActivityOption(page, "toolFilter", "all");
        await closeAnalyzeFilters(page); await ready(page);
        await expect(page.locator("#activityListSummary")).toContainText("240 interactions");
        await navigateMain(page, "trends");
        await navigateMain(page, "settings");
        await navigateMain(page, "analyze"); await ready(page);
    }
    async function measure() {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await cdp.send("HeapProfiler.collectGarbage");
        return { ...await cdp.send("Memory.getDOMCounters"), ...await cdp.send("Runtime.getHeapUsage"),
            ...await page.evaluate(() => {
                const types = {}, walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
                while (walker.nextNode()) {
                    const node = walker.currentNode;
                    types[node.nodeType] = (types[node.nodeType] || 0) + 1;
                }
                return { connectedTypes: types };
            }) };
    }
    await cycle();
    const measurements = [{ phase: "warm", ...await measure() }];
    for (const phase of ["first-repeat", "second-repeat"]) {
        for (let count = 0; count < 3; count++) await cycle();
        measurements.push({ phase, ...await measure() });
    }
    const detached = await cdp.send("DOM.getDetachedDomNodes");
    const retiredResponseHosts = detached.detachedNodes.filter(({ treeNode }) => {
        const index = treeNode.attributes?.indexOf("class") ?? -1;
        return index >= 0 && treeNode.attributes[index + 1].split(" ").includes("reader-response-availability");
    }).length;
    assert.equal(retiredResponseHosts, 0, "Closed response presenters must not remain retained by their adapter.");
    assert.equal(await page.evaluate(() => window.shellNodes.every(([id, node]) => document.getElementById(id) === node)), true);
    await expect(page.locator("#wireReactShell")).toHaveCount(1);
    await expect(page.locator("#wireSearch")).toHaveCount(1);
    await expect(page.locator("#contextSidebar")).toHaveCount(1);
    if (proofs) {
        await mkdir(proofs, { recursive: true });
        await writeFile(path.join(proofs, "lifecycle-measurements.json"), JSON.stringify({ measurements, retiredResponseHosts }, null, 2));
    }
    t.diagnostic(JSON.stringify(measurements));
    assert.deepEqual(measurements.at(-1).connectedTypes, measurements.at(-2).connectedTypes);
    assert.equal(measurements.at(-1).jsEventListeners, measurements.at(-2).jsEventListeners);
    assert.equal(measurements.at(-1).documents, measurements.at(-2).documents);
    await cdp.detach();
});

test("accepted filters retire old row handlers and preserve the prior scope during a failed read", { timeout: 45000 }, async t => {
    const { page } = await setup(t);
    await page.locator("#activityList .card-glance-open").first().evaluate(node => {
        window.retiredActivityLink = node;
        window.retiredActivityURL = node.getAttributeNode("href");
    });

    await selectActivityOption(page, "toolFilter", "workiq-fetch");
    await closeAnalyzeFilters(page); await ready(page);
    await expect(page.locator("#activityListSummary")).toContainText("160 interactions");
    const location = page.url();
    assert.equal(await page.evaluate(() => window.retiredActivityURL.value), "");
    await page.evaluate(() => window.retiredActivityLink.click());
    assert.equal(page.url(), location, "A removed row cannot reopen a retired selection.");
    const accepted = await page.locator("#activityListSummary").textContent();
    await page.route("**/api/snapshot", route => route.fulfill({ status: 503, json: { error: "Invented stored read unavailable." } }), { times: 1 });
    await selectActivityOption(page, "toolFilter", "workiq-retrieve");
    await closeAnalyzeFilters(page);
    await expect(page.locator("#message")).toContainText("Invented stored read unavailable.");
    await expect(page.locator("#activityListSummary")).toHaveText(accepted);
});

test("a failed activity presenter remains explicit through later accepted reads", { timeout: 45000 }, async t => {
    const { page } = await setup(t);
    await page.evaluate(() => {
        const append = Element.prototype.append;
        Element.prototype.append = function (...nodes) {
            if (this.classList.contains("frontend-record-slot")) {
                Element.prototype.append = append;
                throw new Error("Invented activity mounting failure.");
            }
            return append.apply(this, nodes);
        };
    });
    await selectActivityOption(page, "toolFilter", "workiq-fetch");
    await closeAnalyzeFilters(page); await ready(page);
    await expect(page.locator("#message")).toContainText("Reload this panel.");
    await expect(page.locator("#activityList .request-card-open")).toHaveCount(0);
    await selectActivityOption(page, "toolFilter", "workiq-retrieve");
    await closeAnalyzeFilters(page); await ready(page);
    await expect(page.locator("#message")).toBeVisible();
    await expect(page.locator("#message")).toContainText("Recorded activity could not be displayed safely.");
    await expect(page.locator("#activityListSummary")).toHaveText("Recorded activity unavailable.");
});

test("a delayed filter read cannot reclaim a newer peer destination or its accepted origin", { timeout: 45000 }, async t => {
    const { page } = await setup(t);
    let release, observed, delivered;
    const gate = new Promise(resolve => { release = resolve; });
    const held = new Promise(resolve => { observed = resolve; });
    const sent = new Promise(resolve => { delivered = resolve; });
    let intercepted = false;
    await page.route("**/api/snapshot", async route => {
        if (intercepted) return route.continue();
        intercepted = true;
        const response = await route.fetch();
        observed();
        await gate;
        await route.fulfill({ response });
        delivered();
    });
    try {
        await selectActivityOption(page, "toolFilter", "workiq-fetch");
        await closeAnalyzeFilters(page);
        await held;
        await expect(page.locator("#activityListSummary")).toContainText("240 interactions");
        await navigateMain(page, "settings");
        await expect(page.locator("#pageTitle")).toHaveText("Settings");
        release(); await sent;
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(page.locator("#pageTitle")).toHaveText("Settings");
        await navigateMain(page, "analyze"); await ready(page);
        await expect(page.locator("#activityListSummary")).toContainText("240 interactions");
    } finally { release(); }
});

test("literal Search opens its exact interaction and returns to the current query through the React view", { timeout: 45000 }, async t => {
    const { page } = await setup(t), input = page.locator("#wireSearch");
    const origin = page.url();
    await input.fill("Cedar");
    const hit = page.locator(".wire-search-hit[data-search-type=interaction]").first();
    await expect(hit).toBeVisible();
    await expect(hit.locator("mark").first()).toHaveText(/Cedar/i);
    assert.equal(page.url(), origin);
    await hit.focus(); await hit.press("Enter");
    await expect(page.locator("#contextSidebar[open]")).toBeVisible();
    await expect(page.locator("#requestContent")).toContainText("Cedar");
    assert.deepEqual([new URL(page.url()).pathname, new URL(page.url()).hash], ["/request", ""]);
    assert.doesNotMatch(await page.evaluate(() => location.href + JSON.stringify(history.state)), /Cedar|review-call|search-0/i);
    await page.goBack();
    await expect(input).toHaveValue("Cedar");
    await expect(hit).toBeFocused();
    await capture(page, "react-search-return");
    await input.fill("no retained text matches this invented phrase");
    await expect(page.locator(".wire-search-hit")).toHaveCount(0);
    assert.ok(!page.url().includes("Cedar"));
});

test("delivery measurements distinguish the bundled control from the React evaluation without inventing a speed budget", { timeout: 45000 }, async t => {
    const measurements = [];
    for (const frontend of ["bundled", "react"]) {
        const { page, htmlBytes, browserVersion } = await setup(t, frontend);
        await page.locator("#wireSearch").fill("Cedar");
        await expect(page.locator(".wire-search-hit").first()).toBeVisible();
        measurements.push({ frontend, browser: process.env.WIRE_FRONTEND_BROWSER ?? "chromium", htmlBytes, browserVersion, ...await page.evaluate(() => {
            const navigation = performance.getEntriesByType("navigation")[0];
            const scripts = performance.getEntriesByType("resource").filter(entry => new URL(entry.name).pathname.startsWith("/assets/client/"));
            return { ...window.frontendMeasurements, domInteractiveMs: navigation.domInteractive, domContentLoadedMs: navigation.domContentLoadedEventEnd,
                clientAssetBytes: scripts.reduce((sum, entry) => sum + entry.decodedBodySize, 0) };
        }) });
    }
    if (proofs) {
        await mkdir(proofs, { recursive: true });
        await writeFile(path.join(proofs, "delivery-measurements.json"), JSON.stringify(measurements, null, 2));
    }
    t.diagnostic(JSON.stringify(measurements));
});
