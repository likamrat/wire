import test from "node:test";
import assert from "node:assert/strict";
import { buildTrends } from "../../lib/trends.mjs";
import { fixture } from "../support/helpers.mjs";
import { modelRecords } from "./model-widget-fixture.mjs";

const query = { expectedRevision: 7, from: "2026-03-01", to: "2026-03-30",
    filters: {}, timeContext: { timeZone: "America/New_York", locale: "en-US" } };
function data() {
    const first = fixture("cedar-files"), second = fixture("cedar-mail");
    for (const [index, record] of [first, second].entries()) {
        record.userPrompt.sourceEventId = `origin-${index}`;
        record.userPrompt.authorship = index ? { actor: "agent", basis: "source-agent" } : { actor: "user", basis: "source-user" };
        Object.assign(record.toolCalls[0], { startedAt: "2026-03-08T05:30:00Z", completedAt: "2026-03-08T05:30:01Z", durationMs: 1000 });
    }
    first.toolCalls[0].requestArgs.entityUrls = ["/me/drive/root", "/me/messages"];
    first.toolCalls.push({ ...structuredClone(first.toolCalls[0]), toolCallId: "late-call", startEventId: "late-start",
        startedAt: "2026-03-09T03:59:59Z", completedAt: null, durationMs: null },
    { ...structuredClone(first.toolCalls[0]), toolCallId: "next-day", startEventId: "next-start",
        startedAt: "2026-03-09T04:00:00Z", completedAt: null, durationMs: null });
    second.toolCalls[0].tool = "workiq-retrieve";
    second.toolCalls[0].requestArgs = {};
    second.toolCalls[0].requestedApiPath = null;
    second.toolCalls[0].apiResults = [{ index: 0, statusCode: 403 }];
    const undated = fixture("undated");
    const duplicate = structuredClone(first); duplicate.scenarioId = "old-copy"; duplicate.isLegacy = true;
    return [first, second, undated, duplicate];
}
const run = (records = data(), changes = {}, stateChanges = {}) => buildTrends({ revision: 7, ...stateChanges },
    { ...query, ...changes }, { records, now: "2026-04-01T00:00:00Z" });

test("daily Trends deduplicates calls and originating interactions without borrowing capture timestamps", () => {
    const result = run();
    assert.equal(result.days.length, 30);
    assert.equal(result.totals.calls, 4);
    assert.equal(result.totals.interactions, 2);
    assert.equal(result.coverage.undatedCalls, 1);
    const sunday = result.days.find(day => day.date === "2026-03-08"), monday = result.days.find(day => day.date === "2026-03-09");
    assert.equal(sunday.calls, 3);
    assert.equal(sunday.interactions, 2);
    assert.equal(monday.calls, 1);
    assert.equal(monday.interactions, 1);
    assert.equal(result.totals.timedCalls, 2);
    assert.equal(result.days[0].values.authors[0].percent, null);
});

test("medians average the two middle values for an even count and take the middle value for an odd count", () => {
    const agentPrompts = lengths => lengths.map((length, index) => {
        const record = fixture("cedar-files");
        record.scenarioId = `median-${index}`;
        Object.assign(record.userPrompt, { text: "x".repeat(length), sourceEventId: `median-origin-${index}`,
            authorship: { actor: "agent", basis: "source-agent" } });
        Object.assign(record.toolCalls[0], { toolCallId: `median-call-${index}`, startEventId: `median-start-${index}`,
            startedAt: "2026-03-08T05:30:00Z", completedAt: `2026-03-08T05:30:0${index + 1}Z`, durationMs: (index + 1) * 1000 });
        return record;
    });
    const even = run(agentPrompts([6582, 767])).totals;
    assert.equal(even.values["prompt-size"].find(value => value.id === "agent").characters.median, 3675);
    assert.equal(even.values.timing[0].medianMs, 1500);
    const odd = run(agentPrompts([6582, 767, 120])).totals;
    assert.equal(odd.values["prompt-size"].find(value => value.id === "agent").characters.median, 767);
    assert.equal(odd.values.timing[0].medianMs, 2000);
});

