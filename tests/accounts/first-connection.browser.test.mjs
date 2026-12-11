import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, appendFile, readFile, readdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { completionReferenceStore, referencedCheckpoint, validateReferenceCheckpoint } from "../../lib/checkpoint-references.mjs";
import fsPromises from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer, currentStatePayload } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { buildAssessmentModel } from "../../lib/assessment-read-model.mjs";
import { metadata174Schema } from "../collection/copilot-metadata-fixture.mjs";
import { createProfileSource, profilePNG } from "../collection/source-profile-fixture.mjs";
import { privateFixture, navigateMain, navigateSettings, chooseTheme, openSourceEditor, selectActivityOption, tokenPairTotal } from "../support/helpers.mjs";
import { prepareLandingReport, clickReportOption } from "../reports/report-journey-helpers.mjs";

const proofs = process.env.WIRE_FIRST_CONNECTION_PROOFS;
const ready = page => expect(page.locator("#workspace")).toHaveAttribute("aria-busy", "false");

async function setup(t, { activity = true, records = [], storageBlocked = false, frontend, activityEvents, profile = false, legacySource = false, beforeStart, id = randomUUID(), cliDetection, copilotAgent } = {}) {
    const cleanup = [], { root, context } = await privateFixture({ after: fn => cleanup.push(fn) }, records);
    const home = path.join(root, "invented-copilot"), sessionRoot = path.join(home, "session-state");
    const at = new Date().toISOString();
    await mkdir(path.join(sessionRoot, id), { recursive: true });
    const db = profile ? (await createProfileSource(home)).db : new DatabaseSync(path.join(home, "data.db"));
    if (!profile) db.exec(metadata174Schema);
    db.prepare("INSERT INTO sessions(id,title,session_type) VALUES(?,?,?)").run(id, "Cedar planning notes", "general_chat");
    const events = [
        { type: "session.start", data: { sessionId: id, version: 1 } },
        ...(activityEvents ?? (activity ? [
            { type: "user.message", data: { content: "Find the Cedar planning notes." } },
            { type: "tool.execution_start", data: { toolName: "workiq-fetch", toolCallId: id, arguments: { entityUrls: ["/me/messages"] } } },
            { type: "tool.execution_complete", data: { toolCallId: id, success: true } },
        ] : [])),
    ];
    await writeFile(path.join(sessionRoot, id, "events.jsonl"), events.map(event =>
        JSON.stringify({ id: randomUUID(), timestamp: at, ...event })).join("\n") + "\n");
    const previousHome = process.env.COPILOT_HOME;
    process.env.COPILOT_HOME = home;
    let access, runtime, browser;
    const errors = [], external = [], mutations = [], blocked = [];
    t.after(async () => {
        await browser?.close();
        await runtime?.close();
        await access?.close();
        db.close();
        if (previousHome === undefined) delete process.env.COPILOT_HOME;
        else process.env.COPILOT_HOME = previousHome;
        for (const fn of cleanup.reverse()) await fn();
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        assert.deepEqual(blocked, []);
    });
    if (legacySource) {
        const directory = path.join(context.dataDir, "collector");
        await mkdir(directory, { recursive: true });
        await writeFile(path.join(directory, "config.json"), JSON.stringify({ schemaVersion: 1, approved: true,
            enabled: true, appDbPath: path.join(home, "data.db"), sessionRoot, windowDays: 30, pollSeconds: 5 }));
    }
    await beforeStart?.(context, id);
    const start = async port => {
        access = await createCopilotRuntimeAccess(context);
        runtime = await startServer(context, createExportController(context), {
            port, access, frontend, copilotAgent, collector: { timers: false, ...(cliDetection ? { cliDetection } : {}) },
            githubProfile: { fetch: async () => { if (profile) return new Response(profilePNG, { headers: { "content-type": "image/png" } });
                blocked.push("profile network"); throw new Error("Profile network is excluded."); } },
        });
    };
    await start(0);
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", error => errors.push(error.message));
    const origin = new URL(runtime.url).origin;
    const writes = ["/api/collection/configure", "/api/collection/enabled", "/api/access/command"];
    page.on("request", request => {
        if (writes.includes(new URL(request.url()).pathname)) mutations.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    });
    await page.route(url => url.origin !== origin, route => { external.push(route.request().url()); return route.abort(); });
    if (storageBlocked) await page.addInitScript(() => {
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
            if (key === "workiq-evidence.connection-welcome.v1") throw new Error("Invented unavailable preference storage.");
            return get.call(this, key);
        };
    });
    return { page, context, runtime, mutations, access, home, sessionId: id, sessionRoot, restart: async () => {
        const port = Number(new URL(runtime.url).port);
        await runtime.close(); await access.close(); await start(port);
        return runtime;
    } };
}

async function capture(page, name, fullPage = false) {
    if (!proofs) return;
    await mkdir(proofs, { recursive: true });
    await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: path.join(proofs, name + ".png"), fullPage });
}

// An Analyze row opens its interaction reader; the reader's Tokens jump reaches the token usage section.
// A found CLI joins the first approval unless its switch on the first-connection review leaves it out.
async function leaveOut(page, name) {
    const include = page.getByRole("switch", { name: `Include ${name}` });
    await include.click();
    await expect(include).not.toBeChecked();
}

async function openTokens(page, needle) {
    const rows = page.locator("#activityList .request-row");
    await (needle === undefined ? rows : rows.filter({ hasText: needle })).locator(".card-glance-open").press("Enter");
    const reader = page.getByRole("dialog", { name: "Interaction" });
    await reader.locator(".reader-section-jumps").getByRole("button", { name: "Tokens", exact: true }).click();
    const usage = reader.locator("[data-reader-section=usage]");
    await expect(usage.locator("h2")).toBeFocused();
    return usage;
}

for (const origin of ["cli-windows", "cli-wsl"]) test(`repair one already-consumed ${origin} result gap from its Analyze card`, async t => {
    let pins, journal, folder, configFile;
    const text = `Read the invented ${origin} schedule.`, windows = origin === "cli-windows";
    const { page, context, runtime, restart } = await setup(t, { frontend: "bundled", profile: true, legacySource: true, activity: false,
        beforeStart: async (ctx, id) => {
            configFile = path.join(ctx.dataDir, "collector", "config.json");
            const cfg = JSON.parse(await readFile(configFile));
            const root = windows ? cfg.sessionRoot : path.join(path.dirname(cfg.sessionRoot), origin, "session-state");
            if (windows) id = randomUUID();
            folder = path.join(root, id); await mkdir(folder, { recursive: true });
            await writeFile(path.join(folder, "workspace.yaml"), `id: ${id}\nclient_name: github/cli\nname: Invented chat\n`);
            const events = [], run = "cli-run", msg = "root", turnId = "turn", server = "github-copilot-connector-ffffffffffffffff";
            const add = (type, data) => {
                const e = { id: randomUUID(), type, timestamp: new Date(Date.now() - 15000 + events.length * 100).toISOString(), data };
                events.push(e); return e;
            };
            const reply = (apiCallId, extra) => add("assistant.message", { apiCallId, model: "example", turnId, originatingMessageId: msg, interactionId: run, ...extra });
            const receipt = (apiCallId, n) => add("session.usage_record", { usage: { model: "example", apiCallId, interactionId: run, inputTokens: n, outputTokens: 7,
                cacheReadTokens: 6, cacheWriteTokens: 1 } });
            add("session.start", { sessionId: id, version: 1 }); const p = add("user.message", { content: text, messageId: msg, interactionId: run, delivery: "idle" });
            reply("lookup", { toolRequests: [{ toolCallId: "fetch" }] }); receipt("lookup", windows ? 19 : 23);
            const s = add("tool.execution_start", { toolCallId: "fetch", turnId, toolName: server + "-fetch", mcpServerName: server, mcpConfigServerName: server,
                mcpConfigSource: "managed", mcpServerDisplayName: "Work IQ", mcpToolName: "fetch", arguments: { entityUrls: ["/me/messages"] } });
            const perm = add("permission.requested", { permissionRequestId: "approved" }); perm.parentId = s.id;
            const allowed = add("permission.completed", { permissionRequestId: "approved" }); allowed.parentId = perm.id;
            const hook = add("hook.start", { hookInvocationId: "invoke", hookType: "postToolUse", input: { sessionId: id } }); hook.parentId = allowed.id;
            const hookEnd = add("hook.end", { hookInvocationId: "invoke", hookType: "postToolUse", success: true }); hookEnd.parentId = hook.id;
            if (windows) for (let i = 0; i < 32; i++) add("session.info", { padding: "x".repeat(900 * 1024) });
            add("tool.execution_complete", { success: true, turnId, interactionId: run, toolCallId: "fetch", result: {
                content: windows ? "é🌲".repeat(460 * 1024) : "only the visible reply", detailedContent: "not counted",
                structuredContent: windows ? { duplicateDisplay: "x".repeat(2000 * 1024) }
                    : Array.from({ length: 22000 }, () => ({ type: "text", text: "Invented structured result, not a model charge." })),
            } }).parentId = hookEnd.id;
            receipt("answer", 10); reply("answer", { phase: "final_answer", content: "Done.", toolRequests: [] });
            const end = add("assistant.turn_end", { turnId });
            if (windows) {
                add("hook.start", { hookInvocationId: "close", hookType: "agentStop" });
                add("hook.end", { hookInvocationId: "close", hookType: "agentStop", success: true });
                add("session.usage_checkpoint", {});
            } else add("session.completion_receipt", { schemaVersion: 1, stopReason: "natural", eventRange: { startEventId: p.id, endEventId: end.id }, sourceEventId: end.id });
            journal = path.join(folder, "events.jsonl"); await writeFile(journal, events.map(e => JSON.stringify(e) + "\n").join(""));
            const c = await createCollector(ctx, { timers: false });
            try {
                await c.configure({ approved: true, enabled: true, appDbPath: cfg.appDbPath, sessionRoot: cfg.sessionRoot, windowDays: 30, pollSeconds: 5,
                    appPaused: true, cliSources: { [origin]: { sessionRoot: root, paused: false } }, expectedConfigVersion: (await c.status()).configVersion });
                for (let i = 0; i < 16; i++) if (!(await c.collectNow()).metrics.backlogBytes) break;
            } finally { await c.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(({ usageCalls, ...record }) => {
                assert.equal(usageCalls.length, 2);
                // This is the saved image from before either projection recognized the oversized end.
                return { ...record, usageGap: "history-gap", toolCalls: record.toolCalls.map(({ returnedTextBytes, ...call }) => ({
                    ...call, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null,
                })) };
            }) }));
            const indexFile = path.join(ctx.dataDir, "collector", "index.json"), index = JSON.parse(await readFile(indexFile));
            const cp = path.join(ctx.dataDir, "collector", index.fingerprint, `${origin}.${id}.json`), saved = JSON.parse(await readFile(cp));
            const gap = saved.events.find(e => e.type === "wire.history_gap" && e.data.projected);
            assert.ok(gap); delete gap.data.projected; await writeFile(cp, JSON.stringify(saved));
            pins = () => Promise.all([cp, indexFile, journal, configFile].map(f => readFile(f)));
        } });
    const before = await pins(), open = async () => {
        await navigateMain(page, "analyze"); await openTokens(page, text);
    };
    const expected = windows ? 43 : 47, reader = page.locator("[data-reader-section=usage]"), dialog = page.locator("#usageCountDialog");
    const step = async (control, route) => {
        const [response] = await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === route), control.click()]);
        return response.json();
    };
    const review = async (control, route, next) => {
        let value = await step(control, route);
        if (windows) {
            assert.ok(["reading", "verifying"].includes(value.phase), JSON.stringify(value.counts ?? value.error));
            assert.ok(value.progress.bytesRead <= 32 * 1024 ** 2); assert.equal(value.counts, undefined);
            value = await step(next, route);
        }
        return value;
    };
    await page.goto(runtime.url); await ready(page); await open();
    const cfg = JSON.parse(await readFile(configFile));
    const { default: fsSync } = await import("node:fs"), stat = fsSync.statSync;
    const unrelated = windows && new DatabaseSync(cfg.appDbPath);
    let changes = 0;
    const spy = windows && t.mock.method(fsSync, "statSync", (file, ...args) => {
        if (file === cfg.appDbPath) unrelated.prepare("UPDATE sessions SET title=?").run("Unrelated App activity " + ++changes);
        return stat(file, ...args);
    });
    syncBuiltinESMExports();
    try {
        await review(reader.getByRole("button", { name: "Check this chat log" }), "/api/usage-records/preview", page.locator("#usageCountContinue"));
        await expect(dialog).toContainText(`${expected} tokens across 2 model calls`);
        if (windows) assert.ok(changes >= 2, "Unrelated App writes must overlap the named CLI check");
    } finally { if (windows) { spy.mock.restore(); syncBuiltinESMExports(); unrelated.close(); } }
    assert.ok(!(await loadBoardState(context)).evidence[0].usageCalls?.length);
    if (windows) {
        const yaml = path.join(folder, "workspace.yaml"), original = await readFile(yaml, "utf8");
        await writeFile(yaml, original.replace("github/cli", "another-client"));
        await dialog.getByRole("button", { name: "Save count", exact: true }).click();
        await expect(dialog.getByRole("heading", { name: "Nothing was saved" })).toBeVisible();
        assert.ok(!(await loadBoardState(context)).evidence[0].usageCalls?.length);
        await writeFile(yaml, original);
        await review(dialog.getByRole("button", { name: "Check again" }), "/api/usage-records/preview", page.locator("#usageCountContinue"));
        await expect(dialog).toContainText(`${expected} tokens across 2 model calls`);
    }
    await review(dialog.getByRole("button", { name: "Save count", exact: true }), "/api/usage-records/confirm", page.locator("#usageCountContinue"));
    await expect(dialog).toContainText("Token count saved");
    assert.deepEqual(await pins(), before);
    await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page); await open();
    await expect.poll(() => tokenPairTotal(reader.locator(".usage-headline"))).toBe(expected);
    await expect(reader.locator(".usage-scope")).toContainText("Across 2 model requests");
    const [measured] = (await loadBoardState(context)).evidence;
    assert.equal(measured.sourceOrigin, origin);
    // Saving model tokens did not repair the call. Only the separate saved-call review may do that.
    assert.equal(measured.toolCalls[0].reportedOutcome, "unknown");
    // The date fields take the viewer's local day; the UTC day is tomorrow during a local evening.
    const day = await page.evaluate(iso => {
        const date = new Date(iso);
        return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    }, measured.toolCalls[0].startedAt);
    await page.locator("#closeContextSidebar").click(); await navigateMain(page, "settings"); await navigateSettings(page, "data");
    await page.locator("#recollectActivity").click();
    await page.locator(`#recollectSources input[value="${measured.sourceSessionId}"]`).check();
    await page.locator("#recollectFrom").fill(day); await page.locator("#recollectTo").fill(day);
    await page.locator("#recollectCorrections").check();
    const proposed = await review(page.locator("#recollectPreview"), "/api/recollection/preview", page.locator("#recollectContinue"));
    assert.equal(proposed.counts?.verifiedCompletions, 1, JSON.stringify(proposed.counts ?? proposed.error));
    assert.equal(proposed.counts.records, 1);
    await expect(page.locator("#recollectCorrectionList")).toContainText(`${(windows ? 6 * 460 * 1024 : Buffer.byteLength("only the visible reply")).toLocaleString("en-US")} bytes of returned text`);
    assert.deepEqual((await loadBoardState(context)).evidence, [measured]);
    const confirmed = await review(page.locator("#recollectConfirm"), "/api/recollection/confirm", page.locator("#recollectContinue"));
    assert.equal(confirmed.phase, "complete");
    await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page); await open();
    const [corrected] = (await loadBoardState(context)).evidence;
    assert.equal(corrected.toolCalls[0].reportedOutcome, "succeeded"); assert.equal(corrected.toolCalls[0].toolSucceeded, true);
    assert.equal(corrected.toolCalls[0].durationMs, Date.parse(corrected.toolCalls[0].completedAt) - Date.parse(corrected.toolCalls[0].startedAt));
    assert.equal(corrected.toolCalls[0].returnedTextBytes, windows ? 6 * 460 * 1024 : Buffer.byteLength("only the visible reply"));
    assert.deepEqual(corrected.usageCalls, measured.usageCalls); assert.deepEqual(await pins(), before);
});

for (const frontend of ["react", "bundled"]) test(`one interaction checks its approved chat log without the accounting file (${frontend})`, { timeout: 90000 }, async t => {
    const text = "Retrieve the invented project schedule.", run = "schedule-run", msg = "schedule-prompt", model = "example", turnId = "schedule-turn";
    const event = (type, data) => ({ id: randomUUID(), type, data });
    const receipt = (apiCallId, inputTokens, outputTokens) => event("session.usage_record", { usage: { interactionId: run, apiCallId, model, inputTokens, outputTokens } });
    const batch = [event("user.message", { interactionId: run, messageId: msg, delivery: "idle", content: text }),
        event("assistant.message", { interactionId: run, originatingMessageId: msg, turnId, model, apiCallId: "lookup", toolRequests: [{ toolCallId: "retrieve" }] }),
        event("tool.execution_start", { toolName: "workiq-retrieve", toolCallId: "retrieve", turnId, arguments: { query: "invented" } }),
        event("tool.execution_complete", { toolCallId: "retrieve", success: false, error: { code: "Timeout", message: "The request timed out." } }),
        receipt("lookup", 85000, 655), event("assistant.message", { interactionId: run, originatingMessageId: msg, turnId, model,
            apiCallId: "answer", phase: "final_answer", toolRequests: [], content: "The request timed out." }), receipt("answer", 200, 3),
        event("assistant.turn_end", { turnId }), event("user.message", { interactionId: "new-run", messageId: "new", delivery: "idle", content: "A distinct invented request." }),
        event("tool.execution_start", { toolCallId: "unmeasured", toolName: "workiq-fetch", arguments: { entityUrls: ["/me/messages"] } }),
        event("tool.execution_complete", { toolCallId: "unmeasured", success: true })];
    batch.splice(5, 0, ...Array.from({ length: 12 }, (_, i) => receipt(`follow-${i}`, 84000, 1000)));
    batch.find(e => e.data.usage?.apiCallId === "answer").data.usage = receipt("answer", 92000, 564).data.usage;
    const lookupEvent = batch[1].id;
    if (frontend === "react") {
        batch.splice(4, 0, event("tool.execution_start", { toolName: "invented-image", toolCallId: "auxiliary" }),
            event("tool.execution_complete", { toolCallId: "auxiliary", success: true,
                result: { content: "x".repeat(1100 * 1024) }, toolUsage: { requestId: "image-service", model, totalTokens: 42 } }));
    } else {
        batch.splice(4, 0, event("tool.execution_start", { toolName: "invented-image", toolCallId: "auxiliary" }),
            event("tool.execution_complete", { toolCallId: "auxiliary", success: false,
                error: { code: "Unavailable", message: "x".repeat(1100 * 1024) },
                toolUsage: { requestId: "image-service", model, totalTokens: 42 } }));
        batch.splice(1, 0, event("session.binary_asset", { mimeType: "image/png", data: "x".repeat(1100 * 1024) }));
        batch.unshift(...batch.splice(-3));
        batch.push(event("session.shutdown", {}));
    }
    const now = Date.now();
    const activityEvents = batch.map((e, n) => ({ ...e, timestamp: new Date(now - 30000 + n * 100).toISOString() }));
    const { page, context, runtime, sessionId, sessionRoot, home, mutations, restart } = await setup(t, { frontend, profile: true, legacySource: true, activityEvents,
        beforeStart: async (ctx, id) => {
            const collector = await createCollector(ctx, { timers: false });
            try { await collector.collectNow(); } finally { await collector.close(); }
            // A pre-metering WIRE copy: the chat still contains every original, but its saved
            // interaction and compact checkpoint predate the first model request's correlation field.
            await replaceEvidence(ctx, current => ({ records: current.map(r => {
                if (r.userPrompt.text !== text) return r;
                assert.equal(r.usageCalls.length, 14);
                const { usageCalls, ...older } = r; return { ...older, usageGap: "unverified-model-call" };
            }) }));
            const dir = path.join(ctx.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
            const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
            const reply = checkpoint.events.find(e => e.id === lookupEvent);
            reply.data.wireOriginalModel.apiCallId = null;
            await writeFile(file, JSON.stringify(checkpoint));
        } });
    await page.goto(runtime.url); await ready(page);
    await chooseTheme(page, frontend === "react" ? "dark" : "light");
    if (frontend === "react") await page.setViewportSize({ width: 390, height: 844 });
    const open = async needle => {
        await navigateMain(page, "analyze"); await ready(page);
        await openTokens(page, needle);
        return page.getByRole("dialog", { name: "Interaction" }).getByRole("region", { name: "Token usage" });
    };
    const dialog = page.locator("#usageCountDialog"), close = page.locator("#usageCountClose"), save = page.locator("#usageCountConfirm");
    const before = await loadBoardState(context), configFile = path.join(context.dataDir, "collector", "config.json"), cfg = await readFile(configFile);
    const root = new URL(runtime.url).origin, headers = { Origin: root, "X-Wire-Session-Protocol": "1" };
    const otherPanel = async (route, data) => page.request.post(root + route, { headers, data });
    headers["X-Board-Capability"] = (await (await otherPanel("/api/session", {})).json()).capability;
    const otherId = before.evidence.find(r => r.userPrompt.text === text).scenarioId;
    const namedCheck = { source: "chat-log", scenarioId: otherId };
    const notices = await open("A distinct invented request.");
    await notices.getByRole("button", { name: "Check this chat log" }).click();
    await expect(dialog).toBeVisible(); await expect(page.locator("#usageCountTitle")).toHaveText("No count to save");
    await expect(save).toBeHidden(); await close.click(); await page.locator("#closeContextSidebar").click();
    if (frontend === "react") {
        const db = new DatabaseSync(path.join(home, "data.db")), accounts = db.prepare("SELECT id,github_account_id FROM projects").all();
        const opened = [], realOpen = fs.open;
        let unrelated = false, changeSelected = false;
        const spy = t.mock.method(fs, "open", (file, ...args) => {
            if (path.basename(String(file)) === "events.jsonl") {
                opened.push(file);
                if (!unrelated) {
                    db.prepare("INSERT INTO sessions(id,title,session_type,archived_at) VALUES(?,?,?,?)")
                        .run(randomUUID(), "Unrelated invented chat", "general_chat", new Date().toISOString());
                    unrelated = true;
                }
                if (changeSelected) {
                    db.prepare("UPDATE sessions SET archived_at=? WHERE id=?").run(new Date().toISOString(), sessionId);
                    changeSelected = false;
                }
            }
            return realOpen(file, ...args);
        });
        syncBuiltinESMExports();
        try {
            const checked = await otherPanel("/api/usage-records/preview", namedCheck), membershipReview = await checked.json();
            assert.ok(unrelated);
            assert.equal(checked.status(), 200, membershipReview.error);
            assert.ok(membershipReview.operationId); assert.equal(membershipReview.counts.tokens, 1198219);
            assert.equal(new Set(opened.map(String)).size, 1, "Only the chosen chat's journal is read");
            changeSelected = true;
            const moved = await otherPanel("/api/usage-records/confirm", { source: "chat-log", operationId: membershipReview.operationId, confirmed: true });
            assert.equal(changeSelected, false);
            assert.equal(moved.status(), 409);
            assert.equal((await moved.json()).recollection.outcome, "not-saved");
            assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
            db.prepare("UPDATE sessions SET archived_at=NULL WHERE id=?").run(sessionId);
            const accountReview = await (await otherPanel("/api/usage-records/preview", namedCheck)).json();
            assert.ok(accountReview.operationId);
            opened.length = 0;
            db.prepare("UPDATE projects SET github_account_id='default'").run();
            const refused = await otherPanel("/api/usage-records/confirm", { source: "chat-log", operationId: accountReview.operationId, confirmed: true });
            assert.equal(refused.status(), 409);
            assert.deepEqual(opened, [], "A changed profile is refused before reopening the chat");
        } finally {
            spy.mock.restore(); syncBuiltinESMExports();
            const restore = db.prepare("UPDATE projects SET github_account_id=? WHERE id=?");
            for (const row of accounts) restore.run(row.github_account_id, row.id);
            db.close();
        }
    }
    const reading = await open(text), check = reading.getByRole("button", { name: "Check this chat log" });
    await check.focus(); await page.keyboard.press("Enter");
    await expect(close).toBeFocused(); await expect(page.locator("#usageCountSummary")).toHaveText("1,198,219 tokens across 14 model calls");
    await expect(page.locator("#usageCountTarget")).toHaveText(text);
    await page.locator("#usageCountCalls summary").click();
    await expect(page.locator("#usageCountCalls li")).toHaveCount(14);
    await expect(page.locator("#usageCountCalls li").first()).toHaveText("example · 85,655 tokens");
    await capture(page, `one-chat-count-${frontend}`);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await expect(save).toHaveText("Save count");
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    await page.keyboard.press("Escape"); await expect(check).toBeFocused();
    await check.click(); await expect(save).toBeVisible();
    const log = path.join(sessionRoot, sessionId, "events.jsonl"), original = await readFile(log);
    await appendFile(log, JSON.stringify({ ...event("session.info", {}), timestamp: new Date().toISOString() }) + "\n");
    await save.click(); await expect(page.locator("#usageCountTitle")).toHaveText("Nothing was saved");
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    await close.click(); await page.locator("#closeContextSidebar").click();
    const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
    await page.locator("#analyzeRefresh").click(); await refreshed; await ready(page);
    assert.equal((await loadBoardState(context)).evidence.find(r => r.userPrompt.text === text).usageCalls?.length ?? 0, 0);
    const retry = await open(text); await retry.getByRole("button", { name: "Check this chat log" }).click();
    await expect(save).toBeVisible();
    const other = await (await otherPanel("/api/usage-records/preview", namedCheck)).json();
    assert.ok(other.operationId);
    const confirmPath = url => url.pathname === "/api/usage-records/confirm";
    if (frontend === "react") await page.route(confirmPath, async route => { await route.fetch(); await route.abort(); });
    await save.click();
    if (frontend === "react") {
        await expect(page.locator("#usageCountTitle")).toHaveText("Result not yet confirmed");
        const retainedReceipt = await page.evaluate(() => JSON.parse(sessionStorage.getItem("workiq-evidence.chat-log-count-operation")));
        assert.deepEqual(Object.keys(retainedReceipt).sort(), ["bookmark", "operationId", "receiptToken"]);
        assert.match(retainedReceipt.bookmark, /^interaction-bookmark-v2-[0-9a-f]{32}$/);
        await page.unroute(confirmPath);
        await page.goto(runtime.url); await ready(page);
        const reopened = await open(text);
        await reopened.getByRole("button", { name: "Check saved count" }).click();
        const held = Promise.withResolvers(), readingStatus = Promise.withResolvers(), statusPath = url => url.pathname === "/api/usage-records/status";
        t.after(() => held.resolve());
        await page.route(statusPath, async route => {
            const result = await route.fetch(); readingStatus.resolve(); await held.promise; await route.fulfill({ response: result });
        }, { times: 1 });
        await page.locator("#usageCountCheck").click(); await readingStatus.promise;
        await close.click(); await page.locator("#closeContextSidebar").click();
        const different = await open("A distinct invented request.");
        await different.getByRole("button", { name: "Check earlier save" }).click();
        await expect(dialog).toContainText("won't read or change the interaction you're viewing");
        const delivered = page.waitForResponse(r => statusPath(new URL(r.url())));
        held.resolve(); await (await delivered).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(page.locator("#usageCountTitle")).toHaveText("Result not yet confirmed");
        await close.click(); await page.goto(runtime.url); await ready(page);
        await (await open(text)).getByRole("button", { name: "Check saved count" }).click();
        await page.locator("#usageCountCheck").click();
    }
    await expect(page.locator("#usageCountTitle")).toHaveText("Token count saved"); await close.click();
    await expect.poll(() => tokenPairTotal(reading.locator(".usage-headline"))).toBe(1198219);
    const stale = await otherPanel("/api/usage-records/confirm", { source: "chat-log", operationId: other.operationId, confirmed: true });
    assert.equal(stale.status(), 409);
    assert.equal((await stale.json()).recollection.outcome, "not-saved");
    const already = await (await otherPanel("/api/usage-records/preview", namedCheck)).json();
    assert.equal(already.operationId, undefined); assert.equal(already.counts.interactions, 0);
    await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page);
    const later = frontend === "react" ? event("assistant.message", { interactionId: "new-run", originatingMessageId: msg, turnId: "new-turn",
        model, apiCallId: "new-model-call", phase: "final_answer", toolRequests: [] }) : event("session.info", {});
    later.timestamp = new Date().toISOString();
    await appendFile(log, JSON.stringify(later) + "\n");
    const again = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
    await page.locator("#analyzeRefresh").click(); await again; await ready(page);
    const reopened = await open(text); await expect.poll(() => tokenPairTotal(reopened.locator(".usage-headline"))).toBe(1198219);
    await expect(reading.getByRole("button", { name: "Check this chat log" })).toHaveCount(0);
    const saved = await loadBoardState(context);
    assert.equal(saved.evidence.find(r => r.userPrompt.text === text).usageCalls.length, 14);
    assert.equal(Object.keys(saved.usageRecordCounts.operations).length, 1);
    assert.equal(saved.evidence.find(r => r.userPrompt.text !== text).usageCalls?.length ?? 0, 0);
    assert.deepEqual(await readFile(configFile), cfg); assert.equal(mutations.filter(m => m.path.includes("configure")).length, 0);
    assert.equal((await readFile(log)).subarray(0, original.length).equals(original), true);
    if (frontend === "bundled") {
        await appendFile(log, JSON.stringify({ ...event("assistant.turn_start", { turnId: "resumed" }), timestamp: new Date().toISOString() }) + "\n");
        await page.locator("#closeContextSidebar").click();
        const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await response; await ready(page);
        const changed = await open(text);
        await expect(changed).toContainText("New activity no longer matches the count verified from this chat log.");
    } else {
        await appendFile(log, [later, { ...event("assistant.message", { content: "x".repeat(1100 * 1024) }), timestamp: new Date().toISOString() }]
            .map(e => JSON.stringify(e) + "\n").join(""));
        await page.locator("#closeContextSidebar").click();
        const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await response; await ready(page);
        const unknown = await open("A distinct invented request.");
        await unknown.getByRole("button", { name: "Check this chat log" }).click();
        await expect(page.locator("#usageCountTitle")).toHaveText("No count to save");
        await expect(page.locator("#usageCountReasons")).toContainText("A large entry in the chat log couldn't be identified");
        await expect(save).toBeHidden();
        const old = (await loadBoardState(context)).evidence.find(r => r.userPrompt.text === text);
        assert.equal(old.usageCalls?.length, 14, "An unrelated missing region does not refute an already verified total");
        await close.click(); await page.locator("#closeContextSidebar").click();
        await appendFile(log, JSON.stringify({ ...event("assistant.message", { ...later.data, apiCallId: "lookup" }), timestamp: new Date().toISOString() }) + "\n");
        const contested = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await contested; await ready(page);
        assert.equal((await loadBoardState(context)).evidence.find(r => r.userPrompt.text === text).usageCalls?.length ?? 0, 0,
            "The later run cannot reuse an already counted model request ID");
    }
});

