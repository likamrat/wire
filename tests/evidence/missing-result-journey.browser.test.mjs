import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createCopilotRuntimeAccess } from "../../lib/runtime-access.mjs";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadHistoryChecks } from "../../lib/history-checks.mjs";
import { privateFixture, chooseTheme } from "../support/helpers.mjs";

const chats = {
    files: { id: "33333333-3333-4333-8333-333333333331", title: "Invented budget files", prompt: "Find the invented budget files." },
    plan: { id: "33333333-3333-4333-8333-333333333332", title: "Invented planning chat", prompt: "Summarize the invented plan." },
    folder: { id: "33333333-3333-4333-8333-333333333333", title: "Invented folder check", prompt: "List the invented shared folder." },
    stopped: { id: "33333333-3333-4333-8333-333333333334", title: "Invented stopped request", prompt: "Ask about the invented roadmap." },
    tooLarge: { id: "33333333-3333-4333-8333-333333333335", title: "Invented video export", prompt: "Fetch the invented launch video." },
    field: { id: "33333333-3333-4333-8333-333333333336", title: "Invented slides", prompt: "Fetch the invented slide deck." },
    unmatched: { id: "33333333-3333-4333-8333-333333333337", title: "Invented spreadsheet", prompt: "Fetch the invented forecast sheet." },
};
const shots = process.env.WIRE_MISSING_RESULT_SHOTS;

// Invented history: a 1.5 MiB result an older collector missed, a result over 4 MiB in a field WIRE doesn't
// recognize, a call Copilot never completed and a failure whose error format WIRE can't read.
function sourceEvents() {
    const now = Date.now() - 60000, connector = "cc-invented";
    const event = (id, type, data, offset) => ({ id, type, data, timestamp: new Date(now + offset).toISOString() });
    const start = (id, tool, args, offset) => event(id, "tool.execution_start", { toolCallId: id.replace("start", "call"),
        toolName: `${connector}-${tool}`, mcpServerName: connector, mcpToolName: tool, arguments: args }, offset);
    const blob = (id, bytes, offset, extra = {}) => {
        const text = JSON.stringify({ statusCode: 200, sizeBytes: bytes, base64Content: "A".repeat(Math.ceil(bytes * 4 / 3)) });
        return event(id, "tool.execution_complete", { toolCallId: id.replace("end", "call"), success: true, result: { content: text }, ...extra }, offset);
    };
    const session = id => event(`session-${id}`, "session.start", { version: 1, sessionId: id }, 0);
    return {
        [chats.files.id]: [session(chats.files.id), event("prompt-files", "user.message", { content: chats.files.prompt }, 1),
            start("start-1", "fetch_blob", { path: "/me/drive/items/invented-budget/content" }, 2),
            start("start-2", "fetch_blob", { path: "/me/drive/items/invented-archive/content" }, 3),
            blob("end-1", 1500000, 10), blob("end-2", 3500000, 11, { laterCopilotField: "invented" })],
        [chats.plan.id]: [session(chats.plan.id), event("prompt-plan", "user.message", { content: chats.plan.prompt }, 1),
            start("start-3", "ask", { question: "Summarize the invented plan." }, 2)],
        [chats.folder.id]: [session(chats.folder.id), event("prompt-folder", "user.message", { content: chats.folder.prompt }, 1),
            start("start-4", "fetch", { entityUrls: ["/me/drive/root/children"] }, 2),
            event("end-4", "tool.execution_complete", { toolCallId: "call-4", success: false, error: { code: "failure",
                message: `MCP server '${connector}': ` + JSON.stringify({ sessionId: "invented", inspection: { state: "invented" } }) } }, 3)],
        // The person stopped the request 22 seconds into the call; Copilot records the stop, not a completion.
        [chats.stopped.id]: [session(chats.stopped.id), event("prompt-stopped", "user.message", { content: chats.stopped.prompt }, 1),
            start("start-5", "ask", { question: "Ask about the invented roadmap." }, 2),
            event("abort-5", "abort", { reason: "user_initiated" }, 22002),
            event("turn-end-5", "assistant.turn_end", { turnId: "turn-5" }, 22003)],
        // Large results normal collection now reads but can't use: an entry over 64 MiB, an unrecognized field,
        // and a result whose recorded parent isn't in the chat, so it can't be matched to its call.
        [chats.tooLarge.id]: [session(chats.tooLarge.id), event("prompt-large", "user.message", { content: chats.tooLarge.prompt }, 1),
            start("start-6", "fetch_blob", { path: "/me/drive/items/invented-video/content" }, 2), blob("end-6", 51000000, 10)],
        [chats.field.id]: [session(chats.field.id), event("prompt-field", "user.message", { content: chats.field.prompt }, 1),
            start("start-7", "fetch_blob", { path: "/me/drive/items/invented-slides/content" }, 2), blob("end-7", 1500000, 10, { laterCopilotField: "invented" })],
        [chats.unmatched.id]: [session(chats.unmatched.id), event("prompt-unmatched", "user.message", { content: chats.unmatched.prompt }, 1),
            start("start-8", "fetch_blob", { path: "/me/drive/items/invented-sheet/content" }, 2),
            { ...blob("end-8", 1500000, 10), parentId: "invented-missing-hook" }],
    };
}

