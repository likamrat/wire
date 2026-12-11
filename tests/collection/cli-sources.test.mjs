import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectWslCli, discoverCliRoster, isManagedCliWorkIq, passwdHome, qualifiedSessionId, rawSessionId, sessionOrigin } from "../../lib/cli-sources.mjs";
import { selectExportSnapshot } from "../../lib/export-selection.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { recollectionFixture, addWslChat } from "./recollection-fixture.mjs";

const managed = {
    toolName: "github-copilot-connector-d0750c651cd16d6e8896-fetch", mcpToolName: "fetch",
    mcpServerName: "github-copilot-connector-d0750c651cd16d6e8896", mcpConfigServerName: "github-copilot-connector-d0750c651cd16d6e8896",
    mcpConfigSource: "managed", mcpServerDisplayName: "Work IQ",
};

test("Windows and WSL CLI model receipts around large tool results reach Analyze", async t => {
    const f = await recollectionFixture(t), cliSources = {};
    for (const origin of ["cli-windows", "cli-wsl"]) {
        const sessionRoot = path.join(f.root, origin, "session-state"), dir = path.join(sessionRoot, f.sourceId);
        cliSources[origin] = { sessionRoot, paused: false };
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, "workspace.yaml"), `id: ${f.sourceId}\nclient_name: github/cli\nname: Invented CLI chat\n`);
        const events = [], event = (type, data) => {
            const n = events.length, e = { id: `e-${n}`, type, data, timestamp: new Date(Date.parse(f.firstDay + "T12:00:00Z") + n * 1000).toISOString() };
            events.push(e); return e;
        };
        event("session.start", { sessionId: f.sourceId, version: 1 });
        const windows = origin === "cli-windows", model = "example", interactionId = "run", messageId = "msg", turnId = "turn", toolCallId = "fetch";
        const reply = (apiCallId, extra) => event("assistant.message", { apiCallId, interactionId, originatingMessageId: messageId, turnId, model, ...extra });
        const receipt = (apiCallId, inputTokens) => event("session.usage_record", { usage: {
            model, apiCallId, interactionId, inputTokens, cacheReadTokens: 6, cacheWriteTokens: 1, outputTokens: 7,
            accounting: { usageId: apiCallId, sourceSessionId: f.sourceId },
        } });
        event("user.message", { content: `Invented ${origin}`, messageId, interactionId, delivery: "idle" });
        reply("request", { toolRequests: windows ? [{ toolCallId }] : [{ toolCallId }, { toolCallId: "other" }] }); receipt("request", windows ? 19 : 23);
        const start = event("tool.execution_start", { ...managed, turnId, toolCallId, arguments: { entityUrls: ["/me/messages"] } });
        const hook = event("hook.start", { hookInvocationId: "tool-done", hookType: "postToolUse", input: { sessionId: f.sourceId, toolArgs: start.data.arguments } });
        hook.parentId = start.id;
        const hookEnd = event("hook.end", { hookInvocationId: "tool-done", hookType: "postToolUse", success: true }); hookEnd.parentId = hook.id;
        const content = windows ? "x".repeat(4600 * 1024) : "the visible CLI response";
        const structuredContent = windows ? {} : Array.from({ length: 22000 }, () => ({ type: "text", text: "Invented structured result body, not a model charge." }));
        event("tool.execution_complete", { success: true, turnId, toolCallId, interactionId, result: { content, structuredContent } }).parentId = hookEnd.id;
        if (!windows) {
            event("tool.execution_start", { ...start.data, toolCallId: "other" });
            event("tool.execution_complete", { success: true, turnId, toolCallId: "other", interactionId, result: {
                content: "same run, but the hook belongs to the first call", structuredContent,
            } }).parentId = hookEnd.id;
        }
        reply("answer", { phase: "final_answer", content: "Done.", toolRequests: [] }); receipt("answer", 10);
        const end = event("assistant.turn_end", { turnId });
        event("session.completion_receipt", { schemaVersion: 1, stopReason: "natural", eventRange: { startEventId: events[1].id, endEventId: end.id }, sourceEventId: end.id });
        await writeFile(path.join(dir, "events.jsonl"), events.map(e => JSON.stringify(e) + "\n").join(""));
    }
    const { config, configVersion } = await f.collector.status();
    await f.collector.configure({ appDbPath: config.appDbPath, sessionRoot: config.sessionRoot, approved: true, enabled: false, windowDays: 7, pollSeconds: 5,
        cliSources, expectedConfigVersion: configVersion });
    for (let i = 0; i < 6; i++) if (!(await f.collector.collectNow()).metrics.backlogBytes) break;
    const read = async () => (await currentStatePayload(f.context, await loadBoardState(f.context))).scenarios.filter(s => s.sourceOrigin?.startsWith("cli-"))
        .map(s => [s.sourceSessionId, s.usage?.total ?? s.usageGap, s.usage?.tokens, s.usage?.steps.length,
            s.toolCalls[0].reportedOutcome, s.toolCalls[0].completionEventId, s.toolCalls[0].durationMs, s.toolCalls[0].returnedTextBytes,
            s.toolCalls.slice(1).map(c => [c.reportedOutcome, c.completionEventId, c.returnedTextBytes])]).sort();
    const expected = [
        [qualifiedSessionId("cli-windows", f.sourceId), 43, { freshInput: 15, cacheRead: 12, cacheWrite: 2, output: 14 }, 2, "succeeded", "e-7", 3000, 4600 * 1024, []],
        [qualifiedSessionId("cli-wsl", f.sourceId), 47, { freshInput: 19, cacheRead: 12, cacheWrite: 2, output: 14 }, 2, "succeeded", "e-7", 3000, Buffer.byteLength("the visible CLI response"), [["unknown", null, undefined]]],
    ];
    assert.deepEqual(await read(), expected);
    await f.restart(); await f.collector.collectNow(); assert.deepEqual(await read(), expected);
});