for (const frontend of ["react", "bundled"]) test(`the interaction reader continues a large approved chat only on request, including verification before save (${frontend})`, { timeout: 90000 }, async t => {
    const text = "Retrieve the invented warehouse schedule.", run = "large-run", msg = "large-prompt", model = "example", turnId = "large-turn";
    const event = (type, data) => ({ id: randomUUID(), timestamp: new Date().toISOString(), type, data });
    const receipt = (apiCallId, inputTokens) => event("session.usage_record", { usage: { model, interactionId: run, apiCallId, inputTokens, outputTokens: 2 } });
    const reply = (apiCallId, extra) => event("assistant.message", { apiCallId, model, interactionId: run, originatingMessageId: msg, turnId, ...extra });
    const padding = "x".repeat(900 * 1024);
    const activityEvents = [...Array.from({ length: frontend === "react" ? 850 : 0 }, () => event("system.notification", {})),
        event("user.message", { content: text, messageId: msg, interactionId: run, delivery: "idle" }),
        reply("lookup", { toolRequests: [{ toolCallId: "read" }] }), event("tool.execution_start", { toolCallId: "read", turnId, toolName: "workiq-retrieve", arguments: { query: "invented" } }),
        event("tool.execution_complete", { success: false, toolCallId: "read" }), receipt("lookup", 30),
        ...Array.from({ length: 38 }, () => event("invented.padding", { padding })),
        reply("answer", { phase: "final_answer", toolRequests: [] }), receipt("answer", 60), event("assistant.turn_end", { turnId })];
    const lookupReceipt = activityEvents.find(e => e.type === "session.usage_record");
    if (frontend === "react") activityEvents.splice(-3, 0, activityEvents.find(e => e.type === "assistant.message"), lookupReceipt);
    else {
        const start = activityEvents.find(e => e.type === "user.message"), end = activityEvents.at(-1);
        const [delayed] = activityEvents.splice(-2, 1);
        activityEvents.push(event("session.completion_receipt", { schemaVersion: 1, stopReason: "natural",
            eventRange: { startEventId: start.id, endEventId: end.id }, sourceEventId: end.id }));
        delayed.timestamp = new Date(Date.parse(activityEvents.at(-1).timestamp) + 1).toISOString();
        activityEvents.push(delayed);
    }
    const { page, context, runtime, sessionId, sessionRoot, restart } = await setup(t, { frontend, profile: true, legacySource: true, activityEvents,
        beforeStart: async (ctx, id) => {
            const collector = await createCollector(ctx, { timers: false });
            try { for (let n = 0; n < 16; n++) if (!(await collector.collectNow()).metrics.backlogBytes) break; }
            finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(({ usageCalls, ...record }) => {
                assert.equal(usageCalls.length, 2); return record;
            }) }));
            const dir = path.join(ctx.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
            const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
            // This copy predates receipt retention: only the full journal can recover the older count.
            checkpoint.events = checkpoint.events.filter(e => e.id !== lookupReceipt.id);
            await writeFile(file, JSON.stringify(checkpoint));
        } });
    const log = path.join(sessionRoot, sessionId, "events.jsonl"), size = (await fs.stat(log)).size;
    assert.ok(size > 32 * 1024 ** 2 && size < 64 * 1024 ** 2);
    const read = () => loadBoardState(context), response = action => page.waitForResponse(r => new URL(r.url()).pathname === "/api/usage-records/" + action);
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
    await openTokens(page);
    const open = page.getByRole("button", { name: "Check this chat log" }), dialog = page.locator("#usageCountDialog");
    const next = dialog.getByRole("button", { name: "Read next part", exact: true }), save = dialog.getByRole("button", { name: "Save count", exact: true });
    const click = async (control, action) => {
        const [r] = await Promise.all([response(action), control.click()]); const value = await r.json(); assert.equal(r.status(), 200, value.error); return value;
    };
    const before = await read(), first = await click(open, "preview");
    assert.equal(first.phase, "reading", "One check cannot establish a total before reading the other side of the byte boundary");
    assert.equal(first.counts, undefined); assert.equal(first.steps, undefined);
    assert.ok(first.progress.remainingBytes > 0 && first.progress.bytesRead <= 32 * 1024 ** 2);
    await expect(next).toBeVisible(); await expect(save).toBeHidden();
    await expect(dialog).toContainText("Nothing has been saved");
    await capture(page, `chat-part-${frontend}`);
    const cancelled = response("cancel"); await dialog.getByRole("button", { name: "Cancel", exact: true }).click(); await cancelled;
    await expect(open).toBeFocused();
    let part = await click(open, "preview"), settled = before, sibling;
    assert.notEqual(part.operationId, first.operationId);
    const reopen = () => openTokens(page, text);
    const refresh = async () => {
        const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); assert.equal((await refreshed).status(), 200); await ready(page);
    };
    if (frontend === "react") {
        const second = { interactionId: "inventory-run", originatingMessageId: "inventory-prompt", turnId: "inventory-turn", model };
        const appended = [event("user.message", { content: "Check the invented inventory.", messageId: second.originatingMessageId,
            interactionId: second.interactionId, delivery: "queued" }),
            event("assistant.message", { ...second, apiCallId: "inventory-lookup", toolRequests: [{ toolCallId: "inventory" }] }),
            event("tool.execution_start", { toolCallId: "inventory", turnId: second.turnId, toolName: "workiq-retrieve", arguments: { query: "stock" } }),
            event("tool.execution_complete", { success: true, toolCallId: "inventory" }),
            event("session.usage_record", { usage: { model, interactionId: second.interactionId, apiCallId: "inventory-lookup", inputTokens: 6, outputTokens: 2 } }),
            event("assistant.message", { ...second, apiCallId: "inventory-answer", phase: "final_answer", toolRequests: [] }),
            event("session.usage_record", { usage: { model, interactionId: second.interactionId, apiCallId: "inventory-answer", inputTokens: 2, outputTokens: 1 } }),
            event("assistant.turn_end", { turnId: second.turnId })];
        await appendFile(log, appended.map(e => JSON.stringify(e) + "\n").join(""));
        const [refusal] = await Promise.all([response("preview"), next.click()]);
        assert.equal(refusal.status(), 409); await expect(save).toBeHidden();
        await expect(dialog).toContainText("changed"); assert.equal((await read()).revision, before.revision);
        const realOpen = fs.open, journalOpens = [];
        const spy = t.mock.method(fs, "open", (name, ...args) => {
            if (path.resolve(String(name)) === log) journalOpens.push(name);
            return realOpen(name, ...args);
        });
        syncBuiltinESMExports();
        try {
            const retry = await click(dialog.getByRole("button", { name: "Check again" }), "preview");
            assert.equal(retry.operationId, undefined);
            await expect(dialog).toContainText("Refresh");
            assert.equal(journalOpens.length, 0, "A fresh check can see the saved cursor is behind without rereading the chat");
        } finally { spy.mock.restore(); syncBuiltinESMExports(); }
        await dialog.getByRole("button", { name: "Close", exact: true }).click(); await page.locator("#closeContextSidebar").click();
        await refresh(); settled = await read();
        assert.equal(settled.evidence.length, 2);
        assert.equal(settled.evidence.find(r => r.userPrompt.text === text).usageCalls?.length ?? 0, 0);
        sibling = settled.evidence.find(r => r.userPrompt.sourceEventId === appended[0].id);
        assert.deepEqual(sibling.usageCalls.map(c => c.apiCallId).sort(), ["inventory-answer", "inventory-lookup"]);
        await reopen(); const fresh = await click(open, "preview");
        assert.notEqual(fresh.operationId, part.operationId); part = fresh;
    }
    const preview = await click(next, "preview");
    assert.equal(preview.operationId, part.operationId);
    assert.equal(preview.expiresAt, part.expiresAt);
    await expect(dialog).toContainText("94 tokens across 2 model calls");
    assert.equal((await read()).revision, settled.revision);
    const verifying = await click(save, "confirm");
    assert.equal(verifying.phase, "verifying"); assert.equal(verifying.counts, undefined);
    assert.ok(verifying.progress.bytesRead <= 32 * 1024 ** 2 && verifying.progress.remainingBytes > 0);
    assert.equal((await read()).usageRecordCounts?.operations?.[part.operationId], undefined);
    await expect(save).toBeHidden();
    const finish = dialog.getByRole("button", { name: "Verify next part" });
    await expect(finish).toBeVisible();
    await expect(dialog).toContainText("WIRE will save the count if the full log still matches");
    await capture(page, `chat-verification-${frontend}`);
    if (frontend === "bundled") {
        const stopped = response("cancel"); await page.keyboard.press("Escape"); await stopped;
        await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
        await openTokens(page);
        await page.getByRole("button", { name: "Check saved count" }).click();
        await expect(finish).toBeHidden(); await expect(save).toBeHidden();
        const status = await click(dialog.getByRole("button", { name: "Check result" }), "status");
        assert.equal(status.operationId, part.operationId); assert.equal(status.phase, "not-started");
        const fresh = await click(dialog.getByRole("button", { name: "Check again" }), "preview");
        assert.notEqual(fresh.operationId, part.operationId);
        await click(next, "preview");
        let confirmations = 0;
        const confirmRoute = url => url.pathname === "/api/usage-records/confirm";
        await page.route(confirmRoute, async route => {
            confirmations++;
            const result = await route.fetch(); assert.equal((await result.json()).phase, "verifying");
            await route.abort();
        });
        await save.click();
        const check = dialog.getByRole("button", { name: "Check result" });
        assert.equal((await click(check, "status")).phase, "verification-incomplete");
        await expect(finish).toBeHidden(); await expect(save).toBeHidden();
        await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page);
        await navigateMain(page, "analyze"); await openTokens(page);
        // The link survives the restart, so the pending receipt still belongs to this chat.
        await page.getByRole("button", { name: "Check saved count" }).click();
        const afterRestart = await click(check, "status");
        assert.equal(afterRestart.operationId, fresh.operationId); assert.equal(afterRestart.phase, "not-started");
        assert.equal(confirmations, 1, "Checking the receipt must not repeat the lost verification");
        assert.equal((await read()).revision, before.revision);
        await page.unroute(confirmRoute);
        await expect(dialog.getByRole("button", { name: "Check again" })).toBeVisible();
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
        const final = await click(open, "preview");
        assert.notEqual(final.operationId, fresh.operationId);
        await click(next, "preview"); await click(save, "confirm");
        assert.equal((await click(finish, "confirm")).counts.tokens, 94);
        await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page);
        await appendFile(log, JSON.stringify(event("session.info", {})) + "\n");
        await navigateMain(page, "analyze"); await refresh();
        await reopen(); await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(94);
        await page.locator("#closeContextSidebar").click();
        // The same reply delivered past the recorded close is not evidence that the earlier exchange stayed unchanged.
        await appendFile(log, JSON.stringify(activityEvents.find(e => e.type === "assistant.message")) + "\n");
        await refresh(); await reopen();
        await expect(page.locator("[data-reader-section=usage]")).toContainText("New activity no longer matches the count verified from this chat log.");
        await click(open, "preview"); const outside = await click(next, "preview");
        assert.equal(outside.operationId, undefined);
        await expect(dialog).toContainText("No count to save"); await expect(save).toBeHidden();
        return;
    }
    const result = await click(finish, "confirm");
    assert.equal(result.phase, "complete"); assert.equal(result.operationId, part.operationId);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(94);
    const saved = await read();
    assert.equal(Object.keys(saved.usageRecordCounts.operations).length, 1);
    assert.deepEqual(saved.evidence.find(r => r.scenarioId === sibling.scenarioId), sibling);
    await appendFile(log, JSON.stringify({ ...lookupReceipt,
        data: { usage: { ...lookupReceipt.data.usage, inputTokens: 31 } } }) + "\n");
    await page.locator("#closeContextSidebar").click();
    await refresh();
    assert.deepEqual((await read()).evidence.find(r => r.scenarioId === sibling.scenarioId).usageCalls, sibling.usageCalls);
    await reopen();
    await click(open, "preview"); const conflict = await click(next, "preview");
    assert.equal(conflict.operationId, undefined);
    await expect(dialog).toContainText("Two versions of the same model token record disagree."); await expect(save).toBeHidden();
    await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page);
    await appendFile(log, JSON.stringify(event("session.info", {})) + "\n");
    await navigateMain(page, "analyze"); await refresh();
    const later = await read();
    assert.equal(later.evidence.find(r => r.userPrompt.text === text).usageCalls?.length ?? 0, 0,
        "An unrelated append after restart cannot turn the conflicting receipt into a replacement charge");
    assert.deepEqual(later.evidence.find(r => r.scenarioId === sibling.scenarioId).usageCalls, sibling.usageCalls);
    await reopen();
    await expect(page.locator("[data-reader-section=usage]")).toContainText("The model token records disagree for this request.");
});

for (const kind of ["counts the model calls around", "checks hooks split across reads for", "refuses a competing hook after",
    "keeps adjacent tool results distinct while checking", "refuses a changed tool charge on", "refuses an unconfirmed input count on", "refuses another chat's hook on"])
