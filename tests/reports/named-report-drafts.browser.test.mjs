import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { privateFixture, fixture, navigateMain } from "../support/helpers.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { createExportController } from "../../lib/export.mjs";
import { startServer } from "../../lib/server.mjs";
import { loadBoardState, replaceEvidence, updateBoardState } from "../../lib/store.mjs";
import { contrast } from "../support/color-measurements.mjs";
import { palettes } from "../../web/theme.mjs";

test("Analyze keeps adjacent cards' call actions with their identities even when the prompt has a long problem", async t => {
    const records = [fixture("layout-problem"), fixture("layout-operations"), fixture("layout-sparse")];
    const prompts = ["Check the workshop timetable against my mail and calendar. Find the invitation with the updated room and tell me which decisions still need a reply.",
        "Find the people on the release thread and prepare a reply to everyone. Leave it as a draft.", "Find the agenda for Monday."];
    const calls = [
        [["ask", {question:"Check the workshop"}, 3], ["fetch", {entityUrls:["/me/messages","/me/calendar/events"]}, 5]],
        [["fetch", {entityUrls:["/me/messages","/me/people"]}, 4], ["do_action", {actionUrl:"/me/messages/{id}/createReplyAll"}, 1],
            ["do_action", {actionUrl:"/me/translateExchangeIds"}, 1]],
        [["fetch", {entityUrls:["/me/calendar/events"]}, 1]],
    ];
    records.forEach((record,i) => {
        record.capturedAt = `2026-11-16T1${8-i}:00:00Z`;
        record.userPrompt = {text:prompts[i],status:"full",sourceTimestamp:record.capturedAt,authorship:{actor:"user",basis:"source-user"}};
        record.toolCalls = calls[i].flatMap(([tool,requestArgs,n],group) => Array.from({length:n},(_,j) => ({
            tool:`workiq-${tool}`,requestArgs,toolCallId:`layout-${i}-${group}-${j}`,startEventId:`start-${i}-${group}-${j}`,
            startedAt:record.capturedAt,reportedOutcome:!i && !group ? "failed" : "succeeded",toolSucceeded:!!(i || group),apiResults:[],
            ...(!i && !group ? {failureEvidence:{version:1,reason:"error-code-recorded",code:"ToolUnavailable",
                messageStatus:"text-excluded"}} : {}),
        })));
    });
    const cleanup = [], {context} = await privateFixture({after:f => cleanup.push(f)},records);
    let access, server, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async()=>{await browser?.close();await server?.close();await access?.close();for(const f of cleanup.reverse())await f();});
    access = await createCopilotRuntimeAccess(context);
    server = await startServer(context,createExportController(context),{port:0,frontend:"react",access,collector:{timers:false}});
    browser=await chromium.launch(); const page=await browser.newPage({reducedMotion:"reduce",timezoneId:"UTC"});
    await page.clock.setFixedTime(new Date("2026-11-18T12:00:00Z"));
    await page.goto(server.url+"#analyze?range=custom&from=2026-11-10&to=2026-11-16");
    const cards=page.locator("#activityList .activity-card"), proof=process.env.WIRE_CARD_LAYOUT_PROOFS;
    await expect(cards).toHaveCount(3);
    // The glance row says the first interaction failed; its Problem and Add to report live in the reader the row opens.
    await expect(cards.first().locator(".card-outcome-face")).toHaveText("3 of 8 tool calls failed");
    await expect(cards.first().locator(".report-draft-trigger,.card-problem-area")).toHaveCount(0);
    await cards.first().locator(".card-glance-open").press("Enter");
    const reader=page.locator("#contextSidebar");
    await expect(reader.locator(".reader-toolbar .report-draft-trigger")).toBeVisible();
    await expect(reader.locator('[data-tool-call-id="layout-0-0-0"]')).toContainText("ToolUnavailable");
    await page.goBack(); await expect(cards.first().locator(".card-glance-open")).toBeFocused();
    if(proof) await mkdir(proof,{recursive:true});
    for(const [width,scale] of [[1440,1],[768,1],[390,1.5]]) {
        await page.setViewportSize({width,height:1000}); await page.evaluate(scale=>{
            document.documentElement.style.fontSize=`${scale*100}%`;
            document.documentElement.dataset.evidencePalette="blue";document.documentElement.dataset.evidenceTheme="light";
        },scale);
        await page.evaluate(()=>document.fonts.ready);
        await cards.first().evaluate(n=>scrollBy(0,n.getBoundingClientRect().top-document.querySelector(".app-header").getBoundingClientRect().bottom-12));
        if(proof) await page.screenshot({path:path.join(proof,`light-${width}.png`)});
        for(const card of await cards.all())
            assert.equal(await card.evaluate(n=>n.scrollWidth>n.clientWidth+1),false,`${width}: the row is not clipped`);
    }
    // The call's operation now names it in the reader the adjacent row opens.
    const opener=cards.nth(1).locator(".card-glance-open");
    await opener.press("Enter");
    const call=page.locator('#requestContent [data-tool-call-id="layout-1-1-0"]');
    await expect(call).toContainText("workiq-do_action");
    await expect(page.locator("#requestContent .reader-call-services").getByText("Reply-all draft").first()).toBeAttached();
    await page.goBack(); await expect(opener).toBeFocused();
});

