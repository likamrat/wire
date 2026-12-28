import test from "node:test";
import assert from "node:assert/strict";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { OUTCOMES } from "../../lib/analytics.mjs";
import { fixture } from "../support/helpers.mjs";

function source() {
    const record = fixture("facet");
    record.toolCalls = ["succeeded", "failed", undefined, "partial"].map((outcome, index) => ({
        ...record.toolCalls[0], toolCallId: `facet-${index}`, startEventId: `facet-start-${index}`,
        toolSucceeded: undefined, reportedOutcome: outcome, startedAt: `2026-09-${10 + index}T23:30:00Z`,
        requestArgs: { entityUrls: index === 3 ? ["/me/messages", "/me/calendar"] : ["/me/messages"] },
        requestedApiPath: "/me/messages",
        apiResults: [{ index: 0, statusCode: 200 }, { index: 1, statusCode: 503 }, { index: 2, statusCode: null }, { index: 3, statusCode: 302 }],
    }));
    const duplicate = { ...structuredClone(record), scenarioId: "legacy-facet", isLegacy: true };
    const second = { ...structuredClone(record), scenarioId: "facet-other", sourceSessionId: "other-session", projectId: "other-project" };
    return [record, duplicate, second];
}

function reconcile(analytics) {
    assert.equal(OUTCOMES.reduce((sum, key) => sum + analytics.totals[key], 0), analytics.rows.length);
    assert.equal(analytics.groups.reduce((sum, group) => sum + group.total, 0), analytics.rows.length);
    assert.equal(analytics.workloadGroups.reduce((sum, group) => sum + group.total, 0), analytics.rows.length);
    assert.equal(analytics.timeSeries.points.reduce((sum, point) => sum + point.total, 0) + analytics.timeSeries.undatedCount, analytics.rows.length);
    assert.equal(OUTCOMES.reduce((sum, key) => sum + analytics.resultFacet.totals[key], 0), analytics.resultFacet.totals.count);
}

test("faceted result counts use identical canonical scope except outcome, including dedup and multi-target calls", () => {
    const records = source();
    for (const filters of [
        {}, { scope: "all" }, { scope: "legacy" }, { projectIds: ["test-project"] },
        { sourceSessionIds: ["other-session"] }, { workloads: ["Mail"] }, { workloads: ["Multiple workloads"] },
        { from: "2026-09-11", to: "2026-09-12", projectIds: ["test-project"], scope: "all" },
    ]) {
        const options = { bucket: "day", filters, timeContext: { timeZone: "America/Los_Angeles", locale: "en-US" } };
        const baseline = buildActivityAnalytics(records, options);
        for (const outcome of OUTCOMES) {
            const selected = buildActivityAnalytics(records, { ...options, filters: { ...filters, outcomes: [outcome] } });
            assert.deepEqual(selected.resultFacet.totals, baseline.totals);
            assert.equal(selected.totals.count, baseline.totals[outcome]);
            assert.ok(selected.rows.every(row => row.outcome === outcome));
            reconcile(selected);
        }
    }
    assert.equal(buildActivityAnalytics(records, { filters: { scope: "all" } }).totals.count, 8, "Two chats, not three aliases or per-target calls");
    assert.equal(buildActivityAnalytics(records, { filters: { workloads: ["Multiple workloads"] } }).totals.count, 2);
    const endpoint = buildActivityAnalytics(records).rows.find(row => row.targetCount > 1).endpoint.id;
    const scoped = buildActivityAnalytics(records, { filters: { endpoints: [endpoint], outcomes: ["partial"] } });
    assert.equal(scoped.resultFacet.totals.count, 2);
    assert.equal(scoped.totals.count, 2);
});

test("API returned results retain their own outcome facet, not parent tool outcomes", () => {
    const records = source();
    const baseline = buildActivityAnalytics(records, { layer: "reported-api" });
    assert.equal(baseline.totals.count, 32, "Eight canonical calls with four returned units each");
    for (const result of OUTCOMES) {
        const selected = buildActivityAnalytics(records, { layer: "reported-api", filters: { outcomes: [result] } });
        assert.deepEqual(selected.resultFacet.totals, baseline.totals);
        assert.equal(selected.totals.count, baseline.totals[result]);
        reconcile(selected);
    }
    const failed = buildActivityAnalytics(records, { layer: "reported-api", filters: { outcomes: ["failure"] } });
    assert.equal(failed.totals.count, 8, "Error result units, not the two failed parent calls");
    assert.equal(failed.apiCoverage.eligibleToolCalls, 8);
});

test("undated and empty outcome slices reconcile without fabricated timeline records", () => {
    const records = source();
    for (const record of records) {
        delete record.capturedAt;
        delete record.toolCalls[0].startedAt;
    }
    const selected = buildActivityAnalytics(records, { filters: { outcomes: ["success"] } });
    assert.equal(selected.timeSeries.undatedCount, 2);
    reconcile(selected);
    const empty = buildActivityAnalytics(records, { filters: { projectIds: ["missing"], outcomes: ["failure"] } });
    assert.equal(empty.resultFacet.totals.count, 0);
    assert.equal(empty.totals.count, 0);
    reconcile(empty);
});

function failedCall(id, failureEvidence) {
    const record = fixture(id);
    Object.assign(record.toolCalls[0], { toolSucceeded: false, reportedOutcome: "failed", apiResults: [], failureEvidence });
    return record;
}