test(`Check this chat log ${kind} a saved large Work IQ result`, { timeout: 30000 }, async t => {
    const now = Date.now() - 30000, events = [], chat = randomUUID();
    const event = (type, data) => {
        const item = { id: randomUUID(), timestamp: new Date(now + events.length * 100).toISOString(), type, data };
        events.push(item); return item;
    };
    const text = "Retrieve the invented calendar entry.", model = "example", turnId = "calendar-turn", interactionId = "calendar-run";
    const anotherStep = kind === "checks hooks split across reads for", rival = kind === "refuses a competing hook after";
    if (anotherStep || rival) for (let i = 0; i < (anotherStep ? 28 : 4); i++) event("session.info", { message: "x".repeat(950000) });
    event("user.message", { content: text, delivery: "idle", messageId: "calendar-prompt", interactionId });
    const reply = (apiCallId, data) => event("assistant.message", { apiCallId, turnId, model, interactionId, originatingMessageId: "calendar-prompt", ...data });
    const receipt = (apiCallId, inputTokens) => event("session.usage_record", { usage: { model, interactionId, apiCallId, inputTokens, outputTokens: 2 } });
    const consecutive = kind === "keeps adjacent tool results distinct while checking";
    reply("lookup", { toolRequests: (consecutive ? ["calendar", "agenda"] : ["calendar"]).map(toolCallId => ({ toolCallId })) });
    const start = event("tool.execution_start", { toolCallId: "calendar", turnId, toolName: "workiq-retrieve", arguments: { query: "calendar" } });
    const agenda = consecutive && event(start.type, { ...start.data, toolCallId: "agenda", arguments: { query: "agenda" } });
    let parent = start;
    const withHooks = anotherStep || rival || kind === "counts the model calls around" || kind === "refuses another chat's hook on";
    for (const [hookType, input] of withHooks ? [
        ["preToolUse", { toolCalls: [{ id: "calendar", name: "workiq-retrieve", args: start.data.arguments }] }],
        ["preMcpToolCall", { toolCallId: "calendar", serverName: "workiq", toolName: "retrieve", arguments: start.data.arguments }],
        ["postToolUse", { toolName: "workiq-retrieve", toolArgs: start.data.arguments, toolResult: { content: "x".repeat(1100 * 1024) } }],
    ] : []) {
        const hookInvocationId = randomUUID(), hook = event("hook.start", { hookInvocationId, hookType, input: { sessionId: chat, ...input } });
        hook.parentId = parent.id; parent = event("hook.end", { hookInvocationId, hookType, success: true }); parent.parentId = hook.id;
    }
    const done = event("tool.execution_complete", { success: true, toolCallId: "calendar", turnId,
        result: { content: "x".repeat(1100 * 1024) }, toolUsage: { model: "tool-service", requestId: "calendar-service", totalTokens: 31 } });
    if (kind === "counts the model calls around") done.data.toolUsage.inputTokens = 21;
    done.parentId = parent.id;
    const laterHook = rival && event("hook.end", { ...parent.data, hookInvocationId: randomUUID() });
    if (agenda) event(done.type, { ...done.data, toolCallId: "agenda", toolUsage: { ...done.data.toolUsage, requestId: "agenda-service", totalTokens: 47 } }).parentId = agenda.id;
    receipt("lookup", 35); reply("answer", { phase: "final_answer", toolRequests: [] }); receipt("answer", 6); event("assistant.turn_end", { turnId });
    const { page, context, runtime, restart, sessionId, sessionRoot } = await setup(t, { id: chat, frontend: "react", profile: true, legacySource: true, activityEvents: events,
        beforeStart: async ctx => {
            const collector = await createCollector(ctx, { timers: false });
            try {
                let result = await collector.collectNow();
                if (anotherStep || rival) {
                    assert.ok(result.metrics.backlogBytes > 0);
                    for (let n = 0; n < 8 && result.metrics.backlogBytes; n++) result = await collector.collectNow();
                    assert.equal(result.metrics.backlogBytes, 0);
                }
            } finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(({ usageCalls, ...record }) => {
                const [call] = record.toolCalls;
                assert.deepEqual(usageCalls.map(c => [c.apiCallId, c.tokens.input, c.tokens.output]), [["lookup", 35, 2], ["answer", 6, 2]]);
                assert.equal(call.completionEventId, done.id); assert.equal(call.toolTokenReceipt.total, 31);
                if (consecutive) assert.deepEqual(record.toolCalls.map(c => c.toolTokenReceipt.total), [31, 47]);
                let saved;
                if (kind === "counts the model calls around") {
                    assert.equal(call.toolTokenReceipt.input, 21); saved = { input: null };
                } else if (kind === "refuses an unconfirmed input count on") saved = { input: 0 };
                else if (kind === "refuses a changed tool charge on") saved = { total: 32 };
                return saved ? { ...record, toolCalls: [{ ...call, toolTokenReceipt: { ...call.toolTokenReceipt, ...saved } }] } : record;
            }) }));
        } });
    const wrongHook = kind === "refuses another chat's hook on";
    if (wrongHook || rival) {
        const log = path.join(sessionRoot, sessionId, "events.jsonl"), original = await readFile(log, "utf8");
        const hook = laterHook || events.find(e => e.type === "hook.start" && e.data.hookType === "postToolUse");
        const changed = { ...hook, data: rival ? { ...hook.data, hookInvocationId: parent.data.hookInvocationId }
            : { ...hook.data, input: { ...hook.data.input, sessionId: randomUUID() } } };
        assert.ok(original.includes(JSON.stringify(hook)));
        await writeFile(log, original.replace(JSON.stringify(hook), JSON.stringify(changed)));
    }
    const [before] = (await loadBoardState(context)).evidence;
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
    await openTokens(page);
    await page.getByRole("button", { name: "Check this chat log" }).click();
    const dialog = page.locator("#usageCountDialog");
    const save = dialog.getByRole("button", { name: "Save count", exact: true });
    if (kind.startsWith("refuses")) {
        await expect(dialog).toContainText(wrongHook || rival ? "couldn't match a large tool hook" : "does not match the saved call or its tool token record");
        await expect(save).toBeHidden();
        assert.deepEqual((await loadBoardState(context)).evidence, [before]); return;
    }
    if (anotherStep) {
        assert.ok((await fs.stat(path.join(sessionRoot, sessionId, "events.jsonl"))).size < 32 * 1024 ** 2,
            "The guarded reread, not just the log size, must use this step's byte budget");
        await expect(dialog.getByRole("button", { name: "Read next part" })).toBeVisible();
        await expect(save).toBeHidden();
        await dialog.getByRole("button", { name: "Read next part" }).click();
    }
    await expect(dialog).toContainText("45 tokens across 2 model calls");
    await save.click();
    if (anotherStep) {
        await expect(dialog.getByRole("button", { name: "Verify next part" })).toBeVisible();
        assert.deepEqual((await loadBoardState(context)).evidence, [before]);
        await dialog.getByRole("button", { name: "Verify next part" }).click();
    }
    await expect(dialog).toContainText("Token count saved");
    if (consecutive || anotherStep) {
        if (anotherStep) {
            await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
            await expect(page.locator("#activityList .request-row")).toHaveCount(1);
            const counted = await openTokens(page);
            await expect(counted.locator(".usage-lead").first()).toContainText("Input: 35 tokens this prompt brought into the conversation");
            await expect(counted).toContainText("Output: 4 tokens.");
        }
        const [after] = (await loadBoardState(context)).evidence;
        assert.deepEqual(after.toolCalls, before.toolCalls);
        assert.deepEqual(after.usageCalls.find(c => c.apiCallId === "lookup").linkedToolStarts, consecutive ? [start.id, agenda.id] : [start.id]);
        return;
    }
    const callDetails = page.locator("[data-reader-section=activity] .reader-call-row");
    const readAfter = async (item, expected, cold) => {
        if (cold) {
            await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
        } else await page.locator("#closeContextSidebar").click();
        await appendFile(path.join(sessionRoot, sessionId, "events.jsonl"), JSON.stringify(item) + "\n");
        const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        const snapshot = page.waitForResponse(r => new URL(r.url()).pathname === "/api/snapshot" && r.ok());
        await page.locator("#analyzeRefresh").click(); assert.equal((await refreshed).status(), 200); await (await snapshot).finished(); await ready(page);
        await page.locator("#activityList .request-row .card-glance-open").press("Enter");
        await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(45);
        const closed = callDetails.locator('.reader-call-toggle[aria-expanded="false"]');
        if (await closed.count()) await closed.click();
        await expect(callDetails.locator(".technical-detail")).toContainText(expected);
        await expect(callDetails.getByText("Requesting model call", { exact: true })).toBeVisible();
        await expect(callDetails.locator("dd").filter({ hasText: "included in the interaction total" })).toHaveText("37 tokens (included in the interaction total)");
    };
    await readAfter(done, "31 tokens (input not recorded, output not recorded)", true);
    const [after] = (await loadBoardState(context)).evidence;
    assert.deepEqual(after.toolCalls, before.toolCalls);
    assert.deepEqual(after.usageCalls.map(c => c.apiCallId), ["lookup", "answer"]);
    const changed = { ...done, data: { ...done.data, toolUsage: { ...done.data.toolUsage, totalTokens: 32 } } };
    await readAfter({ ...changed, agentId: "other-agent" }, "31 tokens", false);
    await readAfter(changed, "The tool reported conflicting counts", false);
    await readAfter(done, "The tool reported conflicting counts", true);
    const [disputed] = (await loadBoardState(context)).evidence, { toolTokenReceipt, ...sameCall } = disputed.toolCalls[0];
    assert.equal(toolTokenReceipt.conflict, true);
    assert.deepEqual({ ...sameCall, toolTokenReceipt: before.toolCalls[0].toolTokenReceipt }, before.toolCalls[0]);
    assert.deepEqual(disputed.usageCalls, after.usageCalls);
});

for (const duplicateEnd of [false, true]) test(`Check the model receipts around a selected tool's oversized error (duplicate completion: ${duplicateEnd})`, async t => {
    const model = "example", interactionId = "shipment-run", messageId = "shipment-prompt", turnId = "lookup", toolCallId = "shipment";
    const event = (type, data) => ({ type, data });
    const reply = (apiCallId, data) => event("assistant.message", { apiCallId, interactionId, originatingMessageId: messageId, turnId, model, ...data });
    const receipt = (apiCallId, inputTokens) => event("session.usage_record", { usage: { model, apiCallId, interactionId, inputTokens, outputTokens: 2 } });
    const failure = event("tool.execution_complete", { success: false, toolCallId, turnId,
        error: { code: "Unavailable", message: "OMITTED_RESPONSE_" + "x".repeat(1100 * 1024) } });
    const activityEvents = [event("user.message", { content: "Check the invented shipment.", messageId, interactionId, delivery: "idle" }),
        reply("request", { toolRequests: [{ toolCallId }] }), event("tool.execution_start", { toolName: "workiq-fetch", toolCallId, turnId, arguments: {} }),
        failure, ...(duplicateEnd ? [failure] : []), receipt("request", 50),
        reply("answer", { turnId: "finish", phase: "final_answer", content: "I couldn't retrieve the shipment." }),
        receipt("answer", 21), event("assistant.turn_end", { turnId: "finish" })]
        .map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(Date.now() - 15000 + n * 100).toISOString() }));
    const { page, context, runtime, restart } = await setup(t, { frontend: "react", profile: true, legacySource: true, activityEvents,
        beforeStart: async ctx => {
            const collector = await createCollector(ctx, { timers: false });
            try { await collector.collectNow(); } finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(({ usageCalls, ...record }) => {
                assert.deepEqual(usageCalls.map(c => [c.apiCallId, c.tokens.input, c.tokens.output]), [["request", 50, 2], ["answer", 21, 2]]);
                // 9b6bd491b keeps one verified failure's outcome although its error is too large to save; two completions stay unknown.
                assert.equal(record.toolCalls[0].reportedOutcome, duplicateEnd ? "unknown" : "failed");
                return record;
            }) }));
        } });
    const open = async () => {
        await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
        await openTokens(page);
    };
    const before = await loadBoardState(context), dialog = page.locator("#usageCountDialog");
    await open(); await page.getByRole("button", { name: "Check this chat log" }).click();
    if (duplicateEnd) {
        await expect(dialog).toContainText("The chat log records more than one completion for the same Work IQ call.");
        await expect(dialog.getByRole("button", { name: "Save count" })).toBeHidden();
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence); return;
    }
    await expect(dialog).toContainText("75 tokens across 2 model calls");
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    await dialog.getByRole("button", { name: "Save count", exact: true }).click(); await expect(dialog).toContainText("Token count saved");
    await page.goto("about:blank"); await restart(); await open();
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(75);
    await expect(page.locator("[data-reader-section=usage] .usage-scope")).toContainText("Across 2 model requests");
    const [saved] = (await loadBoardState(context)).evidence;
    assert.deepEqual(saved.toolCalls, before.evidence[0].toolCalls);
    assert.equal(saved.toolCalls[0].toolTokenReceipt, undefined); assert.doesNotMatch(JSON.stringify(saved), /OMITTED_RESPONSE_/);
});

for (const [frontend, gap] of [["react", "missing receipt"], ["bundled", "missing end"], ["react", "older prompt"], ["react", "changed window"]])
test(`an interruption day opens the exact unmetered exchange and explains its missing count (${frontend}, ${gap})`, async t => {
    const closed = gap !== "missing end", older = gap === "older prompt", changed = gap === "changed window";
    const text = "Find the invented shipping delay.", model = "example", interactionId = "shipping-run", messageId = "shipping-msg";
    const event = (type, data) => ({ type, data });
    const reply = (apiCallId, toolCallId) => event("assistant.message", { apiCallId, originatingMessageId: messageId, interactionId, model,
        turnId: apiCallId, toolRequests: [{ toolCallId }] });
    const start = (turnId, toolCallId) => event("tool.execution_start", { toolName: "workiq-fetch", turnId, toolCallId, arguments: {} });
    const first = new Date(Date.now() - (changed ? 9 : older ? 8 : 2) * 86400000).setUTCHours(12, 0, 0, 0);
    const activityEvents = [
        event("user.message", { content: text, messageId, interactionId, delivery: "idle" }), reply("lookup", "one"), start("lookup", "one"),
        event("tool.execution_complete", { toolCallId: "one", success: true }),
        event("session.usage_record", { usage: { model, apiCallId: "lookup", interactionId, inputTokens: 30, outputTokens: 2 } }),
        reply("followup", "two"), start("followup", "two"),
        ...(changed ? [event("session.usage_record", { usage: { model, apiCallId: "followup", interactionId, inputTokens: 7, outputTokens: 1 } })] : []),
        closed ? event("user.message", { content: "A separate invented request.", messageId: "other-msg", interactionId: "other-run", delivery: "idle" })
            : event("session.usage_record", { usage: { model, apiCallId: "followup", interactionId, inputTokens: 7, outputTokens: 1 } }),
    ].map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(first + (n >= 5 ? (older ? 7 : 1) * 86400000 : 0) + n * 100).toISOString() }));
    const previous = changed ? [
        event("user.message", { content: "Check the invented invoice.", messageId: "invoice", interactionId: "invoice-run", delivery: "idle" }),
        event("assistant.message", { model, originatingMessageId: "invoice", interactionId: "invoice-run", apiCallId: "invoice-api", turnId: "invoice",
            toolRequests: [{ toolCallId: "invoice" }] }), start("invoice", "invoice"),
        event("session.usage_record", { usage: { model, apiCallId: "invoice-api", interactionId: "invoice-run", inputTokens: 10, outputTokens: 1 } }),
    ].map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(first - 86400000 + n * 100).toISOString() })) : [];
    const { page, context, runtime } = await setup(t, { frontend, profile: true, legacySource: true, activityEvents: [...previous, ...activityEvents],
        beforeStart: async (ctx, id) => {
            const collector = await createCollector(ctx, { timers: false });
            try {
                await collector.collectNow();
                if (older) {
                    const config = JSON.parse(await readFile(path.join(ctx.dataDir, "collector", "config.json")));
                    await collector.configure({ approved: true, enabled: true, appDbPath: config.appDbPath, sessionRoot: config.sessionRoot, windowDays: 7, pollSeconds: 5 });
                }
            } finally { await collector.close(); }
            if (changed) {
                await replaceEvidence(ctx, records => ({ records: records.map(r => {
                    if (r.userPrompt.text !== text) return r;
                    const { usageCalls, ...record } = r; assert.equal(usageCalls.length, 2); return { ...record, usageGap: "partial-receipts" };
                }) }));
                const dir = path.join(ctx.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
                const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
                checkpoint.events = checkpoint.events.filter(e => e.id !== activityEvents[4].id);
                await writeFile(file, JSON.stringify(checkpoint));
            }
        } });
    const before = await loadBoardState(context), record = before.evidence.find(r => r.userPrompt.text === text);
    if (changed) assert.deepEqual(before.evidence.find(r => r !== record).usageCalls.map(c => c.apiCallId), ["invoice-api"]);
    assert.equal(record.toolCalls.length, 2);
    assert.equal(record.toolCalls[1].reportedOutcome, "unknown");
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
    const chart = page.locator("#analyzeUsage"), slider = chart.getByRole("slider");
    const date = chart.locator(`time[datetime="${activityEvents[6].timestamp.slice(0, 10)}"]`);
    await date.click();
    await expect(slider).toHaveAttribute("aria-valuetext", /Token count unavailable/);
    await chart.locator(".token-day-date a").click();
    const panel = page.locator(".trends-panel[data-family=usage]"), pinned = panel.locator(".trends-point");
    await expect(pinned).toContainText("No token count available");
    await pinned.getByRole("button", { name: "View 1 call", exact: true }).click();
    const sheet = page.getByRole("dialog").filter({ has: page.locator(".trends-evidence-row") });
    await expect(sheet).toContainText("has no token count");
    const target = sheet.getByRole("link").filter({ hasText: text });
    await expect(target).toHaveCount(1); await target.click();
    const reader = page.locator("[data-reader-section=usage]:visible");
    const noEnd = "The log shows the tool request, but not where the interaction ended.";
    await expect(reader).toContainText(closed ? "Some model calls have no token counts." : noEnd);
    const check = page.locator("#usageCountDialog");
    if (changed) {
        await reader.getByRole("button", { name: "Check this chat log" }).click();
        await expect(check).toContainText("40 tokens across 2 model calls");
        const actions = [];
        page.on("request", r => { const url = new URL(r.url()); if (url.pathname.startsWith("/api/usage-records/")) actions.push(url.pathname.split("/").at(-1)); });
        const peer = await page.context().browser().newPage();
        await peer.route(url => url.origin !== new URL(runtime.url).origin, route => route.abort());
        await peer.goto(runtime.url); await ready(peer); await navigateMain(peer, "settings"); await navigateSettings(peer, "connection");
        await peer.locator("#collectionWindow-control").click(); await peer.getByRole("option", { name: "7 days", exact: true }).click();
        await peer.getByRole("button", { name: "Save preferences", exact: true }).click();
        await expect(peer.locator("#settingsMessage")).toHaveText("Preferences saved.");
        await page.bringToFront();
        await expect(page.locator("#collectionWindow")).toHaveValue("7", { timeout: 15000 });
        await expect(check.getByRole("button", { name: "Save count" })).toBeHidden();
        await expect(check).toContainText("The approved history window changed.");
        await expect(check.getByText("40 tokens across 2 model calls")).toBeHidden();
        await expect(check.locator("#usageCountCalls li")).toHaveCount(0);
        assert.deepEqual(actions, ["cancel"]);
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence, "Reconciliation must not fill a previously blank interaction entirely outside the new window");
    }
    if (older || changed) {
        const open = fs.open, logOpens = [];
        const spy = t.mock.method(fs, "open", (file, ...args) => {
            if (path.basename(String(file)) === "events.jsonl") logOpens.push(file);
            return open(file, ...args);
        });
        syncBuiltinESMExports();
        t.after(() => { spy.mock.restore(); syncBuiltinESMExports(); assert.deepEqual(logOpens, []); });
    }
    if (changed) await check.getByRole("button", { name: "Check again" }).click();
    else await reader.getByRole("button", { name: "Check this chat log" }).click();
    await expect(check).toContainText("No count to save");
    await expect(check).toContainText(older || changed ? "The prompt that started this interaction is outside the approved collection window."
        : closed ? "Some model calls have no recorded token count." : noEnd);
    await expect(check.getByRole("button", { name: "Save count" })).toBeHidden();
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
});

for (const [frontend, matching] of [["react", true], ["bundled", false]]) test(`Check a stopped request when a later prompt has no delivery label (matching next prompt: ${matching})`, async t => {
    const text = "Find the invented shipping delay.", model = "example", now = Date.now() - 15000;
    const prompt = (content, id, delivery) => ({ type: "user.message", data: { content, messageId: id, interactionId: id, delivery } });
    const lookup = (id, inputTokens) => [
        { type: "assistant.message", data: { model, originatingMessageId: id, interactionId: id, apiCallId: id, turnId: id, toolRequests: [{ toolCallId: id }] } },
        { type: "tool.execution_start", data: { toolName: "workiq-fetch", turnId: id, toolCallId: id, arguments: { entityUrls: ["/me/messages"] } } },
        { type: "session.usage_record", data: { usage: { model, apiCallId: id, interactionId: id, inputTokens, outputTokens: 2 } } },
    ];
    const activityEvents = [prompt(text, "shipment", "idle"), ...lookup("shipment", 65), prompt("Open another invented task.", "separate", "queued"),
        prompt("Find the invented invoice.", "invoice"), ...lookup("invoice", 17), { type: "session.shutdown", data: {} }]
        .map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(now + n * 100).toISOString() }));
    const { page, context, runtime, restart } = await setup(t, { frontend, profile: true, legacySource: true, activityEvents,
        beforeStart: async (ctx, id) => {
            const collector = await createCollector(ctx, { timers: false });
            try { await collector.collectNow(); } finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(r => {
                if (r.userPrompt.text !== text) return r;
                const { usageCalls, ...older } = r; assert.deepEqual(usageCalls.map(c => c.apiCallId), ["shipment"]); return older;
            }) }));
            const dir = path.join(ctx.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
            const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
            checkpoint.events = checkpoint.events.filter(e => e.id !== activityEvents[3].id);
            const next = checkpoint.events.find(e => e.id === activityEvents[4].id);
            assert.equal(next.data.wireDelivery, "queued");
            if (!matching) next.data.wireUsageOrigin = checkpoint.events.find(e => e.id === activityEvents[0].id).data.wireUsageOrigin;
            await writeFile(file, JSON.stringify(checkpoint));
        } });
    const before = await loadBoardState(context), sibling = before.evidence.find(r => r.userPrompt.text !== text);
    assert.deepEqual(sibling.usageCalls.map(c => c.apiCallId), ["invoice"]);
    const open = async () => {
        await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
        await openTokens(page, text);
    };
    const check = page.getByRole("button", { name: "Check this chat log" });
    const peer = await page.context().browser().newPage(), attempts = [];
    await peer.route(url => url.origin !== new URL(runtime.url).origin, route => route.abort());
    await peer.goto(runtime.url); await ready(peer); await navigateMain(peer, "settings"); await navigateSettings(peer, "connection");
    const pause = peer.locator("#pauseCollection"), reader = page.locator("[data-reader-section=usage]");
    page.on("request", r => { if (new URL(r.url()).pathname.startsWith("/api/usage-records/")) attempts.push(r.url()); });
    if (!matching) { await open(); await check.focus(); }
    await pause.click(); await expect(peer.locator("#settingsMessage")).toHaveText("Collection paused.");
    if (matching) await open();
    await page.bringToFront(); await expect(page.locator("#pauseCollection")).not.toBeChecked({ timeout: 15000 });
    await expect(reader).toContainText("Chat log checks are paused."); await expect(check).toBeHidden();
    if (!matching) await expect(reader.locator("h2")).toBeFocused();
    await pause.click(); await expect(peer.locator("#settingsMessage")).toHaveText("Collection resumed."); await page.bringToFront();
    await expect(page.locator("#pauseCollection")).toBeChecked({ timeout: 15000 });
    await expect(check).toBeVisible(); await expect(reader).not.toContainText("Chat log checks are paused.");
    assert.deepEqual(attempts, [], "Neither Pause nor Resume starts a check or Save");
    await check.click();
    const dialog = page.locator("#usageCountDialog"), save = dialog.getByRole("button", { name: "Save count", exact: true });
    if (!matching) {
        await expect(dialog).toContainText("No count to save"); await expect(save).toBeHidden();
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence); return;
    }
    await expect(dialog).toContainText("67 tokens across 1 model call"); await save.click(); await expect(dialog).toContainText("Token count saved");
    await page.goto("about:blank"); await restart(); await open();
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(67);
    await expect(page.locator("[data-reader-section=usage] .usage-scope")).toContainText(/Across 1 model request(?!s)/);
    assert.deepEqual((await loadBoardState(context)).evidence.find(r => r.scenarioId === sibling.scenarioId), sibling);
});

