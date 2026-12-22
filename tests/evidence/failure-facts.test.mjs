import test from "node:test";
import assert from "node:assert/strict";
import { buildFailureFacts, shownFailureFacts } from "../../lib/failure-facts.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { fixture } from "../support/helpers.mjs";

const timeout = { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null,
    diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure",
        message: "MCP server 'workiq': McpError: MCP error 1004: Work IQ took too long to respond" } };
const denied = { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null,
    diagnostic: { version: 1, source: "workiq-error-json", status: "recorded", code: "accessDenied", statusCode: 403,
        message: "The sharing link no longer exists, or you do not have permission to access it." } };

function call(id, tool, startedAt, durationMs, failure, requestArgs = {}) {
    return { tool, toolCallId: id, startEventId: `start-${id}`, completionEventId: `end-${id}`, startedAt, durationMs, requestArgs,
        toolSucceeded: !failure, reportedOutcome: failure ? "failed" : "succeeded", apiResults: [], observedGraphHttp: false,
        ...(failure && { failureEvidence: failure }) };
}
function request(id, calls) { return { ...fixture(id), toolCalls: calls }; }

const records = [
    request("earlier", [call("e1", "workiq-ask", "2026-11-09T16:00:00.000Z", 90000, timeout), call("e2", "workiq-ask", "2026-11-09T16:05:00.000Z", 4000)]),
    request("run", [
        call("r1", "workiq-ask", "2026-12-03T23:04:50.000Z", 91069, timeout),
        call("r2", "workiq-ask", "2026-12-03T23:06:24.000Z", 31246),
        call("r3", "workiq-ask", "2026-12-03T23:07:00.000Z", 90270, timeout),
        call("r4", "workiq-retrieve", "2026-12-03T23:08:00.000Z", 5000),
        call("r5", "workiq-fetch_blob", "2026-12-03T23:10:00.000Z", 5000, null, { path: "/drives/INVENTED/items/INVENTED/content" }),
        call("r6", "workiq-fetch_blob", "2026-12-03T23:21:10.000Z", 1970, denied, { path: "/shares/u!INVENTED/driveItem/content" }),
    ]),
];

test("failure facts count the run, each recorded reason, this request's siblings and recurrence across kept calls", () => {
    const facts = buildFailureFacts(records), run = facts.get("run");
    assert.deepEqual(run.calls, { total: 6, completed: 3, failed: 3, noResult: 0, other: 0 });
    assert.equal(facts.has("earlier"), true);
    const [ask, blob] = run.failures;
    assert.deepEqual([ask.tool, ask.kind, ask.mcpError, ask.toolCallIds, ask.durationsMs], ["workiq-ask", "timeout", "1004", ["r1", "r3"], [91069, 90270]]);
    assert.deepEqual(ask.sameToolHere, { calls: 3, completed: 1 });
    assert.deepEqual(ask.recurrence, { failed: 3, interactions: 2, firstAt: "2026-11-09T16:00:00.000Z", lastAt: "2026-12-03T23:07:00.000Z", toolCalls: 5 });
    assert.deepEqual([blob.kind, blob.status, blob.codes, blob.operation, blob.service], ["access", 403, ["accessDenied"], "/shares/{id}/driveItem/content", "Files"]);
    assert.equal(blob.message, "The sharing link no longer exists, or you do not have permission to access it.");
    assert.doesNotMatch(blob.limit, /second/);

    const results = createRecordedResults({ screen: true }), day = value => value.slice(5, 10);
    assert.equal(results.runCompletion(run), "Tool calls completed in this request: 50% (3 of 6).");
    assert.deepEqual(results.failureFacts(run, ["r1", "r3"], { day }), ["They ran for 91 and 90 seconds.",
        "The other workiq-ask call in this request completed.",
        "Of the workiq-ask calls WIRE kept since 11-09, 60% (3 of 5) timed out, in 2 requests from 11-09 to 12-03."]);
    assert.deepEqual(results.failureFacts(run, ["r1"], { day }).slice(0, 1), ["1 of the 2 other workiq-ask calls in this request completed."]);
    assert.deepEqual(results.failureFacts(run, ["r6"], { day }), ["The other workiq-fetch_blob call in this request completed.",
        "The one other workiq-fetch_blob call WIRE kept since 11-09 didn’t fail this way."]);
    assert.equal(results.failureFacts(run, ["r2"]), null, "a completed call has no failure facts");
});

