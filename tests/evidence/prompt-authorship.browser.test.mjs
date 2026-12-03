import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { directMessageReference, promptInstallation } from "../analyze/prompt-authorship-fixture.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { atomicJson } from "../../lib/collector-io.mjs";
import { navigateMain, selectActivityOption, closeAnalyzeFilters } from "../support/helpers.mjs";
import { prepareReportPreview, clickReportOption } from "../reports/report-journey-helpers.mjs";
import { promptAuthorship } from "../../lib/prompt-authorship.mjs";

async function setup(t, { reports = false } = {}) {
    const browser = await chromium.launch();
    // Release Chromium's local connections before the installation's server-close hook.
    t.after(() => browser.close());
    const app = await promptInstallation(t);
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const origin = new URL(app.runtime().url).origin, errors = [], denied = [];
    const allowed = ["/api/snapshot", "/api/collection/status", "/api/assessment/detail", ...(reports
        ? ["/api/report-artifacts/list", "/api/preview", "/api/privacy-review", "/api/export", "/api/cancel-preview"] : [])];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin === origin && (req.method() === "GET" || allowed.includes(url.pathname))) return route.continue();
        denied.push(url.pathname); return route.abort();
    });
    t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(denied, []); });
    const sources = () => Promise.all(app.sourceFiles.map(file => readFile(file)));
    const originalFiles = await sources();
    await app.runtime().collector.collectNow();
    return { app, page, sources, originalFiles };
}

const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");
// A sender WIRE can't read is a WIRE problem in the shared problem message: what happened, why, and what to do next.
const nothingToDo = "WIRE counts it as a defect to fix. You don't need to do anything.";
const recheck = "WIRE rechecks it against the original chat automatically while collection is on. You don't need to do anything.";
async function expectProblem(node, why, next) {
    await expect(node.locator(".problem-message-what")).toHaveText("WIRE couldn't read who sent this prompt. This is a problem in WIRE, not your data.");
    await expect(node.locator(".problem-message-detail")).toHaveText(why);
    await expect(node.locator(".problem-message-next")).toHaveText(next);
}
const card = (page, id) => page.locator(`article[data-view-key="request:${id}"]`);
const nextPage = page => page.locator("#activityPager").getByRole("button", { name: "Next", exact: true }).click();
const label = item => ({ user: "Human prompt", agent: "Agent prompt", unknown: "Prompt" })[item.actor]
    + (item.data.isAutopilotContinuation || item.data.source === "autopilot" ? " (automatic continuation)" : "");

async function inspectOriginal(page, item, name) {
    await expect(page.locator("#requestContent")).toHaveAttribute("data-view-key", `request:${item.scenarioId}`);
    const region = page.getByRole("region", { name, exact: true });
    const text = region.getByLabel("Exact recorded prompt text", { exact: true });
    await expect(text).toBeVisible();
    assert.equal(await text.textContent(), item.data.content);
}

test("collecting the original event repairs an unverified human prompt without rewriting the interaction", { timeout: 30000 }, async t => {
    const { app, page, sources, originalFiles } = await setup(t);
    const human = app.cases.find(i => i.name === "human"), current = await loadBoardState(app.context);
    const records = structuredClone(current.evidence), record = records.find(r => r.scenarioId === human.scenarioId);
    record.userPrompt.authorship = { actor: "unknown", basis: "invalid-source" };
    record.userPrompt.authorshipVersion = 4;
    await replaceEvidence(app.context, () => ({ records, importCoverage: current.importCoverage }));
    await page.goto(app.runtime().url); await ready(page);
    if (!await card(page, human.scenarioId).count()) await nextPage(page);
    const row = card(page, human.scenarioId);
    await expect(row.locator(".request-card-author")).toHaveText("Prompt");
    await expectProblem(row.locator(".request-card-origin-reason"), "When this was saved, WIRE's sender check didn't support the form Copilot saved this message in, and it didn't note which part.", recheck);
    await row.locator(".request-card-open").press("Enter");
    await inspectOriginal(page, human, "Prompt");
    await expectProblem(page.locator(".request-original .reader-sender-problem"), "When this was saved, WIRE's sender check didn't support the form Copilot saved this message in, and it didn't note which part.", recheck);
    await app.runtime().collector.collectNow();
    await page.goto(app.runtime().url); await ready(page);
    if (!await row.count()) await nextPage(page);
    await expect(row.locator(".request-card-author")).toHaveText("Human prompt");
    await row.locator(".request-card-open").press("Enter");
    await inspectOriginal(page, human, "Human prompt");
    await expect(page.locator(".request-original .reader-sender-problem")).toHaveCount(0);
    await page.locator("#closeContextSidebar").click();
    if (!await row.count()) await nextPage(page);
    await expect(row.locator(".request-card-author")).toHaveText("Human prompt");
    const after = (await loadBoardState(app.context)).evidence.find(r => r.scenarioId === human.scenarioId);
    assert.deepEqual(after.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.equal(after.userPrompt.sourceEventId, record.userPrompt.sourceEventId);
    assert.equal(after.userPrompt.text, record.userPrompt.text);
    assert.deepEqual(after.toolCalls, record.toolCalls);
    assert.deepEqual(await sources(), originalFiles);
});

test("Analyze, the reader and a saved report preserve the recorded author and exact original text", { timeout: 90000 }, async t => {
    const { app, page, sources, originalFiles } = await setup(t, { reports: true });
    const before = await loadBoardState(app.context), seen = new Set();
    const selected = app.cases.filter(i => ["human", "kickoff", "automatic", "conflict"].includes(i.name));
    await page.goto(app.runtime().url); await ready(page);
    await selectActivityOption(page, "outcomeFilter", "success"); await ready(page); await closeAnalyzeFilters(page);
    await expect(page.locator("#activityListSummary")).toHaveText("10 interactions · 10 matching tool calls");
    for (let p = 0; p < 2; p++) {
        if (p) await nextPage(page);
        const keys = await page.locator("#activityList article").evaluateAll(nodes => nodes.map(n => n.dataset.viewKey));
        for (const key of keys) {
            const item = app.cases.find(i => key === `request:${i.scenarioId}`);
            assert.ok(item); assert.ok(!seen.has(key)); seen.add(key);
            const row = card(page, item.scenarioId), link = row.locator(".request-card-open");
            await expect(row.locator(".request-card-author")).toHaveText(label(item));
            await expect(row.locator(".request-card-author")).toHaveAttribute("data-prompt-actor", item.actor);
            await link.press("Enter"); await inspectOriginal(page, item, label(item));
            const reason = page.locator(".request-original .reader-sender-problem");
            if (item.actor !== "unknown") await expect(reason).toHaveCount(0);
            else await expectProblem(reason, item.issue ? "Copilot recorded this as sent by a person and also marked it as written or continued by an agent."
                : item.basis === "conflicting-source" ? "The saved sender details for this prompt disagree." : "Copilot didn't record whether a person or an agent sent this.", nothingToDo);
            // Source details says what named a known sender, including that relayed words keep the agent as sender.
            const sender = { "source-agent": "Copilot recorded that an agent sent this prompt. If an agent passes on a person's words, the agent is still the sender.",
                "host-direct-input": "Copilot recorded this prompt as typed directly into the chat." }[item.basis];
            if (sender) await expect(page.locator(`.reader-source-record[data-context-group="${item.scenarioId}"] .reader-record-limits`)).toContainText(sender);
            if (selected.includes(item)) await page.getByRole("button", { name: "Add to report", exact: true }).click();
            await page.goBack(); await expect(link).toBeFocused();
        }
    }
    assert.equal(seen.size, app.cases.length);
    await navigateMain(page, "reports"); await page.locator("#reportDeskActivity").click();
    const picker = page.getByRole("dialog", { name: "Choose activity" });
    await picker.getByRole("radio", { name: /^Selected interactions/ }).check();
    await expect(picker.getByRole("radio", { name: /^Selected interactions/ })).toHaveAccessibleName(/4 interactions/);
    await picker.getByRole("button", { name: "Use activity", exact: true }).click();
    async function prepare(action) {
        const response = page.waitForResponse(r => r.url().endsWith("/api/preview"));
        await action(); const r = await response; assert.equal(r.status(), 200);
        await expect(page.getByRole("button", { name: "Save report", exact: true })).toBeEnabled();
        return r.json();
    }
    await prepare(() => prepareReportPreview(page));
    await clickReportOption(page, "Formats: HTML");
    for (const format of ["json", "markdown"]) await prepare(() => page.locator(`#formatOptions input[value=${format}]`).check());
    await page.keyboard.press("Escape");
    await clickReportOption(page, /^Report text:/);
    const omitted = await prepare(() => page.locator('#reportPrivacyOptions input[value=none]').check());
    const omittedOrigins = omitted.records.map(r => r.prompts.find(p => p.kind === "origin"));
    assert.equal(omittedOrigins.length, selected.length);
    assert.deepEqual(omittedOrigins.map(p => [p.text, p.authorship.actor, p.authorship.basis]).sort(),
        selected.map(i => [null, i.actor, i.basis]).sort());
    const preview = await prepare(() => page.locator('#reportPrivacyOptions input[value=original]').check());
    await page.locator("#reportPrivacyOptions").getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Save report", exact: true }).click();
    const confirm = page.getByRole("button", { name: "Save with chat details", exact: true });
    await expect(confirm).toBeVisible();
    assert.equal((await loadBoardState(app.context)).exports.length, 0);
    await confirm.click();
    await expect(page.locator("#reportsView")).toHaveAttribute("data-report-phase", "saved");
    const saved = await loadBoardState(app.context);
    assert.equal(saved.exports.length, 1);
    const files = saved.exports[0].files;
    for (const file of ["product-report.html", "product-report.json", "product-report.md"]) {
        assert.equal(await readFile(files[file], "utf8"), preview.files[file]);
    }
    const json = JSON.parse(await readFile(files["product-report.json"], "utf8"));
    const origins = json.records.map(r => r.prompts.find(p => p.kind === "origin"));
    assert.equal(origins.length, selected.length);
    for (const item of selected) {
        assert.deepEqual(origins.find(p => p.text === item.data.content)?.authorship, { actor: item.actor, basis: item.basis });
    }
    const projection = JSON.stringify(json.records);
    for (const item of app.cases) assert.equal(projection.includes(item.promptId), false);
    assert.equal(projection.includes(app.parent), false);
    assert.deepEqual(saved.evidence, before.evidence);
    assert.deepEqual(await sources(), originalFiles);
});

test("a system-delivered prompt keeps its delivery separate from a verified sender in Analyze and the reader", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    const prompt = (content, fields, sender = "") => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle", ...fields });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${sender}${content}`;
        return e;
    };
    const call = () => {
        const toolCallId = randomUUID();
        return [event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, arguments: { url: "invented" } }),
            event("tool.execution_complete", { toolCallId, success: false, error: { message: "Invented service failure." } })];
    };
    const frame = `<cross_session_message>\nfrom_session_id: ${app.parent}\n</cross_session_message>\n\n`;
    const relayed = prompt("Invented relayed request from another chat.", { source: "system" }, frame);
    const delivered = prompt("Invented system-delivered request.", { source: "system" });
    // Copilot delivered it, but WIRE can't match its layout; that is WIRE's limit, not proof no sender was named.
    const unchecked = prompt("Invented system-delivered request in an unrecognized layout.", { source: "system" });
    unchecked.data.transformedContent += "\n\nInvented trailing host text.";
    const marked = prompt("Invented agent-written request delivered by Copilot.", { source: "system", agentAuthored: true });
    const scheduled = prompt("Invented scheduled request.", { source: "schedule-42" });
    const automated = prompt("Invented automation request.", { source: "automation-invented" });
    const command = prompt("Invented command request.", { source: "command-invented" });
    const fields = prompt("Invented request with disagreeing sender fields.", { source: "user", agentAuthored: true });
    const human = prompt("Invented direct request.", {});
    // A hidden skill injection between the request and its call is host context, not the prompt that started the work.
    const skill = event("user.message", { content: "Invented skill instructions.", source: "skill-invented", messageId: randomUUID(), delivery: "queued" });
    const unclear = event("user.message", { content: "Invented request without sender details.", messageId: randomUUID(), delivery: "idle" });
    await writeFile(file, [startup, relayed, ...call(), delivered, ...call(), unchecked, ...call(), marked, ...call(), scheduled, ...call(), automated, ...call(),
        command, ...call(), fields, ...call(), human, skill, ...call(), unclear, ...call()].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    assert.equal(state.evidence.some(r => r.userPrompt.sourceEventId === skill.id), false);
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const [e, actor, basis, name, why, issue] of [
        [relayed, "agent", "host-agent-envelope", "Agent prompt", null],
        // Copilot generated system-delivered messages itself; no person sent them.
        [delivered, "agent", "host-system", "Agent prompt", null],
        [unchecked, "agent", "host-system", "Agent prompt", null],
        [marked, "agent", "host-agent-authored", "Agent prompt", null],
        [scheduled, "agent", "host-automation", "Agent prompt", null],
        [automated, "agent", "host-automation", "Agent prompt", null],
        // A command doesn't say who ran it: a counted WIRE defect, never a third sender.
        [command, "unknown", "unsupported-source", "Prompt",
            "A Copilot command created this prompt, and the record doesn't say whether a person or an agent ran it.", "command-source-v1"],
        [fields, "agent", "host-agent-authored", "Agent prompt", null],
        [human, "user", "host-direct-input", "Human prompt", null],
        [unclear, "user", "host-unmarked-input", "Human prompt", null]].reverse()) {
        const record = state.evidence.find(r => r.sourceSessionId === app.child && r.userPrompt.sourceEventId === e.id);
        assert.deepEqual(record.userPrompt.authorship, { actor, basis, ...(issue ? { issue } : {}) });
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        if (!await row.count()) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText(name);
        if (why) await expectProblem(row.locator(".request-card-origin-reason"), why, nothingToDo);
        else await expect(row.locator(".request-card-origin-reason")).toHaveCount(0);
        await link.press("Enter");
        const original = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(original.locator("[data-prompt-actor]").first()).toHaveAttribute("data-prompt-actor", actor);
        await expect(original.locator("pre")).toHaveText(e.data.content);
        if (why) await expectProblem(original.locator(".reader-sender-problem"), why, nothingToDo);
        else await expect(original.locator(".reader-sender-problem")).toHaveCount(0);
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
});

