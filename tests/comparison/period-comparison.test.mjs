import test from "node:test";
import assert from "node:assert/strict";
import { buildPeriodComparison } from "../../lib/period-comparison.mjs";
import { qualityDisplayFixture } from "../evaluation/quality-display-fixtures.mjs";
import { periodFixture } from "./period-comparison-fixture.mjs";
import { buildAssessmentModel } from "../../lib/assessment-read-model.mjs";
import { privateFixture } from "../support/helpers.mjs";
import { executeAction } from "../../lib/server.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { buildTrends } from "../../lib/trends.mjs";

test("Compare, Analyze and Trends agree on exact call starts, not capture dates or the host clock", () => {
    const { state, input } = periodFixture();
    const starts = [
        "2026-11-01T00:00:00-04:00", "2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00",
        "2026-11-01T23:59:59.9999999-05:00", "2026-11-02T00:00:00-05:00",
        null, "2026-11-01T12:00:00", "2026-11-01",
    ];
    state.evidence = state.evidence.slice(0, starts.length);
    state.evidence.forEach((record, index) => {
        record.capturedAt = "2026-11-01T12:00:00Z";
        record.toolCalls = [{ ...record.toolCalls[0], startedAt: starts[index],
            completedAt: "2026-11-03T00:00:00Z", toolSucceeded: true, reportedOutcome: "succeeded",
            failureEvidence: undefined, apiResults: [{ index: 0, statusCode: 200 }] }];
    });
    state.evidence[0].toolCalls.push(structuredClone(state.evidence[0].toolCalls[0]));
    const options = { ...input.options, filters: { scope: "all", sources: ["github-copilot"], tools: ["workiq-fetch"] }, limit: 1 };
    const pairInput = { ...input, options, scenarioIds: state.evidence.map(record => record.scenarioId),
        periods: { baseline: { from: "2026-11-01", to: "2026-11-01" }, later: { from: "2026-11-02", to: "2026-11-02" } } };
    const pair = buildPeriodComparison(state, pairInput);
    for (const [key, indexes] of [["baseline", [0, 1, 2, 3]], ["later", [4]]]) {
        const range = pairInput.periods[key], expected = indexes.map(index => `call:["period-chat-${index}","period-call-${index}"]`);
        const analyze = buildActivityAnalytics(state.evidence, { ...options, filters: { ...options.filters, ...range } });
        const trends = buildTrends(state, { expectedRevision: state.revision, timeContext: options.timeContext,
            ...range, filters: { tool: "workiq-fetch" } }, { records: state.evidence });
        assert.deepEqual(pair.periods[key].rowIds, expected);
        assert.deepEqual(analyze.rows.map(row => row.id), expected);
        assert.deepEqual(trends.members.map(row => row.id).sort(), expected);
        assert.equal(trends.coverage.undatedCalls, 3);
        assert.equal(pair.periods[key].changeSummary.affected, 0);
    }
    const all = buildActivityAnalytics(state.evidence, options);
    assert.equal(all.rows.length, starts.length);
    assert.equal(all.rows.filter(row => row.startedAt === null).length, 3);
    const failed = buildPeriodComparison(state, { ...pairInput, options: { ...options, filters: { ...options.filters, outcomes: ["failure"] } } });
    assert.deepEqual(failed.periods.baseline.rowIds, []);
    assert.equal(failed.periods.baseline.analytics.resultFacet.totals.count, 4);
});

test("two unequal periods retain exact canonical cohorts from one revision", () => {
    const { state } = qualityDisplayFixture({ requests: 3, calls: 3, timed: 2, finalDuration: null });
    state.evidence[0].toolCalls[0].startedAt = "2026-09-30T12:00:00.000Z";
    const input = {
        schemaVersion: 1, expectedRevision: state.revision,
        options: { layer: "tool", bucket: "day", filters: { scope: "history" }, timeContext: { timeZone: "UTC", locale: "en-US" } },
        periods: { baseline: { from: "2026-09-30", to: "2026-09-30" }, later: { from: "2026-10-01", to: "2026-10-03" } },
        scenarioIds: state.evidence.map(record => record.scenarioId), withinServices: [],
    };
    const value = buildPeriodComparison(state, input);
    assert.equal(value.kind, "retained-period-comparison");
    assert.equal(value.revision, state.revision);
    assert.deepEqual(value.periods.baseline.rowIds, ['call:["test-session","quality-call-0"]']);
    assert.deepEqual(value.periods.later.rowIds, ['call:["test-session","quality-call-1"]', 'call:["test-session","quality-call-2"]']);
    assert.equal(value.periods.baseline.analytics.totals.count, 1);
    assert.equal(value.periods.later.analytics.totals.count, 2);
    assert.equal(value.comparison.outcomes.change.failure, -100);
    assert.equal(value.periods.later.analytics.totals.duration.sampleCount, 1);
    assert.equal(value.periods.later.assessment.interactionRefs.length, 2);
});

