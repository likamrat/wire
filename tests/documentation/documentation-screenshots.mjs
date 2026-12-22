import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { fixture, chooseTheme, navigateSettings, selectActivityOption, privateFixture } from "../support/helpers.mjs";
import { viewAllSavedReports, clickReportOption, closeReportSettings } from "../reports/report-journey-helpers.mjs";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { createProfileSource, profilePNG } from "../collection/source-profile-fixture.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";

const output = process.env.WIRE_DOC_OUTPUT;
// Every guide screenshot shows the GitHub Primer palette in Light mode, in WIRE and in the plugin's framed WIRE.
const DOC_PALETTE = "github";
// GitHub Primer's Light page color (web/screen-palettes.mjs): proves the palette's paint resolved, not just its attribute.
const DOC_PAGE_COLOR = "#eef1f4";
async function documentationAppearance(page) {
    await page.addInitScript(palette => {
        try { localStorage.setItem("workiq-evidence.palette.v1", palette); localStorage.setItem("workiq-evidence.theme", "light"); } catch {}
    }, DOC_PALETTE);
    return page;
}
async function expectDocumentationAppearance(target) {
    await expect(target.locator("html")).toHaveAttribute("data-evidence-theme", "light");
    await expect(target.locator("html")).toHaveAttribute("data-evidence-palette", DOC_PALETTE);
    await expect.poll(() => target.locator("html").evaluate(node => getComputedStyle(node).getPropertyValue("--page").trim())).toBe(DOC_PAGE_COLOR);
}
const proof = process.env.WIRE_DOC_PROOF;
const widgetsOnly = process.env.WIRE_DOC_CAPTURE === "widgets";
const reportsOnly = process.env.WIRE_DOC_CAPTURE === "reports";
const analyzeOnly = process.env.WIRE_DOC_CAPTURE === "analyze";
const cardsOnly = process.env.WIRE_DOC_CAPTURE === "cards";
const pluginOnly = process.env.WIRE_DOC_CAPTURE === "plugin";
// Guide images are captured at twice their CSS size so they stay sharp on high-density screens.
const scale = 2;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const day = process.env.WIRE_DOC_DAY ?? new Date().toISOString().slice(0, 10);
// With WIRE_DOC_DAY, the browser's clock starts on that day too, so dated readings match the guides' examples.
const pinClock = page => process.env.WIRE_DOC_DAY ? page.clock.install({ time: new Date(day + "T18:00:00Z") }) : undefined;
const at = (days, seconds = 0) => new Date(Date.parse(day + "T12:00:00Z") - days * 86400000 + seconds * 1000).toISOString();

function documentationRecords() {
    const prompts = [
        "Find the release review messages from jordan@example.invalid about Avery Chen and list the open questions.",
        "Read the rollout checklist and identify the remaining tasks.",
        "Prepare a PowerPoint outline for the Northstar launch review.",
        "List unresolved decisions from the mailbox review.",
        "Find the calendar agenda for the design review.",
        "Summarize the PowerPoint feedback from the launch planning chat.",
        "Read the service review notes and list the recorded follow-ups.",
        "Find the support plan for the next release.",
        "Inspect the available fields before reading the calendar.",
        "Read the architecture notes about regional failover.",
        "Find the launch checklist and the owner of the support handoff.",
        "Check whether the rollout planning thread has a final decision.",
        "Read last week's release checklist.",
        "Find the earlier design review agenda.",
        "List the open questions from the prior service review.",
        "Read the support handoff notes from last week.",
    ];
    return prompts.map((text, index) => {
        const row = fixture("documentation-" + index);
        const days = index < 12 ? 1 + index % 6 : index - 4;
        const startedAt = at(days);
        row.capturedAt = startedAt;
        row.sourceSessionId = "documentation-chat-" + index;
        row.sourceSessionName = ["Launch preparation", "Design review", "Service review", "Support handoff"][index % 4];
        row.project = "Northstar";
        row.projectId = "documentation-northstar";
        row.title = text;
        row.followUpPrompts = [];
        row.userPrompt = {
            text, status: "full", sourceTimestamp: startedAt, sourceEventId: "documentation-prompt-" + index,
            ...(index === 11 ? {} : { authorship: { actor: index % 3 === 1 ? "agent" : "user",
                basis: index % 3 === 1 ? "source-agent" : "source-user" } }),
        };
        if (index === 0) row.userPrompt.text += " Focus on the Northstar launch review and the support handoff. "
            + "Separate decisions that were recorded from questions that are still open. "
            + "For each open question, include the relevant message date and the team responsible for the next review. "
            + "Keep release readiness, customer communication, regional rollout, and support coverage in separate sections. "
            + "Do not treat an unanswered thread as agreement or infer a deadline from the meeting schedule. "
            + "Include conflicting answers with their original context, and distinguish the latest update from the earlier proposal. "
            + "End with a concise checklist of the decisions the reviewers still need to make.";
        row.toolCalls = Array.from({ length: index < 4 ? 2 : 1 }, (_, call) => {
            const failed = index < 4 && call === 0;
            const unknown = index === 11;
            const discovery = index === 8;
            const apiPath = ["/me/messages", "/me/drive/root", "/me/calendarView"][(index + call) % 3];
            // Every failure keeps a recorded reason, so the guides show WIRE explaining why each call failed.
            // The timeout is Copilot's own error; the others are Work IQ's answer for the entry they asked for.
            const timedOut = failed && index === 0;
            const durationMs = timedOut ? 30000 : failed ? 1800 + index * 240 : 240 + index * 60;
            const returned = failed && !timedOut ? [null,
                { code: "ErrorItemNotFound", message: "The specified object was not found in the store." },
                { code: "TooManyRequests", message: "Too many requests. Retry after 30 seconds." },
                { code: "ServiceUnavailable", message: "The service is temporarily unavailable.", requestId: "4f6c2a8e-1b7d-4e3a-9c5f-2d8b6e0a7c13" }][index] : null;
            return {
                ...row.toolCalls[0],
                tool: discovery ? "workiq-get_schema" : "workiq-fetch",
                toolCallId: `documentation-call-${index}-${call}`,
                startEventId: `documentation-start-${index}-${call}`,
                ...(unknown ? {} : { completionEventId: `documentation-end-${index}-${call}`,
                    completedAt: new Date(Date.parse(startedAt) + durationMs).toISOString(), durationMs }),
                startedAt,
                requestArgs: discovery ? { path: "/me/calendarView" } : { entityUrls: [apiPath] },
                requestedApiPath: apiPath,
                toolSucceeded: unknown ? null : !failed,
                reportedOutcome: unknown ? "unknown" : failed ? "failed" : "succeeded",
                ...(timedOut ? { failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded",
                    diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure",
                        message: "MCP server 'workiq': MCP error -32001: Request timed out" } } }
                    : returned ? { failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null } } : {}),
                apiResults: unknown || discovery || timedOut ? [] : [{ index: 0, path: apiPath,
                    statusCode: failed ? [403, 404, 429, 503][index] : 200,
                    ...(returned ? { indexKind: "response-array-position", errorCode: returned.code,
                        errorDiagnostic: { version: 1, source: "workiq-error-json", status: "recorded", code: returned.code, message: returned.message,
                            ...(returned.requestId ? { requestId: returned.requestId } : {}) } } : {}),
                    evidenceLevel: "intermediary-reported" }],
            };
        });
        if (index !== 11) row.originalModelEvidence = {
            version: 1, sourceSessionId: row.sourceSessionId, promptEventId: row.userPrompt.sourceEventId,
            promptMessageId: "documentation-message-" + index, partial: false, ambiguous: false,
            responses: [{
                eventId: "documentation-response-" + index, apiCallId: "documentation-api-" + index,
                at: at(days, 8), turnId: "documentation-turn-" + index,
                model: ["gpt-5.4", "claude-sonnet-4.6"][index % 2], modelStatus: "recorded",
            }],
        };
        // Invented token receipts; a few interactions stay unmetered so coverage gaps remain visible.
        // The second request re-reads the first one's context and writes the final answer.
        const first = { freshInput: 4000 + index * 1700, cacheRead: 9000 + (index % 5) * 6000, cacheWrite: index % 4 === 0 ? 1200 : 0 };
        // The call before the prompt held the conversation the first request re-read, as collection records it.
        if (![5, 9, 11].includes(index)) row.usageBaseline = { input: first.cacheRead, at: at(days, -60) };
        if (![5, 9, 11].includes(index)) row.usageCalls = [{
            receiptId: "documentation-usage-" + index, apiCallId: "documentation-api-" + index,
            model: ["gpt-5.4", "claude-sonnet-4.6"][index % 2], at: at(days, 8),
            tokens: { ...first, output: 120 + index * 10 },
        }, {
            receiptId: "documentation-answer-" + index, apiCallId: "documentation-answer-api-" + index,
            model: ["gpt-5.4", "claude-sonnet-4.6"][index % 2], at: at(days, 9), answer: true,
            tokens: { freshInput: 900 + index * 50, cacheRead: first.freshInput + first.cacheRead + first.cacheWrite, cacheWrite: 0, output: 680 + index * 80 },
        }];
        return row;
    });
}