for (const kind of ["matching", "different saved reply", "different recorded model", "additional request in sparse history", "conflicting saved copy", "unfinished saved reading"]) test(`Check the last answered turn without a separate completion receipt (${kind})`, { timeout: 30000 }, async t => {
    const text = "Find the invented shipping manifest.", model = "example", interactionId = "shipping-run", messageId = "shipping-prompt";
    const reply = (apiCallId, turnId, data) => ({ type: "assistant.message", data: { apiCallId, turnId, model, interactionId, originatingMessageId: messageId, ...data } });
    const receipt = (apiCallId, inputTokens) => ({ type: "session.usage_record", data: { usage: { model, interactionId, apiCallId, inputTokens, outputTokens: 2 } } });
    const activityEvents = [{ type: "user.message", data: { content: text, messageId, interactionId, delivery: "idle" } },
        reply("lookup", "tool-turn", { toolRequests: [{ toolCallId: "fetch" }] }),
        { type: "tool.execution_start", data: { toolCallId: "fetch", turnId: "tool-turn", toolName: "workiq-fetch", arguments: {} } },
        { type: "tool.execution_complete", data: { toolCallId: "fetch", success: true } }, receipt("lookup", 73),
        { type: "assistant.turn_start", data: { turnId: "answer-turn" } },
        reply("answer", "answer-turn", { phase: "final_answer", content: "The manifest is ready.", toolRequests: [] }), receipt("answer", 18),
        { type: "assistant.turn_end", data: { turnId: "answer-turn" } }]
        .map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(Date.now() - 15000 + n * 100).toISOString() }));
    if (kind === "matching") activityEvents.unshift(...[
        { type: "user.message", data: { content: "Open the separate invented note.", messageId: "older-prompt", interactionId: "older-run", delivery: "idle" } },
        { type: "tool.execution_start", data: { toolCallId: "older-fetch", toolName: "workiq-fetch", arguments: {} } },
    ].map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(Date.parse(activityEvents[0].timestamp) - 2000 + n * 100).toISOString() })));
    const { page, context, runtime, restart, sessionId, sessionRoot } = await setup(t, { frontend: "react", profile: true, legacySource: true, activityEvents,
        beforeStart: async (ctx, id) => {
            const collector = await createCollector(ctx, { timers: false });
            try {
                if (kind === "matching") {
                    const { appDbPath, sessionRoot } = (await collector.status()).config;
                    await collector.configure({ approved: true, enabled: true, appDbPath, sessionRoot, windowDays: 30, pollSeconds: 5, usageRecords: true });
                }
                await collector.collectNow();
            } finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.flatMap(r => {
                if (r.userPrompt.text !== text) return [r];
                const { usageCalls, ...record } = r; assert.equal(usageCalls.length, 2); assert.equal(record.responseTiming.status, "measured");
                if (kind === "conflicting saved copy") return [record, { ...structuredClone(record), scenarioId: "a-shipping-copy",
                    responseTiming: { ...record.responseTiming, completionEventId: "different-close" } }];
                return kind === "matching" ? [{ ...structuredClone(record), scenarioId: "a-shipping-copy" }, record] : [record];
            }) }));
            const dir = path.join(ctx.dataDir, "collector"), index = JSON.parse(await readFile(path.join(dir, "index.json")));
            const file = path.join(dir, index.fingerprint, id + ".json"), checkpoint = JSON.parse(await readFile(file));
            const first = activityEvents.find(e => e.type === "session.usage_record"), final = activityEvents.find(e => e.data.phase === "final_answer");
            if (kind === "different recorded model") {
                const request = checkpoint.events.find(e => e.id === activityEvents[1].id);
                assert.equal(request.data.wireOriginalModel.model, model);
                request.data.wireOriginalModel.model = "other-recorded-model";
            } else checkpoint.events = checkpoint.events.filter(e => e.id !== first.id);
            if (kind === "different saved reply") checkpoint.events.find(e => e.id === final.id).id = randomUUID();
            if (kind === "additional request in sparse history") {
                const extra = structuredClone(checkpoint.events.find(e => e.id === activityEvents[1].id));
                extra.id = randomUUID(); extra.data.wireOriginalModel.apiCallId = "missing-request";
                extra.data.hasToolRequests = false; extra.data.wireToolRequestIds = [];
                checkpoint.events.splice(checkpoint.events.findIndex(e => e.id === final.id), 0, extra);
                delete checkpoint.events.find(e => e.id === activityEvents[1].id).data.wireOriginalModel;
            }
            if (kind === "unfinished saved reading") {
                checkpoint.cursor = index.sources[id].cursor = { ...checkpoint.cursor, offset: checkpoint.cursor.offset - 1, backlogBytes: 1 };
                await writeFile(path.join(dir, "index.json"), JSON.stringify(index));
            }
            await writeFile(file, JSON.stringify(checkpoint));
        } });
    const open = async () => {
        await navigateMain(page, "analyze"); await openTokens(page, text);
    };
    const reader = page.locator("[data-reader-section=usage]"), dialog = page.locator("#usageCountDialog");
    const before = await loadBoardState(context);
    await page.goto(runtime.url); await ready(page);
    if (kind === "matching") {
        await assert.rejects(fs.stat(path.join(path.dirname(sessionRoot), "session-store.db")), { code: "ENOENT" });
        await navigateMain(page, "settings"); await navigateSettings(page, "connection");
        await page.locator("#countUsageRecords").click();
        await expect(dialog.getByRole("heading", { name: "No counts from the token records file" })).toBeVisible();
        const reasons = dialog.locator("#usageCountReasons");
        await expect(reasons).toContainText("Check this chat log · 1");
        await expect(reasons).toContainText("No records for this chat in Copilot's separate token file · 1");
        await expect(dialog.getByRole("button", { name: "Count 1 interaction" })).toBeHidden();
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
    }
    await open(); await reader.getByRole("button", { name: "Check this chat log" }).click();
    if (kind !== "matching") {
        await expect(dialog).toContainText("No count to save"); await expect(dialog.getByRole("button", { name: "Save count" })).toBeHidden();
        if (kind === "additional request in sparse history") await expect(dialog).toContainText("another model request");
        if (kind === "different recorded model") await expect(dialog).toContainText("different models");
        if (kind === "conflicting saved copy") await expect(dialog).toContainText("Saved copies of this interaction don't agree");
        if (kind === "unfinished saved reading") await expect(dialog).toContainText("WIRE is still reading this chat, so the log wasn't opened.");
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence); return;
    }
    await expect(dialog).toContainText("95 tokens across 2 model calls");
    await dialog.getByRole("button", { name: "Save count", exact: true }).click(); await expect(dialog).toContainText("Token count saved");
    await page.goto("about:blank"); await restart(); await page.goto(runtime.url); await ready(page); await open();
    await expect.poll(() => tokenPairTotal(reader.locator(".usage-headline"))).toBe(95);
    await expect(reader.locator(".usage-scope")).toContainText("Across 2 model requests");
    const saved = await loadBoardState(context);
    const changed = saved.evidence.filter(r => r.usageCalls?.length);
    assert.deepEqual(changed.map(r => r.scenarioId), ["a-shipping-copy"], "One-chat Save changes only the opened copy");
    for (const prior of before.evidence) {
        const after = saved.evidence.find(r => r.scenarioId === prior.scenarioId);
        if (after === changed[0]) assert.deepEqual(after.toolCalls, prior.toolCalls);
        else assert.deepEqual(after, prior);
    }
    await page.locator("#closeContextSidebar").click();
    await appendFile(path.join(sessionRoot, sessionId, "events.jsonl"), JSON.stringify({ id: randomUUID(), type: "assistant.turn_start",
        timestamp: new Date().toISOString(), data: { turnId: "resumed" } }) + "\n");
    const snapshot = page.waitForResponse(r => new URL(r.url()).pathname === "/api/snapshot" && r.ok());
    await page.locator("#analyzeRefresh").click(); await (await snapshot).finished(); await ready(page); await open();
    await expect(reader).toContainText("New activity no longer matches the count verified from this chat log.");
});

test("after sign-out a lost chat Save stays receipt-only even while browser storage is unreadable", { timeout: 45000 }, async t => {
    const text = "Find the invented shipping receipt.", other = "Read the other invented receipt.";
    const activityEvents = [text, other].flatMap((content, i) => {
        const model = "example", turnId = `turn-${i}`, interactionId = `run-${i}`, messageId = `message-${i}`, toolCallId = `fetch-${i}`;
        const reply = (apiCallId, data) => ({ type: "assistant.message", data: { apiCallId, model, turnId, interactionId, originatingMessageId: messageId, ...data } });
        const receipt = apiCallId => ({ type: "session.usage_record", data: { usage: { model, interactionId, apiCallId, inputTokens: 25 + i, outputTokens: 3 } } });
        return [{ type: "user.message", data: { content, messageId, interactionId, delivery: "idle" } },
            reply(`lookup-${i}`, { toolRequests: [{ toolCallId }] }), { type: "tool.execution_start", data: { toolCallId, turnId, toolName: "workiq-fetch", arguments: {} } },
            { type: "tool.execution_complete", data: { toolCallId, success: true } }, receipt(`lookup-${i}`),
            reply(`answer-${i}`, { phase: "final_answer", toolRequests: [] }), receipt(`answer-${i}`), { type: "assistant.turn_end", data: { turnId } }];
    }).map((e, n) => ({ ...e, timestamp: new Date(Date.now() - 15000 + n * 100).toISOString() }));
    const { page, context, runtime } = await setup(t, { frontend: "react", profile: true, legacySource: true, activityEvents,
        beforeStart: async ctx => {
            const collector = await createCollector(ctx, { timers: false });
            try { await collector.collectNow(); } finally { await collector.close(); }
            await replaceEvidence(ctx, records => ({ records: records.map(({ usageCalls, ...record }) => { assert.equal(usageCalls.length, 2); return record; }) }));
        } });
    const peer = await page.context().browser().newPage();
    await peer.route(url => url.origin !== new URL(runtime.url).origin, route => route.abort());
    const gate = async label => {
        const trigger = peer.locator("#wireAccountTrigger"), control = peer.locator("#wireAccountGate");
        if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.click();
        await expect(control).toHaveText(label); await control.click();
        if (label === "Sign out") await peer.locator("#wireAccountSignOutConfirm").click();
    };
    const open = async needle => {
        await navigateMain(page, "analyze");
        await openTokens(page, needle);
    };
    const actions = [], countDialog = page.locator("#usageCountDialog");
    page.on("request", r => { const url = new URL(r.url()); if (url.pathname.startsWith("/api/usage-records/")) actions.push(url.pathname.split("/").at(-1)); });
    await page.goto(runtime.url); await ready(page); await peer.goto(runtime.url); await ready(peer);
    await open(text); await page.getByRole("button", { name: "Check this chat log" }).click();
    await expect(countDialog).toContainText("56 tokens across 2 model calls");
    const committed = Promise.withResolvers(), release = Promise.withResolvers(), delivered = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route("**/api/usage-records/confirm", async route => {
        const result = await route.fetch(); committed.resolve(await result.json());
        await release.promise; await route.fulfill({ response: result }); delivered.resolve();
    }, { times: 1 });
    await countDialog.getByRole("button", { name: "Save count", exact: true }).click();
    const saved = await committed.promise;
    assert.equal(saved.phase, "complete"); await gate("Sign out");
    await expect(page.locator("#accessShell")).toBeVisible(); await expect(countDialog).toBeHidden();
    release.resolve(); await delivered.promise;
    await page.evaluate(() => {
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
            if (key === "workiq-evidence.chat-log-count-operation") throw Error("Invented temporary storage failure");
            return get.call(this, key);
        };
        window.restoreCountStorage = () => { Storage.prototype.getItem = get; };
    });
    await gate("Sign in to WIRE"); await expect(page.locator("#accessShell")).toBeHidden();
    await page.locator("#closeContextSidebar").click(); await ready(page); await open(other);
    await page.getByRole("button", { name: /^Check (count receipt|this chat log)$/ }).click();
    assert.deepEqual(actions, ["preview", "confirm"], "Unreadable receipt storage must not start a fresh check for the other interaction");
    await expect(countDialog).toContainText("can't read the saved count receipt");
    await expect(countDialog.getByRole("button", {name:"Save count"})).toBeHidden();
    assert.deepEqual(actions, ["preview", "confirm"]);
    await page.evaluate(() => window.restoreCountStorage());
    await page.route("**/api/usage-records/status", async route => {
        const result = await route.fetch();
        await route.fulfill({ response: result, json: { ...await result.json(), counts: null } });
    }, { times: 1 });
    await countDialog.getByRole("button", { name: "Check result" }).click();
    await expect(countDialog).toContainText("Couldn't read the result");
    const receiptId = await page.evaluate(() => JSON.parse(sessionStorage.getItem("workiq-evidence.chat-log-count-operation"))?.operationId);
    assert.equal(receiptId, saved.operationId);
    await countDialog.getByRole("button", { name: "Check result" }).click();
    await expect(countDialog).toContainText("The earlier save completed");
    assert.deepEqual(actions, ["preview", "confirm", "status", "status"]);
    const state = await loadBoardState(context);
    assert.deepEqual(Object.keys(state.usageRecordCounts.operations), [saved.operationId]);
    assert.equal(state.evidence.find(r => r.userPrompt.text === other).usageCalls?.length ?? 0, 0);
});

test("enforced React activity caps the home preview while keeping the full request, exact return and scoped report selection", { timeout: 90000 }, async t => {
    const prompt = "Compare the room booking with the invitation for the Willow workshop.\n\n> Monday: library\n> Wednesday: west stairs\n\nKeep both original dates. Do not send an invitation.";
    const longPath = "/me/drive/root:/Workshop materials/Willow session/Facilitator seating and accessibility instructions.docx:/content";
    const start = (id, tool, args) => ({ type: "tool.execution_start", data: { toolCallId: id, toolName: tool, arguments: args } });
    const end = (id, success, result) => ({ type: "tool.execution_complete", data: { toolCallId: id, success,
        ...(success ? { result } : { error: { code: "ToolUnavailable", message: "Synthetic tool unavailable." } }) } });
    const now = Date.now() - 60000;
    const activityEvents = [
        { type: "user.message", data: { content: prompt } },
        start("read", "workiq-fetch", { entityUrls: ["/me/messages"] }),
        end("read", true, { structuredContent: { results: [{ statusCode: 200, path: "/me/calendarView" },
            { statusCode: 403, errorCode: "AccessDenied" }] } }),
        start("lookup", "workiq-retrieve", { query: "Willow handover" }), end("lookup", false),
        start("document", "workiq-fetch", { entityUrls: [longPath] }), end("document", true, { structuredContent: { results: [{ statusCode: 200 }] } }),
        start("assistance", "workiq-ask", { question: "Compare the two notes." }), end("assistance", true, {}),
        { type: "assistant.message", data: { content: "The two sources name different rooms." } },
        { type: "user.message", data: { content: "When does the workshop start?" } },
        start("time", "workiq-fetch", { entityUrls: ["/me/calendarView"] }), end("time", true, {}),
    ].map((event, i) => ({ ...event, timestamp: new Date(now + i * 1000).toISOString() }));
    const { page, runtime, mutations } = await setup(t, { frontend: "react", activityEvents });
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: {
        async writeText(value) { window.fixturePromptCopy = value; },
    } }));
    await page.goto(runtime.url); await ready(page);
    await expect(page.locator("#welcomeReviewSource")).toBeVisible();
    await page.locator("#welcomeReviewSource").click(); await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source connected. Token records are off because WIRE couldn't identify the Copilot account.");
    await navigateMain(page, "analyze"); await ready(page);
    assert.equal(mutations.filter(m => m.path === "/api/collection/configure").length, 1);
    await expect(page.locator("#activityList .request-row")).toHaveCount(2);
    const card = page.locator("#activityList .read-in-place").filter({ hasText: "Keep both original dates." });
    await expect(card.locator(".card-quotation")).toHaveCount(0);
    await expect(page.locator("#activityView").getByText("Scope details", { exact: true })).toHaveCount(0);
    await expect(page.locator("#activityListSummary")).toContainText("2 interactions");
    // The row says how many calls failed; its one link opens the reader on the failed call, where tools, operations and returned entries are read.
    await expect(card.locator(".card-glance-outcome .card-outcome")).toHaveText(/^1 of \d+ tool calls failed/);
    const fail = card.getByRole("link", { name: /^Open interaction: .*\. Opens on its failed call$/ });
    await expect(fail).toHaveCount(1);
    const calls = page.locator('#requestContent [data-reader-section="activity"] .reader-call-row');
    for (const [theme, width, scale] of [["light", 1440, 1], ["dark", 390, 1], ["light", 390, 2], ["light", 1024, 2]]) {
        await page.setViewportSize({ width, height: 1000 }); await chooseTheme(page, theme);
        await page.evaluate(n => { document.documentElement.style.fontSize = n * 100 + "%"; }, scale);
        await card.scrollIntoViewIfNeeded(); await capture(page, `bound-cards-${theme}-${width}`);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await fail.focus(); await page.keyboard.press("Enter");
        await expect(calls.first()).toContainText(/workiq-/);
        await expect(page.locator('#requestContent [data-tool-call-id="assistance"]').getByText("Asked Copilot", { exact: true })).toBeVisible();
        const exact = page.locator('#requestContent [data-tool-call-id="read"] .api-result-entry').filter({ hasText: "HTTP 403" });
        await expect(exact).toHaveCount(1); await exact.scrollIntoViewIfNeeded();
        await expect(exact).toContainText("403");
        const batchHelp = exact.getByRole("button", { name: "About batch target" });
        const known = page.locator('#requestContent [data-tool-call-id="read"] .api-result-entry').first();
        await expect(known).toContainText("Calendar");
        await expect(known).toContainText("/me/calendarView");
        await expect(batchHelp).toBeVisible();
        // Keyboard focus inside the entry shows which call it belongs to, as the card's entry link once did.
        await batchHelp.focus(); await expect(exact.locator(".returned-call-parent")).toBeVisible();
        const box = await exact.evaluate(entry => {
            const outer = entry.getBoundingClientRect(), fact = entry.querySelector(".returned-target-help"), text = fact.firstElementChild;
            const first = entry.querySelector(".returned-call-parent").getBoundingClientRect(), help = fact.querySelector("button").getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(fact.querySelector(".metadata-tail-text"));
            return { inset: first.left - outer.left, end: outer.right-help.right, hit: help.height,
                leading: parseFloat(getComputedStyle(text).lineHeight) / parseFloat(getComputedStyle(text).fontSize),
                fits: range.getBoundingClientRect().right <= help.left };
        });
        assert.ok(box.inset >= 10 && box.end >= 10 && box.hit >= 44 && box.leading <= 1.65 && box.fits, JSON.stringify(box));
        await expect(calls).toHaveCount(4);
        await capture(page, `bound-reader-${theme}-${width}`);
        await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity));
        await batchHelp.focus(); await page.keyboard.press("Enter");
        await expect(page.getByRole("tooltip")).toContainText("position does not identify");
        if (width === 390 && scale === 2) await capture(page, "bound-returned-target-help-enlarged");
        await page.keyboard.press("Escape");
        const documentCall = page.locator('#requestContent [data-tool-call-id="document"]');
        await documentCall.locator(".reader-returned-facts > summary").click();
        await expect(documentCall.locator(".api-path-value")).toContainText("Willow session");
        await expect(documentCall.locator(".path-attribution").last()).toHaveText("Call target; no separate path returned.");
        await documentCall.locator(".api-path-value").scrollIntoViewIfNeeded();
        assert(await documentCall.locator(".api-result-entry").evaluate(n => n.scrollWidth <= n.clientWidth + 1));
        await capture(page, `bound-known-${theme}-${width}`);
        await page.locator("#closeContextSidebar").click(); await expect(fail).toBeFocused();
    }
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => document.documentElement.style.fontSize = "");
    await fail.press("Enter"); await expect(page.locator(".reader-call-row:focus")).toContainText("workiq-retrieve");
    await page.locator(".reader-section-jumps").getByRole("button", { name: "Prompt" }).click();
    const reading = page.locator("#selectedContext .full-text-content");
    const paragraphs = ["Compare the room booking with the invitation for the Willow workshop.",
        "Monday: library Wednesday: west stairs", "Keep both original dates. Do not send an invitation."];
    await expect(reading.locator("p")).toHaveText(paragraphs, { useInnerText: true });
    await page.getByRole("button", { name: "Copy prompt", exact: true }).click();
    assert.equal(await page.evaluate(() => window.fixturePromptCopy), prompt);
    await page.locator("#closeContextSidebar").click(); await expect(fail).toBeFocused();
    await page.locator("#wireSearch").click();
    await page.locator("#wireSearch").fill("both original dates");
    await page.locator(".wire-search-hit").filter({ hasText: "both original dates" }).first().click();
    await expect(reading.locator("p")).toHaveText(paragraphs, { useInnerText: true });
    await page.locator("#closeContextSidebar").click(); await expect(page.locator("#wireSearch")).toHaveValue("both original dates");
    await page.keyboard.press("Escape");
    await navigateMain(page, "reports");
    await prepareLandingReport(page, "all");
    await clickReportOption(page, "Change what's included");
    await page.getByRole("button", { name: "Change activity selection", exact: true }).click();
    const picker = page.locator("#reportActivityOptions .read-in-place").filter({ hasText: "Keep both original dates" });
    await expect(picker.locator(".card-identities")).toContainText("Mail");
    await expect(picker.locator(".card-identities")).not.toContainText("Calendar");
    await expect(picker.locator(".request-card-prompt")).toHaveText(paragraphs.join(" "), { useInnerText: true });
    const selected = await picker.locator("input[type=checkbox]").isChecked();
    await capture(page, "bound-picker");
    await picker.locator(".request-card-open").click(); await expect(reading.locator("p")).toHaveText(paragraphs, { useInnerText: true });
    await page.getByRole("button", { name: /Back to (activity|report setup)/ }).click();
    await clickReportOption(page, "Change what's included");
    await page.getByRole("button", { name: "Change activity selection", exact: true }).click();
    assert.equal(await picker.locator("input[type=checkbox]").isChecked(), selected);
    await page.evaluate(() => {
        const row = document.querySelector("#reportActivityOptions .read-in-place");
        window.heldCard = [document.createTreeWalker(row.querySelector(".request-card-open"), NodeFilter.SHOW_TEXT).nextNode(),
            row.querySelector(".request-card-open").getAttributeNode("href")];
    });
    await page.locator("#reportActivityOptions").getByRole("button", { name: "Close", exact: true }).click();
    await navigateMain(page, "analyze");
    await expect(page.locator("#activityView details#coverage")).toHaveCount(0);
    await navigateMain(page, "settings");
    await navigateSettings(page, "connection");
    await page.getByRole("link", { name: "Collection status", exact: true }).click(); await ready(page);
    await expect(page.locator("#collectionEvidenceDetails")).toContainText("Evidence scope");
    await expect(page.locator("#coverageBody")).toContainText("2 interactions");
    await page.locator("#wireAccountTrigger").click(); await page.locator("#wireAccountGate").click();
    await page.locator("#wireAccountSignOutConfirm").click();
    await expect(page.locator("#accessShell")).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.heldCard.map(n => n.nodeValue)), ["", ""]);
});