test("DST local boundaries, overlapping services and full-interaction timing have separate exact populations", () => {
    const { state, input } = periodFixture(), before = structuredClone(state);
    const value = buildPeriodComparison(state, input), a = value.periods.baseline, b = value.periods.later;
    assert.deepEqual(a.rowIds, ['call:["period-chat-0","period-call-0"]', 'call:["period-chat-0","period-missing"]', 'call:["period-chat-1","period-call-1"]']);
    assert.deepEqual(b.scenarioIds, ["period-request-2", "period-request-3", "period-request-4", "period-request-5"]);
    assert.equal((Date.parse(b.dateRange.to) - Date.parse(b.dateRange.from)) / 3600000, 47);
    assert.equal(a.analytics.serviceInvolvement.selection.contextOnlyIds.length, 1);
    assert.equal(a.analytics.serviceInvolvement.groups.find(group => group.label === "Files").total, 2);
    assert.equal(a.analytics.serviceInvolvement.groups.find(group => group.label === "Mail").total, 1);
    assert.deepEqual(a.analytics.totals.duration, { sampleCount: 2, p50Ms: 0, p95Ms: 1000, method: "nearest-rank; available samples only" });
    assert.deepEqual(b.analytics.totals.duration, { sampleCount: 2, p50Ms: 3000, p95Ms: 5000, method: "nearest-rank; available samples only" });
    const toolMetric = a.assessment.metrics.find(metric => metric.definitionId === "tool-duration");
    assert.equal(toolMetric.coverage.eligible, 4); // Calendar sibling remains full-interaction context.
    assert.equal(toolMetric.coverage.covered, 3);
    assert.equal(toolMetric.value, 100);
    assert.ok(value.comparison.metrics.length > 0);
    assert.ok(value.comparison.metrics.every(item => (item.baseline ?? item.later).basis === "observed"));
    assert.equal(value.comparison.matchingCallTiming.median.delta.value, 3000);
    assert.equal(a.assessment.metrics.find(metric => metric.definitionId === "recorded-response-duration").samples[0].value, 8000);
    assert.deepEqual(state, before);
    assert.equal(Object.hasOwn(value, "bundleId"), false);
    assert.equal(Object.hasOwn(value, "manifest"), false);
});

test("named services refine the OR selection with AND, author choices intersect, and explicit empty stays empty", () => {
    const { state, input } = periodFixture();
    const both = buildPeriodComparison(state, { ...input, withinServices: ["Files", "Mail"] });
    assert.deepEqual(both.periods.baseline.rowIds, ['call:["period-chat-0","period-call-0"]']);
    assert.deepEqual(both.periods.later.rowIds, []);
    assert.equal(both.periods.baseline.assessment.metrics.find(metric => metric.definitionId === "tool-duration").coverage.eligible, 3);
    assert.equal(both.comparison.outcomes.change.success, null);
    const authors = buildPeriodComparison(state, { ...input, options: { ...input.options, filters: { ...input.options.filters, promptAuthors: ["agent"] } } });
    assert.deepEqual(authors.periods.baseline.scenarioIds, ["period-request-1"]);
    assert.deepEqual(authors.periods.later.scenarioIds, ["period-request-3", "period-request-5"]);
    const empty = buildPeriodComparison(state, { ...input, scenarioIds: [] });
    for (const side of Object.values(empty.periods)) {
        assert.deepEqual(side.rowIds, []); assert.deepEqual(side.assessment.metrics, []);
        assert.deepEqual(side.interactionCoverage, []); assert.equal(side.analytics.totals.successRate.percent, null);
        assert.equal(side.analytics.totals.duration.p50Ms, null);
    }
    assert.equal(empty.comparison.matchingCallTiming.median.delta, null);
});

test("overlapping periods count each identity once per side, without changing full-interaction membership", () => {
    const { state, input } = periodFixture();
    const value = buildPeriodComparison(state, { ...input, periods: { baseline: input.periods.baseline, later: input.periods.baseline } });
    assert.equal(value.comparison.outcomes.overlap.sharedCount, 3);
    assert.equal(value.comparison.outcomes.change.failure, 0);
    assert.deepEqual(value.periods.baseline.interactionRefs, value.periods.later.interactionRefs);
    assert.deepEqual(value.periods.baseline.rowIds, value.periods.later.rowIds);
});

