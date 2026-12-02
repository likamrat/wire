import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { privateFixture, chooseTheme } from "../support/helpers.mjs";

const chats = {
    files: { id: "33333333-3333-4333-8333-333333333331", title: "Invented budget files", prompt: "Find the invented budget files." },
    plan: { id: "33333333-3333-4333-8333-333333333332", title: "Invented planning chat", prompt: "Summarize the invented plan." },
    folder: { id: "33333333-3333-4333-8333-333333333333", title: "Invented folder check", prompt: "List the invented shared folder." },
};
const shots = process.env.WIRE_MISSING_RESULT_SHOTS;

// Invented history: a 1.5 MiB result an older collector missed, a result too large to read, a call
// Copilot never completed and a failure whose error format WIRE can't read.
function sourceEvents() {
    const now = Date.now() - 20000, connector = "cc-invented";
    const event = (id, type, data, offset) => ({ id, type, data, timestamp: new Date(now + offset).toISOString() });
    const start = (id, tool, args, offset) => event(id, "tool.execution_start", { toolCallId: id.replace("start", "call"),
        toolName: `${connector}-${tool}`, mcpServerName: connector, mcpToolName: tool, arguments: args }, offset);
    const blob = (id, bytes, offset) => {
        const text = JSON.stringify({ statusCode: 200, sizeBytes: bytes, base64Content: "A".repeat(Math.ceil(bytes * 4 / 3)) });
        return event(id, "tool.execution_complete", { toolCallId: id.replace("end", "call"), success: true, result: { content: text } }, offset);
    };
    const session = id => event(`session-${id}`, "session.start", { version: 1, sessionId: id }, 0);
    return {
        [chats.files.id]: [session(chats.files.id), event("prompt-files", "user.message", { content: chats.files.prompt }, 1),
            start("start-1", "fetch_blob", { path: "/me/drive/items/invented-budget/content" }, 2),
            start("start-2", "fetch_blob", { path: "/me/drive/items/invented-archive/content" }, 3),
            blob("end-1", 1500000, 10), blob("end-2", 3500000, 11)],
        [chats.plan.id]: [session(chats.plan.id), event("prompt-plan", "user.message", { content: chats.plan.prompt }, 1),
            start("start-3", "ask", { question: "Summarize the invented plan." }, 2)],
        [chats.folder.id]: [session(chats.folder.id), event("prompt-folder", "user.message", { content: chats.folder.prompt }, 1),
            start("start-4", "fetch", { entityUrls: ["/me/drive/root/children"] }, 2),
            event("end-4", "tool.execution_complete", { toolCallId: "call-4", success: false, error: { code: "failure",
                message: `MCP server '${connector}': ` + JSON.stringify({ sessionId: "invented", inspection: { state: "invented" } }) } }, 3)],
    };
}

