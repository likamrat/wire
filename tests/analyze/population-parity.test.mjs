import test from "node:test";
import assert from "node:assert/strict";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { loadBoardState, replaceEvidence, mergeEvidenceWithState } from "../../lib/store.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { buildTrends } from "../../lib/trends.mjs";
import { createFilterState } from "../../web/client.mjs";

test("Analyze, Trends and an unscoped API read count the same calls, including chats WIRE no longer collects", async t => {
    const at = (record, day) => { record.capturedAt = record.toolCalls[0].startedAt = `${day}T12:00:00.000Z`; return record; };
    const current = at(fixture("current-chat-call"), "2026-11-20"), dropped = at(fixture("dropped-chat-call"), "2026-09-10");
    current.sourceSessionId = "invented-current-chat"; dropped.sourceSessionId = "invented-dropped-chat";
    const { context } = await privateFixture(t, [current, dropped]);
    // Copilot no longer links the second chat to a workspace, so WIRE stopped collecting it; its activity is kept.
    await replaceEvidence(context, () => ({ records: [current, dropped], importCoverage: { dynamic: {}, counts: {}, roster: [
        { sessionId: "invented-current-chat", name: "Current chat", eligible: true, scanned: true },
        { sessionId: "invented-dropped-chat", name: "Dropped chat", eligible: false, disposition: "unmapped-workspace-session", scanned: true },
    ] } }));
    const state = await loadBoardState(context), records = mergeEvidenceWithState(state);
    assert.equal(records.find(record => record.scenarioId === "dropped-chat-call").collectionInactive, true);
    const timeContext = { timeZone: "UTC", locale: "en-US" }, period = { from: "2026-09-01", to: "2026-11-30" };
    const read = filters => buildActivityAnalytics(records, { layer: "tool", groupBy: "endpoint", timeContext, filters });
    const calls = analytics => [analytics.totals.count, new Set(analytics.rows.map(row => row.scenarioId)).size];
    // Analyze's own default filters, the server's first payload, and a read that names no collection (the plugin's).
    const analyze = calls(read({ ...createFilterState({}, {}).query({ view: "analyze" }), ...period }));
    const first = (await currentStatePayload(context, state)).analytics.totals.count;
    const unscoped = calls(read(period));
    const trends = buildTrends(state, { expectedRevision: state.revision, ...period, timeContext, filters: {} });
    const trendCalls = [trends.members.length, new Set(trends.members.map(member => member.scenarioId)).size];
    assert.deepEqual(analyze, [2, 2]);
    assert.deepEqual(unscoped, analyze);
    assert.deepEqual(trendCalls, analyze);
    assert.equal(first, 2);
    // Choosing only chats WIRE still collects is explicit, and says what it leaves out.
    const narrowed = read({ ...period, scope: "history" });
    assert.deepEqual(calls(narrowed), [1, 1]);
    assert.deepEqual(narrowed.uncounted, { count: 1, interactions: 1 });
    assert.equal(read(period).uncounted, null);
});