test("an unrecognized error recurs only with its own MCP error number", () => {
    const odd = number => ({ version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null,
        diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure", message: `MCP error ${number}: Invented trouble` } });
    const facts = buildFailureFacts([request("one", [call("a", "workiq-ask", "2026-12-01T10:00:00.000Z", 1000, odd(1801))]), request("two", [call("b", "workiq-ask", "2026-12-02T10:00:00.000Z", 1000, odd(1802))])]);
    for (const id of ["one", "two"]) assert.deepEqual([facts.get(id).failures[0].kind, facts.get(id).failures[0].recurrence.failed], ["unknown", 1]);
    const generic = number => ({ ...call(`g-${number}`, "workiq-ask", `2026-12-03T10:00:0${number - 1800}.000Z`, 1000, { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "not-supplied", messageSignal: null }),
        resultEvidence: { version: 1, diagnostic: { version: 1, source: "result-error", status: "recorded", code: "failure", message: `MCP error ${number}: Invented trouble` } } });
    const apart = buildFailureFacts([request("one", [generic(1801)]), request("two", [generic(1802)])]);
    for (const id of ["one", "two"]) assert.equal(apart.get(id).failures[0].recurrence.failed, 1);
    // Nor does one told apart only by the details kept with it; a request ID alone doesn't make it another error.
    const detailed = (id, second, code, requestId) => call(id, "workiq-ask", `2026-12-05T10:00:0${second}.000Z`, 1000, { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "not-supplied", messageSignal: null,
        diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure", requestId, details: [{ code }] } });
    const kept = buildFailureFacts([request("one", [detailed("a", 1, "Conflict", "r-1")]), request("two", [detailed("b", 2, "Duplicate", "r-2")]), request("three", [detailed("c", 3, "Duplicate", "r-3")])]);
    assert.deepEqual(["one", "two", "three"].map(id => [kept.get(id).failures[0].kind, kept.get(id).failures[0].recurrence.failed]), [["unknown", 1], ["unknown", 2], ["unknown", 2]]);
    // Nor does one known only by what its entries returned.
    const returned = (id, statusCode, second) => ({ ...call(id, "workiq-fetch", `2026-12-04T10:00:0${second}.000Z`, 1000, { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "not-supplied", messageSignal: null }),
        apiResults: [{ index: 0, statusCode }] });
    const entries = buildFailureFacts([request("one", [returned("a", 409, 1)]), request("two", [returned("b", 412, 2)]), request("three", [returned("c", 412, 3)])]);
    assert.deepEqual(["one", "two", "three"].map(id => [entries.get(id).failures[0].kind, entries.get(id).failures[0].recurrence.failed]), [["unknown", 1], ["unknown", 2], ["unknown", 2]]);
});

const serverError = { version: 1, reason: "error-code-recorded", code: "InternalServerError", messageStatus: "text-excluded", messageSignal: null };
const chat = (id, session, calls) => ({ ...request(id, calls), sourceSessionId: session });

test("failure insights say what came later in the chat, which names only failed calls used and how long completed calls ran", () => {
    const fetch = (select, chatId = "INVENTED") => ({ entityUrls: [`/chats/${chatId}/messages?$select=${select}&$top=20`] });
    const facts = buildFailureFacts([
        chat("first", "chat-a", [
            call("f1", "workiq-fetch", "2026-11-10T19:47:00.000Z", 1600, serverError, fetch("id,body,attachments")),
            call("a1", "workiq-ask", "2026-11-10T19:48:00.000Z", 90000, timeout),
            call("d1", "workiq-fetch", "2026-11-10T19:49:00.000Z", 1700, denied, { entityUrls: ["/shares/u!INVENTED/driveItem"] }),
        ]),
        chat("next", "chat-a", [
            call("f2", "workiq-fetch", "2026-11-10T19:51:00.000Z", 2700, null, fetch("id,body")),
            call("a2", "workiq-ask", "2026-11-10T20:00:00.000Z", 120000),
        ]),
        chat("elsewhere", "chat-b", [call("f3", "workiq-fetch", "2026-11-11T09:00:00.000Z", 2000, null, fetch("id,body", "OTHER")),
            call("a3", "workiq-ask", "2026-11-11T09:05:00.000Z", 30000)]),
    ]).get("first");
    const results = createRecordedResults({ screen: true }), day = value => value.slice(5, 10);
    const lines = ids => results.failureInsights(facts, ids, { day }).map(({ lead, text }) => `${lead}: ${text}`);
    // The later completed call used the same path; only the failed call asked for attachments.
    assert.deepEqual(lines(["f1"]), [
        "Later in this chat: A later workiq-fetch call to /chats/{id}/messages completed. It started 4 minutes after the failed call started, on the same path.",
        "Arguments: None of the 2 completed workiq-fetch calls to /chats/{id}/messages WIRE kept since 11-10 asked for attachments in $select; this one did."]);
    // A timeout has no operation to compare arguments with; WIRE counts calls of the tool that ran longer and completed.
    assert.deepEqual(lines(["a1"]), [
        "Later in this chat: A later workiq-ask call completed. It started 12 minutes after the failed call started.",
        "Timing: 33.3% (1 of 3) of the workiq-ask calls WIRE kept since 11-10 ran longer than this one and still completed, the longest for 120 seconds."]);
    // Nothing later to the same operation is a kept absence; with no completed call to compare, there is no Arguments line.
    assert.deepEqual(lines(["d1"]), ["Later in this chat: WIRE kept no later workiq-fetch call to /shares/{id}/driveItem."]);
    assert.deepEqual(facts.failures.find(entry => entry.toolCallIds.includes("f1")).arguments,
        { completed: 2, onlyFailed: ["field:$select:attachments"], sameAsCompleted: 0 });
    facts.failures.find(entry => entry.toolCallIds.includes("f1")).laterInChat.firstCompletedAfterMs = null;
    assert.equal(lines(["f1"])[0], "Later in this chat: A later workiq-fetch call to /chats/{id}/messages completed, on the same path.");
});

test("timeout comparisons explain which calls had a recorded duration in the reader and agent", () => {
    const timing = duration => {
        const facts = buildFailureFacts([request("run", [
            call("slow", "workiq-fetch", "2026-11-10T19:00:00Z", 30000, timeout),
            call("first", "workiq-fetch", "2026-11-10T19:01:00Z", 0),
            call("second", "workiq-fetch", "2026-11-10T19:02:00Z", duration),
            call("missing", "workiq-fetch", "2026-11-10T19:03:00Z", undefined),
        ])]).get("run");
        const shown = shownFailureFacts(facts, { timeZone: "UTC", locale: "en-US" }).failures[0];
        const reader = createRecordedResults({ screen: true }).failureInsights(facts, ["slow"], { day: () => "Nov 10" });
        const text = reader.find(item => item.key === "durations").text;
        assert.equal(shown.insights.find(item => item.lead === "Timing").text, text);
        assert.match(shown.sentences.at(-1), /other 3 workiq-fetch calls/);
        return text;
    };
    assert.equal(timing(30000), "WIRE has durations for 2 of the 3 other workiq-fetch calls since Nov 10. None of those ran longer than this one and completed.");
    assert.equal(timing(60000), "WIRE has durations for 3 of the 4 workiq-fetch calls since Nov 10. Of those, 33.3% (1 of 3) ran longer than this one and still completed, the longest for 60 seconds.");
});

test("an untimed timeout in the group does not exclude a timed peer from comparison", () => {
    const timing = (...peers) => {
        const facts = buildFailureFacts([request("run", [
            call("timed", "workiq-ask", "2026-11-10T19:00:00Z", 90000, timeout),
            call("untimed", "workiq-ask", "2026-11-10T19:02:00Z", undefined, timeout),
            ...peers,
        ])]).get("run");
        return shownFailureFacts(facts, { timeZone: "UTC", locale: "en-US" }).failures[0].insights.find(item => item.lead === "Timing")?.text;
    };
    const other = call("other", "workiq-ask", "2026-11-10T19:04:00Z", 2000);
    const missing = call("missing", "workiq-ask", "2026-11-10T19:06:00Z", undefined);
    assert.equal(timing(missing), undefined, "no other recorded duration to compare");
    assert.equal(timing(other), "No other workiq-ask call WIRE kept since Nov 10 ran longer than the longest timed call in this group and completed.");
    assert.match(timing(other, missing, call("second", "workiq-ask", "2026-11-10T19:08:00Z", 1000)), /durations for 2 of the 3 other workiq-ask calls/);
});

test("a missing fetch path proves neither a later match nor its absence", () => {
    const path = { entityUrls: ["/chats/INVENTED/messages"] };
    const later = (first, next) => buildFailureFacts([chat("sample", "chat-a", [
        call("failed", "workiq-fetch", "2026-11-10T19:00:00.000Z", 500, serverError, first),
        call("later", "workiq-fetch", "2026-11-10T19:00:04.000Z", 600, null, next),
    ])]).get("sample").failures[0];
    for (const entry of [later({}, {}), later({}, path), later(path, {})]) {
        assert.equal(entry.laterInChat, null);
        assert.equal(entry.laterOperationUnknown, true);
    }
    assert.equal(later(path, path).laterInChat.completed, 1);
    assert.equal(later(path, { entityUrls: ["/me/drive"] }).laterInChat.calls, 0);
    const batch = later(path, { entityUrls: ["/me/drive", {}] });
    assert.equal(batch.laterInChat, null);
    assert.equal(batch.laterOperationUnknown, true);
    const mixed = buildFailureFacts([chat("mixed", "chat-b", [
        call("f", "workiq-fetch", "2026-11-10T19:00:00.000Z", 500, serverError, path),
        call("unknown", "workiq-fetch", "2026-11-10T19:00:04.000Z", 500, null),
        call("confirmed", "workiq-fetch", "2026-11-10T19:00:08.000Z", 500, null, path),
    ])]).get("mixed");
    const insight = createRecordedResults({ screen: true }).failureInsights(mixed, ["f"], { day: value => value });
    assert.match(insight.find(item => item.key === "later")?.text ?? "", /At least one.*completed.*missing path/i);
    assert.doesNotMatch(insight[0].text, /%|no later|retry|first came/i);
});

test("a group's own repeats count as calls made again, the same rule as the agent's eval patterns", () => {
    const results = createRecordedResults({ screen: true }), day = value => value.slice(5, 10);
    const insight = (records, id, ids) => results.failureInsights(buildFailureFacts(records).get(id), ids, { day }).find(row => row.key === "later").text;
    const facts = (records, id) => buildFailureFacts(records).get(id).failures[0].laterInChat;
    // Three timeouts in a row and nothing after: called again, never "no later call".
    const repeated = [chat("three", "chat-r", [call("t1", "workiq-ask", "2026-11-10T19:00:00.000Z", 90000, timeout),
        call("t2", "workiq-ask", "2026-11-10T19:02:00.000Z", 90000, timeout), call("t3", "workiq-ask", "2026-11-10T19:04:00.000Z", 90000, timeout)])];
    assert.deepEqual(facts(repeated, "three"), { calls: 2, repeats: 2, completed: 0, firstCompletedAfterMs: null, sameTarget: null });
    assert.equal(insight(repeated, "three", ["t1", "t2", "t3"]), "Called again 2 times after the first of these, failing the same way; no other workiq-ask call followed.");
    // A completed call between two failures of the group is a later call to it, timed from the first failure.
    const between = [chat("between", "chat-s", [call("b1", "workiq-ask", "2026-11-10T19:00:00.000Z", 90000, timeout),
        call("b2", "workiq-ask", "2026-11-10T19:03:00.000Z", 30000), call("b3", "workiq-ask", "2026-11-10T19:05:00.000Z", 90000, timeout)])];
    assert.deepEqual(facts(between, "between"), { calls: 2, repeats: 1, completed: 1, firstCompletedAfterMs: 180000, sameTarget: false });
    assert.equal(insight(between, "between", ["b1", "b3"]), "Called again once after the first of these, failing the same way; one other workiq-ask call completed. It started 3 minutes after the first failed call in this group started.");
});

test("later history measures the earliest start among completed matches, even with tied starts", () => {
    const ask = (id, second, duration, error) => call(id, "workiq-ask", `2026-11-10T19:00:${second}.000Z`, duration, error);
    const failures = [ask("a", "01", 3500, timeout), ask("b", "06", 1200, serverError)];
    const slow = ask("slow", "21", 25000), fast = ask("fast", "31", 2000);
    const history = calls => {
        const facts = buildFailureFacts([request("run", calls)]).get("run");
        const group = facts.failures.find(entry => entry.toolCallIds.includes("a"));
        assert.equal(group.laterInChat.firstCompletedAfterMs, 20000);
        return createRecordedResults({ screen: true }).failureInsights(facts, group.toolCallIds).find(row => row.key === "later").text;
    };
    const expected = "66.7% (2 of 3) of the later workiq-ask calls completed. Among those that completed, the earliest start was 20 seconds after the failed call started.";
    assert.equal(history([...failures, fast, slow]), expected);
    assert.equal(history([...failures, { ...fast, startedAt: slow.startedAt }, slow]), expected);
    assert.equal(history([...failures, slow, fast, ask("repeat", "41", 4000, timeout)]),
        "Called again once after the first of these, failing the same way; 66.7% (2 of 3) of the other later workiq-ask calls completed. Among those that completed, the earliest start was 20 seconds after the first failed call in this group started.");
});

test("two other calls read as both or neither, never all 2 or none of the 2", () => {
    const run = buildFailureFacts(records).get("run"), results = createRecordedResults({ screen: true }), day = value => value.slice(5, 10);
    const sentence = completed => {
        const copy = structuredClone(run);
        copy.failures[0].sameToolHere = { calls: 3, completed };
        return results.failureFacts(copy, ["r1"], { day })[0];
    };
    assert.equal(sentence(2), "Both other workiq-ask calls in this request completed.");
    assert.equal(sentence(1), "1 of the 2 other workiq-ask calls in this request completed.");
    assert.equal(sentence(0), "Neither of the other 2 workiq-ask calls in this request completed.");
});

test("calls under a second read in tenths, never as 0 seconds", () => {
    const run = structuredClone(buildFailureFacts(records).get("run")), results = createRecordedResults({ screen: true }), day = value => value.slice(5, 10);
    run.failures[0].durationsMs = [420, 30];
    assert.equal(results.failureFacts(run, ["r1", "r3"], { day })[0], "They ran for 0.4 and under 0.1 seconds.");
    run.failures[0].durationsMs = [1000, 8460];
    assert.equal(results.failureFacts(run, ["r1", "r3"], { day })[0], "They ran for 1 and 8.5 seconds.");
});