test("report actions stay aligned across counts while palettes distinguish add and remove", { timeout: 90000 }, async t => {
    const counts = [1, 3, 4, 12];
    const records = counts.map((n, i) => {
        const r = fixture(`column-${i}`);
        r.capturedAt = new Date().toISOString(); r.userPrompt.sourceTimestamp = r.capturedAt;
        r.toolCalls = Array.from({ length: n }, (_, j) => ({ ...r.toolCalls[0], toolCallId: `column-${i}-${j}`,
            startEventId: `start-${i}-${j}`, startedAt: r.capturedAt }));
        return r;
    });
    const cleanup = [], { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records);
    let access, server, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await server?.close(); await access?.close(); for (const fn of cleanup.reverse()) await fn(); });
    access = await createCopilotRuntimeAccess(context);
    server = await startServer(context, createExportController(context), { port: 0, frontend: "react", access, collector: { timers: false } });
    browser = await chromium.launch(process.env.WIRE_FRONTEND_BROWSER ? { channel: process.env.WIRE_FRONTEND_BROWSER } : {});
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    await page.goto(server.url + "#analyze");
    // Add to report lives in the reader's section strip, so the action is checked there for the row with the most calls.
    const rows = page.locator("#activityList .card-glance");
    await expect(rows).toHaveCount(4);
    await expect(rows.locator(".report-draft-trigger")).toHaveCount(0);
    await rows.first().locator(".card-glance-open").press("Enter");
    const action = page.locator("#contextSidebar .reader-toolbar .report-draft-trigger");
    await expect(action).toBeVisible();
    // The label may wrap to its own strip row when it names a draft, so the action keeps its icon-to-label spacing and stays inside the strip.
    const geometry = () => action.evaluate(b => {
        const rect = el => el.getBoundingClientRect(), strip = rect(b.closest(".reader-toolbar"));
        const text = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
        return [Math.round(text(b.lastElementChild).x - rect(b.querySelector("svg")).x), rect(b).right <= strip.right + 1 && rect(b).left >= strip.left - 1];
    });
    const picker = page.getByRole("dialog", { name: "Report drafts", exact: true });
    const notice = page.locator(".report-draft-confirmation");
    const ink = button => button.evaluate(node => {
        // Chromium can report interpolated colors in OKLab. Sample their actual sRGB paint.
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        // The reader's action has no plate of its own: it reads on the nearest painted surface behind it.
        let surface = node;
        while (surface.parentElement && /^rgba\(.*,\s*0\)$|^transparent$/.test(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement;
        return [getComputedStyle(node).color, getComputedStyle(surface).backgroundColor]
            .map(value => {
                ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1);
                return `rgb(${[...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).join(",")})`;
            });
    });
    for (const [width, scale] of [[1440, 1], [390, 1.25]]) {
        await page.setViewportSize({ width, height: 900 }); await page.evaluate(n => document.documentElement.style.fontSize = `${n * 100}%`, scale);
        await expect(action.locator("span")).toBeVisible(); await expect(action.locator("svg")).toHaveAttribute("data-lucide-icon", "clipboard-plus");
        const settled = () => page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running"));
        await settled();
        const before = await geometry();
        for (const palette of Object.keys(palettes)) for (const theme of ["light", "dark"]) {
            await page.evaluate(([palette, theme]) => {
                document.documentElement.dataset.evidencePalette = palette; document.documentElement.dataset.evidenceTheme = theme;
            }, [palette, theme]);
            const verify = async control => { const [fg,bg] = await ink(control); assert.ok(contrast(fg,bg) >= 4.5, `${palette}/${theme}: ${fg} on ${bg}`); };
            await page.mouse.move(0, 0); await verify(action); await action.hover(); await verify(action);
            await action.click();
            await expect(picker.getByRole("button", { name: "New draft", exact: true })).toBeEnabled();
            if (await picker.getByRole("button", { name: "Add to Launch readiness" }).count() === 0) {
                await picker.getByRole("button", { name: "New draft", exact: true }).click();
                await picker.getByLabel("Draft name").fill("Launch readiness"); await picker.getByRole("button", { name: "Create draft and add" }).click();
            } else await picker.getByRole("button", { name: "Add to Launch readiness" }).click();
            await expect(notice.getByRole("status")).toHaveText("Added to Launch readiness"); await verify(notice);
            await expect(action.locator("svg")).toHaveAttribute("data-lucide-icon","clipboard-check");
            assert.deepEqual(await geometry(), before);
            await action.click(); await picker.getByRole("button", { name: "Remove from Launch readiness" }).click();
            await expect(notice).toHaveText("Removed from Launch readiness"); await verify(notice);
            await expect(notice.locator("svg")).toHaveAttribute("data-lucide-icon","clipboard-minus");
        }
    }
});