test("each call without a usable result says what happened, why and what to do, and its offered action works", { timeout: 180000 }, async t => {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    try {
        db.exec(`PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT);
            CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);
            CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL, display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
        const sources = sourceEvents();
        for (const chat of Object.values(chats)) {
            db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(chat.id, chat.title, "chat", null, "local");
            for (const e of sources[chat.id].filter(e => e.type === "tool.execution_start")) {
                db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(chat.id, e.id, "Work IQ");
            }
            await mkdir(path.join(config.sessionRoot, chat.id), { recursive: true });
            await writeFile(path.join(config.sessionRoot, chat.id, "events.jsonl"), sources[chat.id].map(e => JSON.stringify(e) + "\n").join(""));
        }
    } finally { db.close(); }
    const collector = await createCollector(context, { timers: false });
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    for (let n = 0; n < 8 && (await collector.collectNow()).metrics.backlogBytes; n++);
    await collector.setEnabled(true);
    await collector.close();
    const collected = await loadBoardState(context);
    const call = id => collected.evidence.flatMap(r => r.toolCalls).find(c => c.toolCallId === id);
    assert.deepEqual(["call-1", "call-2", "call-3", "call-4"].map(id => call(id).reportedOutcome), ["succeeded", "unknown", "unknown", "failed"]);
    // An older collector left the 1.5 MiB result unread.
    await replaceEvidence(context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(c => c.toolCallId !== "call-1" ? c
        : { ...c, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null }) })),
    importCoverage: collected.importCoverage }));

    let access;
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false },
        createAccess: async () => access = await createCopilotRuntimeAccess(context) });
    const browser = await chromium.launch();
    try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 1000 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    const card = name => page.locator("#activityList article").filter({ hasText: name });

    const files = card(chats.files.prompt);
    const problem = files.locator(".card-problem-area");
    await expect(files).toContainText("Calls #1–2 · workiq-fetch_blob");
    await expect(problem).toContainText("WIRE couldn’t read these calls’ results. They may be in this chat’s history entries over 1 MiB");
    const look = files.getByRole("button", { name: "Look for these results again" });
    await expect(look).toBeVisible();
    await expect(card(chats.plan.prompt).locator(".card-problem-area"))
        .toContainText("Copilot didn’t record a result for this call. WIRE read the whole chat, so there’s nothing more to recover.");
    await expect(card(chats.plan.prompt).getByRole("button")).toHaveCount(0);
    await expect(card(chats.folder.prompt).locator(".card-problem-area"))
        .toContainText("The tool reported a failure, but WIRE couldn’t read the error it sent, so the reason wasn’t saved.");

    const capture = async name => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: false }); };
    for (const palette of ["petrol", "linen", "blue", "field", "midnight"]) for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await page.evaluate(value => { document.documentElement.dataset.evidencePalette = value; }, palette);
        await files.scrollIntoViewIfNeeded();
        if (shots) await files.screenshot({ path: path.join(shots, `card-unread-${palette}-${theme}.png`) });
        if (shots && palette === "petrol") {
            await card(chats.plan.prompt).screenshot({ path: path.join(shots, `card-none-${theme}.png`) });
            await card(chats.folder.prompt).screenshot({ path: path.join(shots, `card-failure-marker-${theme}.png`) });
        }
    }
    await chooseTheme(page, "light");
    await page.evaluate(() => { document.documentElement.dataset.evidencePalette = "petrol"; });

    // Keyboard: the action is a real button, reached with Tab from the outcome link, with a visible focus ring.
    await files.locator("a.card-outcome").focus();
    await page.keyboard.press("Tab");
    await expect(look).toBeFocused();
    expect(await look.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    if (shots) await files.screenshot({ path: path.join(shots, "card-unread-focus.png") });
    await page.keyboard.press("Enter");
    const dialog = page.locator("#recollectDialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#recollectStatus")).toContainText(`Selected “${chats.files.title}”`);
    await expect(page.locator("#recollectStatus")).toContainText("Nothing changes until you confirm.");
    await expect(page.locator("#recollectCorrections")).toBeChecked();
    await expect(page.locator(`#recollectSources input[value="${chats.files.id}"]`)).toBeChecked();
    await expect(page.locator("#recollectSources input:checked")).toHaveCount(1);
    await capture("dialog-prefilled");
    const previewed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/preview");
    await page.locator("#recollectPreview").click();
    assert.equal((await (await previewed).json()).counts.verifiedCompletions, 1);
    await capture("dialog-preview");
    const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/confirm");
    await page.locator("#recollectConfirm").click();
    assert.equal((await (await confirmed).json()).phase, "complete");
    await capture("dialog-complete");
    await page.locator("#recollectClose").click();

    const restored = (await loadBoardState(context)).evidence.flatMap(r => r.toolCalls);
    assert.deepEqual(restored.find(c => c.toolCallId === "call-1"), call("call-1"));
    assert.equal(restored.find(c => c.toolCallId === "call-2").reportedOutcome, "unknown");
    await page.reload();
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await expect(files).toContainText("Call #2 · workiq-fetch_blob");
    await expect(files.locator(".card-problem-area")).toContainText("WIRE couldn’t read this call’s result.");
    if (shots) await files.screenshot({ path: path.join(shots, "card-after-restore.png") });

    await files.getByRole("link", { name: /without a recorded result/ }).click();
    const row = page.locator('[data-tool-call-id="call-2"]');
    await expect(row).toContainText("This chat’s Copilot history has 2 entries over 1 MiB");
    await expect(row.getByRole("button", { name: "Look for this result again" })).toBeVisible();
    await page.waitForTimeout(400);
    await capture("reader-unread-light");
    await chooseTheme(page, "dark");
    await capture("reader-unread-dark");
    assert.deepEqual(errors, []);
    } finally { await browser.close(); await runtime.close(); await access?.close(); }
});