test("capture documentation through the normal renderer with isolated light-theme data", {
    skip: !output || !proof || pluginOnly,
    timeout: 240000,
}, async t => {
    await mkdir(output, { recursive: true });
    await mkdir(proof, { recursive: true });
    const records = documentationRecords(), cleanups = [];
    let browser, app, receipt;
    t.after(async () => {
        try { await browser?.close(); }
        finally { for (const cleanup of cleanups) await cleanup(); }
        if (app) await assert.rejects(stat(app.root), error => error.code === "ENOENT");
        if (receipt?.completed) {
            receipt.cleanup = { browserClosed: !browser.isConnected(), runtimeClosed: true, temporaryStoreRemoved: true };
            await writeFile(path.join(proof, "capture-receipt.json"), JSON.stringify(receipt, null, 2));
        }
    });
    app = await searchFixture({ after: cleanup => cleanups.push(cleanup) }, { records, reply: false, frontend: "react", copilotAccess: true,
        // The guides of this checkout, without checking GitHub for newer ones.
        documentation: { sourceOptions: { fixtureRemote: null } },
        // Invented detection: no Copilot CLI found, so this computer's profile and WSL never reach the images.
        cliDetection: { "cli-windows": { sessionRoot: null, available: false, reason: "not-found" }, "cli-wsl": { sessionRoot: null, available: false, reason: "not-found" } } });
    receipt = {
        sourceCommit: git("rev-parse", "HEAD"), sourceTree: git("rev-parse", "HEAD^{tree}"),
        sourceChanges: git("diff", "HEAD", "--name-only", "--", "lib", "web", "assets", "package.json", "package-lock.json"),
        fixtureDay: day, fixtureSha256: sha256(JSON.stringify(records)), fixture: "tests/documentation/documentation-screenshots.mjs",
        fixtureFileSha256: sha256(await readFile(new URL(import.meta.url))),
        fixtureHelpers: {},
        renderer: "react", access: "copilot-only", theme: "light", colorScheme: "light", timeZone: "UTC", collectionTimers: false,
        deviceScaleFactor: scale,
        profile: "Invented source-profile fixture; no remote avatar.",
        images: [], files: [], completed: false,
    };
    assert.equal(receipt.sourceChanges, "", "Capture only an immutable product source candidate.");
    for (const file of ["tests/support/helpers.mjs", "tests/search/live-search-fixture.mjs", "tests/collection/source-profile-fixture.mjs", "tests/reports/report-journey-helpers.mjs"]) {
        receipt.fixtureHelpers[file] = sha256(await readFile(file));
    }
    await writeFile(path.join(proof, "fixture.json"), JSON.stringify(records, null, 2));
    const originals = new Map(), seeded = new Map();
    const titles = ["Launch review", "Earlier release checklist", "Design review agenda",
        "Service follow-ups", "Support plan", "Architecture notes", "Call results"];
    for (const [index, title] of (analyzeOnly ? [] : widgetsOnly || cardsOnly ? titles.slice(0, 1) : titles).entries()) {
        const state = await loadBoardState(app.context), owner = "documentation-saved-" + index;
        const selected = index === 0 ? [2, 5] : [[12], [4], [6], [7], [9], [10]][index - 1];
        const preview = await app.exports.preview(owner, undefined, {
            title, promptMode: "masked", formats: index === 0 ? ["json"] : ["html", "json"],
            dateSelection: { range: "custom", from: at(14).slice(0, 10), to: day },
            timeContext: { timeZone: "UTC", locale: "en-US" },
            reportFocus: { version: 1, preset: "all", outcome: "all", services: [] },
        }, { kind: "selected", revision: state.revision, scenarioIds: selected.map(item => records[item].scenarioId) });
        await app.exports.review(owner, preview.previewId, true, { timeZone: "UTC", locale: "en-US" });
        const { bundle } = await app.exports.confirm(owner, preview.previewId, true, { timeZone: "UTC", locale: "en-US" });
        seeded.set(title, bundle.bundleId);
        for (const file of Object.values(bundle.files)) originals.set(file, await readFile(file));
    }
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: scale,
        colorScheme: "light", timezoneId: "UTC", locale: "en-US" });
    await documentationAppearance(page);
    await pinClock(page);
    page.setDefaultTimeout(15000);
    const errors = [], outside = [], mutations = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
        const url = new URL(request.url());
        if (request.method() === "POST") mutations.push(url.pathname);
    });
    await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(app.runtime.url).origin && !["blob:", "data:"].includes(url.protocol)) {
            outside.push(url.href);
            return route.abort();
        }
        return route.continue();
    });
    // The fixture runs without the launcher, so it doesn't know which release is installed and the
    // account menu would leave out What's new. Supply this checkout's latest release tag and commit.
    const installedTag = git("describe", "--tags", "--abbrev=0", "--match", "v*");
    const installedCommit = git("rev-parse", installedTag + "^{commit}");
    receipt.installedRelease = { tag: installedTag, commit: installedCommit, source: "git tag of this checkout" };
    await page.route("**/api/app-update", async route => {
        const response = await route.fetch(), status = await response.json();
        if (!response.ok() || status.installed !== null) return route.fulfill({ response });
        return route.fulfill({ response, json: { ...status, installed: installedCommit, installedRelease: { tag: installedTag, commit: installedCommit,
            notes: `## What's new in ${installedTag}\n`, url: `https://github.com/likamrat/wire/releases/tag/${installedTag}` } } });
    });
    const ready = () => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    const drawerFrame = () => ({ region: [page.locator("#reportPreviewDrawer")], pad: 0 });
    const compareFrame = () => ({ region: [page.locator("#pageTitle"), page.locator("#periodComparisonResults .comparison-chart")], pad: 16 });
    async function capture(name, { locator, region, pad = 16, height, privateOnly = false, top = false, hover } = {}) {
        if (reportsOnly && !name.startsWith("report-") && name !== "saved-report") return;
        await expectDocumentationAppearance(page);
        assert.equal(await page.evaluate(() => matchMedia("(prefers-color-scheme: light)").matches), true);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => document.getAnimations().every(animation =>
            animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
        if (top) {
            await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
            await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
        }
        if (hover) {
            await hover.target.hover(); await expect(page.getByRole("tooltip").filter({ visible: true }).first()).toContainText(hover.tooltip);
        } else await page.mouse.move(10, 70);
        // Let hover readings and tooltips finish fading in.
        await page.waitForFunction(() => document.getAnimations().every(animation =>
            animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
        const file = path.join(privateOnly ? proof : output, name + ".png");
        let clip;
        if (region) {
            // Frame the named elements, or the whole page beside the sidebar and below the header.
            const view = page.viewportSize(), boxes = [];
            if (region === "viewport") boxes.push(await page.evaluate(() => ({ x: 0, y: 0, width: document.documentElement.clientWidth, height: innerHeight })));
            else if (region === "workspace") boxes.push(await page.evaluate(() => {
                const main = document.querySelector("#main").getBoundingClientRect();
                const header = document.querySelector(".app-header").getBoundingClientRect();
                return { x: main.x, y: header.bottom, width: document.documentElement.clientWidth - main.x, height: innerHeight - header.bottom };
            }));
            else for (const item of region) boxes.push(await item.boundingBox());
            if (hover) boxes.push(await page.getByRole("tooltip").filter({ visible: true }).first().boundingBox());
            assert.ok(boxes.every(Boolean), name + ": every framed element is on screen");
            const x = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.x)) - pad));
            const y = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.y)) - pad));
            const right = Math.min(view.width, Math.ceil(Math.max(...boxes.map(b => b.x + b.width)) + pad));
            const bottom = Math.min(view.height, y + (height ?? Infinity), Math.ceil(Math.max(...boxes.map(b => b.y + b.height)) + pad));
            clip = { x, y, width: right - x, height: bottom - y };
        }
        const bytes = locator ? await locator.screenshot({ path: file }) : await page.screenshot({ path: file, ...(clip ? { clip } : {}) });
        const width = bytes.readUInt32BE(16), pixels = bytes.readUInt32BE(20);
        if (clip) assert.deepEqual([width, pixels], [clip.width * scale, clip.height * scale], name + " is captured natively, not resampled");
        receipt.images.push({ name, privateOnly, sha256: sha256(bytes), bytes: bytes.length, width, height: pixels,
            cssWidth: width / scale, cssHeight: pixels / scale, deviceScaleFactor: scale, viewport: page.viewportSize() });
    }
    async function captureComparePromptSize() {
        const section = page.locator(".compare-prompt-size");
        await expect(section).toContainText("Median size of retained original prompts");
        await section.evaluate(n => scrollBy(0, n.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom - 32));
        await capture("compare-prompt-size", { region: [section], pad: 16 });
        await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    }
    async function preparedChange(action) {
        const response = page.waitForResponse(item => item.url().endsWith("/api/preview"));
        await action();
        const result = await response, body = await result.json();
        assert.equal(result.status(), 200, body.error);
        await expect(page.getByRole("button", { name: "Save report", exact: true })).toBeEnabled();
        return body;
    }
    async function finish() {
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
        assert.equal(mutations.some(route => /collection\/now|access\/command|delete|recollect/.test(route)), false);
        for (const [file, bytes] of originals) assert.deepEqual(await readFile(file), bytes);
        receipt.completed = true;
        receipt.browserVersion = browser.version();
        receipt.nodeVersion = process.version;
        await writeFile(path.join(proof, "capture-receipt.json"), JSON.stringify(receipt, null, 2));
    }

    await page.goto(app.runtime.url + (reportsOnly ? "#reports" : "#analyze"));
    await ready();
    await chooseTheme(page, "light");
    if (!reportsOnly) {
        await expect(page.locator("#activityListSummary")).toContainText("16 interactions · 20 matching tool calls");
        await expect(page.locator("#activityList article.card-glance").first()).toBeVisible();
        // Analyze opens on the four figures above the interactions; each row narrows the list.
        await expect(page.locator("#analyzeFigures")).toBeVisible();
        // Why calls failed opens its first tool so the image shows the reasons and codes the guide describes.
        const failedTool = page.locator("#analyzeFigures details.analyze-figure-tool-item").first();
        await failedTool.locator("summary").click();
        await expect(failedTool.locator(".analyze-figure-quick-head")).toBeVisible();
        await capture("analyze-figures", { top: true, region: [page.locator("#analyzeFigures")], pad: 12 });
        await failedTool.locator("summary").click();
        const failedLabel = page.locator("#outcomeChart").getByText("Tool failed", { exact: true });
        await capture("analyze", { region: [page.locator(".analyze-chart-grid")], pad: 12,
            hover: { target: failedLabel, tooltip: "4 of 20 tool calls" } });
        // The failure with a Work IQ request ID, for the plugin guide's support steps.
        await page.locator("#activityList article").filter({ hasText: "mailbox review" }).locator(".card-glance-when").click();
        await page.locator("#requestContent").getByRole("button", { name: /^Inspect recorded evidence: Call #1 / }).click();
        const supportCall = page.locator("#requestContent .reader-call-run").first().locator("section").first();
        await expect(supportCall).toContainText("Recorded start");
        await expect(page.locator("#requestContent")).toContainText("4f6c2a8e-1b7d-4e3a-9c5f-2d8b6e0a7c13");
        const supportError = page.locator("#requestContent").getByText("1 returned entry", { exact: true }).first();
        await supportError.evaluate(n => { const body = n.closest("#contextSidebarBody");
            body.scrollTo({ top: body.scrollTop + n.getBoundingClientRect().top - body.getBoundingClientRect().top - 72, behavior: "instant" }); });
        await capture("call-support-details", { region: [supportError, supportCall], pad: 16 });
        await page.getByRole("button", { name: "Close interaction", exact: true }).click();
        await expect(page.locator("#contextSidebar")).toBeHidden();
        await page.setViewportSize({ width: 1600, height: 1000 });
        const card = page.locator("#activityList article").filter({ hasText: "jordan@example.invalid" });
        // A plain click on the row opens the reader on its failed call.
        await expect(card.getByRole("link", { name: /^Open interaction: .*Opens on its failed call$/ })).toHaveCount(1);
        await card.locator(".card-glance-when").click();
        await expect(page.locator("#contextSidebar")).toBeVisible();
        await expect(page.locator("#contextSidebar")).toContainText("Request timed out");
        const expanded = page.locator('#requestContent [data-reader-section=prompt] .prompt-preview-toggle[aria-expanded=true]');
        if (await expanded.count()) await expanded.click();
        await page.locator("#contextSidebarBody").evaluate(n => n.scrollTo({ top: 0, behavior: "instant" }));
        await capture("wire-overview", { top: true, region: "viewport", pad: 0 });
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.locator("#contextSidebarBody").evaluate(n => n.scrollTo({ top: 0, behavior: "instant" }));
        // The list may settle after the reader opens; place the row below the header once it holds still.
        const rowTop = () => card.evaluate(n => Math.round(n.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom));
        for (const settle of [0, 1200]) {
            await page.waitForTimeout(settle);
            await expect.poll(async () => {
                await card.evaluate(n => scrollBy(0, n.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom - 64));
                return rowTop();
            }).toBe(64);
        }
        await page.locator("#requestContent .reader-section-jumps").getByRole("button", { name: /^Calls/ }).click();
        await capture("interaction", { region: "workspace", pad: 0 });
        // The reader's Tokens section holds the token breakdown.
        await page.locator("#requestContent .reader-section-jumps").getByRole("button", { name: "Tokens", exact: true }).click();
        const usage = page.locator('#contextSidebar [data-reader-section="usage"]');
        await expect(usage).toContainText("5,980");
        // Measured from the reader's own scroll box, so the drawer's wrappers don't shift where Token usage lands.
        await usage.evaluate(n => { const body = n.closest("#contextSidebarBody");
            body.scrollTo({ top: body.scrollTop + n.getBoundingClientRect().top - body.getBoundingClientRect().top - 8, behavior: "instant" }); });
        await card.evaluate(n => scrollBy(0, n.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom - 64));
        // Framed on Token usage itself: the reader's end can't scroll it to the top, and a sticky section header would cut a line.
        await capture("interaction-tokens", { region: [usage], pad: 10 });
        if (analyzeOnly) { await finish(); return; }
        await page.getByRole("button", { name: "Maximize interaction", exact: true }).click();
        await expect(page.getByRole("button", { name: "Restore reader width", exact: true })).toBeVisible();
        await page.locator("#contextSidebarBody").evaluate(n => n.scrollTo({ top: 0, behavior: "instant" }));
        await capture("interaction-maximized", { region: [page.locator("#contextSidebar")], pad: 0 });
        await page.getByRole("button", { name: "Restore reader width", exact: true }).click();
        if (!widgetsOnly) {
            await page.locator("#contextSidebar .report-draft-trigger").click();
            const picker = page.getByRole("dialog", { name: "Report drafts" });
            await picker.getByRole("button", { name: "New draft", exact: true }).click();
            await picker.getByLabel("Draft name").fill("Launch follow-up");
            await capture("report-draft", { locator: picker });
            await picker.getByRole("button", { name: "Create draft and add" }).click();
            await expect(page.locator("#contextSidebar .report-draft-trigger")).toContainText("Launch follow-up");
            await page.getByRole("button", { name: "Dismiss confirmation" }).click();
        }
        await page.getByRole("button", { name: "Close interaction", exact: true }).click();
        await expect(page.locator("#contextSidebar")).toBeHidden();
        await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running"));
        await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
        await page.locator("#wireSearch").fill("POWER");
        await expect(page.locator(".wire-search-hit")).toHaveCount(3);
        await expect(page.locator(".wire-search-hit").first()).toBeVisible();
        await capture("literal-search", { region: [page.locator("#wireSearch"), page.locator("#wireSearchPanel")], pad: 8 });
        await page.locator("#wireSearchClear").click();
        await page.locator("#wireSearch").press("Escape");
        if (!widgetsOnly) {
            const hide = page.locator("#activityList .card-glance").getByRole("button", { name: "Hide this interaction", exact: true });
            await hide.first().click(); await hide.first().click();
            await page.locator("#analyzeHiddenSection").click();
            const hidden = page.locator("#activityList");
            await expect(hidden.getByRole("button", { name: "Restore this interaction", exact: true })).toHaveCount(2);
            await expect(hidden).not.toContainText("jordan@example.invalid");
            await capture("hidden-cards", { region: [page.locator("#analyzeReferenceEntry"), page.locator("#activityList")], pad: 8 });
            await page.getByRole("button", { name: "Restore all (2)" }).click();
            await expect(card).toBeVisible();
            // Start the next pages without the restore notice.
            await page.reload(); await ready();
        }
        if (cardsOnly) { await finish(); return; }
        if (widgetsOnly) {
            await page.locator("#comparePeriods").click();
            await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");
            await capture("compare-periods", compareFrame());
            await captureComparePromptSize();
            await page.getByRole("button", { name: "By tool", exact: true }).click();
            await capture("compare-by-tool", { privateOnly: true, ...compareFrame() });
            await finish();
            return;
        }
    }

    if (reportsOnly) {
        await page.locator('nav [data-nav=analyze]').click();
        await ready();
        await page.locator("#activityList article.card-glance .card-glance-open").first().click();
        await page.locator("#contextSidebar .report-draft-trigger").click();
        const picker = page.getByRole("dialog", { name: "Report drafts" });
        await picker.getByRole("button", { name: "New draft", exact: true }).click();
        await picker.getByLabel("Draft name").fill("Launch follow-up");
        await picker.getByRole("button", { name: "Create draft and add" }).click();
        await page.getByRole("button", { name: "Dismiss confirmation" }).click();
        await page.getByRole("button", { name: "Close interaction", exact: true }).click();
    }
    await page.locator('nav [data-nav=reports]').click();
    await ready();
    await capture("report-choices", { region: "workspace", pad: 0, top: true });
    let prepared = await preparedChange(() => page.locator("#reportPreset-errors").click());
    assert.equal(prepared.snapshot.reportPopulation.reference.length, 12);
    assert.equal(prepared.records.length, 4);
    const report = page.frameLocator(".report-contained-frame");
    await expect(report.locator("h1")).toHaveText("Errors & failures");
    await expect(report.locator("body")).toContainText("4 of 12 interactions had recorded errors.");
    await capture("report-preview", drawerFrame());
    await report.locator('.report-nav a[href$="#prompt-size"]').click();
    await expect(report.locator("section#prompt-size")).toBeVisible();
    await capture("report-prompt-size", { region: [report.locator("section#prompt-size").locator("xpath=..")], pad: 16 });
    await report.locator('.report-nav a').first().click();
    await expect(report.locator("body")).toContainText("Avery Chen");
    await clickReportOption(page, /^Report text:/);
    await page.locator("#additionalMasking summary").click();
    prepared = await preparedChange(() => page.locator("#manualTerms").fill("Avery Chen"));
    await expect(report.locator("body")).not.toContainText("Avery Chen");
    await capture("report-privacy", drawerFrame());
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await closeReportSettings(page);
    await selectActivityOption(page, "preparedReportView", "text");
    await expect(page.locator("#reportTextInspection .prompt-report")).toBeVisible();
    await capture("report-text", drawerFrame());
    await selectActivityOption(page, "preparedReportView", "report");
    await report.locator(".wire-reading-interaction>summary").first().click();
    await report.locator('.report-nav a[href$="#examples"]').click();
    await capture("report-expanded", drawerFrame());
    await report.locator(".wire-example-editor>summary").first().click();
    await report.getByLabel("Your note", { exact: true }).first()
        .fill("Expected a list of review messages. Check how the mailbox timeout was explained.");
    prepared = await preparedChange(() => report.getByRole("button", { name: "Update note", exact: true }).first().click());
    await expect(report.locator(".wire-reading-interaction").first()).toHaveAttribute("open", "");
    await expect(report.locator(".wire-example-editor").first()).toHaveAttribute("open", "");
    await report.locator(".wire-example-editor").first().evaluate(node => { document.activeElement?.blur(); node.scrollIntoView({ block: "center", behavior: "instant" }); });
    await capture("report-example", { region: [report.locator(".wire-example-editor").first()], pad: 16 });
    await page.getByRole("button", { name: "Expand sections", exact: true }).click();
    await page.getByRole("button", { name: "Collapse sections", exact: true }).click();
    await clickReportOption(page, "Formats: HTML");
    for (const format of ["pdf", "json", "markdown"]) {
        prepared = await preparedChange(() => page.locator(`#formatOptions input[value="${format}"]`).check());
    }
    await page.keyboard.press("Escape");
    await closeReportSettings(page);
    for (const format of ["html", "pdf", "json", "md"]) {
        await selectActivityOption(page, "preparedReportView", "product-report." + format);
        const file = page.locator("#reportFileInspection .saved-file-preview:visible");
        if (format === "pdf") await file.locator('.saved-pdf-pages[aria-busy="false"]').waitFor();
        else if (format === "html") await expect(file.frameLocator("iframe").locator("h1")).toHaveText("Errors & failures");
        else await expect(file.locator(format === "json" ? ".saved-json-tree" : ".saved-markdown")).toBeVisible();
        if (format !== "pdf") {
            await page.locator("#reportFileInspection").getByRole("button", { name: "Source", exact: true }).click();
            assert.equal(await page.locator("#reportFileInspection pre:visible").textContent(), prepared.files["product-report." + format]);
            await page.locator("#reportFileInspection")
                .getByRole("button", { name: format === "json" ? "Tree" : "Preview", exact: true }).click();
        }
        await capture(format === "html" ? "report-file-preview" : "report-file-" + format,
            { privateOnly: format !== "html", top: true, ...drawerFrame() });
    }
    await selectActivityOption(page, "preparedReportView", "coverage-and-redaction-manifest.json");
    await page.locator("#reportFileInspection").getByRole("button", { name: "Source", exact: true }).click();
    assert.equal(await page.locator("#reportFileInspection pre:visible").textContent(),
        prepared.files["coverage-and-redaction-manifest.json"]);
    await page.locator("#reportFileInspection").getByRole("button", { name: "Tree", exact: true }).click();
    await capture("report-manifest", { privateOnly: true, ...drawerFrame() });
    await selectActivityOption(page, "preparedReportView", "report");
    await clickReportOption(page, /^Report text:/);
    prepared = await preparedChange(() => page.locator('[name=promptMode][value=original]').check());
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    await expect(page.locator(".report-save-warning")).toBeVisible();
    await capture("report-save-warning", { locator: page.locator(".report-save-warning") });
    const savedResponse = page.waitForResponse(item => item.url().endsWith("/api/export"));
    await page.getByRole("button", { name: "Mask detected details and save", exact: true }).click();
    assert.equal((await savedResponse).status(), 200);
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    const state = await loadBoardState(app.context);
    const saved = state.exports.find(item => item.title === "Errors & failures");
    assert.equal(saved.promptMode, "masked");
    for (const [name, file] of Object.entries(saved.files)) {
        const bytes = await readFile(file);
        receipt.files.push({ name, sha256: sha256(bytes), bytes: bytes.length });
        originals.set(file, bytes);
    }
    await page.getByRole("button", { name: "Open saved report", exact: true }).click();
    const brief = page.getByRole("article", { name: "Report brief" });
    await expect(brief).toContainText("4 of 12 interactions had recorded errors.");
    await expect(brief.getByRole("button", { name: /^Report call / })).toBeVisible();
    await capture("saved-report", { region: "workspace", pad: 0 });
    if (reportsOnly) { await finish(); return; }
    await page.getByRole("button", { name: "Back to Reports", exact: true }).click();
    await viewAllSavedReports(page);
    await page.locator("#savedReportSearch").fill("Launch review");
    await page.getByRole("button", { name: "View report: Launch review", exact: true }).click();
    await expect(page.locator("#savedReportReader h1")).toHaveText("Launch review");
    await expect(brief).toBeVisible();
    await capture("saved-json-only", { privateOnly: true, region: "workspace", pad: 0 });

    await page.getByRole("button", { name: "Back to saved reports", exact: true }).click();
    await page.locator("#comparePeriods").click();
    await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");
    await capture("compare-periods", compareFrame());
    await captureComparePromptSize();
    for (const name of ["Timeline", "By tool", "Timing"]) {
        await page.getByRole("button", { name, exact: true }).click();
        await capture("compare-" + name.toLowerCase().replaceAll(" ", "-"), { privateOnly: true, ...compareFrame() });
    }
    const paired = await preparedChange(() => page.getByRole("button", { name: "Create report", exact: true }).click());
    assert.ok(paired.snapshot.periodComparison);
    await expect(page.locator("#reportLibraryLink")).toHaveText("Back to comparison");
    await capture("period-report", { privateOnly: true, top: true, region: "workspace", pad: 0 });
    await page.locator("#reportLibraryLink").click();
    await expect(page.locator("#periodComparisonStatus")).toHaveText("Comparison ready.");

    await page.goto(app.runtime.url); await ready();
    await page.locator('nav [data-nav=trends]').click();
    const sections = page.getByRole("navigation", { name: "Trends sections" });
    await sections.getByRole("button", { name: "Overview" }).click();
    await expect(page.locator("#trendsView")).toHaveAttribute("aria-busy", "false");
    // A day with activity and no recorded error: the reading shows 0 of its interactions.
    const quiet = page.locator("#trendsOverviewPlot [data-trend-mark]").nth(1);
    await expect(quiet).not.toHaveAttribute("aria-label", /no matching dated calls/);
    await capture("trends-overview", { top: true, pad: 12,
        region: [page.getByRole("navigation", { name: "Trends sections" }), page.locator("#trendsView .trends-landing"),
            page.locator("#trendsView .trends-start:not(.trends-explore)")],
        hover: { target: quiet, tooltip: "0 of 2 interactions" } });
    await sections.getByRole("button", { name: "Charts" }).click();
    await page.getByRole("button", { name: "Show or hide charts", exact: true }).click();
    await page.getByRole("dialog", { name: "Show or hide charts" }).getByRole("button", { name: "Open all charts" }).click();
    await page.getByRole("button", { name: "Collapse all", exact: true }).click();
    await expect(page.locator(".trends-panel:visible")).toHaveCount(9);
    await page.setViewportSize({ width: 1440, height: 1200 });
    await capture("trends-collapsed", { top: true, region: [page.locator("#pageTitle"), page.locator(".trends-panel:visible").last()], pad: 24 });
    await page.setViewportSize({ width: 1440, height: 1000 });
    // One chart at a time, as from Trend measures: selecting a day offers its prompts.
    await page.getByRole("navigation", { name: "Trend measures" }).getByRole("button", { name: "Prompt size", exact: true }).click();
    const promptSize = page.locator('.trends-panel[data-family="prompt-size"]');
    // The invented prompt whose sender WIRE couldn't read isn't a sender series, so 11 of the 12 prompts are charted.
    await expect(promptSize).toContainText("11 of 11 prompts measured");
    // The day before the capture day always has two Human prompts; Trends shows their standard median.
    const yesterday = new Date(Date.parse(at(1))).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const humanDay = promptSize.getByRole("button", { name: new RegExp(`^${yesterday}: Human, \\d+ bytes$`) });
    await humanDay.focus(); await humanDay.press("Enter");
    await expect(promptSize.getByRole("button", { name: "View 2 prompts", exact: true })).toBeVisible();
    await promptSize.evaluate(n => scrollBy(0, n.getBoundingClientRect().top - document.querySelector(".app-header").getBoundingClientRect().bottom - 24));
    await capture("trends-prompt-size", { region: [promptSize], pad: 16,
        hover: { target: humanDay, tooltip: "prompts measured" } });

    await page.locator('nav [data-nav=settings]').click();
    await expect(page.locator("#settingsSearch")).toBeVisible();
    await navigateSettings(page, "display");
    await capture("settings-display", { region: [page.locator("[data-settings-section=themes]")], pad: 16 });
    await navigateSettings(page, "trends");
    await expect(page.locator("#defaultTrendChart-control")).toContainText("Errors & failures");
    await capture("trends-default", { region: [page.locator("[data-settings-section=trends]")], pad: 16 });
    await page.locator("#settingsSearch").fill("record");
    await expect(page.locator("#settingsSearchResults")).toBeVisible();
    await expect(page.locator("#settingsSearchResults")).toContainText("Privacy & saved data");
    await expect(page.locator("#settingsSearchResults")).toContainText("Collection status");
    await capture("settings-search", { region: [page.locator("#settingsSearch"), page.locator("#settingsSearchResults")], pad: 12 });
    await page.locator("#settingsSearch").fill("");
    await navigateSettings(page, "connection");
    await page.locator("#settingsStatusLink a").click();
    await expect(page.locator("#collectionStatus")).toHaveText("Collection paused");
    await expect(page.locator("#collectionIssueLabel")).toHaveText("History not checked");
    await page.locator("#freshHelp summary").press("Enter");
    await expect(page.locator("#freshHelpBody")).toContainText("Paused collection stays paused");
    await capture("collection-status", { top: true, region: [page.locator("#pageTitle"), page.locator("#collectionIssues")], pad: 12 });

    // The sidebar account opens the account menu with collection's state word and Sign out.
    const accountTrigger = page.locator("#wireAccountTrigger"), accountMenu = page.getByRole("menu", { name: "WIRE account" });
    await accountTrigger.click();
    await expect(accountMenu).toBeVisible();
    await expect(accountMenu.getByRole("menuitem", { name: /^Sign out/ })).toBeVisible();
    await expect(accountMenu.getByRole("menuitem", { name: "What's new", exact: true })).toBeVisible();
    await capture("account-menu", { region: [accountMenu, accountTrigger], pad: 4 });
    await page.keyboard.press("Escape");
    await expect(accountMenu).toBeHidden();

    await page.locator("nav [data-nav=documentation]").click();
    const guides = page.locator("#documentationView");
    await guides.locator("nav.docs-tree").getByRole("link", { name: "Architecture", exact: true }).click();
    await expect(guides.locator("article.docs-article h1")).toHaveText("Architecture");
    await capture("documentation-guide-tree", { top: true, region: [guides], pad: 0, height: 460 });
    await finish();
});

