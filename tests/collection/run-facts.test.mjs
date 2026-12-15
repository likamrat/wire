import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
import { privateFixture } from "../support/helpers.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { createRunFold, retainRunEvent } from "../../lib/run-facts.mjs";
import { runReading, skillsReading, callAgentReading, callEndedBy, historyTrims, mergeRunFacts, rowRunFacts, summarizeRunFacts, requestEffortReadings, interactionRunFacts } from "../../web/run-facts.mjs";

// Invented chat, in the persisted event shapes of the Copilot SDK's session-events schema.
const sourceId = "55555555-5555-4555-8555-555555555555";
const encoded = events => events.map(event => JSON.stringify(event) + "\n").join("");

function chat() {
    const now = Date.now() - 120000;
    let n = 0;
    const event = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(now + 100 * ++n).toISOString(), data, ...extra });
    const call = (k, extra = {}, end = { success: true, result: { content: "{}" } }) => [
        event(`start-${k}`, "tool.execution_start", { toolCallId: `call-${k}`, toolName: "workiq-fetch", mcpToolName: "fetch", mcpServerName: "workiq",
            turnId: "turn", arguments: { entityUrls: [`/me/messages/invented-${k}`] } }, extra),
        event(`end-${k}`, "tool.execution_complete", { toolCallId: `call-${k}`, turnId: "turn", ...end }, extra),
    ];
    const turn = (id, extra = {}, data = {}) => event(id, "assistant.turn_start", { turnId: "turn", ...data }, extra);
    return [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString(), copilotVersion: "1.0.300" }),
        // Request 1: a model switch, a history trim between two calls, then a Copilot rate limit.
        event("p1", "user.message", { content: "Read my invented mail.", messageId: "m1" }),
        event("switch", "session.model_change", { previousModel: "model-a", newModel: "model-b", source: "model_picker",
            previousReasoningEffort: "high", reasoningEffort: "medium", providerRouting: { secret: "never kept" } }),
        turn("t1"), ...call(1),
        event("trim-start", "session.compaction_start", { compactionAttemptId: "a1", trigger: "threshold", currentTokens: 150000, tokenLimit: 200000 }),
        event("trim-end", "session.compaction_complete", { compactionAttemptId: "a1", trigger: "threshold", success: true, preCompactionTokens: 150000,
            postCompactionTokens: 30000, tokensRemoved: 120000, summaryContent: "Invented private summary.", customInstructions: "Invented instructions.",
            checkpointPath: "C:\\invented\\path.md" }),
        turn("t2"), ...call(2),
        event("limit", "session.error", { errorType: "rate_limit", errorCode: "user_model_rate_limited", statusCode: 429, originatingMessageId: "m1",
            serviceRequestId: "svc-1", message: "Invented rate limit message.", stack: "Error: at invented.js:1" }),
        // Request 2: a sub-agent runs a call, and you stop the request.
        event("p2", "user.message", { content: "Ask a helper.", messageId: "m2" }),
        turn("t3"), ...call(6),
        event("task-start", "tool.execution_start", { toolCallId: "task", toolName: "task", turnId: "turn", arguments: {} }),
        event("sub-start", "subagent.started", { toolCallId: "task", agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented description." }, { agentId: "child" }),
        turn("sub-turn", { agentId: "child" }, { parentToolCallId: "task" }),
        event("sub-prompt", "user.message", { content: "Invented task prompt.", messageId: "ms" }, { agentId: "child" }),
        ...call(3, { agentId: "child" }),
        event("sub-trim", "session.truncation", { performedBy: "BasicTruncator", tokensRemovedDuringTruncation: 500, messagesRemovedDuringTruncation: 2,
            tokenLimit: 100000, preTruncationMessagesLength: 9, postTruncationMessagesLength: 7, preTruncationTokensInMessages: 1, postTruncationTokensInMessages: 1 }, { agentId: "child" }),
        event("stop", "abort", { reason: "user_initiated" }),
        // Request 3: Copilot crashes after a call; the error text carries a credential, so it isn't kept.
        event("p3", "user.message", { content: "One more.", messageId: "m3" }),
        turn("t4"), ...call(4, {}, { success: false, error: { message: "Invented failure." } }),
        event("crash", "session.shutdown", { shutdownType: "error", errorReason: "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789", sessionStartTime: now,
            codeChanges: {}, modelMetrics: {}, totalApiDurationMs: 0 }),
        // Request 4: still running.
        event("p4", "user.message", { content: "Last one.", messageId: "m4" }),
        turn("t5"), ...call(5),
    ];
}

