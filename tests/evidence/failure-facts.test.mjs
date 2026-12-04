import test from "node:test";
import assert from "node:assert/strict";
import { buildFailureFacts } from "../../lib/failure-facts.mjs";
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
