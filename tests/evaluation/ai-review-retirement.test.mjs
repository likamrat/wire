import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { buildAssessmentModel, buildReportFacts } from "../../lib/assessment-read-model.mjs";
import { REQUESTS } from "../../lib/assessment-contract.mjs";
import { retirementFixture, retirementClient } from "./ai-review-retirement-fixture.mjs";

test("historical personal-feedback receipts stay exact and readable", async t => {
    const cleanups = [], f = await retirementFixture({ after: action => cleanups.push(action) });
    const before = await loadBoardState(f.context);
    const runtime = await startServer(f.context, createExportController(f.context), { port: 0, collector: { timers: false } });
    t.after(async () => { try { await runtime.close(); } finally { for (const cleanup of cleanups.reverse()) await cleanup(); } });
    const api = await retirementClient(runtime);
    assert.equal(Object.hasOwn(REQUESTS, "set_personal_assessment"), false);
    const receipt = await api("/api/assessment/mutation/status", {
        schemaVersion: 1, mutationRef: f.personalMutationRef, receiptToken: f.receiptToken,
    });
    assert.equal(receipt.status, 200);
    assert.deepEqual(receipt.body, before.personalEvaluation.mutations[f.personalMutationRef].receipt);
    assert.equal((await api("/api/assessment/mutation/status", {
        schemaVersion: 1, mutationRef: f.personalMutationRef, receiptToken: "0".repeat(64),
    })).status, 403);
    assert.deepEqual(await loadBoardState(f.context), before);
});

test("enabled approval and pending/unknown receipts survive boot, reads, collection and restart unchanged", async t => {
    const f = await retirementFixture(t), before = await loadBoardState(f.context), workBytes = await readFile(f.workFile);
    const stored = JSON.stringify(before.personalEvaluation);
    for (let restart = 0; restart < 2; restart++) {
        const runtime = await startServer(f.context, createExportController(f.context), { port: 0, collector: { timers: false } });
        try {
            assert.equal(JSON.stringify((await loadBoardState(f.context)).personalEvaluation), stored);
            await runtime.collector.setEnabled(true);
            const cycle = await runtime.collector.collectNow();
            assert.ok(cycle.check, "Ordinary approved history collection still completes.");
            assert.equal(JSON.stringify((await loadBoardState(f.context)).personalEvaluation), stored);
            assert.deepEqual(await readFile(f.workFile), workBytes);
        } finally { await runtime.close(); }
    }
});

test("current facts retain observations and timing without any historical rating projection", async t => {
    const f = await retirementFixture(t), state = await loadBoardState(f.context);
    const historical = structuredClone(state.personalEvaluation);
    const model = buildAssessmentModel(state), view = [...model.details.values()][0];
    assert.ok(view.observations.some(item => item.kind === "tool-outcome"));
    assert.ok(view.metrics.some(item => item.dimension === "speed"));
    assert.ok(view.metrics.every(item => item.dimension === "speed" && item.origin === "automatic-local"));
    assert.deepEqual(view.assessments, []);
    assert.equal(view.reviewStatus, undefined);
    const { facts } = buildReportFacts(state.evidence, state);
    assert.equal(facts.metricProjectionVersion, 4);
    assert.equal(facts.assessmentAttempts, undefined);
    assert.equal(facts.reviewStatuses, undefined);
    assert.ok(facts.recordedOutcomes.some(item => item.kind === "tool-call"));
    assert.deepEqual(state.personalEvaluation, historical);
});

test("only confirmed sealed activity deletion removes dependent historical work; unknown billing is not settled", async t => {
    const cleanups = [], f = await retirementFixture({ after: action => cleanups.push(action) });
    const runtime = await startServer(f.context, createExportController(f.context), { port: 0, collector: { timers: false } });
    t.after(async () => { try { await runtime.close(); } finally { for (const cleanup of cleanups.reverse()) await cleanup(); } });
    const api = await retirementClient(runtime), original = await readFile(f.workFile);
    const preview = await api("/api/deletion/preview", { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } });
    assert.equal(preview.status, 200);
    assert.deepEqual(await readFile(f.workFile), original, "Preview alone cannot clean historical work.");
    const removed = await api("/api/deletion/confirm", { operationId: preview.body.operationId, confirmed: true });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    await assert.rejects(readFile(f.workFile), { code: "ENOENT" });
    const state = await loadBoardState(f.context);
    assert.equal(state.personalEvaluation.modelEvaluation.records.length, 0);
    const uncertain = state.personalEvaluation.modelEvaluation.runs.find(run => run.runRef === "run-" + "9".repeat(32));
    assert.equal(uncertain.phase, "purged");
    assert.equal(uncertain.costUnknown, true);
    assert.equal(uncertain.spentAiCredits, 0.125);
});