test("change summary counts an affected origin once and drills into only its matching calls", () => {
    const { state, input } = periodFixture();
    const call = state.evidence.find(record => record.scenarioId === "period-request-0").toolCalls
        .find(item => item.toolCallId === "period-calendar");
    // The calendar call completed; a returned entry on it failed.
    call.apiResults = [{ index: 0, path: "/me/calendarView", statusCode: 403 }];
    const view = buildPeriodComparison(state, { ...input, options: { ...input.options, filters: { scope: "history" } } });
    const side = view.periods.baseline;
    assert.equal(side.changeSummary.interactions, 2);
    assert.equal(side.changeSummary.affected, 1);
    const issueCalls = side.analytics.rows.filter(row => side.changeSummary.issueRowIds.includes(row.id));
    assert.deepEqual(issueCalls.map(row => [row.toolCallId, row.outcome]).sort(),
        [["period-calendar", "success"], ["period-call-0", "failure"]].sort());
    assert.deepEqual(buildPeriodComparison(state, { ...input, scenarioIds: [] }).periods.baseline.changeSummary,
        { interactions: 0, affected: 0, issueRowIds: [] });
});

test("a single measured zero is not missing, and response timing stays a different population", () => {
    const { state, input } = periodFixture();
    const value = buildPeriodComparison(state, { ...input, scenarioIds: ["period-request-0", "period-request-3"], withinServices: ["Files"] });
    assert.equal(value.periods.baseline.analytics.totals.duration.sampleCount, 1);
    assert.equal(value.periods.baseline.analytics.totals.duration.p50Ms, 0);
    assert.equal(value.periods.later.analytics.totals.duration.sampleCount, 0);
    assert.equal(value.periods.later.analytics.totals.duration.p50Ms, null);
    assert.equal(value.comparison.matchingCallTiming.median.delta, null);
    const response = value.periods.baseline.assessment.metrics.find(metric => metric.definitionId === "recorded-response-duration");
    assert.equal(response.coverage.eligible, 1); assert.equal(response.value, 8000);
});

test("returned-result refinements preserve exact all-page rows and broader pre-outcome parent coverage", () => {
    const { state, input } = periodFixture();
    const value = buildPeriodComparison(state, { ...input, withinServices: ["Files"],
        options: { ...input.options, layer: "reported-api", filters: { ...input.options.filters, outcomes: ["failure"] } } });
    assert.equal(value.periods.baseline.rowIds.length, 1);
    assert.equal(value.periods.baseline.analytics.apiCoverage.eligibleToolCalls, 2);
    assert.equal(value.periods.later.rowIds.length, 1);
    assert.equal(value.periods.later.analytics.apiCoverage.eligibleToolCalls, 4);
    assert.equal(value.comparison.matchingCallTiming, null);
    assert.equal(value.definitions.layer, "reported-api");
});

test("historical evaluator and rubric lanes cannot become current comparison facts", () => {
    const { state, input } = periodFixture();
    assert.ok(state.personalEvaluation.modelEvaluation.records.length > 0);
    for (const assessment of state.personalEvaluation.modelEvaluation.records[0].assessments) assessment.evaluator.model = "invented-earlier-model";
    const model = buildAssessmentModel(state);
    const value = buildPeriodComparison(state, input, { model });
    const quality = value.comparison.metrics.filter(item => (item.baseline ?? item.later).basis === "model-assessment");
    assert.equal(quality.length, 0);
    assert.ok(value.comparison.metrics.every(item => (item.baseline ?? item.later).basis === "observed"));
    assert.equal(value.periods.baseline.assessment.metrics.filter(metric => metric.origin === "model-assessed").length, 0);
    assert.equal(value.periods.later.assessment.metrics.filter(metric => metric.origin === "model-assessed").length, 0);
});

test("all retained matching calls survive presentation limits and unequal scopes", () => {
    const { state } = qualityDisplayFixture({ requests: 12, calls: 25, timed: 25, finalDuration: null });
    state.evidence.forEach((record, index) => record.toolCalls.forEach(call => { call.startedAt = index % 2 ? "2026-10-02T12:00:00.000Z" : "2026-10-01T12:00:00.000Z"; }));
    const { input } = periodFixture();
    const value = buildPeriodComparison(state, { ...input, scenarioIds: state.evidence.map(record => record.scenarioId),
        options: { ...input.options, limit: 1, filters: { scope: "history" } },
        periods: { baseline: { from: "2026-10-01", to: "2026-10-01" }, later: { from: "2026-10-02", to: "2026-10-03" } } });
    assert.equal(value.periods.baseline.rowIds.length, 13);
    assert.equal(value.periods.later.rowIds.length, 12);
    assert.equal(value.periods.baseline.assessment.metrics.find(metric => metric.definitionId === "tool-duration").samples.length, 13);
});