test("host blocks appended after a prompt keep its verified sender, and an unrecognized layout names why the sender is unclear", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    const prompt = (content, suffix, delivery = "idle", sender = "") => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery });
        e.data.transformedContent = `${delivery === "steering" ? "" : `<current_datetime>${e.timestamp}</current_datetime>\n\n`}${sender}${content}${suffix}`;
        return e;
    };
    const call = () => {
        const toolCallId = randomUUID();
        return [event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, arguments: { url: "invented" } }),
            event("tool.execution_complete", { toolCallId, success: true })];
    };
    const notice = "\n\n<system_notification>\n<copilot_pr_assessment_preference>Invented host notice.</copilot_pr_assessment_preference>\n</system_notification>";
    const canvas = "\n\n<canvas-context>Invented canvas quoting <app_user_message_source_json> and </system_notification>.</canvas-context>";
    const relay = `\n\n<cross_session_message>\nfrom_session_id: ${app.parent}\n</cross_session_message>`;
    const referent = "The record names more than one sender for this prompt and doesn't say which one sent it.";
    const cases = [
        [prompt("Invented request followed by a sender frame.", relay + directMessageReference()), "unknown", "conflicting-source", "Prompt", referent, "origin-referent-v1"],
        [prompt("Invented request typed with a canvas open.", canvas + notice + directMessageReference()), "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented request with a canvas, notice, reference and image reminder.", canvas + notice + directMessageReference()
            + "\n\n<system_reminder>\nThe user mentioned images and they have been attached to this message in the order they were mentioned.\n</system_reminder>"),
        "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented request typed with a host notice.", notice + directMessageReference()), "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented request typed while Copilot was working.", notice + directMessageReference(), "steering"), "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented relayed request with a host notice.", notice, "idle", relay.trim() + "\n\n"), "agent", "host-agent-envelope", "Agent prompt", null],
        [prompt("Invented request with peer sender guidance after the reference.",
            directMessageReference() + "\n\n<sender_guidance_json>\n{\"guidance\":\"Invented.\"}\n</sender_guidance_json>"),
        "unknown", "conflicting-source", "Prompt", referent, "origin-referent-v1"],
        [prompt("Invented request with an unrecognized frame after the reference.", directMessageReference() + "\n\n<invented_frame>Invented.</invented_frame>"),
            "user", "host-unmarked-input", "Human prompt", null],
        // Layouts WIRE can't parse no longer hide the sender: no agent marker means a person sent it.
        [prompt("Invented request with unrecognized canvas framing.", canvas + "\n\nInvented trailing host text."), "user", "host-unmarked-input", "Human prompt", null],
        [prompt("Invented request typed with a large canvas and no reference.", `\n\n<canvas-context>${"x".repeat(70000)}</canvas-context>`),
            "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented request typed with a large canvas open.", `\n\n<canvas-context>${"x".repeat(70000)}</canvas-context>` + notice + directMessageReference()),
            "user", "host-direct-input", "Human prompt", null],
        [prompt("Invented relayed request with a large canvas.", `\n\n<canvas-context>${"x".repeat(70000)}</canvas-context>` + notice, "idle", relay.trim() + "\n\n"),
            "agent", "host-agent-envelope", "Agent prompt", null],
        [prompt("Invented request with large host context before it.", directMessageReference(), "idle",
            `<copilot_tauri_workspace>${"x".repeat(70000)}</copilot_tauri_workspace>\n\n`), "user", "host-unmarked-input", "Human prompt", null]];
    await writeFile(file, [startup, ...cases.flatMap(([e]) => [e, ...call()])].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    // A restart keeps the verdicts, and a large-canvas prompt arriving after it is read the same way.
    await app.restart();
    const late = [prompt("Invented request typed with a large canvas after a restart.", `\n\n<canvas-context>${"x".repeat(70000)}</canvas-context>`),
        "user", "host-direct-input", "Human prompt", null];
    await appendFile(file, [late[0], ...call()].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    cases.push(late);
    const state = await loadBoardState(app.context);
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const [e, actor, basis, name, why, issue] of [...cases].reverse()) {
        const record = state.evidence.find(r => r.sourceSessionId === app.child && r.userPrompt.sourceEventId === e.id);
        assert.deepEqual(record.userPrompt.authorship, { actor, basis, ...(issue ? { issue } : {}) });
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        if (!await row.count()) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText(name);
        if (why) await expectProblem(row.locator(".request-card-origin-reason"), why, nothingToDo);
        else await expect(row.locator(".request-card-origin-reason")).toHaveCount(0);
        await link.press("Enter");
        const original = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(original.locator("[data-prompt-actor]").first()).toHaveAttribute("data-prompt-actor", actor);
        await expect(original.locator("pre")).toHaveText(e.data.content);
        if (why) await expectProblem(original.locator(".reader-sender-problem"), why, nothingToDo);
        else await expect(original.locator(".reader-sender-problem")).toHaveCount(0);
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
    // Older saved rules name what they couldn't check, and WIRE rechecks those prompts automatically.
    const current = await loadBoardState(app.context), records = structuredClone(current.evidence);
    const older = [[cases[1][0], "unsupported-source", 15, "When this was saved, WIRE's sender check couldn't get past the canvas or extra context Copilot attached."],
        [cases[2][0], "invalid-source", 5, "When this was saved, WIRE's sender check didn't support the form Copilot saved this message in, and it didn't note which part."],
        [cases[3][0], "system-source", 4, "Copilot delivered this itself, and when it was saved WIRE didn't check such messages for another chat's sender."]]
        .map(([e, basis, version, why]) => {
            const saved = records.find(r => r.sourceSessionId === app.child && r.userPrompt.sourceEventId === e.id);
            Object.assign(saved.userPrompt, { authorship: { actor: "unknown", basis }, authorshipVersion: version });
            return [saved, why];
        });
    await replaceEvidence(app.context, () => ({ records, importCoverage: current.importCoverage }));
    await page.goto(app.runtime().url); await ready(page);
    for (const [saved, why] of older) {
        const row = card(page, saved.scenarioId);
        for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText("Prompt");
        await expectProblem(row.locator(".request-card-origin-reason"), why, recheck);
    }
    // Collection rechecks them against the originals: each gets its sender and the WIRE problem disappears.
    await app.runtime().collector.collectNow();
    await page.goto(app.runtime().url); await ready(page);
    for (const [saved] of older) {
        const row = card(page, saved.scenarioId);
        for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText("Human prompt");
        await expect(row.locator(".request-card-origin-reason")).toHaveCount(0);
    }
});

