import test from "node:test";
import assert from "node:assert/strict";
import { day, timeContext, records } from "./response-model-fixture.mjs";
import { qualityDisplayFixture } from "../evaluation/quality-display-fixtures.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { validateAnalyticsInput } from "../../lib/analytics-input.mjs";
import { buildPeriodComparison } from "../../lib/period-comparison.mjs";
import { periodReportInput, validatePeriodReport } from "../../lib/period-report.mjs";
import { renderPeriodReportHtml } from "../../lib/period-report-output.mjs";
import { resolveReportView } from "../../lib/report-population.mjs";
import { createExportController } from "../../lib/export.mjs";
import { readSavedReportFile } from "../../lib/report-artifacts.mjs";
import { extractReportFile } from "../../lib/search-corpus-report-content.mjs";
import { loadBoardState, updateBoardState } from "../../lib/store.mjs";
import { privateFixture } from "../support/helpers.mjs";
import { buildTrends } from "../../lib/trends.mjs";

const options = { layer: "tool", groupBy: "tool", bucket: "day", filters: { scope: "all" }, timeContext };

test("Analyze reads each model's Work IQ tool call results, keeping calls WIRE can't place out of every model", () => {
    const value = buildActivityAnalytics(records(), options);
    const models = Object.fromEntries(value.responseModels.models.map(model => [model.id, model]));
    assert.deepEqual(value.filterOptions.models, ["model-a", "model-b"]);
    assert.deepEqual([models["model-a"].count, models["model-a"].success, models["model-a"].interactions], [2, 1, 1]);
    assert.equal(models["model-a"].successRate.percent, 50);
    // The switched interaction's second-turn call belongs to the model that answered that turn.
    assert.deepEqual([models["model-b"].count, models["model-b"].success, models["model-b"].interactions, models["model-b"].attributedByTurn], [2, 2, 2, 1]);
    assert.equal(models["model-b"].duration.p50Ms, 200);
    assert.deepEqual([value.responseModels.severalModels.count, value.responseModels.notRecorded.count, value.responseModels.calls], [1, 1, 6]);

    const filtered = buildActivityAnalytics(records(), { ...options, filters: { scope: "all", models: ["model-b"] } });
    assert.deepEqual(filtered.rows.map(row => row.toolCallId).sort(), ["beta-call-0", "switch-call-0"]);
    assert.equal(filtered.totals.successRate.percent, 100);
    assert.doesNotThrow(() => validateAnalyticsInput({ ...options, filters: { models: ["model-b"] } }));
    assert.throws(() => validateAnalyticsInput({ ...options, filters: { models: [] } }), /Invalid analytics filters/);
    // A Current Analyze view report keeps the same model-filtered interactions.
    assert.deepEqual(resolveReportView(records(), { analytics: { ...options, filters: { scope: "all", models: ["model-b"] } }, withinServices: [] },
        { dateSelection: { range: "capture" }, timeContext }).sort(), ["beta", "switch"]);
});

test("Compare and Trends read the same per-model results", () => {
    const { state } = qualityDisplayFixture({ records: records(), finalDuration: null });
    const input = { schemaVersion: 1, expectedRevision: state.revision, options,
        periods: { baseline: { from: "2026-10-13", to: "2026-10-13" }, later: { from: day, to: day } },
        scenarioIds: state.evidence.map(record => record.scenarioId), withinServices: [] };
    const later = buildPeriodComparison(state, input).periods.later.analytics.responseModels;
    assert.deepEqual(later.models.map(model => [model.id, model.count, model.success]), [["model-a", 2, 1], ["model-b", 2, 2]]);
    const filtered = buildPeriodComparison(state, { ...input, options: { ...options, filters: { scope: "all", models: ["model-a"] } } });
    assert.deepEqual(filtered.periods.later.analytics.responseModels.models.map(model => model.id), ["model-a"]);
    assert.deepEqual(periodReportInput(filtered).options.filters.models, ["model-a"]);

    const trends = buildTrends(state, { expectedRevision: state.revision, from: day, to: day, timeContext, filters: {} }, { records: state.evidence });
    const reading = Object.fromEntries(trends.totals.values.models.map(model => [model.id, model.toolCalls]));
    assert.deepEqual([reading["model-a"].count, reading["model-a"].succeeded, reading["model-a"].percent], [2, 1, 50]);
    assert.deepEqual([reading["model-b"].count, reading["model-b"].succeeded, reading["model-b"].interactions], [2, 2, 2]);
    assert.deepEqual(trends.totals.unattributedModelCalls, { severalModels: 1, notRecorded: 1 });
    const one = buildTrends(state, { expectedRevision: state.revision, from: day, to: day, timeContext, filters: { model: "model-b" } }, { records: state.evidence });
    assert.equal(one.totals.calls, 2);
});

