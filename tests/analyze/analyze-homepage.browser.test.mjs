import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { frontendRecords } from "../support/frontend-fixture.mjs";
import { chooseTheme, fulfillFixtureUpdateStatus, navigateMain, selectActivityOption } from "../support/helpers.mjs";
import { palettes } from "../../web/theme.mjs";
import { createChartDownload } from "../../web/frontend/chart-png.ts";

const proof = process.env.WIRE_ANALYZE_HOMEPAGE_PROOFS;
async function setup(t, frontend = "react", options = {}) {
    const records = frontendRecords(12);
    const cleanups = [], errors = [], snapshots = [];
    let browser;
    t.after(async () => {
        // Disconnect the client before asking its runtime to drain.
        try { await browser?.close(); }
        finally { for (const cleanup of cleanups) await cleanup(); }
        assert.deepEqual(errors, []);
    });
    const { runtime } = await searchFixture({ after: fn => cleanups.push(fn) }, { frontend, reply:false, records });
    browser = await chromium.launch();
    const page = await browser.newPage({viewport:{width:1280,height:960}, ...options});
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/app-update", async route => {
        if (await fulfillFixtureUpdateStatus(route, new URL(runtime.url).origin)) return;
        errors.push("Unexpected app-update request");
        await route.abort();
    });
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/snapshot") snapshots.push(request); });
    return {page, url:runtime.url, snapshots, total:records.reduce((n,r)=>n+r.toolCalls.length,0)};
}
async function sampleEntry(page, total) {
    await page.addInitScript(expected => {
        window.countFrames = [];
        const deadline = performance.now() + 5000;
        function sample() {
            const node = document.querySelector("#outcomeChart .percentage-total-value");
            if (node?.checkVisibility() && node.getBoundingClientRect().top < innerHeight) {
                const paint = getComputedStyle(node, "::after").content;
                const digits = /^"(\d+)"/.exec(paint);
                const n = Number(digits?.[1] ?? node.innerText);
                if (Number.isFinite(n) && n !== window.countFrames.at(-1)) window.countFrames.push(n);
            }
            if (window.countFrames.at(-1) !== expected && performance.now() < deadline) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
    }, total);
}
for (const frontend of ["react", "bundled"]) test(`download a populated chart as a local high-resolution PNG (${frontend})`, async t => {
    const { page, url } = await setup(t, frontend, { reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2026-11-18T12:00:00Z"));
    await page.goto(url);
    const folder = process.env.WIRE_CHART_PNG_PROOFS;
    async function download(card, content, name) {
        const action = card.getByRole("button", { name: "Download chart as PNG" });
        await expect(action).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const { width } = await content.boundingBox();
        const [file] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }),
            name === "tool-usage" ? action.press("Enter") : action.click()]);
        assert.match(file.suggestedFilename(), /^WIRE-.+\.png$/);
        const bytes = await readFile(await file.path());
        const pixels = await page.evaluate(async data => {
            const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], {type: "image/png"}));
            const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
            const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0);
            const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
            let ink = 0, colored = 0;
            for (let i = 0; i < rgba.length; i += 4 * 13) {
                if (rgba[i + 3] !== 255) throw Error("Transparent chart paper");
                const [r,g,b] = rgba.subarray(i, i + 3);
                if (Math.abs(r-rgba[0]) + Math.abs(g-rgba[1]) + Math.abs(b-rgba[2]) > 120) ink++;
                if (Math.max(r,g,b) - Math.min(r,g,b) > 45) colored++;
            }
            return { width: image.width, height: image.height, ink, colored };
        }, bytes.toString("base64"));
        assert.ok(pixels.width >= width*2 && pixels.width <= (width+41)*3 && pixels.ink > 200 && pixels.colored > 100,
            JSON.stringify({width,pixels}));
        if (folder) {
            await mkdir(folder, {recursive: true});
            await file.saveAs(path.join(folder, `${frontend}-${name}.png`));
            await page.screenshot({path: path.join(folder, `${frontend}-${name}-screen.png`)});
            await writeFile(path.join(folder, `${frontend}-${name}.json`), JSON.stringify({width,pixels}));
        }
    }
    const outcome = page.locator("#outcomeChart");
    await download(outcome, outcome.locator(".percentage-content"), "outcomes");
    await expect(page.locator('#activityView .chart-download,[data-breakdown=models] .chart-download:visible')).toHaveCount(0);
    if (frontend !== "react") return;
    await download(page.locator(".analyze-chart-main"), page.locator("#chart"), "time");
    await navigateMain(page, "compare");
    await download(page.locator("#periodComparison"), page.locator("#periodComparison .compare-period-key"), "comparison");
    await chooseTheme(page, "dark");
    await navigateMain(page, "trends");
    await page.getByRole("navigation", {name: "Trends sections"}).getByRole("button", {name: "Charts", exact: true}).click();
    const tools = page.locator('.trends-panel[data-family=tools]');
    await page.getByRole("navigation", {name: "Trend measures"}).getByRole("button", {name: "Tool usage", exact: true}).click();
    await tools.getByRole("button", {name: "Lines", exact: true}).click();
    await tools.locator('[data-trend-mark][data-series="workiq-fetch"]').nth(3).press("Enter");
    await expect(tools.locator(".trends-point")).toBeVisible();
    await download(tools, tools.locator(".trends-chart-body"), "tool-usage");
});
test("a chart PNG has no see-through or cut edge at any fractional size, theme or scale", { timeout: 60000 }, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: new URL(route.request().url()).pathname === "/assets/chart-image-frame"
        ? '<!doctype html><meta name="wire-chart-image"><body></body>' : "<!doctype html><body></body>" }));
    await page.goto("http://chart.invalid/");
    const draw = ({ source, width, height, dark }) => new Promise((resolve, reject) => {
        const part = document.createElement("div");
        part.style.cssText = `--ink:${dark ? "#eee" : "#222"};--muted:#888;--paper:${dark ? "#101820" : "#fffdf8"};font-family:sans-serif;box-sizing:border-box;width:${width}px;height:${height}px;border:6px solid rgb(220,0,60)`;
        const save = async blob => {
            const image = await createImageBitmap(blob), { width: w, height: h } = image, canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            const context = canvas.getContext("2d"); context.drawImage(image, 0, 0);
            const rgba = context.getImageData(0, 0, w, h).data;
            let clear = 0; for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) clear++;
            // The chart's own border, read from each edge of the image inward.
            const red = (x, y) => { const i = (y * w + x) * 4; return rgba[i] > 150 && rgba[i + 1] < 90 && rgba[i + 2] < 130; };
            const inward = at => { let gap = 0, line = 0; while (gap < 300 && !at(gap)) gap++; while (line < 300 && at(gap + line)) line++; return { gap, line }; };
            // Down the middle: the top border, then the bottom one.
            const runs = []; for (let y = 0; y < h; y++) if (red(w >> 1, y)) { if (y && red(w >> 1, y - 1)) runs[runs.length - 1]++; else runs.push(1); }
            const y = h - Math.round(60 * w / (Math.ceil(width) + 40));
            resolve({ w, h, clear, runs, edges: [inward(n => red(w >> 1, h - 1 - n)), inward(n => red(n, y)), inward(n => red(w - 1 - n, y))] });
        };
        const button = (0, eval)(`(${source})`)({ icon: () => document.createElement("i"), current: () => () => true, save: blob => save(blob).catch(reject), report: reason => reject(Error(reason)) })(
            () => ({ title: "Invented chart", context: ["Nov 1 to Nov 20"], parts: [part] }));
        button.style.cssText = "width:20px;height:20px";
        document.body.replaceChildren(part, button); button.click();
    });
    const source = createChartDownload.toString();
    for (const dark of [false, true]) for (const [width, height] of [
        [420, 200], [420, 200.2], [420, 200.6], [420.3, 200.8], [420.5, 200.5],
        // Large charts are drawn below 3x, limited by area, height or width.
        [1000, 2700], [613.3, 3300.2], [3300.6, 401.4],
    ]) {
        const { w, h, clear, runs, edges } = await page.evaluate(draw, { source, width, height, dark }), scale = w / (Math.ceil(width) + 40);
        const seen = JSON.stringify({ width, height, dark, w, h, clear, runs, edges });
        assert.equal(clear, 0, seen);
        assert.ok(scale >= 2 && scale <= 3 && (height > 300 || scale === 3), seen);
        assert.ok(runs.length === 2 && runs.every(line => Math.abs(line - 6 * scale) <= 2), seen);
        for (const { gap, line } of edges) assert.ok(gap >= 20 * scale - 2 && gap <= 21 * scale + 2 && Math.abs(line - 6 * scale) <= 2, seen);
    }
});
for (const frontend of ["bundled", "react"]) test(`ordinary Analyze entry paints intermediate counts and an accessible responsive donut (${frontend})`, async t => {
    // Interactions opens Analyze, so the ring starts below the list; a tall window keeps it in view while it builds.
    const {page,url,snapshots,total} = await setup(t, frontend, {reducedMotion:"no-preference", viewport:{width:638,height:3600}});
    await sampleEntry(page,total); await page.goto(url);
    const result = page.locator("#outcomeChart"), center = result.locator(".percentage-total-value");
    await expect(result.locator(".percentage-total-link")).toHaveAccessibleName(`View all ${total} Work IQ tool calls`);
    await expect(result.locator(".percentage-ring")).toBeVisible();
    await expect(page.locator('[data-breakdown=authors] .percentage-legend-row[data-count="0"]')).toHaveCount(0);
    await expect(page.locator('[data-breakdown=models] .percentage-empty')).toHaveText("WIRE can’t tell which models these interactions used.");
    const requests = snapshots.length;
    if (proof) {
        await mkdir(proof, { recursive:true });
        const clip = await result.boundingBox();
        for (let i = 0; i < 3; i++) {
            await page.screenshot({path:path.join(proof, `${frontend}-build-${i}.png`),clip});
            await page.waitForTimeout(100);
        }
    }
    await page.waitForFunction(n => window.countFrames.at(-1) === n,total);
    await expect(center).toHaveText(String(total));
    const seen = await page.evaluate(() => window.countFrames);
    assert.ok(seen.some(n => n > 0 && n < total) && seen.every((n,i) => !i || seen[i-1] < n), JSON.stringify(seen));
    assert.equal(seen.at(-1),total);
    assert.equal(snapshots.length,requests);
    if (proof) {
        await result.screenshot({path:path.join(proof,`${frontend}-settled.png`)});
        await writeFile(path.join(proof,`${frontend}-count-frames.json`),JSON.stringify(seen));
    }
    await chooseTheme(page,"dark");
    await page.setViewportSize({width:390,height:1000});
    const ring = await result.locator(".percentage-ring").boundingBox(), legend = await result.locator(".percentage-legend").boundingBox();
    assert.ok(ring.width > 90 && legend.y >= ring.y + ring.height - 1);
    await page.emulateMedia({reducedMotion:"reduce"}); await page.reload();
    // At 390px the ring sits below the fold; bring it into view as a reader would, then read what it shows.
    await center.scrollIntoViewIfNeeded();
    await expect(center).toHaveText(String(total)); await expect(result.locator(".percentage-ring")).toBeVisible();
    await expect(center).not.toHaveAttribute("data-build-value");
    await expect(result.locator(".percentage-total-link")).toHaveAccessibleName(`View all ${total} Work IQ tool calls`);
    await page.waitForFunction(n => window.countFrames.at(-1) === n,total);
    assert.deepEqual(await page.evaluate(()=>window.countFrames),[total]);
});
for (const frontend of ["bundled", "react"]) for (const width of [1440, 390])
test(`Analyze paints the Settings layout on entry, reorder, reload and Restore (${frontend}, ${width}px)`,async t=>{
    const {page,url,snapshots} = await setup(t,frontend,{reducedMotion:"reduce",hasTouch:true, viewport:{width,height:960}});
    const settings = new URL("/settings?section=analyze",url).href, observations = [];
    const field = page.locator("#analyzeLayout"), up = name => field.getByRole("button",{ name:`Move ${name} up`,exact:true });
    const settingsOrder = () => field.locator("li").evaluateAll(nodes => nodes.map(node => node.dataset.section));
    const preview = field.locator("figure");
    const previewColumns = new Map();
    async function steadyMove(stage, control, action) {
        await page.evaluate(() => document.fonts.ready);
        await field.evaluate(field => {
            function frame() {
                const boxes = {};
                for (const selector of ["#analyzeSettingsTitle",".settings-rail",".analyze-layout-editor",
                    "#analyzeLayout ol",".layout-preview","[data-restore]",".analyze-layout-actions a","#analyzeLayout + .page-default-field"]) {
                    const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
                    boxes[selector] = [x,y,width,height];
                }
                return { boxes, scrollY, focus: document.activeElement.getAttribute("aria-label") || document.activeElement.id };
            }
            const frames = window.moveFrames = [];
            field.addEventListener("click", () => {
                frames.push(frame());
                requestAnimationFrame(() => {
                    frames.push(frame());
                    requestAnimationFrame(() => frames.push(frame()));
                });
            }, { capture:true, once:true });
        });
        await action(control);
        await page.waitForFunction(() => window.moveFrames.length === 3);
        const frames = await page.evaluate(() => window.moveFrames);
        if (proof) await writeFile(path.join(proof,`${frontend}-${width}-${stage}-frames.json`),JSON.stringify(frames,null,2));
        for (const after of frames.slice(1)) {
            assert.deepEqual(after.boxes,frames[0].boxes,"reordering must leave the Settings editor and defaults in place");
            assert.equal(after.scrollY,frames[0].scrollY);
        }
    }
    async function samplePreview(stage) {
        await expect(preview).toBeVisible();
        const rows = field.locator("li"), middle = rows.nth(1).getByRole("button");
        const glyphs = await middle.locator("svg path").evaluateAll(paths => paths.map(path => {
            const {width,height,y} = path.getBoundingClientRect();
            return [width,height,y];
        }));
        assert.equal(glyphs.length,2);
        assert.deepEqual(glyphs[0],glyphs[1],`${stage}: up and down glyphs match in size and vertical alignment`);
        for (const [row,direction,column] of [[rows.first(),"down",1],[rows.last(),"up",0]]) {
            const available = row.getByRole("button");
            await expect(available).toHaveCount(1);
            await expect(available).toHaveAccessibleName(new RegExp(` ${direction}$`));
            assert.equal((await available.boundingBox()).x,(await middle.nth(column).boundingBox()).x);
        }
        const tiles = await preview.locator("[data-tile]").evaluateAll(nodes => nodes.map(node => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return { key:node.dataset.tile,x,y,width,height };
        }).sort((a,b)=>a.y-b.y || a.x-b.x));
        assert.deepEqual(tiles.map(tile=>tile.key),await settingsOrder(),`${stage}: preview updates in place`);
        const left = Math.min(...tiles.map(tile=>tile.x)), right = Math.max(...tiles.map(tile=>tile.x+tile.width));
        for (const tile of tiles.filter(tile=>width===390 || ["time","outcomes","usage","interactions"].includes(tile.key))) {
            assert.equal(tile.x,left); assert.ok(Math.abs(tile.x+tile.width-right)<=1,`${stage}: full-width ${tile.key}`);
        }
        previewColumns.set(stage,tiles.map(tile=>[tile.key,tile.x > left+1,tile.width >= right-left-1]));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        if (proof) await field.screenshot({ path:path.join(proof,`${frontend}-${width}-settings-${stage}.png`) });
        return tiles;
    }
    async function observe(stage) {
        await expect(page.locator("#activityList .activity-card")).toHaveCount(8);
        await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const cards = await page.locator(".analyze-chart-main:visible,.analyze-outcome-summary:visible,#activityView:visible,"
            + ".percentage-card[data-breakdown]:not([data-breakdown=outcomes]):visible").evaluateAll(nodes => nodes.map(node => {
            const key = node.dataset.breakdown ?? (node.id === "activityView" ? "interactions"
                : node.classList.contains("analyze-chart-main") ? "time" : "outcomes");
            const { x, y, width, height } = node.getBoundingClientRect();
            return { key, x, y, width, height };
        }));
        observations.push({stage,cards});
        if (proof) {
            await mkdir(proof,{recursive:true});
            const file = path.join(proof,`${frontend}-${width}-${stage}`);
            await writeFile(`${file}.json`,JSON.stringify(cards,null,2));
            await page.screenshot({path:`${file}.png`,fullPage:true});
        }
    }
    await page.goto(url); await observe("fresh");
    await page.goto(settings);
    const standard = await settingsOrder();
    await samplePreview("standard");
    const reads = snapshots.length;
    const down = field.getByRole("button",{name:"Move Tool call results down",exact:true});
    // Interactions opens the standard layout, so Tool call results needs two moves to lead.
    assert.deepEqual(standard.slice(0,3),["interactions","time","outcomes"]);
    await up("Tool call results").press("Enter");
    await expect(up("Tool call results")).toBeFocused();
    await steadyMove("move-to-first",up("Tool call results"), control => control.press("Enter"));
    await expect(down).toBeFocused();
    const intermediate = await samplePreview("one-move");
    await expect(preview.locator("[data-moved]")).toHaveAttribute("data-tile","outcomes");
    assert.equal(snapshots.length,reads,"moving a section does not read evidence");
    await field.getByRole("link",{name:"View Analyze"}).tap();
    await observe("one-move");
    await page.goto(settings);
    if (width===390) await page.evaluate(() => {document.documentElement.style.fontSize = "200%";});
    await steadyMove("past-interactions",down,control=>control.press("Enter"));
    await expect(down).toBeFocused();
    if (width===390) {
        assert.ok(await field.evaluate(node => [...node.querySelectorAll("button,a,[data-tile]")].every(item => {
            const rect = item.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && item.scrollWidth <= item.clientWidth + 1;
        })),"enlarged labels, tiles and actions must fit");
        await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    }
    await steadyMove("past-time",down,control=>control.tap());
    await down.tap(); await down.tap();
    const chosen = await settingsOrder();
    assert.deepEqual(chosen.slice(0,6),["interactions","time","usage","tools","outcomes","services"]);
    await samplePreview("chosen");
    if (width===1440) await chooseTheme(page,"dark");
    await page.reload(); await samplePreview("persisted");
    await field.getByRole("link",{name:"View Analyze"}).tap();
    await observe("chosen");
    const failure=page.locator("#outcomeChart [data-category=failure] .percentage-label");
    await expect(page.locator("#outcomeChart .outcome-share-strip")).toBeVisible();
    await expect(failure).toHaveAccessibleName(/Tool failed: 2 of 12/);
    await failure.press("Enter"); await expect(page.locator("#activityCount")).toHaveText("2");
    await page.goBack(); await expect(failure).toBeFocused();
    await page.reload(); await observe("reloaded");
    await page.goto(settings);
    await selectActivityOption(page,"defaultGuideStart","last");
    const restore = field.getByRole("button",{name:"Restore WIRE Default Layout",exact:true}), tip = page.getByRole("tooltip");
    if (width===1440) {
        // This pane crosses the breakpoint where the standard and custom previews
        // no longer use the same column count.
        await page.setViewportSize({width:frontend==="react" ? 1120 : 1240,height:960});
        await restore.scrollIntoViewIfNeeded();
        const rect = await restore.boundingBox(), fill = () => restore.evaluate(n => getComputedStyle(n,"::before").backgroundColor);
        await page.mouse.move(0,0); const rest = await fill();
        await restore.hover({position:{x:2,y:rect.height/2}});
        await expect(tip).toHaveText("Return the Analyze homepage sections to their original order.");
        const hover = await fill(); assert.notEqual(hover,rest);
        await page.mouse.down(); assert.notEqual(await fill(),hover);
        assert.deepEqual(await restore.boundingBox(),rect);
        await page.mouse.move(rect.x-1,rect.y+rect.height/2); await page.mouse.up();
        await page.mouse.move(0,0);
        await field.getByRole("link",{name:"View Analyze"}).focus();
        await page.keyboard.press("Shift+Tab"); await expect(restore).toBeFocused();
        await expect(restore).toHaveAccessibleDescription("Return the Analyze homepage sections to their original order.");
    }
    await steadyMove("restore",restore, control => width===390 ? control.tap() : frontend==="bundled" ? control.click() : control.press("Enter"));
    await expect(restore).toBeFocused();
    await expect(page.locator("#defaultGuideStart")).toHaveValue("last");
    assert.deepEqual(await settingsOrder(),standard);
    if (width===1440) await page.setViewportSize({width,height:960});
    await samplePreview("restored"); await expect(preview.locator("[data-moved]")).toHaveCount(0);
    await field.getByRole("link",{name:"View Analyze"}).tap(); await observe("restored");
    await page.reload(); await observe("restored-reload");
    for (const {stage,cards} of observations) {
        const order = stage==="one-move" ? intermediate.map(tile=>tile.key) : ["chosen","reloaded"].includes(stage) ? chosen : standard;
        const painted = cards.toSorted((a,b) => a.y-b.y || a.x-b.x);
        assert.deepEqual(painted.map(card=>card.key),order,`${stage}: painted reading order`);
        assert.deepEqual(cards.map(card=>card.key),order,`${stage}: document reading order`);
        const left = Math.min(...cards.map(card=>card.x)), right = Math.max(...cards.map(card=>card.x+card.width));
        const previewStage = {fresh:"standard","one-move":"one-move",chosen:"chosen",reloaded:"persisted",restored:"restored","restored-reload":"restored"}[stage];
        assert.deepEqual(painted.map(card=>[card.key,card.x > left+1,card.x <= left+1 && card.x+card.width >= right-1]),
            previewColumns.get(previewStage),`${stage}: each section occupies the column or full row shown in Settings`);
        const list = cards.find(card=>card.key==="interactions");
        for (const card of cards) if (card !== list) {
            assert.ok(card.y+card.height <= list.y+1 || list.y+list.height <= card.y+1,`${stage}: Interactions has its own row`);
        }
        if (width===390) assert.ok(painted.every((card,i)=>!i || card.y>=painted[i-1].y+painted[i-1].height-1),`${stage}: stacked`);
        else assert.ok(painted.some((card,i)=>i && Math.abs(painted[i-1].y-card.y)<=1),`${stage}: neighboring breakdowns can still pair`);
    }
});
test("moving the pointer tints just its stationary interaction in every appearance",async t=>{
    const {page,url} = await setup(t,"react",{reducedMotion:"reduce"});
    await page.goto(url);
    const cards = page.locator("#activityList .activity-card");
    await expect(cards).toHaveCount(8);
    const styles = () => cards.evaluateAll(nodes => nodes.map(n=>{
        const box=n.getBoundingClientRect(),style=getComputedStyle(n);
        return [style.backgroundColor,style.transform,box.x,box.y+scrollY,box.width,box.height];
    }));
    for (const palette of Object.keys(palettes)) {
        await page.goto(new URL("/settings?section=themes",url).href);
        await page.locator(`label:has(#palette-${palette})`).click();
        await page.goto(url);
        // The resting paint is compared card for card, so every card must be listed before it is read.
        await expect(cards).toHaveCount(8);
        for (const mode of ["light","dark"]) {
            await chooseTheme(page,mode); await expect(page.locator("html")).toHaveAttribute("data-evidence-palette",palette);
            await page.mouse.move(0,0); const rest=await styles();
            for (const i of [0,1,-1]) {
                if (i===-1) await page.mouse.move(0,0);
                else await cards.nth(i).hover({position:{x:28,y:24}});
                const pointer=await styles();
                assert.deepEqual(pointer.flatMap(([paint],k)=>paint===rest[k][0]?[]:[k]),i<0?[]:[i],`${palette}/${mode}`);
                assert.deepEqual(pointer.map(v=>v.slice(1)),rest.map(v=>v.slice(1)));
            }
        }
    }
    const card=cards.first(), link=card.locator("a").first();
    const prompt=card.locator(".card-excerpt");
    await prompt.scrollIntoViewIfNeeded();
    const text=await prompt.boundingBox(), here=page.url();
    await page.mouse.move(text.x+3,text.y+8); await page.mouse.down();
    await page.mouse.move(text.x+65,text.y+8,{steps:6}); await page.mouse.up();
    assert.ok((await page.evaluate(()=>getSelection().toString())).trim());
    assert.equal(page.url(),here);
    await link.focus(); await expect(link).toBeFocused();
    await expect(card).not.toHaveAttribute("role","link");
    await link.press("Enter"); await expect(page.locator("#contextSidebar")).toBeVisible();
});
