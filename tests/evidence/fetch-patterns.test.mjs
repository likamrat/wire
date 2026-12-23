import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
import { privateFixture } from "../support/helpers.mjs";
import { createCollector } from "../../lib/collector.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { buildActivityAnalytics, buildActivitySelection } from "../../lib/activity-analytics.mjs";
import { recordedNextPage, fetchPatternReadings, summarizeFetchPatterns } from "../../web/fetch-patterns.mjs";
import { callFactsReading } from "../../web/copilot-facts.mjs";
import { fetchLinesOf } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";

const sourceId = "55555555-5555-4555-8555-555555555555";
const LINK = "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=INVENTED-PAGE-TOKEN";
const spilled = { properties: { largeOutputWrittenToFile: "true", largeOutputOriginalSizeBytes: "204800" },
    metrics: { large_output_threshold_bytes: 20480 } };
const page = (more, item = "INVENTED-SUBJECT") => JSON.stringify({ results: [{ statusCode: 200, path: "/me/messages",
    body: { value: [{ subject: item }], ...(more ? { "@odata.nextLink": LINK } : {}) } }] });

test("a next-page marker is kept as present, absent or unavailable, never the link or the result", () => {
    const ok = result => ({ success: true, result });
    assert.deepEqual(recordedNextPage(ok({ content: page(true) })), { version: 1, status: "present" });
    assert.deepEqual(recordedNextPage(ok({ structuredContent: JSON.parse(page(false)) })), { version: 1, status: "absent" });
    assert.deepEqual(recordedNextPage(ok({ structuredContent: { results: [{ statusCode: 200, body: JSON.stringify({ "@odata.nextLink": LINK }) }] } })),
        { version: 1, status: "present" }, "a body Work IQ sent as JSON text is read for the key only");
    assert.deepEqual(recordedNextPage({ ...ok({ content: "Output saved to a file." }), toolTelemetry: spilled }),
        { version: 1, status: "unavailable", reason: "saved-to-file" });
    assert.deepEqual(recordedNextPage(ok({ structuredContent: { answer: "INVENTED", conversationId: "INVENTED" } })),
        { version: 1, status: "unavailable", reason: "not-structured" }, "a result without page structure is not 'no next page'");
    assert.deepEqual(recordedNextPage(ok({ structuredContent: { results: [{ statusCode: 200, body: { value: [] } }, { statusCode: 200, body: "TEXT" }] } })),
        { version: 1, status: "unavailable", reason: "partly-structured" });
    assert.deepEqual(recordedNextPage({ success: false, error: { message: "Invented." } }), { version: 1, status: "unavailable", reason: "no-result" });
    assert.doesNotMatch(JSON.stringify(recordedNextPage(ok({ content: page(true) }))), /INVENTED|skiptoken|graph\.microsoft/);
});

test("page coverage counts a missing result separately from unreadable pages, absent links and old records", () => {
    const next = [recordedNextPage({ success: false }), recordedNextPage({ success: true, result: { content: "text" } }),
        recordedNextPage({ success: true, result: { content: page(false) } }), { status: "not-kept" }];
    const summary = summarizeFetchPatterns(next.map((nextPage, i) => ({ toolCallId: `c${i}`, fetchPattern: { version: 1, nextPage } })));
    assert.deepEqual(summary.nextPage.noResult, { count: 1, of: 3, text: "33.3% (1)" });
    assert.equal(summary.nextPage.unavailable.count, 1);
    assert.equal(summary.nextPage.absent.count, 1);
    assert.equal(summary.nextPage.notKept.count, 1);
    assert.equal(summary.repeats.calls.count, 0);
});