async function installation(t, events) {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    try {
        db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented runs", "chat", null, "local");
    } finally { db.close(); }
    const file = path.join(config.sessionRoot, sourceId, "events.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, encoded(events));
    const collector = await createCollector(context, { timers: false });
    t.after(() => collector.close());
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    return { context, collector, file, config };
}

async function settle(app) {
    for (let n = 0; n < 6; n++) {
        const result = await app.collector.collectNow();
        if (!result.metrics.backlogBytes && !result.metrics.lastBytesRead) break;
    }
    const state = await loadBoardState(app.context);
    const byPrompt = new Map(state.evidence.map(record => [record.userPrompt.sourceEventId, record]));
    const calls = new Map(state.evidence.flatMap(record => record.toolCalls).map(call => [call.toolCallId, call]));
    return { state, byPrompt, calls };
}

test("collection keeps how each request ended, who ended it, trims, model switches and each call's agent", async t => {
    const app = await installation(t, chat());
    const { state, byPrompt, calls } = await settle(app);
    const [one, two, three, four] = ["p1", "p2", "p3", "p4"].map(prompt => runReading(byPrompt.get(prompt)));

    assert.deepEqual([one.ending.kind, one.endedBy.actor, one.ending.errorCode], ["limit", "copilot", "user_model_rate_limited"]);
    assert.match(one.ending.text, /^Stopped by a Copilot limit: Rate limit \(user_model_rate_limited, HTTP 429\): Invented rate limit message\.$/);
    assert.equal(one.errors[0].serviceRequestId, "svc-1");
    assert.deepEqual(one.modelSwitches.map(change => [change.from, change.to, change.by]), [["model-a", "model-b", "you"]]);
    assert.deepEqual(one.trims.map(trim => [trim.kind, trim.scope, trim.success]), [["compaction", "main", true]], "a start and its completion are one trim");
    assert.deepEqual(one.trims.map(trim => [trim.at, trim.preTokens, trim.postTokens, trim.tokensRemoved]),
        [[byPrompt.get("p1").runFacts.events.find(e => e.eventId === "trim-end").at, 150000, 30000, 120000]]);
    assert.deepEqual(historyTrims(byPrompt.get("p1")), { version: 1, complete: true,
        events: [{ eventId: "trim-end", at: byPrompt.get("p1").runFacts.events.find(e => e.eventId === "trim-end").at, kind: "compaction", scope: "main" }] });
    const trimAt = Date.parse(historyTrims(byPrompt.get("p1")).events[0].at);
    assert.ok(Date.parse(calls.get("call-1").completedAt) < trimAt && trimAt < Date.parse(calls.get("call-2").startedAt), "the trim sits between the two calls by time");

    assert.deepEqual([two.ending.kind, two.endedBy.actor], ["stopped", "you"]);
    assert.deepEqual(two.trims.map(trim => [trim.kind, trim.scope]), [["truncation", "sub-agent"]]);
    assert.deepEqual([two.trims[0].tokensRemoved, two.trims[0].preTokens, two.trims[0].postTokens], [500, null, null]);
    assert.deepEqual(historyTrims(byPrompt.get("p2")).events.map(trim => trim.scope), ["sub-agent"], "a sub-agent's trim isn't the main chat's");
    assert.equal(callAgentReading(calls.get("call-3")).text, "Sub-agent Explore");
    assert.equal(callAgentReading(calls.get("call-1")).text, "Main agent (Copilot recorded no agent selection in this chat)");

    assert.deepEqual([three.ending.kind, three.endedBy.actor], ["crash", "copilot"]);
    assert.equal(three.ending.text, "Copilot crashed (its reason hidden for privacy)");
    assert.deepEqual([four.ending.kind, four.endedBy.actor], ["no-end-yet", null]);

    // A period's reading: each request once, not kept apart, trims and switches out of requests read whole.
    const rows = state.evidence.flatMap(record => record.toolCalls.map(call => ({ toolCallId: call.toolCallId, scenarioId: record.scenarioId,
        runFacts: rowRunFacts(record), agent: callAgentReading(call) })));
    const period = summarizeRunFacts(rows);
    assert.deepEqual([period.interactions, period.notKept.text, period.trimmed.text, period.modelSwitched.text], [5, "20% (1)", "25% (1)", "25% (1)"]);
    assert.deepEqual(period.endings.map(item => [item.label, item.text]).sort(), [["Copilot crashed", "25% (1)"], ["No end recorded yet", "25% (1)"],
        ["Stopped by a Copilot limit", "25% (1)"], ["Stopped", "25% (1)"]]);
    assert.deepEqual(period.agents.byAgent.map(item => [item.label, item.text]), [["Main agent", "83.3% (5)"], ["Sub-agent Explore", "16.7% (1)"]]);

    // Only screened codes, counts, IDs and names are kept: no summary, instructions, path, routing, description or stack.
    const saved = JSON.stringify(state.evidence);
    for (const text of ["Invented private summary", "Invented instructions", "invented\\\\path", "never kept", "Invented description", "invented.js", "ghp_"]) {
        assert.equal(saved.includes(text), false, text);
    }
});

for (const completed of [false, true]) test(`an unresolved summary does not hide a main-chat switch or a prior trim (prior trim: ${completed})`, async t => {
    const events = chat().filter(event => completed || event.id !== "trim-end");
    if (completed) {
        const at = events.findIndex(event => event.id === "t2");
        events.splice(at, 0, { id: "another-attempt", type: "session.compaction_start", timestamp: events[at].timestamp,
            data: { compactionAttemptId: "another", trigger: "manual" } });
    }
    const turn = events.find(event => event.id === "sub-turn");
    events.splice(events.indexOf(turn) + 1, 0, { ...turn, id: "sub-switch", type: "session.model_change",
        data: { previousModel: "old", newModel: "new", previousReasoningEffort: "high", reasoningEffort: "low", source: "agent" } });
    const app = await installation(t, events);
    const { state } = await settle(app);
    const snapshot = await currentStatePayload(app.context, state);
    const request = id => snapshot.scenarios.find(record => record.userPrompt.sourceEventId === id).runFactsReading;
    assert.equal(request("p1").historyTrims.complete, false);
    const main = snapshot.analytics.rows.filter(row => ["call-1", "call-2"].includes(row.toolCallId));
    const summary = summarizeRunFacts(main);
    assert.deepEqual([summary.readWhole.count, summary.modelSwitched.count, summary.modelSwitched.of], [1, 1, 1]);
    assert.deepEqual([summary.trimmed.count, summary.trimmed.of], completed ? [1, 1] : [0, 0]);
    assert.equal(main[0].runFacts.trimmedMain, completed ? true : null);
    assert.doesNotMatch(request("p1").run.trims.at(-1).text, /summarized the chat history/);
    const [change] = request("p2").run.modelSwitches;
    assert.deepEqual([change.scope, change.from, change.to, change.effortFrom, change.effortTo], ["sub-agent", "old", "new", "high", "low"]);
    assert.match(change.text, /sub-agent/i);
    assert.equal(snapshot.analytics.rows.find(row => row.toolCallId === "call-6").runFacts.modelSwitched, false);
});

test("new calls keep their agents without filling an earlier request's missing run facts", async t => {
    const events = chat();
    const app = await installation(t, events.slice(0, events.findIndex(e => e.id === "end-1") + 1));
    const first = await settle(app);
    // An older WIRE saved this request without run facts or the chat's run state.
    await replaceEvidence(app.context, records => ({ records: records.map(({ runFacts: _f, ...record }) => ({ ...record,
        toolCalls: record.toolCalls.map(({ agentAttribution: _a, ...call }) => call) })), importCoverage: first.state.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile, "utf8").catch(() => "null"));
    if (index?.sources?.[sourceId]) { delete index.sources[sourceId].runFactsState; await fs.writeFile(indexFile, JSON.stringify(index)); }
    await fs.appendFile(app.file, encoded(events.slice(events.findIndex(e => e.id === "end-1") + 1)));
    const second = await settle(app);
    const one = runReading(second.byPrompt.get("p1"));
    assert.equal(one.kept, false);
    assert.equal(historyTrims(second.byPrompt.get("p1")), null);
    assert.equal(callAgentReading(second.calls.get("call-1")).kept, false);
    assert.equal(callAgentReading(second.calls.get("call-2")).scope, "main");
    assert.equal(runReading(second.byPrompt.get("p2")).ending.kind, "stopped");
    // The chat's history file is gone: what wasn't kept stays not kept, never none.
    await replaceEvidence(app.context, records => ({ records: records.map(({ runFacts: _f, ...record }) => record), importCoverage: second.state.importCoverage }));
    await fs.rm(app.file);
    const { byPrompt } = await settle(app);
    assert.equal(runReading(byPrompt.get("p1")).kept, false);
    assert.equal(historyTrims(byPrompt.get("p1")), null);
});

test("available history does not fill missing agents or run facts in older interactions", async t => {
    const app = await installation(t, chat());
    const fresh = await settle(app);
    // An older WIRE saved these interactions with no run facts, no agents and no run state for the chat.
    await replaceEvidence(app.context, records => ({ records: records.map(({ runFacts: _f, ...record }) => ({ ...record,
        toolCalls: record.toolCalls.map(({ agentAttribution: _a, ...call }) => call) })), importCoverage: fresh.state.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    delete index.sources[sourceId].runFactsState;
    await fs.writeFile(indexFile, JSON.stringify(index));
    const older = await loadBoardState(app.context);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
    const { state } = await settle(app);
    assert.deepEqual(state.evidence, older.evidence);
    assert.ok(state.evidence.every(record => !runReading(record).kept && record.toolCalls.every(call => !callAgentReading(call).kept)));
});

// Three requests: the main agent loads a plugin skill, then a sub-agent loads its own, then nothing is loaded. One skill is only installed.
function skillChat() {
    const now = Date.now() - 90000;
    let n = 0;
    const event = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(now + 100 * ++n).toISOString(), data, ...extra });
    const call = k => [
        event(`start-${k}`, "tool.execution_start", { toolCallId: `call-${k}`, toolName: "workiq-fetch", mcpToolName: "fetch", mcpServerName: "workiq",
            turnId: "turn", arguments: { entityUrls: [`/me/messages/invented-${k}`] } }),
        event(`end-${k}`, "tool.execution_complete", { toolCallId: `call-${k}`, turnId: "turn", success: true, result: { content: "{}" } }),
    ];
    const skill = (id, data, extra) => event(id, "skill.invoked", { content: "Invented skill instructions.", description: "Invented skill description.",
        path: "C:\\Users\\invented\\skills\\SKILL.md", arguments: "invented arguments", allowedTools: ["invented-tool"], ...data }, extra);
    return [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString(), copilotVersion: "1.0.300" }),
        event("catalog", "session.skills_loaded", { skills: [{ name: "installed-only", description: "Invented.", source: "personal-copilot", enabled: true, userInvocable: true }] }),
        event("p1", "user.message", { content: "Analyze my invented mail.", messageId: "m1" }),
        event("t1", "assistant.turn_start", { turnId: "turn" }),
        skill("load-1", { name: "wire-analyze", source: "plugin", pluginName: "wire", trigger: "agent-invoked" }),
        ...call(1),
        event("p2", "user.message", { content: "Ask a helper.", messageId: "m2" }),
        event("t2", "assistant.turn_start", { turnId: "turn" }),
        event("task-start", "tool.execution_start", { toolCallId: "task", toolName: "task", turnId: "turn", arguments: {} }),
        event("sub-start", "subagent.started", { toolCallId: "task", agentName: "explore", agentDisplayName: "Explore" }, { agentId: "child" }),
        event("sub-turn", "assistant.turn_start", { turnId: "sub", parentToolCallId: "task" }, { agentId: "child" }),
        skill("load-2", { name: "research-notes", source: "personal-copilot", trigger: "context-load" }, { agentId: "child" }),
        ...call(2),
        event("p3", "user.message", { content: "One more.", messageId: "m3" }),
        event("t3", "assistant.turn_start", { turnId: "turn" }),
        ...call(3),
    ];
}

test("each request keeps the skills Copilot recorded loading for it, apart from earlier loads in the chat and installed skills", async t => {
    const app = await installation(t, skillChat());
    const { state, byPrompt } = await settle(app);
    const [one, two, three] = ["p1", "p2", "p3"].map(prompt => skillsReading(byPrompt.get(prompt)));

    assert.deepEqual([one.plain.loaded, one.plain.earlier], ["wire-analyze (plugin wire, Copilot chose it)", "None earlier in this chat"]);
    assert.deepEqual([two.plain.loaded, two.plain.earlier],
        ["research-notes (your personal skills, loaded with its agent, by sub-agent explore)", "wire-analyze (plugin wire, Copilot chose it)"]);
    assert.deepEqual([three.complete, three.plain.loaded, three.plain.earlier], [true, "None recorded for this request",
        "wire-analyze (plugin wire, Copilot chose it)"], "a sub-agent's skill isn't the chat's; nothing loaded for this request is none, from a whole read");
    assert.deepEqual(one.loaded.map(load => [load.skillName, load.source, load.trigger, load.pluginName, load.scope]),
        [["wire-analyze", "plugin", "agent-invoked", "wire", "main"]]);

    // The same reading reaches the reader and the WIRE agent through the snapshot.
    const shown = (await currentStatePayload(app.context, state)).scenarios.find(item => item.userPrompt?.sourceEventId === "p2");
    assert.deepEqual(shown.runFactsReading.skills, two);

    // Only the name, where it came from, what triggered it and the plugin: never its content, description, path or arguments,
    // and an installed skill Copilot didn't load is never a load.
    const saved = JSON.stringify(state.evidence) + await fs.readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8");
    for (const text of ["Invented skill instructions", "Invented skill description", "SKILL.md", "invented arguments", "invented-tool", "installed-only"]) {
        assert.equal(saved.includes(text), false, text);
    }
    // Saved before WIRE kept skill loads: not kept, never none.
    const { skillsFromPrompt: _s, earlierSkills: _e, ...older } = byPrompt.get("p3").runFacts;
    assert.deepEqual([skillsReading({ runFacts: older }).kept, skillsReading({ runFacts: older }).plain.loaded],
        [false, "Not kept: WIRE read this request before it kept which skills Copilot loaded"]);
});

test("a chat WIRE was already reading keeps skill loads only from requests it reads from then on", async t => {
    const events = skillChat(), split = events.findIndex(e => e.id === "p2");
    const app = await installation(t, events.slice(0, split));
    await settle(app);
    // An older WIRE kept run facts for this chat, but not skill loads; this WIRE starts after the update.
    await app.collector.close();
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    const { skillsSince: _s, chatSkills: _c, ...olderState } = index.sources[sourceId].runFactsState;
    index.sources[sourceId].runFactsState = olderState;
    await fs.writeFile(indexFile, JSON.stringify(index));
    await fs.appendFile(app.file, encoded(events.slice(split)));
    const collector = await createCollector(app.context, { timers: false });
    t.after(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const { byPrompt } = await settle({ ...app, collector });
    const two = skillsReading(byPrompt.get("p2"));
    assert.deepEqual([two.complete, two.plain.loaded], [true, "research-notes (your personal skills, loaded with its agent, by sub-agent explore)"]);
    assert.equal(two.plain.earlier, "wire-analyze (plugin wire, Copilot chose it); WIRE didn't read this chat from its start, so there may be others",
        "with the chat's earlier loads not all kept, a load WIRE still holds is listed and the list isn't claimed complete");
});

test("new skill loads do not fill older requests or turn partial earlier context into a complete list", async t => {
    const events = skillChat(), split = events.findIndex(e => e.id === "p3");
    const app = await installation(t, events.slice(0, split));
    const fresh = await settle(app);
    // The previous release saved these interactions with no run facts or agents, and kept no run state for the chat.
    await app.collector.close();
    await replaceEvidence(app.context, records => ({ records: records.map(({ runFacts: _f, ...record }) => ({ ...record,
        toolCalls: record.toolCalls.map(({ agentAttribution: _a, ...call }) => call) })), importCoverage: fresh.state.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await fs.readFile(indexFile, "utf8"));
    delete index.sources[sourceId].runFactsState;
    await fs.writeFile(indexFile, JSON.stringify(index));
    // A new load belongs to the new request, not to the earlier chat.
    events.splice(split + 1, 0, { ...events.find(event => event.id === "load-1"), id: "load-3",
        timestamp: events[split + 1].timestamp, data: { name: "current-skill", source: "sdk", trigger: "context-load" } });
    await fs.appendFile(app.file, encoded(events.slice(split)));
    const collector = await createCollector(app.context, { timers: false });
    t.after(() => collector.close());
    await collector.configure({ ...app.config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    const { byPrompt } = await settle({ ...app, collector });
    const [one, two, three] = ["p1", "p2", "p3"].map(prompt => skillsReading(byPrompt.get(prompt)));
    assert.deepEqual([one.kept, two.kept], [false, false]);
    assert.deepEqual([three.complete, three.loaded.map(load => [load.skillName, load.source, load.scope])],
        [true, [["current-skill", "sdk", "main"]]]);
    assert.deepEqual([three.earlier.complete, three.earlier.loaded.map(load => load.skillName)], [false, ["wire-analyze"]]);
    assert.equal((await collector.collectNow()).metrics.lastBytesRead, 0);
});

test("an ending that later work superseded isn't the ending, and a final reply is", () => {
    const at = s => new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString();
    const event = (id, type, data, s, extra = {}) => ({ id, type, timestamp: at(s), data, ...extra });
    const fold = createRunFold();
    fold.anchor(event("p", "user.message", { messageId: "m" }, 0));
    for (const e of [event("t1", "assistant.turn_start", { turnId: "1" }, 1),
        retainRunEvent(event("err", "session.error", { errorType: "query", message: "Invented.", originatingMessageId: "m",
            serviceRequestId: "own-service", providerCallId: "own-provider" }, 2)),
        event("t2", "assistant.turn_start", { turnId: "2" }, 3),
        retainRunEvent(event("other", "session.error", { errorType: "quota", originatingMessageId: "someone-else",
            serviceRequestId: "other-service", providerCallId: "other-provider" }, 4))]) fold.observe(e);
    const record = { runFacts: fold.result().runs.get("p") };
    assert.equal(runReading(record).ending.kind, "no-end-yet", "work continued after the error, and an error for another request doesn't end this one");
    const finished = runReading({ ...record, responseTiming: { status: "measured", completedAt: at(5), completionEventId: "end" } });
    assert.deepEqual([finished.ending.kind, finished.endedBy.actor], ["finished", "copilot"]);
    assert.equal(record.runFacts.events.length, 2, "both original errors are retained");
    assert.deepEqual(finished.errors.map(error => [error.eventId, error.serviceRequestId, error.providerCallId]),
        [["err", "own-service", "own-provider"]], "an error naming another prompt is not this request's error");
    assert.notEqual(runReading({ ...record, userPrompt: { sourceEventId: "p" },
        responseTiming: { status: "measured", promptEventId: "other", completedAt: at(5) } }).ending.kind, "finished");
    fold.observe({ id: "bye", type: "session.shutdown", timestamp: at(6), data: { wireRunFact: { shutdownType: "routine" } } });
    assert.equal(runReading({ runFacts: fold.result().runs.get("p"), responseTiming: { status: "measured", completedAt: at(5), completionEventId: "end" } }).ending.kind,
        "finished", "closing Copilot after the reply isn't how the request ended");
    assert.deepEqual(runReading({}), { kept: false, text: "Not kept: WIRE read this request before it kept how runs end" });
    assert.equal(callEndedBy({ tool: "workiq-fetch", toolSucceeded: false, copilotFacts: { version: 1, status: "recorded", failure: { category: "server_error", stage: "invoke" } } }).actor, "work-iq-server");
    assert.equal(callEndedBy({ tool: "workiq-fetch", toolSucceeded: false, copilotFacts: { version: 1, status: "recorded", failure: { category: "transport_failure" } } }).actor, "network");
    // A later read that saw a compaction's completion replaces the start an earlier read kept.
    const start = { version: 1, seenFromPrompt: true, gaps: false, closedBy: null, closedAt: null, lastWorkAt: null, omittedEvents: 0,
        events: [{ eventId: "s", at: at(1), kind: "compaction", scope: "main", attemptId: "a" }] };
    const merged = mergeRunFacts(start, { ...start, seenFromPrompt: false, events: [{ eventId: "c", at: at(2), kind: "compaction", scope: "main", attemptId: "a", success: true }] });
    assert.deepEqual(merged.events.map(e => e.eventId), ["c"]);
    assert.equal(merged.seenFromPrompt, true);
});

// One request whose chat start and startup model change carry no effort, while each model request records its own.
function effortChat({ firstEffort = "medium", secondEffort = "medium" } = {}) {
    const now = Date.now() - 60000;
    let n = 0;
    const event = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(now + 100 * ++n).toISOString(), data, ...extra });
    const usage = (id, apiCallId, reasoningEffort) => event(id, "session.usage_record", { usage: { interactionId: "run-1", apiCallId, model: "gpt-6.1-sol",
        inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 10, ...(reasoningEffort ? { reasoningEffort } : {}) } });
    const call = k => [
        event(`start-${k}`, "tool.execution_start", { toolCallId: `call-${k}`, toolName: "workiq-fetch", mcpToolName: "fetch", mcpServerName: "workiq",
            turnId: "t1", arguments: { entityUrls: [`/me/messages/invented-${k}`] } }),
        event(`end-${k}`, "tool.execution_complete", { toolCallId: `call-${k}`, turnId: "t1", success: true, result: { content: "{}" } }),
    ];
    const root = event("p1", "user.message", { content: "Read my invented mail.", messageId: "m1", interactionId: "run-1", delivery: "idle" });
    const events = [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString(), copilotVersion: "1.0.300" }),
        event("startup-model", "session.model_change", { newModel: "gpt-6.1-sol", source: "startup" }),
        root,
        event("t1-start", "assistant.turn_start", { turnId: "t1", interactionId: "run-1" }),
        event("ask", "assistant.message", { messageId: "a1", originatingMessageId: "m1", interactionId: "run-1", turnId: "t1", apiCallId: "api-1", model: "gpt-6.1-sol",
            content: "", toolRequests: [{ toolCallId: "call-a" }, { toolCallId: "call-b" }] }),
        ...call("a"), ...call("b"),
        usage("u1", "api-1", firstEffort),
        event("t1-end", "assistant.turn_end", { turnId: "t1" }),
        event("t2-start", "assistant.turn_start", { turnId: "t2", interactionId: "run-1" }),
        event("answer", "assistant.message", { messageId: "a2", originatingMessageId: "m1", interactionId: "run-1", turnId: "t2", apiCallId: "api-2", model: "gpt-6.1-sol",
            content: "Invented answer.", phase: "final_answer" }),
        usage("u2", "api-2", secondEffort),
        event("t2-end", "assistant.turn_end", { turnId: "t2" }),
    ];
    events.push(event("close", "session.completion_receipt", { schemaVersion: 1, attempt: 1, stopReason: "natural",
        eventRange: { startEventId: "p1", endEventId: "t2-end" }, sourceEventId: "t2-end", successfulToolCount: 2, failedToolCount: 0 }));
    return events;
}

test("a Work IQ timeout does not name who ended the call, even when Copilot sent a final reply", async t => {
    const events = effortChat();
    const timeout = "MCP server 'workiq': MCP error -32001: Request timed out";
    for (const event of events.filter(e => e.type === "tool.execution_complete")) {
        event.data = { toolCallId: event.data.toolCallId, turnId: "t1", success: false,
            error: { code: "failure", message: event.id === "end-a" ? timeout : "Invented server failure." } };
        if (event.id === "end-b") event.data.toolTelemetry = { properties: { failure_category: "server_error", failure_stage: "invoke" } };
    }
    Object.assign(events.at(-1).data, { successfulToolCount: 0, failedToolCount: 2 });
    const app = await installation(t, events);
    const { state, calls } = await settle(app);
    const { scenarios: [shown], analytics } = await currentStatePayload(app.context, state);
    assert.equal(calls.get("call-a").failureEvidence.messageSignal, "request-timeout");
    assert.equal(analytics.rows.find(row => row.toolCallId === "call-a").failureReading.message, timeout);
    assert.deepEqual(shown.runFactsReading.calls["call-a"].endedBy,
        { actor: null, basis: "recorded", text: "Copilot didn't record who ended this call" });
    assert.equal(shown.runFactsReading.calls["call-b"].endedBy.actor, "work-iq-server");
    assert.deepEqual([shown.runFactsReading.run.ending.kind, shown.runFactsReading.run.endedBy.actor], ["finished", "copilot"]);
    assert.deepEqual((await loadBoardState(app.context)).evidence, state.evidence);
});

test("each Work IQ call keeps the effort recorded on the model request behind it, apart from the chat's starting effort", async t => {
    const app = await installation(t, effortChat());
    const { state, byPrompt } = await settle(app);
    const record = byPrompt.get("p1");
    assert.ok(record.usageCalls?.length === 2, "the request's model calls are counted through the existing receipt links");
    const reading = requestEffortReadings(state.evidence).get(record.scenarioId);
    for (const id of ["call-a", "call-b"]) {
        assert.deepEqual((({ status, effort, model }) => ({ status, effort, model }))(reading.calls.get(id)),
            { status: "recorded", effort: "medium", model: "gpt-6.1-sol" }, `${id}: two calls on one model request share its effort`);
    }
    assert.equal(reading.calls.get("call-a").plain, "Medium effort, recorded on the model request that made this call");
    assert.deepEqual(reading.requests.map(r => [r.effort, r.status, r.linkedCalls]), [["medium", "recorded", 2], ["medium", "recorded", 0]]);
    assert.equal(state.evidence[0].chatSetup.reasoningEffort, null, "the chat's starting effort stays not recorded, never filled from a request");
    const snapshot = interactionRunFacts(record, { requestEffort: reading });
    assert.equal(snapshot.calls["call-b"].requestEffort.effort, "medium");
    assert.equal(snapshot.requestEffort.plain, "Medium effort on each of this request's 2 model calls");
    // The same reading reaches the reader and the WIRE agent through the snapshot.
    const [shown] = (await currentStatePayload(app.context, state)).scenarios;
    assert.deepEqual(shown.runFactsReading.calls["call-a"].requestEffort, snapshot.calls["call-a"].requestEffort);
    assert.deepEqual(shown.runFactsReading.requestEffort.distinct, ["medium"]);
});

test("an open request keeps its directly linked effort without claiming a total, then finishes from new receipts", async t => {
    const events = effortChat({ firstEffort: "medium", secondEffort: "high" });
    events[0].data.reasoningEffort = "low";
    const split = events.findIndex(e => e.id === "t2-start");
    const app = await installation(t, events.slice(0, split));
    const current = async () => (await settle(app)).byPrompt.get("p1");
    const open = await current();
    assert.equal(open.usageGap, "no-end-after-tool-request");
    assert.ok(!open.usageCalls?.length);
    assert.deepEqual(open.requestEfforts, [{ first: true, receiptId: "u1", apiCallId: "api-1", at: events.find(e => e.id === "u1").timestamp,
        model: "gpt-6.1-sol", effort: { status: "recorded", value: "medium" }, linkedToolStarts: ["start-a", "start-b"] }]);
    const [shown] = (await currentStatePayload(app.context)).scenarios;
    assert.equal(shown.requestEfforts, undefined);
    assert.doesNotMatch(JSON.stringify(shown), /api-1/);
    assert.equal(shown.usage, null);
    assert.equal(shown.runFactsReading.requestEffort.first.effort, "medium");
    assert.equal(shown.runFactsReading.requestEffort.partial, true);
    assert.match(shown.runFactsReading.requestEffort.plain, /partial/i);
    assert.equal(shown.runFactsReading.calls["call-a"].requestEffort.effort, "medium");
    const other = { ...open, scenarioId: "different", userPrompt: { sourceEventId: "other-prompt" } };
    const conflicted = requestEffortReadings([other, open]).get(open.scenarioId);
    assert.equal(conflicted.calls.get("call-a").status, "conflicting");
    assert.equal(conflicted.requests[0].effort, null);
    await fs.appendFile(app.file, encoded(events.slice(split).filter(e => e.id !== "u2")));
    const partial = await current();
    assert.equal(partial.usageGap, "partial-receipts");
    assert.deepEqual(partial.requestEfforts, open.requestEfforts);
    await fs.appendFile(app.file, encoded(events.filter(e => e.id === "u2")));
    const closed = await current();
    assert.equal(closed.requestEfforts, undefined);
    assert.deepEqual(closed.usageCalls.map(c => c.effort.value), ["medium", "high"]);
    assert.equal(closed.chatSetup.reasoningEffort, "low");
});

test("a later receipt cannot supply first-request or unlinked call effort", async t => {
    const events = effortChat({ secondEffort: "high" }).filter(e => e.id !== "u1");
    const app = await installation(t, events);
    const { state } = await settle(app);
    const [record] = state.evidence;
    assert.equal(record.usageGap, "partial-receipts");
    assert.deepEqual(record.requestEfforts?.map(r => [r.first, r.effort.value, r.linkedToolStarts]), [[false, "high", undefined]]);
    const [shown] = (await currentStatePayload(app.context, state)).scenarios;
    assert.equal(shown.runFactsReading.calls["call-a"].requestEffort.status, "unlinked");
    assert.equal(shown.runFactsReading.requestEffort.first, null);
    assert.deepEqual(shown.runFactsReading.requestEffort.distinct, ["high"]);
});

test("the first model request follows recorded replies, not the arrival of their receipts", async t => {
    const events = effortChat({ firstEffort: null, secondEffort: "high" });
    const first = events.find(e => e.id === "u1"), second = events.find(e => e.id === "u2");
    [first.timestamp, second.timestamp] = [second.timestamp, first.timestamp];
    const app = await installation(t, events);
    const { state } = await settle(app);
    assert.equal(state.evidence[0].usageCalls[0].receiptId, "u2");
    const [shown] = (await currentStatePayload(app.context, state)).scenarios;
    const { requestEffort } = shown.runFactsReading;
    assert.equal(requestEffort.partial, false);
    assert.equal(requestEffort.first.status, "not-recorded");
    assert.deepEqual(requestEffort.requests.map(request => request.effort), [null, "high"]);
});

test("individual effort needs its own link and disappears with a disputed receipt", async t => {
    const events = effortChat().filter(e => e.id !== "u2");
    events.find(e => e.id === "ask").data.toolRequests.pop();
    const app = await installation(t, events);
    const first = await settle(app);
    assert.deepEqual(first.byPrompt.get("p1").requestEfforts[0].linkedToolStarts, ["start-a"]);
    const other = structuredClone(events.find(e => e.id === "u1"));
    other.id = "disputed";
    other.data.usage.reasoningEffort = "high";
    await fs.appendFile(app.file, encoded([other]));
    const after = (await settle(app)).byPrompt.get("p1");
    assert.equal(after.requestEfforts, undefined);
    assert.ok(!after.usageCalls?.length);
    assert.equal(after.usageGap, "conflicting-receipt");
});

test("deleting an interaction with effort but no total removes its receipt from the checkpoint", async t => {
    const app = await installation(t, effortChat().filter(e => e.id !== "u2"));
    const { state } = await settle(app);
    assert.equal(state.evidence[0].requestEfforts[0].receiptId, "u1");
    await app.collector.close();
    const dir = path.join(app.context.dataDir, "collector");
    const { fingerprint } = JSON.parse(await fs.readFile(path.join(dir, "index.json")));
    const checkpoint = async () => JSON.parse(await fs.readFile(path.join(dir, fingerprint, `${sourceId}.json`))).events;
    assert.ok((await checkpoint()).some(e => e.id === "u1"));
    const deletion = createDeletionController(app.context);
    const preview = await deletion.preview("panel", { scope: "all", origins: ["app"], timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("panel", { operationId: preview.operationId, confirmed: true });
    assert.equal((await loadBoardState(app.context)).evidence.length, 0);
    assert.ok(!(await checkpoint()).some(e => e.id === "u1"));
});

// Two prompts in one chat: the first on one model and effort, then you switch, then the second on the other.
function twoPrompts() {
    const now = Date.now() - 60000;
    let n = 0;
    const event = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(now + 100 * ++n).toISOString(), data, ...extra });
    const usage = (id, run, apiCallId, model, reasoningEffort) => event(id, "session.usage_record", { usage: { interactionId: run, apiCallId, model,
        inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 10, reasoningEffort } });
    const prompt = (p, m, run, model, effort, k) => [
        event(p, "user.message", { content: `Invented question ${p}.`, messageId: m, interactionId: run, delivery: "idle" }),
        event(`${p}-t1`, "assistant.turn_start", { turnId: `${p}t1`, interactionId: run }),
        event(`${p}-ask`, "assistant.message", { messageId: `${p}a1`, originatingMessageId: m, interactionId: run, turnId: `${p}t1`, apiCallId: `${p}-api-1`, model,
            content: "", toolRequests: [{ toolCallId: `call-${k}` }] }),
        event(`start-${k}`, "tool.execution_start", { toolCallId: `call-${k}`, toolName: "workiq-fetch", mcpToolName: "fetch", mcpServerName: "workiq",
            turnId: `${p}t1`, arguments: { entityUrls: [`/me/messages/invented-${k}`] } }),
        event(`end-${k}`, "tool.execution_complete", { toolCallId: `call-${k}`, turnId: `${p}t1`, success: true, result: { content: "{}" } }),
        usage(`${p}-u1`, run, `${p}-api-1`, model, effort),
        event(`${p}-t1-end`, "assistant.turn_end", { turnId: `${p}t1` }),
        event(`${p}-t2`, "assistant.turn_start", { turnId: `${p}t2`, interactionId: run }),
        event(`${p}-answer`, "assistant.message", { messageId: `${p}a2`, originatingMessageId: m, interactionId: run, turnId: `${p}t2`, apiCallId: `${p}-api-2`, model,
            content: "Invented answer.", phase: "final_answer" }),
        usage(`${p}-u2`, run, `${p}-api-2`, model, effort),
        event(`${p}-t2-end`, "assistant.turn_end", { turnId: `${p}t2` }),
        event(`${p}-close`, "session.completion_receipt", { schemaVersion: 1, attempt: 1, stopReason: "natural",
            eventRange: { startEventId: p, endEventId: `${p}-t2-end` }, sourceEventId: `${p}-t2-end`, successfulToolCount: 1, failedToolCount: 0 }),
    ];
    return [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString(), copilotVersion: "1.0.300",
            selectedModel: "gpt-6.1-sol", reasoningEffort: "low" }),
        ...prompt("p1", "m1", "run-1", "gpt-6.1-sol", "high", "a"),
        event("switch", "session.model_change", { previousModel: "gpt-6.1-sol", newModel: "claude-opus-5.5", source: "model_picker", previousReasoningEffort: "high", reasoningEffort: "medium" }),
        ...prompt("p2", "m2", "run-2", "claude-opus-5.5", "medium", "b"),
    ];
}
test("each prompt keeps the model and effort of its own first model request, and a switch between prompts belongs to the next one", async t => {
    const app = await installation(t, twoPrompts());
    const { state, byPrompt } = await settle(app);
    const shown = (await currentStatePayload(app.context, state)).scenarios;
    const reading = p => shown.find(s => s.scenarioId === byPrompt.get(p).scenarioId).runFactsReading;
    const first = p => (({ model, effort, status }) => ({ model, effort, status }))(reading(p).requestEffort.requests[0]);
    assert.deepEqual(first("p1"), { model: "gpt-6.1-sol", effort: "high", status: "recorded" });
    assert.deepEqual(first("p2"), { model: "claude-opus-5.5", effort: "medium", status: "recorded" });
    assert.equal(state.evidence[0].chatSetup.reasoningEffort, "low", "the chat's starting effort stays its own fact");
    assert.deepEqual(reading("p1").run.modelSwitches, [], "the first prompt ran wholly before the switch");
    assert.deepEqual(reading("p2").run.modelSwitches.map(change => change.text),
        ["Before this request, model switched from gpt-6.1-sol to claude-opus-5.5, effort high → medium, by you"]);
    assert.deepEqual(["p1", "p2"].map(id => rowRunFacts(byPrompt.get(id)).modelSwitched), [false, true],
        "the mid-chat change is counted once, with the next request");
});
test("a missing effort and a receipt saved without effort stay distinct across checks", async t => {
    const app = await installation(t, effortChat({ firstEffort: null, secondEffort: "high" }));
    const fresh = await settle(app);
    const record = () => fresh.byPrompt.get("p1");
    const reading = requestEffortReadings(fresh.state.evidence).get(record().scenarioId);
    assert.equal(reading.calls.get("call-a").status, "not-recorded");
    assert.equal(reading.calls.get("call-a").plain, "Not recorded: Copilot's record of the model request behind this call has no effort level");
    assert.deepEqual(reading.requests.map(r => r.effort), [null, "high"], "the answer's request keeps its own effort; nothing is stamped across requests");
    // An earlier WIRE saved these counts without the effort.
    await replaceEvidence(app.context, records => ({ records: records.map(r => ({ ...r, usageCalls: r.usageCalls?.map(({ effort: _e, ...c }) => c) })),
        importCoverage: fresh.state.importCoverage }));
    const older = await loadBoardState(app.context);
    const before = requestEffortReadings(older.evidence).get(record().scenarioId);
    assert.equal(before.calls.get("call-a").status, "not-kept");
    assert.match(before.calls.get("call-a").plain, /^Not kept:/);
    assert.doesNotMatch(before.calls.get("call-a").plain, /added from|will add/i);
    assert.equal((await app.collector.collectNow()).metrics.lastBytesRead, 0);
    const { state } = await settle(app);
    assert.deepEqual(state.evidence, older.evidence);
});