test("Analyze and its reader edit named drafts through Save and Open, then deleting a draft resets only its cards", { timeout: 90000 }, async t => {
    const records = ["x", "y"].map((id, i) => {
        const r = fixture(id);
        r.capturedAt = new Date().toISOString(); r.userPrompt.text = i ? "Find the handoff schedule." : "Find the release checklist.";
        r.userPrompt.sourceTimestamp = r.capturedAt; r.userPrompt.authorship = { actor: "user", basis: "source-user" }; r.toolCalls[0].startedAt = r.capturedAt;
        r.toolCalls[0].toolSucceeded = !i; r.toolCalls[0].reportedOutcome = i ? "failed" : "succeeded";
        return r;
    });
    const cleanup = [], { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records);
    let access, server, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await server?.close(); await access?.close(); for (const fn of cleanup.reverse()) await fn(); });
    access = await createCopilotRuntimeAccess(context);
    server = await startServer(context, createExportController(context), { port: 0, frontend: "react", access, collector: { timers: false } });
    browser = await chromium.launch(process.env.WIRE_FRONTEND_BROWSER ? { channel: process.env.WIRE_FRONTEND_BROWSER } : {});
    const profile = await browser.newContext({ viewport: { width: 1280, height: 880 } });
    const page = await profile.newPage();
    page.setDefaultTimeout(6000);
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    const preparations = [];
    profile.on("request", r => { if (r.url().endsWith("/api/preview") || r.url().endsWith("/api/export")) preparations.push(r.url()); });
    const proof = process.env.WIRE_FRONTEND_PROOFS;
    async function capture(name) {
        if (!proof) return;
        await mkdir(proof, { recursive: true });
        await page.screenshot({ path: path.join(proof, `draft-${name}.png`) });
    }
    await page.goto(server.url + "#analyze");
    const card = id => page.locator(`#activityList [data-view-key="request:${id}"]`);
    const panel = page.getByRole("dialog", { name: "Report drafts", exact: true });
    const reader = page.locator("#contextSidebar"), readerAction = reader.locator(".reader-toolbar .report-draft-trigger");
    // Add to report lives in the reader, so each interaction's draft state is read from the reader its row opens.
    const prompts = { x: records[0].userPrompt.text, y: records[1].userPrompt.text };
    async function readerFor(tab, id) {
        await tab.locator(`#activityList [data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        const sidebar = tab.locator("#contextSidebar");
        await expect(sidebar.locator(".request-original")).toContainText(prompts[id]);
        return sidebar.locator(".reader-toolbar .report-draft-trigger");
    }
    const action = id => readerFor(page, id);
    await expect(card("x").locator(".report-draft-trigger")).toHaveCount(0);
    const firstAction = await action("x");
    const delayedList = Promise.withResolvers(), releaseList = Promise.withResolvers();
    await page.route("**/api/report-drafts/list", async route => {
        delayedList.resolve(); await releaseList.promise; await route.continue();
    }, { times: 1 });
    t.after(() => releaseList.resolve());
    const staleTab = await profile.newPage();
    await staleTab.goto(server.url + "#analyze");
    const staleAction = await readerFor(staleTab, "x");
    await expect(staleAction).toBeVisible();
    await firstAction.click();
    await delayedList.promise;
    await expect(panel.getByRole("searchbox")).toBeVisible();
    try {
        await expect(panel.getByRole("searchbox", { name: "Search drafts" })).toBeFocused();
        await expect(panel).toContainText("Loading drafts");
        await expect(panel).not.toContainText("No drafts yet.");
        await expect(panel.getByRole("button", { name: "New draft", exact: true })).toBeDisabled();
    } finally { releaseList.resolve(); }
    await expect(panel).toContainText("No drafts yet.");
    await expect(panel.getByRole("button", { name: "New draft", exact: true }).locator("svg")).toHaveAttribute("data-icon-role", "draft-create");
    await expect(panel.getByLabel("Draft name", { exact: true })).toBeHidden();
    await expect(panel.getByRole("link", { name: "Saved library" })).toHaveAttribute("href", /reports\?.*task=library/);
    await capture("empty");
    await panel.getByRole("button", { name: "New draft", exact: true }).click();
    await expect(panel.getByRole("searchbox")).toBeVisible();
    const fieldHeights = await panel.locator("input").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height));
    assert.ok(fieldHeights.every(h => h > 0 && h <= 40), `Compact search and name fields: ${fieldHeights}`);
    const searchBounds = await panel.getByRole("searchbox").boundingBox(), nameBounds = await panel.getByLabel("Draft name").boundingBox();
    assert.ok(nameBounds.width <= searchBounds.width * .75, "The naming field is narrower than the main search.");
    await capture("create");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(panel.getByRole("button", { name: "New draft", exact: true })).toBeFocused();
    await panel.getByRole("button", { name: "New draft", exact: true }).press("Enter");
    await panel.getByLabel("Draft name").fill("Release review");
    await panel.getByRole("button", { name: "Create draft and add" }).click();
    await expect(firstAction).toContainText("Release review");
    const openDraft = text => page.getByRole("button", { name: `Added to ${text}. Open draft`, exact: true });
    await expect(panel).toHaveCount(0);
    await expect(firstAction).toHaveText("In draft: Release review");
    await capture("card-confirmed");
    await page.keyboard.press("Tab"); await expect(openDraft("Release review")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/reports(?:\?|$)/);
    await expect(page.locator("#namedReportDraft option:checked")).toHaveText("Release review");
    assert.deepEqual(preparations, []);
    await capture("opened-from-card");
    await navigateMain(page, "analyze");
    await expect(await action("y")).toHaveText("Add to report");
    // This panel's accepted Analyze snapshot predates creation in the other panel.
    await staleAction.click();
    const stalePicker = staleTab.getByRole("dialog", { name: "Report drafts", exact: true });
    await expect(stalePicker.locator(".draft-choice")).toHaveText(/Release review/);
    await stalePicker.getByRole("link", { name: "Saved library", exact: true }).click();
    await expect(staleTab).toHaveURL(/\/reports\?.*task=library/);
    await expect(stalePicker).toHaveCount(0);
    await staleTab.close();
    await expect(readerAction).toBeVisible();
    await page.waitForFunction(() => !document.querySelector("#contextSidebar").getAnimations().length);
    await page.waitForFunction(() => document.querySelector("#contextSidebar").dataset.mode === "docked" && !document.getAnimations().some(a => a.playState === "running"));
    const anchor = () => page.evaluate(() => [location.href, scrollY,
        document.querySelector("#contextSidebar .request-original pre").getBoundingClientRect().top]);
    // The first access/status publication and sidebar sizing can still settle after the entrance animation.
    await page.evaluate(() => new Promise(resolve => {
        let prior, stableAt = performance.now();
        function frame() {
            const sample = [scrollY, document.querySelector("#main").offsetWidth, document.documentElement.scrollHeight].join(":");
            if (sample !== prior) { prior = sample; stableAt = performance.now(); }
            if (performance.now() - stableAt >= 1100) resolve(); else requestAnimationFrame(frame);
        }
        frame();
    }));
    await capture("reader");
    // Add to report matches its neighbour in the reader's action group, and never covers the jumps.
    const source = reader.locator(".reader-fold-all"), details = reader.getByRole("button", { name: "Details", exact: true });
    const style = b => b.evaluate(n => {
        const s = getComputedStyle(n), g = getComputedStyle(n.querySelector("svg"));
        return [s.fontSize, s.minHeight, s.columnGap, s.textDecorationLine, g.width, g.height];
    });
    assert.deepEqual(await style(readerAction), await style(source));
    const stripBox = () => reader.locator(".reader-toolbar").boundingBox();
    const dock = await stripBox(), wrapped = await readerAction.boundingBox(), previous = await details.boundingBox();
    assert.ok((wrapped.y >= previous.y + previous.height - 1 || wrapped.x >= previous.x + previous.width - 1) && wrapped.y + wrapped.height <= dock.y + dock.height + 1);
    assert.ok(wrapped.x >= dock.x - 1 && wrapped.x + wrapped.width <= dock.x + dock.width + 1);
    await source.focus(); await page.keyboard.press("Tab"); await expect(readerAction).toBeFocused();
    await page.getByRole("button", { name: "Maximize interaction" }).click();
    await expect(reader).toHaveAttribute("data-mode", "expanded");
    const wide = await readerAction.boundingBox(), peer = await source.boundingBox();
    assert.ok(Math.abs(wide.y - peer.y) <= 1 && wide.x >= peer.x + peer.width - 1, "The wide toolbar keeps both actions on one row");
    await page.getByRole("button", { name: "Restore reader width" }).click();
    await expect(reader).toHaveAttribute("data-mode", "docked");
    const endPadding = control => control.evaluate(node => {
        const text = document.createRange(); text.selectNodeContents(node.lastChild);
        return node.getBoundingClientRect().right - text.getBoundingClientRect().right;
    });
    await readerAction.hover();
    assert.ok(Math.abs(await endPadding(readerAction) - await endPadding(source)) <= 1, "The label uses Source's end padding, not the spare width of the strip");
    assert.equal(await readerAction.getAttribute("title"), null);
    await expect(page.getByRole("tooltip")).toBeHidden();
    assert.equal((await style(readerAction))[3], "none");
    await page.mouse.down(); assert.equal((await style(readerAction))[3], "none"); await page.mouse.up();
    await page.keyboard.press("Escape"); await expect(readerAction).toBeFocused();
    const scroller = page.locator("#contextSidebarBody");
    const target = await scroller.boundingBox();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
    await page.mouse.wheel(0, 128);
    await expect.poll(() => scroller.evaluate(n => n.scrollTop)).toBeGreaterThan(0);
    const before = await anchor();
    await readerAction.press("Enter"); await expect(panel.getByRole("button", { name: "Add to Release review" })).toBeVisible();
    await capture("picker");
    await panel.getByRole("searchbox").fill("name that does not exist");
    await expect(panel).toContainText("No matching drafts."); await expect(panel).not.toContainText("No drafts yet.");
    await expect(panel.getByLabel("Draft name", { exact: true })).toBeHidden();
    await panel.getByRole("button", { name: "Clear draft search" }).click();
    await panel.getByRole("searchbox").press("ArrowDown");
    await expect(panel.getByRole("button", { name: "Add to Release review" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(readerAction).toContainText("Release review"); await expect(readerAction).toBeFocused();
    assert.deepEqual(await anchor(), before);
    await readerAction.click(); await panel.getByRole("button", { name: "New draft" }).click();
    const handoff = "Handoff: regional checklist, support coverage and rollout readiness across all workspaces";
    await panel.getByLabel("Draft name").fill(handoff); await panel.getByRole("button", { name: "Create draft and add" }).click();
    await expect(readerAction).toHaveText(`In drafts: Release review, ${handoff}`);
    const newTab = profile.waitForEvent("page");
    await openDraft(handoff).click();
    const openedDraft = await newTab;
    await expect(openedDraft.locator("#namedReportDraft option:checked")).toHaveText(handoff);
    if (proof) await openedDraft.screenshot({ path: path.join(proof, "draft-opened-from-reader.png") });
    await expect(reader).toBeVisible(); await expect(page).toHaveURL(/\/request/);
    assert.deepEqual(preparations, []);
    await openedDraft.close(); await page.bringToFront();
    await expect(readerAction.locator("svg")).toHaveAttribute("data-lucide-icon", "clipboard-check");
    await readerAction.focus();
    const beforeRemove = await anchor();
    await readerAction.press("Enter"); await panel.getByRole("searchbox").fill("lease");
    await expect(panel.getByRole("button", { name: `Remove from ${handoff}` })).toHaveCount(0);
    await capture("filter"); await panel.getByRole("button", { name: "Remove from Release review" }).click();
    await expect(readerAction).toContainText("Handoff"); await expect(readerAction).not.toContainText("Release review");
    assert.deepEqual(await anchor(), beforeRemove); await capture("added");
    await page.locator("#closeContextSidebar").click(); await page.reload();
    await expect(await action("x")).toHaveText("In draft: Release review"); await expect(await action("y")).toHaveText(`In draft: ${handoff}`);
    await page.locator("#closeContextSidebar").click();
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => document.documentElement.style.fontSize = "125%");
    await card("y").locator(".card-glance-open").press("Enter"); await readerAction.hover();
    await expect(page.getByRole("tooltip")).toHaveText(`In draft: ${handoff}`);
    const box = await readerAction.boundingBox(), strip = await reader.locator(".reader-toolbar").boundingBox();
    assert.ok(box.height >= 44 && box.x + box.width <= strip.x + strip.width + 1, "The long name fits the strip at enlarged text");
    await readerAction.click();
    await panel.getByRole("searchbox").fill("review"); await capture("narrow-filter"); await page.keyboard.press("Escape");
    await expect(readerAction).toBeFocused(); await expect(reader).toBeVisible(); await page.locator("#closeContextSidebar").click();
    await page.setViewportSize({ width: 1280, height: 880 }); await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    for (const [i, draftName] of ["Release review", handoff].entries()) {
        await navigateMain(page, "reports");
        await page.locator("#reportDraftsPanel").getByText(draftName, { exact: true }).click();
        await page.getByRole("button", { name: /^Formats:/ }).click();
        await page.locator("#formatOptions input[value=json]").check();
        await page.keyboard.press("Escape");
        const preparing = page.waitForResponse(r => r.url().endsWith("/api/preview"));
        await page.locator("#prepareReportPreview").click(); const response = await preparing, prepared = await response.json();
        assert.equal(response.status(), 200, prepared.error);
        assert.equal(prepared.snapshot.selectionScope.requestGroups, 1);
        assert.ok(JSON.stringify(prepared.snapshot).includes(records[i].userPrompt.text));
        assert.ok(!JSON.stringify(prepared.snapshot).includes(records[1-i].userPrompt.text));
        if (!i) {
            // A later edit from a second panel must not recapture the currently prepared selection.
            const other = await page.context().newPage(); await other.goto(server.url + "#analyze");
            const otherButton = await readerFor(other, "y");
            await otherButton.click(); await other.getByRole("button", { name: "Add to Release review", exact: true }).click();
            await expect(otherButton).toContainText(`In drafts: Release review, ${handoff}`); await other.close();
        }
        await page.getByRole("button", { name: "Save report", exact: true }).click();
        await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
        const bundle = (await loadBoardState(context)).exports.find(b => b.bundleId === prepared.bundleId);
        const json = JSON.parse(await readFile(bundle.files["product-report.json"], "utf8"));
        assert.ok(JSON.stringify(json).includes(records[i].userPrompt.text));
        assert.ok(!JSON.stringify(json).includes(records[1-i].userPrompt.text));
        await page.getByRole("button", { name: "Open saved report", exact: true }).click();
        await expect(page.locator("#savedReportReader .saved-brief")).toBeVisible();
        const reopened = page.waitForResponse(r => r.url().endsWith("/api/report/open"));
        await page.reload();
        const verified = await reopened; assert.equal(verified.status(), 200);
        const documentText = JSON.stringify(await verified.json());
        assert.ok(documentText.includes(records[i].userPrompt.text));
        assert.ok(!documentText.includes(records[1-i].userPrompt.text));
        await expect(page.locator("#savedReportReader .saved-brief")).toBeVisible();
        await capture(`reopened-${i}`);
        await page.goto(server.url + "#analyze");
    }
    const beforeDelete = await loadBoardState(context);
    const original = await profile.newPage();
    await original.goto(server.url + "#analyze");
    const originalCard = id => readerFor(original, id);
    await expect(await originalCard("y")).toHaveText(`In drafts: Release review, ${handoff}`);
    await expect(await originalCard("x")).toHaveText("In draft: Release review");
    await page.bringToFront();
    const filePaths = beforeDelete.exports.flatMap(bundle => Object.values(bundle.files));
    const savedBytes = await Promise.all(filePaths.map(file => readFile(file)));
    const deleteRequests = [];
    page.on("request", request => {
        if (request.url().endsWith("/api/report-drafts/edit")) deleteRequests.push(request.postDataJSON());
    });
    const remove = page.getByRole("button", { name: "Delete draft", exact: true });
    async function reviewDeletion(name) {
        await navigateMain(page, "reports");
        await page.locator("#reportDraftsPanel").getByText(name, { exact: true }).click();
        await remove.click();
        return page.getByRole("dialog", { name: `Delete “${name}”?`, exact: true });
    }
    const decision = await reviewDeletion("Release review");
    await expect(decision.getByRole("button", { name: "Cancel" })).toBeFocused();
    await capture("delete-confirm");
    await decision.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeFocused();
    assert.deepEqual(deleteRequests, []);
    await expect(page.locator("#namedReportDraft option:checked")).toHaveText("Release review");
    await expect(page.locator(".report-draft-membership")).toHaveText("2 interactions in this draft");
    await remove.click();
    await decision.getByRole("button", { name: "Delete draft" }).click();
    await expect(page.locator("#namedReportDraft option:checked")).toHaveText("New report");
    // The open reader in the other panel follows the deletion; the other interaction keeps only its other draft.
    await expect(original.locator("#contextSidebar .reader-toolbar .report-draft-trigger")).toHaveText("Add to report");
    await expect(await originalCard("y")).toHaveText(`In draft: ${handoff}`);
    await original.close();
    await navigateMain(page, "analyze");
    await expect(await action("x")).toHaveText("Add to report");
    await expect(await action("y")).toHaveText(`In draft: ${handoff}`);
    await page.reload();
    await expect((await action("x")).locator("svg")).toHaveAttribute("data-icon-role", "report-add");
    await expect(await action("y")).toHaveText(`In draft: ${handoff}`);
    await page.locator("#closeContextSidebar").click();
    await card("y").scrollIntoViewIfNeeded();
    await capture("cards-after-deletion");
    const lastDecision = await reviewDeletion(handoff);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; document.documentElement.dataset.evidenceTheme = "dark"; });
    await expect(lastDecision.getByRole("button", { name: "Delete draft" })).toBeInViewport();
    await capture("delete-confirm-narrow");
    // The writer commits, but the response never reaches the panel.
    // The route stays installed until the recovery read is seen: a one-time route removes itself while that read
    // starts, and a request issued during Playwright's route change can stall in the browser without reaching WIRE.
    let committedCatalog;
    const loseResponse = async route => {
        if (committedCatalog) return route.continue();
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        committedCatalog = (await response.json()).catalog;
        await route.abort("connectionreset");
    };
    await page.route("**/api/report-drafts/edit", loseResponse);
    const [recovery] = await Promise.all([
        page.waitForResponse(r => committedCatalog && r.url().endsWith("/api/report-drafts/list")),
        lastDecision.getByRole("button", { name: "Delete draft" }).click(),
    ]);
    await page.unroute("**/api/report-drafts/edit", loseResponse);
    assert.ok(recovery.ok());
    assert.deepEqual(committedCatalog.drafts, []);
    assert.deepEqual(await recovery.json(), committedCatalog);
    await expect(page.locator(".report-draft-membership")).toBeHidden();
    await expect(page.getByRole("combobox", { name: "Report draft", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Activity source: All retained activity" })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 880 });
    await navigateMain(page, "analyze"); await page.reload();
    await expect(await action("x")).toHaveText("Add to report"); await expect(await action("y")).toHaveText("Add to report");
    await (await action("x")).click(); await expect(panel).toContainText("No drafts yet.");
    assert.equal(deleteRequests.length, 2);
    const afterDelete = await loadBoardState(context);
    assert.deepEqual(afterDelete.evidence, beforeDelete.evidence);
    assert.deepEqual(afterDelete.exports, beforeDelete.exports);
    assert.deepEqual(await Promise.all(filePaths.map(file => readFile(file))), savedBytes);
    assert.deepEqual(errors, []);
});

test("a report draft holding an archived chat's interaction names the Settings switch that hides it", { timeout: 90000 }, async t => {
    const archived = "aaaaaaaa-0000-4000-8000-000000000001", active = "bbbbbbbb-0000-4000-8000-000000000002";
    const records = [["x", archived], ["y", active]].map(([id, chat]) => {
        const r = fixture(id);
        r.sourceSessionId = chat; r.capturedAt = new Date().toISOString(); r.userPrompt.sourceTimestamp = r.capturedAt;
        r.userPrompt.authorship = { actor: "user", basis: "source-user" }; r.toolCalls[0].startedAt = r.capturedAt;
        return r;
    });
    const cleanup = [], { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records);
    await replaceEvidence(context, records => ({ records, importCoverage: { dynamic: { counts: { skippedByLimit: 0 } }, counts: { includedSessions: 2, includedProjects: 1 },
        roster: [{ sessionId: archived, eligible: true, disposition: "included", archivedAt: "2026-10-05T09:00:00.000Z" },
            { sessionId: active, eligible: true, disposition: "included", archivedAt: null }] } }));
    const show = archivedChats => updateBoardState(context, state => { state.chatVisibility = { archived: archivedChats, deleted: false }; state.evidenceRevision++; });
    await show(true);
    let access, server, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await server?.close(); await access?.close(); for (const fn of cleanup.reverse()) await fn(); });
    access = await createCopilotRuntimeAccess(context);
    server = await startServer(context, createExportController(context), { port: 0, frontend: "react", access, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 880 } });
    await page.goto(server.url + "#analyze");
    // Add to report lives in the reader the row opens.
    const action = async id => {
        await page.locator(`#activityList [data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        await expect(page).toHaveURL(/\/request/);
        return page.locator("#contextSidebar .reader-toolbar .report-draft-trigger");
    };
    const panel = page.getByRole("dialog", { name: "Report drafts", exact: true });
    const first = await action("x");
    await first.click();
    await panel.getByRole("button", { name: "New draft", exact: true }).click();
    await panel.getByLabel("Draft name").fill("Planning");
    await panel.getByRole("button", { name: "Create draft and add" }).click();
    await expect(first).toHaveText("In draft: Planning");
    const second = await action("y");
    await expect(second).toHaveText("Add to report");
    await second.click();
    await panel.locator(".draft-choice").filter({ hasText: "Planning" }).click();
    await expect(second).toHaveText("In draft: Planning");
    await show(false);
    await page.goto(server.url + "reports");
    const draft = page.locator("[data-report-draft]").filter({ hasText: "Planning" });
    await expect(draft).toContainText("1 from archived chats, hidden in Settings");
    await draft.click();
    await expect(page.locator(".report-draft-membership")).toHaveText("1 of this draft's interactions is from a chat archived in the Copilot app. It's hidden because Include archived chats is off in Settings.");
    await expect(page.locator("#reportDeskHint")).toHaveText("Turn on Include archived chats in Settings to prepare this draft, or choose another draft.");
    await expect(page.locator("#prepareReportPreview")).toBeDisabled();
    // Hiding never removed the membership: with the switch on again the draft has both interactions.
    await show(true);
    await page.reload();
    await expect(page.locator("[data-report-draft]").filter({ hasText: "Planning" })).toContainText("2 selected interactions");
});