test("each call without a usable result says what happened, why and what to do, and its offered action works", { timeout: 180000 }, async t => {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    let sources;
    try {
        db.exec(`PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT);
            CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);
            CREATE TABLE session_managed_mcp_event_display_names(session_id TEXT NOT NULL, event_id TEXT NOT NULL, display_name TEXT NOT NULL, PRIMARY KEY(session_id,event_id))`);
        sources = sourceEvents();
        for (const chat of Object.values(chats)) {
            db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(chat.id, chat.title, "chat", null, "local");
            for (const e of sources[chat.id].filter(e => e.type === "tool.execution_start")) {
                db.prepare("INSERT INTO session_managed_mcp_event_display_names VALUES(?,?,?)").run(chat.id, e.id, "Work IQ");
            }
            await mkdir(path.join(config.sessionRoot, chat.id), { recursive: true });
            // The video result arrives after WIRE first read its chat, as a chat grows.
            const written = chat === chats.tooLarge ? sources[chat.id].slice(0, -1) : sources[chat.id];
            await writeFile(path.join(config.sessionRoot, chat.id, "events.jsonl"), written.map(e => JSON.stringify(e) + "\n").join(""));
        }
    } finally { db.close(); }
    const collector = await createCollector(context, { timers: false });
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    for (let n = 0; n < 12 && (await collector.collectNow()).metrics.backlogBytes; n++);
    await appendFile(path.join(config.sessionRoot, chats.tooLarge.id, "events.jsonl"), JSON.stringify(sources[chats.tooLarge.id].at(-1)) + "\n");
    for (let n = 0; n < 12 && (await collector.collectNow()).metrics.backlogBytes; n++);
    await collector.setEnabled(true);
    await collector.close();
    const collected = await loadBoardState(context);
    const call = id => collected.evidence.flatMap(r => r.toolCalls).find(c => c.toolCallId === id);
    assert.deepEqual(["call-1", "call-2", "call-3", "call-4", "call-6", "call-7", "call-8"].map(id => call(id).reportedOutcome),
        ["succeeded", "unknown", "unknown", "failed", "unknown", "unknown", "unknown"]);
    // An older collector left the 1.5 MiB result unread, and read neither large entry in that chat.
    await replaceEvidence(context, records => ({ records: records.map(record => ({ ...record, toolCalls: record.toolCalls.map(c => c.toolCallId !== "call-1" ? c
        : { ...c, reportedOutcome: "unknown", toolSucceeded: null, completionEventId: null, completedAt: null, durationMs: null }) })),
    importCoverage: { ...collected.importCoverage, roster: collected.importCoverage.roster.map(row => row.sessionId !== chats.files.id ? row
        : { ...row, diagnostics: Object.fromEntries(Object.entries(row.diagnostics ?? {}).filter(([key]) => !key.startsWith("large"))) }) } }));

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

    const files = card(chats.files.prompt), problemOf = node => node.locator(".card-problem-area");
    const kindOf = node => problemOf(node).locator(".card-problem-kind");
    // The chip's arrow follows words that say what it opens; the Problem row names the tool and what happened.
    await expect(files.locator("a.card-outcome")).toContainText("Open Calls #1–2");
    const problem = problemOf(files);
    await expect(problem.locator(".card-problem-tool")).toHaveText("workiq-fetch_blob");
    await expect(kindOf(files)).toHaveText("Result not read: in a history entry WIRE may have skipped");
    await expect(problem).toContainText("This chat’s Copilot history has 2 entries over 1 MiB, and WIRE kept no note of whether it read them when it collected that part of the chat.");
    await expect(problem).toContainText("Nothing changes until you confirm.");
    const look = files.getByRole("button", { name: "Look for these 2 results again" });
    await expect(look).toBeVisible();
    // An app chat's card names the one cause that applies, says what's possible, and offers no check that can't help.
    const tooLarge = card(chats.tooLarge.prompt), field = card(chats.field.prompt), unmatched = card(chats.unmatched.prompt);
    await expect(kindOf(tooLarge)).toHaveText("Result not read: in a history entry over 64 MiB");
    await expect(problemOf(tooLarge)).toContainText("This chat’s Copilot history has 1 entry over 64 MiB, more than WIRE reads, and the result may be in it.");
    await expect(problemOf(field)).toContainText("A large entry in this chat’s Copilot history uses a field WIRE doesn’t recognize, so WIRE didn’t read it");
    await expect(problemOf(field)).toContainText("This version of WIRE can’t recover it.");
    await expect(kindOf(field)).toHaveText("Result not read: entry with a field WIRE doesn’t recognize");
    await expect(kindOf(unmatched)).toHaveText("Result didn’t match its call");
    await expect(problemOf(unmatched)).toContainText("a result WIRE couldn’t match to its call’s recorded start and steps");
    for (const node of [tooLarge, field, unmatched]) {
        await expect(problemOf(node)).toContainText("Copilot’s reply in that chat may show what the tool returned.");
        await expect(problemOf(node)).not.toContainText("skips");
        await expect(node.getByRole("button", { name: /Look for/ })).toHaveCount(0);
    }
    const plan = card(chats.plan.prompt), folder = card(chats.folder.prompt), stopped = card(chats.stopped.prompt);
    await expect(kindOf(stopped)).toHaveText("Request stopped before the tool finished");
    await expect(problemOf(stopped)).toContainText("stopped from the chat (user_initiated) 22 seconds after the call started");
    await expect(stopped.getByRole("button")).toHaveCount(0);
    await expect(kindOf(plan)).toHaveText("Copilot didn’t record a result");
    await expect(problemOf(plan)).toContainText("There’s nothing more for WIRE to recover.");
    await expect(plan.getByRole("button")).toHaveCount(0);
    await expect(folder.locator("a.card-outcome")).toContainText("Open Call #1");
    await expect(problemOf(folder).locator(".card-problem-tool")).toHaveText("workiq-fetch");
    await expect(kindOf(folder)).toHaveText("No recorded reason");
    await expect(problemOf(folder)).toContainText("WIRE couldn’t read the error it sent, so the reason wasn’t saved.");

    const capture = async name => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: false }); };
    // Analyze's No result recorded reading groups the same classes, including the stopped request.
    await page.getByRole("region", { name: "Tool call results", exact: true })
        .getByRole("link", { name: /^No result recorded: .* View matching records/ }).click();
    const summary = page.locator('[data-view-key="problem:unknown-results"]');
    await expect(summary.locator('[data-missing-result="stopped"]')).toContainText("The request was stopped before 1 call finished.");
    await expect(summary.locator('[data-missing-result="uncounted"]').getByRole("button", { name: "Look for these 2 results again" })).toBeVisible();
    await expect(summary.locator('[data-missing-result="over-limit"]')).toContainText("has entries over 64 MiB, more than WIRE reads");
    await expect(summary.locator('[data-missing-result="unknown-field"]')).toContainText("use a field WIRE doesn’t recognize");
    await expect(summary.locator('[data-missing-result="unmatched"]')).toContainText("couldn’t match to their calls’ recorded start and steps");
    for (const kind of ["over-limit", "unknown-field", "unmatched"]) await expect(summary.locator(`[data-missing-result="${kind}"]`).getByRole("button")).toHaveCount(0);
    await expect(summary).not.toContainText("skips during normal collection");
    await capture("analyze-no-result-summary");
    await page.goBack();
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        for (const [name, node] of [["unread", files], ["none", plan], ["failure-marker", folder], ["stopped", stopped],
            ["over-limit", tooLarge], ["unknown-field", field], ["unmatched", unmatched]]) {
            await node.scrollIntoViewIfNeeded();
            if (shots) await node.screenshot({ path: path.join(shots, `card-${name}-${theme}.png`) });
        }
    }
    await chooseTheme(page, "light");

    // The reader repeats the call's action; closing the reader still works and leaves no page error.
    await files.locator("a.card-outcome").click();
    await expect(page.locator('[data-tool-call-id="call-1"]').getByRole("button", { name: "Look for this result again" })).toBeVisible();
    await page.locator("#closeContextSidebar").click();
    await expect(page.locator("#contextSidebar[open]")).toHaveCount(0);
    assert.deepEqual(errors, []);
    // Keyboard: the action is a real button, reached with Tab from the outcome link, with a visible focus ring.
    await files.locator("a.card-outcome").focus();
    await page.keyboard.press("Tab");
    await expect(look).toBeFocused();
    expect(await look.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    if (shots) await files.screenshot({ path: path.join(shots, "card-unread-focus.png") });
    // The Copilot app keeps saving its chats while WIRE reads the list: the card's chat and day wait for a working read.
    let refusedList = 0;
    await page.route("**/api/recollection/sources", route => refusedList++ ? route.fallback() : route.fulfill({ status: 409,
        json: { code: "COLLECTION_SOURCE_CHANGED", error: "The Copilot app kept saving changes to its chats while WIRE read the list, even after WIRE read it again." } }));
    await page.keyboard.press("Enter");
    const dialog = page.locator("#recollectDialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#recollectStatus")).toContainText("WIRE couldn’t read the list of chats to check. The Copilot app kept saving changes");
    await expect(page.locator("#recollectStatus")).toContainText("Choose Read chats again. The chat and dates you chose stay selected when the list loads.");
    if (shots) await dialog.screenshot({ path: path.join(shots, "dialog-list-refused.png") });
    if (shots) for (const theme of ["dark", "light"]) {
        await page.evaluate(value => { document.documentElement.dataset.evidenceTheme = value; }, theme);
        await dialog.screenshot({ path: path.join(shots, `dialog-list-refused-${theme}.png`) });
    }
    await expect(page.locator("#recollectScopeFields")).toBeHidden();
    await page.getByRole("button", { name: "Read chats again", exact: true }).click();
    await expect(page.getByRole("button", { name: "Read chats again", exact: true })).toBeHidden();
    assert.equal(refusedList, 2);
    await page.unroute("**/api/recollection/sources");
    await expect(page.locator("#recollectTitle")).toHaveText("Check chats for missing calls");
    await expect(page.locator("#recollectStatus")).toContainText(`Selected “${chats.files.title}”`);
    await expect(page.locator("#recollectStatus")).toContainText("Nothing changes until you confirm.");
    await expect(page.locator("#recollectCorrections")).toBeChecked();
    await expect(page.locator(`#recollectSources input[value="${chats.files.id}"]`)).toBeChecked();
    await expect(page.locator("#recollectSources input:checked")).toHaveCount(1);
    await capture("dialog-prefilled");
    const previewed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/recollection/preview");
    await page.locator("#recollectPreview").click();
    const preview = await (await previewed).json();
    assert.equal(preview.counts.verifiedCompletions, 1);
    assert.deepEqual(preview.stillMissing.map(({ toolCallId, outcome, fields }) => [toolCallId, outcome, fields]),
        [["call-2", "unknown-fields", ["data.laterCopilotField"]]]);
    await expect(page.locator("#recollectSummary")).toContainText("1 may be in entries with fields WIRE doesn't recognize (data.laterCopilotField)");
    assert.equal((await loadHistoryChecks(context.dataDir)).size, 0, "Preview only reads; the card changes on Confirm");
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
    // The check already came back without call 2's result, so the card says what it found and offers nothing more.
    await expect(files.locator("a.card-outcome")).toContainText("Open Call #2");
    await expect(problemOf(files).locator(".card-problem-tool")).toHaveText("workiq-fetch_blob");
    await expect(kindOf(files)).toHaveText("Checked: entries with fields WIRE doesn’t recognize");
    await expect(problemOf(files)).toContainText("Check chats for missing calls read this chat’s history on");
    await expect(problemOf(files)).toContainText("a field WIRE doesn’t recognize (data.laterCopilotField)");
    await expect(problemOf(files)).toContainText("If a later version can, this card offers the check again.");
    await expect(files.getByRole("button")).toHaveCount(0);
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await files.scrollIntoViewIfNeeded();
        if (shots) await files.screenshot({ path: path.join(shots, `card-after-check-${theme}.png`) });
    }
    await chooseTheme(page, "light");

    await files.getByRole("link", { name: /without a recorded result/ }).click();
    const row = page.locator('[data-tool-call-id="call-2"]');
    await expect(row).toContainText("a field WIRE doesn’t recognize (data.laterCopilotField)");
    await expect(row.getByRole("button", { name: /Look for/ })).toHaveCount(0);
    await page.waitForTimeout(400);
    await capture("reader-checked-light");
    await chooseTheme(page, "dark");
    await capture("reader-checked-dark");
    // A check of the chat whose result can't be matched names what differed, after Confirm.
    const origin = new URL(runtime.url).origin;
    const post = async (url, input, auth) => {
        const res = await fetch(origin + url, { method: "POST", body: JSON.stringify(input), headers: { Origin: origin,
            "Content-Type": "application/json", "X-Wire-Session-Protocol": "1", ...(auth ? { "X-Board-Capability": auth } : {}) } });
        const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); return body;
    };
    const panel = (await post("/api/session", {})).capability, day = call("call-8").startedAt.slice(0, 10);
    const checked = await post("/api/recollection/preview", { sourceSessionIds: [chats.unmatched.id], from: day, to: day,
        timeContext: { timeZone: "UTC", locale: "en-US" }, restorePrompts: false, correctExisting: true }, panel);
    assert.deepEqual(checked.stillMissing.map(({ outcome, rejection }) => [outcome, rejection]),
        [["unmatched", { reason: "unresolved-parent-chain", rule: "parent-not-found", hop: 1 }]]);
    assert.equal((await post("/api/recollection/confirm", { operationId: checked.operationId, confirmed: true }, panel)).phase, "complete");
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    await expect(problemOf(unmatched)).toContainText("but a step Copilot recorded between the call and its result isn’t in the chat’s history (parent-not-found), so WIRE didn’t use it.");
    for (const theme of ["light", "dark"]) {
        await chooseTheme(page, theme);
        await unmatched.scrollIntoViewIfNeeded();
        if (shots) await unmatched.screenshot({ path: path.join(shots, `card-unmatched-checked-${theme}.png`) });
    }
    assert.deepEqual(errors, []);
    } finally { await browser.close(); await runtime.close(); await access?.close(); }
});