test("invalid ranges, scope, stale revision and unknown IDs fail explicitly without fallback", () => {
    const { state, input } = periodFixture();
    for (const changed of [
        { expectedRevision: 99 }, { scenarioIds: ["not-retained"] }, { scenarioIds: [input.scenarioIds[0], input.scenarioIds[0]] },
        { withinServices: ["invented-service"] }, { query: "must-not-be-sent" },
        { options: { ...input.options, filters: { ...input.options.filters, from: "2026-03-07" } } },
        { periods: { ...input.periods, baseline: { from: "2026-03-08", to: "2026-03-07" } } },
        { periods: { ...input.periods, baseline: { from: "2026-02-30", to: "2026-03-07" } } },
    ]) assert.throws(() => buildPeriodComparison(state, { ...input, ...changed }));
    const missing = { ...input }; delete missing.scenarioIds;
    assert.throws(() => buildPeriodComparison(state, missing));
});

test("read-only action uses the captured stored revision and does not mutate invented storage", async t => {
    const { records, input } = periodFixture(), { context } = await privateFixture(t, records);
    const before = await loadBoardState(context);
    const value = await executeAction(context, {}, "invented-owner", "get_period_comparison", { ...input, expectedRevision: before.revision });
    assert.equal(value.revision, before.revision);
    assert.equal(value.periods.baseline.rowIds.length, 3);
    assert.deepEqual(await loadBoardState(context), before);
    await assert.rejects(executeAction(context, {}, "invented-owner", "get_period_comparison", { ...input, expectedRevision: before.revision + 1 }), /revision changed/);
});

test("a source choice scopes both Compare periods and Trends to the same records, even when the app and WSL share session and call IDs", () => {
    const { state, input } = periodFixture();
    state.evidence = state.evidence.slice(0, 4);
    state.evidence.forEach((record, index) => {
        record.toolCalls = [{ ...record.toolCalls[0], startedAt: index < 2 ? "2026-11-01T12:00:00Z" : "2026-11-02T12:00:00Z" }];
    });
    const options = { ...input.options, filters: { scope: "all", sources: ["github-copilot"] } };
    const days = { baseline: { from: "2026-11-01", to: "2026-11-01" }, later: { from: "2026-11-02", to: "2026-11-02" } };
    const trends = (filters, range) => buildTrends(state, { expectedRevision: state.revision, timeContext: options.timeContext, ...range, filters }, { records: state.evidence });
    const appOnly = trends({}, days.baseline);
    assert.equal(Object.hasOwn(appOnly, "origins"), false, "App-only Trends reads are unchanged");
    // The second record of each day becomes the WSL CLI's copy of the first: same raw session and call IDs.
    for (const index of [1, 3]) {
        const twin = state.evidence[index - 1];
        Object.assign(state.evidence[index], { sourceSessionId: `cli-wsl.${twin.sourceSessionId}`, sourceOrigin: "cli-wsl" });
        state.evidence[index].toolCalls[0].toolCallId = twin.toolCalls[0].toolCallId;
    }
    const scoped = buildPeriodComparison(state, { ...input, periods: days, scenarioIds: state.evidence.map(record => record.scenarioId),
        options: { ...options, filters: { ...options.filters, origins: ["cli-wsl"] } } });
    for (const [key, index] of [["baseline", 1], ["later", 3]]) {
        const wsl = state.evidence[index], expected = [`call:${JSON.stringify([wsl.sourceSessionId, wsl.toolCalls[0].toolCallId])}`];
        assert.deepEqual(scoped.periods[key].rowIds, expected, `${key} keeps only the WSL call`);
        assert.deepEqual(scoped.periods[key].scenarioIds, [wsl.scenarioId]);
        const view = trends({ origins: ["cli-wsl"] }, days[key]);
        assert.deepEqual(view.members.map(row => row.id), expected, "Trends selects the same record");
        assert.deepEqual(view.origins, ["app", "cli-wsl"]);
        assert.equal(trends({}, days[key]).members.length, 2, "Without a choice both sources stay");
    }
    assert.throws(() => trends({ origins: ["cli-mac"] }, days.baseline), error => error.status === 422);
});