test("capture first connection and the new-source review with an invented, unapproved Copilot app and CLI", {
    skip: !output || !proof || pluginOnly,
    timeout: 120000,
}, async t => {
    await mkdir(output, { recursive: true });
    await mkdir(proof, { recursive: true });
    const cleanups = [], external = [], errors = [], writes = [];
    const { root, context } = await privateFixture({ after: fn => cleanups.push(fn) }, []);
    const home = path.join(root, "invented-copilot"), id = "00000000-0000-4000-8000-0000000000d0";
    const { db } = await createProfileSource(home);
    db.prepare("INSERT INTO sessions(id,title,session_type) VALUES(?,?,?)").run(id, "Launch preparation", "general_chat");
    db.close();
    await mkdir(path.join(home, "session-state", id), { recursive: true });
    await writeFile(path.join(home, "session-state", id, "events.jsonl"),
        JSON.stringify({ id: "documentation-start", timestamp: new Date().toISOString(), type: "session.start", data: { sessionId: id, version: 1 } }) + "\n");
    await writeFile(path.join(home, "session-store.db"), "");
    const previousHome = process.env.COPILOT_HOME;
    process.env.COPILOT_HOME = home;
    let access, runtime, browser;
    t.after(async () => {
        await browser?.close(); await runtime?.close(); await access?.close();
        if (previousHome === undefined) delete process.env.COPILOT_HOME;
        else process.env.COPILOT_HOME = previousHome;
        for (const fn of cleanups.reverse()) await fn();
    });
    access = await createCopilotRuntimeAccess(context);
    // Invented CLI detection keeps this machine's Windows profile and WSL homes out of the image.
    const cliDetection = {
        "cli-windows": { sessionRoot: "C:\\Users\\you\\.copilot\\session-state", available: true },
        "cli-wsl": { sessionRoot: null, available: false, reason: "not-found" },
    };
    runtime = await startServer(context, createExportController(context), { port: 0, access, frontend: "react", collector: { timers: false, cliDetection },
        // An invented, never-added agent shows the welcome's second step; Add isn't pressed, so nothing is installed.
        copilotAgent: { status: async () => ({ available: true, added: false, adding: false, places: [{ id: "local", label: "Windows", added: false }] }),
            add: () => { throw new Error("The documentation capture never adds the agent."); } },
        githubProfile: { fetch: async () => new Response(profilePNG, { headers: { "content-type": "image/png" } }) },
        documentation: { sourceOptions: { fixtureRemote: null } } });
    browser = await chromium.launch();
    // Tall enough for the source block, the Schedule switches and the approval summary in one native capture.
    const page = await browser.newPage({ viewport: { width: 1440, height: 2000 }, deviceScaleFactor: scale,
        colorScheme: "light", timezoneId: "UTC", locale: "en-US" });
    await documentationAppearance(page);
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (request.method() === "POST" && /collection\/(configure|enabled|now)/.test(request.url())) writes.push(request.url()); });
    const origin = new URL(runtime.url).origin;
    await page.route(url => url.origin !== origin && !["blob:", "data:"].includes(url.protocol), route => { external.push(route.request().url()); return route.abort(); });
    const images = [];
    async function capture(name, options) {
        await expectDocumentationAppearance(page);
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(10, 70);
        await page.waitForFunction(() => document.getAnimations().every(animation =>
            animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
        const file = path.join(output, name + ".png");
        const bytes = options.locator ? await options.locator.screenshot({ path: file }) : await page.screenshot({ path: file, clip: options.clip });
        const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
        if (options.clip) assert.deepEqual([width, height], [options.clip.width * scale, options.clip.height * scale], name + " is captured natively");
        images.push({ name, sha256: sha256(bytes), bytes: bytes.length, width, height, cssWidth: width / scale, cssHeight: height / scale });
    }

    await page.goto(runtime.url);
    await expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await chooseTheme(page, "light");
    const welcome = page.getByRole("dialog").filter({ has: page.locator("#welcomeReviewSource") });
    await expect(welcome).toBeVisible();
    const agentStep = welcome.locator("#welcomeAgentStep");
    await expect(agentStep).toBeVisible();
    await expect(agentStep).toContainText("Add the WIRE agent to GitHub Copilot");
    await capture("first-connection", { locator: welcome });

    await page.locator("#welcomeReviewSource").click();
    const records = page.getByRole("switch", { name: "Token records", exact: true });
    await expect(records).toBeChecked();
    await expect(page.locator("#sourceUsageRecordsHelp")).toContainText("Reading token records uses no tokens and costs nothing.");
    await expect(page.locator("#approvalScope")).toContainText("Read token records");
    // The disposable source lives in a temporary folder; show an ordinary Copilot home instead of this machine's path.
    const shown = process.platform === "win32" ? "C:\\Users\\you\\.copilot" : "/home/you/.copilot";
    await page.evaluate(([from, to]) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue.includes(from)) node.nodeValue = node.nodeValue.replaceAll(from, to);
        for (const input of document.querySelectorAll("input")) if (input.value.includes(from)) input.value = input.value.replaceAll(from, to);
    }, [home, shown]);
    assert.equal(await page.evaluate(from => document.body.innerText.includes(from)
        || [...document.querySelectorAll("input")].some(input => input.value.includes(from)), root), false, "No fixture path is visible");
    const block = page.locator("#connectionSource"), commit = page.locator("#sourceCommit");
    await block.evaluate(node => node.scrollIntoView({ block: "start", behavior: "instant" }));
    await page.evaluate(() => scrollBy(0, -120));
    const boxes = [await block.boundingBox(), await commit.boundingBox()], pad = 16;
    const x = Math.floor(Math.min(...boxes.map(b => b.x)) - pad), y = Math.floor(Math.min(...boxes.map(b => b.y)));
    const clip = { x, y, width: Math.ceil(Math.max(...boxes.map(b => b.x + b.width)) + pad) - x,
        height: Math.ceil(Math.max(...boxes.map(b => b.y + b.height)) + pad) - y };
    assert.ok(clip.y + clip.height <= page.viewportSize().height, "The source and its approval summary fit on screen");
    await capture("sources-new-connection", { clip });

    assert.deepEqual(writes, [], "Reviewing a source never approves it");
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    await writeFile(path.join(proof, "connection-receipt.json"), JSON.stringify({
        sourceCommit: git("rev-parse", "HEAD"), fixture: "tests/documentation/documentation-screenshots.mjs",
        deviceScaleFactor: scale, theme: "light", profile: "Invented source-profile fixture; displayed paths replaced with an ordinary Copilot home.",
        images, browserVersion: browser.version(), nodeVersion: process.version }, null, 2));
});