test("a model-filtered comparison saves as a report with its response models' results in every format", async t => {
    const assessed = qualityDisplayFixture({ records: records(), finalDuration: null }).state;
    const { context } = await privateFixture(t, records());
    await updateBoardState(context, state => { state.pseudonymKey = assessed.pseudonymKey; state.personalEvaluation = assessed.personalEvaluation; });
    const state = await loadBoardState(context);
    const value = buildPeriodComparison(state, { schemaVersion: 1, expectedRevision: state.revision,
        options: { ...options, filters: { scope: "all", models: ["model-a", "model-b"] } },
        periods: { baseline: { from: "2026-10-13", to: "2026-10-13" }, later: { from: day, to: day } },
        scenarioIds: state.evidence.map(record => record.scenarioId), withinServices: [] });
    const controller = createExportController(context);
    const preview = await controller.preview("owner", undefined, { formats: ["html", "json", "markdown"], promptMode: "masked", timeContext }, undefined, value,
        { modelNames: async ids => ids.has("model-a") ? { "model-a": "Model A" } : {} });
    await controller.review("owner", preview.previewId, true, timeContext);
    const saved = (await controller.confirm("owner", preview.previewId, true, timeContext)).bundle;
    const after = await loadBoardState(context);
    const json = JSON.parse((await readSavedReportFile(context, after, saved.bundleId, "json")).bytes.toString("utf8"));
    assert.match(JSON.stringify(json), /"models":\["model-a","model-b"\]/);
    for (const format of ["html", "markdown"]) {
        const text = (await extractReportFile(await readSavedReportFile(context, after, saved.bundleId, format))).content;
        // Screens' display names, with the recorded ID kept beside a recognized one; an unrecognized model keeps its ID.
        assert.match(text, /Response models:?\s+Model A \(recorded as model-a\) or model-b\./, format);
        assert.match(text, /counts under the model that answered its interaction/, format);
        // Each model's share of succeeded calls, as Compare's Response models panel reads them.
        assert.match(text, /Model A\W+No calls\W+50% \(1 of 2 Work IQ tool calls; 1 interaction\)\W+Not comparable/, format);
        assert.match(text, /model-b\W+No calls\W+100% \(2 of 2 Work IQ tool calls; 2 interactions\)\W+Not comparable/, format);
    }
    // A report saved before WIRE recorded model membership and names reads as it did; altered membership is refused.
    assert.deepEqual(json.periodComparison.selection.modelNames, { "model-a": "Model A", "model-b": "model-b" });
    const { responseModels, ...earlier } = json.periodComparison.periods.later;
    assert.deepEqual(responseModels.models.map(model => [model.id, model.rowRefs.length]), [["model-a", 2], ["model-b", 2]]);
    const older = structuredClone(json);
    older.periodComparison.periods.later = earlier;
    delete older.periodComparison.periods.baseline.responseModels;
    delete older.periodComparison.selection.modelNames;
    assert.doesNotMatch(renderPeriodReportHtml(older), /response-models|Model A/);
    const moved = structuredClone(json.periodComparison);
    moved.periods.later.responseModels.models[1].rowRefs.push(moved.periods.later.responseModels.models[0].rowRefs.pop());
    assert.doesNotThrow(() => validatePeriodReport(moved));
    moved.periods.later.responseModels.models[0].rowRefs.push(moved.periods.later.responseModels.models[1].rowRefs[0]);
    assert.throws(() => validatePeriodReport(moved), /response model membership differs/);
});