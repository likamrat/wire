import test from "node:test";
import assert from "node:assert/strict";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { loadBoardState, mergeEvidenceWithState, replaceEvidence } from "../../lib/store.mjs";
import { buildExportCatalog } from "../../lib/export-selection.mjs";
import { buildFailureFacts } from "../../lib/failure-facts.mjs";
import { buildRequestActivity, projectPromptOrigins } from "../../lib/activity-analytics.mjs";

const failed = id => {
    const record = fixture(id);
    record.toolCalls = record.toolCalls.map(call => ({ ...call, toolSucceeded: false, reportedOutcome: "failed",
        apiResults: [{ index: 0, statusCode: 403, evidenceLevel: "intermediary-reported" }] }));
    return record;
};
const timeContext = { timeZone: "UTC", locale: "en-US" };
const ask = (context, filters, services = {}) => currentStatePayload(context, undefined, { timeContext, layer: "tool", filters: { scope: "all", ...filters } }, services);
async function direct(context) {
    const scenarios = projectPromptOrigins(mergeEvidenceWithState(await loadBoardState(context)));
    return { catalog: buildExportCatalog(scenarios), failures: buildFailureFacts(scenarios), activity: buildRequestActivity(scenarios) };
}
const failureFactsOf = payload => Object.fromEntries(payload.scenarios.filter(record => record.failureFacts)
    .map(({ scenarioId, failureFacts: { shown, ...facts } }) => [scenarioId, facts]));

test("chats asking different questions of the same saved activity share its facts; a save or another access never reuses them", async t => {
    const { context } = await privateFixture(t, [failed("reuse-failed"), fixture("reuse-ok")]);
    const first = await ask(context, {});
    const second = await ask(context, { outcomes: ["failure"] });
    assert.equal(second.requestActivity, first.requestActivity, "a second question reuses what the first read worked out");
    assert.deepEqual(second.exportCatalog, first.exportCatalog);
    let built = await direct(context);
    assert.deepEqual(first.requestActivity, built.activity);
    assert.deepEqual(first.exportCatalog.requests, built.catalog.requests);
    assert.deepEqual(failureFactsOf(first), Object.fromEntries(built.failures));
    assert.deepEqual(Object.keys(failureFactsOf(first)), ["reuse-failed"]);

    // The failed call is collected again as completed: the next read answers from the saved change, not the earlier facts.
    await replaceEvidence(context, () => ({ records: [fixture("reuse-failed"), fixture("reuse-ok")],
        importCoverage: { counts: { includedSessions: 1, includedProjects: 1 }, roster: [] } }));
    const after = await ask(context, { outcomes: ["failure"] });
    built = await direct(context);
    assert.notEqual(after.requestActivity, first.requestActivity);
    assert.deepEqual(after.requestActivity, built.activity);
    assert.deepEqual(after.exportCatalog.requests, built.catalog.requests);
    assert.deepEqual(failureFactsOf(after), {}, "no failure facts survive the save");
    assert.notDeepEqual(after.requestActivity, first.requestActivity);

    const other = await ask(context, {}, { readGeneration: "another-access" });
    assert.notEqual(other.requestActivity, after.requestActivity, "another access works the facts out itself");
    assert.deepEqual(other.requestActivity, after.requestActivity);
});