test("capture the WIRE panel and Ask the WIRE agent inside a stand-in Copilot host with invented activity", {
    skip: !output || !proof || (process.env.WIRE_DOC_CAPTURE && !pluginOnly),
    timeout: 120000,
}, async t => {
    await mkdir(output, { recursive: true });
    await mkdir(proof, { recursive: true });
    const cleanups = [], errors = [], outside = [], asked = [];
    let browser, panels;
    t.after(async () => {
        await browser?.close(); await panels?.close();
        for (const cleanup of cleanups.reverse()) await cleanup();
    });
    const app = await searchFixture({ after: cleanup => cleanups.push(cleanup) }, { records: documentationRecords(), reply: false, frontend: "react", copilotAccess: true,
        cliDetection: { "cli-windows": { sessionRoot: null, available: false, reason: "not-found" }, "cli-wsl": { sessionRoot: null, available: false, reason: "not-found" } } });
    // The plugin's own panel server frames WIRE, as in the Copilot app; Ask is answered here and never reaches a chat.
    panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => app.runtime.url,
        ask: async request => { asked.push(request); return { ok: true }; } });
    browser = await chromium.launch();
    // About the width of the Copilot app's canvas panel.
    const page = await browser.newPage({ viewport: { width: 960, height: 680 }, deviceScaleFactor: scale,
        colorScheme: "light", timezoneId: "UTC", locale: "en-US", reducedMotion: "reduce" });
    await documentationAppearance(page);
    await pinClock(page);
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    const allowed = [new URL(app.runtime.url).origin];
    await page.route(url => !allowed.includes(url.origin) && !url.origin.startsWith("http://127.0.0.1") && !["blob:", "data:"].includes(url.protocol),
        route => { outside.push(route.request().url()); return route.abort(); });
    const images = [];
    async function capture(name, options) {
        await expectDocumentationAppearance(wire);
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(2, 2);
        await wire.locator("body").evaluate(() => document.fonts.ready);
        const file = path.join(output, name + ".png");
        const bytes = await page.screenshot({ path: file, ...options });
        const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
        images.push({ name, sha256: sha256(bytes), bytes: bytes.length, width, height, cssWidth: width / scale, cssHeight: height / scale });
    }

    await page.goto(await panels.panelUrl(null, { ready: true }));
    const wire = page.frameLocator("#wire");
    await expect(wire.locator("#workspace")).toHaveAttribute("aria-busy", "false");
    await expectDocumentationAppearance(wire);
    await expect(wire.locator("#activityListSummary")).toContainText("16 interactions · 20 matching tool calls");
    await capture("copilot-panel", {});

    // One row with a failed call and the clean row below it, each with its Ask control.
    const failed = wire.locator("#activityList article").filter({ hasText: "jordan@example.invalid" });
    const clean = wire.locator("#activityList article").filter({ hasText: "Read the service review notes" });
    for (const row of [failed, clean]) await expect(row.getByRole("button", { name: /Ask the WIRE agent/ })).toHaveCount(1);
    await failed.evaluate(n => n.scrollIntoView({ block: "center", behavior: "instant" }));
    const boxes = [await failed.boundingBox(), await clean.boundingBox()], pad = 12;
    const x = Math.floor(Math.min(...boxes.map(b => b.x)) - pad), y = Math.floor(Math.min(...boxes.map(b => b.y)) - pad);
    const clip = { x, y, width: Math.ceil(Math.max(...boxes.map(b => b.x + b.width)) + pad) - x,
        height: Math.ceil(Math.max(...boxes.map(b => b.y + b.height)) + pad) - y };
    assert.ok(clip.y >= 0 && clip.y + clip.height <= page.viewportSize().height, "Both rows fit on screen");
    await capture("copilot-ask-agent", { clip });

    assert.deepEqual(asked, [], "Capturing never asks the agent");
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    await writeFile(path.join(proof, "plugin-receipt.json"), JSON.stringify({
        sourceCommit: git("rev-parse", "HEAD"), fixture: "tests/documentation/documentation-screenshots.mjs", fixtureDay: day,
        host: "plugin/com.github.copilot/extensions/wire/panel.mjs", deviceScaleFactor: scale, theme: "light",
        images, browserVersion: browser.version(), nodeVersion: process.version }, null, 2));
});