test("a message sent without typed text shows no typed words, and the context the Copilot app added stays labeled", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    // The recorded Copilot app layout for a pasted image sent with no typed text: the original holds only what the app appended.
    const assetId = "sha256:" + "a".repeat(64);
    const images = "\n\n<system_reminder>\nThe user mentioned images and they have been attached to this message in the order they were mentioned.\n</system_reminder>"
        + "\n\nImage input references (select only for requested edits or reference-based generation). IDs use retained bytes; old or oversized attachments may be resized previews. Use an authorized file path when original fidelity is required:\n"
        + JSON.stringify([{ attachment: 1, image_id: assetId }]);
    const imageOnly = content => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle",
            attachments: [{ type: "file", path: "C:\\invented\\image.png", displayName: "image.png", assetId, mimeType: "image/png", byteLength: 10 }] });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${content}${images}`;
        return e;
    };
    const call = () => {
        const toolCallId = randomUUID();
        return [event("tool.execution_start", { toolName: "workiq-retrieve", mcpServerName: "workiq", mcpToolName: "retrieve", toolCallId, arguments: { query: "invented" } }),
            event("tool.execution_complete", { toolCallId, success: true })];
    };
    const canvas = "<canvas-context>\n- name=\"invented-brief\" type=\"word\" title=\"Invented brief\" panel=\"open\" active=\"true\"\n</canvas-context>";
    const notice = "<system_notification>\n<copilot_pr_assessment_preference>\nInvented host notice.\n</copilot_pr_assessment_preference>\n</system_notification>";
    const cases = [[imageOnly("\n\n" + canvas), "Sent without typed text. The Copilot app added an open canvas."],
        [imageOnly("\n\n" + canvas + "\n\n" + notice), "Sent without typed text. The Copilot app added an open canvas and a notice."]];
    // This chat was created by an agent; its first message follows the kickoff rule, so the cases come after it.
    const first = event("user.message", { content: "Invented first request.", source: "agent-invented" });
    await writeFile(file, [startup, first, ...call(), ...cases.flatMap(([e]) => [e, ...call()])].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    for (const [e, expected] of cases) {
        const record = state.evidence.find(r => r.sourceSessionId === app.child && r.userPrompt.sourceEventId === e.id);
        // The recorded original is kept unchanged; only what WIRE presents as the person's words changes.
        assert.equal(record.userPrompt.text, e.data.content);
        assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
        await page.goto(app.runtime().url); await ready(page);
        const row = card(page, record.scenarioId);
        for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText("Human prompt");
        await expect(row.locator(".request-card-prompt")).toHaveText(expected);
        await expect(row.locator(".prompt-size-value")).toHaveText("No typed text");
        assert.doesNotMatch(await row.innerText(), /canvas-context|system_notification|Invented host notice/);
        await page.goto(app.runtime().url + "#request?request=" + encodeURIComponent(record.scenarioId)); await ready(page);
        const original = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(original.locator(".full-text-unavailable")).toHaveText(expected);
        await expect(original.locator("pre.full-text-content")).toHaveCount(0);
        await expect(page.locator('[data-reader-section="prompt"]').getByRole("button", { name: /^Copy/ })).toHaveCount(0);
        await expect(page.locator('[data-reader-section="prompt"]')).toContainText("Prompt size: No typed text");
        const added = original.locator("details.reader-app-context");
        await expect(added).not.toHaveAttribute("open", "");
        await added.locator("summary").click();
        await expect(added.locator("summary")).toHaveText("Added by the Copilot app");
        await expect(added.locator("pre")).toHaveText(e.data.content.slice(2));
    }
});

test("a reply naming hidden skill context opens the run's own prompt, or no original when the run doesn't prove one", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    const run = (name, { named = "skill", skillRun = true } = {}) => {
        const interactionId = randomUUID(), toolCallId = randomUUID(), turnId = randomUUID();
        const human = event("user.message", { content: `Invented ${name} request.`, messageId: randomUUID(), delivery: "idle", interactionId });
        human.data.transformedContent = `<current_datetime>${human.timestamp}</current_datetime>\n\n${human.data.content}`;
        const skill = event("user.message", { content: `Invented ${name} skill instructions.`, source: "skill-pdf", messageId: randomUUID(),
            delivery: "idle", ...(skillRun ? { interactionId } : {}) });
        const reply = event("assistant.message", { originatingMessageId: (named === "skill" ? skill : human).data.messageId, interactionId,
            toolRequests: [{ toolCallId }], turnId });
        return { human, skill, events: [human, skill, reply,
            event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, turnId, interactionId, arguments: { url: "invented" } }),
            event("tool.execution_complete", { toolCallId, success: true })] };
    };
    const proven = run("skill-named"), control = run("human-named", { named: "human" }), unproven = run("unproven", { skillRun: false });
    await writeFile(file, [startup, ...unproven.events, ...control.events, ...proven.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context), records = state.evidence.filter(r => r.sourceSessionId === app.child);
    for (const r of [proven, control, unproven]) assert.ok(!records.some(record => record.userPrompt.sourceEventId === r.skill.id
        || record.userPrompt.text === r.skill.data.content), "Hidden skill context never becomes the original");
    const unresolved = records.find(r => r.toolCalls.some(c => unproven.events.at(-2).data.toolCallId === c.toolCallId));
    assert.equal(unresolved.userPrompt.sourceEventId, undefined);
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const r of [control, proven]) {
        const record = records.find(x => x.userPrompt.sourceEventId === r.human.id);
        assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        if (!await row.count()) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText("Human prompt");
        await link.press("Enter");
        const original = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(original.locator("pre")).toHaveText(r.human.data.content);
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
});

test("a sub-agent's Work IQ call stays with the prompt whose request spawned it, through recorded IDs only", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data, agentId) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), ...(agentId ? { agentId } : {}), data });
    const prompt = (content, sender = "") => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle" });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${sender}${content}${sender ? "" : directMessageReference()}`;
        return e;
    };
    // The root reply requests a task call (and possibly direct calls); each sub-agent's turn names the task call that spawned it.
    const spawn = (requester, agentId, parent = requester.agentId, direct = []) => {
        const task = randomUUID(), turnId = randomUUID();
        const request = event("assistant.message", { originatingMessageId: requester.data.messageId ?? requester.data.originatingMessageId,
            turnId: requester.data.turnId ?? randomUUID(), toolRequests: [{ toolCallId: task }, ...direct.map(toolCallId => ({ toolCallId }))] }, parent);
        return { request, task, turnId, events: [request, event("subagent.started", { toolCallId: task, agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented." }),
            event("assistant.turn_start", { turnId, parentToolCallId: task }, agentId)] };
    };
    const workiq = (agentId, turnId, origin, { toolCallId = randomUUID(), replyTurn = turnId, reply = true } = {}) => ({ toolCallId, events: [
        ...(reply ? [event("assistant.message", { originatingMessageId: origin, turnId: replyTurn, toolRequests: [{ toolCallId }] }, agentId)] : []),
        event("tool.execution_start", { toolName: "workiq-ask", mcpServerName: "workiq", mcpToolName: "ask", toolCallId, turnId, arguments: { question: "Invented." } }, agentId),
        event("tool.execution_complete", { toolCallId, success: true }, agentId)] });
    const human = prompt("Invented request answered directly and by a sub-agent.");
    const directId = randomUUID(), delegated = spawn(human, "explore-1", undefined, [directId]);
    const directCall = workiq(undefined, delegated.request.data.turnId, human.data.messageId, { toolCallId: directId, reply: false });
    const delegatedCall = workiq("explore-1", delegated.turnId, human.data.messageId);
    const relayed = prompt("Invented relayed request.", `<cross_session_message>\nfrom_session_id: ${app.parent}\n</cross_session_message>\n\n`);
    const agentSpawn = spawn(relayed, "explore-2"), agentCall = workiq("explore-2", agentSpawn.turnId, relayed.data.messageId);
    const nestedHuman = prompt("Invented request a nested sub-agent answers.");
    const outer = spawn(nestedHuman, "task-3");
    const inner = spawn({ ...outer.request, agentId: "task-3", data: { ...outer.request.data, turnId: outer.turnId } }, "explore-4", "task-3");
    const nestedCall = workiq("explore-4", inner.turnId, nestedHuman.data.messageId);
    // Controls: no recorded spawn keeps the earlier handling; recorded contradictions refuse without an order fallback.
    const unbound = prompt("Invented request whose sub-agent turn names no task call.");
    const unboundCall = workiq("explore-5", randomUUID(), unbound.data.messageId);
    const twoParents = prompt("Invented request whose sub-agent turn names two task calls.");
    const first = spawn(twoParents, "explore-6"), second = spawn(twoParents, "explore-6");
    second.events[2].data.turnId = first.turnId;
    const twoParentsCall = workiq("explore-6", first.turnId, twoParents.data.messageId);
    const otherTurn = prompt("Invented request whose leaf reply is a different sub-agent turn.");
    const otherSpawn = spawn(otherTurn, "explore-7"), otherTurnCall = workiq("explore-7", otherSpawn.turnId, otherTurn.data.messageId, { replyTurn: randomUUID() });
    const competing = prompt("Invented request whose task call two replies requested.");
    const competingSpawn = spawn(competing, "explore-8");
    const rival = event("assistant.message", { originatingMessageId: competing.data.messageId, turnId: randomUUID(), toolRequests: [{ toolCallId: competingSpawn.task }] });
    const competingCall = workiq("explore-8", competingSpawn.turnId, competing.data.messageId);
    await writeFile(file, [startup, prompt("Invented first message from the creator."), human, ...delegated.events, ...directCall.events, ...delegatedCall.events,
        relayed, ...agentSpawn.events, ...agentCall.events, nestedHuman, ...outer.events, ...inner.events, ...nestedCall.events, unbound, ...unboundCall.events,
        twoParents, ...first.events, ...second.events, ...twoParentsCall.events, otherTurn, ...otherSpawn.events, ...otherTurnCall.events,
        competing, ...competingSpawn.events, rival, ...competingCall.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const owner = (state, call) => state.evidence.find(r => r.sourceSessionId === app.child && r.toolCalls.some(c => c.toolCallId === call.toolCallId));
    const callOf = (state, call) => owner(state, call).toolCalls.find(c => c.toolCallId === call.toolCallId);
    const before = await loadBoardState(app.context);
    const mixed = owner(before, delegatedCall);
    assert.equal(owner(before, directCall), mixed, "The direct call and the sub-agent's call share the prompt's interaction");
    assert.equal(mixed.promptAssociationEvidence.method, "delegated-task");
    assert.deepEqual(callOf(before, directCall).promptLink, { version: 1, promptEventId: human.id, requestEventId: delegated.request.id });
    for (const [call, origin, author] of [[delegatedCall, human, { actor: "user", basis: "host-direct-input" }],
        [agentCall, relayed, { actor: "agent", basis: "host-agent-envelope" }], [nestedCall, nestedHuman, { actor: "user", basis: "host-direct-input" }]]) {
        const record = owner(before, call);
        assert.equal(record.userPrompt.sourceEventId, origin.id);
        assert.deepEqual(record.userPrompt.authorship, author);
        assert.equal(record.promptAssociationEvidence.method, "delegated-task");
        assert.equal(callOf(before, call).promptLink, undefined, "A delegated call is never recorded as directly linked");
    }
    // Each delegated call keeps its own fact: the task call that spawned its sub-agent and its single requesting sub-agent reply.
    for (const [call, task] of [[delegatedCall, delegated.task], [agentCall, agentSpawn.task], [nestedCall, inner.task]]) {
        assert.deepEqual(callOf(before, call).delegation, { version: 1, promptEventId: owner(before, call).userPrompt.sourceEventId,
            taskCallId: task, leafRequestEventId: call.events[0].id });
    }
    assert.equal(callOf(before, directCall).delegation, undefined);
    for (const [call, reason] of [[unboundCall, "unlinked"], [twoParentsCall, "ambiguous-link"], [otherTurnCall, "ambiguous-link"], [competingCall, "ambiguous-link"]]) {
        const record = owner(before, call);
        assert.equal(record.userPrompt.sourceEventId, undefined, "No original is chosen without one consistent recorded spawn");
        assert.equal(record.userPrompt.capture.reason, reason);
    }
    await appendFile(file, JSON.stringify(event("session.info", { message: "Invented later activity." })) + "\n");
    await app.restart(); await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    for (const call of [directCall, delegatedCall, agentCall, nestedCall, unboundCall, twoParentsCall, otherTurnCall, competingCall]) {
        assert.deepEqual(owner(after, call), owner(before, call));
    }
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const [record, name, note] of [
        [owner(after, delegatedCall), "Human prompt", "Copilot linked 1 of 2 tool calls directly to the prompt. Copilot recorded that this prompt's request started the sub-agent that made the others."],
        [owner(after, agentCall), "Agent prompt", "Copilot recorded that this prompt's request started the sub-agent that made this tool call."]]) {
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        if (!await row.count()) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText(name);
        await link.press("Enter");
        await expect(page.locator('[data-reader-section="prompt"] .request-original pre')).toHaveText(record.userPrompt.text);
        await expect(page.locator(`.reader-source-record[data-context-group="${record.scenarioId}"] .reader-record-limits p`).first()).toHaveText(note);
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
    const appendCycle = async (rows, restart = false) => {
        await appendFile(file, rows.map(e => JSON.stringify(e) + "\n").join(""));
        if (restart) await app.restart();
        await app.runtime().collector.collectNow();
        return loadBoardState(app.context);
    };
    const observe = async (record, requiredCalls) => {
        const fresh = page.waitForResponse(r => r.url().endsWith("/api/snapshot") && r.ok());
        await page.goto(app.runtime().url); const snap = await (await fresh).json(); await ready(page);
        const shown = snap.scenarios.find(s => s.scenarioId === record.scenarioId);
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        const author = await row.locator(".request-card-author").innerText();
        await link.press("Enter");
        const note = await page.locator(`.reader-source-record[data-context-group="${record.scenarioId}"] .reader-record-limits p`).first().innerText();
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
        return {author, method: record.promptAssociationEvidence?.method, note,
            calls: requiredCalls.map(c => {
                const item = shown.toolCalls.find(a => a.toolCallId === c.toolCallId);
                assert.ok(item);
                return {direct:!!item.promptLink,rootCharge:!!item.requestingModelCharge};
            })};
    };
    const a=prompt("Invented direct-first checkpoint admission."), aid=randomUUID(), as=spawn(a,"late-worker-a",undefined,[aid]);
    const ad=workiq(undefined,as.request.data.turnId,a.data.messageId,{toolCallId:aid,reply:false});
    const ac=workiq("late-worker-a",as.turnId,a.data.messageId);
    let s=await appendCycle([a,...as.events,...ad.events]);
    const directBefore=await observe(owner(s,ad),[ad]);
    s=await appendCycle(ac.events,true);
    assert.equal(owner(s,ad),owner(s,ac));
    const directAfter=await observe(owner(s,ad),[ad,ac]);

    const b=prompt("Invented delegated-first checkpoint admission."),bs=spawn(b,"worker-b");
    const bc=workiq("worker-b",bs.turnId,b.data.messageId);
    s=await appendCycle([b,...bs.events,...bc.events]);
    const delegatedBefore=await observe(owner(s,bc),[bc]);
    // A root call with no requesting reply, sub-agent, or spawning relation, after the same prompt.
    const orderOnly=workiq(undefined,randomUUID(),b.data.messageId,{reply:false});
    s=await appendCycle(orderOnly.events,true);
    const afterOrder=owner(s,orderOnly);
    const delegatedAfter=await observe(afterOrder,afterOrder.scenarioId===owner(s,bc).scenarioId?[bc,orderOnly]:[orderOnly]);

    const absent=prompt("Invented sub-agent turn with no leaf requester."),abs=spawn(absent,"worker-c");
    const absentLeaf=workiq("worker-c",abs.turnId,absent.data.messageId,{reply:false});
    s=await appendCycle([absent,...abs.events,...absentLeaf.events],true);
    const leaf=await observe(owner(s,absentLeaf),[absentLeaf]);
    t.diagnostic(JSON.stringify({directBefore,directAfter,delegatedBefore,delegatedAfter,leaf}));
    assert.equal(directAfter.calls[0].direct,true);
    assert.deepEqual(directAfter.calls[1],{direct:false,rootCharge:false});
    assert.deepEqual(leaf.calls,[{direct:false,rootCharge:false}]);
    assert.deepEqual(Object.keys(owner(s, absentLeaf).toolCalls.find(c => c.toolCallId === absentLeaf.toolCallId).delegation).sort(),
        ["promptEventId", "taskCallId", "version"], "With no recorded leaf reply, no leaf request is claimed");
    assert.equal(delegatedAfter.note, "Copilot recorded that this prompt's request started the sub-agent that made 1 of 2 tool calls. No link to the prompt was retained for the other tool call.");
    assert.equal(directAfter.note, "Copilot linked 1 of 2 tool calls directly to the prompt. Copilot recorded that this prompt's request started the sub-agent that made the others.");
    assert.doesNotMatch(delegatedAfter.note,/sub-agent that made (these tool calls|the others|this tool call)/,
        "A root order-only call is not a call made by the prior sub-agent");
    assert.match(directAfter.note,/sub-agent/,"A late qualifying delegated path should remain visible alongside the exact direct fact");

    const frozenStore=await import("../../copilot-bridge/store.mjs");
    const frozenOrigin=await import("../../copilot-bridge/prompt-authorship.mjs");
    const readFrozen=await frozenStore.loadBoardState(app.context,{readOnly:true});
    const oldMixed=owner(readFrozen,ac),oldLinked=frozenOrigin.promptAuthorship.requestLink(oldMixed);
    assert.match(oldLinked.note,/1 of 2 tool calls directly/);
    assert.equal(callOf(readFrozen,ac).promptLink,undefined);
    assert.notEqual(frozenOrigin.promptAuthorship.requestLink(owner(readFrozen,absentLeaf)).association,"explicit-source-link");
    const {createExportController}=await import("../../lib/export.mjs");
    const {readSavedReportView,readSavedArtifactFile}=await import("../../lib/report-artifacts.mjs");
    const reports=createExportController(app.context);
    const rpt=await reports.preview("owned-sender-test",undefined,{saveMode:"local",promptMode:"none",formats:["json"]},
        {kind:"selected",scenarioIds:[oldMixed.scenarioId],revision:readFrozen.revision});
    const checkPrivate=text=>{
        for(const raw of [as.task,ac.events[0].id,"leafRequestEventId","taskCallId"]) assert.equal(text.includes(raw),false);
    };
    checkPrivate(JSON.stringify(rpt));
    const {bundle}=await reports.confirm("owned-sender-test",rpt.previewId,true,undefined,
        {localSave:{...rpt.localSaveRequest,keepChatDetailsConfirmed:false}});
    const reportState=await loadBoardState(app.context);
    const saved=await readSavedArtifactFile(app.context,reportState,bundle.bundleId,"report","json");
    checkPrivate(saved.bytes.toString()); checkPrivate((await readSavedReportView(app.context,reportState,bundle.bundleId)).text);

    // Two distinct prompt/reply pairs claim the same spawning task. The second
    // requester was recorded before the start but arrives in a later journal slice.
    const firstRoot=prompt("Invented first root for a delayed contradiction."), rivalRoot=prompt("Invented different root for the same spawning task.");
    const subtree=spawn(firstRoot,"contradicted-worker");
    const rivalRequest=event("assistant.message",{originatingMessageId:rivalRoot.data.messageId,turnId:randomUUID(),
        toolRequests:[{toolCallId:subtree.task}]});
    const active=workiq("contradicted-worker",subtree.turnId,firstRoot.data.messageId);
    s=await appendCycle([firstRoot,rivalRoot,...subtree.events,...active.events.slice(0,-1)],true);
    assert.equal(callOf(s,active).delegation?.promptEventId,firstRoot.id);
    assert.equal(callOf(s,active).completionEventId,null);
    const sibling=workiq("contradicted-worker",subtree.turnId,firstRoot.data.messageId);
    s=await appendCycle([rivalRequest,active.events.at(-1),...sibling.events],true);
    const projected=await observe(owner(s,active),[active]);
    const priorCall=callOf(s,active),newRecord=owner(s,sibling);
    t.diagnostic(JSON.stringify({frozenAndReportPrivacy:"pass",lateContradiction:{
        earlierStartNowCompleted:priorCall.completionEventId===active.events.at(-1).id,
        stillNamesFirstRoot:priorCall.delegation?.promptEventId===firstRoot.id,
        sourceDetails:projected.note,direct:projected.calls[0].direct,rootCharge:projected.calls[0].rootCharge,
        newlyStartedSibling:newRecord.userPrompt.capture?.reason??null,
        newSiblingDelegation:!!callOf(s,sibling).delegation}}));
    assert.equal(priorCall.completionEventId,active.events.at(-1).id);
    assert.equal(newRecord.userPrompt.capture?.reason,"ambiguous-link","The same checkpoint sees the competing requesters");
    assert.equal(projected.calls[0].direct,false);
    assert.equal(projected.calls[0].rootCharge,false);
    assert.doesNotMatch(projected.note,/this prompt's request started the sub-agent/,
        "A known competing task requester is not missing context and cannot keep an affirmative attribution");
    // Same question for an already-completed call: an absent leaf requester
    // becomes a positively conflicting one after the checkpoint has been saved.
    const finishedRoot=prompt("Invented completed delegation with later contrary leaf evidence.");
    const completeSpawn=spawn(finishedRoot,"completed-worker");
    const wrongLeaf=event("assistant.message",{originatingMessageId:finishedRoot.data.messageId,turnId:randomUUID(),
        toolRequests:[{toolCallId:randomUUID()}]},"completed-worker");
    const finished=workiq("completed-worker",completeSpawn.turnId,finishedRoot.data.messageId,{toolCallId:wrongLeaf.data.toolRequests[0].toolCallId,reply:false});
    s=await appendCycle([finishedRoot,...completeSpawn.events,...finished.events],true);
    assert.equal(callOf(s,finished).delegation?.promptEventId,finishedRoot.id);
    assert.equal(callOf(s,finished).delegation?.leafRequestEventId,undefined);
    s=await appendCycle([wrongLeaf],true);
    const completedView=await observe(owner(s,finished),[finished]);
    const snapRead=page.waitForResponse(r=>r.url().endsWith("/api/snapshot")&&r.ok());
    await page.reload(); const snap=await (await snapRead).json();
    const shown=(call)=>snap.scenarios.find(r=>r.toolCalls?.some(c=>c.toolCallId===call.toolCallId));
    const fact=(call)=>shown(call).toolCalls.find(c=>c.toolCallId===call.toolCallId).delegation;
    t.diagnostic(JSON.stringify({alreadyCompleted:{sourceDetails:completedView.note,priorRootStillNamedInSnapshot:fact(finished)?.promptEventId===finishedRoot.id,
        oldGroupMarkedAmbiguous:shown(finished).userPrompt.capture?.reason==="ambiguous-link"},
        lateCompletion:{priorRootStillNamedInSnapshot:fact(active)?.promptEventId===firstRoot.id,groupMarkedAmbiguous:shown(active).userPrompt.capture?.reason==="ambiguous-link"}}));
    assert.doesNotMatch(completedView.note,/this prompt's request started the sub-agent/,
        "A known mismatching leaf requester must not leave the completed call positively credited to its old root");
    assert.ok(!fact(active)||fact(active).conflict===true,"The public per-call fact cannot continue to certify delegation after a concrete competing requester");
    assert.deepEqual([callOf(s, active).delegation, callOf(s, finished).delegation], [{ version: 1, conflict: true }, { version: 1, conflict: true }]);
    // Absence is not contradiction. Each call below is saved while still running; its completion arrives in a later read whose
    // retained context lost evidence: the spawn binding (the proved fact stays) or the rival requester (the withdrawal stays).
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const checkpointFile = path.join(app.context.dataDir, "collector", JSON.parse(await readFile(indexFile, "utf8")).fingerprint, `${app.child}.json`);
    const keptRoot = prompt("Invented running delegation that later loses its binding."), keptSpawn = spawn(keptRoot, "kept-worker");
    const kept = workiq("kept-worker", keptSpawn.turnId, keptRoot.data.messageId);
    const heldRoot = prompt("Invented running delegation with a rival requester."), heldRival = prompt("Invented rival root.");
    const heldSpawn = spawn(heldRoot, "held-worker"), held = workiq("held-worker", heldSpawn.turnId, heldRoot.data.messageId);
    const heldRivalRequest = event("assistant.message", { originatingMessageId: heldRival.data.messageId, turnId: randomUUID(), toolRequests: [{ toolCallId: heldSpawn.task }] });
    s = await appendCycle([keptRoot, ...keptSpawn.events, ...kept.events.slice(0, -1), heldRoot, heldRival, ...heldSpawn.events, heldRivalRequest, ...held.events.slice(0, -1)], true);
    const provedRunning = callOf(s, kept).delegation;
    assert.equal(provedRunning.promptEventId, keptRoot.id);
    assert.deepEqual(callOf(s, held).delegation, { version: 1, conflict: true });
    const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
    await atomicJson(checkpointFile, { ...checkpoint, events: checkpoint.events.filter(e => e.id !== keptSpawn.events[2].id && e.id !== heldRivalRequest.id) });
    s = await appendCycle([kept.events.at(-1), held.events.at(-1)], true);
    assert.equal(callOf(s, kept).completionEventId, kept.events.at(-1).id);
    assert.deepEqual(callOf(s, kept).delegation, provedRunning, "A shorter read keeps the proved fact");
    assert.equal(callOf(s, held).completionEventId, held.events.at(-1).id);
    assert.deepEqual(callOf(s, held).delegation, { version: 1, conflict: true }, "A shorter read cannot restore a withdrawn fact");
});
test("a sender-less Copilot delivery joins an agent's request only while a recorded receipt proves the request was open", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    const stamp = e => `<current_datetime>${e.timestamp}</current_datetime>\n\n`;
    const workiq = (originating, interactionId, { graph = false } = {}) => {
        const toolCallId = randomUUID(), graphCallId = randomUUID(), turnId = randomUUID();
        return [event("assistant.message", { originatingMessageId: originating.data.messageId, interactionId,
            toolRequests: [{ toolCallId }, ...(graph ? [{ toolCallId: graphCallId }] : [])], turnId }),
            event("tool.execution_start", { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", toolCallId, turnId, interactionId, arguments: { url: "invented" } }),
            event("tool.execution_complete", { toolCallId, success: true }),
            ...(graph ? [event("tool.execution_start", { toolName: "graph-request", toolCallId: graphCallId, turnId, interactionId, arguments: { url: "/v1.0/me/messages", method: "GET" } }),
                event("tool.execution_complete", { toolCallId: graphCallId, success: true })] : [])];
    };
    const receipt = (start, end) => event("session.completion_receipt", { schemaVersion: 1, stopReason: "natural",
        eventRange: { startEventId: start.id, endEventId: end.id }, sourceEventId: end.id });
    // Copilot shows a short label while the model receives different text, so no body boundary exists.
    const run = name => {
        const interactionId = randomUUID();
        const agent = event("user.message", { content: `Invented ${name} agent request.`, source: `agent-${randomUUID()}`, messageId: randomUUID(), delivery: "idle", interactionId });
        agent.data.transformedContent = stamp(agent) + agent.data.content;
        const delivered = event("user.message", { content: `Invented ${name} label.`, source: "system", messageId: randomUUID(), delivery: "idle", interactionId });
        delivered.data.transformedContent = stamp(delivered) + `Invented ${name} delivered instructions.`;
        return { agent, delivered, interactionId };
    };
    const open = run("open"), closed = run("closed"), unproven = run("unproven"), late = run("late");
    const openCalls = workiq(open.delivered, open.interactionId, { graph: true }), openEnd = event("assistant.message", { content: "Invented final answer.", interactionId: open.interactionId });
    const lateEnd = event("assistant.message", { content: "Invented final answer.", interactionId: late.interactionId });
    const lateCalls = workiq(late.delivered, late.interactionId, { graph: true });
    const closedEnd = event("assistant.message", { content: "Invented final answer.", interactionId: closed.interactionId });
    const closedCalls = workiq(closed.delivered, closed.interactionId), unprovenCalls = workiq(unproven.delivered, unproven.interactionId);
    // A person starts another run between the delivery and the reply that names it; the reply still belongs to the open request.
    const mixed = run("interleaved"), person = event("user.message", { content: "Invented person request.", messageId: randomUUID(), delivery: "idle", interactionId: randomUUID() });
    person.data.transformedContent = stamp(person) + person.data.content;
    const mixedCalls = workiq(mixed.delivered, mixed.interactionId, { graph: true }), mixedEnd = event("assistant.message", { content: "Invented final answer.", interactionId: mixed.interactionId });
    const filler = event("user.message", { content: "Invented first message.", messageId: randomUUID(), delivery: "idle" });
    await writeFile(file, [startup, filler,
        mixed.agent, mixed.delivered, person, ...mixedCalls, mixedEnd, receipt(mixed.agent, mixedEnd),
        open.agent, open.delivered, ...openCalls, openEnd, receipt(open.agent, openEnd),
        closed.agent, closedEnd, event("assistant.turn_end", { turnId: randomUUID() }), receipt(closed.agent, closedEnd), closed.delivered, ...closedCalls,
        unproven.agent, unproven.delivered, ...unprovenCalls,
        // The delivery falls inside the request, but its reply and calls come after the request's natural close.
        late.agent, late.delivered, lateEnd, receipt(late.agent, lateEnd), ...lateCalls].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const records = (await loadBoardState(app.context)).evidence.filter(r => r.sourceSessionId === app.child);
    const owner = calls => records.find(r => r.toolCalls.some(c => c.toolCallId === calls[1].data.toolCallId));
    const request = owner(openCalls);
    assert.equal(request.userPrompt.sourceEventId, open.agent.id, "An open request keeps the delivery inside it");
    assert.deepEqual(request.userPrompt.authorship, { actor: "agent", basis: "source-agent" });
    assert.deepEqual(request.followUpPrompts.filter(p => p.sourceEventId === open.delivered.id).map(p => [p.association, p.authorship.basis]),
        [["Copilot delivered this into the same request without saying who wrote it.", "host-system"]]);
    assert.deepEqual(request.toolCalls[0].promptLink, { version: 1, promptEventId: open.agent.id, requestEventId: openCalls[0].id });
    // Work IQ and Graph use the same decision, so the reply's two calls share one interaction.
    assert.equal(request.graphActivities?.length, 1, "The Graph call stays with the same request");
    assert.equal(records.some(r => r.userPrompt.sourceEventId === open.delivered.id), false);
    const interleaved = owner(mixedCalls);
    assert.equal(interleaved.userPrompt.sourceEventId, mixed.agent.id, "A later person's request doesn't take a reply naming an earlier delivery");
    assert.equal(interleaved.graphActivities?.length, 1, "Graph resolves the named delivery to the same request");
    assert.ok(interleaved.followUpPrompts.some(p => p.sourceEventId === mixed.delivered.id));
    assert.equal(records.some(r => [mixed.delivered.id, person.id].includes(r.userPrompt.sourceEventId)), false);
    for (const [calls, delivered, graph] of [[closedCalls, closed.delivered, 0], [unprovenCalls, unproven.delivered, 0], [lateCalls, late.delivered, 1]]) {
        const record = owner(calls);
        assert.equal(record.userPrompt.sourceEventId, delivered.id, "A closed, unproven or out-of-interval request doesn't absorb a later delivery");
        assert.deepEqual(record.userPrompt.authorship, { actor: "agent", basis: "host-system" }, "Copilot sent the delivery itself");
        assert.equal(record.graphActivities?.length ?? 0, graph);
    }
    assert.equal(records.filter(r => [late.agent.id, late.delivered.id].includes(r.userPrompt.sourceEventId)).length, 1, "No second interaction for the late calls");
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const [record, actor, name, text, why] of [
        [owner(unprovenCalls), "agent", "Agent prompt", unproven.delivered.data.content, null],
        [owner(closedCalls), "agent", "Agent prompt", closed.delivered.data.content, null],
        [request, "agent", "Agent prompt", open.agent.data.content, null],
        [interleaved, "agent", "Agent prompt", mixed.agent.data.content, null]]) {
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        if (!await row.count()) await nextPage(page);
        await expect(row.locator(".request-card-author")).toHaveText(name);
        if (why) await expectProblem(row.locator(".request-card-origin-reason"), why, nothingToDo);
        else await expect(row.locator(".request-card-origin-reason")).toHaveCount(0);
        await link.press("Enter");
        const original = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(original.locator("[data-prompt-actor]").first()).toHaveAttribute("data-prompt-actor", actor);
        await expect(original.locator("pre")).toHaveText(text);
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
});

test("marked agent kickoffs and incremental shell inputs survive the compact checkpoint and reach the correct Analyze reader", async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), data });
    const prompt = (content, fields) => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle", ...fields });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${content}`;
        return e;
    };
    const linkedCall = p => {
        const toolCallId = randomUUID(), turnId = randomUUID();
        return [event("assistant.message", { originatingMessageId: p.data.messageId, toolRequests: [{ toolCallId }], turnId }),
            event("tool.execution_start", { toolName: "workiq-retrieve", toolCallId, turnId, arguments: { query: "Invented lookup." } }),
            event("tool.execution_complete", { toolCallId, success: true })];
    };
    const encode = events => events.map(e => JSON.stringify(e) + "\n").join("");
    const agent = prompt("Invented agent-created kickoff without a matching creator receipt.", { agentAuthored: true });
    const first = linkedCall(agent);
    const disputed = prompt("Invented competing origins.", { agentAuthored: true, source: "user" });
    await writeFile(file, encode([startup, agent, ...first, disputed, ...linkedCall(disputed)]));
    await app.runtime().collector.collectNow();
    const initial = await loadBoardState(app.context);
    assert.deepEqual(initial.evidence.find(r => r.userPrompt.sourceEventId === agent.id).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-authored" });
    await app.restart();
    const human = prompt("Invented shell-mode direct input.", { agentMode: "shell" }), late = linkedCall(agent);
    await appendFile(file, encode([human, ...linkedCall(human), ...late]));
    await app.runtime().collector.collectNow();
    await app.restart(); await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context), dir = path.join(app.context.dataDir, "collector");
    const index = JSON.parse(await readFile(path.join(dir, "index.json"), "utf8"));
    const checkpoint = JSON.parse(await readFile(path.join(dir, index.fingerprint, app.child + ".json"), "utf8"));
    const page = await browser.newPage(); await page.goto(app.runtime().url); await ready(page);
    for (const [e, actor, basis, label, issue] of [[agent, "agent", "host-agent-authored", "Agent prompt"],
        [human, "user", "host-direct-input", "Human prompt"], [disputed, "agent", "host-agent-authored", "Agent prompt"]]) {
        const record = state.evidence.find(r => r.sourceSessionId === app.child && r.userPrompt.sourceEventId === e.id);
        assert.deepEqual(record.userPrompt.authorship, { actor, basis, ...(issue ? { issue } : {}) });
        const compact = checkpoint.events.find(row => row.id === e.id).data;
        assert.deepEqual(compact.wirePromptAuthorship, record.userPrompt.authorship);
        assert.equal(compact.wirePromptAuthorshipVersion, record.userPrompt.authorshipVersion);
        assert.ok(!Object.hasOwn(compact, "transformedContent") && !Object.hasOwn(compact, "agentAuthored"));
        assert.ok(record.toolCalls.every(c => c.promptLink?.promptEventId === e.id && c.reportedOutcome === "succeeded"));
        if (e === agent) assert.deepEqual(record.toolCalls.map(c => c.promptLink.requestEventId), [first[0].id, late[0].id]);
        const row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        await expect(row.locator(".request-card-author")).toHaveText(label); await link.press("Enter");
        const selected = page.locator('[data-reader-section="prompt"] .request-original');
        await expect(selected.locator("[data-prompt-actor]")).toHaveAttribute("data-prompt-actor", actor);
        await expect(selected.locator("pre")).toHaveText(e.data.content);
        await page.goBack(); await expect(link).toBeFocused();
    }
});