test("call composition, interaction reach, service overlap and API errors retain separate denominators", () => {
    const day = run().days.find(day => day.date === "2026-03-08");
    const fetch = day.values.tools.find(value => value.id === "workiq-fetch");
    assert.equal(fetch.percent, 200 / 3);
    assert.equal(fetch.reach, 50);
    assert.equal(fetch.calls, 2);
    assert.equal(fetch.interactions, 1);
    assert.equal(day.values.services.find(value => value.id === "Files").count, 2);
    assert.equal(day.values.services.find(value => value.id === "Mail").count, 2);
    assert.equal(day.values.problems[0].count, 1);
    assert.equal(day.values.problems[0].failedCalls, 0);
    assert.equal(day.values.problems[0].apiErrorCalls, 1);
    assert.equal(day.values.problems[0].percent, 50);
});

test("cohort filtering retains every day and does not expand exact member identities", () => {
    const result = run(data(), { filters: { author: "user", service: "Files" } });
    assert.equal(result.days.length, 30);
    assert.equal(result.totals.calls, 3);
    assert.equal(result.totals.interactions, 1);
    assert.equal(result.days[7].values.tools.find(value => value.id === "workiq-fetch").reach, 100);
    assert.deepEqual(result.days[7].values.authors.find(value => value.id === "user").scenarioIds, ["cedar-files"]);
    assert.equal(result.days[7].values.authors.find(value => value.id === "agent").count, 0);
});

test("the Analyze token handoff does not add earlier collection calls to current history",()=>{
    const [current,earlier]=data(); earlier.isLegacy=true;
    const records=[current,earlier], combined=run(records), history=run(records,{filters:{collection:"history"}}), legacy=run(records,{filters:{collection:"legacy"}});
    assert.deepEqual([combined.totals.usagePopulation.eligible,history.totals.usagePopulation.eligible,legacy.totals.usagePopulation.eligible],[2,1,1]);
    assert.ok(history.members.every(m=>m.scenarioId===current.scenarioId));
    assert.ok(legacy.members.every(m=>m.scenarioId===earlier.scenarioId));
});

test("latest matching day respects retained source, filter, local midnight and undated exclusions without changing period counts", () => {
    const empty = { from: "2026-03-20", to: "2026-03-26" };
    for (const [filters, expected] of [[{}, "2026-03-09"], [{tool:"workiq-retrieve"}, "2026-03-08"], [{service:"Calendar"},null]]) {
        const result = run(data(), { ...empty, filters });
        assert.equal(result.coverage.latestMatchingDate, expected);
        assert.equal(result.totals.calls, 0); assert.deepEqual(result.members, []);
        assert(result.days.every(day => day.calls === 0));
    }
    assert.equal(run([fixture("undated-only")],empty).coverage.latestMatchingDate,null);
});

test("a long custom range pages daily values without changing full-period totals", () => {
    const first = run(data(), { from: "2025-01-01", to: "2026-03-30" });
    const later = run(data(), { from: "2025-01-01", to: "2026-03-30", offset: 360 });
    assert.equal(first.days.length, 90);
    assert.equal(later.days[0].date, "2025-12-27");
    assert.deepEqual(later.totals, first.totals);
    assert.equal(later.window.totalDays, 454);
});

test("Trends refuses stale revisions, invalid ranges, cleanup and unsupported source units", () => {
    assert.throws(() => run(data(), { expectedRevision: 6 }), /Stored activity changed/);
    assert.throws(() => run(data(), { from: "2026-03-31" }), /Start date/);
    assert.throws(() => run(data(), {}, { deletion: { pending: {} } }), /cleanup/);
    assert.throws(() => run(data(), { filters: { author: "inferred" } }), /supported/);
    const native = { recordKind: "native-conversation", sourceHost: "microsoft-365" };
    assert.equal(run([native]).totals.calls, 0);
});