test("a period says whether calls asked for the same thing again or for the same operation with different details", () => {
    const at = second => `2026-12-16T18:00:${String(second).padStart(2, "0")}.000Z`;
    const calls = (...urls) => urls.map((url, i) => ({ tool: "workiq-fetch", toolCallId: `c${i}`, startedAt: at(i * 10), completedAt: at(i * 10 + 5), requestArgs: { entityUrls: [].concat(url) },
        nextPage: { version: 1, status: i ? "absent" : "present" } }));
    const read = (...urls) => { const readings = fetchPatternReadings({ toolCalls: calls(...urls) }, { historyTrims: () => null });
        return summarizeFetchPatterns([...readings].map(([toolCallId, fetchPattern]) => ({ toolCallId, scenarioId: "s", fetchPattern }))); };
    const parts = ({ repeats }) => [repeats.nextPage, repeats.matchingDetails, repeats.differentDetails, repeats.unclear].map(share => share.count);
    const mail = "/me/messages?$top=50", other = "/me/messages?$select=subject", second = "/me/messages?$top=50&$skip=50";
    for (const [urls, expected] of [[[mail, mail], [0, 1, 0, 0]], [[mail, other], [0, 0, 1, 0]], [[mail, "/me/messages?$top=50&$filter=isRead eq true"], [0, 0, 1, 0]],
        [[[mail, "/me/events"], mail], [0, 0, 1, 0]], [[mail, second], [1, 0, 0, 0]], [[mail, second, second], [1, 1, 0, 0]], [[mail, second, "/me/messages?$top=50&$skip=100"], [1, 0, 0, 1]],
        [[mail, "/me/events"], [0, 0, 0, 0]], [[mail, mail, other, second], [0, 1, 1, 1]]]) {
        const summary = read(...urls), { repeats } = summary;
        assert.deepEqual(parts(summary), expected, JSON.stringify(urls));
        assert.equal(repeats.matchingDetails.count + repeats.differentDetails.count, repeats.fetchedAgain.count);
        assert.equal(parts(summary).reduce((sum, count) => sum + count, 0), repeats.calls.count, "each repeat is in one part");
    }
    const changed = fetchLinesOf(read(mail, other));
    assert.match(changed, /Of those repeats: paging indicated 0% \(0\), matching request details 0% \(0\), different request details 100% \(1\), can't tell 0% \(0\)/);
    const many = [...Array.from({ length: 2000 }, () => "same-request"), "changed-request"].map((basis, i) => ({ toolCallId: `m${i}`, scenarioId: "s", fetchPattern: { version: 1, nextPage: { status: "absent" }, repeat: { kind: "fetched-again", basis } } }));
    assert.match(fetchLinesOf(summarizeFetchPatterns(many)), /matching request details 100% \(2,000\), different request details 0% \(1\)/);
    for (const text of [changed, fetchLinesOf(read(mail, "/me/events"))]) assert.doesNotMatch(text, /same data|already fetched|it's the next page|undefined/i);
    // Asked for the next page before the earlier call finished: WIRE can't tell, and its definition doesn't say otherwise.
    const early = calls(mail, second);
    early[0].completedAt = at(20);
    const overlapping = summarizeFetchPatterns([...fetchPatternReadings({ toolCalls: early }, { historyTrims: () => null })].map(([toolCallId, fetchPattern]) => ({ toolCallId, scenarioId: "s", fetchPattern })));
    assert.deepEqual(parts(overlapping), [0, 0, 0, 1]);
    assert.match(overlapping.meaning, /Paging indicated means a new page request followed a completed call whose result pointed to another page\. WIRE compares requests, not results\./);
});

function chat() {
    const now = Date.now() - 600000;
    const event = (id, type, data, offset, parentId) => ({ id, type, timestamp: new Date(now + offset * 1000).toISOString(), data, ...(parentId ? { parentId } : {}) });
    const call = (n, args, end) => [
        event(`start-${n}`, "tool.execution_start", { toolCallId: `call-${n}`, toolName: "workiq-fetch", mcpToolName: "fetch",
            mcpServerName: "workiq", turnId: "turn", arguments: args }, 10 * n, "prompt"),
        event(`end-${n}`, "tool.execution_complete", { toolCallId: `call-${n}`, turnId: "turn", success: true, ...end }, 10 * n + 5, `start-${n}`),
    ];
    const messages = { entityUrls: ["/me/messages?$top=50"] }, events = { entityUrls: ["/me/events"] };
    return [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString() }, 0),
        event("prompt", "user.message", { content: "Summarize my invented mail and calendar." }, 1, "startup"),
        // Genuine paging: the first page points to another, the next call follows that link.
        ...call(1, messages, { result: { content: page(true) } }),
        ...call(2, { entityUrls: [`${LINK}&$top=50`] }, { result: { content: page(false, "SECOND-PAGE") } }),
        // The same first page asked for again, after the pages were read.
        ...call(3, messages, { result: { content: page(true) } }),
        // A result too large to show went to a file, so its page information can't be read.
        ...call(4, events, { result: { content: "Large output written to a file." }, toolTelemetry: spilled }),
        ...call(5, { entityUrls: ["/me/events?$skiptoken=INVENTED-GUESS"] }, { result: { structuredContent: { results: [{ statusCode: 200, body: { value: [] } }] } } }),
        ...call(6, events, { result: { content: "Large output written to a file." }, toolTelemetry: spilled }),
    ];
}