test("Copilot's sub-agent marker is kept per call, so a missing spawn chain is told apart from a call with no origin, through append and restart", { timeout: 60000 }, async t => {
    const browser = await chromium.launch(); t.after(() => browser.close());
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const startup = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
    let clock = Date.parse(startup.timestamp);
    const event = (type, data, agentId) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), ...(agentId !== undefined ? { agentId } : {}), data });
    const prompt = content => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle" });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${content}${directMessageReference()}`;
        return e;
    };
    const workiq = (agentId, turnId, origin, reply = true) => {
        const toolCallId = randomUUID();
        return { toolCallId, events: [
            ...(reply ? [event("assistant.message", { originatingMessageId: origin, turnId, toolRequests: [{ toolCallId }] }, agentId)] : []),
            event("tool.execution_start", { toolName: "workiq-ask", mcpServerName: "workiq", mcpToolName: "ask", toolCallId, turnId, arguments: { question: "Invented." } }, agentId),
            event("tool.execution_complete", { toolCallId, success: true }, agentId)] };
    };
    // 1. A sub-agent's call with the whole recorded chain: root reply requests the task; the sub-agent's turn names that task.
    const human = prompt("Invented request a sub-agent answers.");
    const task = randomUUID(), rootTurn = randomUUID(), subTurn = randomUUID();
    const spawnEvents = [event("assistant.message", { originatingMessageId: human.data.messageId, turnId: rootTurn, toolRequests: [{ toolCallId: task }] }),
        event("subagent.started", { toolCallId: task, agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented." }),
        event("assistant.turn_start", { turnId: subTurn, parentToolCallId: task }, "explore-1")];
    const chained = workiq("explore-1", subTurn, human.data.messageId);
    // 2. Copilot marks the call as a sub-agent's, but no recorded turn names the task that started the sub-agent.
    const orphan = workiq("explore-2", randomUUID(), randomUUID());
    // 3. No marker and no originating message.
    const plain = workiq(undefined, randomUUID(), randomUUID(), false);
    // 4. A marker WIRE can't read stays unlinked; it is never treated as the main agent's call.
    const malformed = workiq(42, rootTurn, human.data.messageId, false);
    await writeFile(file, [startup, ...orphan.events, ...plain.events, prompt("Invented first message from the creator."),
        human, ...spawnEvents, ...chained.events, ...malformed.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const owner = (state, call) => state.evidence.find(r => r.sourceSessionId === app.child && r.toolCalls.some(c => c.toolCallId === call.toolCallId));
    const callOf = (state, call) => owner(state, call).toolCalls.find(c => c.toolCallId === call.toolCallId);
    const first = await loadBoardState(app.context);
    assert.equal(owner(first, chained).userPrompt.sourceEventId, human.id);
    assert.equal(callOf(first, chained).delegation.taskCallId, task);
    assert.equal(callOf(first, chained).agentMarkerEvidence, "recorded");
    for (const [call, marker] of [[orphan, "recorded"], [plain, "source-field-absent"], [malformed, "invalid"]]) {
        const saved = callOf(first, call), record = owner(first, call);
        assert.equal(saved.agentMarkerEvidence, marker);
        assert.equal(saved.promptLink, undefined); assert.equal(saved.delegation, undefined); assert.equal(saved.requestingModelCharge, undefined);
        assert.equal(record.userPrompt.sourceEventId, undefined, "The marker names who ran the call, not which prompt started it");
        assert.equal(promptAuthorship.read(record.userPrompt).actor, "unknown");
    }
    assert.doesNotMatch(JSON.stringify(first.evidence), /explore-1|explore-2/, "The sub-agent's ID is not kept in saved records");
    // An older saved copy that never kept the marker stays unknown, and a copy that recorded none disagrees with the source.
    await replaceEvidence(app.context, records => ({ importCoverage: first.importCoverage, records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(call => call.toolCallId === orphan.toolCallId ? (({ agentMarkerEvidence: _m, ...older }) => older)(call)
            : call.toolCallId === chained.toolCallId ? { ...call, agentMarkerEvidence: "source-field-absent" } : call) })) }));
    const later = prompt("Invented later typed request."), laterCall = workiq(undefined, randomUUID(), later.data.messageId);
    await appendFile(file, [later, ...laterCall.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    await app.restart(); await app.runtime().collector.collectNow();
    await appendFile(file, JSON.stringify(event("session.info", { message: "Invented later activity." })) + "\n");
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    assert.equal(Object.hasOwn(callOf(after, orphan), "agentMarkerEvidence"), false, "A later read never adds the marker to an older copy");
    const disputed = callOf(after, chained);
    assert.equal(disputed.agentMarkerEvidence, "conflict");
    assert.deepEqual(disputed.delegation, { version: 1, conflict: true });
    assert.equal(disputed.promptLink, undefined);
    assert.equal(callOf(after, plain).agentMarkerEvidence, "source-field-absent");
    assert.equal(callOf(after, malformed).agentMarkerEvidence, "invalid");
    assert.deepEqual(owner(after, laterCall).userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, reducedMotion: "reduce" });
    await page.goto(app.runtime().url); await ready(page);
    for (const [call, sentence] of [
        [orphan, "WIRE saved this tool call before it kept whether a sub-agent made a call, so the record can't say."],
        [plain, null],
        [malformed, "Copilot saved a sub-agent marker WIRE can't read for this tool call."],
        [chained, "The saved copies don't agree on whether a sub-agent made this tool call."]]) {
        const record = owner(after, call), row = card(page, record.scenarioId), link = row.locator(".request-card-open");
        for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        await link.press("Enter");
        const note = page.locator(`.reader-source-record[data-context-group="${record.scenarioId}"] .reader-record-limits p`).first();
        if (sentence) await expect(note).toContainText(sentence);
        else await expect(note).not.toContainText("sub-agent");
        await page.keyboard.press("Escape"); await expect(link).toBeFocused();
    }
    const fresh = await loadBoardState(app.context);
    assert.equal(promptAuthorship.requestLink(owner(fresh, plain)).note, "The saved record does not establish which request started this activity.");
    // Give the root a real metered request as the charge oracle. Its reply
    // names both tool starts, one consistently direct and one later disputed.
    const root=prompt("Invented receipt-backed marker comparison."), run=randomUUID(), turn=randomUUID(), api=randomUUID(), final=randomUUID();
    root.data.interactionId=run;
    const direct=workiq(undefined,turn,root.data.messageId,false), second=workiq(undefined,turn,root.data.messageId,false);
    const rr=event("assistant.message",{model:"example",originatingMessageId:root.data.messageId,interactionId:run,turnId:turn,apiCallId:api,
        toolRequests:[{toolCallId:direct.toolCallId},{toolCallId:second.toolCallId}]});
    rr.timestamp=root.timestamp;
    const end=event("assistant.message",{model:"example",originatingMessageId:root.data.messageId,interactionId:run,turnId:turn,
        apiCallId:final,phase:"final_answer",content:"Invented done.",toolRequests:[]});
    const charge=(key,n)=>event("session.usage_record",{usage:{apiCallId:key,interactionId:run,model:"example",inputTokens:n,outputTokens:7}});
    const rows=[root,rr,...direct.events,...second.events,end,event("assistant.turn_end",{turnId:turn}),charge(api,73),charge(final,11)];
    await appendFile(file,rows.map(e=>JSON.stringify(e)+"\n").join(""));
    await app.runtime().collector.collectNow();
    const observe=async()=>{
        const freshRead=page.waitForResponse(r=>r.url().endsWith("/api/snapshot")&&r.ok());
        await page.goto(app.runtime().url);const {scenarios}=await(await freshRead).json();
        return [direct,second].map(c=>{const r=scenarios.find(r=>r.toolCalls?.some(x=>x.toolCallId===c.toolCallId));
            const x=r.toolCalls.find(x=>x.toolCallId===c.toolCallId);return {marker:x.agentMarkerEvidence,direct:!!x.promptLink,
                rootCharge:x.requestingModelCharge?.total??null,conflict:x.delegation?.conflict===true,origin:r.userPrompt.sourceEventId===root.id};});
    };
    const confirmed=await observe();
    assert.deepEqual(confirmed.map(c=>[c.direct,c.rootCharge]),[[true,80],[true,80]]);
    const siblingText = async () => {
        await ready(page);
        const owned = (await loadBoardState(app.context)).evidence.find(r => r.toolCalls.some(x => x.toolCallId === direct.toolCallId));
        const row = card(page, owned.scenarioId); for (let n = 0; !await row.count() && n < 4; n++) await nextPage(page);
        await row.locator(".request-card-open").press("Enter");
        const callRow = page.locator(`[data-tool-call-id="${direct.toolCallId}"]`), toggle = callRow.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        return callRow.locator(".technical-detail").innerText();
    };
    assert.match(await siblingText(), /80 tokens \(shared by 2 Work IQ calls; counted once\)/, "Two directly linked calls still share the request");
    // A replacement producer copy of the exact same start has an unreadable marker.
    const previous=(await readFile(file,"utf8")).trimEnd().split("\n").map(line=>JSON.parse(line));
    previous[0].id=randomUUID(); previous.find(e=>e.id===second.events[0].id).agentId=42;
    await writeFile(file,previous.map(e=>JSON.stringify(e)+"\n").join(""));
    await app.runtime().collector.collectNow();
    const replaced=await observe();
    await app.restart();await appendFile(file,JSON.stringify(event("session.info",{message:"Invented post-restart activity."}))+"\n");
    await app.runtime().collector.collectNow();
    const reopened=await observe();
    const savedState=await loadBoardState(app.context),savedOwner=owner(savedState,second),raw=await page.locator("#activityList").innerText();
    const target=card(page,savedOwner.scenarioId);for(let n=0;!await target.count()&&n<4;n++)await nextPage(page);
    await target.locator(".request-card-open").press("Enter");
    const callRow=page.locator(`[data-tool-call-id="${second.toolCallId}"]`),toggle=callRow.locator(".reader-call-toggle");
    if(await toggle.getAttribute("aria-expanded")!=="true")await toggle.click();
    const detail=await callRow.locator(".technical-detail").innerText();
    const leakedRaw=/explore-1|explore-2/.test(JSON.stringify(savedState.evidence)+raw+detail);
    t.diagnostic(JSON.stringify({confirmed,replaced,reopened,disputedDetailShowsCharge:detail.includes("80 tokens"),leakedRaw}));
    assert.equal(leakedRaw,false);
    for (const [unchanged,disputed] of [replaced,reopened]) {
        assert.equal(unchanged.direct,true);
        assert.equal(disputed.marker,"conflict");assert.equal(disputed.direct,false);assert.equal(disputed.conflict,true);
        assert.equal(disputed.rootCharge,null,"A call whose origin link was withdrawn cannot still show the main agent's requesting-model charge");
    }
    // The eligible sibling keeps the whole receipt, still named as shared, and the interaction's own total is unchanged.
    for (const state of [confirmed, replaced, reopened]) assert.equal(state[0].rootCharge, 80);
    const totals = async () => { const read = page.waitForResponse(r => r.url().endsWith("/api/snapshot") && r.ok()); await page.goto(app.runtime().url);
        const { scenarios } = await (await read).json(); return scenarios.find(r => r.userPrompt?.sourceEventId === root.id).usage.total; };
    assert.equal(await totals(), 98);
    await ready(page);
    const rootCard = card(page, savedOwner.scenarioId); for (let n = 0; !await rootCard.count() && n < 4; n++) await nextPage(page);
    await rootCard.locator(".request-card-open").press("Enter");
    const siblingRow = page.locator(`[data-tool-call-id="${direct.toolCallId}"]`), siblingToggle = siblingRow.locator(".reader-call-toggle");
    if (await siblingToggle.getAttribute("aria-expanded") !== "true") await siblingToggle.click();
    assert.match(await siblingRow.locator(".technical-detail").innerText(), /80 tokens \(included in the interaction total\)/,
        "Once the other named call lost its link, the sibling no longer claims to share the request");
    assert.doesNotMatch(await siblingRow.locator(".technical-detail").innerText(), /shared by/);
    assert.equal(detail.includes("80 tokens"), false, "Call details for the disputed call show no main-agent charge");
});