test("a managed CLI connector counts as Work IQ only with GitHub-managed identity, never by display name alone", () => {
    assert.equal(isManagedCliWorkIq(managed), true);
    // An unrelated server that reuses the display name is not Work IQ.
    assert.equal(isManagedCliWorkIq({ ...managed, mcpConfigSource: "user", mcpServerName: "my-notes", mcpConfigServerName: "my-notes", toolName: "my-notes-fetch" }), false);
    assert.equal(isManagedCliWorkIq({ ...managed, mcpConfigSource: "plugin" }), false);
    assert.equal(isManagedCliWorkIq({ ...managed, mcpConfigServerName: "github-copilot-connector-ffffffffffffffffffff" }), false);
    assert.equal(isManagedCliWorkIq({ ...managed, toolName: "fetch" }), false);
    assert.equal(isManagedCliWorkIq({ ...managed, mcpServerDisplayName: "Calendar" }), false);
});

test("a CLI chat whose folder the CLI deleted is hidden by default, shown labeled when that source's switch is on, and never removed", async t => {
    const f = await recollectionFixture(t), cli = await addWslChat(f);
    const shown = async () => (await currentStatePayload(f.context, await loadBoardState(f.context))).scenarios
        .filter(s => s.sourceSessionId === cli).map(s => s.chatState ?? "active");
    assert.deepEqual(await shown(), ["active"]);
    const { config } = await f.collector.status(), cliRoot = config.cliSources["cli-wsl"].sessionRoot;
    // `/session delete` in the CLI removes the chat's folder; nothing else marks it.
    await rm(path.join(cliRoot, f.sourceId), { recursive: true, force: true });
    await f.collector.collectNow();
    assert.deepEqual(await shown(), [], "Hidden while Include deleted chats is off for this source");
    const kept = (await loadBoardState(f.context)).evidence.filter(record => record.sourceSessionId === cli);
    assert.equal(kept.length, 1, "Hiding never removes the record");
    // The app's own switch doesn't show CLI chats; the CLI source's switch does, and a later save without it keeps it.
    const save = async change => {
        const { config: current, configVersion } = await f.collector.status();
        await f.collector.configure({ appDbPath: current.appDbPath, sessionRoot: current.sessionRoot, approved: true, enabled: false, windowDays: 7, pollSeconds: 5,
            ...change(current), expectedConfigVersion: configVersion });
    };
    await save(() => ({ deletedChats: true }));
    assert.deepEqual(await shown(), []);
    await save(current => ({ cliSources: { "cli-wsl": { sessionRoot: current.cliSources["cli-wsl"].sessionRoot, paused: false, deletedChats: true } } }));
    assert.deepEqual(await shown(), ["deleted"]);
    await save(current => ({ pollSeconds: 15, cliSources: { "cli-wsl": { sessionRoot: current.cliSources["cli-wsl"].sessionRoot, paused: false } } }));
    assert.equal((await f.collector.status()).config.cliSources["cli-wsl"].deletedChats, true);
    // A folder WIRE can't list completely this time keeps the last known state instead of guessing.
    await rm(cliRoot, { recursive: true, force: true });
    await f.collector.collectNow();
    assert.deepEqual(await shown(), ["deleted"]);
});