test("automatic highlights require repeated comparable support and distinguish percentage points", () => {
    const records = [];
    for (let day = 1; day <= 3; day++) for (let n = 0; n < 6; n++) {
        const record = fixture(`suggestion-${day}-${n}`);
        record.userPrompt.sourceEventId = record.scenarioId;
        const agent = n < day;
        record.userPrompt.authorship = { actor: agent ? "agent" : "user", basis: agent ? "source-agent" : "source-user" };
        record.toolCalls[0].startedAt = `2026-03-0${day}T12:00:00Z`;
        records.push(record);
    }
    const result = run(records);
    const author = result.suggestions.find(value => value.family === "authors");
    assert.equal(author.unit, "percentage-points");
    assert.ok(Math.abs(Math.abs(author.difference) - 100 / 3) < 1e-10);
    assert.deepEqual(run(records.slice(0, 5)).suggestions, []);
    assert.deepEqual(run(records, {}, { importCoverage: { roster: [{ sessionId: records[0].sourceSessionId, eligible: true }] } }).suggestions, [],
        "Pending history cannot become a promoted change");
});

test("model provenance, missing names and overlapping models reuse the existing qualified projection", () => {
    const result = run(modelRecords(), { from: "2026-09-01", to: "2026-10-31" });
    assert.equal(result.totals.interactions, 9);
    assert.deepEqual(result.totals.modelCoverage, { recorded: 3, partial: 1, unavailable: 2, unverified: 2, conflicting: 1 });
    assert.ok(result.totals.values.models.some(value => value.count === 2));
    assert.equal(result.totals.missingModels, 5);
    assert.doesNotMatch(JSON.stringify(result.definitions.models), /not-an-original-model|current-default|conflicting-model/);
});

test("the history note counts only chat gaps that can change these numbers, in plain words with where to look", () => {
    const completeRows = run();
    assert.equal(completeRows.coverage.historyNote, null);
    const read = { scanned: true, eligible: true };
    const note = roster => run(data(), {}, { importCoverage: { roster } }).coverage.historyNote;
    // A chat with no history file holds nothing WIRE could read, and a chat with only incomplete links keeps every call.
    assert.equal(note([{ sessionId: "gone", eligible: true, error: "PRIVATE_ERROR", errorCode: "ENOENT" }]), null);
    assert.equal(note([{ ...read, sessionId: "test-session", diagnostics: { contextEvictions: 2 } }]), null);
    const behind = note([{ ...read, sessionId: "test-session", cursor: { oversizedLines: 1 } }, { ...read, sessionId: "elsewhere", cursor: { droppedBytes: 9 } }]);
    assert.equal(behind.text, "1 of the 1 chat behind these numbers wasn’t fully read, so these counts may be low.");
    assert.deepEqual([behind.chats, behind.affectedChats, behind.action.href], [1, 1, "/collection-status?setting=issues"]);
    const unread = note([{ sessionId: "outside-selected-population", eligible: true, error: "PRIVATE_ERROR", errorCode: "EACCES" }]);
    assert.equal(unread.text, "WIRE couldn’t read 1 saved chat at all, so any activity in it is missing here.");
    assert.equal(note([{ sessionId: "unread", eligible: true }]).text, "WIRE is still reading 1 chat, so recent activity may not appear yet.");
    const result = run(data(), {}, { importCoverage: { roster: [{ sessionId: "outside-selected-population", eligible: true, error: "PRIVATE_ERROR", errorCode: "EACCES" }] } });
    assert.deepEqual(result.totals, completeRows.totals);
    assert.deepEqual(result.days, completeRows.days);
    assert.doesNotMatch(JSON.stringify(result.coverage), /PRIVATE_ERROR|outside-selected-population|affectedDates|unknown/);
});