test("fresh enforced entry dismisses once and reaches real retained activity through the existing source approval", { timeout: 60000 }, async t => {
    const { page, runtime, context, mutations } = await setup(t, { frontend: "react" });
    await page.goto(runtime.url); await ready(page);
    const welcome = page.getByRole("dialog", { name: "Welcome to WIRE" });
    const review = welcome.getByRole("button", { name: "Review and connect" });
    await expect(welcome.getByRole("heading", { name: "Welcome to WIRE" })).toBeFocused();
    await expect(page.locator("#firstConnectionWelcomeDescription")).toHaveText("Connect your Copilot history");
    await expect(review).toHaveCSS("outline-style", "none");
    await expect(page.locator("#homeView")).toBeHidden();
    assert.equal((await runtime.collector.status()).config, null);
    assert.equal(mutations.length, 0);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator("#firstConnectionWelcomeDescription").evaluate(node => {
        const range = document.createRange(); range.selectNodeContents(node);
        return [...range.getClientRects()].filter(rect => rect.width).length;
    }), 1, "The welcome's first step fits one desktop line without clipping or smaller type.");
    await capture(page, "welcome-desktop");
    await page.keyboard.press("Tab");
    await expect(welcome.getByRole("button", { name: "Close welcome" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(review).toBeFocused();
    assert.deepEqual(await review.evaluate(button => [getComputedStyle(button).outlineStyle,
        getComputedStyle(button, "::before").outlineStyle]), ["none", "solid"],
    "Keyboard focus outlines the painted button rather than its larger hit area.");
    await page.keyboard.press("Escape");
    await expect(page.locator("#firstConnectionReview")).toBeFocused();
    await expect(page.locator("#firstConnectionTitle")).toHaveText("Not connected");
    await page.reload(); await ready(page);
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await page.locator("#firstConnectionReview").click();
    await expect(page.locator("#sourceEditor")).toBeVisible();
    await expect(page.locator("#connectionSourceToggle")).toBeFocused();
    await expect(page.locator("#connectionSourceToggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#sourcePathFields")).toBeVisible();
    await expect(page.locator("#sourceCommitTitle")).toHaveText("What approving allows");
    await expect(page.locator("#approvalScope")).toContainText("Read your Copilot chats");
    // Without invented detection a test finds no Copilot CLI: it never reads this machine's homes or WSL.
    await expect(page.locator("#approvalScope")).not.toContainText("Copilot CLI");
    assert.deepEqual(Object.values((await runtime.collector.status()).sources).filter(source => source.detected).map(source => source.detected.available),
        [false, false]);
    await expect(page.locator("#firstCollectionWait")).toBeVisible();
    assert.equal(mutations.length, 0, "Opening review does not grant source permission.");
    await capture(page, "source-review-desktop", true);
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseTheme(page, "dark");
    await page.evaluate(() => document.documentElement.style.fontSize = "200%");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await capture(page, "source-review-narrow-dark", true);
    await page.evaluate(() => document.documentElement.style.fontSize = "");
    await page.setViewportSize({ width: 1280, height: 900 });
    await chooseTheme(page, "light");
    await page.locator("#cancelSource").click();
    await expect(page.locator("#firstConnectionReview")).toBeFocused();
    await page.locator("#firstConnectionReview").click();
    await expect(page.locator("#connectionSourceToggle")).toBeFocused();
    await expect(page.locator("#sourceDatabase")).toBeEditable();
    const release = Promise.withResolvers(), dispatched = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route("**/api/collection/configure", async route => { dispatched.resolve(); await release.promise; await route.continue(); });
    await page.locator("#connectCollection").click();
    await dispatched.promise;
    await expect(page.locator("#sourceChangeImpact")).toHaveText("Checking the source and starting collection...");
    assert.equal((await runtime.collector.status()).config, null);
    release.resolve();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    // Token records were left on, but this invented app reports no identifiable account: the source connects and they stay off.
    await expect(page.locator("#settingsMessage")).toHaveText("Source connected. Token records are off because WIRE couldn't identify the Copilot account.");
    assert.equal(mutations.filter(row => row.path === "/api/collection/configure").length, 1);
    assert.equal(mutations.find(row => row.path === "/api/collection/configure").body.usageRecords, true);
    const stored = await loadBoardState(context), status = await runtime.collector.status();
    assert.equal(status.config.usageRecords, false);
    assert.equal(Object.hasOwn(status.config, "usageRecordsGrant"), false, "No token grant is stored without an identified account");
    assert.equal(status.usageRecords, "off");
    assert.ok(stored.evidence.length > 0, "The ordinary approved source writer committed activity.");
    assert.equal(status.config.windowDays, 30);
    assert.equal(status.config.pollSeconds, 5);
    assert.equal(buildAssessmentModel(stored).consent.state, "off");
    await page.locator("#firstCollectionActivity").click(); await ready(page);
    await expect(page.locator("#firstConnection")).toBeHidden();
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#activityList")).toContainText("Find the Cedar planning notes.");
    await capture(page, "first-activity");
    await page.reload(); await ready(page);
    await navigateMain(page, "settings");
    await navigateSettings(page, "connection");
    await expect(page.getByRole("switch", { name: "Token records", exact: true })).not.toBeChecked();
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Off");
    await page.locator("#pauseCollection").click();
    await expect(page.locator("#settingsMessage")).toContainText("paused");
    await navigateMain(page, "analyze"); await ready(page);
    await page.reload(); await ready(page);
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#activityList")).toContainText("Find the Cedar planning notes.");
    await page.locator("#wireAccountTrigger").click();
    await page.locator("#wireAccountGate").click();
    await page.locator("#wireAccountSignOutConfirm").click();
    await expect(page.locator("#accessShell")).toBeVisible();
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#firstConnection")).toBeHidden();
});

test("the welcome's second step adds the WIRE agent in place, and closing the welcome is final", { timeout: 60000 }, async t => {
    let added = false, adding = false;
    const copilotAgent = {
        status: async () => ({ available: true, added, adding, places: [{ id: "local", label: "Windows", added }] }),
        add() { adding = true; setTimeout(() => { adding = false; added = true; }, 400); return { adding: true }; },
    };
    const { page, runtime, mutations } = await setup(t, { copilotAgent });
    await page.goto(runtime.url); await ready(page);
    const welcome = page.getByRole("dialog", { name: "Welcome to WIRE" });
    const step = welcome.locator("#welcomeAgentStep");
    await expect(step).toContainText("Add the WIRE agent to GitHub Copilot");
    await expect(page.locator(".copilot-agent-notice"), "the notice waits while the welcome is open").toHaveCount(0);
    await step.getByRole("button", { name: "Add", exact: true }).click();
    await expect(step.locator(".first-connection-step-done")).toHaveText("Added");
    await expect(welcome.getByRole("button", { name: "Review and connect" }), "connecting history is still offered").toBeVisible();
    await welcome.getByRole("button", { name: "Not now" }).click();
    await page.reload(); await ready(page);
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    assert.equal(mutations.length, 0, "adding the agent doesn't approve or change any source");
});

for (const frontend of ["bundled", "react"]) test(`when Add works on Windows but not in WSL, the welcome's second step says so and retries WSL (${frontend})`, { timeout: 60000 }, async t => {
    const reason = "\"copilot plugin marketplace add likamrat/wire\" failed: /usr/bin/env: ‘node’: No such file or directory";
    let adds = 0, adding = false, windows = false, wsl = false, result = null;
    const copilotAgent = {
        status: async () => ({ available: true, added: windows, adding, places: [{ id: "local", label: "Windows", added: windows }, { id: "wsl:Ubuntu", label: "WSL (Ubuntu)", added: wsl }], ...(result && { result }) }),
        add() {
            const retry = ++adds > 1; adding = true;
            setTimeout(() => {
                adding = false;
                if (retry) { wsl = true; result = { outcomes: [{ id: "wsl:Ubuntu", label: "WSL (Ubuntu)", outcome: "added" }] }; return; }
                windows = true;
                result = { outcomes: [{ id: "local", label: "Windows", outcome: "added" }, { id: "wsl:Ubuntu", label: "WSL (Ubuntu)", outcome: "failed", reason, short: "Node.js wasn't found" }],
                    failed: [`WSL (Ubuntu): ${reason}`], commands: [] };
            }, 400);
            return { adding: true };
        },
    };
    const { page, runtime } = await setup(t, { copilotAgent, frontend });
    await page.goto(runtime.url); await ready(page);
    const step = page.getByRole("dialog", { name: "Welcome to WIRE" }).locator("#welcomeAgentStep");
    await step.getByRole("button", { name: "Add", exact: true }).click();
    await expect(step.locator(".first-connection-step-text")).toHaveText("Added on Windows. Not added in WSL (Ubuntu): Node.js wasn't found.");
    await expect(step.locator(".first-connection-step-mark")).toHaveAttribute("data-tone", "partial");
    await expect(step.locator(".first-connection-step-done"), "no Added while WSL is missing").toHaveCount(0);
    await step.getByRole("button", { name: "Try again in WSL (Ubuntu)" }).click();
    await expect(step.locator(".first-connection-step-done")).toHaveText("Added");
    await expect(step.locator(".first-connection-step-text")).toHaveText("Add the WIRE agent to GitHub Copilot");
    assert.equal(adds, 2);
});

test("a welcome that becomes ready after the user has started doesn't take their focus", { timeout: 30000 }, async t => {
    const { page, runtime, mutations } = await setup(t);
    const release = Promise.withResolvers(), held = Promise.withResolvers();
    t.after(() => release.resolve());
    // A slow machine is still reading the first snapshot while the user starts using the page.
    await page.route("**/api/snapshot", async route => { held.resolve(); await release.promise; await route.continue(); }, { times: 1 });
    await page.goto(runtime.url);
    await held.promise;
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => { document.activeElement.dataset.userFocus = ""; return document.activeElement !== document.body; });
    assert.ok(focused, "The user reached a control");
    release.resolve();
    await ready(page);
    await expect(page.locator("#firstConnectionTitle")).toHaveText("Not connected");
    await expect(page.locator("#firstConnectionReview")).toBeEnabled();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("[data-user-focus]")).toBeFocused();
    // Not a dismissal: a later visit still offers the welcome.
    await page.reload(); await ready(page);
    await expect(page.locator("#firstConnectionWelcome")).toHaveAttribute("open", "");
    assert.equal(mutations.length, 0);
});

test("footer Help opens the one help destination without collecting and returns focus on Back", async t => {
    const { page, runtime, mutations } = await setup(t);
    await page.goto(runtime.url); await ready(page);
    // The welcome opens once the first collection status arrives, which can follow the workspace's ready state; dismiss it only once it is open.
    await expect(page.locator("#firstConnectionWelcome")).toHaveAttribute("open", "");
    await page.keyboard.press("Escape");
    await expect(page.locator("#firstConnectionWelcome")).not.toHaveAttribute("open", "");
    await page.locator("#openEvidenceHelp").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#pageTitle")).toBeFocused();
    await expect(page.locator("#openEvidenceHelp")).toHaveAttribute("aria-current", "page");
    await page.locator('[data-help-topic="counts"]').click();
    await expect(page.locator("#help-counts")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#help-reports")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#firstConnection")).toBeVisible();
    await expect(page.locator("#openEvidenceHelp")).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#navigationToggle").click();
    await page.locator("#navigationDrawer #openEvidenceHelp").click();
    await expect(page.locator("#navigationDrawer")).toBeHidden();
    await expect(page.locator("#pageTitle")).toHaveText("WIRE Help");
    assert.equal(mutations.length, 0);
});

for (const renewal of ["renews", "fails, then renews"]) test(`a Refresh refused because the connection expired says it didn't run, and Refresh works again (connection ${renewal})`, { timeout: 60000 }, async t => {
    const { page, runtime } = await setup(t, { legacySource: true, beforeStart: async ctx => {
        const collector = await createCollector(ctx, { timers: false });
        try { await collector.collectNow(); } finally { await collector.close(); }
    } });
    await page.goto(runtime.url); await ready(page);
    let failSession = renewal !== "renews";
    await page.route("**/api/collection/now", route => route.fulfill({ status: 403,
        json: { code: "session_expired", error: "Local panel connection expired. No action was replayed." } }), { times: 1 });
    await page.route("**/api/session", route => failSession ? route.abort("connectionreset") : route.continue());
    await page.locator("#analyzeRefresh").click();
    if (failSession) {
        await expect(page.locator("#message")).toContainText("Refresh didn't run because the local connection had expired; nothing was repeated.");
        failSession = false;
    }
    await expect(page.locator("#freshAwayNotice")).toContainText("Refresh didn't run. Nothing was repeated.");
    await expect(page.locator("#freshAwayNotice")).not.toContainText("unknown");
    assert.equal(await page.evaluate(() => sessionStorage.getItem("workiq-evidence.source-check.v1")), null);
    const checked = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now" && r.ok());
    await page.locator("#analyzeRefresh").click(); await checked;
    await expect(page.locator("#analyzeRefreshStatus")).toHaveText(/No additional activity in this check/);
});

test("approved empty, pending and failed history stay distinct without replaying collection", { timeout: 45000 }, async t => {
    const { page, runtime, mutations } = await setup(t, { activity: false });
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    await expect(page.locator("#sourceEditor")).toBeVisible();
    await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    await page.locator("#firstCollectionActivity").click(); await ready(page);
    await expect(page.locator("#firstConnectionTitle")).toHaveText("No Work IQ activity found");
    let override = {};
    const alter = status => ({ ...status, ...override,
        ...(override.historyCoverage ? { historyCoverage: { ...status.historyCoverage, ...override.historyCoverage } } : {}) });
    // Keep the real enforced bindings while varying only the invented collector's presentation facts.
    await page.route("**/api/snapshot", async route => {
        const response = await route.fetch(), payload = await response.json();
        const status = alter(payload.collection);
        status.sourceAware = { ...payload.collection.sourceAware, github: {
            ...payload.collection.sourceAware.github, status: alter(payload.collection.sourceAware.github.status),
        } };
        await route.fulfill({ response, json: { ...payload, collection: status } });
    });
    for (const [status, title, copy] of [
        [{ historyCoverage: { pending: 1 } }, "Reading your Copilot history", "The first read may take a few minutes."],
        [{ state: "error", error: "The Copilot history folder could not be opened (EACCES)." }, "Collection cannot check history", "EACCES"],
        [{ historyCoverage: { affected: 1, unavailable: 1, readable: 0 } }, "History is incomplete", "history gaps"],
    ]) {
        override = status;
        await page.reload(); await ready(page);
        await expect(page.locator("#firstConnectionTitle")).toHaveText(title);
        await expect(page.locator("#firstConnectionMessage")).toContainText(copy);
        await expect(page.locator("#homeView")).toBeHidden();
        await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    }
    assert.equal(mutations.filter(row => row.path === "/api/collection/configure").length, 1);
    override = { historyCoverage: { pending: 1 } };
    for (const theme of ["light", "dark"]) {
        await page.reload(); await ready(page); await chooseTheme(page, theme);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.style.fontSize = "200%");
        await capture(page, "waiting-" + theme + "-narrow");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        await expect(page.locator("#firstConnectionStatus")).toBeVisible();
    }
});

test("unknown access, explicit Settings entry and unavailable preference storage do not launch or approve setup", { timeout: 30000 }, async t => {
    const { page, runtime, mutations } = await setup(t, { storageBlocked: true });
    const release = Promise.withResolvers(), started = Promise.withResolvers();
    t.after(() => release.resolve());
    await page.route("**/api/access/watch", async route => { started.resolve(); await release.promise; await route.continue(); });
    await page.goto(runtime.url);
    await started.promise;
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#firstConnection")).toBeHidden();
    release.resolve();
    await ready(page);
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#firstConnectionStorageNotice")).toContainText("could not be read");
    await expect(page.locator("#firstConnectionReview")).toBeEnabled();
    await page.goto(runtime.url + "#settings?section=connection&setting=source"); await ready(page);
    await expect(page.locator("#connectionSourceSummary")).toHaveText("Not connected");
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    assert.equal(mutations.length, 0);
    await page.goto(runtime.url); await ready(page);
    await page.locator("#firstConnectionReview").click();
    await expect(page.locator("#sourceEditor")).toBeVisible();
    assert.equal(mutations.length, 0);
    await page.evaluate(() => {
        window.sourceReviewText = [];
        for (const id of ["sourceUsageRecordsFile"]) {
            const walker = document.createTreeWalker(document.getElementById(id), NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) window.sourceReviewText.push(walker.currentNode);
        }
    });
    assert.equal(await page.evaluate(() => window.sourceReviewText.length), 1, "The source path is painted before access is withdrawn");
    await page.locator("#wireAccountTrigger").click();
    await page.locator("#wireAccountGate").click();
    await page.locator("#wireAccountSignOutConfirm").click();
    await expect(page.locator("#accessShell")).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.sourceReviewText.map(node => node.data)), [""]);
    await expect(page.locator("#sourceDatabase")).toHaveValue("");
});

test("an interrupted first approval stays in Settings for read-current recovery without a second approval", { timeout: 30000 }, async t => {
    const { page, runtime, mutations } = await setup(t);
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    await expect(page.locator("#sourceEditor")).toBeVisible();
    await page.route("**/api/collection/configure", async route => {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        await route.abort("connectionreset");
    });
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toContainText("unconfirmed");
    await expect(page.locator("#firstCollectionWait")).toBeHidden();
    assert.equal((await runtime.collector.status()).config.approved, true);
    await page.locator("#cancelSource").click();
    await expect(page.locator("#settingsView")).toBeVisible();
    await expect(page.locator("#firstConnectionWelcome")).toBeHidden();
    await expect(page.locator("#firstCollectionActivity")).toBeHidden();
    await page.locator("#reloadSettings").click();
    await expect(page.locator("#settingsMessage")).toContainText("earlier change unconfirmed");
    assert.equal(mutations.filter(row => row.path === "/api/collection/configure").length, 1);
});

test("packaged source review keeps pre-write refusal editable; recorder status never offers a blocked write", { timeout: 30000 }, async t => {
    const { page, context, runtime, mutations } = await setup(t, { frontend: "react" });
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    await expect(page.locator("#connectionSourceToggle")).toBeFocused();
    const database = page.locator("#sourceDatabase"), selected = await database.inputValue();
    const missing = path.join(path.dirname(selected), "absent", "data.db");
    await database.fill(missing);
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toContainText("Settings were not saved.");
    await expect(page.locator("#reloadSettings")).toBeHidden();
    await expect(database).toHaveValue(missing);
    assert.equal((await runtime.collector.status()).config, null);
    await assert.rejects(fs.access(path.join(context.dataDir, "collector", "config.json")), { code: "ENOENT" });
    await database.fill(selected);
    await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    assert.equal((await runtime.collector.status()).config.approved, true);
    assert.equal(mutations.filter(row => row.path === "/api/collection/configure").length, 2);
    await page.goto(runtime.url + "#collection-status?setting=network-diagnostic");
    await expect(page.locator("#recorderStatus")).toContainText("cannot start a network test");
    await expect(page.locator("#recordBtn")).toBeHidden();
});