test("the same session ID on Windows and WSL stays two chats", () => {
    const id = "516d2a07-1111-4222-8333-944455556666";
    const windows = qualifiedSessionId("cli-windows", id), wsl = qualifiedSessionId("cli-wsl", id);
    assert.notEqual(windows, wsl);
    assert.deepEqual([sessionOrigin(windows), sessionOrigin(wsl), sessionOrigin(id)], ["cli-windows", "cli-wsl", "app"]);
    assert.deepEqual([rawSessionId(windows), rawSessionId(wsl), rawSessionId(id)], [id, id, id]);
});

test("a shared folder gives the CLI only chats the app doesn't list and the CLI wrote; an incomplete app list gives it none", async t => {
    const home = await mkdtemp(path.join(os.tmpdir(), "wire-cli-")), root = path.join(home, "session-state");
    t.after(() => rm(home, { recursive: true, force: true }));
    const chat = async (id, client) => {
        await mkdir(path.join(root, id), { recursive: true });
        await writeFile(path.join(root, id, "workspace.yaml"), `id: ${id}\n${client ? `client_name: ${client}\n` : ""}name: Invented chat\ncwd: /work/invented\n`);
        await writeFile(path.join(root, id, "events.jsonl"), "");
    };
    const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002",
        "00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004"];
    await chat(ids[0], "github/cli");          // CLI chat
    await chat(ids[1], "github/cli");          // listed by the app: the app's
    await chat(ids[2], "github/autopilot");    // another client
    await chat(ids[3]);                        // older CLI without a client name
    const app = { roster: [{ sessionId: ids[1] }], counts: { skippedByLimit: 0 } };
    const shared = await discoverCliRoster("cli-windows", { sessionRoot: root, paused: false }, app, { appSessionRoot: root });
    assert.deepEqual(shared.roster.map(row => row.sessionId), [qualifiedSessionId("cli-windows", ids[0])]);
    const incomplete = await discoverCliRoster("cli-windows", { sessionRoot: root, paused: false }, { ...app, counts: { skippedByLimit: 1 } }, { appSessionRoot: root });
    assert.equal(incomplete.state, "app-list-incomplete");
    assert.equal(incomplete.roster.length, 0);
    // Past the app's bounded list its chats are named by ID only: with every one named (an ID no folder can carry aside), the list
    // is complete, and a named chat stays the app's even when the CLI wrote it.
    const beyond = { ...app, archivedBeyondLimit: [ids[1]], roster: [], counts: { skippedByLimit: 2, skippedInvalidIds: 1 } };
    const named = await discoverCliRoster("cli-windows", { sessionRoot: root, paused: false }, beyond, { appSessionRoot: root });
    assert.deepEqual(named.roster.map(row => row.sessionId), [qualifiedSessionId("cli-windows", ids[0])]);
    const unnamed = await discoverCliRoster("cli-windows", { sessionRoot: root, paused: false }, { ...beyond, counts: { skippedByLimit: 3, skippedInvalidIds: 1 } }, { appSessionRoot: root });
    assert.equal(unnamed.state, "app-list-incomplete");
    // A separate home without the app also owns older CLI chats that recorded no client name.
    const own = await discoverCliRoster("cli-wsl", { sessionRoot: root, paused: false }, app, { appSessionRoot: path.join(os.tmpdir(), "elsewhere", "session-state") });
    assert.deepEqual(own.roster.map(row => rawSessionId(row.sessionId)), [ids[0], ids[1], ids[3]]);
    const paused = await discoverCliRoster("cli-wsl", { sessionRoot: root, paused: true }, app, {});
    assert.equal(paused.state, "paused");
    assert.equal(paused.roster.length, 0);
});