test("failure reasons group failed calls by tool and the card's own reason, and filter to exactly those calls", () => {
    const access = { version: 1, reason: "error-code-recorded", code: "E_ACCESSDENIED", messageStatus: "text-excluded", messageSignal: "access-denial" };
    const records = [failedCall("denied-a", access), failedCall("denied-b", access), failedCall("silent", undefined), fixture("completed")];
    const options = { filters: { scope: "all" }, timeContext: { timeZone: "UTC", locale: "en-US" } };
    const all = buildActivityAnalytics(records, options);
    assert.deepEqual(all.failureReasons.map(({ id, title, calls, interactions }) => ({ id, title, calls, interactions })), [
        { id: "workiq-fetch|access", title: "Access refused", calls: 2, interactions: 2 },
        { id: "workiq-fetch|not-recorded", title: "No reason recorded", calls: 1, interactions: 1 },
    ]);
    assert.equal(all.failureReasons.reduce((sum, group) => sum + group.calls, 0), all.totals.failure);
    const chosen = buildActivityAnalytics(records, { ...options, filters: { scope: "all", failureReasons: ["workiq-fetch|access"] } });
    assert.deepEqual(chosen.rows.map(row => row.scenarioId).sort(), ["denied-a", "denied-b"]);
    // Choosing one reason keeps the others listed, so the choice can change without clearing it first.
    assert.deepEqual(chosen.failureReasons.map(group => group.id), all.failureReasons.map(group => group.id));
    assert.throws(() => buildActivityAnalytics(records, { ...options, filters: { failureReasons: ["workiq-fetch|guessed"] } }), /failure reasons/);
    assert.throws(() => buildActivityAnalytics(records, { ...options, layer: "reported-api", filters: { failureReasons: ["workiq-fetch|access"] } }), /only to Work IQ tool calls/);
});

test("a failure's recorded code, status or returned entries name its reason; a missing reason says why it's missing", () => {
    const excluded = { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null };
    const entry = (statusCode, code, message) => ({ index: 0, indexKind: "response-array-position", statusCode, errorCode: code, evidenceLevel: "intermediary-reported",
        errorDiagnostic: { version: 1, source: "workiq-error-json", status: "recorded", ...(code ? { code } : {}), message } });
    const withEntries = (id, failureEvidence, apiResults) => {
        const record = failedCall(id, failureEvidence);
        record.toolCalls[0].apiResults = apiResults;
        return record;
    };
    const records = [
        // Only the returned entry carries the error; the call itself recorded Copilot's generic marker.
        withEntries("entry-500", excluded, [entry(500, "InternalServerError", "Error while processing response.")]),
        withEntries("entry-403", excluded, [entry(403, null, "You do not have the required permissions to access this item."), { index: 1, statusCode: 200, errorCode: null }]),
        // A code WIRE's table doesn't name, carried by a returned 400.
        withEntries("code-400", { ...excluded, code: "InefficientFilter" }, [entry(400, "InefficientFilter", "The restriction or sort order is too complex for this operation.")]),
        failedCall("forbidden", { ...excluded, code: "Forbidden" }),
        failedCall("withheld", { ...excluded, diagnostic: { version: 1, source: "completion-error", status: "sensitive-excluded", code: "failure" } }),
        failedCall("quoted", { ...excluded, diagnostic: { version: 1, source: "workiq-error-json", status: "recorded", message: "Facet 'file' url must be a SharePoint or OneDrive URL." } }),
    ];
    const rows = buildActivityAnalytics(records, { filters: { scope: "all" }, timeContext: { timeZone: "UTC", locale: "en-US" } }).rows;
    const read = id => { const row = rows.find(value => value.scenarioId === id); return [row.failureKind, row.failureTitle, row.failureCode]; };
    assert.deepEqual(read("entry-500"), ["service", "Service error", "InternalServerError"]);
    assert.deepEqual(read("entry-403"), ["access", "Access refused", "HTTP 403"]);
    assert.deepEqual(read("code-400"), ["invalid", "Rejected as invalid", "InefficientFilter"]);
    assert.deepEqual(read("forbidden"), ["access", "Access refused", "Forbidden"]);
    assert.deepEqual(read("withheld"), ["withheld", "Error text withheld as sensitive", null]);
    assert.deepEqual(read("quoted"), ["unknown", "“Facet 'file' url must be a SharePoint or OneDrive URL.”", null]);
    const groups = buildActivityAnalytics(records, { filters: { scope: "all" }, timeContext: { timeZone: "UTC", locale: "en-US" } }).failureReasons;
    // A group shows a code only when every call in it recorded that code.
    assert.equal(groups.find(group => group.id === "workiq-fetch|access").code, null);
    // Every call's own code or status is still listed, so a mixed group names what its calls recorded.
    assert.deepEqual([...groups.find(group => group.id === "workiq-fetch|access").codes].sort(), ["Forbidden", "HTTP 403"]);
    assert.deepEqual(groups.find(group => group.id === "workiq-fetch|withheld").codes, []);
    assert.equal(groups.find(group => group.id === "workiq-fetch|withheld").uncodedCalls, 1);
    assert.equal(groups.find(group => group.id === "workiq-fetch|service").code, "InternalServerError");
});