// One invented chat the Copilot app's own records can count: two model rounds, 11,400 tokens in all.
async function tokenRecordChat(t, { repeatedSteering = false, twoRequestsInRound = false } = {}) {
    const text = "Summarize the invented launch notes.", base = Date.now() - 120000;
    const exchange = (prompt, turns, start, callId) => [
        { type: "user.message", data: { content: prompt, delivery: "idle" } },
        { type: "assistant.turn_start", data: { turnId: turns[0] } },
        { type: "assistant.message", data: { turnId: turns[0], toolRequests: [{ toolCallId: callId }] } },
        { type: "tool.execution_start", data: { toolCallId: callId, toolName: "workiq-fetch", arguments: { entityUrls: ["/me/messages"] } } },
        { type: "tool.execution_complete", data: { toolCallId: callId, success: true, result: { content: "INVENTED" } } },
        { type: "assistant.turn_end", data: { turnId: turns[0] } },
        { type: "assistant.turn_start", data: { turnId: turns[1] } },
        { type: "assistant.message", data: { turnId: turns[1], content: "Invented answer", toolRequests: [] } },
        { type: "assistant.turn_end", data: { turnId: turns[1] } },
    ].map((event, n) => ({ ...event, timestamp: new Date(base + start + n * 1000).toISOString() }));
    const activityEvents = exchange(text, ["a", "b"], 0, "indexed-fetch");
    if (twoRequestsInRound) {
        const answer = activityEvents.find(e => e.type === "assistant.message" && e.data.turnId === "b");
        answer.data.apiCallId = "answer-first";
        activityEvents.splice(activityEvents.indexOf(answer) + 1, 0, { ...answer, timestamp: new Date(base + 7500).toISOString(),
            data: { ...answer.data, apiCallId: "answer-second" } });
    }
    if (repeatedSteering) {
        Object.assign(activityEvents[0].data, { messageId: "launch-root", interactionId: "launch-run" });
        activityEvents.splice(6, 0, { type: "user.message", timestamp: new Date(base + 5500).toISOString(),
            data: { content: text, messageId: "launch-followup", interactionId: "launch-run", delivery: "steering" } });
    }
    const fixture = await setup(t, { frontend: "react", activityEvents, profile: true });
    const { page, home, sessionId, sessionRoot } = fixture;
    const indexed = write => { const index = new DatabaseSync(path.join(home, "session-store.db")); try { write(index); } finally { index.close(); } };
    const reply = (events, turn) => new Date(Date.parse(events.find(e => e.data.turnId === turn && e.type === "assistant.message").timestamp) + 4).toISOString();
    const usage = (index, turn, ...row) => index.prepare("INSERT INTO assistant_usage_events (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at) VALUES (?,?,NULL,'gpt-4.1',?,?,?,?,?)").run(sessionId, turn, ...row);
    indexed(index => {
        index.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
            CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT,
                input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);`);
        index.prepare("INSERT INTO turns VALUES (?,0,?,?)").run(sessionId, text, "Invented answer");
        usage(index, 0, 5000, 100, 4000, 500, reply(activityEvents, "a"));
        usage(index, 0, 6000, 300, 5500, 400, reply(activityEvents, "b"));
    });
    const journal = path.join(sessionRoot, sessionId, "events.jsonl");
    const later = async ms => appendFile(journal, JSON.stringify({ id: randomUUID(),
        timestamp: new Date(base + ms).toISOString(), type: "session.info", data: { infoType: "note", message: "invented" } }) + "\n");
    const refresh = async () => {
        await navigateMain(page, "analyze"); await ready(page);
        const collected = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await collected; await ready(page);
    };
    // Refresh, wait for the row, then read the reader's Token usage section that the row opens.
    // A number is the interaction total: the reader's Input + Output must add up to it.
    const tokens = async total => {
        await refresh();
        const reading = await openTokens(page);
        await expect(reading).toBeVisible();
        if (total === "Unavailable") {
            const missing = reading.locator(".problem-message[data-usage-gap]");
            await expect(missing).toContainText("WIRE has no verified token count for this prompt.");
            await expect(missing.getByRole("button", { name: "Check this chat log" })).toBeVisible();
        } else await expect(reading.locator(".usage-lead").first()).toContainText(/^Input: /);
        // The request totals sit in the folded breakdown; open it as a reader would.
        if (await reading.locator("details.usage-details").count()) await reading.locator("details.usage-details > summary").click();
        if (total !== "Unavailable") assert.equal(await tokenPairTotal(reading.locator(".usage-headline")), total);
        const shown = (await reading.innerText()).replace(/\s+/g, " ");
        await page.locator("#closeContextSidebar").click();
        return shown;
    };
    return { ...fixture, text, base, exchange, activityEvents, indexed, reply, usage, journal, later, refresh, tokens };
}

test("Copilot's token records start on for a new source but stay unread until approval; turning them off stops the reads and keeps counted totals", { timeout: 90000 }, async t => {
    const { page, runtime, mutations, home, indexed, usage, reply, later, tokens, activityEvents } = await tokenRecordChat(t);
    const swtch = page.getByRole("switch", { name: "Token records", exact: true }), configures = () => mutations.filter(m => m.path === "/api/collection/configure");
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    // A new source starts with token records on, but nothing is read until first approval is confirmed.
    await expect(swtch).toBeChecked();
    await expect(page.locator("#approvalScope")).toContainText("Read token records · Reads more");
    assert.equal(configures().length, 0, "The default is a draft, not a read");
    await swtch.uncheck();
    await expect(page.locator("#approvalScope")).not.toContainText("token records");
    const recordsFile = path.join(home, "session-store.db");
    await expect(page.locator("#sourceUsageRecordsFile")).toHaveText(recordsFile);
    const help = page.locator("#sourceUsageRecordsHelp");
    await expect(help).toBeVisible();
    await expect(help.getByText("Reading token records uses no tokens and costs nothing.", { exact: true })).toBeVisible();
    await expect(swtch).toHaveAccessibleDescription(/^Reading token records uses no tokens and costs nothing\./);
    await expect(page.locator("#sourceUsageRecordsFacts")).toContainText("match calls but doesn't save them");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await swtch.hover();
        await expect(page.locator("#sourceUsageRecordsRow .switch-track")).toHaveCSS("outline-style", "solid");
        await expect(swtch).not.toBeChecked();
        await capture(page, `token-records-off-${theme}`);
    }
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    assert.equal(configures()[0].body.usageRecords, false, "First approval records the explicit opt-out");
    const unread = await tokens("Unavailable");
    assert.doesNotMatch(unread, /11,400|Counted from/);

    await navigateMain(page, "settings"); await openSourceEditor(page);
    // A saved Off stays Off; the new-source default never re-enables an existing grant.
    await expect(swtch).not.toBeChecked();
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Off");
    const beforeTokenApproval = configures().length;
    await swtch.focus(); await page.keyboard.press("Space");
    await expect(swtch).toBeChecked();
    await expect(page.locator("#approvalScope")).toContainText("Read token records · Reads more");
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Changed");
    await expect(page.locator("#connectCollection")).toHaveText("Approve token records");
    const database = page.locator("#sourceDatabase"), approvedPath = await database.inputValue();
    await database.fill(path.join(home, "other", "data.db"));
    await expect(swtch).not.toBeChecked();
    await expect(page.locator("#sourceUsageRecordsFile")).toHaveText(path.join(home, "other", "session-store.db"));
    await database.fill(approvedPath); await swtch.check();
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme); await page.locator("#sourceSessionsBrowse").focus(); await page.keyboard.press("Tab");
        await expect(swtch).toBeFocused();
        assert.equal(await page.locator("#sourceUsageRecordsRow .switch-track").evaluate(n => getComputedStyle(n).outlineStyle), "solid", "Keyboard focus paints the switch ring");
        await capture(page, `token-records-on-focus-${theme}`);
    }
    assert.equal(configures().length, beforeTokenApproval, "Editing the token grant must not send a configuration change");
    await page.getByRole("button", { name: "Approve token records", exact: true }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records approved.");
    assert.equal(configures().length, beforeTokenApproval + 1);
    assert.equal(configures().at(-1).body.usageRecords, true);
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("On");
    await expect(page.locator("#sourceUsageRecordsFile")).toHaveText(recordsFile);
    await expect(page.locator("#sourceCommit")).toBeHidden();
    // Only the Check this chat log help changes once the records are approved; the chat isn't recounted.
    assert.equal(await tokens("Unavailable"), unread.replace("Reads this chat for", "Reads this chat, and if needed its rows in Copilot's approved token records, for"),
        "A chat WIRE already read is not recounted until it changes");

    await later(20000);
    const counted = await tokens(11400);
    assert.match(counted, /Input tokens 11,000 Output tokens 400 Across 2 model requests/);
    assert.match(counted, /Input: 5,900 tokens this prompt brought into the conversation.* Output: 400 tokens\./);
    assert.match(counted, /counted from the Copilot app's own usage records/);

    await navigateMain(page, "settings"); await openSourceEditor(page);
    await swtch.click(); await expect(swtch).not.toBeChecked();
    await expect(page.locator("#connectCollection")).toHaveText("Stop reading token records");
    await expect(page.locator("#approvalScope")).toContainText("Stop reading token records · Reads less");
    await expect(page.locator("#approvalScope")).toContainText("Counted totals stay.");
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records turned off.");
    assert.equal(configures().at(-1).body.usageRecords, false);
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Off");
    await page.locator("#collectionCadence-control").click();
    await page.getByRole("option", { name: "Every 15 seconds" }).click();
    await page.getByRole("button", { name: "Save preferences", exact: true }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Preferences saved.");
    assert.equal((await runtime.collector.status()).config.usageRecords, false, "Saving another preference preserves the opt-out");
    await page.reload(); await ready(page); await openSourceEditor(page);
    await expect(swtch).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Approve token records", exact: true })).toBeHidden();
    indexed(index => usage(index, 0, 7000, 50, 6000, 0, reply(activityEvents, "b")));
    await later(30000);
    const kept = await tokens(11400);
    assert.equal(kept, counted, "Turning records off neither rereads the changed file nor removes the counted total");
});

test("leaving token records on at first connection binds the grant to the identified account and file", { timeout: 60000 }, async t => {
    const { page, runtime, mutations, home } = await tokenRecordChat(t);
    const swtch = page.getByRole("switch", { name: "Token records", exact: true });
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    await expect(swtch).toBeChecked();
    assert.equal(mutations.length, 0, "The default is a draft, not a read");
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    const status = await runtime.collector.status();
    assert.equal(status.config.usageRecords, true);
    assert.equal(status.config.usageRecordsGrant.file, path.join(home, "session-store.db"));
    assert.match(status.config.usageRecordsGrant.account, /^[0-9a-f]{16,}$/);
    assert.notEqual(status.usageRecords, "off");
    await page.reload(); await ready(page);
    await navigateMain(page, "settings"); await openSourceEditor(page);
    await expect(swtch).toBeChecked();
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("On");
});

test("connected Sources offers both path pickers and reviews a missing token preference without treating it as permission", async t => {
    const { page, runtime, mutations, home } = await setup(t, { frontend: "react", profile: true, legacySource: true });
    await page.goto(runtime.url); await ready(page);
    await navigateMain(page, "settings"); await openSourceEditor(page);
    const records = page.getByRole("switch", { name: "Token records" });
    const approve = page.getByRole("button", { name: "Approve token records", exact: true });
    assert.deepEqual({
        browse: await page.getByRole("button", { name: /^Browse for / }).count(), approve: await approve.isVisible(), switch: await records.isVisible(),
        effective: (await runtime.collector.status()).usageRecords,
    }, { browse: 2, approve: true, switch: false, effective: "off" });
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Off until you approve");
    await expect(page.locator("#sourceUsageRecordsFile")).toHaveText(path.join(home, "session-store.db"));
    assert.equal(mutations.length, 0);
    await page.locator("#collectionCadence-control").click();
    await page.getByRole("option", { name: "Every 15 seconds" }).click();
    await expect(approve).toBeDisabled();
    await page.getByRole("button", { name: "Save preferences", exact: true }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Preferences saved.");
    assert.equal((await runtime.collector.status()).usageRecords, "off");
    assert.equal(Object.hasOwn(mutations.at(-1).body, "usageRecords"), false);
    await page.evaluate(() => scrollTo(0, 0));
    await capture(page, "connected-token-permission", true);
    await approve.click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records approved.");
    assert.equal(mutations.length, 2, "One click must create exactly one approval after the earlier schedule save");
    const grant = (await runtime.collector.status()).config.usageRecordsGrant;
    assert.equal(grant.file, path.join(home, "session-store.db"));
    assert.match(grant.account, /^[0-9a-f]{16,}$/);
    await page.reload(); await ready(page); await openSourceEditor(page);
    await expect(records).toBeChecked();
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("On");
    await expect(approve).toBeHidden();
    await capture(page, "connected-token-approved", true);
});

test("a connected user can keep token records off after a refused one-time approval", async t => {
    const { page, runtime } = await setup(t, { frontend: "react", legacySource: true });
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "settings"); await openSourceEditor(page);
    await page.getByRole("button", { name: "Approve token records" }).click();
    await expect(page.locator("#settingsMessage")).toContainText("can't identify the Copilot account");
    assert.equal((await runtime.collector.status()).usageRecords, "off");
    await page.getByRole("button", { name: "Keep off" }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records will stay off.");
    await page.reload(); await ready(page); await openSourceEditor(page);
    await expect(page.getByRole("switch", { name: "Token records" })).not.toBeChecked();
    await expect(page.locator("#sourceUsageRecordsState")).toHaveText("Off");
    await expect(page.getByRole("button", { name: "Keep off" })).toBeHidden();
    const { config } = await runtime.collector.status();
    assert.equal(config.usageRecords, false);
    assert.equal(Object.hasOwn(config, "usageRecordsGrant"), false);
});

test("Browse selects exact source paths, Cancel leaves the draft alone and only source review saves them", { timeout: 120000 }, async t => {
    const { page, runtime, mutations, home } = await setup(t, { frontend: "react", profile: true, legacySource: true });
    const other = path.join(path.dirname(home), "Invented Caf\u00e9 source");
    await mkdir(other);
    const alternate = await createProfileSource(other);
    alternate.db.close();
    const selected = [null, alternate.appDbPath, alternate.sessionRoot];
    const native = process.env.WIRE_NATIVE_SOURCE_PICKER === "1";
    let picks = 0;
    if (!native) await page.route("**/api/collection/pick-path", async route => {
        const response = await route.fetch({ url: new URL("/api/collection/status", runtime.url).href, postData: {} });
        await route.fulfill({ response, json: { path: selected[picks++] } });
    });
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "settings"); await openSourceEditor(page);
    const choose = async (field, name, result) => {
        const button = page.getByRole("button", { name: `Browse for ${name}` });
        const reply = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/pick-path", { timeout: 35000 });
        // For an attended native run, use only these disposable targets in the system chooser.
        if (native) console.log("Native source picker:", JSON.stringify(result));
        await button.focus(); await page.keyboard.press("Enter");
        assert.equal((await reply).status(), 200);
        await expect(button).toBeFocused();
        if (result) await expect(page.locator(field)).toHaveValue(result);
    };
    await choose("#sourceDatabase", "metadata database", null);
    await expect(page.locator("#sourceDatabase")).toHaveValue(path.join(home, "data.db"));
    await expect(page.locator("#sourceCommit")).toBeHidden();
    await choose("#sourceDatabase", "metadata database", selected[1]);
    await choose("#sourceSessions", "chat history folder", selected[2]);
    await expect(page.locator("#approvalScope")).toContainText(selected[2]);
    assert.equal(mutations.length, 0);
    assert.equal((await runtime.collector.status()).config.appDbPath, path.join(home, "data.db"));
    await page.getByRole("button", { name: "Approve and switch source" }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    const { config } = await runtime.collector.status();
    assert.deepEqual([config.appDbPath, config.sessionRoot], selected.slice(1));
    assert.equal(Object.hasOwn(config, "usageRecords"), false, "Browsing and approving new paths never chooses a token preference");
    assert.equal((await runtime.collector.status()).usageRecords, "off");
    assert.equal(mutations.length, 1);
});

test("Call details attributes model usage only to tools the model could have started", async t => {
    const text = "Retrieve the invented project files.", other = "Read the invented delivery note.", model = "example", interactionId = "project-run";
    const chat = randomUUID(), operation = "q7/a+v4=", accounting = "m3/d+z8=";
    const event = (type, data) => ({ type, data });
    const tool = (id, turnId, totalTokens) => [
        event("tool.execution_start", { toolName: "workiq-fetch", turnId, toolCallId: id, arguments: {} }),
        event("tool.execution_complete", { success: true, turnId, toolCallId: id, toolUsage: {
            requestId: id === "same-turn" ? operation : `${id}-service`, model: "tool-service", totalTokens,
            ...(id === "same-turn" ? { accounting: { usageId: accounting, sourceSessionId: chat, sequence: 17 } } : {}),
        } }),
    ];
    const receipt = (apiCallId, inputTokens, run = interactionId) => event("session.usage_record", { usage: { model, interactionId: run, apiCallId, inputTokens, outputTokens: 1 } });
    const events = [event("user.message", { content: text, messageId: "project-prompt", interactionId, delivery: "idle" }),
        ...tool("earlier", "fetch-turn", 3),
        event("assistant.message", { interactionId, apiCallId: "lookup", model, turnId: "fetch-turn",
            toolRequests: ["earlier", "same-turn", "other-turn"].map(toolCallId => ({ toolCallId })) }),
        ...tool("same-turn", "fetch-turn", 5), ...tool("other-turn", "separate-turn", 7), receipt("lookup", 39),
        event("assistant.message", { interactionId, apiCallId: "answer", model, turnId: "answer-turn", phase: "final_answer", content: "The files are ready." }),
        receipt("answer", 7), event("assistant.turn_end", { turnId: "answer-turn" }),
        event("user.message", { content: other, messageId: "delivery-prompt", interactionId: "delivery-run", delivery: "idle" }),
        ...tool("delivery", "delivery-turn", 9),
        event("assistant.message", { interactionId: "delivery-run", apiCallId: "late", model, turnId: "delivery-turn", toolRequests: [{ toolCallId: "delivery" }] }),
        receipt("late", 30, "delivery-run"), event("session.shutdown", {})]
        .map((e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(Date.now() - 15000 + n * 100).toISOString() }));
    const { page, context, runtime } = await setup(t, { id: chat, frontend: "react", profile: true, legacySource: true, activityEvents: events,
        beforeStart: async ctx => {
            const collector = await createCollector(ctx, { timers: false });
            try { await collector.collectNow(); } finally { await collector.close(); }
        } });
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
    await openTokens(page, text);
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(48);
    await expect(page.locator("[data-reader-section=usage] .usage-scope")).toContainText("Across 2 model requests");
    for (const [id, service] of [["earlier", 3], ["same-turn", 5], ["other-turn", 7]]) {
        const row = page.locator(`.reader-call-row[data-tool-call-id="${id}"]`);
        const closed = row.locator('.reader-call-toggle[aria-expanded="false"]');
        if (await closed.count()) await closed.click();
        await expect(row.locator(".technical-detail")).toContainText(`${service} tokens`);
        if (id === "same-turn") await expect(row.locator("dd").filter({ hasText: "included in the interaction total" })).toHaveText("40 tokens (included in the interaction total)");
        else await expect(row.getByText("Requesting model call", { exact: true })).toBeHidden();
    }
    const before = await loadBoardState(context), record = before.evidence.find(r => r.userPrompt.text === text);
    const collectorDir = path.join(context.dataDir, "collector"), index = JSON.parse(await readFile(path.join(collectorDir, "index.json")));
    const checkpoint = await readFile(path.join(collectorDir, index.fingerprint, chat + ".json"), "utf8");
    for (const raw of [operation, accounting]) {
        assert.ok(!JSON.stringify(before.evidence).includes(raw) && !checkpoint.includes(raw), "The raw provider identifiers stay out of retained history");
    }
    assert.deepEqual(record.usageCalls.find(c => c.apiCallId === "lookup").linkedToolStarts, [events.find(e => e.type === "tool.execution_start" && e.data.toolCallId === "same-turn").id]);
    await page.locator("#closeContextSidebar").click();
    const reader = await openTokens(page, other);
    await expect(reader.locator(".problem-message[data-usage-gap]")).toContainText("WIRE has no verified token count for this prompt.");
    await expect(reader).toContainText("The model request was recorded after the Work IQ call started.");
    await reader.getByRole("button", { name: "Check this chat log" }).click();
    const dialog = page.locator("#usageCountDialog");
    await expect(dialog).toContainText("The model request was recorded after the Work IQ call started.");
    await expect(dialog.getByRole("button", { name: "Save count" })).toBeHidden();
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
});

test("Check chats does not offer a subtotal while Copilot is still writing a model round", async t => {
    const { page, context, runtime, base, journal, indexed, usage, tokens } = await tokenRecordChat(t);
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    const grant = page.getByRole("switch", { name: "Token records", exact: true });
    await grant.uncheck(); await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    await tokens("Unavailable");
    await navigateMain(page, "settings"); await openSourceEditor(page);
    await grant.check(); await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records approved.");
    const line = (type, ms, data) => JSON.stringify({ type, id: randomUUID(), timestamp: new Date(base + ms).toISOString(), data });
    const start = line("assistant.turn_start", 20000, { turnId: "third" }), split = start.indexOf("third");
    await appendFile(journal, line("session.info", 19000, { message: "Invented status" }) + "\n" + start.slice(0, split));
    const check = page.locator("#countUsageRecords"), dialog = page.locator("#usageCountDialog"), before = await loadBoardState(context);
    await check.click();
    await expect(dialog).toContainText("The chat log ends partway through an entry.");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    assert.match(await tokens("Unavailable"), /chat log ends partway through an entry/);
    const afterRefresh = await loadBoardState(context);
    assert.deepEqual(afterRefresh.evidence[0].toolCalls, before.evidence[0].toolCalls);
    await navigateMain(page, "settings"); await navigateSettings(page, "connection");
    await appendFile(journal, start.slice(split) + "\n");
    await check.click(); await expect(dialog).toContainText("The exchange is still open");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden(); await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await appendFile(journal, [line("assistant.message", 21000, { turnId: "third", content: "An invented update.", toolRequests: [] }),
        line("assistant.turn_end", 22000, { turnId: "third" })].join("\n") + "\n");
    indexed(index => usage(index, 0, 480, 20, 0, 0, new Date(base + 21004).toISOString()));
    await check.click(); await expect(dialog).toContainText("11,900 tokens");
    assert.deepEqual((await loadBoardState(context)).evidence, afterRefresh.evidence);
    await dialog.getByRole("button", { name: "Count 1 interaction", exact: true }).click();
    await expect(dialog).toContainText("Tokens counted"); await dialog.getByRole("button", { name: "Close", exact: true }).click();
    assert.match(await tokens(11900), /Across 3 model requests/);
    const saved = (await loadBoardState(context)).evidence[0];
    await appendFile(journal, line("session.info", 23000, { message: "Later status" }) + '\n{"type":');
    assert.match(await tokens(11900), /Across 3 model requests/);
    assert.deepEqual((await loadBoardState(context)).evidence[0].usageCalls, saved.usageCalls, "An unfinished entry alone doesn't contest a previously verified total");
});

test("Check this chat log reads Copilot's token records only once approved and saves that count", { timeout: 90000 }, async t => {
    const { page, context, runtime, refresh, tokens } = await tokenRecordChat(t);
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    const grant = page.getByRole("switch", { name: "Token records", exact: true });
    await grant.uncheck(); await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    const dialog = page.locator("#usageCountDialog"), boundary = page.locator("#usageCountBoundary");
    const opener = async prompt => {
        await refresh();
        const usage = await openTokens(page, prompt);
        await expect(usage.locator(".problem-message[data-usage-gap]")).toContainText("WIRE has no verified token count for this prompt.");
        return usage.getByRole("button", { name: "Check this chat log" });
    };
    const text = "Summarize the invented launch notes.", before = await loadBoardState(context);
    let check = await opener(text);
    await expect(check).toHaveAccessibleDescription("Reads this chat for a missing token count. Checking doesn't save anything.");
    await check.click();
    await expect(dialog).toContainText("The log does not establish a complete model count for this interaction.");
    await expect(boundary).toHaveText(/It won't open Copilot's separate token records file\.$/);
    await expect(dialog.getByRole("button", { name: "Save count" })).toBeHidden();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);

    await navigateMain(page, "settings"); await openSourceEditor(page);
    await grant.check(); await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Token records approved.");
    check = await opener(text);
    await expect(check).toHaveAccessibleDescription(/and if needed its rows in Copilot's approved token records/);
    await check.click();
    await expect(dialog).toContainText("11,400 tokens");
    await expect(boundary).toHaveText(/If the log can't establish this prompt's total, it reads only this chat's rows in Copilot's approved token records file\.$/);
    await dialog.getByRole("button", { name: "Save count" }).click();
    await expect(dialog).toContainText("Token count saved"); await dialog.getByRole("button", { name: "Close", exact: true }).click();
    assert.match(await tokens(11400), /Across 2 model requests, counted from the Copilot app's own usage records/);
});

test("Settings counts one original interaction when two saved copies share its accounting rows", async t => {
    const { page, context, runtime, tokens } = await tokenRecordChat(t);
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    const grant = page.getByRole("switch", { name: "Token records", exact: true });
    await grant.uncheck(); await page.locator("#connectCollection").click(); await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    await tokens("Unavailable"); await navigateMain(page, "settings"); await openSourceEditor(page);
    await grant.check(); await page.locator("#connectCollection").click(); await expect(page.locator("#settingsMessage")).toHaveText("Token records approved.");
    const [original] = (await loadBoardState(context)).evidence, copy = { ...structuredClone(original), scenarioId: "invented-saved-copy" };
    assert.ok(!original.usageCalls?.length);
    await replaceEvidence(context, () => ({ records: [original, copy] }));
    const check = page.locator("#countUsageRecords"), dialog = page.locator("#usageCountDialog");
    await check.click();
    await expect(dialog.locator("#usageCountSummary")).toHaveText("1 interaction in 1 chat can be counted · 11,400 tokens");
    assert.deepEqual((await loadBoardState(context)).evidence, [original, copy]);
    await dialog.getByRole("button", { name: "Count 1 interaction", exact: true }).click(); await expect(dialog).toContainText("Tokens counted");
    await expect(dialog.locator("#usageCountStatus")).toHaveText("Counted 1 interaction in 1 chat · 11,400 tokens. Saved reports are unchanged.");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const saved = await loadBoardState(context);
    assert.deepEqual(Object.values(saved.usageRecordCounts.operations).map(op => op.counts), [{ interactions: 1, chats: 1, tokens: 11400, refused: 0 }]);
    assert.deepEqual(saved.evidence[0].usageCalls, saved.evidence[1].usageCalls);
    assert.match(await tokens(11400), /Across 2 model requests/);
    await replaceEvidence(context, () => ({ records: [saved.evidence[0], copy] }));
    await navigateMain(page, "settings"); await navigateSettings(page, "connection"); await check.click();
    await expect(dialog).toContainText("No interaction without a total was found");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    assert.deepEqual((await loadBoardState(context)).evidence, [saved.evidence[0], copy]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const rival = { ...copy, toolCalls: copy.toolCalls.map(c => ({ ...c, startEventId: "different-start" })) };
    await replaceEvidence(context, () => ({ records: [original, rival] }));
    await check.click();
    await expect(dialog.locator("#usageCountReasons")).toContainText("Saved copies of this interaction don't agree on the prompt, calls or timing · 1");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    assert.deepEqual((await loadBoardState(context)).evidence, [original, rival]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const competing = { ...structuredClone(saved.evidence[0]), scenarioId: "other-original",
        userPrompt: { ...original.userPrompt, sourceEventId: "other-prompt", text: "An independent invented question." },
        usageCalls: [{ ...saved.evidence[0].usageCalls[0], receiptId: "different-receipt-for-the-same-request" }] };
    const disputed = [saved.evidence[0], competing];
    await replaceEvidence(context, () => ({ records: disputed }));
    await check.click();
    await expect(dialog.locator("#usageCountReasons")).toContainText("Different prompts in this chat claim the same model charge · 2");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    assert.deepEqual((await loadBoardState(context)).evidence, disputed);
});

test("a delegated charge cannot be credited to a prompt recorded the following day", async t => {
    const { page, context, runtime, sessionId, base, indexed, later, tokens } = await tokenRecordChat(t);
    const previousDay = new Date(base - 86400000).toISOString(), duringRequest = new Date(base + 5500).toISOString();
    indexed(db => db.prepare(`INSERT INTO assistant_usage_events
        (session_id,turn_index,agent_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at)
        VALUES (?,0,'invented-worker','gpt-4.1',800,100,0,0,?)`).run(sessionId, previousDay));
    const setChargeTime = at => indexed(db => assert.equal(db.prepare(
        "UPDATE assistant_usage_events SET created_at=? WHERE session_id=? AND agent_id='invented-worker'").run(at, sessionId).changes, 1));
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    await page.locator("#connectCollection").click(); await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    const reason = "Copilot's token file dates a model call before this prompt.";
    assert.ok((await tokens("Unavailable")).includes(reason));
    const before = await loadBoardState(context), dialog = page.locator("#usageCountDialog");
    await navigateMain(page, "settings"); await navigateSettings(page, "connection"); await page.locator("#countUsageRecords").click();
    await expect(dialog).toContainText(reason); await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    setChargeTime(duringRequest); await page.locator("#countUsageRecords").click();
    await expect(dialog).toContainText("12,300 tokens"); assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    await dialog.getByRole("button", { name: "Count 1 interaction", exact: true }).click(); await expect(dialog).toContainText("Tokens counted");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const delegated = await tokens(12300);
    assert.match(delegated, /Input tokens 11,800 Output tokens 500 Across 3 model requests, including 1 by a sub-agent, counted from the Copilot app's own usage records/);
    assert.match(delegated, /Input: 5,900 tokens this prompt brought into the conversation.* Output: 500 tokens\./);
    setChargeTime(previousDay); await later(40000);
    assert.ok((await tokens("Unavailable")).includes(reason));
    const [after] = (await loadBoardState(context)).evidence;
    assert.deepEqual(after.toolCalls, before.evidence[0].toolCalls);
});

test("the accounting file must cover both model requests in one round before it offers a total", async t => {
    const { page, context, runtime, base, sessionId, indexed, usage, tokens, later } = await tokenRecordChat(t, { twoRequestsInRound: true });
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    await page.locator("#connectCollection").click(); await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    assert.match(await tokens("Unavailable"), /fewer recorded model calls than the chat log/);
    const [before] = (await loadBoardState(context)).evidence, dialog = page.locator("#usageCountDialog");
    const check = async () => {
        await navigateMain(page, "settings"); await navigateSettings(page, "connection"); await page.locator("#countUsageRecords").click();
    };
    await check();
    await expect(dialog).toContainText("fewer recorded model calls than the chat log");
    await expect(dialog.locator("#usageCountConfirm")).toBeHidden();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    indexed(index => usage(index, 0, 800, 50, 0, 0, new Date(base + 7504).toISOString()));
    await check(); await expect(dialog).toContainText("12,250 tokens");
    assert.deepEqual((await loadBoardState(context)).evidence, [before]);
    await dialog.getByRole("button", { name: "Count 1 interaction", exact: true }).click();
    await expect(dialog).toContainText("Tokens counted"); await dialog.getByRole("button", { name: "Close", exact: true }).click();
    assert.match(await tokens(12250), /Across 3 model requests/);
    assert.deepEqual((await loadBoardState(context)).evidence[0].toolCalls, before.toolCalls);
    indexed(index => assert.equal(index.prepare("DELETE FROM assistant_usage_events WHERE session_id=? AND created_at=?")
        .run(sessionId, new Date(base + 7504).toISOString()).changes, 1));
    await later(40000);
    assert.match(await tokens("Unavailable"), /fewer recorded model calls than the chat log/);
    await page.reload(); await ready(page); await later(45000);
    assert.match(await tokens("Unavailable"), /fewer recorded model calls than the chat log/);
});

test("a saved accounting total no longer belongs to a prompt that Copilot's turn stopped naming", async t => {
    const { page, context, runtime, sessionId, indexed, later, tokens, journal, base } = await tokenRecordChat(t);
    await page.goto(runtime.url); await ready(page); await page.locator("#welcomeReviewSource").click();
    await page.locator("#connectCollection").click(); await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    assert.match(await tokens(11400), /counted from the Copilot app's own usage records/);
    const [before] = (await loadBoardState(context)).evidence;
    await appendFile(journal, JSON.stringify({ type: "assistant.turn_start", id: randomUUID(), ephemeral: true,
        timestamp: new Date(base + 35000).toISOString(), data: { turnId: "observer-turn" } }) + "\n");
    assert.match(await tokens(11400), /counted from the Copilot app's own usage records/, "An observer entry cannot reopen an answered model round");
    indexed(db => {
        assert.equal(db.prepare("UPDATE turns SET user_message = ? WHERE session_id = ? AND turn_index = 0").run("An unrelated invented prompt.", sessionId).changes, 1);
    });
    await later(40000);
    assert.match(await tokens("Unavailable"), /Copilot's token records no longer match this prompt/);
    const [after] = (await loadBoardState(context)).evidence;
    assert.deepEqual(after.toolCalls, before.toolCalls);
    assert.equal(after.userPrompt.sourceEventId, before.userPrompt.sourceEventId);
    await page.reload(); await ready(page); await later(45000);
    assert.match(await tokens("Unavailable"), /Copilot's token records no longer match this prompt/);
});

test("Count tokens in chats already read checks first, counts only after a separate confirmation and checks a lost result without counting again", { timeout: 120000 }, async t => {
    const { page, runtime, context, sessionId, exchange, indexed, usage, reply, journal, refresh, tokens } = await tokenRecordChat(t, { repeatedSteering: true });
    const sent = pathname => { const requests = []; page.on("request", r => { if (new URL(r.url()).pathname === pathname) requests.push(r); }); return requests; };
    const confirms = sent("/api/usage-records/confirm"), previews = sent("/api/usage-records/preview");
    const response = pathname => page.waitForResponse(r => new URL(r.url()).pathname === pathname);
    const row = page.locator("#usageCountRow"), action = page.locator("#countUsageRecords"), dialog = page.locator("#usageCountDialog");
    const records = async on => {
        await navigateMain(page, "settings"); await openSourceEditor(page);
        const swtch = page.getByRole("switch", { name: "Token records", exact: true });
        if (on) await swtch.check(); else await swtch.uncheck();
        await page.locator("#connectCollection").click();
        await expect(page.locator("#settingsMessage")).toHaveText(on ? "Token records approved." : "Token records turned off.");
    };
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click();
    // This scenario starts Off on purpose; opting out keeps the first read free of token records.
    await page.getByRole("switch", { name: "Token records", exact: true }).uncheck();
    await page.locator("#connectCollection").click();
    await expect(page.locator("#settingsMessage")).toHaveText("Source approved.");
    await expect(row).toBeHidden();
    assert.doesNotMatch(await tokens("Unavailable"), /11,400/);

    await records(true);
    await expect(row).toBeVisible();
    await expect(action).toHaveText("Check chats");
    assert.equal(previews.length, 0, "Turning records on never checks or counts by itself");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        const checked = response("/api/usage-records/preview");
        await action.focus(); await page.keyboard.press("Enter");
        await expect(dialog).toBeVisible();
        await expect(page.locator("#usageCountClose")).toBeFocused();
        assert.equal((await checked).status(), 200);
        await expect(page.locator("#usageCountTitle")).toHaveText("Count tokens for 1 interaction?");
        await expect(page.locator("#usageCountSummary")).toHaveText("1 interaction in 1 chat can be counted · 11,400 tokens");
        await expect(page.locator("#usageCountConfirm")).toHaveText("Count 1 interaction");
        assert.equal(await dialog.getAttribute("data-decision-kind"), null, "Counting is not a destructive decision");
        assert.equal(await dialog.getAttribute("data-decision-phase"), "confirm");
        await page.keyboard.press("Tab");
        await expect(page.locator("#usageCountConfirm")).toBeFocused();
        await capture(page, `count-tokens-preview-${theme}`);
        await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Enter");
        await expect(dialog).toBeHidden();
        await expect(action).toBeFocused();
    }
    assert.equal(confirms.length, 0, "Checking and Cancel save nothing");
    assert.doesNotMatch(await tokens("Unavailable"), /11,400/, "Cancel leaves the interaction unmeasured");

    await navigateMain(page, "settings"); await navigateSettings(page, "connection");
    const checked = response("/api/usage-records/preview");
    await action.click(); await checked;
    await expect(page.locator("#usageCountSummary")).toContainText("11,400 tokens");
    const committed = response("/api/usage-records/confirm");
    await page.locator("#usageCountConfirm").click();
    assert.equal((await committed).status(), 200);
    await expect(page.locator("#usageCountTitle")).toHaveText("Tokens counted");
    await expect(page.locator("#usageCountStatus")).toHaveText("Counted 1 interaction in 1 chat · 11,400 tokens. Saved reports are unchanged.");
    await page.locator("#usageCountClose").click();
    const counted = await tokens(11400);
    assert.match(counted, /counted from the Copilot app's own usage records/);
    await page.reload(); await ready(page);
    assert.match(await tokens(11400), /counted from the Copilot app's own usage records/, "Reload and the next collection keep the total");

    // A second exchange collected while records were off is the next chat already read.
    await records(false);
    await expect(row).toBeHidden();
    const prompt = "List the invented launch owners.", second = exchange(prompt, ["c", "d"], 20000, "second-fetch");
    await appendFile(journal, second.map(e => JSON.stringify({ id: randomUUID(), ...e }) + "\n").join(""));
    indexed(index => {
        index.prepare("INSERT INTO turns VALUES (?,1,?,?)").run(sessionId, prompt, "Invented answer");
        usage(index, 1, 2000, 100, 1500, 0, reply(second, "c"));
        usage(index, 1, 1000, 100, 800, 0, reply(second, "d"));
    });
    await refresh();
    await records(true);
    const again = response("/api/usage-records/preview");
    await action.click(); await again;
    await expect(page.locator("#usageCountSummary")).toHaveText("1 interaction in 1 chat can be counted · 3,200 tokens");
    // The confirmation reaches WIRE and commits, but its response is lost.
    await page.route(url => url.pathname === "/api/usage-records/confirm", async route => { await route.fetch(); await route.abort(); });
    await page.locator("#usageCountConfirm").click();
    await expect(page.locator("#usageCountTitle")).toHaveText("Result not yet confirmed");
    await expect(page.locator("#usageCountConfirm")).toBeHidden();
    await expect(page.locator("#usageCountCheck")).toBeVisible();
    await page.unroute(url => url.pathname === "/api/usage-records/confirm");
    assert.equal(confirms.length, 2);

    await page.reload(); await ready(page);
    await navigateMain(page, "settings"); await navigateSettings(page, "connection");
    await expect(action).toHaveText("Check result");
    await expect(page.locator("#usageCountNotice")).toContainText("wasn't confirmed");
    await action.click();
    await expect(page.locator("#usageCountClose")).toBeFocused();
    await expect(page.locator("#usageCountConfirm")).toBeHidden();
    const read = response("/api/usage-records/status");
    await page.locator("#usageCountCheck").click();
    assert.equal((await read).status(), 200);
    await expect(page.locator("#usageCountTitle")).toHaveText("Tokens counted");
    await expect(page.locator("#usageCountStatus")).toHaveText("Counted 1 interaction in 1 chat · 3,200 tokens. Saved reports are unchanged.");
    assert.equal(confirms.length, 2, "Check result reads the original receipt and never confirms again");
    await page.locator("#usageCountClose").click();
    await expect(action).toHaveText("Check chats");
    const state = await loadBoardState(context);
    assert.equal(Object.keys(state.usageRecordCounts.operations).length, 2);
    assert.ok(state.evidence.every(r => r.usageCalls?.every(c => c.source === "copilot-usage-index") && r.usageGap === null));
});

// One closed exchange: a Work IQ call and one receipt per model request.
function exchange(label, ago, receipts) {
    const time = step => new Date(Date.now() - ago + step * 100).toISOString(), interactionId = randomUUID(), turnId = `${label}-turn`;
    const prompt = { id: `${label}-prompt`, type: "user.message", timestamp: time(0), data: { interactionId, content: `Find the invented ${label} notes.` } };
    const end = { id: `${label}-end`, type: "assistant.turn_end", timestamp: time(9), data: { turnId } };
    return [prompt,
        ...receipts.flatMap(([input, output], i) => [
            { id: `${label}-reply-${i}`, type: "assistant.message", timestamp: time(1 + i), data: { interactionId, turnId, apiCallId: `${label}-api-${i}`,
                toolRequests: i ? [] : [{ toolCallId: `${label}-call` }] } },
            ...(i ? [] : [
                { id: `${label}-start`, type: "tool.execution_start", timestamp: time(1), data: { toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch",
                    toolCallId: `${label}-call`, turnId, arguments: { entityUrls: ["/me/messages"] } } },
                { id: `${label}-complete`, type: "tool.execution_complete", timestamp: time(2), data: { interactionId, toolCallId: `${label}-call`, success: true, result: { content: "abcd" } } }]),
            { id: `${label}-receipt-${i}`, type: "session.usage_record", timestamp: time(5 + i), data: { usage: { interactionId, apiCallId: `${label}-api-${i}`, model: "gpt-4.1",
                inputTokens: input, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: output } } }]),
        end,
        { id: `${label}-closed`, type: "session.completion_receipt", timestamp: time(10), data: { schemaVersion: 1, attempt: 1, stopReason: "natural",
            eventRange: { startEventId: prompt.id, endEventId: end.id }, sourceEventId: end.id, successfulToolCount: 1, failedToolCount: 0 } }];
}

// Every read of one journal from now until restore, as [start, end) byte ranges.
function journalReads(t, journal) {
    const reads = [], open = fsPromises.open;
    const restore = () => { fsPromises.open = open; syncBuiltinESMExports(); };
    t.after(restore);
    fsPromises.open = async (file, ...rest) => {
        const handle = await open(file, ...rest);
        if (path.resolve(String(file)) === journal) {
            const read = handle.read.bind(handle);
            handle.read = async (buffer, offset, length, position) => {
                const result = await read(buffer, offset, length, position);
                reads.push([position, position + result.bytesRead]);
                return result;
            };
        }
        return handle;
    };
    syncBuiltinESMExports();
    return { reads, restore };
}
test("choosing 120 days in Settings widens the Copilot history window and a later 90-day choice keeps what it collected", { timeout: 60000 }, async t => {
    const day = 86400000;
    const older = exchange("older", 100 * day, [[30, 2], [7, 1]]), recent = exchange("recent", day, [[10, 1]]);
    const { page, context, runtime, mutations } = await setup(t, { frontend: "react", activityEvents: [...older, ...recent] });
    const totals = async () => Object.fromEntries((await currentStatePayload(context, await loadBoardState(context))).scenarios
        .map(row => [row.userPrompt.text.split(" ")[3], row.usage?.total ?? null]));
    const choose = async days => {
        await navigateMain(page, "settings"); await openSourceEditor(page);
        const saves = mutations.length;
        await selectActivityOption(page, "collectionWindow", String(days));
        await page.getByRole("button", { name: "Save preferences", exact: true }).click();
        await expect(page.locator("#settingsMessage")).toHaveText("Preferences saved.");
        assert.deepEqual(mutations.slice(saves).map(entry => entry.path), ["/api/collection/configure"], "Saving preferences is the only write");
        assert.equal(mutations.at(-1).body.windowDays, days);
        assert.equal((await runtime.collector.status()).config.windowDays, days);
    };
    const refresh = async () => {
        await navigateMain(page, "analyze"); await ready(page);
        const collected = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await collected; await ready(page);
    };
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click(); await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    assert.deepEqual(await totals(), { recent: 11 }, "A 100-day-old exchange is outside the 30-day window");
    await choose(120);
    await refresh();
    assert.deepEqual(await totals(), { older: 40, recent: 11 }, "The wider window collects the older exchange with its own receipts");
    await page.reload(); await ready(page);
    await navigateMain(page, "settings"); await openSourceEditor(page);
    await expect(page.locator("#collectionWindow")).toHaveValue("120");
    await choose(90);
    await refresh();
    assert.deepEqual(await totals(), { older: 40, recent: 11 }, "A shorter window keeps what the longer one collected");
});

test("narrowing the history window in Settings continues from the saved read position and acquires no usage outside the window", { timeout: 60000 }, async t => {
    const day = 86400000;
    const older = exchange("older", 8.5 * day, [[30, 2], [7, 1]]), recent = exchange("recent", day, [[10, 1]]);
    // Earlier invented notes push the older receipts past the 64 KB startup header every read checks.
    const notes = Array.from({ length: 70 }, (_, i) => ({ id: `note-${i}`, type: "session.info", timestamp: new Date(Date.now() - 9 * day).toISOString(),
        data: { infoType: "note", message: "invented ".repeat(120) } }));
    const { page, context, runtime, mutations, sessionId, sessionRoot, restart } = await setup(t, { frontend: "react", activityEvents: [...notes, ...older, ...recent] });
    const journal = path.join(sessionRoot, sessionId, "events.jsonl");
    const totals = async () => Object.fromEntries((await currentStatePayload(context, await loadBoardState(context))).scenarios
        .map(row => [row.userPrompt.text.split(" ")[3], row.usage?.total ?? null]));
    const refresh = async () => {
        await navigateMain(page, "analyze"); await ready(page);
        const collected = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await collected; await ready(page);
    };
    // The ordinary first approval reads 30 days; token records stay off without an identified account.
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click(); await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    assert.equal((await runtime.collector.status()).config.windowDays, 30);
    assert.deepEqual(await totals(), { older: 40, recent: 11 });
    // An older 30-day store left this exchange without a total, for a reason it recorded, and no longer holds its receipts.
    // (736348e52 deliberately counts, once, a saved interaction from before the window that has neither a total nor a
    // reason; dynamic-collection.test.mjs "a saved interaction from before the window that WIRE never counted is counted once"
    // proves that. This test proves narrowing itself rereads and acquires nothing.)
    const receipts = ["older-receipt-0", "older-receipt-1"], collector = path.join(context.dataDir, "collector");
    await replaceEvidence(context, records => ({ records: records.map(({ usageCalls, usageGap, ...record }) =>
        record.userPrompt?.sourceEventId === "older-prompt" ? { ...record, usageGap: "history-gap" } : { ...record, usageCalls, ...(usageGap === undefined ? {} : { usageGap }) }) }));
    const [thirtyDays] = (await readdir(collector, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
    const checkpoint = path.join(collector, thirtyDays, `${sessionId}.json`), saved = JSON.parse(await readFile(checkpoint, "utf8"));
    await writeFile(checkpoint, JSON.stringify({ ...saved, events: saved.events.filter(event => !receipts.includes(event.id)) }));
    assert.deepEqual(await totals(), { older: null, recent: 11 });
    const recentCalls = (await loadBoardState(context)).evidence.find(record => record.userPrompt?.sourceEventId === "recent-prompt").usageCalls;

    // Byte ranges of the two older receipt lines, beyond the header.
    const bytes = readFileSync(journal), ranges = receipts.map(id => {
        const at = bytes.indexOf(Buffer.from(`"id":"${id}"`)), start = bytes.lastIndexOf(10, at) + 1;
        return [start, bytes.indexOf(10, at) + 1];
    });
    assert.ok(ranges.every(([start]) => start > 65536), JSON.stringify(ranges));
    const { reads, restore } = journalReads(t, journal);

    await page.reload(); await ready(page);
    await navigateMain(page, "settings"); await openSourceEditor(page);
    const saves = mutations.length;
    await selectActivityOption(page, "collectionWindow", "7");
    await page.getByRole("button", { name: "Save preferences", exact: true }).click();
    await expect(page.locator("#settingsMessage")).toHaveText("Preferences saved.");
    assert.deepEqual(mutations.slice(saves).map(entry => entry.path), ["/api/collection/configure"], "Saving preferences is the only write: no Refresh or count");
    assert.equal(mutations.at(-1).body.windowDays, 7);
    restore();
    assert.ok(!reads.some(([from, to]) => ranges.some(([start, end]) => from < end && to > start)), `No read reaches an older receipt: ${JSON.stringify(reads)}`);
    assert.ok(reads.every(([from, to]) => to <= 65536 || to - from <= 128), `Only the startup header and the 128-byte cursor anchor may be read: ${JSON.stringify(reads)}`);
    assert.deepEqual(await totals(), { older: null, recent: 11 }, "The exchange the window no longer covers gains no usage");
    assert.deepEqual((await loadBoardState(context)).evidence.find(record => record.userPrompt?.sourceEventId === "recent-prompt").usageCalls, recentCalls);
    const checkpoints = (await readdir(collector, { recursive: true })).filter(name => name.endsWith(`${sessionId}.json`));
    assert.equal(checkpoints.length, 2, "The 7-day window continues in its own checkpoint");
    for (const name of checkpoints) assert.ok(!receipts.some(id => JSON.stringify(JSON.parse(readFileSync(path.join(collector, name)))).includes(id)), `${name} retains no out-of-window receipt`);

    // After a restart the 7-day window still reads new activity in full. A charge for the older interaction
    // delivered after the newer prompt is recognized by its run, not its position, and isn't kept.
    const restarted = await restart();
    const late = { id: "older-receipt-late", type: "session.usage_record", timestamp: new Date().toISOString(), data: { usage: {
        interactionId: older[0].data.interactionId, apiCallId: "older-api-0", model: "gpt-4.1", inputTokens: 90, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 9 } } };
    await appendFile(journal, [...exchange("latest", 60000, [[5, 1]]), late].map(event => JSON.stringify(event) + "\n").join(""));
    await page.goto(restarted.url); await ready(page); await refresh();
    assert.deepEqual(await totals(), { older: null, recent: 11, latest: 6 });
    const sevenDays = checkpoints.map(name => path.join(collector, name)).find(name => !name.includes(thirtyDays));
    assert.ok(!readFileSync(sevenDays, "utf8").includes("older-receipt-late"), "The late out-of-window charge isn't retained");
});
test("a reference-backed store shortens its window only when every checked chat can keep its position; at capacity Save is refused and nothing is read or lost", { timeout: 90000 }, async t => {
    const day = 86400000;
    const notes = Array.from({ length: 70 }, (_, i) => ({ id: `note-${i}`, type: "session.info", timestamp: new Date(Date.now() - 9 * day).toISOString(),
        data: { infoType: "note", message: "invented ".repeat(120) } }));
    const older = exchange("older", 8.5 * day, [[30, 2], [7, 1]]), recent = exchange("recent", day, [[10, 1]]);
    const { page, context, runtime, mutations, sessionId, sessionRoot, restart } = await setup(t, { frontend: "react", activityEvents: [...notes, ...older, ...recent] });
    const journal = path.join(sessionRoot, sessionId, "events.jsonl"), collector = path.join(context.dataDir, "collector"), indexFile = path.join(collector, "index.json");
    const totals = async () => Object.fromEntries((await currentStatePayload(context, await loadBoardState(context))).scenarios
        .map(row => [row.userPrompt.text.split(" ")[3], row.usage?.total ?? null]));
    const readIndex = () => JSON.parse(readFileSync(indexFile, "utf8"));
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click(); await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    assert.deepEqual(await totals(), { older: 40, recent: 11 });
    // The store becomes reference-backed, with its registry at the 64-entry limit.
    const thirtyDays = readIndex().fingerprint, oldCheckpoint = path.join(collector, thirtyDays, `${sessionId}.json`);
    const filler = Array.from({ length: 63 }, () => ({ fingerprint: "f".repeat(64), sourceSessionId: randomUUID() }));
    const own = { fingerprint: thirtyDays, sourceSessionId: sessionId };
    const index = { ...readIndex(), schemaVersion: 4, completionReferenceVersion: 1,
        completionReferenceStore: completionReferenceStore(await loadBoardState(context), context.dataDir), completionReferenceSources: [own, ...filler] };
    await writeFile(indexFile, JSON.stringify(index));
    await writeFile(oldCheckpoint, JSON.stringify(referencedCheckpoint(JSON.parse(readFileSync(oldCheckpoint, "utf8")), index, sessionId)));
    const bytes = readFileSync(journal), ranges = ["older-receipt-0", "older-receipt-1"].map(id => {
        const at = bytes.indexOf(Buffer.from(`"id":"${id}"`));
        return [bytes.lastIndexOf(10, at) + 1, bytes.indexOf(10, at) + 1];
    });
    assert.ok(ranges.every(([start]) => start > 65536));
    const saveSevenDays = async url => {
        await page.goto(url); await ready(page);
        await navigateMain(page, "settings"); await openSourceEditor(page);
        await selectActivityOption(page, "collectionWindow", "7");
        await page.getByRole("button", { name: "Save preferences", exact: true }).click();
    };

    let current = await restart();
    const before = { index: readFileSync(indexFile, "utf8"), checkpoint: readFileSync(oldCheckpoint, "utf8"), state: await loadBoardState(context) };
    let witness = journalReads(t, journal), saves = mutations.length;
    await saveSevenDays(current.url);
    await expect(page.locator("#settingsMessage")).toHaveText("WIRE can't continue every chat it already checked under a shorter window, and won't read them again from the start. Keep the 30-day window. Settings were not saved.");
    witness.restore();
    assert.deepEqual(witness.reads, [], "A refused narrowing reads nothing");
    assert.deepEqual(mutations.slice(saves).map(entry => entry.path), ["/api/collection/configure"]);
    assert.equal((await current.collector.status()).config.windowDays, 30, "The saved window stays as it was");
    assert.equal(readFileSync(indexFile, "utf8"), before.index, "No registration is evicted or added");
    assert.equal(readFileSync(oldCheckpoint, "utf8"), before.checkpoint);
    assert.deepEqual(await loadBoardState(context), before.state);

    // With room in the registry the same Save carries the chat's position and registers the new namespace.
    await writeFile(indexFile, JSON.stringify({ ...readIndex(), completionReferenceSources: [own] }));
    current = await restart();
    // A checked chat whose saved checkpoint is missing refuses the change too, rather than starting over.
    const hidden = oldCheckpoint + ".hidden";
    await fsPromises.rename(oldCheckpoint, hidden);
    witness = journalReads(t, journal);
    await saveSevenDays(current.url);
    await expect(page.locator("#settingsMessage")).toHaveText("WIRE can't continue every chat it already checked under a shorter window, and won't read them again from the start. Keep the 30-day window. Settings were not saved.");
    witness.restore();
    assert.deepEqual(witness.reads, []);
    assert.equal((await current.collector.status()).config.windowDays, 30);
    await fsPromises.rename(hidden, oldCheckpoint);
    witness = journalReads(t, journal); saves = mutations.length;
    await saveSevenDays(current.url);
    await expect(page.locator("#settingsMessage")).toHaveText("Preferences saved.");
    witness.restore();
    assert.ok(!witness.reads.some(([from, to]) => ranges.some(([start, end]) => from < end && to > start)), JSON.stringify(witness.reads));
    assert.ok(witness.reads.every(([from, to]) => to <= 65536 || to - from <= 128), JSON.stringify(witness.reads));
    const after = readIndex(), sevenDays = after.fingerprint, newCheckpoint = path.join(collector, sevenDays, `${sessionId}.json`);
    assert.notEqual(sevenDays, thirtyDays);
    assert.deepEqual(after.completionReferenceSources, [own, { fingerprint: sevenDays, sourceSessionId: sessionId }]);
    assert.deepEqual(after.sources[sessionId].cursor, JSON.parse(before.index).sources[sessionId].cursor, "The chat keeps its read position");
    validateReferenceCheckpoint(JSON.parse(readFileSync(oldCheckpoint, "utf8")), { index: after, sourceSessionId: sessionId, fingerprint: thirtyDays });
    validateReferenceCheckpoint(JSON.parse(readFileSync(newCheckpoint, "utf8")), { index: after, sourceSessionId: sessionId });
    assert.deepEqual(await totals(), { older: 40, recent: 11 }, "Counted totals are kept");

    // After a restart the store still validates and reads only new activity; a late out-of-window charge isn't kept.
    current = await restart();
    const late = { id: "older-receipt-late", type: "session.usage_record", timestamp: new Date().toISOString(), data: { usage: {
        interactionId: older[0].data.interactionId, apiCallId: "older-api-late", model: "gpt-4.1", inputTokens: 90, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 9 } } };
    await appendFile(journal, [...exchange("latest", 60000, [[5, 1]]), late].map(event => JSON.stringify(event) + "\n").join(""));
    await page.goto(current.url); await ready(page); await navigateMain(page, "analyze"); await ready(page);
    const collected = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
    await page.locator("#analyzeRefresh").click(); await collected; await ready(page);
    assert.deepEqual(await totals(), { older: 40, recent: 11, latest: 6 });
    assert.ok(!readFileSync(newCheckpoint, "utf8").includes("older-receipt-late"));
    validateReferenceCheckpoint(JSON.parse(readFileSync(newCheckpoint, "utf8")), { index: readIndex(), sourceSessionId: sessionId });
});

test("a found CLI is offered in Analyze with Dismiss beside Review and connect at the notice's end", { timeout: 60000 }, async t => {
    const cliDetection = { "cli-windows": { sessionRoot: "C:\\invented\\.copilot\\session-state", available: true }, "cli-wsl": { available: false } };
    const { page, runtime } = await setup(t, { frontend: "react", cliDetection });
    await page.goto(runtime.url); await ready(page);
    // Left out of the first approval, the found CLI is offered later in Analyze.
    await page.locator("#welcomeReviewSource").click(); await leaveOut(page, "GitHub Copilot CLI (Windows)"); await page.locator("#connectCollection").click();
    await page.locator("#firstCollectionActivity").click(); await ready(page);
    const notice = page.locator("#sourceFoundNotice");
    await expect(notice).toHaveAttribute("data-state", "shown");
    await expect(notice).toContainText("GitHub Copilot CLI (Windows) found.");
    const dismiss = notice.getByRole("button", { name: "Dismiss", exact: true }), review = notice.getByRole("button", { name: "Review and connect", exact: true });
    await expect(dismiss).toHaveText("Dismiss");
    const box = async locator => locator.evaluate(node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; });
    const frame = await box(notice), dismissBox = await box(dismiss), reviewBox = await box(review);
    assert.ok(dismissBox.right <= reviewBox.left, "Dismiss comes before Review and connect");
    assert.ok(frame.right - reviewBox.right <= 24, `Review and connect sits at the notice's end: ${JSON.stringify({ frame, reviewBox })}`);
    assert.ok(Math.abs((dismissBox.top + dismissBox.bottom) - (reviewBox.top + reviewBox.bottom)) <= 1, "Both actions share one centre line");
    for (const theme of ["light", "dark"]) { await chooseTheme(page, theme); await capture(page, `source-found-${theme}`); }
    // Narrow and enlarged text wrap the actions under the message without widening the page.
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => document.documentElement.style.fontSize = "200%");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.ok((await box(review)).right <= (await box(notice)).right && (await box(dismiss)).left >= (await box(notice)).left);
    await capture(page, "source-found-narrow");
    await page.evaluate(() => document.documentElement.style.fontSize = ""); await page.setViewportSize({ width: 1280, height: 900 });
    await dismiss.click();
    await expect(notice).toBeHidden();
    await expect(page.locator("#pageTitle")).toBeFocused();
    await page.reload(); await ready(page);
    await expect(notice).toBeHidden();
});