test("WSL detection reads only a running distribution, at its default user's home", async () => {
    const reads = [], checked = [];
    const passwd = "root:x:0:0:root:/root:/bin/bash\nfirst:x:1001:1001::/home/first:/bin/sh\nchosen:x:1000:1000::/home/chosen:/bin/zsh\n";
    const deps = (running, cliHomes) => ({
        running: async () => running,
        registrations: async () => ({ preferred: "{b}", distributions: [
            { id: "{a}", name: "Stopped", uid: 1000 }, { id: "{b}", name: "Invented", uid: 1000 }] }),
        readPasswd: async distro => { reads.push(distro); return passwd; },
        isCliHome: async root => { checked.push(root); return cliHomes.includes(root); },
    });
    const chosen = "\\\\wsl.localhost\\Invented\\home\\chosen\\.copilot\\session-state";
    const other = "\\\\wsl.localhost\\Invented\\home\\first\\.copilot\\session-state";
    assert.deepEqual(await detectWslCli(deps(["Invented"], [chosen, other])), { sessionRoot: chosen, available: true });
    // Another user's CLI is never picked when the default user has none.
    assert.deepEqual(await detectWslCli(deps(["Invented"], [other])), { sessionRoot: null, available: false, reason: "not-found" });
    assert.deepEqual(reads, ["Invented", "Invented"]);
    assert.deepEqual(checked, [chosen, chosen]);
    // A stopped distribution is never read, so it is never started.
    assert.deepEqual(await detectWslCli(deps([], [chosen])), { sessionRoot: null, available: false, reason: "wsl-not-running" });
    assert.deepEqual(reads, ["Invented", "Invented"]);
    assert.equal(passwdHome(passwd, 1001), "/home/first");
    assert.equal(passwdHome(passwd, 4242), null);
});
test("a report's source choice narrows GitHub interactions and is frozen in its scope; without one every source stays", () => {
    const record = (scenarioId, sourceOrigin) => ({
        scenarioId, sourceSessionId: sourceOrigin ? `${sourceOrigin}.00000000-0000-4000-8000-00000000000${scenarioId.at(-1)}` : `00000000-0000-4000-8000-00000000000${scenarioId.at(-1)}`,
        sourceHost: "copilot-app", ...(sourceOrigin ? { sourceOrigin } : {}), workloadKind: "recorded-history", workflowState: "captured",
        userPrompt: { text: "Invented prompt", sourceEventId: `e-${scenarioId}`, authorship: { actor: "user", basis: "recorded" } },
        toolCalls: [{ tool: "workiq-fetch", toolCallId: `c-${scenarioId}`, startEventId: `s-${scenarioId}`, startedAt: "2026-11-20T10:00:00.000Z", status: "completed", success: true }],
        graphActivities: [], httpRecords: [],
    });
    const scenarios = [record("r1"), record("r2", "cli-windows"), record("r3", "cli-wsl")];
    const all = selectExportSnapshot(scenarios, { kind: "all", revision: 1 }, 1);
    assert.equal(all.scope.origins, undefined);
    const wsl = selectExportSnapshot(scenarios, { kind: "all", revision: 1, origins: ["cli-wsl"] }, 1);
    assert.deepEqual(wsl.records.map(item => item.scenarioId), ["r3"]);
    assert.deepEqual(wsl.scope.origins, ["cli-wsl"]);
    assert.equal(wsl.scope.sourceExcludedRequestGroups, all.records.length - 1);
    assert.throws(() => selectExportSnapshot(scenarios, { kind: "all", revision: 1, origins: ["cli-mac"] }, 1), /supported source/);
});

test("a paused app or a CLI's chats fence the configuration from builds without CLI sources, from startup on", async t => {
    const f = await recollectionFixture(t), file = path.join(f.context.dataDir, "collector", "config.json");
    const stored = async () => JSON.parse(await readFile(file, "utf8"));
    assert.equal((await stored()).schemaVersion, 1, "An app-only store stays readable by earlier builds");
    const key = await addWslChat(f);
    assert.equal((await stored()).schemaVersion, 2);
    // An earlier trial build wrote this paused-app configuration as version 1.
    await writeFile(file, JSON.stringify({ ...await stored(), schemaVersion: 1, enabled: true, appPaused: true }));
    const at = `${f.firstDay}T14:00:0`;
    await appendFile(f.files[0], [
        { id: "paused-start", type: "tool.execution_start", timestamp: `${at}0.000Z`, data: { toolCallId: "paused-E", toolName: "workiq-fetch", mcpServerName: "workiq", mcpToolName: "fetch", arguments: {} } },
        { id: "paused-end", type: "tool.execution_complete", timestamp: `${at}1.000Z`, data: { toolCallId: "paused-E", success: true } },
    ].map(row => JSON.stringify(row) + "\n").join(""));
    await f.restart();
    assert.equal((await stored()).schemaVersion, 2, "Fenced at startup, before any read");
    await f.collector.collectNow();
    const calls = (await loadBoardState(f.context)).evidence.flatMap(record => record.toolCalls.map(call => call.toolCallId));
    assert.ok(!calls.includes("paused-E"), "The paused app's new call isn't read");
    assert.ok((await loadBoardState(f.context)).evidence.some(record => record.sourceSessionId === key));
    const { config, configVersion } = await f.collector.status();
    await f.collector.configure({ appDbPath: config.appDbPath, sessionRoot: config.sessionRoot, approved: true, enabled: false, windowDays: 7, pollSeconds: 5,
        appPaused: false, cliSources: {}, expectedConfigVersion: configVersion });
    assert.equal((await stored()).schemaVersion, 2, "Removing the CLI and resuming the app never lowers the fence while its chats remain");
});