test("a new prompt and its later completion never fill absent fields on an earlier exchange from the checkpoint", async t => {
    const events = twoPrompts(), split = events.findIndex(e => e.id === "switch"), end = events.findIndex(e => e.id === "end-b");
    const app = await installation(t, events.slice(0, split));
    const fresh = await settle(app);
    await replaceEvidence(app.context, records => ({ records: records.map(({ chatSetup, runFacts, usageBaseline, originalModelEvidence, responseTiming, ...r }) => ({
        ...r, userPrompt: { ...r.userPrompt, authorship: undefined, authorshipVersion: undefined },
        toolCalls: r.toolCalls.map(({ agentAttribution, copilotFacts, nextPage, ...call }) => call),
        usageCalls: r.usageCalls.map(({ effort, answer, ...c }) => c),
    })), importCoverage: fresh.state.importCoverage }));
    const [saved] = (await loadBoardState(app.context)).evidence;
    await fs.appendFile(app.file, encoded(events.slice(split, end)));
    const pending = await settle(app);
    const following = pending.byPrompt.get("p1").followUpPrompts;
    assert.deepEqual(following.map(p => p.sourceEventId), ["p2"]);
    assert.deepEqual(pending.byPrompt.get("p1"), { ...saved, followUpPrompts: following });
    assert.equal(pending.calls.get("call-b").reportedOutcome, "unknown");
    await app.collector.close();
    await fs.appendFile(app.file, encoded(events.slice(end)));
    const collector = await createCollector(app.context, { timers: false });
    t.after(() => collector.close());
    const closed = await settle({ ...app, collector });
    assert.deepEqual(closed.byPrompt.get("p1"), pending.byPrompt.get("p1"));
    assert.equal(closed.calls.get("call-b").reportedOutcome, "succeeded");
    assert.equal(closed.byPrompt.get("p2").usageCalls[0].effort.value, "medium");
    assert.equal(closed.byPrompt.get("p2").chatSetup.reasoningEffort, "low");
});