for (const frontend of ["react", "bundled"]) test(`first connection lists the Copilot CLIs WIRE found and connects them with the app in one approval (${frontend})`, { timeout: 60000 }, async t => {
    const cliRoot = path.join(await import("node:os").then(os => os.tmpdir()), `wire-cli-${randomUUID()}`, ".copilot", "session-state");
    await mkdir(cliRoot, { recursive: true }); t.after(() => fs.rm(path.dirname(path.dirname(cliRoot)), { recursive: true, force: true }));
    const cliDetection = { "cli-windows": { sessionRoot: cliRoot, available: true }, "cli-wsl": { available: false } };
    const { page, runtime, mutations } = await setup(t, { frontend, cliDetection });
    await page.goto(runtime.url); await ready(page);
    await expect(page.locator("#firstConnectionWelcomeDescription"), "step 1 stays one short line; the review lists the CLI").toHaveText(
        "Connect your Copilot app and CLI history");
    await page.locator("#welcomeReviewSource").click();
    const windows = page.locator("[data-cli-source]").filter({ hasText: "GitHub Copilot CLI (Windows)" });
    const include = windows.getByRole("switch", { name: "Include GitHub Copilot CLI (Windows)" });
    const scope = page.locator("#approvalScope"), approve = page.locator("#connectCollection");
    await expect(include).toBeChecked();
    await expect(windows.locator(".source-run-state")).toHaveText("Connects when you approve");
    await expect(windows.locator(".source-block-summary")).toBeHidden();
    await expect(scope).toContainText("Read GitHub Copilot CLI (Windows) chats");
    await expect(scope).toContainText(cliRoot);
    await expect(approve).toHaveText("Approve sources and start collection");
    await expect(page.locator("[data-cli-source=cli-wsl]").getByRole("switch")).toHaveCount(0);
    for (const theme of ["light", "dark"]) { await chooseTheme(page, theme); await capture(page, `first-connection-with-cli-${frontend}-${theme}`, true); }
    await include.click();
    await expect(windows.locator(".source-run-state")).toHaveText("Left out");
    await expect(scope).not.toContainText("GitHub Copilot CLI");
    await expect(approve).toHaveText("Approve source and start collection");
    await include.click();
    assert.equal(mutations.length, 0, "choosing what to include writes nothing");
    await approve.click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    const configure = mutations.filter(item => item.path === "/api/collection/configure");
    assert.equal(configure.length, 1, "the app and the CLI are approved together");
    assert.deepEqual(configure[0].body.cliSources, { "cli-windows": { sessionRoot: cliRoot, paused: false } });
    assert.equal((await runtime.collector.status()).config.cliSources["cli-windows"].sessionRoot, cliRoot);
    await expect(include).toHaveCount(0);
    await expect(page.locator("#settingsMessage")).toHaveText("Sources connected. Token records are off because WIRE couldn't identify the Copilot account.");
});