async function installation(t, events) {
    const { root, context } = await privateFixture(t, []);
    const config = { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
    const db = new DatabaseSync(config.appDbPath);
    try {
        db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented paging", "chat", null, "local");
    } finally { db.close(); }
    const file = path.join(config.sessionRoot, sourceId, "events.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    const collector = await createCollector(context, { timers: false });
    t.after(() => collector.close());
    await collector.configure({ ...config, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    for (let n = 0; n < 6; n++) {
        const result = await collector.collectNow();
        if (!result.metrics.backlogBytes && !result.metrics.lastBytesRead) break;
    }
    return { root, context, collector, state: await loadBoardState(context) };
}

test("collection tells a genuine next page apart from fetching again, and says when it can't tell", async t => {
    const { root, context, state } = await installation(t, chat());
    const calls = new Map(state.evidence.flatMap(record => record.toolCalls).map(call => [call.toolCallId, call]));
    // The agent's own request arguments are kept as before; nothing from a result is: not its link, token or content.
    const files = (await fs.readdir(root, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile() && entry.name !== "events.jsonl" && entry.name !== "data.db");
    const stored = (await Promise.all(files.map(file => fs.readFile(path.join(file.parentPath, file.name), "utf8")))).join("\n");
    assert.match(stored, /INVENTED-GUESS/, "the store itself is what's checked");
    assert.doesNotMatch(stored, /INVENTED-SUBJECT|SECOND-PAGE/);
    assert.doesNotMatch(JSON.stringify(calls.get("call-1")), /INVENTED-PAGE-TOKEN|nextLink/);
    assert.deepEqual(calls.get("call-1").nextPage, { version: 1, status: "present" });
    assert.deepEqual(calls.get("call-2").nextPage, { version: 1, status: "absent" });
    assert.deepEqual(calls.get("call-4").nextPage, { version: 1, status: "unavailable", reason: "saved-to-file" });

    const analytics = buildActivityAnalytics(state.evidence, { layer: "tool", filters: { scope: "all" } });
    const rows = buildActivitySelection(state.evidence, { layer: "tool", filters: { scope: "all" } }).rows;
    const reading = id => rows.find(row => row.toolCallId === id).fetchPattern;
    assert.equal(reading("call-1").repeat, null);
    assert.deepEqual([reading("call-2").repeat.kind, reading("call-2").repeat.of], ["next-page", "call-1"], "the counterexample: a second call is a genuine next page");
    assert.equal(reading("call-2").plain.sequence, null);
    assert.deepEqual([reading("call-3").repeat.kind, reading("call-3").repeat.basis], ["fetched-again", "same-request"]);
    assert.deepEqual([reading("call-5").repeat.kind, reading("call-5").repeat.basis], ["unclear", "marker-unavailable"],
        "a page request after a result whose page information went to a file is insufficient evidence, not a loop");
    assert.equal(reading("call-5").repeat.afterLargeResult, "call-4");
    assert.deepEqual([reading("call-6").repeat.kind, reading("call-6").repeat.basis, reading("call-6").repeat.afterLargeResult], ["fetched-again", "same-request", "call-4"]);
    assert.match(reading("call-6").plain.sequence, /too large and went to a file\. WIRE shows the order these happened in, not the reason\./);
    assert.deepEqual([reading("call-6").repeat.historyTrims, reading("call-6").repeat.afterHistoryTrim], ["complete", null], "the request was read whole and no trim was recorded");

    const summary = analytics.fetchPatterns;
    assert.equal(summary.repeats.calls.text, "66.7% (4)");
    assert.equal(summary.repeats.nextPage.text, "25% (1)");
    assert.equal(summary.repeats.fetchedAgain.text, "50% (2)");
    assert.deepEqual([summary.repeats.matchingDetails.text, summary.repeats.differentDetails.text], ["50% (2)", "0% (0)"], "both asked for exactly what an earlier call did");
    assert.equal(summary.repeats.unclearMarkerUnavailable.text, "25% (1)");
    assert.equal(summary.afterLargeResult.calls.text, "66.7% (2)");
    assert.equal(summary.nextPage.savedToFile.text, "33.3% (2)");

    // An older WIRE kept only a present marker on returned entries; anything else it saved is not kept, never absent.
    await replaceEvidence(context, records => ({ records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(({ nextPage: _page, ...call }) => call) })), importCoverage: state.importCoverage }));
    const older = (await loadBoardState(context)).evidence;
    const olderRows = buildActivitySelection(older, { layer: "tool", filters: { scope: "all" } }).rows;
    const olderReading = id => olderRows.find(row => row.toolCallId === id).fetchPattern;
    assert.equal(olderReading("call-1").nextPage.status, "present");
    assert.equal(olderReading("call-2").nextPage.status, "not-kept");
    assert.deepEqual([olderReading("call-2").repeat.kind, olderReading("call-2").repeat.basis], ["next-page", "next-page"]);
    assert.equal(olderReading("call-5").repeat.earlierPage.status, "not-kept");
});

test("a repeat links back to the matching fetch across intervening pages in both Analyze and the reader", async t => {
    const events = chat();
    events.find(event => event.id === "end-4").data.rte = true;
    events.find(event => event.id === "end-5").data.rte = false;
    const last = events.findIndex(event => event.id === "start-6");
    const at = new Date(Date.parse(events[last].timestamp) - 1000).toISOString();
    events.splice(last, 0, { id: "trim", type: "session.compaction_complete", timestamp: at,
        data: { compactionAttemptId: "a1", success: true, trigger: "threshold" } });
    const { context, state } = await installation(t, events);
    const { scenarios: [request], analytics } = await currentStatePayload(context, state);
    assert.deepEqual(request.toolCalls.map(call => call.toolCallId), ["call-1", "call-2", "call-3", "call-4", "call-5", "call-6"]);
    const reader = fetchPatternReadings(request, { historyTrims: () => request.runFactsReading.historyTrims });
    for (const call of request.toolCalls) {
        const row = analytics.calls.find(row => row.toolCallId === call.toolCallId);
        assert.deepEqual(row.fetchPattern, reader.get(call.toolCallId));
        assert.deepEqual(row.copilotFacts, callFactsReading(call));
    }
    const { savedToFile, experimentSignal } = analytics.copilotFacts;
    assert.deepEqual([savedToFile.count, savedToFile.of, savedToFile.sizes.largest], [2, 6, "200 KB"]);
    const file = analytics.calls.find(row => row.toolCallId === "call-4").copilotFacts;
    assert.equal(file.originalBytes, 204800);
    assert.equal(file.plain.whyFile, "Copilot puts results over 20 KB in a file instead of in the chat.");
    assert.deepEqual([experimentSignal.on.text, experimentSignal.offOrNotReported.text, experimentSignal.notAvailable.text],
        ["16.7% (1)", "16.7% (1)", "66.7% (4)"]);
    assert.deepEqual(reader.get("call-6").repeat.afterHistoryTrim, { at, kind: "compaction" });
    assert.equal(reader.get("call-5").repeat.afterHistoryTrim, null);
    assert.equal(analytics.fetchPatterns.afterHistoryTrim.calls.text, "33.3% (1)");
    assert.deepEqual([...reader.values()].map(({ repeat }) => repeat && [repeat.basis, repeat.of]), [
        null, ["next-page", "call-1"], ["same-request", "call-1"],
        null, ["marker-unavailable", "call-4"], ["same-request", "call-4"],
    ]);
    assert.match(reader.get("call-2").plain.repeat, /earlier result pointed to another page and this call asked for one/);

    const [first, next] = request.toolCalls;
    const withEnd = completedAt => fetchPatternReadings({ toolCalls: [{ ...first, completedAt }, next] }).get(next.toolCallId);
    assert.equal(withEnd(next.completedAt).repeat.basis, "overlapping");
    assert.equal(withEnd(null).repeat.kind, "unclear");
    assert.match(withEnd(null).plain.repeat, /completion time.*not recorded/);
});

test("a main-chat trim between two fetches of the same operation is a sequence; a sub-agent trim or missing trims are not", () => {
    const at = seconds => new Date(Date.UTC(2026, 11, 1, 12, 0, seconds)).toISOString();
    const call = (id, start, end) => ({ toolCallId: id, tool: "workiq-fetch", requestArgs: { entityUrls: ["/me/messages"] }, startedAt: at(start), completedAt: at(end) });
    const record = { toolCalls: [call("first", 0, 2), call("again", 20, 22)] };
    const trims = (events, complete = true) => () => ({ version: 1, complete, events });
    const main = { eventId: "trim", at: at(10), kind: "compaction", scope: "main" };
    const repeat = options => fetchPatternReadings(record, options).get("again").repeat;
    assert.deepEqual(repeat({ historyTrims: trims([main]) }).afterHistoryTrim, { at: at(10), kind: "compaction" });
    assert.match(fetchPatternReadings(record, { historyTrims: trims([main]) }).get("again").plain.sequence, /trimmed the chat history \(compaction\)/);
    assert.equal(repeat({ historyTrims: trims([{ ...main, scope: "sub-agent" }]) }).afterHistoryTrim, null);
    assert.equal(repeat({ historyTrims: trims([{ ...main, at: at(1) }]) }).afterHistoryTrim, null, "a trim before the earlier call finished isn't between them");
    assert.deepEqual(repeat({ historyTrims: trims([{ ...main, at: at(1) }]) }).historyTrimTiming, { at: at(1), kind: "compaction", reason: "during-earlier-call" });
    assert.match(fetchPatternReadings(record, { historyTrims: trims([{ ...main, at: at(1) }]) }).get("again").plain.sequence,
        /while the earlier call was still running, so the trim isn't counted as between the two calls\. WIRE shows the order/);
    assert.equal(repeat({ historyTrims: trims([main]) }).historyTrimTiming, null, "a genuine trim between them is not also unplaced");
    assert.equal(repeat({ historyTrims: trims([], false) }).historyTrims, "partial");
    assert.equal(repeat({ historyTrims: trims([]) }).historyTrims, "complete");
    assert.equal(repeat({ historyTrims: () => null }).historyTrims, "not-kept");
    assert.equal(repeat({}).historyTrims, "not-kept");
    record.toolCalls.push(call("third", 30, 32));
    const third = fetchPatternReadings(record, { historyTrims: trims([main]) }).get("third");
    assert.equal(third.repeat.of, "again");
    assert.equal(third.repeat.afterHistoryTrim, null, "the trim predates both linked calls");
    assert.equal(third.repeat.historyTrimTiming, null, "a trim before the earlier call started belongs to neither");
    const lastTrim = at => fetchPatternReadings(record, { historyTrims: trims([{ ...main, at }]) }).get("third").repeat.afterHistoryTrim;
    const lastTiming = at => fetchPatternReadings(record, { historyTrims: trims([{ ...main, at }]) }).get("third").repeat.historyTrimTiming;
    assert.equal(lastTrim(at(21)), null, "the trim was during the linked call");
    assert.equal(lastTiming(at(21)).reason, "during-earlier-call");
    assert.equal(lastTrim(at(25)).at, at(25));
    record.toolCalls[1].completedAt = null;
    assert.equal(lastTrim(at(25)), null, "the linked call's completion time is missing");
    assert.equal(lastTiming(at(25)).reason, "completion-unknown", "an unknown completion is said as unknown, never as no trim");
    assert.match(fetchPatternReadings(record, { historyTrims: trims([{ ...main, at: at(25) }]) }).get("third").plain.sequence,
        /completion time wasn't recorded, so WIRE can't tell whether the trim came between the two calls/);
    const rows = [...fetchPatternReadings(record, { historyTrims: trims([{ ...main, at: at(25) }]) })].map(([toolCallId, fetchPattern]) => ({ scenarioId: "s", toolCallId, fetchPattern }));
    const trimSummary = summarizeFetchPatterns(rows).afterHistoryTrim;
    assert.deepEqual([trimSummary.calls.text, trimSummary.timingUnknown.text, trimSummary.duringEarlierCall.text], ["0% (0)", "50% (1)", "0% (0)"]);
    assert.match(fetchLinesOf({ ...summarizeFetchPatterns(rows) }), /for 50% \(1 of 2 such repeats\) Copilot trimmed after the earlier call started, but that call's completion time wasn't recorded/);
});

test("a main-chat compaction recorded between two fetches of the same data is shown in order, through collection", async t => {
    const now = Date.now() - 600000;
    const event = (id, type, data, offset) => ({ id, type, timestamp: new Date(now + offset * 1000).toISOString(), data });
    const fetch = (n, offset) => [
        event(`start-${n}`, "tool.execution_start", { toolCallId: `call-${n}`, toolName: "workiq-fetch", mcpToolName: "fetch",
            mcpServerName: "workiq", turnId: "turn", arguments: { entityUrls: ["/me/messages"] } }, offset),
        event(`end-${n}`, "tool.execution_complete", { toolCallId: `call-${n}`, turnId: "turn", success: true, result: { content: page(false) } }, offset + 1),
    ];
    const { state } = await installation(t, [
        event("startup", "session.start", { sessionId: sourceId, version: 1, producer: "copilot-agent", startTime: new Date(now).toISOString() }, 0),
        event("prompt", "user.message", { content: "Summarize my invented mail." }, 1),
        ...fetch(1, 10),
        event("trim-start", "session.compaction_start", { compactionAttemptId: "a1", trigger: "threshold" }, 20),
        event("trim-end", "session.compaction_complete", { compactionAttemptId: "a1", trigger: "threshold", success: true, summaryContent: "INVENTED-SUMMARY" }, 21),
        ...fetch(2, 30),
    ]);
    const rows = buildActivitySelection(state.evidence, { layer: "tool", filters: { scope: "all" } }).rows;
    const again = rows.find(row => row.toolCallId === "call-2").fetchPattern.repeat;
    assert.deepEqual([again.kind, again.basis, again.afterHistoryTrim?.kind, again.historyTrims], ["fetched-again", "same-request", "compaction", "complete"]);
    assert.match(rows.find(row => row.toolCallId === "call-2").fetchPattern.plain.sequence, /trimmed the chat history \(compaction\) between the earlier call and this one\. WIRE shows the order/);
    const summary = buildActivityAnalytics(state.evidence, { layer: "tool", filters: { scope: "all" } }).fetchPatterns;
    assert.equal(summary.afterHistoryTrim.calls.text, "100% (1)");
    assert.equal(summary.afterHistoryTrim.trimsKept.text, "100% (1)");
});

test("page information is collected only from new completions", async t => {
    const { context, collector, state } = await installation(t, chat());
    const before = new Map(state.evidence.flatMap(record => record.toolCalls).map(call => [call.toolCallId, call]));
    assert.equal(before.get("call-1").nextPage.status, "present");
    await replaceEvidence(context, records => ({ records: records.map(record => ({ ...record,
        toolCalls: record.toolCalls.map(({ nextPage: _page, ...call }) => call) })), importCoverage: state.importCoverage }));
    assert.equal((await collector.collectNow()).metrics.lastBytesRead, 0, "no history read for missing page information");
    const after = new Map((await loadBoardState(context)).evidence.flatMap(record => record.toolCalls).map(call => [call.toolCallId, call]));
    for (const [id, { nextPage: _page, ...saved }] of before) assert.deepEqual(after.get(id), saved, id);
});