test("each approved source shows Running or Paused with its own switch; a found CLI offers Connect; global pause shows the effective state", { timeout: 90000 }, async t => {
    const cliRoot = path.join(await import("node:os").then(os => os.tmpdir()), `wire-cli-${randomUUID()}`, ".copilot", "session-state");
    await mkdir(cliRoot, { recursive: true }); t.after(() => import("node:fs/promises").then(fs => fs.rm(path.dirname(path.dirname(cliRoot)), { recursive: true, force: true })));
    // One invented CLI chat with recorded token counts, so Sources can route to its counted tokens in Analyze.
    const cliChat = randomUUID(), cliFolder = path.join(cliRoot, cliChat), cliEvents = [], server = "github-copilot-connector-ffffffffffffffff";
    await mkdir(cliFolder);
    await writeFile(path.join(cliFolder, "workspace.yaml"), `id: ${cliChat}\nclient_name: github/cli\nname: Invented CLI chat\n`);
    const add = (type, data) => {
        const e = { id: randomUUID(), type, timestamp: new Date(Date.now() - 15000 + cliEvents.length * 100).toISOString(), data };
        cliEvents.push(e); return e;
    };
    const reply = (apiCallId, extra) => add("assistant.message", { apiCallId, model: "example", turnId: "turn", originatingMessageId: "root", interactionId: "run", ...extra });
    const receipt = (apiCallId, n) => add("session.usage_record", { usage: { model: "example", apiCallId, interactionId: "run", inputTokens: n, outputTokens: 7,
        cacheReadTokens: 6, cacheWriteTokens: 1 } });
    add("session.start", { sessionId: cliChat, version: 1 });
    const prompt = add("user.message", { content: "Read the invented CLI schedule.", messageId: "root", interactionId: "run", delivery: "idle" });
    reply("lookup", { toolRequests: [{ toolCallId: "fetch" }] }); receipt("lookup", 19);
    add("tool.execution_start", { toolCallId: "fetch", turnId: "turn", toolName: server + "-fetch", mcpServerName: server, mcpConfigServerName: server,
        mcpConfigSource: "managed", mcpServerDisplayName: "Work IQ", mcpToolName: "fetch", arguments: { entityUrls: ["/me/messages"] } });
    add("tool.execution_complete", { success: true, turnId: "turn", interactionId: "run", toolCallId: "fetch", result: { content: "Invented schedule." } });
    receipt("answer", 10); reply("answer", { phase: "final_answer", content: "Done.", toolRequests: [] });
    const end = add("assistant.turn_end", { turnId: "turn" });
    add("session.completion_receipt", { schemaVersion: 1, stopReason: "natural", eventRange: { startEventId: prompt.id, endEventId: end.id }, sourceEventId: end.id });
    await writeFile(path.join(cliFolder, "events.jsonl"), cliEvents.map(e => JSON.stringify(e) + "\n").join(""));
    const cliDetection = { "cli-windows": { sessionRoot: cliRoot, available: true }, "cli-wsl": { available: false } };
    const { page, runtime, mutations, restart } = await setup(t, { frontend: "react", cliDetection });
    const proofs = async name => { for (const theme of ["light", "dark"]) { await chooseTheme(page, theme); await capture(page, `sources-${name}-${theme}`); } };
    await page.goto(runtime.url); await ready(page);
    await page.locator("#welcomeReviewSource").click(); await leaveOut(page, "GitHub Copilot CLI (Windows)"); await page.locator("#connectCollection").click();
    await expect(page.locator("#firstCollectionActivity")).toBeVisible();
    // After a first approval that left the CLI out: collection on, app not paused, nothing else approved.
    let config = (await runtime.collector.status()).config;
    assert.equal(config.enabled, true); assert.equal(config.appPaused, undefined); assert.equal(config.cliSources, undefined);
    await page.reload(); await ready(page);
    await navigateMain(page, "settings"); await navigateSettings(page, "connection");
    await page.locator("#toggleAllSources").click();
    const app = page.locator("#connectionSource"), windows = page.locator("[data-cli-source]").filter({ hasText: "GitHub Copilot CLI (Windows)" });
    const wsl = page.locator("[data-cli-source]").filter({ hasText: "GitHub Copilot CLI (WSL)" });
    const appSwitch = app.getByRole("switch", { name: "GitHub Copilot app" });
    await expect(appSwitch).toBeChecked();
    await expect(app.locator(".source-run-state")).toHaveText("Running");
    for (const box of [app, windows, wsl]) assert.doesNotMatch(await box.locator(".source-block-heading").innerText(), /·|WIRE can|Token records/);
    await expect(windows.locator(".source-block-summary")).toHaveText("Not connected");
    await expect(windows.getByRole("switch")).toHaveCount(0);
    await expect(wsl.locator(".source-block-summary")).toHaveText("Not found on this device");
    await expect(wsl.getByRole("button", { name: /Connect/ })).toHaveCount(0);
    const github = app.locator("svg[data-icon-role=source-github]");
    const peerMark = await github.boundingBox();
    for (const [name, icon] of [["Claude Code", "source-claudecode"], ["Codex", "source-codex"]]) {
        const upcoming = page.getByRole("region", { name, exact: true });
        await expect(upcoming.getByRole("heading", { name, exact: true })).toBeVisible();
        await expect(upcoming.getByText("Coming soon", { exact: true })).toBeVisible();
        const mark = upcoming.locator(`svg[data-icon-role="${icon}"][aria-hidden="true"]`);
        await expect(mark.locator("path")).toBeVisible();
        await expect(mark.locator("path")).toHaveCSS("fill", "none");
        await expect(mark.locator("path")).toHaveCSS("stroke-width", await github.evaluate(node => getComputedStyle(node).strokeWidth));
        const { x, width, height } = await mark.boundingBox();
        assert.deepEqual([x, width, height], [peerMark.x, peerMark.width, peerMark.height]);
        await expect(upcoming.locator("button, a, input, select, summary, [tabindex], [role=button], [role=switch], [aria-expanded]")).toHaveCount(0);
    }
    const heading = async box => box.locator(".source-block-heading").evaluate(node => {
        const h = node.getBoundingClientRect(), control = node.querySelector(".source-run, .source-connect")?.getBoundingClientRect();
        return control && { right: h.right - control.right, middle: Math.abs((h.top + h.bottom) - (control.top + control.bottom)) / 2, height: control.height };
    });
    for (const box of [app, windows]) { const m = await heading(box); assert.ok(m.right <= 1 && m.middle <= 1 && m.height >= 44, JSON.stringify(m)); }
    await page.mouse.move(0, 0); await proofs("collapsed");

    // Connect opens the CLI's box at its approval; nothing is approved until the dialog is confirmed.
    const writes = mutations.length;
    await windows.getByRole("button", { name: "Connect GitHub Copilot CLI (Windows)" }).click();
    await expect(page.locator("#cliWindowsApprove")).toBeFocused();
    assert.equal(mutations.length, writes);
    // Confirming shows this source's wait at once and keeps it until WIRE answers; it never claims Running early.
    const configure = url => new URL(url).pathname === "/api/collection/configure";
    let release; const held = new Promise(resolve => { release = resolve; });
    await page.route(configure, async route => { await held; await route.continue(); });
    await page.locator("#cliWindowsApprove").click(); await page.locator("#sourceChangeConfirm").click();
    const windowsWait = windows.locator(".source-wait");
    await expect(windows.locator(".source-block-summary")).toHaveText("Connecting");
    await expect(windows.locator(".source-block-summary .update-spinner")).toBeVisible();
    await expect(windowsWait).toHaveAttribute("role", "status");
    await expect(windowsWait).toHaveText("Connecting GitHub Copilot CLI (Windows). This may take a few seconds.");
    await expect(windowsWait).toBeVisible();
    await expect(windows.getByRole("switch")).toHaveCount(0);
    await expect(app.locator(".source-run-state")).toHaveText("Running");
    await expect(page.locator("#sourceCommit")).toBeHidden();
    assert.equal(mutations.length, writes + 1, "One confirmed approval sends one request");
    await page.mouse.move(0, 0); await proofs("connecting");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await windows.scrollIntoViewIfNeeded(); await expect(windowsWait).toBeVisible(); await capture(page, "sources-connecting-narrow");
    await page.setViewportSize({ width: 1280, height: 900 });
    release(); await page.unroute(configure);
    await expect(page.locator("#settingsMessage")).toContainText("approved");
    await expect(windowsWait).toHaveText("");
    config = (await runtime.collector.status()).config;
    assert.equal(config.cliSources["cli-windows"].paused, false, "A newly approved CLI is running");
    await expect(windows.locator(".source-run-state")).toHaveText("Running");
    await page.locator("#toggleAllSources").click();
    await expect(windows.getByRole("switch", { name: "GitHub Copilot CLI (Windows)" })).toBeChecked();
    await expect(windows.locator(".source-run-state")).toHaveText("Running");
    // The approved CLI has its own deleted-chats switch, off by default; it asks first and moves only once saved.
    const cliDeleted = windows.getByRole("switch", { name: "Include deleted chats", exact: true });
    await page.locator("#cliWindowsSourceToggle").click();
    await expect(cliDeleted).not.toBeChecked();
    await expect(windows.getByRole("switch", { name: "Include archived chats" })).toHaveCount(0);
    await expect(windows.locator("#cliWindowsDeletedChatsHelp")).toContainText("The CLI has no archive");
    await cliDeleted.click();
    await expect(page.locator("#sourceChangeTitle")).toHaveText("Show deleted chats from GitHub Copilot CLI (Windows)?");
    await expect(cliDeleted).not.toBeChecked();
    await page.locator("#sourceChangeConfirm").click();
    await expect(cliDeleted).toBeChecked();
    assert.equal((await runtime.collector.status()).config.cliSources["cli-windows"].deletedChats, true);
    assert.equal((await runtime.collector.status()).config.deletedChats, undefined, "The app's own switch is separate");
    await cliDeleted.click(); await page.locator("#sourceChangeConfirm").click();
    await expect(cliDeleted).not.toBeChecked();
    assert.equal((await runtime.collector.status()).config.cliSources["cli-windows"].deletedChats, undefined);
    await page.locator("#cliWindowsSourceToggle").click();

    // The app's switch asks first; Cancel leaves it on and unsaved, and the box stays collapsed.
    await appSwitch.hover(); await capture(page, "sources-switch-hover");
    await appSwitch.click();
    await expect(page.locator("#sourceChangeTitle")).toHaveText("Pause GitHub Copilot app?");
    await expect(appSwitch).toBeChecked();
    await page.locator("#sourceChangeDecline").click();
    await expect(appSwitch).toBeChecked();
    await expect(appSwitch).toBeFocused();
    await expect(page.locator("#connectionSourceToggle")).toHaveAttribute("aria-expanded", "false");
    assert.equal((await runtime.collector.status()).config.appPaused, undefined);
    // A lost answer settles as unconfirmed, without moving the switch or sending it again.
    await page.route(configure, route => route.abort());
    await appSwitch.click(); await page.locator("#sourceChangeConfirm").click();
    await expect(app.locator(".source-run-state")).toHaveText("Change unconfirmed");
    await expect(appSwitch).toBeChecked();
    await expect(windows.locator(".source-run-state")).toHaveText(/^(Last known: )?Running$/);
    await page.unroute(configure);
    await page.locator("#reloadSettings").click();
    await expect(app.locator(".source-run-state")).toHaveText("Running");
    assert.equal((await runtime.collector.status()).config.appPaused, undefined);
    // Keyboard: Space opens the same confirmation; the switch moves only after it's saved.
    let resume; const answer = new Promise(resolve => { resume = resolve; });
    await page.route(configure, async route => { await answer; await route.continue(); });
    await appSwitch.focus();
    await page.keyboard.press("Space");
    await expect(page.locator("#sourceChangeTitle")).toHaveText("Pause GitHub Copilot app?");
    await page.locator("#sourceChangeConfirm").click();
    await expect(app.locator(".source-run-state")).toHaveText("Pausing");
    await expect(app.locator(".source-run")).toHaveAttribute("aria-busy", "true");
    await expect(app.locator(".source-wait")).toHaveText("Pausing GitHub Copilot app. This may take a few seconds.");
    await expect(appSwitch).toBeChecked();
    await expect(windows.locator(".source-run-state")).toHaveText("Running");
    await page.mouse.move(0, 0); await proofs("pausing");
    resume(); await page.unroute(configure);
    await expect(app.locator(".source-run-state")).toHaveText("Paused");
    await expect(appSwitch).not.toBeChecked();
    assert.equal((await runtime.collector.status()).config.appPaused, true);
    await expect(windows.locator(".source-run-state")).toHaveText("Running", { timeout: 2000 });
    await appSwitch.focus(); await proofs("app-paused");

    // Pausing all collection shows it on every source without changing their own choices.
    await page.locator("#pauseCollection").click();
    await expect(page.locator("#connectionStatus")).toHaveText("Paused");
    await expect(windows.locator(".source-run-state")).toHaveText("Collection paused");
    await expect(windows.getByRole("switch")).toBeChecked();
    await expect(app.locator(".source-run-state")).toHaveText("Paused");
    await expect(page.locator("#pauseCollection")).not.toBeChecked();
    config = (await runtime.collector.status()).config;
    assert.equal(config.enabled, false); assert.equal(config.cliSources["cli-windows"].paused, false);
    // Saved choices survive a restart.
    const restarted = await restart();
    await page.goto(new URL("/settings", restarted.url).href); await ready(page);
    await navigateSettings(page, "connection");
    await expect(windows.locator(".source-run-state")).toHaveText("Collection paused");
    await expect(app.locator(".source-run-state")).toHaveText("Paused");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await chooseTheme(page, "light");
    await page.getByRole("heading", { name: "Codex", exact: true }).scrollIntoViewIfNeeded();
    await capture(page, "sources-narrow");
    // Sources describes where token counts come from; the counted tokens themselves are read in Analyze, for this source only.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(wsl.getByRole("link", { name: /View token counts/ })).toHaveCount(0);
    await windows.locator(".source-toggle").click();
    const tokens = windows.getByRole("link", { name: /View token counts in Analyze/ });
    await expect(tokens).toBeVisible(); await capture(page, "sources-token-route");
    await tokens.click(); await ready(page);
    await expect(page.locator("#activityList .request-row")).toHaveCount(1);
    await expect(page.locator("#activityList .request-row")).toContainText("Read the invented CLI schedule.");
    const counted = await openTokens(page);
    await expect(counted.locator(".usage-lead").first()).toContainText(/^Input: /);
    await expect.poll(() => tokenPairTotal(page.locator("[data-reader-section=usage] .usage-headline"))).toBe(43);
    await page.locator("#closeContextSidebar").click(); await page.goBack(); await ready(page);
    await expect(windows.locator(".source-run-state")).toHaveText("Collection paused");
});
for (const observed of ["while Copilot writes", "read once", "after another exchange's delayed receipt", "after a shared run's earlier receipt", "after another prompt's later turn"]) test(`Model tokens shows a response in progress only from entries Copilot adds to that response (${observed})`, { timeout: 45000 }, async t => {
    const text = "Collect the invented vendor links.", model = "example", interactionId = "vendor-run", messageId = "vendor-prompt", turnId = "vendor-turn";
    const at = (e, n) => ({ ...e, id: randomUUID(), timestamp: new Date(Date.now() - 20000 + n * 100).toISOString() });
    const reply = (apiCallId, data, run = interactionId, message = messageId, turn = turnId) => ({ type: "assistant.message", data: { apiCallId, turnId: turn, model, interactionId: run, originatingMessageId: message, ...data } });
    const receipt = (apiCallId, inputTokens, run = interactionId) => ({ type: "session.usage_record", data: { usage: { model, interactionId: run, apiCallId, inputTokens, outputTokens: 5 } } });
    // An earlier, completed exchange in the same chat; in one case Copilot reused this response's run ID for it.
    const earlierRun = observed === "after a shared run's earlier receipt" ? interactionId : "roster-run";
    const earlier = [{ type: "user.message", data: { content: "Open the invented roster.", messageId: "roster-prompt", interactionId: earlierRun, delivery: "idle" } },
        { type: "assistant.turn_start", data: { turnId: "roster-turn" } }, reply("roster", { phase: "final_answer", toolRequests: [] }, earlierRun, "roster-prompt", "roster-turn"),
        receipt("roster", 30, earlierRun), { type: "assistant.turn_end", data: { turnId: "roster-turn" } }];
    const opening = [{ type: "user.message", data: { content: text, messageId, interactionId, delivery: "idle" } }, { type: "assistant.turn_start", data: { turnId } },
        reply("first", { toolRequests: [{ toolCallId: "first-fetch" }] }), { type: "tool.execution_start", data: { toolCallId: "first-fetch", turnId, toolName: "workiq-fetch", arguments: {} } },
        { type: "tool.execution_complete", data: { toolCallId: "first-fetch", success: true } }, receipt("first", 40)];
    const more = [reply("second", { toolRequests: [{ toolCallId: "second-fetch" }] }),
        { type: "tool.execution_start", data: { toolCallId: "second-fetch", turnId, toolName: "workiq-fetch", arguments: {} } },
        { type: "tool.execution_complete", data: { toolCallId: "second-fetch", success: true } }, receipt("second", 50)];
    const end = [reply("answer", { phase: "final_answer", toolRequests: [] }), receipt("answer", 20), { type: "assistant.turn_end", data: { turnId } }];
    // A late copy of the earlier exchange's charge: it names that run and request, not this response.
    const unrelated = receipt("roster", 30, earlierRun);
    const initial = [...earlier, ...(observed === "read once" ? [...opening, ...more] : opening)].map(at);
    const { page, runtime, sessionRoot, sessionId } = await setup(t, { frontend: "react", profile: true, legacySource: true, activityEvents: initial,
        beforeStart: async ctx => { const collector = await createCollector(ctx, { timers: false }); try { await collector.collectNow(); } finally { await collector.close(); } } });
    const log = path.join(sessionRoot, sessionId, "events.jsonl"), reader = page.locator("[data-reader-section=usage]");
    // What the old card chip named, the reader's Token usage section now says first.
    const states = { "Unavailable": "WIRE has no verified token count for this prompt.",
        "Response in progress": "WIRE saw Copilot writing this response at", "No count yet": "WIRE last saw Copilot writing this response at" };
    const refresh = async () => {
        const collected = page.waitForResponse(r => new URL(r.url()).pathname === "/api/collection/now");
        await page.locator("#analyzeRefresh").click(); await collected; await ready(page);
    };
    const append = events => appendFile(log, events.map((e, n) => JSON.stringify(at(e, 300 + n))).join("\n") + "\n");
    const read = async (name, sentence, check) => {
        await openTokens(page, text);
        await expect(reader).toContainText(states[name]);
        await expect(reader.locator(".problem-message[data-usage-gap]")).toHaveCount(name === "Unavailable" ? 1 : 0);
        if (sentence) await expect(reader).toContainText(sentence);
        await expect(reader.getByRole("button", { name: "Check this chat log" })).toHaveCount(check ? 1 : 0);
        await page.locator("#closeContextSidebar").click();
    };
    await page.goto(runtime.url); await ready(page); await navigateMain(page, "analyze");
    if (observed === "after a shared run's earlier receipt" || observed === "after another prompt's later turn") {
        await append(observed === "after a shared run's earlier receipt" ? [unrelated]
            : [{ type: "assistant.turn_start", data: { turnId: "roster-late" } }, reply("roster-late", { toolRequests: [] }, earlierRun, "roster-prompt", "roster-late")]);
        await refresh();
        await read("Unavailable", null, true);
        await append(more); await refresh();
        await read("Response in progress", "WIRE saw Copilot writing this response at", false);
        return;
    }
    if (observed !== "while Copilot writes") {
        if (observed === "after another exchange's delayed receipt") await append([unrelated]);
        await refresh();
        await read("Unavailable", "The log shows the tool request, but not where the interaction ended.", true);
        return;
    }
    await append(more); await refresh();
    await read("Response in progress", "WIRE saw Copilot writing this response at", false);
    // Nothing new, or only another exchange's entry, is no evidence that the response ended or that it is still being written.
    await refresh();
    await read("No count yet", "hasn't seen it end. There's no token count to show yet.", false);
    await append([unrelated]); await refresh();
    await read("No count yet", "hasn't seen it end.", false);
    await append(more.slice(0, 2).map(e => e.type === "assistant.message" ? reply("third", { toolRequests: [{ toolCallId: "third-fetch" }] })
        : { ...e, data: { ...e.data, toolCallId: "third-fetch" } })); await refresh();
    await read("Response in progress", "WIRE saw Copilot writing this response at", false);
    await append([{ type: "tool.execution_complete", data: { toolCallId: "third-fetch", success: true } }, receipt("third", 10), ...end]); await refresh();
    await openTokens(page, text);
    await expect(reader.locator(".usage-lead").first()).toContainText("Input: 20 tokens this prompt brought into the conversation");
    await expect(reader).toContainText("Output: 20 tokens.");
    await expect.poll(() => tokenPairTotal(reader.locator(".usage-headline"))).toBe(140);
});