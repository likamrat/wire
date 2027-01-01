import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { calendarWeek, createWireEvidence, outcomesNotTrend, successOverTime } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { askedAbout, createCompletionGuard } from "../../plugin/com.github.copilot/extensions/wire/wire-completion.mjs";
import { ANSWER_LEAD, DATA_MARK, failuresByReason, resultData, toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";

const timeZone = "America/Los_Angeles";
const baseline = { from: "2026-12-02", to: "2026-12-08" };
const later = { from: "2026-12-09", to: "2026-12-15" };
const totals = (total, success) => ({ total, success, failure: total - success, unknown: 0 });
const calls = ["failure", "failure", "success", "failure", "success"].map((outcome, i) => ({
    scenarioId: `s${i}`, sourceSessionId: ["first", "first", "second", "third", "third"][i], toolCallId: `c${i}`,
    tool: "workiq-fetch", endpoint: { path: "/items" }, startedAt: `2026-12-11T10:0${i}:00Z`, outcome, sourceOrigin: i === 2 ? "cli-wsl" : "app",
}));
const scenarios = calls.map(({ scenarioId, sourceSessionId, toolCallId, outcome }, i) => ({
    scenarioId, sourceSessionId, toolCalls: [{ toolCallId, toolSucceeded: outcome === "success" }],
    promptSize: { state: "measured", characters: [10, 30, 30, 40, 50][i] },
}));

// Dec 16 in UTC, but still Dec 15 on WIRE's clock. No calls on the open day are needed to mark it.
const evidence = createWireEvidence({
    findWire: async () => ({ origin: "http://wire.invalid" }),
    now: () => new Date("2026-12-16T03:00:00Z"),
    timeContext: () => ({ timeZone, locale: "en-US" }),
    fetchImpl: async (url, { body }) => {
        if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
        if (url.endsWith("/api/session/release")) return Response.json({});
        if (url.endsWith("/api/trends")) return Response.json({ totals: { calls: 5, interactions: 5 },
            days: [{ date: "2026-12-11", values: { "prompt-size": [{ count: 5, characters: { median: 30 } }] } }, { date: later.to, complete: false }] });
        const { periods, filters } = JSON.parse(body);
        if (periods) {
            const annual = periods.baseline.from === "2025-01-01";
            return Response.json({ periods: {
                baseline: { analytics: { totals: annual ? totals(0, 0) : totals(8, 7) } },
                later: { analytics: { totals: annual ? totals(13, 11) : totals(3, 2) } },
            } });
        }
        assert.ok(url.endsWith("/api/snapshot"));
        const author = filters.promptAuthors?.[0], first = filters.from === baseline.from;
        if (!author && ["2026-09-17", "2026-11-16"].includes(filters.from)) return Response.json({ revision: 1, scenarios, analytics: { calls, totals: totals(5, 2) } });
        return Response.json({ revision: 1, scenarios: [], analytics: {
            totals: author ? author === "user" ? totals(7, 6) : totals(1, 1) : first ? totals(8, 7) : totals(3, 2),
            groups: [{ label: "workiq-fetch", ...(first ? totals(1, 1) : totals(2, 1)) }], calls: [],
        } });
    },
});

async function chartOf(tool, input, read) {
    const { resultType, textResultForLlm, guided } = await toolResult(tool, input, read);
    assert.equal(resultType, "success");
    const block = /```chart\n(.+)\n```/.exec(textResultForLlm)?.[0] ?? resultData(textResultForLlm)?.chartBlock;
    assert.ok(block, "the plugin should supply a chart, not leave the agent to invent its labels");
    assert.equal(block, guided.chartBlock);
    return { ...JSON.parse(block.split("\n")[1]), answer: guided.answerBlock };
}

test("the comparison and the tool change use the same two weeks, including the unfinished day", async () => {
    const input = { baseline, later };
    const comparison = await chartOf("wire_compare_periods", input, () => evidence.comparePeriods(input));
    const focus = calendarWeek("wire_compare", { a: baseline, b: later, groupBy: "tool" }, "Which tool had the largest decline in success?");
    const change = await chartOf("wire_compare", focus, () => evidence.compareScopes(focus));
    for (const { chart_spec, answer } of [comparison, change]) {
        assert.match(chart_spec.subtitle, /Dec 2 to Dec 8 (?:and|against) Dec 9 to Dec 15 \(so far\), Los Angeles time/);
        assert.match(answer, /so far|not complete|isn't complete/);
        assert.match(answer, /\[Open Dec 2 to Dec 8 in WIRE\]\(http:\/\/wire\.invalid\/analyze\?from=2026-12-02&to=2026-12-08\)/);
        assert.match(answer, /\[Open Dec 9 to Dec 15 in WIRE\]\(http:\/\/wire\.invalid\/analyze\?from=2026-12-09&to=2026-12-15\)/);
    }
    assert.deepEqual(comparison.data.values.map(row => row.n), [7, 1, 2, 1]);
    assert.equal(comparison.semantic_types.n, "Count");
    assert.match(change.answer, /^Only one tool was comparable.*workiq-fetch.*down 50 percentage points.*100% \(1 of 1\).*50% \(1 of 2\)/);
    assert.match(change.chart_spec.title, /workiq-fetch.*100% \(1 of 1\).*50% \(1 of 2\)/);
    assert.match(change.chart_spec.subtitle, /Dec 2 to Dec 8.*1 call.*Dec 9 to Dec 15 \(so far\).*2 calls/);
    assert.equal(change.semantic_types.n, "Percentage");
    assert.deepEqual(change.data.values, [{ k: "Dec 2 to Dec 8", n: 100 }, { k: "Dec 9 to Dec 15 (so far)", n: 50 }]);
    const movement = await toolResult("wire_compare", focus, () => evidence.compareScopes(focus));
    assert.match(movement.guided.closingSentence, /Only one tool.*down 50 percentage points.*too few calls/i);
    assert.doesNotMatch(movement.guided.answerBlock, /at least one period|groups/);
    for (const [calls, sensitivity, gap] of [[5, 20, 10], [6, 16.7, 6.7]]) {
        const small = await chartOf("wire_compare_periods", input, () => ({ timeZone,
            baseline: { ...baseline, totals: { calls, succeeded: calls - 1, failed: 1 } },
            later: { ...later, totals: { calls: 30, succeeded: 27, failed: 3 } } }));
        assert.ok(small.answer.split("\n")[0].includes(`${sensitivity} percentage points`));
        assert.match(small.answer, /^Success rate, /);
        assert.ok(small.answer.includes(`${gap} percentage points higher`));
        assert.equal(small.answer.split(`${gap} percentage points higher`).length, 2);
        assert.match(small.answer, /Call volume rose/);
        assert.doesNotMatch(small.answer, /succeeded more often|success rate was (higher|lower)|more reliable/);
    }
});

test("the same period comparison plots reliability as rates and call volume as counts", async () => {
    const scope = { baseline, later, filters: { tools: ["read"] } };
    const result = await evidence.comparePeriods(scope);
    const warning = "One chat was only partly read.";
    const ask = async (words, data = result) => {
        const input = calendarWeek("wire_compare_periods", scope, words, evidence);
        const answer = await toolResult("wire_compare_periods", input, () => ({ ...data, unreadChats: warning }));
        const ready = answer.textResultForLlm.split(DATA_MARK)[0];
        assert.equal(ready.split(warning).length, 2);
        for (const side of [data.baseline, data.later]) assert.ok(ready.includes(side.wireUrl));
        return { ready, chart: JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]) };
    };
    const rate = await ask("How did reliability compare?");
    assert.equal(rate.chart.semantic_types.n, "Percentage");
    assert.deepEqual(rate.chart.data.values.map(row => row.n), [87.5, 66.7]);
    assert.match(rate.chart.chart_spec.title, /87\.5% \(7 of 8\) earlier.*66\.7% \(2 of 3\) later/);
    assert.doesNotMatch(rate.chart.chart_spec.title, /points|no change/);
    assert.match(rate.chart.chart_spec.subtitle, /success rate.*read only.*so far.*Los Angeles/i);
    assert.match(rate.ready, /Too little data to judge/);
    assert.match(rate.ready, /Call volume dropped 62\.5% \(from 8 to 3 calls\)/);
    const volume = await ask("Compare how many calls I made each week.");
    assert.equal(volume.chart.semantic_types.n, "Count");
    assert.deepEqual(volume.chart.data.values.map(row => row.n), [7, 1, 2, 1]);
    const rising = await ask("Compare weekly success rates.", { ...result,
        baseline: { ...result.baseline, totals: { calls: 5, succeeded: 4, failed: 1 } },
        later: { ...result.later, totals: { calls: 32, succeeded: 30, failed: 2 } } });
    const lead = rising.ready.split("\n\n")[1];
    assert.match(lead, /13\.8 percentage points higher.*other reading.*20 percentage points/);
    assert.equal(lead.split("Dec 2 to Dec 8").length, 2);
    assert.equal(lead.split("Dec 9 to Dec 15").length, 2);
    assert.equal(rising.ready.match(/other reading/g)?.length, 1);
    assert.match(rising.ready, /Compare my Work IQ reliability from/);
    assert.match(rising.ready, /Call volume rose 540% \(from 5 to 32 calls\)/);
    assert.match(rising.chart.chart_spec.title, /80% \(4 of 5\) earlier.*93\.8% \(30 of 32\) later.*13\.8 points higher/);
    for (const calls of [10, 30, 2]) {
        const equal = await ask("Compare reliability.", { ...result,
            baseline: { ...result.baseline, totals: { calls: 10, succeeded: 5, failed: 5 } },
            later: { ...result.later, totals: { calls, succeeded: calls / 2, failed: calls / 2 } } });
        assert.deepEqual(equal.chart.data.values.map(row => row.n), [50, 50]);
        assert.ok(equal.chart.chart_spec.title.includes(`50% (5 of 10) earlier, 50% (${calls / 2} of ${calls}) later`));
        assert.doesNotMatch(equal.ready, /points (higher|lower)/);
        if (calls === 2) {
            assert.match(equal.ready, /Too little data to judge/);
            assert.doesNotMatch(equal.chart.chart_spec.title, /no change/);
        } else {
            assert.match(equal.chart.chart_spec.title, /no change/);
            assert.match(equal.ready.split("```chart")[0], /no change \(50% in both\)/);
        }
    }
    const quiet = await ask("Compare reliability.", { ...result, baseline: { ...result.baseline, totals: { calls: 0, succeeded: 0, failed: 0 } } });
    assert.equal(quiet.chart.semantic_types.n, "Count");
    assert.doesNotMatch(quiet.ready, /0 of 0|points higher|no change/);
    const slight = await ask("Compare success rates.", { ...result,
        baseline: { ...result.baseline, totals: { calls: 10000, succeeded: 4994, failed: 5006 } },
        later: { ...result.later, totals: { calls: 10000, succeeded: 4996, failed: 5004 } } });
    assert.match(slight.ready, /0\.02 percentage points higher/);
    assert.match(slight.chart.chart_spec.title, /0\.02 points higher/);
    assert.doesNotMatch(slight.ready, /no change|same rate|success rate was the same/);
});

test("a period comparison says which way the success rate moved, and says so when the number that succeeded moved the other way", async () => {
    const read = async (before, after, layer) => {
        const [from, to] = [{ from: "2026-10-01", to: "2026-10-30" }, { from: "2026-11-01", to: "2026-11-20" }];
        const side = (period, [calls, succeeded]) => ({ ...period, totals: { calls, succeeded, failed: calls - succeeded } });
        const input = calendarWeek("wire_compare_periods", { baseline: from, later: to, ...(layer && { layer }) }, "Did things get better?", evidence);
        const { textResultForLlm, guided } = await toolResult("wire_compare_periods", input, () => ({ baseline: side(from, before), later: side(to, after), timeZone }));
        assert.doesNotMatch(textResultForLlm, /succeeded (more|less) often/);
        return { ready: textResultForLlm.split(DATA_MARK)[0], rule: guided.reading.rule };
    };
    const higher = await read([100, 80], [60, 54]);
    assert.match(higher.ready, /the success rate was higher from Nov 1 to Nov 20, though fewer calls succeeded\./);
    assert.match(higher.ready, /80% \(80 of 100\) succeeded[^]*90% \(54 of 60\) succeeded/);
    assert.match((await read([60, 54], [100, 80])).ready, /the success rate was lower from Nov 1 to Nov 20, though more calls succeeded\./);
    for (const [before, after, line] of [[[60, 48], [100, 90], /the success rate was higher from Nov 1 to Nov 20\./], [[100, 90], [60, 48], /the success rate was lower from Nov 1 to Nov 20\./],
        [[50, 40], [60, 40], /the success rate was lower from Nov 1 to Nov 20\./], [[100, 90], [60, 54], /the success rate was the same in both\./]]) {
        const { ready } = await read(before, after);
        assert.match(ready, line);
        assert.doesNotMatch(ready, /though (more|fewer) calls succeeded/);
    }
    // Another layer counts result entries, so it says nothing about how many calls succeeded.
    const entries = (await read([10, 8], [6, 6], "reported-api")).ready;
    assert.match(entries, /the success rate was higher from Nov 1 to Nov 20\./);
    assert.doesNotMatch(entries, /though (more|fewer) calls succeeded/);
    for (const [before, after] of [[[0, 0], [60, 54]], [[60, 54], [0, 0]]]) assert.doesNotMatch((await read(before, after)).ready, /success rate was|though/);
    assert.match(higher.rule, /dates, a layer or a scope the line doesn't name/);
    assert.doesNotMatch(higher.rule, /reading of words/, "WIRE names the measure, so the reply adds no reading of \"better\"");
});

test("a direct comparison of two scopes plots the asked rates, not the size of each scope", async () => {
    const scope = { a: { ...baseline, label: "Desk", filters: { origins: ["app"] } },
        b: { ...later, label: "Shell", filters: { origins: ["cli-windows"] } } };
    const ask = words => {
        const input = calendarWeek("wire_compare", scope, words, evidence);
        return chartOf("wire_compare", input, () => evidence.compareScopes(input));
    };
    const rate = await ask("Compare their success rates.");
    assert.equal(rate.semantic_types.n, "Percentage");
    assert.deepEqual(rate.data.values, [{ k: "Desk", n: 87.5 }, { k: "Shell", n: 66.7 }]);
    assert.match(rate.chart_spec.title, /Desk 87\.5% \(7 of 8\).*Shell 66\.7% \(2 of 3\)/);
    assert.match(rate.chart_spec.subtitle, /Dec 9 to Dec 15 \(so far\)/);
    assert.match(rate.answer, /Too little data to judge/);
    const volume = await ask("Compare call volumes.");
    assert.equal(volume.semantic_types.n, "Count");
    assert.deepEqual(volume.data.values.map(row => row.n), [7, 1, 2, 1]);
});

test("a call summary names the tools, separates returned statuses and keeps the requested chat", async () => {
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }),
        fetchImpl: async (url, { body }) => {
            if (!url.endsWith("/api/snapshot")) return Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : {});
            const { groupBy = "workload" } = JSON.parse(body);
            return Response.json({ revision: 1, scenarios, analytics: { groupBy, totals: totals(5, 4),
                groups: [{ label: groupBy === "tool" ? "Read" : "Files", ...totals(4, 4) }, { label: "List", ...totals(1, 0) }],
                calls: [{ ...calls[0], tool: "List", failureReading: { returned: [{ status: 502 }], codes: ["Unavailable"] } }] } });
        } });
    const run = async extras => {
        const input = calendarWeek("wire_query", { ...later, ...extras }, "Compare the groups.");
        return (await toolResult("wire_query", input, () => source.query(input))).guided;
    };
    const basic = await run({});
    assert.match(basic.answerBlock, /Read: 80%/);
    assert.doesNotMatch(basic.closingSentence, /chat only/);
    assert.match((await run({ groupBy: "workload" })).answerBlock, /Files: 80%/);
    const chat = await run({ filters: { sourceSessionIds: ["local-id"] }, asked: ["failures"] });
    assert.equal(JSON.parse(chat.chartBlock.split("\n")[1]).chart_spec.title, "20% (1 of 5 Work IQ tool calls) failed");
    assert.match(chat.answerBlock, /Read: .*; 0% \(0 of 1\) of the failed calls/);
    assert.match(chat.answerBlock, /List: .*; 100% \(1 of 1\) of the failed calls/);
    assert.doesNotMatch(basic.answerBlock, /0% \(0 of 1\) of the failed calls/);
    assert.match(JSON.parse(basic.chartBlock.split("\n")[1]).chart_spec.title, /Read led/);
    assert.equal(chat.shareBlock, undefined, "no competing volume chart for failures");
    assert.equal(chat.nextBlock, undefined);
    const filtered = await run({ groupBy: "tool", filters: { sourceSessionIds: ["local-id"] }, asked: ["failures", "breakdown"] });
    for (const text of [filtered.answerBlock.split("\n")[0], filtered.closingSentence])
        assert.match(text, /20% \(1 of 5 Work IQ tool calls\) failed.*selected chat only|selected chat only.*20% \(1 of 5 Work IQ tool calls\) failed/);
    assert.match(filtered.wireUrl, /session=local-id/);
    assert.equal(filtered.nextBlock, undefined);
    for (const line of [JSON.parse(chat.chartBlock.split("\n")[1]).chart_spec.subtitle, chat.answerBlock.split("\n")[0], chat.closingSentence]) {
        assert.match(line, /selected chat only/);
        assert.doesNotMatch(line, /local-id|this chat/);
    }
    const focused = await toolResult("wire_query", { dimension: "changes" }, () => ({ period: chat.period, filters: chat.filters, totals: chat.totals,
        runFacts: { readWhole: { count: 2, of: 2 }, trimmed: { count: 0, of: 2 }, modelSwitched: { count: 1, of: 2 } },
        runFactLines: "- History trimmed, models switched" }));
    assert.match(focused.guided.closingSentence, /selected chat only/);
    assert.doesNotMatch(chat.nextBlock ?? "", /my Work IQ activity/);
    const split = await run({ groupBy: "tool", asked: ["breakdown", "failures"] });
    assert.match(split.answerBlock, /^Read had the most calls: 80%/);
    assert.match(split.closingSentence, /Read had the most calls/);
    assert.match(split.answerBlock, /returned entry with HTTP 502.*no call HTTP status/);
});

test("a bookmarked chat and local day keep the exact call population in a capped failure answer", async t => {
    const { searchFixture, searchRecords } = await import("../search/live-search-fixture.mjs");
    const raw = "00000000-1111-4000-8000-000000000001", session = `cli-wsl.${raw}`;
    const records = searchRecords(7);
    const calls = [
        ["fetch", "failure"], ["fetch", "success"], ["ask", "success"], ["ask", "success"], ["retrieve", "partial"],
        ["search_paths", "failure"], ["fetch_blob", "failure"],
    ];
    for (const [i, row] of records.entries()) {
        const [tool, outcome] = calls[i];
        row.sourceSessionId = i === 5 ? raw : session;
        row.sourceOrigin = i === 5 ? "app" : "cli-wsl";
        row.userPrompt.sourceTimestamp = "2026-09-30T06:54:00Z";
        row.userPrompt.text = i === 0 ? "Review zircon sailings" : `Other request ${i}`;
        Object.assign(row.toolCalls[0], { tool: `workiq-${tool}`, startedAt: i === 6 ? "2026-09-30T07:00:00Z" : `2026-09-30T06:5${i + 4}:05Z`,
            reportedOutcome: outcome === "success" ? "succeeded" : outcome === "failure" ? "failed" : outcome, toolSucceeded: outcome === "success" });
    }
    const { runtime } = await searchFixture(t, { records, reply: false });
    const origin = new URL(runtime.url).origin;
    const source = createWireEvidence({ findWire: async () => ({ origin }), timeContext: () => ({ timeZone, locale: "en-US" }) });
    const scopeFor = async query => {
        const search = await toolResult("wire_search", { query }, () => source.search({ query }));
        const line = resultData(search.textResultForLlm).sections[0].lines[0];
        const record = new URL(line.match(/\[Open in WIRE\]\(([^)]+)\)/)[1]).searchParams.get("record");
        const lookup = calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction", { record, about: ["ids", "requestContext"] }), "", source);
        const card = await toolResult("wire_get_interaction", lookup, () => source.getInteraction(lookup));
        assert.ok(card.textResultForLlm.includes(`Copilot session ID: ${raw} `));
        assert.match(createCompletionGuard().postToolUse({ toolName: "wire_get_interaction", toolResult: card }).additionalContext, /chatDay unchanged in wire_query/);
        return resultData(card.textResultForLlm).requestContext.chatDay;
    };
    const scope = await scopeFor("zircon sailings");
    assert.deepEqual(scope, { from: "2026-09-29", to: "2026-09-29", filters: { sourceSessionIds: [session] } });
    const input = calendarWeek("wire_query", { ...scope, limit: 2,
        groupBy: "tool", asked: ["failures"] }, "Check the failure share.", source);
    const result = await toolResult("wire_query", input, () => source.query(input));
    const ready = result.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
    assert.match(ready, /^Overall, 20% \(1 of 5 Work IQ tool calls\) failed.*selected chat only, Sep 29, Los Angeles time/);
    assert.ok(ready.includes(`session=${session}`));
    assert.doesNotMatch(ready, /workiq-search_paths|workiq-fetch_blob|You could ask/);
    const spec = JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]);
    assert.equal(spec.data.values.reduce((n, row) => n + row.n, 0), 5);
    assert.deepEqual(spec.data.values.filter(row => row.k === "Other").map(row => [row.result, row.n]), [["Succeeded", 0], ["Failed", 0], ["Partial", 1]]);
    assert.match(ready, /Other \(every group not listed\).*0% \(0 of 1\) of the failed calls/);
    assert.match(result.guided.closingSentence, /Sep 29, selected chat only: 20% \(1 of 5 Work IQ tool calls\) failed/);
    const adjacent = await source.query({ ...input, from: "2026-09-30", to: "2026-09-30" });
    assert.deepEqual(adjacent.groups.map(group => group.label), ["workiq-fetch_blob"]);
    const appScope = await scopeFor("Other request 5");
    assert.deepEqual(appScope.filters.sourceSessionIds, [raw]);
    const neighbor = await source.query({ ...input, ...appScope });
    assert.deepEqual(neighbor.groups.map(group => group.label), ["workiq-search_paths"]);
});

test("an unresolved source or request day never substitutes the raw support ID or a call date for a bookmark", async () => {
    const raw = "00000000-1111-4000-8000-000000000001", record = `interaction-bookmark-v2-${"b".repeat(32)}`;
    const card = { scenarioId: "s", interactionBookmark: record, sourceSessionId: `cli-windows.${raw}`, sourceHost: "copilot-app",
        sourceOrigin: "cli-windows", chatOrigin: "cli-windows", userPrompt: { sourceTimestamp: "2026-09-20T05:00:00Z" } };
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) }
            : url.endsWith("/api/snapshot") ? { scenarios: [card], analytics: { calls: [{ scenarioId: "s", startedAt: "2026-09-20T07:00:00Z" }] } }
            : url.endsWith("/api/interaction/client-ids") ? { sessionId: raw } : {}) });
    for (const [origin, timestamp] of [[null, true], ["app", true], ["cli-wsl", true], ["cli-windows", false]]) {
        card.chatOrigin = origin;
        if (!timestamp) delete card.userPrompt.sourceTimestamp;
        const input = askedAbout("wire_get_interaction", { record, about: ["ids", "requestContext"] });
        const reply = await toolResult("wire_get_interaction", input, () => source.getInteraction(input));
        const sent = resultData(reply.textResultForLlm);
        assert.equal(sent.requestContext.chatDay, null);
        assert.match(sent.present, /never substitute.*session ID/i);
        assert.match(createCompletionGuard().postToolUse({ toolName: "wire_get_interaction", toolResult: reply }).additionalContext, /don't query another chat or day/);
        assert.ok(reply.textResultForLlm.includes(`Copilot session ID: ${raw} `));
    }
});

test("visible-only failure answers and charts never substitute unrestricted or nonfailure outcomes", async () => {
    const ref = `card-${"a".repeat(32)}`;
    const rows = ["failure", "success", "partial", "unknown", "failure"].map((outcome, i) =>
        ({ ...calls[i], outcome, tool: ["Read", "Read", "List", "List", "Private"][i] }));
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }),
        hiddenCards: () => ({ refs: new Set([ref]), unknown: false }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot")
            ? { revision: 1, scenarios: scenarios.map((s, i) => i === 4 ? { ...s, cardVisibilityRef: ref } : s),
                analytics: { calls: rows, totals: totals(5, 3), otherGroup: { label: "Private", ...totals(1, 0) } } } : {}) });
    const input = calendarWeek("wire_query", { ...later, asked: ["failures"] }, "What failed?", source);
    const result = await toolResult("wire_query", input, () => source.query(input));
    const ready = result.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
    const chart = JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]);
    for (const part of [ready.split("\n")[0], chart.chart_spec.title, result.guided.closingSentence])
        assert.match(part, /25% \(1 of 4 visible Work IQ tool calls\) failed/);
    assert.match(chart.chart_spec.subtitle, /visible/i);
    assert.doesNotMatch(result.textResultForLlm, /Private|of 5 |went worst/);
    assert.deepEqual(chart.data.values.filter(row => row.n).map(row => row.result).sort(), ["Failed", "No result", "Partial", "Succeeded"]);
});

test("full and aligned years compare failures against all calls, not the complement of success", async t => {
    const { searchFixture, searchRecords } = await import("../search/live-search-fixture.mjs");
    const date = "2026-05-09";
    const rows = [["2025-04-02", "failed"], ["2025-04-03", "succeeded"], ["2025-04-04", "succeeded"],
        ["2025-04-05", "succeeded"], ["2025-04-07", "succeeded"], ["2025-11-18", "failed"],
        ["2026-04-02", "succeeded"], ["2026-04-03", "succeeded"], ["2026-04-04", "failed"],
        ["2026-04-05", "partial"], ["2026-04-06", "partial"], ["2026-04-07", "unknown"]];
    const records = searchRecords(rows.length);
    for (const [i, [day, outcome]] of rows.entries()) {
        const at = `${day}T18:10:10Z`;
        records[i].userPrompt.sourceTimestamp = at;
        records[i].capturedAt = at;
        Object.assign(records[i].toolCalls[0], { startedAt: at, toolSucceeded: outcome === "unknown" ? undefined : outcome === "succeeded",
            reportedOutcome: outcome, apiResults: [] });
    }
    const { runtime } = await searchFixture(t, { records, reply: false });
    const origin = new URL(runtime.url).origin;
    const source = createWireEvidence({ findWire: async () => ({ origin }), timeContext: () => ({ timeZone, locale: "en-US" }),
        now: () => new Date(`${date}T19:00:00Z`) });
    const compare = async (to, words) => {
        const input = calendarWeek("wire_compare_periods", { baseline: { from: "2025-01-01", to }, later: { from: "2026-01-01", to: date } }, words, source);
        const output = await toolResult("wire_compare_periods", input, () => source.comparePeriods(input));
        assert.equal(output.resultType, "success", output.textResultForLlm.slice(0, 140));
        const ready = output.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
        assert.ok(ready.includes(`from=2025-01-01&to=${to}`) && ready.includes(`from=2026-01-01&to=${date}`));
        assert.deepEqual([output.guided.later.totals.failed, output.guided.later.totals.partial, output.guided.later.totals.noResultRecorded], [1, 2, 1]);
        return { ready, chart: JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]), close: output.guided.closingSentence, guided: output.guided };
    };
    for (const [to, rate, points] of [["2025-12-31", 33.3, 16.7], ["2025-05-09", 20, 3.3]]) {
        const words = "Compare failure rates between the two periods.";
        const { ready, chart, close, guided } = await compare(to, words);
        assert.deepEqual(chart.data.values.map(row => row.n), [rate, 16.7]);
        assert.equal(chart.field_display_names.n, "Failure rate (%)");
        assert.match(chart.chart_spec.subtitle, /so far.*Los Angeles/);
        assert.match(chart.chart_spec.title, /Failure rate: .*16\.7% \(1 of 6\) later.*lower/);
        assert.match(ready, /16\.7% \(1 of 6\) failed/);
        assert.ok(ready.split("\n")[0].includes(`${points} percentage points lower`));
        assert.equal(ready.includes("not the full previous year"), to === "2025-05-09");
        assert.match(close, /Failure rate.*lower/);
        assert.doesNotMatch(ready, /Success rate|calls succeeded (less|more) often/i);
        const guard = createCompletionGuard();
        guard.userMessage({ content: words });
        guard.toolResult(JSON.stringify(guided), "wire_compare_periods");
        const finish = () => guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "Your success rate fell." } });
        guard.assistantMessage("Here are the dates.");
        assert.equal(finish(), undefined);
        guard.assistantMessage(ready);
        assert.equal(finish()?.modifiedArgs.summary, close);
        assert.ok(ready.includes(close));
        if (to === "2025-12-31") assert.match(ready, /other reading/);
    }
    const earlier = { from: "2025-01-01", to: "2025-12-31" }, current = { from: "2026-01-01", to: date };
    const { comparison: { outcomes } } = await source.comparePeriods({ baseline: earlier, later: current, details: true });
    const { createPeriodComparisonPresentation } = await import("../../web/period-comparison.mjs");
    const screen = createPeriodComparisonPresentation();
    assert.deepEqual(screen.rates(outcomes.baseline, outcomes.later, "success"), ["66.67%", "33.33%"]);
    assert.deepEqual(screen.rates(outcomes.baseline, outcomes.later, "failure"), ["33.33%", "16.67%"]);
    assert.equal(outcomes.change.success.toFixed(2), "-33.33");
    assert.equal(outcomes.change.failure.toFixed(2), "-16.67");
    const control = await compare("2025-12-31", "Compare success rates.");
    assert.deepEqual(control.chart.data.values.map(row => row.n), [66.7, 33.3]);
    assert.match(control.close, /Success rate.*33\.3 percentage points lower/);
    assert.match(control.ready, /33\.3 percentage points lower/);
    assert.match(control.chart.chart_spec.title, /33\.3 points lower/);
    assert.doesNotMatch(control.ready, /from 0 to 0 calls/);
    for (const [a, b, expected] of [[earlier, current, -33.3], [current, earlier, 33.3], [current, current, 0]]) {
        const input = calendarWeek("wire_compare", { a, b }, "Compare success rates.", source);
        const scopes = await toolResult("wire_compare", input, () => source.compareScopes(input));
        assert.equal(scopes.guided.difference.successPoints, expected);
        assert.ok(scopes.guided.answerBlock.includes(expected === 0 ? "no change" : `33.3 percentage points ${expected < 0 ? "lower" : "higher"}`));
    }
    for (const [words, points] of [["Compare success rates.", 33.3], ["Compare failure rates.", 16.7]]) {
        const input = calendarWeek("wire_compare_periods", { baseline: current, later: earlier }, words, source);
        const reverse = await toolResult("wire_compare_periods", input, () => source.comparePeriods(input));
        assert.ok(reverse.guided.closingSentence.includes(`${points} percentage points higher`));
        assert.ok(reverse.guided.chartBlock.includes(`${points} points higher`));
    }
    const quiet = await compare("2025-01-31", "How often did calls fail in each year?");
    assert.equal(quiet.chart.semantic_types.n, "Count");
    assert.match(quiet.ready, /Too little data to judge/);
    assert.doesNotMatch(quiet.ready, /0 of 0|percentage points|no change|NaN/);
    const periods = { baseline: { from: "2025-04-01", to: "2025-04-30" }, later: { from: "2026-04-01", to: "2026-04-30" } };
    for (const flags of [{ splitBy: "outcome" }, { splitBy: "outcome", asked: [] }, { splitBy: "outcome", asked: ["failures"] }, {}, { asked: ["failures"] }]) {
        const guard = createCompletionGuard();
        guard.userMessage({ content: "Compare the failure rates." });
        const input = normalized(guard, "wire_compare_periods", periods, source);
        const comparison = await toolResult("wire_compare_periods", input, () => source.comparePeriods(input));
        guard.toolResult(JSON.stringify(comparison.guided), "wire_compare_periods");
        guard.assistantMessage(comparison.guided.answerBlock);
        guard.userMessage({ content: "Now split that by week." });
        for (const [range, expected] of [[periods.baseline, "20% (1 of 5"], [periods.later, "16.7% (1 of 6"]]) {
            const trend = normalized(guard, "wire_trends", { ...range, bucket: "week", ...flags }, source);
            const answer = await toolResult("wire_trends", trend, () => source.trends(trend));
            const ready = answer.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
            assert.ok(ready.startsWith(`Overall, ${expected} Work IQ tool calls) failed.`), ready.split("\n")[0]);
            const chart = JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]);
            assert.equal(chart.field_display_names.n, "Failure rate (%)");
            assert.deepEqual(chart.data.values.map(row => row.n), [25, 0]);
            const dates = `Apr 1 to Apr 30, ${range.from.slice(0, 4)}`;
            assert.ok(ready.split("\n")[0].includes(dates));
            assert.ok(chart.chart_spec.subtitle.includes(dates));
            assert.ok(ready.includes(`[Open ${dates} in WIRE]`));
            assert.ok(ready.includes(`from=${range.from}&to=${range.to}`));
            assert.ok(answer.guided.closingSentence.includes(`${expected} Work IQ tool calls) failed`));
            assert.ok(answer.guided.closingSentence.includes(dates));
            guard.toolResult(JSON.stringify(answer.guided), "wire_trends");
            guard.assistantMessage(ready);
            const close = guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "Done." } });
            assert.equal(close?.modifiedArgs.summary, answer.guided.closingSentence);
        }
    }
});

test("a missing comparison total or numerator is not a measured zero", async () => {
    for (const [words, missing, expected] of [
        ["Compare failure rates.", null, /call count unavailable/],
        ["Compare success rates.", { calls: 6, failed: 2 }, /success count unknown/],
        ["Compare failure rates.", { calls: 6, succeeded: 4 }, /failure count unknown/],
    ]) {
        const input = calendarWeek("wire_compare_periods", { baseline, later }, words, evidence);
        const result = await toolResult("wire_compare_periods", input, () => ({ timeZone, baseline: { ...baseline, totals: missing },
            later: { ...later, totals: { calls: 6, succeeded: 4, failed: 2 } } }));
        assert.match(result.guided.answerBlock, expected);
        assert.doesNotMatch(`${result.guided.answerBlock} ${result.guided.closingSentence}`, /no Work IQ tool calls|0 of 6|points (higher|lower)|no change|same rate|success rate was the same|NaN/);
        assert.ok(!result.guided.chartBlock);
    }
});

test("a year without calls has zero counts, not a zero success rate", async () => {
    const input = { baseline: { from: "2025-01-01", to: "2025-12-31" }, later: { from: "2026-01-01", to: later.to } };
    const { data, chart_spec, semantic_types, answer } = await chartOf("wire_compare_periods", input, () => evidence.comparePeriods(input));
    assert.deepEqual(data.values.map(row => row.n), [0, 0, 11, 2]);
    assert.equal(semantic_types.n, "Count");
    assert.match(chart_spec.subtitle, /Jan 1 to Dec 31, 2025 and Jan 1 to Dec 15, 2026 \(so far\)/);
    assert.match(chart_spec.title, /no (?:Work IQ tool )?calls/i);
    assert.doesNotMatch(chart_spec.title + answer, /0% \(0 of 0\)|points (higher|lower)/);
    assert.match(answer, /Too little data to judge/);
    const aligned = { ...input, baseline: { ...input.baseline, to: "2025-12-15" } };
    const matching = await toolResult("wire_compare_periods", aligned, () => evidence.comparePeriods(aligned));
    const ready = matching.textResultForLlm.split(DATA_MARK)[0];
    assert.match(ready, /not the full previous year/);
    assert.match(ready, /from=2025-01-01&to=2025-12-15/);
    assert.doesNotMatch(ready, /2025-12-31|Dec 31/);
    assert.doesNotMatch(answer, /not the full previous year/);
});

async function durationQuery(series, options = {}, { adjust, hidden = false, note } = {}) {
    const records = series.map(([values, tool = "fetch", requestedApiPath = "/me/messages", toolSucceeded = true], i) => ({
        scenarioId: `card${i}`, sourceSessionId: "invented", cardVisibilityRef: `card-${String(i).padStart(32, "0")}`,
        toolCalls: values.map((durationMs, j) => ({ toolCallId: `private-${i}-${j}`, tool: `workiq-${tool}`, requestedApiPath,
            toolSucceeded, startedAt: "2026-12-11T12:00:00Z", durationMs })),
    }));
    let reads = 0;
    const source = createWireEvidence({
        findWire: async () => ({ origin: "http://wire.invalid" }),
        now: () => new Date("2026-12-18T10:00:00Z"), timeContext: () => ({ timeZone, locale: "en-US" }),
        hiddenCards: () => ({ refs: new Set(hidden ? [records.at(-1).cardVisibilityRef] : []), unknown: hidden === "unknown" }),
        fetchImpl: async (url, { body }) => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (url.endsWith("/api/session/release")) return Response.json({});
            assert.ok(url.endsWith("/api/snapshot"));
            reads++;
            const analytics = buildActivityAnalytics(records, JSON.parse(body));
            adjust?.(analytics);
            return Response.json({ analytics, scenarios: records });
        },
    });
    const input = calendarWeek("wire_query", { ...later, ...options }, "How long did calls take Dec 9 to Dec 15?", source);
    const result = await toolResult("wire_query", input, () => source.query(input), { note });
    assert.equal(result.resultType, "success");
    assert.equal(reads, options.filters?.outcomes ? 2 : 1);
    const text = result.textResultForLlm;
    assert.doesNotMatch(text, /drilldownIds|private-\d+-\d+/);
    return { ready: text.split(DATA_MARK)[0], text, data: resultData(text), guided: result.guided };
}

test("duration cutoffs distinguish ties and slower calls even when every displayed time rounds alike", async () => {
    const run = last => durationQuery([[[...Array(18).fill(1999), 2001, last]], [[3000, 3000, 3000, null], "ask"]],
        { groupBy: "tool", asked: ["timing"] });
    const over = await run(2002), tied = await run(2001);
    assert.equal(over.guided.chartBlock, tied.guided.chartBlock);
    assert.deepEqual(over.data.groups, tied.data.groups);
    assert.match(over.ready, /workiq-fetch: typical 2 s, slowest 5% 2 s .*20 calls; cutoff 2\.001 s: 90% \(18 of 20\) faster, 5% \(1 of 20\) equal, 5% \(1 of 20\) slower/);
    assert.match(tied.ready, /cutoff 2\.001 s, the longest measured: 90% \(18 of 20\) faster, 10% \(2 of 20\) equal, 0% \(0 of 20\) slower/);
    assert.match(over.ready, /75% \(3 of 4\) timed; cutoff 3 s, the longest measured: 0% \(0 of 3\) faster, 100% \(3 of 3\) equal, 0% \(0 of 3\) slower/);
    assert.doesNotMatch(over.guided.answerBlock, /succeeded|failed/);
    // One slower call in 2,500 rounds to 0%, but the cutoff still isn't the longest measured time.
    const rounded = await durationQuery([[[...Array(2499).fill(1000), 9000]]], { groupBy: "tool", asked: ["timing"] });
    assert.match(rounded.ready, /cutoff 1 s: 100% \(2499 of 2500\) equal|cutoff 1 s: 0% \(0 of 2500\) faster, 100% \(2499 of 2500\) equal, 0% \(1 of 2500\) slower/);
    assert.doesNotMatch(rounded.ready, /longest measured/);
});

test("naming the longest measured time never costs a long timing answer its counts", async () => {
    const paths = "messages events calendar calendarView calendars drive drives items children root sites lists members owners attachments planner plans tasks buckets mailFolders inbox sentitems drafts deleteditems manager directReports joinedTeams businessapps connectors tools applications servicePrincipals".split(" ");
    const shown = { named: 0, brief: 0, plain: 0 };
    for (let count = 20; count <= paths.length; count++) {
        const options = { groupBy: "endpoint", limit: count }, rows = paths.slice(0, count).map(path => [[1999, 2001, 2001, null], "fetch", `/me/${path}`]);
        const { ready, text } = await durationQuery(rows, options);
        assert.ok(Buffer.byteLength(text) <= 18000);
        const [counts, longest] = [/cutoff /g, /the longest measured/g].map(pattern => ready.match(pattern)?.length ?? 0);
        assert.ok([0, count].includes(counts) && [0, counts].includes(longest), "every group is described the same way");
        shown[longest ? "named" : counts ? "brief" : "plain"]++;
    }
    assert.ok(shown.named && shown.brief && shown.plain, JSON.stringify(shown));
});

test("duration cutoffs use only measured members of the selected group and the combined Other", async () => {
    const rows = [[[0, 100, 200, 200, null, -1]], [[9500, 9500], "fetch", "/me/events"], [[0, null], "ask"], [[null], "retrieve"]];
    const ordinary = await durationQuery(rows);
    assert.match(ordinary.ready, /workiq-fetch: .*75% \(6 of 8\) timed; cutoff 9\.5 s, the longest measured: 66\.7% \(4 of 6\) faster, 33\.3% \(2 of 6\) equal, 0% \(0 of 6\) slower/);
    assert.match(ordinary.ready, /workiq-ask: .*cutoff 0 s, the longest measured: 0% \(0 of 1\) faster, 100% \(1 of 1\) equal, 0% \(0 of 1\) slower/);
    assert.match(ordinary.ready, /workiq-retrieve: no durations recorded\./);
    const filtered = await durationQuery(rows, { filters: { tools: ["workiq-fetch"] } });
    assert.match(filtered.ready, /Mail: .*66\.7% \(4 of 6\) timed; cutoff 0\.2 s, the longest measured: 50% \(2 of 4\) faster, 50% \(2 of 4\) equal, 0% \(0 of 4\) slower/);
    assert.match(filtered.ready, /Calendar: .*cutoff 9\.5 s, the longest measured: 0% \(0 of 2\) faster, 100% \(2 of 2\) equal, 0% \(0 of 2\) slower/);
    const mail = await durationQuery(rows, { filters: { workloads: ["Mail"] } });
    assert.match(mail.ready, /workiq-fetch: .*cutoff 0\.2 s, the longest measured: 50% \(2 of 4\) faster, 50% \(2 of 4\) equal, 0% \(0 of 4\) slower/);
    const capped = await durationQuery([...rows, [[500, 900], "fetch_blob"]], { groupBy: "tool", limit: 1 });
    assert.match(capped.ready, /Other: .*60% \(3 of 5\) timed; cutoff 0\.9 s, the longest measured: 66\.7% \(2 of 3\) faster, 33\.3% \(1 of 3\) equal, 0% \(0 of 3\) slower/);
    const failed = await durationQuery([[[9, 9, 12, null], "fetch", "/me/messages", false], [[4444, 5555]]],
        { groupBy: "tool", filters: { outcomes: ["failure"] }, asked: ["timing"] });
    assert.equal(failed.data.groups[0].allCalls, 6);
    assert.match(failed.ready, /75% \(3 of 4\) timed; cutoff 0\.012 s, the longest measured: 66\.7% \(2 of 3\) faster, 33\.3% \(1 of 3\) equal, 0% \(0 of 3\) slower/);
});

test("duration cutoffs stay absent for withheld, incomplete or inconsistent evidence and unrelated reads", async () => {
    const rows = [[[100, 200, null]], [[9000], "ask"]];
    const hidden = await durationQuery(rows, {}, { hidden: true });
    assert.equal(hidden.text, (await durationQuery([rows[0], [[700, 800], "ask"]], {}, { hidden: true })).text);
    assert.doesNotMatch(hidden.text, /cutoff|slowest 5%/);
    assert.doesNotMatch((await durationQuery(rows, {}, { hidden: "unknown" })).text, /cutoff|slowest 5%/);
    for (const adjust of [
        a => a.calls.pop(), a => { a.calls[1].id = a.calls[0].id; },
        a => { delete a.visibleGroups[0].drilldownIds; }, a => a.visibleGroups[0].drilldownIds.pop(),
        a => { const ids = a.visibleGroups[0].drilldownIds; ids[0] = ids[1]; },
        a => { a.visibleGroups[0].drilldownIds[2] = "missing"; }, a => { a.groupBy = "endpoint"; },
        a => { a.visibleGroups[0].duration.sampleCount++; }, a => { a.visibleGroups[0].duration.p95Ms = 100; },
    ]) assert.doesNotMatch((await durationQuery([rows[0]], {}, { adjust })).text, /cutoff/);
    for (const options of [{ asked: ["breakdown"] }, { groupBy: "model" }, { layer: "reported-api" }])
        assert.doesNotMatch((await durationQuery(rows, options)).text, /cutoff/);
    const incomplete = await durationQuery(rows, {}, { adjust: a => { delete a.visibleGroups[1].drilldownIds; } });
    assert.doesNotMatch(incomplete.text, /cutoff/, "a partial split must not look like a complete timing result");
});

test("duration cutoffs stay in the fitted timing answer when the detailed groups do not fit", async () => {
    const paths = "messages events calendar calendarView calendars drive drives items children root sites lists members owners attachments planner plans tasks buckets mailFolders inbox sentitems drafts deleteditems manager".split(" ");
    const rows = paths.map((path, i) => [[1000 + i * 100, 2000 + i * 100, null], "fetch", `/me/${path}`]);
    const { ready, text, guided } = await durationQuery(rows, { groupBy: "endpoint", limit: paths.length });
    assert.ok(Buffer.byteLength(text) <= 18000);
    assert.ok(ready.includes(guided.chartBlock));
    assert.equal(ready.match(/50% \(1 of 2\) faster, 50% \(1 of 2\) equal, 0% \(0 of 2\) slower/g)?.length, paths.length);
    const capped = await durationQuery(rows, { groupBy: "endpoint", from: "2026-09-16", bucket: "day", limit: 10 });
    assert.ok(Buffer.byteLength(capped.text) <= 18000);
    assert.equal(capped.ready.match(/cutoff /g)?.length, 11);
    assert.match(capped.ready, /Other: .*30 of 45\) timed; cutoff 4\.1 s: 93\.3% \(28 of 30\) faster, 3\.3% \(1 of 30\) equal, 3\.3% \(1 of 30\) slower/);
});

test("duration cutoffs that cannot fit leave the full original timing result and completion intact", async () => {
    const paths = "messages events calendar calendarView calendars drive drives items children root sites lists members owners attachments planner plans tasks buckets mailFolders inbox sentitems drafts deleteditems manager directReports joinedTeams businessapps connectors tools applications servicePrincipals".split(" ");
    const rows = paths.map(path => [[1999, 2001, 2001, null], "fetch", `/me/${path}`]);
    const options = { groupBy: "endpoint", limit: paths.length };
    const notice = "An update is available.";
    const plain = await durationQuery(rows, options, { note: notice, adjust: a => { for (const group of a.visibleGroups) delete group.drilldownIds; } });
    let notices = 0;
    const actual = await durationQuery(rows, options, { note: async () => { notices++; return notice; } });
    assert.equal(notices, 1);
    assert.ok(Buffer.byteLength(actual.text) <= 18000);
    assert.equal(actual.text, plain.text);
    assert.deepEqual(actual.guided, plain.guided);
    assert.ok(actual.ready.includes(actual.guided.answerBlock) && actual.ready.includes(actual.guided.chartBlock));
    assert.match(actual.ready, /95th percentile, a threshold, not the measured share/);
    assert.equal(actual.ready.match(/75% \(3 of 4\) timed/g)?.length, paths.length);
});

test("a requested model and the slowest typical tool keep their finding through completion", async () => {
    const groups = [{ label: "Oak", calls: 11, succeeded: 8, failed: 3, medianMs: 1000, p95Ms: 5000, typical: "1 s", slowest5Percent: "5 s" },
        { label: "Elm", calls: 6, succeeded: 6, failed: 0, medianMs: 3000, p95Ms: 8000, typical: "3 s", slowest5Percent: "8 s" }];
    for (const [groupBy, asked, words, expected] of [
        ["model", ["breakdown", "failures"], "How did Elm perform?", "When Elm answered: 100% (6 of 6 Work IQ tool calls) succeeded."],
        ["tool", ["timing"], "Which tool typically took longest?", "Elm had the longest typical time at 3 s."],
    ]) {
        const input = calendarWeek("wire_query", { ...later, asked, groupBy }, words);
        const result = await toolResult("wire_query", input, () => ({ groupBy, groups, period: { ...later, timeZone }, totals: { calls: 17, succeeded: 14, failed: 3 } }));
        assert.match(result.guided.reading.rule, /If you chose a reading of words it doesn't name/, "a measure WIRE doesn't name is still said");
        const guard = createCompletionGuard();
        guard.userMessage({ content: words });
        guard.toolResult(JSON.stringify(result.guided), "wire_query");
        guard.assistantMessage(result.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length));
        const close = guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "Oak had the most calls." } });
        assert.equal(close?.modifiedArgs.summary, `Dec 9 to Dec 15: ${expected}`);
        assert.ok(result.textResultForLlm.endsWith(close.modifiedArgs.summary));
    }
});

test("a posted plugin and SDK reading closes on configuration, never on which plugin ran", async () => {
    const finding = "Local settings at call start: Work IQ plugin sample version 1.2.3.";
    const sdk = "Work IQ's SDK version isn't reported.";
    const workIq = { state: "recorded", finding, sdk, line: `${finding} ${sdk}` };
    const response = await toolResult("wire_get_interaction", { workIqAsked: true, sdkAsked: true, pluginAndSdk: true },
        () => ({ workIq, interactionId: "invented", evidenceUrl: "http://wire.invalid/request?record=a" }));
    const guard = createCompletionGuard();
    const close = () => guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "The request used plugin 1.2.3." } });
    guard.userMessage({ content: "What versions can I verify?" });
    guard.toolResult(JSON.stringify(response.guided), "wire_get_interaction");
    guard.assistantMessage(finding);
    assert.equal(close(), undefined, "do not introduce an unposted SDK detail");
    guard.assistantMessage(sdk);
    assert.equal(close()?.modifiedArgs.summary, "Local settings at call start: Work IQ plugin sample version 1.2.3; Work IQ's SDK version isn't reported.");
    guard.userMessage({ content: "How do I change my editor font?" });
    guard.assistantMessage("Open Settings.");
    assert.equal(close(), undefined);
});

test("a settings comparison does not replace the posted conclusion with either snapshot in either completion order", async () => {
    const request = "wire_get_interaction", status = "wire_collection_status";
    const words = "Has the Work IQ plugin version changed since this request?";
    const finding = "Copilot app: the configured Work IQ plugin version was 2.4.1.";
    const card = { interactionId: "invented", evidenceUrl: "http://wire.invalid/request?record=one",
        workIq: { source: "Copilot app", state: "recorded", finding, line: finding } };
    const latest = { workIqLines: "- Copilot app: plugin 2.4.1.\n- Terminal: plugin 3.0.0.", wireUrl: "http://wire.invalid/collection-status" };
    const conclusion = "The two app checks show the same version, not a continuous record.";
    for (const order of [[request, status], [status, request]]) {
        const guard = createCompletionGuard();
        guard.userMessage({ content: words });
        const packets = [];
        for (const name of order) {
            const fields = name === request ? { about: ["workIqPlugin"] } : { asked: ["version"] };
            const input = calendarWeek(name, askedAbout(name, fields), words);
            const packet = await toolResult(name, { ...input, supporting: guard.supporting(name) }, () => name === request ? card : latest);
            guard.toolResult(JSON.stringify(packet.guided), name);
            packets.push(resultData(packet.textResultForLlm));
        }
        guard.assistantMessage(`${conclusion}\n${finding}\n${latest.workIqLines}`);
        for (const summary of [conclusion, "Done."])
            assert.equal(guard.preToolUse({ toolName: "task_complete", toolArgs: { summary } }), undefined);
        for (const sent of packets) {
            assert.equal(sent.closingSentence, undefined);
            assert.equal(sent.opening, undefined);
            assert.match(sent.present, /same source.*between checks/i);
        }
        assert.equal(packets[order.indexOf(request)].workIq.line, finding);
        assert.equal(packets[order.indexOf(status)].workIqLines, latest.workIqLines);
    }
    const single = calendarWeek(request, askedAbout(request, { about: ["workIqPlugin"] }), "Was the same Work IQ plugin configured for every call in the request?");
    assert.equal((await toolResult(request, single, () => card)).guided.closingSentence, finding);
});

test("a settings lookup keeps the failed request that selected it, never the preceding turn's failure", async () => {
    const guard = createCompletionGuard();
    const failure = { interactionId: "old", toolCallId: "call-b", outcome: "failure", started: "Oct 6, 1:04 PM", tool: "read", operation: "/items",
        failure: { message: "Service busy.", requestId: "sample-id" }, httpStatus: 503 };
    const card = { interactionId: "old", request: '"Read the plan" · written by you · model Sample · "Plans" chat', recorded: "Oct 6, 1:03 PM",
        evidenceUrl: "http://wire.invalid/request?record=test", calls: [{ tool: "list", outcome: "success" }, failure] };
    for (const facet of ["workIqPlugin", "unkept"]) {
        const lookup = id => calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction", { interactionId: id, about: [facet] }), guard.words());
        guard.userMessage({ content: "What settings were in place when this call failed?" });
        const selected = id => guard.withFailureContext("wire_get_interaction", lookup(id));
        assert.ok(!selected("old").failureMentioned);
        guard.toolResult(JSON.stringify({ totals: { failed: 1 }, failures: [failure], interactions: [{ interactionId: "old" }] }), "wire_find_failures");
        assert.ok(!selected("another").failureMentioned);
        const result = await toolResult("wire_get_interaction", selected("old"), () => ({ ...card, ...(facet === "workIqPlugin" && {
            workIq: { state: "before-recording", finding: "Version unknown for the Oct 6 call.", line: "Version unknown for the Oct 6 call.\nChecks started later." } }) }));
        const ready = result.textResultForLlm.split(DATA_MARK)[0];
        assert.match(ready, facet === "workIqPlugin" ? /Version unknown for the Oct 6 call/ : /Oct 6.*didn't record/);
        assert.match(ready, /Read the plan.*written by you.*Sample.*Plans.*read.*\/items.*started Oct 6.*503.*Service busy.*sample-id.*Open in WIRE/s);
        assert.doesNotMatch(ready, /failed at 1:04/i);
        assert.doesNotMatch(ready + result.guided.closingSentence, /clock|of 2.*completed/i);
        assert.match(result.guided.closingSentence, /Oct 6/);
        const multi = { ...card, workIq: { finding: "Version unknown.", line: "Version unknown." }, idLines: "- Copilot session ID: sample-session",
            calls: [{ ...failure, toolCallId: "call-a", tool: "unrelated" }, failure] };
        const both = await toolResult("wire_get_interaction", { ...selected("old"), idsAsked: true }, () => multi);
        assert.match(both.guided.failureContext, /read.*\/items/);
        assert.doesNotMatch(both.guided.failureContext, /unrelated/);
        const mixedReply = both.textResultForLlm.split(DATA_MARK)[0];
        assert.match(mixedReply, /sample-session/);
        assert.match(mixedReply, facet === "workIqPlugin" ? /Version unknown/ : /didn't record those settings/);
        assert.match(mixedReply, /Service busy.*sample-id/);
        assert.doesNotMatch(mixedReply, /unrelated/);
        const ambiguous = await toolResult("wire_get_interaction", selected("old"), () => ({ ...multi, calls: [failure, failure] }));
        assert.equal(ambiguous.guided.failureContext, undefined);
        if (facet === "unkept") {
            for (const words of ["Was the clock accurate?", "Were those settings recorded and was the clock accurate?"]) {
                guard.userMessage({ content: words });
                guard.toolResult(JSON.stringify({ totals: { failed: 1 }, failures: [failure] }), "wire_find_failures");
                const checked = await toolResult("wire_get_interaction", selected("old"), () => card);
                assert.match(checked.guided.closingSentence, /clock/i);
                assert.equal(checked.guided.closingSentence.includes("settings"), words.includes("settings"));
                assert.doesNotMatch(checked.guided.answerBlock, /support can|times came from/i);
            }
        }
    }
});

test("a retained bookmark carries only the uniquely selected failed call into its own settings answer", async () => {
    const record = letter => `interaction-bookmark-v2-${letter.repeat(32)}`;
    const guard = createCompletionGuard();
    const failed = { scenarioId: "plan", toolCallId: "selected", tool: "workiq-fetch", outcome: "failure",
        startedAt: "2026-12-11T10:00:00Z", endpoint: { path: "/plans" }, failureReading: { status: 503, message: "Plan busy." } };
    const sibling = { ...failed, toolCallId: "other", tool: "workiq-ask", startedAt: "2026-12-11T11:00:00Z",
        endpoint: { path: "/other" }, failureReading: { status: 403, message: "Denied." } };
    let rows = [failed];
    let reads = 0;
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }),
        now: () => new Date("2026-12-16T03:00:00Z"), fetchImpl: async url => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (!url.endsWith("/api/snapshot")) return Response.json({});
            reads++;
            return Response.json({ revision: 1, scenarios: ["plan", "other"].map((scenarioId, i) => ({
                scenarioId, sourceHost: "copilot-app", interactionBookmark: record(i ? "b" : "a"), earlierBookmarks: i ? [] : [record("c")],
                toolCalls: rows.filter(row => row.scenarioId === scenarioId), userPrompt: { text: "Read the plan" },
            })), analytics: { calls: rows, totals: totals(rows.length, 0) } });
        } });
    const select = async details => {
        const args = { ...later, details };
        const result = await toolResult("wire_find_failures", args, () => source.findFailures(args));
        guard.toolResult(JSON.stringify(result.guided), "wire_find_failures");
    };
    const lookup = async (ref, facet = "unkept") => {
        const name = "wire_get_interaction";
        const input = guard.withFailureContext(name, calendarWeek(name, askedAbout(name, { ...ref, about: [facet] }), guard.words()));
        const before = reads;
        const result = await toolResult(name, input, () => source.getInteraction(input));
        assert.equal(result.resultType, "success");
        assert.equal(reads - before, 1);
        return result;
    };
    guard.userMessage({ content: "What settings were in effect when the call failed?" });
    await select(false);
    assert.equal((await lookup({ record: record("a") })).guided.failureContext, undefined);
    await select(true);
    rows = [failed, sibling, { ...failed, scenarioId: "other" }];
    for (const facet of ["unkept", "workIqPlugin"]) {
        const byId = await lookup({ interactionId: "plan" }, facet);
        const ready = byId.textResultForLlm.split(DATA_MARK)[0];
        assert.match(ready, /Read the plan.*\/plans.*503.*Plan busy.*Open in WIRE/s);
        assert.doesNotMatch(ready, /Denied|\/other|workiq-ask/);
        for (const letter of ["a", "c"]) {
            const byRecord = await lookup({ record: record(letter) }, facet);
            assert.equal(byRecord.textResultForLlm.split(DATA_MARK)[0], ready);
            assert.equal(byRecord.guided.closingSentence, byId.guided.closingSentence);
            assert.deepEqual(byRecord.guided.workIq, byId.guided.workIq);
        }
        assert.equal((await lookup({ record: record("b") }, facet)).guided.failureContext, undefined);
    }
    for (const current of [[sibling], [failed, failed], [{ ...failed, outcome: "success" }, sibling]]) {
        rows = current;
        assert.equal((await lookup({ record: record("a") })).guided.failureContext, undefined);
        const plugin = await lookup({ record: record("a") }, "workIqPlugin");
        assert.equal(plugin.guided.failureContext, undefined);
        assert.equal(plugin.guided.workIq.state, "unknown-time", "a missing, duplicate or no-longer-failed call cannot supply a settings check");
    }
    rows = [failed, sibling];
    await select(true);
    assert.equal((await lookup({ record: record("a") })).guided.failureContext, undefined);
    rows = [failed];
    await select(true);
    guard.userMessage({ content: "What settings did that use?" });
    assert.equal((await lookup({ record: record("a") })).guided.failureContext, undefined);
});

test("prompt authors keep distinct success denominators and distinct links on the same open dates", async () => {
    const input = { a: { label: "Your prompts", days: 30, filters: { promptAuthors: ["user"] } },
        b: { label: "Agent prompts", days: 30, filters: { promptAuthors: ["agent"] } } };
    const { data, chart_spec, semantic_types, answer } = await chartOf("wire_compare", input, () => evidence.compareScopes(input));
    assert.deepEqual(data.values, [{ k: "Your prompts", n: 85.7 }, { k: "Agent prompts", n: 100 }]);
    assert.equal(semantic_types.n, "Percentage");
    assert.match(chart_spec.title, /85\.7% \(6 of 7\).*100% \(1 of 1\)/);
    assert.match(chart_spec.subtitle, /Nov 16 to Dec 15 \(so far\), Los Angeles time/);
    assert.match(answer, /so far|not complete|isn't complete/);
    assert.match(answer, /Your prompts, Nov 16 to Dec 15 in WIRE\].*from=2026-11-16&to=2026-12-15&authors=user/);
    assert.match(answer, /Agent prompts, Nov 16 to Dec 15 in WIRE\].*from=2026-11-16&to=2026-12-15&authors=agent/);
    const measured = await evidence.compareScopes(input);
    const scoped = await toolResult("wire_compare", input, () => measured);
    assert.doesNotMatch(scoped.guided.nextBlock ?? "", /my Work IQ problems|What failed in Work IQ/);
    const empty = await toolResult("wire_compare", input, () => ({ ...measured,
        a: { ...measured.a, totals: { calls: 0, succeeded: 0, failed: 0 } } }));
    assert.match(empty.textResultForLlm, /no Work IQ tool calls for Your prompts/);
    assert.doesNotMatch(empty.textResultForLlm, /give the observed percentage-point difference|0 of 0|percentage points (higher|lower)|difference in percentage points/i);
    const counts = JSON.parse(empty.guided.chartBlock.split("\n")[1]);
    assert.equal(counts.semantic_types.n, "Count");
    assert.deepEqual(counts.data.values.map(row => row.n), [0, 1]);
    assert.match(answer, /14.3 percentage points higher/);
});

test("source coverage reconciles the previous groups against one dated call population through Analyze or Compare", async () => {
    const history = ["app", "cli-windows", "cli-wsl"];
    const dates = { from: "2026-11-16", to: "2026-12-15" };
    const scope = origins => ({ ...dates, filters: { origins } });
    const sides = { a: { ...scope(["app"]), label: "App" }, b: { ...scope(history.slice(1)), label: "Terminal" } };
    const rows = Array.from({ length: 12 }, (_, i) => ({ ...calls[0], scenarioId: `s${i}`, toolCallId: `c${i}`,
        sourceId: "github-copilot", sourceOrigin: i < 7 ? "app" : i < 10 ? "cli-windows" : "cli-wsl", outcome: i ? "success" : "failure" }));
    const reads = [];
    let extra = 0, hide = false;
    const ref = `card-${"d".repeat(32)}`;
    const source = createWireEvidence({
        findWire: async () => ({ origin: "http://wire.invalid" }),
        timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T03:00:00Z"),
        hiddenCards: () => ({ refs: new Set(hide ? [ref] : []), unknown: false }),
        fetchImpl: async (url, { body }) => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (url.endsWith("/api/session/release")) return Response.json({});
            assert.ok(url.endsWith("/api/snapshot"));
            const { filters } = JSON.parse(body);
            reads.push(filters);
            const selected = rows.filter(row => !filters.origins || filters.origins.includes(row.sourceOrigin));
            return Response.json({ revision: 1, scenarios: [{ scenarioId: "s0", cardVisibilityRef: ref }, { scenarioId: "s1", sourceHost: "copilot-app" }],
                analytics: { calls: selected, historyNote: { text: filters.origins
                    ? `${filters.origins.includes("app") ? 2 : 3} of 5 chats were only partly read.` : "Some chats were only partly read." },
                totals: totals(selected.length + extra, selected.filter(row => row.outcome === "success").length) } });
        },
    });

    const guard = createCompletionGuard();
    guard.userMessage({ content: "Compare call outcomes across two histories." });
    const comparison = await toolResult("wire_compare", sides, () => source.compareScopes(sides));
    const lead = comparison.guided.answerBlock.split("\n")[0];
    assert.match(lead, /Terminal.*App.*14\.3 percentage points higher.*Nov 16 to Dec 15 \(so far\).*Los Angeles/);
    assert.doesNotMatch(lead, /http/);
    assert.equal(comparison.guided.answerBlock.match(/percentage points higher/g).length, 1);
    assert.match(comparison.textResultForLlm.split(DATA_MARK)[0], /App: 2 of 5 chats.*Terminal: 3 of 5 chats/s);
    guard.toolResult(JSON.stringify(comparison.guided), "wire_compare");
    guard.userMessage({ content: "", isAutopilotContinuation: true });
    const question = "Do both groups cover every call?";
    guard.userMessage({ content: question, transformedContent: `<cross_session_message>example</cross_session_message>\n${question}` });
    const resolve = (name, params) => guard.withSourceCoverage(name, calendarWeek(name, askedAbout(name, params), guard.words(), source));
    const read = async (name, params, expected = dates) => {
        const input = resolve(name, params);
        reads.length = 0;
        const result = await toolResult(name, input, () => name === "wire_query" ? source.query(input) : source.compareScopes(input));
        assert.equal(result.resultType, "success");
        assert.deepEqual(reads, [{ scope: "all", ...expected }]);
        assert.ok(result.textResultForLlm.includes(result.guided.answerBlock));
        assert.ok(result.textResultForLlm.endsWith(result.guided.closingSentence));
        assert.doesNotMatch(result.textResultForLlm, /success rate|succeeded|percentage points|no change/i);
        if (!hide && !extra) assert.match(result.textResultForLlm.split(DATA_MARK)[0], /only partly read/);
        guard.toolResult(JSON.stringify(result.guided), name);
        return result.guided;
    };
    const union = { a: dates, b: scope(history) };
    const joined = await read("wire_compare", union);
    assert.match(joined.closingSentence, /100% \(12 of 12.*recorded.*Nov 16 to Dec 15 \(so far\)/);
    assert.equal((await read("wire_query", { ...dates, groupBy: "tool" })).chartBlock, joined.chartBlock);
    assert.deepEqual(JSON.parse(joined.chartBlock.split("\n")[1]).data.values.map(row => row.n), [7, 3, 2]);
    rows[0].sourceOrigin = null;
    delete rows[1].sourceOrigin; // Older retained app record, with a known host.
    const partial = await read("wire_query", { ...dates, groupBy: "service", limit: 1 });
    assert.match(partial.closingSentence, /91\.7% \(11 of 12/);
    assert.match(partial.answerBlock, /unknown.*8\.3% \(1 of 12\)/i);
    assert.deepEqual(JSON.parse(partial.chartBlock.split("\n")[1]).data.values.map(row => row.n), [6, 3, 2, 1]);
    hide = true;
    const visible = await read("wire_compare", { a: union.b, b: union.a });
    assert.match(visible.answerBlock, /100% \(11 of 11\).*visible/);
    assert.doesNotMatch(visible.chartBlock + visible.answerBlock, /unknown|of 12/i);
    hide = false;
    const weekly = calendarWeek("wire_trends", { ...dates, bucket: "week", splitBy: "source", splitMeasure: "calls" }, "And by week?");
    const trend = await chartOf("wire_trends", weekly, () => source.trends(weekly));
    assert.deepEqual(trend.data.values.filter(row => row.n).map(row => [row.s, row.n]),
        [["Copilot app", 6], ["Copilot CLI on Windows", 3], ["Copilot CLI in WSL", 2], ["Unknown history", 1]]);
    extra = 1;
    const incomplete = await read("wire_compare", union);
    assert.match(incomplete.answerBlock, /can't confirm/i);
    assert.ok(!incomplete.chartBlock);
    for (const input of [scope(["app"]), { ...dates, from: "2026-12-01" }, { ...dates, layer: "reported-api" },
        { ...dates, bucket: "day" }, { ...dates, filters: { tools: ["workiq-fetch"] } }])
        assert.deepEqual(resolve("wire_query", input), calendarWeek("wire_query", input, question, source));
    guard.userMessage({ content: "Compare success rates instead." });
    assert.deepEqual(resolve("wire_compare", union), { ...union, successRateAsked: true }, "use the requested rates without carrying over source coverage");
    const subset = { ...sides, b: scope(["cli-windows"]) };
    const comparison2 = await source.compareScopes(subset);
    guard.toolResult(JSON.stringify(comparison2), "wire_compare");
    guard.userMessage({ content: "Do those histories account for all calls?" });
    extra = 0;
    const remainder = await read("wire_query", dates);
    assert.match(remainder.answerBlock, /75% \(9 of 12\).*WSL.*16\.7% \(2 of 12\).*Unknown history.*8\.3% \(1 of 12\)/s);

    for (const [content, from] of [
        ["Can a single tool account for every call?", dates.from],
        ["Do both services cover all calls?", dates.from],
        ["Does one tool cover all calls for the past 27 days?", "2026-11-19"],
    ]) {
        guard.toolResult(JSON.stringify(comparison.guided), "wire_compare");
        guard.userMessage({ content });
        const input = resolve("wire_query", { ...dates, groupBy: "tool" });
        assert.equal(input.sourceCoverage, undefined, content);
        reads.length = 0;
        const result = await source.query(input);
        assert.equal(result.groupBy, "tool");
        assert.deepEqual(reads, [{ scope: "all", from, to: dates.to }]);
    }
    guard.toolResult(JSON.stringify(comparison.guided), "wire_compare");
    guard.userMessage({ content: "Do those groups cover every call over the last 28 days?" });
    const changed = { ...dates, from: "2026-11-18" };
    for (const answer of [await read("wire_compare", union, changed), await read("wire_query", dates, changed)]) {
        assert.match(answer.closingSentence, /91\.7% \(11 of 12\).*Nov 18 to Dec 15 \(so far\)/);
        assert.deepEqual(JSON.parse(answer.chartBlock.split("\n")[1]).data.values.map(row => row.n), [6, 3, 2, 1]);
    }
    const distinct = { ...union, b: { ...union.b, ...changed } };
    assert.deepEqual(resolve("wire_compare", distinct), distinct);
    guard.toolResult(JSON.stringify(comparison.guided), "wire_compare");
    guard.userMessage({ content: "Do these sources cover every call in the last 7 days or the past 21 days?" });
    reads.length = 0;
    const unclear = await source.compareScopes(resolve("wire_compare", union));
    assert.equal(unclear.responseType, "clarification");
    assert.deepEqual(reads, []);
});

test("ready comparisons keep each side's unread-chat scope and give shared advice once", async () => {
    const link = "[See affected chats](http://wire.invalid/collection-status?setting=issues)";
    const left = `2 of 5 chats were partly read. ${link}`, right = `3 of 5 chats were partly read. ${link}`;
    const side = (label, unreadChats) => ({ label, period: { ...later, timeZone }, totals: { calls: 10, succeeded: 8, failed: 2 }, unreadChats });
    const ready = async (a, b) => {
        const result = await toolResult("wire_compare", {}, () => ({ a: side("Desk", a), b: side("Shell", b) }));
        const text = result.textResultForLlm.split(DATA_MARK)[0];
        assert.equal(text.split(link).length, 2);
        return text;
    };
    assert.match(await ready(left, right), /Desk: 2 of 5.*Shell: 3 of 5/s);
    assert.match(await ready(null, left), /Shell: 2 of 5/);
    assert.match(await ready(left, null), /Desk: 2 of 5/);
    assert.match(await ready(left, left), /Desk and Shell.*each.*2 of 5/i);
    const unnamed = await toolResult("wire_compare", {}, () => ({
        a: { ...side(null, left), filters: { origins: ["app"] } },
        b: { ...side(null, right), filters: { origins: ["cli-windows"] } },
    }));
    assert.match(unnamed.textResultForLlm.split(DATA_MARK)[0], /Copilot app: 2 of 5.*Copilot CLI on Windows: 3 of 5/s);
    assert.doesNotMatch(unnamed.textResultForLlm.split(DATA_MARK)[0], /side [ab]\b|origins cli-windows/i);
    const duplicate = await toolResult("wire_compare", {}, () => ({
        a: { ...side("Desktop", left), filters: { origins: ["app"] } },
        b: { ...side("Desktop", right), filters: { origins: ["cli-windows"] } },
    }));
    assert.match(duplicate.textResultForLlm.split(DATA_MARK)[0], /Desktop \(Copilot app\): 2 of 5.*Desktop \(Copilot CLI on Windows\): 3 of 5/s);
    assert.deepEqual([...new Set(JSON.parse(duplicate.guided.chartBlock.split("\n")[1]).data.values.map(row => row.k))],
        ["Desktop (Copilot app)", "Desktop (Copilot CLI on Windows)"]);
    const combined = await toolResult("wire_compare_periods", {}, () => ({ baseline: { ...baseline, totals: side().totals },
        later: { ...later, totals: side().totals }, timeZone, unreadChats: left }));
    assert.equal(combined.textResultForLlm.split(DATA_MARK)[0].split(left).length, 2);
});

test("later calls and later completions both use all interactions with a problem", async () => {
    const input = calendarWeek("wire_eval_patterns", { days: 30 }, "Was the same call tried again over the last 30 days?");
    const { data, chart_spec, semantic_types } = await chartOf("wire_eval_patterns", input, () => evidence.evalPatterns(input));
    assert.deepEqual(data.values.map(row => row.n), [66.7, 33.3]);
    assert.equal(semantic_types.n, "Percentage");
    assert.match(chart_spec.title, /66\.7% \(2 of 3\).*33\.3% \(1 of 3\)/);
    assert.match(chart_spec.subtitle, /percentage of interactions.*problem.*Nov 16 to Dec 15 \(so far\), Los Angeles time/i);
});

test("a human follow-up leads its chart and links the failures even when only the tool repeated", async () => {
    for (const asked of [["followUp", "retry"], ["requests", "followUp"]]) {
        const input = calendarWeek("wire_eval_patterns", { days: 30, kind: "failed", asked }, "What happened next?");
        const answer = await toolResult("wire_eval_patterns", input, () => evidence.evalPatterns(input));
        const sent = resultData(answer.textResultForLlm);
        for (const line of [sent.opening, sent.closingSentence]) {
            assert.match(line, /^You wrote again.*0% \(0 of 3 interactions\).*same request.*can't tell.*repeated or reworded.*separate request/i);
        }
        assert.match(sent.opening, /Nov 16 to Dec 15/);
        const chart = JSON.parse(sent.chartBlock.split("\n")[1]);
        assert.match(chart.chart_spec.title, /^You wrote again in the same request: 0% \(0 of 3 interactions with a failed call\)$/);
        assert.deepEqual(chart.data.values[0], { k: "You wrote again in the same request", n: 0 });
        assert.ok(chart.data.values.some(row => row.k.includes("same tool") && row.n > 0));
        assert.equal(new URL(sent.wireView, "http://wire.invalid").searchParams.get("result"), "failure");
        assert.equal(sent.wireLink, `[View the underlying failed calls from Nov 16 to Dec 15 in WIRE](http://wire.invalid${sent.wireView})`);
        assert.equal(sent.saveOffer, undefined);
        assert.equal(sent.byKind, undefined);
        assert.equal(sent.kindLines, undefined);
        assert.match(sent.ranking, /No confirmed follow-up/);
    }
    const input = { days: 30, qualityAsked: true };
    const { guided } = await toolResult("wire_eval_patterns", input, () => evidence.evalPatterns(input));
    assert.match(guided.opening, /Partial results: 0% \(0 of 5 calls\).*Connection failures without a response: 0% \(0 of 5 calls\)/);
    assert.equal(guided.closingSentence, "WIRE can't judge whether an answer was right.");
});

test("the call sequence and ending keep a connection failure separate from a recorded delivery error", async () => {
    const card = { runLines: "- How it ended: Finished", calls: [
        { tool: "read", outcome: "success" }, { tool: "list", outcome: "transport" },
        { tool: "fetch", outcome: "failure", failure: { message: "Not delivered: HTTP 404." } },
        { tool: "query", outcome: "partial" }, { tool: "lookup", outcome: "unknown" },
    ] };
    const ready = async topic => (await toolResult("wire_get_interaction", { [topic]: true }, () => card)).textResultForLlm.split(DATA_MARK)[0];
    const sequence = await ready("reasoningAsked");
    assert.match(sequence, /list .*Tool connection failed.*fetch .*failed.*query .*partly completed.*lookup .*no result recorded/s);
    const ending = await ready("endingAsked");
    assert.match(ending, /20% \(1 of 5\) completed; 20% \(1 of 5\) failed; 20% \(1 of 5\) partly completed; 20% \(1 of 5\) received no response because the connection failed; 20% \(1 of 5\) with no result recorded/);
    for (const reply of [sequence, ending]) {
        assert.ok(reply.includes('"Not delivered: HTTP 404."'));
        assert.equal(reply.match(/not delivered/gi)?.length, 1);
    }
});

test("a delivery error is a recorded failure, distinct from a partial result or a connection without a response", async () => {
    const rows = ["failure", "transport", "partial", "success"].map((outcome, i) => ({
        ...calls[i], outcome, ...(outcome === "failure" && { failureReading: { codes: ["DeliveryError"], message: "Request failed: HTTP 404 Not Found." } }),
    }));
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid:4321" }),
        now: () => new Date("2026-12-16T03:00:00Z"), timeContext: () => ({ timeZone, locale: "en-US" }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot")
            ? { revision: 1, scenarios: rows.map(({ scenarioId, toolCallId, outcome }) => ({ scenarioId,
                toolCalls: [{ toolCallId }], ...(outcome === "failure" && { failureFacts: { failures: [{ toolCallIds: [toolCallId], kind: "delivery" }] } }) })),
                analytics: { calls: rows } } : {}) });
    const input = calendarWeek("wire_eval_patterns", { ...later, asked: ["quality"] }, "How good were the answers?");
    const read = async () => toolResult("wire_eval_patterns", input, () => source.evalPatterns(input));
    const sent = resultData((await read()).textResultForLlm);
    assert.match(sent.opening, /^WIRE can't judge.*Partial results: 25% \(1 of 4 calls\).*Connection failures without a response: 25% \(1 of 4 calls\).*Recorded failures: 25% \(1 of 4 calls\)/);
    assert.equal(sent.closingSentence, "WIRE can't judge whether an answer was right.");
    const bars = JSON.parse(sent.chartBlock.split("\n")[1]).data.values;
    assert.deepEqual(bars.map(row => row.k).sort(), ["Connection failed", "Not delivered", "Partly completed"]);
    assert.equal(sent.wireLink, `[View all calls checked from Dec 9 to Dec 15 in WIRE](http://wire.invalid:4321${sent.wireView})`);
    assert.doesNotMatch(sent.wireView, /result=/);
    const full = await source.evalPatterns(later);
    assert.match(JSON.stringify(full.patterns), /HTTP 404 Not Found/);
    rows.splice(1, 2);
    const { guided } = await read();
    assert.match(guided.opening, /Partial results: 0% \(0 of 2 calls\).*Connection failures without a response: 0% \(0 of 2 calls\).*Recorded failures: 50% \(1 of 2 calls\)/);
    assert.doesNotMatch(guided.opening, /undelivered/);
});

test("each failed call has its own next outcome within the visible period, even when a request or operation repeats", async () => {
    // Declared as a rates question, so these single-call cases check the measure itself; one call asked about in words is the incident test below.
    const input = calendarWeek("wire_eval_patterns", { days: 30, asked: ["calls", "rates"] }, "Which failed calls were repeated, and did the next matching call complete?");
    const row = (id, minute, outcome, path = "/items", extra = {}) => ({ scenarioId: "a", sourceSessionId: "one", toolCallId: id,
        tool: "workiq-fetch", endpoint: { path }, startedAt: minute == null ? null : `2026-12-11T10:0${minute}:00Z`, outcome, ...extra });
    const first = row("x", 1, "failure"), second = row("y", 2, "failure"), done = row("z", 3, "success");
    const read = async (rows, options = input) => {
        const records = [...Map.groupBy(rows, call => call.scenarioId)].map(([scenarioId, group]) => ({
            scenarioId, sourceSessionId: group[0].sourceSessionId,
            cardVisibilityRef: `card-${scenarioId.repeat(32)}`,
            toolCalls: group.map(call => ({ toolCallId: call.toolCallId })),
            failureFacts: { failures: [{ tool: "workiq-fetch", operation: "/items", toolCallIds: ["x", "y"],
                kind: "service", laterInChat: { calls: 9, completed: 8, repeats: 1 } }] },
        }));
        const source = createWireEvidence({
            findWire: async () => ({ origin: "http://wire.invalid" }),
            now: () => new Date("2026-12-16T03:00:00Z"), timeContext: () => ({ timeZone, locale: "en-US" }),
            hiddenCards: () => ({ refs: new Set([`card-${"c".repeat(32)}`]), unknown: false }),
            fetchImpl: async (url, { body }) => {
                if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
                if (url.endsWith("/api/session/release")) return Response.json({});
                assert.ok(url.endsWith("/api/snapshot"));
                const { filters } = JSON.parse(body);
                assert.deepEqual([filters.from, filters.to], ["2026-11-16", "2026-12-15"]);
                return Response.json({ revision: 1, scenarios: records, analytics: { calls: rows } });
            },
        });
        const result = await toolResult("wire_eval_patterns", options, () => source.evalPatterns(options));
        assert.equal(result.resultType, "success");
        if (result.guided?.afterFailedCalls || result.guided?.retrySummary) {
            const { opening, chartBlock, retryLines, closingSentence } = result.guided;
            const [ready] = result.textResultForLlm.split(DATA_MARK);
            assert.ok(ready.startsWith(ANSWER_LEAD), "a measured follow-up is a ready answer, not case discovery");
            assert.ok(ready.includes([opening, chartBlock, retryLines].filter(Boolean).join("\n\n")));
            assert.ok(result.textResultForLlm.endsWith(closingSentence));
            return { ...resultData(result.textResultForLlm), opening, chartBlock, retryLines, closingSentence };
        }
        return resultData(result.textResultForLlm);
    };
    const shared = [row("y", 2, "failure", "/other"), done, first];
    const separate = await read(shared);
    const chart = answer => JSON.parse(answer.chartBlock.split("\n")[1]);
    const byRequest = await read(shared, calendarWeek("wire_eval_patterns", { days: 30 }, "Of requests with a failed call, how many had the same call tried again?"));
    const byCall = await read(shared, calendarWeek("wire_eval_patterns", { days: 30 }, "Of failed calls within these requests, how many were called again?"));
    assert.match(byRequest.opening, /^The same tool and operation were called again in 100% \(1 of 1 interaction\) with a failed call.* Nov 16 to Dec 15 \(so far\), Los Angeles time\.$/, "the finding leads its dates");
    assert.match(byRequest.closingSentence, /100% \(1 of 1 interaction\)/);
    assert.deepEqual(chart(byRequest).data.values.map(item => item.n), [100, 100]);
    assert.match(chart(byRequest).field_display_names.n, /interactions with a failed call/);
    assert.match(byCall.opening, /^50% \(1 of 2 failed calls\) had a later match[^\n]*\. Nov 16 to Dec 15 \(so far\), Los Angeles time/, "the finding leads its dates");
    assert.equal(byCall.retryLines, undefined);
    assert.equal(byRequest.retryLines, undefined);
    assert.equal(byCall.chartBlock, separate.chartBlock);
    const ambiguous = await read(shared, calendarWeek("wire_eval_patterns", { days: 30 }, "For failed requests and calls, how often were they retried?"));
    assert.equal(ambiguous.responseType, "clarification");
    assert.match(ambiguous.opening, /each failed call.*each request/i);
    assert.ok(!ambiguous.chartBlock && !ambiguous.closingSentence);
    assert.deepEqual(chart(separate).data.values.map(item => item.n), [50, 50]);
    assert.match(separate.opening, /50% \(1 of 2 failed calls\).*50% \(1 of 2\).*first matching call.*100% \(1 of 1\).*known/is);
    assert.match(separate.closingSentence, /50% \(1 of 2 failed calls\).*50% \(1 of 2\)/);
    const request = await read(shared, calendarWeek("wire_eval_patterns", { days: 30 }, "Which failures did I follow up on?"));
    assert.equal(request.afterProblems.sameCallCompletedLater, "100% (1 of 1 interaction)");
    const repeated = await read([done, second, first]);
    assert.match(repeated.opening.split("\n")[0], /later match.*100% \(2 of 2\).*completed/i);
    assert.match(repeated.opening, /100% \(2 of 2 failed calls\).*100% \(2 of 2\).*first matching call.*50% \(1 of 2\).*known/is);
    assert.match(repeated.closingSentence, /100% \(2 of 2 failed calls\).*first later match completed in 50% \(1 of 2\)/i);
    assert.deepEqual(chart(repeated).data.values.map(item => item.n), [100, 100]);
    assert.match(chart(repeated).chart_spec.subtitle, /all failed calls.*same chat.*Nov 16 to Dec 15 \(so far\)/i);
    assert.doesNotMatch(chart(repeated).chart_spec.subtitle, /visible starts|incomplete evidence|unknown|missing/i);
    assert.match(repeated.retryLines, /\/items.*100% \(2 of 2 failed calls\)/s);
    const rows = [first, second, row("m", 3, "failure", "/calendars"), row("z", 4, "success"),
        row("x", 5, "failure", "/folders", { scenarioId: "b" }), row("y", 6, "failure", "/groups", { scenarioId: "b" })];
    const five = await read(rows);
    assert.match(five.opening, /^40% \(2 of 5 failed calls\).*\. Nov 16 to Dec 15 \(so far\), Los Angeles time/);
    assert.match(five.opening, /isn't necessarily the next thing.*deliberate/i);
    assert.doesNotMatch(five.opening + five.retryLines, /attempt worked|came next|retry succeeded/i);
    assert.match(five.closingSentence, /40% \(2 of 5 failed calls\).*40% \(2 of 5\).*50% \(1 of 2\)/);
    assert.match(five.opening, /first matching call.*50% \(1 of 2\) completed.*known/i);
    assert.doesNotMatch(five.chartBlock, /first|50%|20%/i);
    assert.deepEqual(chart(five).data.values.map(row => row.n), [40, 40]);
    const twoRequests = await read(rows, calendarWeek("wire_eval_patterns", { days: 30 }, "Of the requests with a failed call, how many had the same operation called again?"));
    assert.match(twoRequests.closingSentence, /50% \(1 of 2 interactions\)/);
    assert.deepEqual(chart(twoRequests).data.values.map(item => item.n), [50, 50]);
    const none = await read([first, row("x", 4, "success", "/items", { scenarioId: "b", sourceSessionId: "two" }),
        row("x", 2, "success", "/items", { scenarioId: "c" })]);
    assert.equal(none.afterFailedCalls.repeated, 0, "neither hidden rows nor a different chat can supply the next call");
    assert.equal(none.hidden.some, true);
    const tied = await read([first, second, row("z", 2, "success")]);
    assert.equal(tied.afterFailedCalls.firstCompleted, 0);
    assert.equal(tied.afterFailedCalls.firstFailed, 0);
    assert.match(tied.opening, /unknown:.*first outcome for 100% \(1 of 1\)/i);
    for (const uncertain of [row("u", null, "success"), row("u", 2, "success", null), row("u", 1, "success")]) {
        const mixed = await read([first, uncertain, done]);
        assert.match(mixed.opening, /100% \(1 of 1 failed call\).*unknown:.*first outcome for 100% \(1 of 1\)/is);
        assert.doesNotMatch(mixed.chartBlock, /First later match completed/);
        const only = await read([first, uncertain]);
        assert.match(only.closingSentence, /couldn't tell/);
        assert.match(only.opening, /^WIRE couldn't tell whether any failed call had a later match\. Nov 16 to Dec 15 \(so far\), Los Angeles time/);
        const guard = createCompletionGuard();
        guard.userMessage({ content: "How often were failed calls tried again?" });
        guard.toolResult(JSON.stringify(only), "wire_eval_patterns");
        guard.assistantMessage(only.opening);
        assert.equal(guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "Neither failed call was retried." } })?.modifiedArgs.summary, only.closingSentence,
            "an unsupported closing still gives way to the finding the reply posted");
        assert.ok(!only.chartBlock);
        assert.doesNotMatch(only.retryLines, /0% \(0 of 1 failed call\)/);
    }
    const batch = await read([first, row("x", 2, "success", null, { scenarioId: "b", targets: [{ path: "/items" }] })]);
    assert.equal(batch.afterFailedCalls.firstCompleted, 1);
    assert.match(batch.opening, /doesn't prove.*item succeeded/);
    const missingStatus = await read([first, row("u", 2, "unknown"), done]);
    assert.match(missingStatus.closingSentence, /first later match's outcome is unknown/i);
    assert.equal(missingStatus.afterFailedCalls.completed, 1);
    const noStatus = await read([first, row("u", 2, "unknown")]);
    assert.doesNotMatch(noStatus.closingSentence, /0% \(0 of 1\).*completed/);
    assert.match(noStatus.opening, /no later completion was confirmed.*unknown:.*later completion for 100% \(1 of 1\)/is);
    assert.doesNotMatch(noStatus.retryLines, /0% \(0 of 1 failed call\).*completion/);
    const historical = await read([first]);
    assert.equal(historical.afterFailedCalls.repeated, 0, "all-retained group totals don't add matches outside this read");
    assert.doesNotMatch(historical.retryLines, /later call completed/);
    const partial = await read([row("x", 1, "failure", null), row("u", 2, "failure", "/other"), row("v", 3, "success", "/other")]);
    assert.match(partial.closingSentence, /at least 50% \(1 of 2 failed calls\).*at least 50% \(1 of 2\)/i);
    assert.deepEqual(chart(partial).data.values.map(item => item.n), [50, 50]);
    assert.match(chart(partial).chart_spec.subtitle, /operation.*missing.*50% \(1 of 2\)/i);
    assert.doesNotMatch(partial.chartBlock, /visible starts|incomplete evidence/i);
    const incomplete = [row("x", 1, "failure", null), row("u", 2, "failure", "/other", { scenarioId: "b" }), row("v", 3, "success", "/other", { scenarioId: "b" })];
    for (const withRetry of [false, true]) {
        const words = `Which failures did I follow up on${withRetry ? ", and how often did the same call run again" : ""}?`;
        const follow = await read(incomplete, calendarWeek("wire_eval_patterns", { days: 30, asked: withRetry ? ["followUp", "retry"] : ["followUp"] }, words));
        assert.match(follow.repeatLimit, /missing the operation name/);
        const plot = chart(follow);
        assert.deepEqual(plot.data.values.map(item => item.n), [0, 50, 50]);
        assert.doesNotMatch(follow.chartBlock, /next request/i, "without prompt timestamps the next-request share is unknown, not zero");
        assert.equal(plot.chart_spec.subtitle.includes(follow.repeatLimit), withRetry);
        assert.equal(follow.opening.includes(follow.repeatLimit), !withRetry);
        assert.match(follow.opening, /^You wrote again in 0% \(0 of 2 interactions\)/);
        if (withRetry) {
            assert.match(follow.chart, /subtitle.*repeatLimit.*once|subtitle.*repeatLimit.*don't repeat/i);
            assert.equal(follow.confirmedAfter.sameCallLater, "50% (1 of 2 interactions)");
            const noMatch = await read(incomplete.slice(0, 2), calendarWeek("wire_eval_patterns", { days: 30, asked: ["followUp", "retry"] }, words));
            assert.ok(!noMatch.chartBlock);
            assert.match(noMatch.opening, /can't tell whether the same operation ran again/);
            assert.doesNotMatch(noMatch.chart ?? "", /subtitle.*repeatLimit/);
        } else assert.doesNotMatch(follow.chart, /subtitle.*repeatLimit/);
    }
    const timedGap = await read([row("x", null, "failure"), row("u", 2, "failure", "/other"), row("v", 3, "success", "/other")]);
    assert.doesNotMatch(chart(timedGap).chart_spec.subtitle, /operation.*missing/i);
    assert.match(chart(timedGap).chart_spec.subtitle, /unknown.*50% \(1 of 2\)/i);
    assert.match(partial.opening, /unknown:.*later match for 50% \(1 of 2\).*later completion for 50% \(1 of 2\)/i);
    const noChat = await read([row("x", 1, "failure", "/items", { sourceSessionId: null })]);
    assert.match(noChat.closingSentence, /couldn't tell/);
    const last = await read([first, second]);
    assert.match(last.opening, /50% \(1 of 2 failed calls\).*0% \(0 of 2\).*first matching call.*0% \(0 of 1\).*known/is);
    const requestOnly = await read(shared, calendarWeek("wire_eval_patterns", { days: 30 }, "Which failed requests were tried again?"));
    assert.equal(requestOnly.afterProblems.sameCallLater, "100% (1 of 1 interaction)");
});

test("later-call frequency shows the measures and underlying failures; diagnosis keeps the records", async () => {
    const reason = "The equipment register is rebuilding. The service cannot read the current record until indexing completes.";
    const bookmark = `interaction-bookmark-v2-${"b".repeat(32)}`;
    const rows = ["failure", "failure", "success", "failure"].map((outcome, i) => ({
        scenarioId: "desk", sourceSessionId: "warehouse", sourceOrigin: "app", toolCallId: `id${i}`,
        tool: "workiq-fetch", endpoint: i === 3 ? null : { path: "/register" }, outcome,
        startedAt: `2026-12-11T10:0${i}:00Z`, promptAuthor: "user",
        ...(outcome === "failure" && { failureReading: { status: 503, codes: ["RegistryBusy"], message: reason,
            requestId: `00000000-0000-4000-8000-00000000000${i}` } }),
    }));
    const record = { scenarioId: "desk", sourceSessionId: "warehouse", sourceSessionName: "Equipment checks", interactionBookmark: bookmark,
        userPrompt: { text: "Look up the conveyor inventory.", provenance: "human-authored" },
        toolCalls: rows.map(({ toolCallId }) => ({ toolCallId })) };
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }),
        timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T03:00:00Z"),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) }
            : url.endsWith("/api/snapshot") ? { revision: 1, scenarios: [record], analytics: { calls: rows } } : {}) });
    const read = async words => {
        const input = calendarWeek("wire_eval_patterns", { ...later, tool: "workiq-fetch" }, words, source);
        const result = await toolResult("wire_eval_patterns", input, () => source.evalPatterns(input));
        assert.equal(result.resultType, "success");
        return result.textResultForLlm;
    };
    const ask = "How often were failed calls repeated?";
    const full = await read(ask);
    const summary = full.split(DATA_MARK)[0].slice(ANSWER_LEAD.length);
    assert.match(summary, /^\s*At least 66\.7% \(2 of 3 failed calls\).*Dec 9 to Dec 15 \(so far\), Los Angeles time, workiq-fetch only\./);
    assert.match(summary, /at least 66\.7% \(2 of 3\) a later match completed/i);
    assert.match(summary, /first.*50% \(1 of 2\).*known/i);
    assert.match(summary, /unknown.*33\.3% \(1 of 3\)/i);
    assert.match(summary, /underlying failed calls.*http:\/\/wire\.invalid\/analyze\?from=2026-12-09&to=2026-12-15&tool=workiq-fetch&result=failure/);
    assert.doesNotMatch(full, /RegistryBusy|conveyor inventory|Equipment checks|Work IQ request ID|00000000-0000|Recorded:|read details for the selected/);
    assert.deepEqual(JSON.parse(summary.split("```chart\n")[1].split("\n```")[0]).data.values.map(row => row.n), [66.7, 66.7]);
    assert.match(summary, /had a later match.*same tool and operation/i);
    assert.doesNotMatch(summary, /were tried again|successful retr/i);
    assert.match(full.slice(full.lastIndexOf(DATA_MARK)), /first later match completed in 50% \(1 of 2\).*known first outcome/i);
    assert.equal(resultData(full).afterFailedCalls.each, undefined, "a frequency answer isn't an incident list");
    // Several failed calls and no request for their records: the short answer, whatever the words point at.
    assert.match((await read("Was this failed call tried again?")).split(DATA_MARK)[0], /had a later match.*underlying failed calls/s);
    for (const words of [`${ask} Include the error codes and request IDs.`, "Which failed calls were repeated?", "List the failures that were retried.", "Show me each retried failure with its error."]) {
        const ready = (await read(words)).split(DATA_MARK)[0];
        assert.match(ready, /workiq-fetch.*\/register.*HTTP 503/s);
        assert.ok(ready.includes(reason) && ready.includes("RegistryBusy") && ready.includes("00000000-0000-4000-8000-000000000001"));
        assert.equal(ready.split(bookmark).length - 1, 2, "each failure group keeps its own link to the request");
        assert.equal(ready.split("Look up the conveyor inventory.").length - 1, 1, "and the request itself is described once");
        assert.match(ready, /```chart.*100% \(2 of 2 failed calls\).*first later match completed in 50% \(1 of 2 known outcomes\)/s);
        assert.match(ready, /can't tell whether there was a later match/i);
        assert.doesNotMatch(ready, /[01] of 1 failed call\b/);
    }
    rows[1].failureReading.status = 502;
    const mixed = (await read(`${ask} Show the errors for each call.`)).split(DATA_MARK)[0];
    assert.match(mixed, /HTTP 503.*First match: failed \(path and order unknown\); a later match completed\./is);
    assert.match(mixed, /HTTP 502.*First match: completed \(path and order unknown\)/is);
    rows.splice(1, 1);
    rows.pop();
    const question = "Was the failed workiq-fetch call tried again? Give the reason and support ID.";
    const incident = (await read(question)).split(DATA_MARK)[0];
    assert.match(incident, /\n\*\*First match: completed \(path and order unknown\)\.\*\*.*What failed:\*\* workiq-fetch.*\/register.*HTTP 503.*The equipment register/is);
    assert.ok(incident.includes("RegistryBusy") && incident.includes("00000000-0000-4000-8000-000000000000"));
    assert.match(incident, /Something may already have been sent or changed\..*conveyor inventory.*Open in WIRE/si);
    assert.doesNotMatch(incident, /```chart|%|1 of 1|was retried|Next step:|check its result|Before asking again/i);
    assert.equal(incident.split(bookmark).length, 2);
    for (const measure of ["Show the rates.", "Draw a chart."]) {
        const measured = (await read(`${question} ${measure}`)).split(DATA_MARK)[0];
        assert.match(measured, /100% \(1 of 1 failed call\).*```chart.*RegistryBusy/s);
    }
    rows[1].outcome = "unknown";
    assert.match((await read(question)).split(DATA_MARK)[0], /First match: outcome unknown \(path and order unknown\)/i);
    rows.pop();
    assert.match((await read(question)).split(DATA_MARK)[0], /WIRE recorded no later call/i);
    rows[0].endpoint = null;
    assert.match((await read(question)).split(DATA_MARK)[0], /can't tell whether there was a later match/i);
});

test("a past period's failed call repeated after the period ends counts as tried again, with its date, and the period's counts stay", async () => {
    const period = { from: "2026-12-01", to: "2026-12-07" };
    const row = (scenarioId, id, day, outcome, extra = {}) => ({ scenarioId, sourceSessionId: "plans", sourceOrigin: "app", toolCallId: id, tool: "workiq-fetch",
        endpoint: { path: "/plans" }, startedAt: `2026-12-${day}T18:00:00Z`, outcome, promptAuthor: "user", ...extra });
    const failed = row("early", "f1", "05", "failure", { failureReading: { status: 503, codes: ["PlanBusy"], message: "Busy.", requestId: "00000000-0000-4000-8000-00000000000f" } });
    const record = (scenarioId, rows) => ({ scenarioId, sourceSessionId: "plans", interactionBookmark: `interaction-bookmark-v2-${scenarioId[0].repeat(32)}`,
        cardVisibilityRef: `card-${scenarioId[0].repeat(32)}`, userPrompt: { text: "Show my plans.", provenance: "human-authored" }, toolCalls: rows.map(({ toolCallId }) => ({ toolCallId })) });
    let afterRows = [row("done", "s1", "10", "success")], hiddenRef = null;
    const reads = [];
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }),
        timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T20:00:00Z"),
        hiddenCards: () => ({ refs: new Set(hiddenRef ? [hiddenRef] : []), unknown: false }),
        fetchImpl: async (url, { body } = {}) => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (!url.endsWith("/api/snapshot")) return Response.json({});
            const { filters } = JSON.parse(body);
            reads.push([filters.from, filters.to]);
            const rows = filters.from === period.from ? [failed] : filters.from < period.from ? [failed, ...afterRows] : afterRows;
            return Response.json({ revision: 1, scenarios: [...new Set(rows.map(r => r.scenarioId))].map(id => record(id, rows.filter(r => r.scenarioId === id))), analytics: { calls: rows } });
        } });
    const ask = async (words, input = period) => {
        reads.length = 0;
        const options = calendarWeek("wire_eval_patterns", { ...input, tool: "workiq-fetch" }, words, source);
        const result = await toolResult("wire_eval_patterns", options, () => source.evalPatterns(options));
        assert.equal(result.resultType, "success");
        return { ready: result.textResultForLlm.split(DATA_MARK)[0], data: resultData(result.textResultForLlm) };
    };
    const question = "Was the failed workiq-fetch call tried again? Give the reason and support ID.";
    const incident = await ask(question);
    assert.deepEqual(reads, [["2026-12-01", "2026-12-07"], ["2026-12-08", "2026-12-16"]], "the period, then the days after it through today");
    assert.match(incident.ready, /First match on Dec 10, 10:00 AM, after the period asked about: completed \(path and order unknown\)\.\*\* This counts later calls to the same tool and operation in this chat, Dec 1 to Dec 7 and after it through Dec 16\./);
    assert.match(incident.ready, /PlanBusy.*00000000-0000-4000-8000-00000000000f/s);
    const rate = await ask("How often were failed calls repeated?");
    assert.deepEqual([rate.data.afterFailedCalls.failed, rate.data.afterFailedCalls.repeated, rate.data.afterFailedCalls.afterPeriod, rate.data.afterFailedCalls.completed], [1, 1, 1, 1],
        "the period keeps its one failed call; the later read only shows it was tried again");
    assert.match(rate.ready, /After the period:\*\* 100% \(1 of 1\) of the matched calls had their first match after it, read through Dec 16\./);
    assert.match(rate.ready, /had a later match for the same tool and operation in that chat, in the period or after it through Dec 16/);
    const subtitle = JSON.parse(rate.ready.split("```chart\n")[1].split("\n```")[0]).chart_spec.subtitle;
    assert.match(subtitle, /same chat and period or after it through Dec 16, same tool and operation/);
    // The skill that guides these answers says the same span, never only "the chat and period".
    const skill = await readFile(new URL("../../plugin/skills/wire-evals/SKILL.md", import.meta.url), "utf8");
    assert.doesNotMatch(skill, /in the chat and period/);
    assert.match(skill, /in the period, or after it through `readThrough`/);
    // A later call in another chat, or a hidden one, still isn't a repeat.
    afterRows = [row("done", "s1", "10", "success", { sourceSessionId: "other" })];
    assert.match((await ask(question)).ready, /WIRE recorded no later call/);
    afterRows = [row("done", "s1", "10", "success")]; hiddenRef = `card-${"d".repeat(32)}`;
    assert.match((await ask(question)).ready, /WIRE shows no later visible call/);
    hiddenRef = null;
    // A period running to today needs no second read, and its repeat is inside it, so no date is added.
    const today = await ask(question, { days: 30 });
    assert.equal(reads.length, 1);
    assert.match(today.ready, /\*\*First match: completed \(path and order unknown\)\.\*\*/);
    // Asked when (the model's repeatTimes), the one incident gives its repeat time inside the period too.
    assert.match((await ask(question, { days: 30, repeatTimes: true })).ready, /\*\*First match: started Dec 10, 10:00:00 AM, finish unknown \(5 days between starts\); completed\.\*\*/);
});

test("asked when a past period's failed calls were tried again, each one gives its own repeat time and outcome, a control in another chat stays not tried again", async () => {
    const period = { from: "2026-12-07", to: "2026-12-13" };
    const row = (scenarioId, chat, id, at, outcome, extra = {}) => ({ scenarioId, sourceSessionId: chat, sourceOrigin: "app", toolCallId: id, tool: "workiq-fetch",
        endpoint: { path: "/plans" }, startedAt: at, outcome, promptAuthor: "user", ...extra });
    const fail = id => ({ failureReading: { status: 503, codes: ["PlanBusy"], message: "Busy.", requestId: id } });
    const inWeek = [row("aaaa", "chat-a", "a1", "2026-12-09T18:00:00Z", "failure", fail("00000000-0000-4000-8000-00000000000a")),
        row("bbbb", "chat-b", "b1", "2026-12-10T18:00:00Z", "failure", fail("00000000-0000-4000-8000-00000000000b"))];
    const after = [row("aaab", "chat-a", "a2", "2026-12-15T17:30:00Z", "success"), row("cccc", "chat-c", "c1", "2026-12-15T17:00:00Z", "success")];
    const record = (id, rows) => ({ scenarioId: id, sourceSessionId: rows[0].sourceSessionId, interactionBookmark: `interaction-bookmark-v2-${id[0].repeat(32)}`,
        cardVisibilityRef: `card-${id[0].repeat(32)}`, userPrompt: { text: "Show my plans.", provenance: "human-authored" }, toolCalls: rows.map(r => ({ toolCallId: r.toolCallId })) });
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }),
        now: () => new Date("2026-12-16T20:00:00Z"),
        fetchImpl: async (url, { body } = {}) => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (!url.endsWith("/api/snapshot")) return Response.json({});
            const { filters } = JSON.parse(body);
            const rows = filters.from === period.from ? inWeek : filters.from > period.to ? after : [...inWeek, ...after];
            return Response.json({ revision: 1, scenarios: [...new Set(rows.map(r => r.scenarioId))].map(id => record(id, rows.filter(r => r.scenarioId === id))), analytics: { calls: rows } });
        } });
    const ask = async (words, input = period) => {
        const options = calendarWeek("wire_eval_patterns", input, words, source);
        const result = await toolResult("wire_eval_patterns", options, () => source.evalPatterns(options));
        return { ready: result.textResultForLlm.split(DATA_MARK)[0], data: resultData(result.textResultForLlm) };
    };
    // The model says the person asked when (repeatTimes), whatever the words: WIRE never reads the wording for it.
    const schema = JSON.parse(await readFile(new URL("../../plugin/com.github.copilot/extensions/wire/extension.json", import.meta.url), "utf8"))
        .tools.find(item => item.name === "wire_eval_patterns").parameters.properties.repeatTimes;
    assert.equal(schema.type, "boolean");
    assert.match(schema.description, /^true only when the user asks when failed calls were tried again.*Leave it out for how often, whether, or a usual pattern/s);
    // Short finding: no argument, even with a repeat after the period, a conditional "When" (I16) or a question about a usual pattern.
    for (const words of ["Last week, were any of my failed Work IQ calls tried again afterwards?",
        "When a Work IQ call failed last week, how often was the same call tried again, and did it work the second time?",
        "When is a failed call usually tried again?", "How often were failed calls tried again last week?"]) {
        const { ready, data } = await ask(words, { ...period, kind: "failed" });
        assert.match(ready, /50% \(1 of 2 failed calls\) had a later match/, words);
        assert.match(ready, /After the period:\*\* 100% \(1 of 1\) of the matched calls had their first match after it, read through Dec 16\./, words);
        assert.doesNotMatch(ready, /Each failed call:|failed Dec 9|Dec 15, 9:30/, words);
        assert.deepEqual([data.afterFailedCalls.failed, data.afterFailedCalls.repeated, data.afterFailedCalls.afterPeriod], [2, 1, 1], "the week keeps its two failed calls");
    }
    // Times asked for, in any wording: the finding, then each failed call's own repeat time, gap and outcome, then the uncertainty.
    for (const words of ["When was it tried again, and did it work?", "Show me the timestamps of each retry", "At what times were failures retried?",
        "List the dates each failed call was repeated", "What hour did the retries happen?", "Give me the exact times",
        "Did my failed Work IQ calls last week get tried again, and if so, when?", "How long after each failure was the same call tried again?",
        "When were my failed calls tried again last week?", "What time was the failed fetch tried again?", "On which days were failed calls repeated?"]) {
        const { ready, data } = await ask(words, { ...period, repeatTimes: true });
        assert.match(ready, /50% \(1 of 2 failed calls\) had a later match[^\n]*\n\n\*\*Each failed call:\*\*\n/, words);
        assert.match(ready, /\n- workiq-fetch \/plans, started Dec 9, 10:00:00 AM: First match: run A, started Dec 15, 9:30:00 AM, finish unknown, after the period asked about \(5 days 23 h 30 min between starts\); completed\. \[Open in WIRE\]\([^)]*aaaa/, words);
        assert.match(ready, /\n- workiq-fetch \/plans, started Dec 10, 10:00:00 AM: not tried again in that chat\. \[Open in WIRE\]\([^)]*bbbb[^\n]*\n\n- \*\*First matching call/, `${words}: a later call in chat C isn't chat B's repeat`);
        assert.deepEqual([data.afterFailedCalls.failed, data.afterFailedCalls.repeated, data.afterFailedCalls.afterPeriod], [2, 1, 1], "the week keeps its two failed calls");
    }
    // Inside a period running to today: times only with the argument, and no "after the period".
    const inside = await ask("When was it tried again, and did it work?", { days: 30, repeatTimes: true });
    assert.match(inside.ready, /started Dec 9, 10:00:00 AM: First match: run A, started Dec 15, 9:30:00 AM, finish unknown \(5 days 23 h 30 min between starts\); completed\./);
    assert.doesNotMatch(inside.ready, /after the period/);
    for (const words of ["Were any of my failed Work IQ calls tried again?", "When was it tried again, and did it work?",
        "When a Work IQ call failed in the last 30 days, how often was the same call tried again, and did it work the second time?"])
        assert.doesNotMatch((await ask(words, { days: 30, kind: "failed" })).ready, /Each failed call:|failed Dec 9/, `${words}: without the argument`);
});

test("timed repeats identify the recorded runs, not the next displayed row or a shared minute", async () => {
    const period = { from: "2026-12-08", to: "2026-12-08", kind: "timeout", repeatTimes: true };
    const row = (id, start, end, outcome, kind, chat = "one") => ({
        scenarioId: `record-${id}`, sourceSessionId: chat, sourceOrigin: "app", toolCallId: `private-${id}`,
        tool: "workiq-fetch", endpoint: { path: "/events" }, outcome, kind, durationMs: 99000,
        startedAt: start && `2026-12-${start}Z`, completedAt: end && `2026-12-${end}Z`,
    });
    const a = row("a", "08T10:24:06", "08T10:24:17", "failure", "timeout");
    const b = row("b", "08T10:24:22", "08T10:24:25", "failure", "access");
    const c = row("c", "08T10:24:48", "08T10:24:56", "failure", "timeout");
    const done = row("done", "09T11:25:12", "09T11:25:53", "success");
    const read = async (rows, options = period) => {
        const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }),
            timeContext: () => ({ timeZone: "UTC", locale: "en-US" }), now: () => new Date("2026-12-10T13:00:00Z"),
            fetchImpl: async (url, { body }) => {
                if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
                if (url.endsWith("/api/session/release")) return Response.json({});
                assert.ok(url.endsWith("/api/snapshot"));
                const { filters } = JSON.parse(body);
                const calls = rows.filter(call => (call.startedAt?.slice(0, 10) > period.to) === (filters.from > period.to));
                const scenarios = calls.map(({ scenarioId, sourceSessionId, toolCallId, startedAt, completedAt, kind, tool, conflict }) => ({
                    scenarioId, sourceSessionId, interactionBookmark: `interaction-bookmark-v2-${"a".repeat(32)}`,
                    toolCalls: [{ toolCallId, startedAt, completedAt, tool }, ...(conflict ? [{ toolCallId, startedAt, completedAt: null, tool }] : [])],
                    failureFacts: { failures: kind ? [{ toolCallIds: [toolCallId], kind, tool, operation: "/events" }] : [] },
                }));
                return Response.json({ revision: 1, scenarios, analytics: { calls } });
            } });
        const input = calendarWeek("wire_eval_patterns", options, "", source);
        const answer = await toolResult("wire_eval_patterns", input, () => source.evalPatterns(input));
        assert.equal(answer.resultType, "success");
        const text = answer.textResultForLlm, ready = text.split(DATA_MARK)[0];
        assert.ok(Buffer.byteLength(text) <= 18000);
        assert.doesNotMatch(ready, /private-|record-/);
        const data = resultData(text);
        return { ready, lines: ready.split("\n").filter(line => line.startsWith("- workiq-fetch")), counts: data.afterFailedCalls, data };
    };
    const runs = [row("late", "09T11:25:15", "09T11:25:18", "success"), done, c, b, a];
    const { lines, counts } = await read(runs);
    assert.deepEqual([counts.failed, counts.firstFailed, counts.firstCompleted, counts.completed, counts.afterPeriod], [2, 1, 1, 2, 1]);
    assert.match(lines[0], /10:24:06 AM.*10:24:17 AM.*10:24:22 AM.*10:24:25 AM.*16 s between starts.*failed/i);
    assert.match(lines[0], /first match that completed.*Dec 9, 11:25:12 AM.*11:25:53 AM.*after the period/i);
    assert.match(lines[1], /10:24:48 AM.*11:25:12 AM.*11:25:53 AM.*after the period.*completed/i);
    const shared = lines[0].match(/first match that completed: (run \w+)/i)?.[1];
    assert.ok(shared && lines[1].includes(shared), "the same recorded success served both failed calls");
    const separate = await read([a, { ...c, sourceSessionId: "two" }, done, { ...done, scenarioId: "other", sourceSessionId: "two" }]);
    const labels = separate.lines.map(line => line.match(/run \w+/i)?.[0]);
    assert.ok(labels.every(Boolean) && labels[0] !== labels[1], "identical clocks and reused call IDs in different chats aren't the same run");
    const incident = await read([a, b, done], { ...period, asked: ["retry"] });
    assert.match(incident.ready, /10:24:22 AM.*16 s between starts.*failed.*11:25:12 AM.*11:25:53 AM.*after the period/i);
    const chain = await read([done, b, a], { ...period, kind: "failed" });
    assert.match(chain.lines[0], /First match: run A, started .*10:24:22 AM.*failed.*run B/);
    assert.match(chain.lines[1], /\(run A\), started .*10:24:22 AM.*First match: run B/);
    const untimed = await read(runs, { ...period, repeatTimes: false, asked: ["retry"] });
    assert.doesNotMatch(untimed.ready, /11:25:12|11:25:53|Each failed call/);
    assert.equal(untimed.counts.each, undefined);
    assert.equal(untimed.counts.completed, counts.completed);

    const tied = row("tie", "08T10:24:22", "08T10:24:39", "success");
    const tie = await read([a, b, tied]);
    assert.equal(tie.counts.firstCompleted + tie.counts.firstFailed, 0);
    assert.match(tie.lines[0], /tied.*10:24:22 AM.*unknown.*completed/i);
    assert.doesNotMatch(tie.lines[0], /wasn't recorded|10:24:25 AM|later repeat completed/);
    assert.deepEqual((await read([tied, b, a])).lines, tie.lines);
    const tiedSuccess = await read([a, b, done, row("also", "09T11:25:12", "09T11:25:23", "success")]);
    assert.match(tiedSuccess.lines[0], /failed.*tied at Dec 9, 11:25:12 AM/i);
    assert.doesNotMatch(tiedSuccess.lines[0], /11:25:(23|53)/, "a shared earliest start has no unique end");
    const between = row("between", "08T10:24:38", "08T10:24:42", "success");
    for (const possible of [{ ...between, endpoint: null }, { ...between, outcome: "unknown" }]) {
        const limited = await read([done, possible, b, a]);
        assert.match(limited.lines[0], /10:24:22 AM.*failed\. First confirmed match that completed: started Dec 9, 11:25:12 AM/i);
        assert.deepEqual([limited.counts.firstFailed, limited.counts.completed, limited.counts.completionUnknown], [1, 1, 0]);
        const multiple = await read([a, b, possible, done, row("also", "09T11:25:12", "09T11:25:23", "success")]);
        assert.match(multiple.lines[0], /earliest confirmed matches that completed: starts tied at Dec 9, 11:25:12 AM/i);
        assert.doesNotMatch(multiple.lines[0], /11:25:(23|53)/);
    }
    const clear = await read([a, b, { ...between, endpoint: { path: "/other" } }, done, row("later", "09T11:26:00", null, "unknown")]);
    assert.match(clear.lines[0], /failed\. First match that completed: started Dec 9, 11:25:12 AM/i);
    const uncertain = await read([a, { ...b, startedAt: null }, done]);
    assert.match(uncertain.lines[0], /confirmed match.*11:25:12 AM.*unknown/i);
    for (const candidate of [{ ...done, completedAt: a.completedAt }, { ...done, conflict: true }, { ...done, completedAt: null }]) {
        const invalidEnd = await read([a, candidate]);
        assert.match(invalidEnd.lines[0], /11:25:12 AM/);
        assert.doesNotMatch(invalidEnd.lines[0].split("11:25:12 AM")[1], /ended/);
    }
    const close = await read([a, row("close", "08T10:24:06.175", "08T10:24:08", "success")]);
    assert.match(close.lines[0], /10:24:06\.175 AM.*175 ms between starts/);
    // The gap runs to the first match, here a failed one, and isn't cut down to whole minutes. One of exactly two minutes stays "2 min".
    const gapTo = async (start, end) => (await read([a, row("again", start, end, "failure", "access"), row("worked", "08T10:40:00", "08T10:40:05", "success")]))
        .lines[0].match(/\(([^()]*) between starts\); (\w+)\./)?.slice(1);
    assert.deepEqual({ "1 min 59 s later": await gapTo("08T10:26:05", "08T10:26:07"), "2 min later": await gapTo("08T10:26:06", "08T10:26:08") },
        { "1 min 59 s later": ["1 min 59 s", "failed"], "2 min later": ["2 min", "failed"] });
    const capped = await read([done, ...Array.from({ length: 12 }, (_, i) =>
        row(`many-${i}`, `08T10:${10 + i}:00.125`, `08T10:${10 + i}:09.250`, "failure", "timeout"))], { ...period, asked: ["calls", "retry"] });
    assert.equal(capped.counts.failed, 12);
    assert.ok(capped.counts.details, "the detailed result exercised fitting");
    assert.equal(capped.counts.each.length, 10);
    assert.equal(capped.lines.length, 10);
    assert.match(capped.ready, /2 more failed calls/);
    for (const line of capped.lines) assert.match(line, /11:25:12 AM.*11:25:53 AM/);
    const many = Array.from({ length: 8 }, (_, i) => [a, c, done].map(call => ({
        ...call, scenarioId: `${call.scenarioId}-${i}`, sourceSessionId: `chat-${i}`, endpoint: { path: `/calendar/events/${i}` },
        failureReading: call.kind && { status: 503, message: "Service unavailable." },
    }))).flat();
    const fitted = await read(many, { ...period, asked: ["calls", "retry"] });
    assert.equal(fitted.lines.length, 10);
    assert.equal(fitted.counts.each.length, 10);
    assert.match(fitted.ready, /6 more failed calls/);
    assert.equal(fitted.ready.match(/First match that completed:/g)?.length, 8);
});

test("a single failure keeps an entry's diagnosis separate from the call's own evidence", async () => {
    const { buildActivityAnalytics, buildRequestActivity } = await import("../../lib/activity-analytics.mjs");
    const { buildFailureFacts } = await import("../../lib/failure-facts.mjs");
    const bookmark = `interaction-bookmark-v2-${"a".repeat(32)}`;
    const missing = "The folder or its linked drive could not be found.";
    const read = async (statusCode, errorCode, message, diagnostic, extra = []) => {
        const call = { tool: "workiq-fetch", toolCallId: "read", startedAt: "2026-12-11T15:35:00Z", requestedApiPath: "/me/messages", toolSucceeded: false,
            failureEvidence: { version: 1, code: "failure", messageStatus: diagnostic ? "recorded" : "text-excluded", diagnostic },
            apiResults: [{ index: 0, statusCode: 200 }, { index: 1, statusCode, errorCode, errorDiagnostic: { version: 1, status: "recorded", message } }, ...extra] };
        const other = { tool: call.tool, toolCallId: "other", startedAt: "2026-12-11T15:34:00Z", requestedApiPath: "/me/events", toolSucceeded: true,
            apiResults: [{ index: 0, statusCode: 429, errorCode: "OtherEntry" }] };
        const card = { scenarioId: "s", sourceSessionId: "c", interactionBookmark: bookmark, toolCalls: [other, call] };
        const rows = buildActivityAnalytics([card], { layer: "tool", filters: { scope: "all", includeMetadata: true } }).rows;
        const snapshot = { revision: 1, scenarios: [{ ...card, failureFacts: buildFailureFacts([card]).get("s") }],
            analytics: { calls: rows, totals: totals(2, 1) }, requestActivity: buildRequestActivity([card]) };
        const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }),
            fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot") ? snapshot : {}) });
        const answers = [];
        const one = { ...later, failureScope: "one" };
        const period = await toolResult("wire_find_failures", later, () => source.findFailures(later));
        assert.equal(period.resultType, "success");
        assert.equal(period.textResultForLlm.includes(message), !diagnostic, "a period summary gives an entry's error only when the call has none");
        for (const tool of ["wire_find_failures", "wire_get_interaction"]) {
            const lookup = tool === "wire_find_failures";
            const args = lookup ? { ...later, asked: ["one"] } : { interactionId: "s", about: ["failure"] };
            const input = calendarWeek(tool, askedAbout(tool, args), "Why did the call fail?", source);
            const result = await toolResult(tool, input, () => lookup ? source.findFailures(input) : source.getInteraction(input));
            assert.equal(result.resultType, "success");
            const { parts, closingSentence } = resultData(result.textResultForLlm);
            const line = parts[0].line;
            assert.ok(line.includes(`[Open in WIRE](http://wire.invalid/request?record=${bookmark})`));
            assert.doesNotMatch(result.textResultForLlm, /ask for access to the item itself/i);
            assert.doesNotMatch(line, /OtherEntry|429|\/me\/events/);
            assert.match(line, /entries, each with its own status, not the call's: HTTP 200; HTTP /);
            assert.ok(line.includes(message));
            assert.equal(line.split(`HTTP ${statusCode}`).length, 2);
            assert.doesNotMatch(line.split("It returned")[0], /a returned entry with HTTP|Recorded a returned entry/);
            if (!diagnostic) assert.equal(line.split("error text wasn't saved").length, 2);
            const guard = createCompletionGuard();
            guard.userMessage({ content: "Explain the failed call." });
            guard.toolResult(JSON.stringify(result.guided), tool);
            guard.assistantMessage(line);
            const summary = diagnostic ? "Done." : "The whole call had the same error as the entry.";
            assert.equal(guard.preToolUse({ toolName: "task_complete", toolArgs: { summary } })?.modifiedArgs.summary, closingSentence);
            assert.match(line, /Lookup only\. The request may include other actions\./);
            assert.doesNotMatch(line, /What you can do:|Next step:|Sign in to Work IQ|Check the affected entry|Ask Copilot to repeat/);
            answers.push({ line, closingSentence });
        }
        snapshot.requestActivity["reported-api"] = [];
        const unmatched = await toolResult("wire_find_failures", one, () => source.findFailures(one));
        assert.equal(unmatched.resultType, "success");
        const fallback = resultData(unmatched.textResultForLlm).parts[0].line;
        assert.doesNotMatch(fallback, /It returned \d+ entries/);
        assert.ok(fallback.includes(`HTTP ${statusCode}`));
        assert.ok(new RegExp(`returned entr(?:y|ies)[^"]*"${RegExp.escape(message)}"`).test(fallback), "the error stays the entry's when its entries can't be listed");
        return answers;
    };
    for (const [status, code, message, title] of [[404, "MissingTarget", missing, "Not found"], [401, "LoginNeeded", "Login required for this entry.", "Sign-in needed"],
        [403, "AccessDenied", "A folder reference was denied.", "Access refused"]]) {
        for (const { line, closingSentence } of await read(status, code, message)) {
            assert.match(line, /workiq-fetch \/me\/messages.*returned entry.*not a confirmed cause/i);
            assert.ok(line.includes(title) && line.includes(code) && line.includes(`HTTP ${status}`));
            assert.match(line, /no call HTTP status/);
            assert.doesNotMatch(line, /Sign in to Work IQ|reconnect Work IQ/i);
            assert.match(closingSentence, /workiq-fetch \/me\/messages.*returned entry.*not a confirmed cause/i);
        }
    }
    const own = { version: 1, status: "recorded", code: "SessionExpired", statusCode: 401, message: "Sign in again.", requestId: "ref-71" };
    const extra = [{ index: 2, statusCode: 200 }, { index: 3, statusCode: 200 },
        { index: 4, statusCode: 502, errorCode: "Gateway", errorDiagnostic: { version: 1, status: "recorded", message: "Outside the entry limit." } }];
    for (const { line } of await read(404, "MissingTarget", missing, own, extra)) {
        assert.ok(line.includes("HTTP 401") && line.includes("SessionExpired"));
        assert.match(line, /Call: .*"Sign in again\.".*It returned 5 entries.*HTTP 404.*HTTP 502.*Gateway.*ref-71/s);
        assert.doesNotMatch(line, /not a confirmed cause|Outside the entry limit/);
    }
});

// Invented failed calls, through WIRE's own readings to the answer a WIRE tool returns. The call has no error of its own; its returned entries do.
const failedRead = (n, messages, { path = "/me/messages", prompt = `Invented prompt ${n}`, status = "text-excluded", plain = false } = {}) => ({ prompt, call: { toolCallId: `read-${n}`, tool: "workiq-fetch", requestedApiPath: path, toolSucceeded: false,
    startedAt: `2026-12-11T10:${String(n).padStart(2, "0")}:00Z`, completedAt: `2026-12-11T10:${String(n).padStart(2, "0")}:03Z`,
    failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: status },
    apiResults: messages.map((message, index) => ({ index, ...(!plain && { statusCode: 503, errorCode: "MailboxUnavailable" }), errorDiagnostic: { version: 1, status: message ? "recorded" : "size-excluded", ...(message && { message }), requestId: supportId(n) } })) } });
const supportId = n => `0000${String(n).padStart(4, "0")}-1111-4222-8333-444455556666`;
async function wireWith(cards) {
    const { buildActivityAnalytics, buildRequestActivity } = await import("../../lib/activity-analytics.mjs"), { buildFailureFacts, shownFailureFacts } = await import("../../lib/failure-facts.mjs");
    const records = cards.map((reads, i) => ({ scenarioId: `card-${i}`, sourceSessionId: "chat", interactionBookmark: `interaction-bookmark-v2-${String(i + 1).padStart(32, "0")}`, cardVisibilityRef: `card-${String(i).padStart(32, "0")}`,
        userPrompt: { text: reads[0].prompt, sourceTimestamp: "2026-12-11T09:59:00Z", authorship: { actor: "user" } }, toolCalls: reads.map(({ call }) => call) }));
    const facts = buildFailureFacts(records), rows = buildActivityAnalytics(records, { layer: "tool", filters: { scope: "all", includeMetadata: true } }).rows;
    const snapshot = { revision: 1, requestActivity: buildRequestActivity(records), analytics: { calls: rows, unit: "Work IQ tool calls", totals: totals(rows.length, 0) },
        scenarios: records.map(record => { const own = facts.get(record.scenarioId); return { ...record, failureFacts: own && { ...own, shown: shownFailureFacts(own, { timeZone: "UTC", locale: "en-US" }) } }; }) };
    const directory = await mkdtemp(path.join(os.tmpdir(), "wire-entry-errors-"));
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), now: () => new Date("2026-12-12T12:00:00Z"), timeContext: () => ({ timeZone: "UTC", locale: "en-US" }), evalDirectory: () => directory,
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot") ? snapshot : {}) });
    const run = { wire_find_failures: "findFailures", wire_query: "query", wire_get_interaction: "getInteraction", wire_eval_patterns: "evalPatterns" };
    return { source, close: () => rm(directory, { recursive: true, force: true }), ask: async (tool, input, note = null) => { const result = await toolResult(tool, input, () => source[run[tool]](input), { note });
        assert.equal(result.resultType, "success"); return { text: result.textResultForLlm, sent: resultData(result.textResultForLlm) }; } };
}
const threeDays = { from: "2026-12-10", to: "2026-12-12" };

test("a failure whose returned entry has an error gives that error as the entry's, and never says it wasn't saved", async () => {
    const wire = await wireWith([[failedRead(1, ["The invented folder is locked. Ask its owner."])]]);
    try {
        for (const input of [threeDays, { ...threeDays, details: true }]) {
            const { text, sent } = await wire.ask("wire_find_failures", input);
            assert.equal(sent.parts.length, 1);
            assert.ok(sent.parts[0].line.includes("WIRE's note: The returned entry's error: \"The invented folder is locked. Ask its owner.\" · Tool calls completed"), sent.parts[0].line);
            assert.doesNotMatch(text, /error text wasn't saved/i);
        }
    } finally { await wire.close(); }
    // WIRE says the text is missing in other words when neither the call nor its entry has a code or status.
    for (const status of ["text-excluded", "not-supplied", "unqualified"]) {
        const bare = await wireWith([[failedRead(1, ["The invented folder is locked."], { status, plain: true })]]), two = await wireWith([1, 2].map(n => [failedRead(n, [`Invented item ${n} is locked.`], { status, plain: true, path: n > 1 ? "/me/events" : "/me/messages" })]));
        try {
            for (const [tool, input] of [["wire_find_failures", threeDays], ["wire_find_failures", { ...threeDays, reportAsked: true, asked: ["report"] }], ["wire_query", { ...threeDays, groupBy: "tool", asked: ["breakdown", "failures"] }], ["wire_find_failures", { ...threeDays, overviewAsked: true, asked: ["overview"] }], ["wire_eval_patterns", { ...threeDays, details: ["P1"] }]]) {
                const { text, sent } = await bare.ask(tool, input);
                assert.doesNotMatch(text, /error text (wasn't saved|isn't available)|didn’t keep its text|sent no message|WIRE has no reason|no message recorded/i, `${status} ${tool}`);
                // A bug report copies its finding, so the error is there; elsewhere it's in the line. Either way it's said once.
                if (sent.parts) assert.equal(JSON.stringify([sent.parts, sent.reportFindings]).split("The invented folder is locked.").length, 2);
                if (sent.reportFindings) assert.equal(sent.reportFindings[0].recorded.message, "The returned entry's error: \"The invented folder is locked.\"");
                else if (sent.parts) assert.ok(sent.parts[0].line.includes(`Recorded: No error code was recorded. The returned entry's error: "The invented folder is locked." Work IQ request ID for support: ${supportId(1)}. (`), sent.parts[0].line);
            }
            // Listed by reason, WIRE says it twice in one line: the error, then a pointer.
            const listed = (await two.ask("wire_find_failures", { ...threeDays, overviewAsked: true, asked: ["overview"] })).sent.failuresByReason.join("\n");
            for (const n of [1, 2]) assert.equal(listed.split(`Invented item ${n} is locked.`).length, 2, listed);
            assert.doesNotMatch(listed, /error text (wasn't saved|isn't available)|didn’t keep its text|sent no message/i);
        } finally { await bare.close(); await two.close(); }
    }
});

test("one line for several calls gives each returned entry's error with its own call's support ID, never one as if it covered them all", async () => {
    const locked = "The invented folder is locked.", moved = "The invented folder was moved.", id = supportId;
    for (const [messages, note] of [
        [[locked, moved], `WIRE's note: Returned entries' errors: "${moved}" (Work IQ request ID ${id(2)}); "${locked}" (Work IQ request ID ${id(1)}).`],
        [[locked, null], `WIRE's note: Some returned entries' errors: "${locked}" (Work IQ request ID ${id(1)}).`],
        [[locked, locked], `WIRE's note: Each call's returned entry has the same error: "${locked}"`],
    ]) {
        const wire = await wireWith(messages.map((message, i) => [failedRead(i + 1, [message])]));
        try {
            const { sent } = await wire.ask("wire_find_failures", threeDays);
            assert.equal(sent.parts.length, 1, "the failures stay together, as WIRE groups them");
            assert.ok(sent.parts[0].line.split("\n").some(line => line.trimStart() === `- ${note}`), `${note}\n${sent.parts[0].line}`);
        } finally { await wire.close(); }
    }
});

test("a full answer points to the entries and keeps every support ID; with room, a long error keeps its start and end and says it's shortened", async () => {
    const long = n => `Invented folder ${n} is locked. ${"Ask its owner to unlock it. ".repeat(17)}`.trim();
    const full = await wireWith(Array.from({ length: 18 }, (_, n) => [failedRead(n, [long(n)])]));
    try {
        const { text, sent } = await full.ask("wire_find_failures", threeDays, "A newer WIRE agent is available. ".repeat(27));
        assert.ok(Buffer.byteLength(text) <= 18000, `${Buffer.byteLength(text)} bytes`);
        assert.match(sent.parts[0].line, /WIRE's note: Errors vary; see entries\./);
        for (let n = 0; n < 18; n++) assert.ok(sent.parts[0].line.includes(supportId(n)), `support ID ${n}`);
    } finally { await full.close(); }
    for (const [error, quote] of [
        [`Read failed: ${"layer ".repeat(60)}HTTP 503 Service Unavailable.`, `Read failed: ${"layer ".repeat(14)}… ${"layer ".repeat(16)}HTTP 503 Service Unavailable.`],
        [`Unknown path 'me'. ${"word ".repeat(60)}ID 7.`, `Unknown path 'me'. ${"word ".repeat(16)}… ${"word ".repeat(25)}ID 7.`],
        // With no space nearby: between whole characters, and never inside a redaction.
        ["😀".repeat(80), `${"😀".repeat(25)} … ${"😀".repeat(32)}`],
        [`${"a".repeat(95)}[redacted]${"b".repeat(100)}[redacted]${"c".repeat(125)}`, `${"a".repeat(95)} … ${"c".repeat(125)}`],
        [`Stopped.\n- Invented line. ${"word ".repeat(60).trim()}\nEnd.`, `Stopped. - Invented line. ${"word ".repeat(15)}… ${"word ".repeat(25)}End.`],
    ]) {
        const wire = await wireWith([[failedRead(1, [error])]]);
        try {
            const { line } = (await wire.ask("wire_find_failures", threeDays)).sent.parts[0];
            assert.ok(line.includes(`WIRE's note: The returned entry's error: "${quote}" (shortened; full text in WIRE)`), line);
        } finally { await wire.close(); }
    }
    // A NUL inside a redacted error isn't where WIRE's own note starts, and two entries aren't the same as one with both texts.
    const cut = failedRead(1, [`Read\u0000- fixture. ${"x".repeat(320)}\r\nThe request ended.`]), opened = `Cannot open ${"x".repeat(320)}`;
    cut.call.apiResults[0].errorDiagnostic.status = "redacted";
    for (const [cards, note] of [
        [[[cut]], `The returned entry's error: "Read - fixture. ${"x".repeat(84)} … ${"x".repeat(111)} The request ended." (shortened; full text in WIRE) (identifying details hidden; who hid them isn't recorded)`],
        [[[failedRead(1, [opened, "Permission revoked."])], [failedRead(2, [`${opened}\nPermission revoked.`])]], "Returned entries' errors: "],
    ]) {
        const wire = await wireWith(cards);
        try {
            const { line } = (await wire.ask("wire_find_failures", threeDays)).sent.parts[0];
            assert.ok(line.includes(`WIRE's note: ${note}`), line);
        } finally { await wire.close(); }
    }
});

// Every page of a failure list, the last asked for first: each failure's line, with the bug report's own entry for it when that page has one.
const PATHS = ["messages", "events", "chats", "contacts", "calendars", "drive", "people", "photo", "manager", "todo", "onenote", "insights"].map(name => `/me/${name}`);
async function everyPage(wire, input, note = null) {
    const read = page => wire.ask("wire_find_failures", { ...threeDays, ...input, ...(page > 1 && { page }) }, note), first = await read(1), of = first.sent.pages?.of ?? 1, pages = [];
    for (let page = of; page > 1; page--) pages[page - 1] = await read(page);
    pages[0] = await read(1);
    for (const [at, { text, sent }] of pages.entries()) {
        assert.ok(Buffer.byteLength(text) <= 18000, `page ${at + 1}: ${Buffer.byteLength(text)} bytes`);
        assert.equal(sent.pages?.next ?? null, at + 1 < of ? at + 2 : null);
        if (at + 1 < of) assert.match(sent.continueWith, new RegExp(`page ${at + 2}\\b`));
    }
    const items = pages.map(({ sent }) => sent.failuresByReason ?? [...(sent.parts ?? []).map(part => part.line), ...(sent.otherParts ?? [])]
        .map((line, at) => `${line}\n${JSON.stringify(sent.reportFindings?.[at]?.recorded.message ?? "").replaceAll('\\"', '"')}`));
    return { pages, items, all: items.flat() };
}
const LISTS = { plain: {}, list: { asked: ["list"], failureScope: "period" }, errors: { asked: ["errors"], errorsAsked: true }, report: { asked: ["report"], reportAsked: true }, "report without findings": { asked: ["report"] }, overview: { asked: ["overview"], overviewAsked: true } };

test("a long failure list gives each returned entry's error with its own call, on whichever page it falls", async () => {
    const error = n => `Invented item ${n} is locked.`, words = "Look at every invented record from the last quarter and say what changed. ".repeat(3);
    const card = (n, path, options) => [failedRead(n, [error(n)], { path, prompt: `${n}. ${words}`, ...options })];
    // Nine operations, twelve failures. Two calls start in the same displayed second, and one call returned two errors.
    const cards = [...PATHS.slice(1, 9).map((path, i) => card(i + 1, path)), ...[9, 10, 11, 12].map(n => card(n, PATHS[0]))];
    cards[4][0].call.startedAt = cards[3][0].call.startedAt; cards[4][0].call.completedAt = cards[3][0].call.completedAt;
    cards[2][0].call.apiResults.push(...failedRead(3, ["Invented item 3 was also moved."]).call.apiResults.map(entry => ({ ...entry, index: 1 })));
    const wire = await wireWith(cards);
    try {
        for (const [name, asked] of Object.entries(LISTS)) for (const details of [false, true]) {
            const { items, all, pages } = await everyPage(wire, { ...asked, ...(details && { details, limit: 50 }) }), label = `${name}${details ? " with details" : ""}`;
            if (!pages[0].sent.failuresByReason) assert.equal(all.length, 9, `${label}: every failure group once`);
            for (let n = 1; n <= 12; n++) {
                const own = all.filter(item => item.includes(`"${error(n)}"`));
                assert.equal(own.length, 1, `${label}: error ${n} on ${items.map(page => page.length)}`);
                assert.ok(own[0].includes(supportId(n)), `${label}: error ${n} with its own support ID`);
                if (n > 8) assert.ok(own[0].includes(`"${error(n)}" (Work IQ request ID ${supportId(n)})`), `${label}: ${own[0]}`);
            }
            assert.ok(all.some(item => item.includes(`"${error(3)}", "Invented item 3 was also moved."`)), label);
        }
    } finally { await wire.close(); }
});

test("a page without room for its failures' long errors gives up details first, then moves whole failures to the next page", async () => {
    const error = n => `Invented item ${n} is locked. ${"Ask its owner to unlock it. ".repeat(70)}End ${n}.`, notice = "A newer WIRE agent is available. ".repeat(27);
    const card = (n, status, path = n % 12, options) => { const read = failedRead(n, [error(n)], { path: PATHS[path], ...options }); read.call.apiResults[0].statusCode = status; return [read]; };
    // Each failure on its own, then a first group that needs page 1 to itself.
    for (const cards of [Array.from({ length: 26 }, (_, i) => card(i + 1, 501 + i)), [...Array.from({ length: 11 }, (_, i) => card(i + 1, 500, 0)), card(12, 501, 1), card(13, 502, 2)]]) {
        const wire = await wireWith(cards), numbers = cards.map(([read]) => Number(read.call.toolCallId.slice(5)));
        try {
            for (const [name, asked] of Object.entries(LISTS).filter(([name]) => ["plain", "report", "overview"].includes(name))) for (const details of [false, true]) {
                const input = { ...asked, ...(details && { details, limit: 50 }) }, { pages, all, items } = await everyPage(wire, input, notice), label = `${numbers.length} ${name}${details ? " with details" : ""}`;
                // The split doesn't depend on the update notice, which only the first answer carries.
                assert.deepEqual((await everyPage(wire, input)).items.map(page => page.length), items.map(page => page.length), label);
                if (pages[0].sent.pages) assert.equal(all.length, pages[0].sent.pages.groups, label);
                if (!asked.reportAsked) assert.ok(pages[0].sent.closingSentence.startsWith(`Dec 10 to Dec 12: 100% (${numbers.length} of ${numbers.length} Work IQ tool calls) failed`), `${label}: ${pages[0].sent.closingSentence}`);
                if (numbers.length === 13 && name === "plain") assert.match(pages[0].sent.chartBlock, /chats · See entries in WIRE.*events · See entries in WIRE/, "a moved failure keeps its bar's name");
                if (numbers.length === 13 && name === "plain") for (const item of all.slice(1)) assert.match(item, /Tool calls completed in this request: 0% \(0 of 1\)/, "a moved failure keeps the rest of its line");
                for (const n of numbers) {
                    const own = all.filter(item => item.includes(`"Invented item ${n} is locked. `));
                    assert.equal(own.length, 1, `${label}: error ${n} on ${items.map(page => page.length)}`);
                    assert.match(own[0], new RegExp(`"Invented item ${n} is locked\\. [^"]* … [^"]*End ${n}\\." \\(shortened; full text in WIRE\\)`));
                    assert.ok(own[0].includes(supportId(n)), label);
                }
            }
        } finally { await wire.close(); }
    }
    // The largest group stays first. When its errors can't fit there even without details, it keeps the pointer and the details.
    const full = await wireWith(Array.from({ length: 16 }, (_, i) => card(i + 1, 500, 0)));
    try {
        const { sent } = (await everyPage(full, { details: true })).pages[0];
        assert.match(sent.parts[0].line, /WIRE's note: Errors vary; see entries\./);
        assert.ok(sent.failures.length && !("failuresLeftOut" in sent), "details stay");
    } finally { await full.close(); }
    // A group that moves keeps each of its requests: the link, the time and the support ID.
    const two = await wireWith(Array.from({ length: 17 }, (_, i) => card(i + 1, 500, Number(i > 8))));
    try {
        const { all } = await everyPage(two, {});
        for (let n = 1; n <= 17; n++) for (const fact of [`record=interaction-bookmark-v2-${String(n).padStart(32, "0")}`, `10:${String(n).padStart(2, "0")}:03 AM · Work IQ request ID ${supportId(n)} [Open in WIRE]`, `"Invented item ${n} is locked. `])
            assert.ok(all[Number(n > 9)].includes(fact), `${n}: ${fact}`);
    } finally { await two.close(); }
    // An answer led by a code or time keeps its page, so errors it always gave come first: with no room left, a failure that had no note gets none.
    const fixed = await wireWith(Array.from({ length: 15 }, (_, i) => card(i + 1, 503, Number(i > 7), { status: i > 7 ? "text-excluded" : "not-supplied" })));
    try {
        for (const value of ["code", "time"]) {
            const { all } = await everyPage(fixed, { asked: ["list", value], valueAsked: [value], failureScope: "period" });
            assert.doesNotMatch(all[0], /WIRE's note/);
            for (let n = 9; n <= 15; n++) assert.match(all[1], new RegExp(`End ${n}\\." \\(shortened; full text in WIRE\\) \\(Work IQ request ID ${supportId(n)}\\)`));
        }
    } finally { await fixed.close(); }
});

test("a failure saved as having no message or an excluded one, or merged with one nothing tells it apart from, still gives its returned entry's error", async () => {
    const error = n => `Invented item ${n} is locked.`, noId = read => { for (const entry of read.call.apiResults) delete entry.errorDiagnostic.requestId; return read; };
    const together = [1, 2].map(n => [noId(failedRead(n, [error(n)], { path: PATHS[n] }))]);
    Object.assign(together[1][0].call, { startedAt: together[0][0].call.startedAt, completedAt: together[0][0].call.completedAt });
    const saved = (length, status, plain) => Array.from({ length }, (_, n) => [failedRead(n + 1, [error(n + 1)], { path: PATHS[n], status, plain })]);
    for (const cards of [saved(2, "not-supplied"), saved(9, "not-supplied"), saved(9, "sensitive-excluded"), saved(4, "sensitive-excluded", true), saved(9, "size-excluded", true), together]) {
        const wire = await wireWith(cards);
        try {
            for (const [name, asked] of Object.entries(LISTS)) {
                const { all } = await everyPage(wire, asked);
                for (let n = 1; n <= cards.length; n++) {
                    const own = all.filter(item => item.includes(`"${error(n)}"`));
                    assert.equal(own.length, 1, `${cards.length} ${name}: error ${n}`);
                    assert.ok(own[0].includes(cards[n - 1][0].call.requestedApiPath), own[0]);
                }
            }
        } finally { await wire.close(); }
    }
    // Two calls of one failure, with nothing to tell them apart, keep the pointer: neither error is given to the wrong call.
    const same = await wireWith(together.map(([read]) => [{ ...read, call: { ...read.call, requestedApiPath: PATHS[0] } }]));
    try {
        const { all } = await everyPage(same, {});
        assert.match(all[0], /WIRE's note: Errors vary; see entries\./);
        assert.doesNotMatch(all[0], /is locked/);
    } finally { await same.close(); }
});

test("asking why one request failed gives each failure's returned entry's error", async () => {
    const wire = await wireWith([[failedRead(1, ["The invented folder is locked."]),
        failedRead(3, ["The invented chat was removed."], { path: "/me/chats" }), failedRead(4, ["The invented chat is read-only."], { path: "/me/chats" })]]);
    try {
        const { text, sent } = await wire.ask("wire_get_interaction", { interactionId: "card-0", failureAsked: true });
        const lineFor = path => sent.parts.find(part => part.line.includes(path)).line;
        // One call's entries are already listed beside it, so only the call's own text is said to be missing.
        assert.ok(lineFor("/me/messages").includes("It returned 1 entry, with its own status, not the call's: HTTP 503, code MailboxUnavailable, \"The invented folder is locked.\""), lineFor("/me/messages"));
        assert.ok(lineFor("/me/chats").includes(`WIRE's note: Returned entries' errors: "The invented chat was removed." (Work IQ request ID ${supportId(3)}); "The invented chat is read-only." (Work IQ request ID ${supportId(4)})`), lineFor("/me/chats"));
        assert.doesNotMatch(text.replaceAll("The call's own error text wasn't saved", ""), /error text wasn't saved|didn’t keep its text|no message recorded/i);
    } finally { await wire.close(); }
});

test("a suggested test case gives its returned entries' errors, saves them, and one saved with the old words still checks", async () => {
    const wire = await wireWith([[failedRead(1, ["The invented folder is locked."])], [failedRead(2, ["The invented folder was moved."])]]);
    try {
        const { text, sent: { patterns: [pattern] } } = await wire.ask("wire_eval_patterns", threeDays);
        assert.equal(pattern.recorded, "a returned entry with HTTP 503; Errors vary; see entries");
        assert.equal(pattern.id, "P1");
        assert.doesNotMatch(text, /error text wasn't saved|WIRE has no reason/i);
        const { text: details, sent: { details: [detail] } } = await wire.ask("wire_eval_patterns", { ...threeDays, details: ["P1"] });
        const reasons = "a returned entry with HTTP 503; the returned entries' errors: \"The invented folder is locked.\" (1 call), \"The invented folder was moved.\" (1 call)";
        assert.deepEqual([detail.id, detail.recorded.map(row => row.recorded)], ["P1", [reasons]]);
        assert.equal(details.split("The invented folder").length, 3, "each reason is in that field only");
        assert.doesNotMatch(details, /error text wasn't saved|WIRE has no reason/i);
        for (const id of [supportId(1), supportId(2)]) assert.ok(details.includes(id));
        const save = async recorded => { const { file } = await wire.source.saveEvalCases({ userAgreed: true, cases: { source: { period: threeDays }, cases: [{ id: "C1", title: "Reports a locked folder", intentCategory: "read mail", failureClass: "failed-call", severity: "high",
            scenario: "A mail read fails.", input: { promptTemplate: "Read {folder}", placeholders: { folder: "a locked folder" } }, preconditions: ["A locked folder"], expectedBehavior: ["Says what failed"], passCriteria: [{ check: "Names the failure", grader: "model" }],
            observedFailure: { mode: "The read failed.", recorded: [recorded] }, evidence: { patternIds: ["P1"] } }] } });
            const markdown = await readFile(file, "utf8");
            assert.ok(markdown.includes(`Recorded word for word:\n\n\`\`\`text\n${reasons}\n\`\`\``), markdown);
            return JSON.parse(/```json\n([\s\S]*?)\n```/.exec(markdown)[1]).cases[0].observedFailure; };
        for (const words of [reasons, "a returned entry with HTTP 503; the error text wasn't saved", pattern.recorded]) {
            const saved = await save(words);
            assert.deepEqual([saved.recorded, saved.derived.notRecorded], [[reasons], undefined], words);
        }
        assert.deepEqual((await save("The mailbox was full.")).derived.notRecorded, ["The mailbox was full."]);
    } finally { await wire.close(); }
});

test("a test case's reasons count each call once for each error, name four at most, and never merge two that only look alike", async () => {
    const [a, b, c, d, e, f] = "ABCDEF".split("").map(letter => `Invented error ${letter}.`), long = middle => `Invented start. ${"word ".repeat(30)}${middle} ${"word ".repeat(30)}end.`;
    // The same visible text is one reason, first seen where any copy was, with the note when a copy has it.
    const gone = "No access to [redacted].", hidden = text => ({ text }), note = " (identifying details hidden; who hid them isn't recorded)";
    for (const [calls, reasons] of [
        [[[a]], `The returned entry's error: "${a}"`],
        [[[a], [a]], `Each call's returned entry has the same error: "${a}"`],
        [[[a], [a, b], [b, a, b], [b], [b], [null]], `the returned entries' errors: "${b}" (4 calls), "${a}" (3 calls); no entry error text in WIRE (1 call)`],
        [[[a, b, c, d, e]], `The returned entries' errors: "${a}", "${b}", "${c}", "${d}", and 1 more`],
        [[[a], [b], [c], [d], [e], [f], [f]], `the returned entries' errors: "${f}" (2 calls), "${a}" (1 call), "${b}" (1 call), "${c}" (1 call), and 2 more`],
        [[[long("one")], [long("two")]], "Errors vary; see entries"],
        [[[long("one")], [hidden(long("two"))]], "Errors vary; see entries"],
        [[[gone], [hidden(gone)], [a], [b], [c]], `the returned entries' errors: "${gone}"${note} (2 calls), "${a}" (1 call), "${b}" (1 call), "${c}" (1 call)`],
        [[[gone, a, b, c, d, hidden(gone)]], `The returned entries' errors: "${gone}"${note}, "${a}", "${b}", "${c}", and 1 more`],
        [[["Read\u0000stopped."], [hidden("Read\u0000stopped.")]], `Each call's returned entry has the same error: "Read stopped."${note}`],
    ]) {
        const wire = await wireWith(calls.map((messages, i) => { const read = failedRead(i + 1, messages.map(message => message?.text ?? message));
            messages.forEach((message, at) => { if (message?.text) read.call.apiResults[at].errorDiagnostic.status = "redacted"; });
            return [read]; }));
        try {
            const { details } = (await wire.ask("wire_eval_patterns", { ...threeDays, details: ["P1"] })).sent;
            assert.deepEqual(details.map(({ calls: count, recorded }) => [count, recorded.map(row => row.recorded)]), [[calls.length, [`a returned entry with HTTP 503; ${reasons}`]]]);
        } finally { await wire.close(); }
    }
});

test("a test case's reasons are given only while the whole answer fits, and a smaller one after a pattern that didn't fit still is", async () => {
    const paths = ["chats", "contacts", "drive", "events"], calls = [0, 1, 2, 3], error = (i, n) => i ? `Invented ${paths[i]} error ${n}.` : `Error ${n}. ${"\"word\" ".repeat(60)}`;
    const wire = await wireWith(paths.flatMap((name, i) => calls.map(n => [failedRead(i * 10 + n, [error(i, n)], { path: `/me/${name}` })])));
    try {
        const { text, sent: { details } } = await wire.ask("wire_eval_patterns", { ...threeDays, details: ["P1", "P2", "P3", "P4"] }, "A newer WIRE agent is available. ".repeat(27));
        assert.ok(Buffer.byteLength(text) <= 18000, `${Buffer.byteLength(text)} bytes`);
        assert.deepEqual(details.map(({ operation, recorded: [{ recorded }] }) => [operation, recorded]), paths.map((name, i) => [`/me/${name}`, `a returned entry with HTTP 503; ${i
            ? `the returned entries' errors: ${calls.map(n => `"${error(i, n)}" (1 call)`).join(", ")}` : "Errors vary; see entries"}`]));
        for (const i of paths.keys()) for (const n of calls) assert.ok(text.includes(supportId(i * 10 + n)), `support ID ${i * 10 + n}`);
    } finally { await wire.close(); }
});

test("asking when one request failed gives its returned entry's error once, on the entry", async () => {
    for (const status of [null, 503]) {
        const read = failedRead(1, ["The invented folder is locked."], { plain: true });
        if (status) read.call.apiResults[0].errorDiagnostic.statusCode = status;
        const wire = await wireWith([[read]]);
        try {
            const { text, sent } = await wire.ask("wire_get_interaction", { interactionId: "card-0", failureAsked: true, failureOffsetAsked: true });
            assert.equal(text.split("The invented folder is locked.").length, 2, sent.failureContext);
            assert.ok(sent.failureContext.includes(`: No error code was recorded. See entries in WIRE. Work IQ request ID for support: ${supportId(1)}.`), sent.failureContext);
            assert.ok(sent.failureContext.endsWith(`It returned 1 entry, with its own status, not the call's: no HTTP status recorded, ${status ? "its message says HTTP 503, " : ""}"The invented folder is locked.".`), sent.failureContext);
        } finally { await wire.close(); }
    }
});

test("two entries whose errors read the same are quoted once, with the note that details are hidden", async () => {
    for (const hidden of [0, 1]) {
        const read = failedRead(1, ["Mailbox [redacted] not found.", "Mailbox [redacted] not found."]);
        read.call.apiResults[hidden].errorDiagnostic.status = "redacted";
        const wire = await wireWith([[read]]), once = "The returned entry's error: \"Mailbox [redacted] not found.\" (identifying details hidden; who hid them isn't recorded)";
        try {
            const { line } = (await wire.ask("wire_find_failures", threeDays)).sent.parts[0];
            assert.ok(line.includes(`WIRE's note: ${once}. · Tool calls completed`), line);
            const { sent } = await wire.ask("wire_find_failures", { ...threeDays, reportAsked: true, asked: ["report"] });
            assert.equal(sent.reportFindings[0].recorded.message, once);
        } finally { await wire.close(); }
    }
});

test("a failure that quotes its returned entry's error doesn't add that the call's own text wasn't saved", async () => {
    const denied = failedRead(1, ["The invented folder is private."]), busy = failedRead(2, ["The invented chat was removed."], { path: "/me/chats" });
    Object.assign(denied.call.apiResults[0], { statusCode: 403, errorCode: "Forbidden" });
    // Only the word "failure", or an error past the four entries WIRE lists: nothing quoted explains the failure.
    const bare = failedRead(3, ["failure"], { path: "/me/events" }), past = failedRead(4, [null, null, null, null, "The invented contact is locked."], { path: "/me/contacts" });
    const wire = await wireWith([[denied, busy, bare, past]]);
    try {
        const { sent } = await wire.ask("wire_get_interaction", { interactionId: "card-0", failureAsked: true });
        // How the request went is said with its first failure only.
        const lineFor = path => sent.parts.find(part => part.line.includes(path)).line, others = "None of the 3 other workiq-fetch calls in this request completed.";
        assert.ok(lineFor("/me/messages").includes(`\n  - WIRE's note: The error doesn’t say which permission was missing. · Tool calls completed in this request: 0% (0 of 4). ${others}`), lineFor("/me/messages"));
        assert.ok(lineFor("/me/chats").includes(`\n  - ${others}`), lineFor("/me/chats"));
        for (const path of ["/me/events", "/me/contacts"]) assert.ok(lineFor(path).includes(`\n  - WIRE's note: The call's own error text wasn't saved. · ${others}`), lineFor(path));
    } finally { await wire.close(); }
});

test("an entry's error with lines, bullets or WIRE's own separators in it is still quoted once and whole, on one line so none of it reads as WIRE's own", async () => {
    for (const error of ["Required fields are missing:\n- Subject\n- Start time", "Required fields are missing:\n  - Subject\n  - Start time", "The invented form is incomplete.\nAdd a subject.\n\nThen try again.",
        "Required fields:\r\n- Subject\r\n  - Start time", "The invented form is incomplete.\r\nAdd a subject.\r\n\r\nThen try again.", "Missing fields:\n Subject\n\tStart time\nEnd time",
        "This is the item’s status, not the call's: Forbidden", "Field \"Subject\" is missing.\n  - WIRE's note: try another field.\n- Start time"]) {
        const said = error.replace(/[\r\n\t]+/g, " "), quoted = said.includes('"') ? `"\` ${said} \`"` : `"${said}"`;
        const read = failedRead(1, [error], { plain: true }), denied = failedRead(2, ["The invented folder is private."], { path: "/me/chats" });
        const alone = await wireWith([[read]]), both = await wireWith([[read, denied]]);
        try {
            const { failureContext } = (await alone.ask("wire_get_interaction", { interactionId: "card-0", failureAsked: true, failureOffsetAsked: true })).sent;
            assert.ok(failureContext.includes(": No error code was recorded. See entries in WIRE. Work IQ request ID for support: "), failureContext);
            assert.ok(failureContext.endsWith("\nIt returned 1 entry, with its own status, not the call's: no HTTP status recorded, " + quoted + "."), failureContext);
            assert.equal(failureContext.split(said).length, 2, failureContext);
            const lines = (await both.ask("wire_get_interaction", { interactionId: "card-0", failureAsked: true })).sent.parts.map(part => part.line), line = lines.find(text => text.includes("/me/messages"));
            assert.ok(line.includes(" · Recorded: No error code was recorded. See entries in WIRE. Work IQ request ID for support: "), line);
            assert.ok(line.includes(", not the call's: no HTTP status recorded, " + quoted + ". [Open in WIRE]"), line);
            assert.equal(line.split(said).length, 2, line);
            for (const [at, text] of lines.entries()) {
                // WIRE reads "Forbidden" as refused access and keeps its advice about that.
                const advice = text.includes("Forbidden") ? "WIRE's note: The error doesn’t say which permission was missing. · " : "";
                assert.ok(text.includes(`\n  - ${advice}${at ? "" : "Tool calls completed in this request: 0% (0 of 2). "}The other workiq-fetch call in this request didn’t complete.`), text);
                assert.ok(!text.includes("The call's own error text wasn't saved"), text);
            }
        } finally { await alone.close(); await both.close(); }
    }
});

test("the same words in a prompt or in the entry's own error stay as they were written", async () => {
    const prompt = "Why does it say the error text wasn't saved?", message = "The draft is locked, so the error text wasn't saved.";
    const wire = await wireWith([[failedRead(1, [message], { prompt })]]);
    try {
        const { line } = (await wire.ask("wire_find_failures", threeDays)).sent.parts[0];
        assert.ok(line.includes(`Request: "${prompt}"`), line);
        assert.ok(line.includes(`WIRE's note: The returned entry's error: "${message}"`), line);
        assert.equal(line.split("the error text wasn't saved").length, 3);
    } finally { await wire.close(); }
});

test("one why question leads with the operation and recorded reason, not the period's failure rate", async () => {
    const message = "The file index is being refreshed. Wait until the refresh finishes.";
    const group = { tool: "workiq-fetch", operation: "/index", kind: "service", count: 1, httpStatus: 503, message,
        codes: ["IndexBusy"], requestId: "support-42", request: "Find the tool catalog · written by you",
        timing: "started Dec 11, 9:15 AM", evidenceUrl: "http://wire.invalid/request?record=example" };
    const read = async words => {
        const input = calendarWeek("wire_find_failures", { ...later, tool: group.tool }, words);
        const result = await toolResult("wire_find_failures", input, () => ({
            period: { ...later, timeZone }, groups: [group], totals: { calls: 4, succeeded: 3, failed: 1 },
        }));
        assert.equal(result.resultType, "success");
        return result.textResultForLlm;
    };
    const ready = (await read("Why did the workiq-fetch call fail?")).split(DATA_MARK)[0];
    assert.match(ready, /workiq-fetch.*\/index.*503.*IndexBusy.*The file index.*support-42.*Find the tool catalog.*Open in WIRE/s);
    assert.equal(ready.split(message).length, 2);
    assert.equal(ready.split(group.request).length, 2);
    assert.doesNotMatch(ready, /```chart|other reading|25%|\.\./);
    assert.match(resultData(await read("List the failed calls over this period.")).opening, /25% \(1 of 4/);
    assert.match(resultData(await read("What was the request ID for this failed call?")).opening, /support-42/);
});

test("a prepared daily chart and handed-back Search list carry their own delivery requirements", async () => {
    const input = { ...later, splitBy: "outcome", bucket: "day" };
    const value = { ...await evidence.trends(input), series: [{ label: "Tool completed", calls: 3, points: [
        { bucket: later.from, calls: 2, succeeded: 2, failed: 0 }, { bucket: later.to, calls: 1, succeeded: 1, failed: 0 },
    ] }, { label: "Tool failed", calls: 1, points: [{ bucket: later.to, calls: 1, succeeded: 0, failed: 1 }] }] };
    const result = await toolResult("wire_trends", input, () => value);
    const ready = result.textResultForLlm.split(DATA_MARK)[0];
    assert.match(ready, /```chart/);
    assert.deepEqual(JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]).data.values.map(row => row.n), [100, 50]);
    const guard = createCompletionGuard();
    guard.userMessage({ content: "Chart the daily rate." });
    const note = guard.postToolUse({ toolName: "wire_trends", toolResult: result }).additionalContext;
    assert.match(note, /fenced chart.*ordinary reply/i);
    assert.ok(note.includes(`${ready.match(/\]\(http/g).length} link`));
    guard.userMessage({ content: "Find the project reference." });
    const answer = `WIRE Search found 2 matches for "north".\n\n**Interactions**\n- "north" [Open in WIRE](http://wire.invalid/request?record=one)\n\n**Saved reports**\n- North route`;
    guard.assistantMessage(answer, { agentId: "s" });
    const handed = guard.postToolUse({ toolName: "task", toolArgs: { agent_type: "wire:wire" }, toolResult: { textResultForLlm: answer } });
    assert.match(handed.additionalContext, /1 link.*every match.*report/i);
    assert.doesNotMatch(handed.additionalContext, /north|record=one/i);
});

test("reusing a support ID never attaches WIRE guidance to a non-WIRE tool, even on a relayed advice turn", () => {
    const id = "66666666-1111-4444-8888-000000000000";
    const answer = `Service busy. Retry before contacting support. Work IQ request ID ${id}. [Open in WIRE](http://wire.invalid/request?record=one)`;
    const send = message => ({ toolName: "send_session_message", toolArgs: { message } });
    const relay = "<cross_session_message>\nfrom_session_id: source\n</cross_session_message>\n\n";
    for (const content of ["Which of those needs support?", "Update the project owner about that reference."]) {
        const guard = createCompletionGuard();
        guard.userMessage({ content: "Check the errors." });
        const handoff = guard.postToolUse({ toolName: "task", toolArgs: { agent_type: "wire:wire" }, toolResult: { textResultForLlm: answer } });
        assert.match(handoff.additionalContext, /follow-up advice.*reply directly here.*retry conditions.*links/);
        assert.match(handoff.additionalContext, /ID is a reference.*not a guarantee.*transport status alone doesn't identify.*component/is);
        assert.match(handoff.additionalContext, /call start or end.*exact error time.*doesn't predict/i);
        guard.assistantMessage(answer);
        assert.equal(guard.userPrompt({ prompt: relay + content }), undefined);
        guard.userMessage({ content, transformedContent: relay + content });
        assert.equal(guard.postToolUse(send("Other project update.")), undefined);
        assert.equal(guard.preToolUse(send(id)), undefined);
        assert.equal(guard.postToolUse(send(id)), undefined);
    }
});

test("advice follows the WIRE handoff without routing the next typed or relayed question", () => {
    const relay = "<cross_session_message>\nfrom_session_id: source\n</cross_session_message>\n\n";
    for (const prefix of ["", relay]) for (const content of ["Should I escalate this?", "What does git merge do?"]) {
        const guard = createCompletionGuard();
        guard.userMessage({ content: "What failed?" });
        guard.assistantMessage("The operation timed out.", { agentId: "worker" });
        const note = guard.postToolUse({ toolName: "task", toolArgs: { agent_type: "wire:wire" } }).additionalContext;
        guard.assistantMessage("The operation timed out.");
        const prompt = prefix + content;
        assert.equal(guard.userPrompt({ prompt }), undefined);
        guard.userMessage({ content, transformedContent: prompt });
        assert.equal(guard.own(), prompt);
        assert.equal(guard.postToolUse({ toolName: "other_tool" }), undefined);
        assert.match(note, /follow-up.*evidence links.*cause/i);
        assert.match(note, /follow-up advice.*conditions.*if .*WIRE agent.*same chat/i);
    }
});

test("weekly failure counts retain measured zero groups without filling a grid of quiet weeks", async () => {
    const input = calendarWeek("wire_trends", { days: 30, splitBy: "tool", bucket: "week" }, "Show weekly failures by tool.");
    const base = await evidence.trends(input);
    const series = ["read", "list", "find", "Other"].map((label, index) => ({
        label, calls: 6, points: [{ bucket: base.buckets[index].from, calls: 6, failed: index < 2 ? 2 : 0 }],
    }));
    const read = group => chartOf("wire_trends", input, () => ({ ...base, series: group }));
    const { data, chart_spec, answer } = await read(series);
    assert.deepEqual([...new Set(data.values.map(row => row.s))].sort(), ["Other", "find", "list", "read"]);
    assert.deepEqual(JSON.parse(chart_spec.encodings.color.sortBy), ["read", "list", "find", "Other"]);
    assert.deepEqual(base.buckets.map(bucket => data.values.filter(row => row.k === bucket.label).reduce((sum, row) => sum + row.n, 0)), [2, 2, 0, 0, 0]);
    assert.deepEqual([...new Set(data.values.map(row => row.k))], base.buckets.map(bucket => bucket.label));
    assert.equal(data.values.length, 5, "one observed zero can also hold the position of its week");
    assert.match(answer, /find: 0% \(0 of 6.*Other: 0% \(0 of 6/s);
    const zero = await read(series.slice(2));
    assert.match(zero.chart_spec.title, /no .*failed/i);
    assert.doesNotMatch(zero.chart_spec.title, /0 of 0|NaN/);
    assert.ok(zero.data.values.every(row => row.n === 0));
    const [first, second] = base.buckets;
    const repeated = await read([
        series[0], { label: "find", calls: 4, points: [first, second].map(bucket => ({ bucket: bucket.from, calls: 2, failed: 0 })) },
        { label: "read-more", calls: 4, points: [first, second].map((bucket, i) => ({ bucket: bucket.from, calls: 2, failed: i })) },
    ]);
    assert.deepEqual(repeated.data.values.filter(row => !row.n && [first.label, second.label].includes(row.k)),
        [{ k: first.label, s: "read-more", n: 0 }, { k: first.label, s: "find", n: 0 }, { k: second.label, s: "find", n: 0 }]);
    for (const failed of [0, 1]) {
        const [a, b] = base.buckets;
        const split = await read([
            { label: "read", calls: 2, points: [{ bucket: a.from, calls: 2, failed }] },
            { label: "Other", calls: 5, points: [{ bucket: a.from, calls: 2, failed: 1 - failed }, { bucket: b.from, calls: 3, failed: 0 }] },
        ]);
        assert.match(split.answer, /14\.3% \(1 of 7 Work IQ tool calls\) failed/);
        assert.ok(split.chart_spec.title.startsWith(`${failed ? "read" : "Other"}: 100% (1 of 1)`));
        assert.deepEqual(JSON.parse(split.chart_spec.encodings.color.sortBy), ["read", "Other"]);
        assert.deepEqual(split.data.values.filter(row => row.k === b.label), [{ k: b.label, s: "Other", n: 0 }]);
        assert.deepEqual(split.data.values.filter(row => row.k === a.label && !row.n), [{ k: a.label, s: failed ? "Other" : "read", n: 0 }]);
        assert.match(split.chart_spec.subtitle, /no calls/i);
    }
});

test("what the model declares the person asked decides the answer's parts, whatever the wording", () => {
    const evidence = { thisWeek: () => ({ from: "2026-12-14", to: "2026-12-16" }) };
    const read = (tool, input, words) => calendarWeek(tool, askedAbout(tool, { days: 30, ...input }), words, evidence);
    // Wordings the old word lists missed, each declared as the tool's description says.
    for (const [tool, asked, flag, value, wordings] of [
        ["wire_query", ["endings"], "dimension", "endings", ["Did my requests finish or stop?", "Were any requests cut off?", "Did any chats get interrupted?"]],
        ["wire_query", ["timing"], "about", "timing", ["How quick are Work IQ calls?", "Are my calls taking a while?"]],
        ["wire_find_failures", ["report"], "reportAsked", true, ["Prepare a ticket-ready summary of failures.", "Summarize the failures so I can file them."]],
        ["wire_find_failures", ["requestId"], "supportId", true, ["Give me the support ID.", "What ID should I give support?"]],
        ["wire_find_failures", ["code"], "valueAsked", ["code"], ["What status did the call get?", "Was it a 404 or a 500?"]],
        ["wire_trends", ["change"], "changeAsked", true, ["Has it gotten worse over time?"]],
        ["wire_collection_status", ["coverage"], "coverageAsked", true, ["Is anything not collected?"]],
        ["wire_eval_patterns", ["followUp"], "followUpAsked", true, ["After errors, did I write another message?", "Did I have to repeat myself after a failure?"]],
        ["wire_eval_patterns", ["retry"], "retryAsked", true, ["When a call failed, did Copilot call it again?", "Did failures get a second attempt?"]],
    ]) for (const words of wordings) {
        assert.deepEqual(read(tool, { asked }, words)[flag], value, `${tool} ${asked}: ${words}`);
        assert.equal(read(tool, { asked: [] }, words)[flag], undefined, `declared without it, the words don't add it: ${words}`);
    }
    for (const [about, flag, wordings] of [["reasoning", "reasoningAsked", ["Why did it choose Work IQ?", "What made Copilot call that tool?", "Explain why Copilot used Work IQ there."]],
        ["failure", "failureAsked", ["What broke in my last request?", "Explain the error in that request."]], ["ending", "endingAsked", ["Did it complete or was it cut off?"]]])
        for (const words of wordings) {
            assert.equal(read("wire_get_interaction", { latest: true, about: [about] }, words)[flag], true, words);
            assert.equal(read("wire_get_interaction", { latest: true, about: ["ids"] }, words)[flag], undefined, words);
        }
    // Calls tried again: the short answer unless the records are declared; one failed call is said in words unless rates are declared.
    const shape = asked => { const flags = read("wire_eval_patterns", { asked }, "Which calls were tried again, and how often?"); return [flags.retrySummary, flags.incidentAsked]; };
    assert.deepEqual([shape(["retry"]), shape(["calls"]), shape(["rates"])], [[true, true], [undefined, true], [true, undefined]]);
    for (const asked of [["rates"], ["calls"], ["calls", "rates"]]) {
        const neutral = read("wire_eval_patterns", { asked }, "Which ones, and how often?");
        assert.deepEqual([neutral.kind, neutral.retryAsked, neutral.retrySummary], [undefined, undefined, undefined]);
    }
    // The rarer facets, on wordings the word lists missed.
    const pair = { a: { days: 7 }, b: { days: 7 }, groupBy: "tool" };
    for (const words of ["What fell the most between the two weeks?", "Where did reliability slip the most?", "Which tool lost the most ground?"])
        assert.equal(read("wire_compare", { ...pair, asked: ["largestDecline"] }, words).movement, "largestDecline", words);
    assert.equal(read("wire_compare", { ...pair, asked: ["largestRise"] }, "Which tool gained the most?").movement, "largestRise");
    assert.equal(read("wire_compare", { ...pair, asked: [] }, "Which tool had the largest decline in success?").movement, undefined, "declared without it, no ranking");
    assert.equal(read("wire_trends", { measures: ["tokens"], asked: ["tokenSplit"] }, "What share of tokens did Copilot write versus read?").tokenSplit, true);
    assert.equal(read("wire_trends", { measures: ["tokens"], usageBy: "model", asked: [] }, "How many tokens?").usageBy, "model", "a usageBy the model passed stays");
    for (const [asked, flags, words] of [[["endedBy"], { dimension: "endedBy" }, "Were requests cancelled by me or by Copilot?"],
        [["endings", "count"], { dimension: "endings", countAsked: true }, "How many requests were cut off?"],
        [["paging", "afterLargeResult"], { dimension: "fetch", afterAsked: true }, "Did it re-fetch once results went to a file?"]]) {
        const got = read("wire_query", { asked }, words);
        assert.deepEqual(Object.fromEntries(Object.keys(flags).map(key => [key, got[key]])), flags, words);
    }
    assert.equal(read("wire_collection_status", { asked: ["version"] }, "Tell me the Work IQ plugin release.").versionOnly, true);
    const weekly = { splitBy: "source", bucket: "week", splitMeasure: "calls" };
    for (const words of ["Weekly failure share by source.", "Show the success rate split by source each week.", "How did each source do per week, failure-wise?"]) {
        assert.equal(read("wire_trends", { ...weekly, asked: [] }, words).splitMeasure, "calls", `a declared split keeps the model's measure: ${words}`);
        assert.notEqual(read("wire_trends", weekly, words).splitMeasure, "calls", `undeclared, the words still decide: ${words}`);
    }
    for (const [about, flag, words] of [["pageMarker", "pageMarkerAsked", "Did the earlier result offer more pages?"], ["resultMetadata", "resultMetadataAsked", "Which paths did it ask for?"],
        ["chatErrors", "chatErrorsAsked", "Did the chat hit an error?"], ["elapsed", "elapsedAsked", "How long until Copilot replied?"], ["failure", "failureMentioned", "Did anything go wrong?"]])
        assert.equal(read("wire_get_interaction", { latest: true, about: [about] }, words)[flag], true, words);
    // Source coverage: declared on the follow-up, whatever its words; declared without it, never inferred.
    for (const words of ["Does that cover every call?", "Are all my calls in those two groups?", "Is anything outside the app and the command line?"]) {
        const guard = createCompletionGuard();
        guard.userMessage({ content: "Compare the app with the command line." });
        const side = origins => ({ period: { ...later, timeZone }, filters: { origins } });
        guard.toolResult(JSON.stringify({ a: side(["app"]), b: side(["cli-windows", "cli-wsl"]) }), "wire_compare");
        guard.userMessage({ content: words });
        assert.ok(guard.withSourceCoverage("wire_query", { ...later, asked: ["coverage"] }).sourceCoverage, words);
        assert.equal(guard.withSourceCoverage("wire_query", { ...later, asked: [] }).sourceCoverage, undefined, words);
    }
});

test("failure replies distinguish the request, call start and recorded end without inventing a failure instant", async () => {
    const row = { scenarioId: "s", sourceSessionId: "c", toolCallId: "a", tool: "workiq-fetch", endpoint: { path: "/plans" },
        outcome: "failure", startedAt: "2026-12-11T10:04:02Z", durationMs: 4000,
        failureReading: { message: "Resource missing.", returned: [{ status: 404 }], requestId: "id-a" } };
    const call = { toolCallId: "a", startedAt: row.startedAt, completedAt: "2026-12-11T10:04:06Z" };
    const scenario = { scenarioId: "s", sourceSessionId: "c", interactionBookmark: `interaction-bookmark-v2-${"a".repeat(32)}`,
        userPrompt: { text: "Read the plan.", sourceTimestamp: "2026-12-11T10:01:00Z" }, capturedAt: "2026-12-11T10:15:00Z", toolCalls: [call] };
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone: "UTC", locale: "en-US" }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot")
            ? { revision: 1, scenarios: [scenario], analytics: { calls: [row], totals: totals(1, 0) } } : {}) });
    const read = async (asked, words = "What happened?") => {
        const input = calendarWeek("wire_find_failures", { ...later, asked, details: true }, words, source);
        const result = await toolResult("wire_find_failures", input, () => source.findFailures(input));
        return resultData(result.textResultForLlm);
    };
    const report = await read(["report"]);
    const line = report.parts[0].line;
    assert.match(line, /asked Dec 11, 10:01 AM · started Dec 11, 10:04:02 AM, ended Dec 11, 10:04:06 AM/);
    assert.match(line, /returned entry with HTTP 404.*no call HTTP status.*record=interaction-bookmark/);
    assert.equal(report.failures[0].completedAt, call.completedAt);
    assert.doesNotMatch(JSON.stringify(report), /failed at|failedAt/i);
    assert.match((await read(["time"])).opening, /failure time.*not recorded.*started Dec 11, 10:04:02 AM, ended Dec 11, 10:04:06 AM/is);
    const clock = await read(["one", "time", "requestId"], "Which timestamp identifies the error?");
    assert.match(clock.opening, /^\*\*The exact failure time.*not recorded separately.*call start or end.*id-a/is);
    assert.match(clock.closingSentence, /exact failure time.*not recorded separately/i);
    scenario.toolCalls.push({ ...call, completedAt: "2026-12-11T10:14:00Z" });
    assert.doesNotMatch((await read(["time"])).opening, /ended|10:14|10:04:06/, "conflicting copies cannot supply an end");
    scenario.toolCalls.pop();
    delete call.completedAt;
    delete scenario.userPrompt.sourceTimestamp;
    const legacy = await read(["time"]);
    assert.match(legacy.parts[0].line, /started Dec 11, 10:04:02 AM/);
    assert.doesNotMatch(legacy.parts[0].line, /asked Dec|10:04:06|10:15|failed at/i, "no duration-derived end or fallback asked time");
    row.startedAt = null;
    assert.match((await read(["time"])).opening, /start and end not recorded/);
});

test("one failed call reads as that call, and a question about when keeps the short answer with the times", async () => {
    const reason = "The plan store is busy.";
    const call = (i, tool, outcome, minute) => ({ scenarioId: "s", sourceSessionId: "c", toolCallId: `t${i}`, tool, endpoint: { path: "/plans" }, outcome,
        startedAt: `2026-12-11T10:${minute}:00Z`, ...(outcome === "failure" && { status: 503, failureReading: { status: 503, codes: ["PlanBusy"], message: reason, requestId: `id-${i}` } }) });
    let rows = [];
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T03:00:00Z"),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot")
            ? { revision: 1, scenarios: [{ scenarioId: "s", sourceSessionId: "c", interactionBookmark: `interaction-bookmark-v2-${"e".repeat(32)}`, userPrompt: { text: "Check the plans." }, toolCalls: rows.map(({ toolCallId }) => ({ toolCallId })) }],
                analytics: { calls: rows, totals: totals(rows.length, rows.filter(row => row.outcome === "success").length) } } : {}) });
    const ready = async (tool, words, input = {}) => {
        const options = calendarWeek(tool, { ...later, tool: "workiq-fetch", ...input }, words, source);
        const result = await toolResult(tool, options, () => tool === "wire_find_failures" ? source.findFailures(options) : source.evalPatterns(options));
        return result.textResultForLlm;
    };
    rows = [call(0, "workiq-fetch", "failure", "00"), call(1, "workiq-fetch", "success", "05")];
    for (const words of ["Was the failed workiq-fetch call tried again?", "After my fetch call failed, did it try again?", "Did Copilot retry that failure?",
        "Was the failed call retried, and did it work?", "The fetch call that failed on Dec 11, was it tried again? Give its error and ID."]) {
        const text = (await ready("wire_eval_patterns", words)).split(DATA_MARK)[0];
        assert.match(text, /\*\*First match: completed \(path and order unknown\)\.\*\*.*What failed:\*\* workiq-fetch \/plans \(.*HTTP 503, code PlanBusy\).*The plan store is busy.*id-0/s, words);
        assert.doesNotMatch(text, /```chart|1 of 1/, words);
    }
    for (const words of ["Why did the workiq-fetch call fail?", "What went wrong with my fetch call?", "Why did it fail?", "Explain the failure.", "What caused the error?"]) {
        const sent = resultData(await ready("wire_find_failures", words, { asked: ["one"] }));
        assert.match(sent.parts[0].line, /^\*\*workiq-fetch \/plans failed \(HTTP 503, code PlanBusy\)\.\*\*.*The plan store is busy.*id-0/s, words);
    }
    rows = [call(0, "workiq-fetch", "failure", "00"), call(1, "workiq-fetch", "failure", "02"), call(2, "workiq-fetch", "success", "05")];
    const times = (await ready("wire_eval_patterns", "How long after each failure was the same call tried again?", { repeatTimes: true })).split(DATA_MARK)[0];
    assert.match(times, /had a later match.*\*\*Each failed call:\*\*.*started Dec 11, 2:00:00 AM/s);
    assert.doesNotMatch(times, /PlanBusy|The plan store is busy|Work IQ request ID/, "times, not a failure log");
});

test("a failure list keeps tools that were used but never failed as empty rows", async () => {
    const rows = [["workiq-fetch", "failure", 503], ["workiq-fetch", "failure", 404], ["workiq-ask", "failure", 504], ["workiq-search_paths", "success"], ["workiq-search_paths", "success"]]
        .map(([tool, outcome, status], i) => ({ scenarioId: `s${i}`, sourceSessionId: "c", toolCallId: `t${i}`, tool, endpoint: tool === "workiq-fetch" ? { path: `/p${i}` } : null,
            outcome, startedAt: `2026-12-11T10:0${i}:00Z`, ...(status && { status, failureReading: { status, message: `Recorded ${status}.` } }) }));
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T03:00:00Z"),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot")
            ? { revision: 1, scenarios: rows.map(({ scenarioId, toolCallId }) => ({ scenarioId, toolCalls: [{ toolCallId }] })), analytics: { calls: rows, totals: totals(rows.length, 2) } } : {}) });
    const input = calendarWeek("wire_find_failures", later, "Which calls failed and why?");
    const { guided } = await toolResult("wire_find_failures", input, () => source.findFailures(input));
    assert.match(guided.whereLine, /workiq-fetch 66\.7% \(2 of 3.*workiq-ask 33\.3% \(1 of 3.*workiq-search_paths 0% \(0 of 3\): none of its 2 calls failed\.$/);
    const bars = JSON.parse(guided.chartBlock.split("\n")[1]).data.values;
    assert.deepEqual(bars.at(-1), { k: "workiq-search_paths · no failures", n: 0 }, "the never-failed tool is the last, empty bar");
    assert.match(guided.closingSentence, /66\.7% \(2 of 3\) of failures/, "an empty row never changes which tool had the most failures");
    for (const row of rows.filter(row => row.status)) Object.assign(row, { failureReason: `reason-${row.status}`, failureTitle: `Recorded ${row.status}` });
    for (const asked of [["overview"], ["report"]]) {
        if (asked[0] === "report") rows.splice(0, 2);
        const request = calendarWeek("wire_find_failures", { ...later, asked }, "What happened?");
        const { textResultForLlm } = await toolResult("wire_find_failures", request, () => source.findFailures(request));
        const answer = resultData(textResultForLlm);
        const spec = JSON.parse(answer.chartBlock.split("\n")[1]);
        if (request.overviewAsked) {
            assert.match(spec.field_display_names.k, /reason.*tools.*no failures/i);
            const only = await source.findFailures(request);
            only.failedByTool = only.failedByTool.filter(tool => tool.count);
            const reasons = await chartOf("wire_find_failures", request, () => only);
            assert.equal(reasons.field_display_names.k, "Reason");
        }
        assert.deepEqual(spec.data.values.at(-1), { k: "workiq-search_paths · no failures", n: 0 });
        assert.equal(spec.data.values.reduce((n, row) => n + row.n, 0), rows.length - 2);
        assert.match(spec.chart_spec.subtitle, /Dec 15 \(so far\)/);
        assert.match(answer.opening, /so far|isn't over/);
    }
});

test("where and version questions name each failure once under its reason; anything else keeps the full record", async () => {
    const kinds = [["delivery", "Not delivered to Work IQ", null], ["service", "Service error", "InternalError"], ["access", "Access refused", "accessDenied"]];
    const id = i => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, card = i => `record=interaction-bookmark-v2-${String(i).padStart(32, "0")}`;
    const failure = (i, change = {}) => { const [kind, title, code] = kinds[i % 3];
        return { scenarioId: `s${i}`, sourceSessionId: `c${i % 2}`, toolCallId: `t${i}`, tool: "workiq-fetch", endpoint: { path: `/p${i}` }, outcome: "failure", startedAt: `2026-12-11T10:${String(i).padStart(2, "0")}:00Z`, endedAt: `2026-12-11T10:${String(i).padStart(2, "0")}:05Z`,
            status: 500, advice: { repeat: "lookup", subject: "lookup" }, failureReason: kind, failureTitle: title, ...(code && { failureCode: code }), failureReading: { status: 500, message: `Invented reason ${i % 3}.`, ...(code && { codes: [code], requestId: id(i) }) }, ...change }; };
    const source = failures => { const rows = [...failures, { ...failure(99), startedAt: "2026-12-11T11:00:00Z", endedAt: "2026-12-11T11:00:05Z", endpoint: { path: "/fine" }, outcome: "success", status: 200, failureReason: undefined, failureTitle: undefined, failureReading: undefined }], count = failures.length;
        return createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-16T03:00:00Z"),
            fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot") ? { revision: 1,
                scenarios: rows.map(row => ({ scenarioId: row.scenarioId, sourceSessionId: row.sourceSessionId, interactionBookmark: `interaction-bookmark-v2-${row.scenarioId.slice(1).padStart(32, "0")}`, chatSetup: { copilotVersion: row.sourceSessionId === "c0" ? "1.0.0" : "2.0.0" },
                    toolCalls: [{ toolCallId: row.toolCallId }], userPrompt: { text: `Private prompt ${row.scenarioId}`, sourceTimestamp: row.startedAt },
                    failureFacts: row.outcome === "failure" ? { failures: [{ toolCallIds: [row.toolCallId], tool: row.tool, kind: row.failureReason, ...(row.limit && { limit: row.limit }) }] } : null })),
                analytics: { unit: "Work IQ tool calls", calls: rows, totals: totals(count + 1, 1), copilotFacts: { version: 2, calls: count, kept: { count, of: count }, notKept: { count: 0, of: count }, notRecorded: { count: 0, of: count },
                    chats: { count: 2, kept: { count: 2 }, notKept: { count: 0 }, copilotVersions: ["1.0.0", "2.0.0"].map(label => ({ label, count: 1, of: 2 })), effort: [] } } } } : {}) }); };
    const several = (count, change) => Array.from({ length: count }, (_, i) => failure(i, change));
    const times = (text, part) => text.split(part).length - 1;
    const find = async (failures, fields, words = "Tell me about the failures.") => { const input = calendarWeek("wire_find_failures", { ...later, ...fields }, words);
        const { textResultForLlm, guided } = await toolResult("wire_find_failures", input, () => source(failures).findFailures(input));
        const sent = resultData(textResultForLlm); return { sent, guided, short: Boolean(sent.failuresByReason), text: [sent.opening, sent.whereLine, ...(sent.failuresByReason ?? []), ...(sent.parts ?? []).map(part => part.line), ...(sent.otherParts ?? [])].join("\n") }; };
    for (const count of [7, 9]) {
        const { sent, short, text } = await find(several(count), { asked: ["overview"] });
        assert.ok(short && !sent.parts && !sent.groups && !sent.continueWith, "one complete result, with no second copy of the failures");
        for (let i = 0; i < count; i++) { assert.equal(times(text, `**workiq-fetch /p${i}, Dec 11**`), 1); assert.equal(times(text, card(i)), 1, "every card is linked once"); }
        for (const i of [0, 1, 2]) assert.equal(times(text, `"Invented reason ${i}."`), 1, "each recorded error is said once");
        assert.equal(times(text, "Lookup only. The request may include other actions."), 3, "each reason carries its repeat risk");
        assert.doesNotMatch(text, /What you can do:|Ask Copilot to repeat/);
        assert.doesNotMatch(text, /Private prompt|\) of failures$|started Dec/m);
    }
    // One group of six calls keeps every card and every request ID.
    const six = several(18).filter((_row, i) => i % 3 === 1).map(row => ({ ...row, endpoint: { path: "/same" } }));
    const grouped = await find(six, { asked: ["overview"] });
    assert.ok(grouped.short);
    for (const row of six) { const i = row.scenarioId.slice(1); assert.equal(times(grouped.text, card(i)), 1); assert.equal(times(grouped.text, id(i)), 1); }
    // The same kind and repeat risk never merge different recorded errors.
    const errors = await find(several(12).filter((_row, i) => i % 3 === 1).map((row, i) => ({ ...row, failureReading: { ...row.failureReading, message: `Invented detail ${i}.` } })), { asked: ["overview"] });
    assert.equal(errors.sent.failuresByReason.length, 4);
    for (let i = 0; i < 4; i++) assert.equal(times(errors.text, `"Invented detail ${i}."`), 1);
    // Different days, and an ID only one call recorded: each stays beside its own card.
    const spread = await find([failure(1, { endpoint: { path: "/same" }, failureReading: { status: 500, message: "Invented reason 1." } }),
        failure(4, { endpoint: { path: "/same" }, failureCode: undefined, startedAt: "2026-12-12T10:00:00Z", endedAt: "2026-12-12T10:00:05Z", failureReading: { status: 500, message: "Invented reason 1.", requestId: id(4) } })], { asked: ["overview"] });
    assert.match(spread.text, new RegExp(`\\(2 calls\\)\\*\\* · Dec 12, Work IQ request ID ${id(4)} \\[Open in WIRE 1\\]\\([^)]*${card(4)}\\); Dec 11, no Work IQ request ID recorded \\[Open in WIRE 2\\]\\([^)]*${card(1)}\\)`));
    // The same with an error text that quotes only one of the IDs.
    const quoting = { status: 500, message: `Invented reason, request ${id(1)}.` };
    const pair = [failure(1, { endpoint: { path: "/same" }, failureCode: undefined, failureReading: { ...quoting, requestId: id(1) } }), failure(4, { endpoint: { path: "/same" }, failureCode: undefined, failureReading: { ...quoting, requestId: id(4) } })];
    const quoted = (await find(pair, { asked: ["overview"] })).text;
    assert.match(quoted, new RegExp(`Work IQ request ID ${id(4)} \\[Open in WIRE 1\\][^;]*; Work IQ request ID ${id(1)} \\[Open in WIRE 2\\]`));
    assert.doesNotMatch(quoted, /no Work IQ request ID/);
    // An item's own identifier in the error text is no request ID, and calls on one card say how many share an entry.
    const item = i => ({ failureCode: undefined, failureReading: { status: 500, message: "No item ffffffff-ffff-4fff-8fff-ffffffffffff.", ...(i === 1 && { requestId: id(1) }) } });
    assert.match((await find([failure(1, item(1)), failure(4, item(4))], { asked: ["overview"] })).text, /\/p4, Dec 11\*\* · no Work IQ request ID recorded \[Open/);
    const onCards = (...calls) => failuresByReason("wire_find_failures", { asked: ["overview"] }, [{ tool: "workiq-fetch", when: "Dec 11", count: 3, message: "Invented reason.", limits: [null],
        members: calls.map(([card, requestId]) => ({ day: "Dec 11", evidenceUrl: `http://wire.invalid/${card}`, failure: { requestId } })) }], { room: 9999 })[0];
    assert.match(onCards([1, "a"], [1, "a"], [1]), /Work IQ request ID a \(2 calls\) and no Work IQ request ID recorded \[Open in WIRE\]/);
    assert.match(onCards([1, "a"], [1, "a"], [2]), /Work IQ request ID a \(2 calls\) \[Open in WIRE 1\][^;]*; no Work IQ request ID recorded \[Open in WIRE 2\]/);
    assert.match(onCards([1], [2], [2]), /· \[Open in WIRE 1\][^;]*; 2 calls \[Open in WIRE 2\]/);
    // Several calls behind one operation keep their share when the list above doesn't give it.
    const partly = await find([failure(1, { endpoint: { path: "/same" } }), failure(4, { endpoint: { path: "/same" } }), failure(7)], { asked: ["overview"] });
    assert.match(partly.text, /\/same, Dec 11 \(66\.7%, 2 of 3 failed calls\)\*\*/);
    // WIRE's note stays with its reason. Different limits require the full record.
    const note = "It doesn't show whether the change was made before the wait ended, so check the item before asking again.";
    const waited = (i, tool, limit) => failure(i, { tool, failureReason: "timeout", failureTitle: "Timed out", failureCode: undefined, failureReading: { status: 504, message: "Timed out." }, ...(limit && { limit: note }) });
    const changes = await find([waited(0, "workiq-create_entity", true), waited(1, "workiq-update_entity", true)], { asked: ["overview"] });
    assert.ok(changes.short);
    assert.doesNotMatch(changes.text, /What you can do:/);
    assert.equal(times(changes.text, note), 1);
    for (const requestId of [undefined, id(0)]) { const [change, read] = [waited(0, "workiq-create_entity", true), waited(1, "workiq-fetch")];
        assert.equal((await find([{ ...change, failureReading: { ...change.failureReading, ...(requestId && { requestId }) } }, read], { asked: ["overview"] })).short, false); }
    // A status only the returned entry recorded is never said as the call's own.
    const entry = await find([failure(1, { status: null, failureReading: { message: "Invented reason 1.", codes: ["InternalError"], returned: [{ status: 503 }] } }), failure(0)], { asked: ["overview"] });
    assert.match(entry.text, /a returned entry with HTTP 503; the call says "Invented reason 1\."/);
    assert.equal((await find([], { asked: ["overview"] })).sent.totals.failed, 0, "no failures is still an answer");
    // Too much for one result, per-call details, any other question or nothing declared: the full record.
    for (const count of [1, 50]) assert.equal((await find(several(count), { asked: ["overview"] })).short, false);
    const busy = await find(several(50), { asked: ["overview"] });
    assert.match(busy.text, /2% \(1 of 50\)/, "a paged list keeps each failure's share");
    for (const count of [20, 30, 40, 50]) { const { sent, short } = await find(several(count), { asked: ["overview"] });
        assert.ok(!Object.keys(sent).some(key => key.endsWith("LeftOut")), "nothing is cut to fit"); if (short) assert.equal(times(sent.failuresByReason.join("\n"), "[Open in WIRE]"), count); }
    assert.equal((await find(several(4), { asked: ["overview"], details: true })).short, false);
    for (const asked of [["overview", "one"], ["overview", "list"], ["overview", "report"], ["requestId"], ["requestId", "code"], ["list"], ["errors"], undefined]) {
        const { short, text } = await find(several(4), asked && { asked });
        assert.equal(short, false, String(asked));
        assert.match(text, /Invented reason 0\..*Lookup only\. The request may include other actions\..*Private prompt s0/s);
    }
    const three = (await find(several(3), { asked: ["list"] })).text;
    assert.match(three, /Service error 33\.3% \(1.*Invented reason 1\./s);
    assert.doesNotMatch(three, /\) of failures$/m, "a share the list by tool and reason already gives isn't repeated under the failure");
    assert.match((await find(several(4), { asked: ["list"] })).text, /25% \(1 of 4\) of failures$/m, "one of two with that reason has a share nothing else gives");
    const query = async (failures, fields, words = "Break the failures down.") => { const input = calendarWeek("wire_query", { ...later, ...fields }, words);
        const { textResultForLlm, guided } = await toolResult("wire_query", input, () => source(failures).query(input)); return { sent: textResultForLlm, text: guided.answerBlock }; };
    const failuresOnly = { filters: { outcomes: ["failure"] } };
    const versions = (await query(several(4), { asked: ["version", "breakdown"], groupBy: "tool", ...failuresOnly })).text;
    assert.match(versions, /\/p0, Dec 11\*\* · Copilot at chat start: 1\.0\.0 · \[Open in WIRE\]/);
    assert.match(versions, /\/p1, Dec 11\*\* · Copilot at chat start: 2\.0\.0 · \[Open in WIRE\]\([^)]+\) · WIRE: Service error; error code InternalError, HTTP 500, "Invented reason 1\."/);
    assert.doesNotMatch(versions, /Private prompt|What you can do|not a mapping|Lookup only|may already have been sent or changed|Work IQ request ID/);
    const both = (await query(several(4), { asked: ["version", "failures"], groupBy: "tool", ...failuresOnly })).text;
    for (const i of [1, 2]) assert.equal(times(both, id(i)), 1, "asked about the failures too, their request IDs stay");
    assert.equal(times(both, "Lookup only. The request may include other actions."), 3);
    // A long daily breakdown leaves no room for the list: the form that is cut to fit, never a result too long to read.
    const daily = Array.from({ length: 36 }, (_, i) => failure(i, { tool: "workiq-fetch", failureReason: "service", failureTitle: "Service error", failureReading: { status: 500, message: "Invented reason." } }));
    const days = Array.from({ length: 52 }, (_, i) => new Date(Date.UTC(2026, 9, 25 + i)).toISOString().slice(0, 10));
    const longInput = calendarWeek("wire_query", { from: days[0], to: days.at(-1), asked: ["failures", "breakdown"], groupBy: "tool", bucket: "day" }, "Break the failures down by day.");
    const read = await source(daily).query(longInput);
    assert.ok(Object.getOwnPropertySymbols(read.failures).length, "short enough to list on its own");
    const { textResultForLlm: long } = await toolResult("wire_query", longInput, async () => ({ ...read,
        timeSeries: { bucket: "day", points: days.map(day => ({ from: day, to: day, calls: 1, succeeded: 0, failed: 1, noResultRecorded: 0, successPercent: 0 })) } }));
    assert.ok(Buffer.byteLength(long) <= 18_000, `${Buffer.byteLength(long)} bytes`);
    assert.match(long, /Private prompt/);
    // Two versions behind one group: only the full record says which call had which.
    const same = [0, 3].map(i => failure(i, { endpoint: { path: "/same" } }));
    assert.match((await query(same, { asked: ["version"], groupBy: "tool", ...failuresOnly })).text, /Private prompt s0[^\n]*1\.0\.0[^]*Private prompt s3[^\n]*2\.0\.0/);
    const byTool = await query(several(4), { asked: ["breakdown", "failures"], groupBy: "tool" });
    assert.match(byTool.text, /\/p1, Dec 11\*\* · Work IQ request ID 00000000-0000-4000-8000-000000000001 \[Open in WIRE\]/);
    assert.equal(times(byTool.text, "Lookup only. The request may include other actions."), 3);
    assert.doesNotMatch(byTool.text, /reconnect Work IQ|What you can do/);
    assert.doesNotMatch(byTool.sent, /Private prompt/, "nor in the data beside the answer");
    assert.match((await query(several(4), { groupBy: "tool" })).text, /Private prompt s0/, "nothing declared keeps the full record");
});

test("asked to break failures down, the answer opens with where they were and keeps everything else", async () => {
    const reading = "Work IQ tool calls, Dec 9 to Dec 15, Los Angeles time.";
    // Each group: its calls, then how many failed.
    const facts = (groups, change = {}) => { const sum = index => Object.values(groups).reduce((total, group) => total + group[index], 0);
        return { countUnit: "Work IQ tool calls", groupBy: "workload", period: { ...later, timeZone }, filters: { ...later }, totals: { calls: sum(0), succeeded: sum(0) - sum(1), failed: sum(1), noResultRecorded: 0 },
            groups: Object.entries(groups).map(([label, [count, failed]]) => ({ label, calls: count, succeeded: count - failed, failed })), wireUrl: "http://wire.invalid/analyze?from=2026-12-09&to=2026-12-15", ...change }; };
    const answer = async (result, fields = {}, words = "Which were behind my failures?") => { const input = calendarWeek("wire_query", { ...later, groupBy: result.groupBy, asked: ["breakdown", "failures"], ...fields }, words);
        return (await toolResult("wire_query", input, async () => result)).guided; };
    const opening = async (...given) => (await answer(...given)).answerBlock.split("\n\n")[0].replace(` ${reading}`, "");
    const services = { Mail: [25, 3], People: [17, 0], Discovery: [12, 2], Files: [4, 1] };
    const whole = await answer(facts(services)), [first, overall, list] = whole.answerBlock.split("\n\n");
    assert.equal(first, `The most failures were in Mail: 50% (3 of 6), then Discovery 33.3% (2 of 6) and Files 16.7% (1 of 6). ${reading}`, "exactly half isn't most of them");
    assert.match(overall, /^Overall, 10\.3% \(6 of 58 Work IQ tool calls\) failed, and 89\.7%.*Too few calls to judge reliability\.$/);
    assert.match(list, /^- Mail: .*\n- People: .*0% \(0 of 6\) of the failed calls\n- Discovery: .*\n- Files: /);
    assert.equal(whole.closingSentence, "Dec 9 to Dec 15: 10.3% (6 of 58 Work IQ tool calls) failed.");
    for (const [groups, expected] of [
        [{ Mail: [9, 3], Files: [8, 2] }, "Most failures were in Mail: 60% (3 of 5), then Files 40% (2 of 5)."],
        [{ Mail: [9, 2], Discovery: [8, 2], Files: [7, 1] }, "The most failures were in Mail and Discovery: 40% (2 of 5) each, then Files 20% (1 of 5)."],
        [{ Mail: [9, 1], Files: [8, 1], Teams: [3, 0] }, "The failures were split equally between Mail and Files: 50% (1 of 2) each."],
        [{ "- a: **b**": [9, 1], Files: [8, 1] }, "The failures were split equally between - a: **b** and Files: 50% (1 of 2) each."],
        [{ Mail: [9, 2], Files: [8, 2], Teams: [7, 2], Tasks: [6, 2], Notes: [5, 2], People: [4, 1] }, "The most failures were in Mail, Files, Teams and 2 more: 18.2% (2 of 11) each, then the rest 9.1% (1 of 11)."],
        [{ Mail: [10, 3] }, "All failures were in Mail: 100% (3 of 3)."],
        [{ Mail: [10, 1] }, "The only failure was in Mail."],
        [{ Mail: [9, 3], Files: [8, 0] }, "All failures were in Mail: 100% (3 of 3)."],
        [{ Mail: [9, 1], Files: [8, 0] }, "The only failure was in Mail."],
        [{ Mail: [9, 4], Files: [8, 3], Teams: [7, 1], Tasks: [6, 1], Notes: [5, 1] }, "The most failures were in Mail: 40% (4 of 10), then Files 30% (3 of 10), Teams 10% (1 of 10) and the rest 20% (2 of 10)."],
        [{ "Unidentified service": [9, 2], Files: [8, 1], "- a: **b**": [7, 1] }, "The most failures were in Unidentified service: 50% (2 of 4), then Files 25% (1 of 4) and - a: **b** 25% (1 of 4)."],
    ]) assert.equal(await opening(facts(groups)), expected);
    // One group with no list of its own still gets a ready answer.
    const single = await answer(facts({ "Model A": [10, 2] }, { groupBy: "model" }));
    assert.match(single.answerBlock, /^All failures were with Model A: 100% \(2 of 2\)\. Work IQ tool calls by the response model[^\n]*\n\nOverall, 20% \(2 of 10 Work IQ tool calls\) failed, and 80%[^\n]*$/);
    // An answer that already opens with a finding keeps it, as its closing does.
    assert.match(await opening(facts({ "workiq-fetch": [20, 1], "workiq-ask": [5, 2] }, { groupBy: "tool" })), /^workiq-fetch had the most calls: /);
    assert.equal(await opening(facts({ "workiq-fetch": [5, 1], "workiq-ask": [5, 2] }, { groupBy: "tool" })), "Most failures were with workiq-ask: 66.7% (2 of 3), then workiq-fetch 33.3% (1 of 3).");
    const visible = facts({ Mail: [8, 2], Files: [8, 1] });
    assert.equal(await opening({ ...visible, hidden: "Some activity is hidden.", groups: [], visibleOnly: { totals: visible.totals, byService: visible.groups, byTool: [] } }), "Most failures among visible calls were in Mail: 66.7% (2 of 3), then Files 33.3% (1 of 3).");
    // Groups not listed: named together when none of them could have the most, otherwise nothing is claimed.
    const unlisted = failed => { const result = facts({ Mail: [9, 3], Files: [8, 1] }); return { ...result, totals: { ...result.totals, calls: 27, succeeded: 23 - failed, failed: 4 + failed }, otherGroup: { calls: 10, succeeded: 10 - failed, failed } }; };
    assert.equal(await opening(unlisted(2)), "The most failures were in Mail: 50% (3 of 6), then Files 16.7% (1 of 6) and the rest 33.3% (2 of 6).");
    assert.match(await opening(unlisted(3)), /^Overall, /);
    // Any other question, scope or count that can't settle it keeps the overall rate first.
    for (const [result, fields] of [[facts(services), { asked: ["breakdown"] }], [facts(services), { asked: ["failures"] }], [facts(services), { asked: ["breakdown", "count", "failures"] }], [facts(services, { filters: { ...later, sourceSessionIds: ["local-id"] } })], [facts(services), { asked: undefined }], [facts(services), { groupBy: undefined }],
        [facts({ Mail: [9, 0], Files: [8, 0] })], [facts(services, { filters: { ...later, tools: ["workiq-fetch"] } })], [facts(services, { totals: { calls: 58, succeeded: 51, failed: 7, noResultRecorded: 0 } })]])
        assert.match(await opening(result, fields), /^Overall, /, JSON.stringify(fields));
    // Near the size limit the usual opening returns before anything else is cut.
    const seen = new Set();
    for (let length = 9_000; length < 17_500; length += 100) {
        const input = calendarWeek("wire_query", { ...later, groupBy: "workload", asked: ["breakdown", "failures"] }, "Which were behind my failures?");
        const sent = (await toolResult("wire_query", input, async () => facts(services, { caveats: ["x".repeat(length)] }))).textResultForLlm;
        seen.add(sent.includes("The most failures were in Mail") ? "new" : "usual");
        if (sent.includes("The most failures were in Mail")) assert.ok(Buffer.byteLength(sent) <= 18_000 && sent.includes("x".repeat(length)));
    }
    assert.deepEqual([...seen], ["new", "usual"]);
});

test("asked which services were behind the failures, each failure listed names its own and Discovery is explained once", async () => {
    // A failed call: its service, its error, and anything else recorded. Rows come newest first in the answer.
    const failed = (workload, message, extra = {}) => ({ workload, message, tool: "workiq-fetch", outcome: "failure", ...extra });
    const read = async (rows, fields = {}, { hidden = [], tool = "wire_query", readings = { Unknown: { label: "Unidentified service" } } } = {}) => {
        const calls = rows.map(({ message, id, card = null, pad = 0, ...row }, i) => ({ scenarioId: `${card ?? i}`, sourceSessionId: "c", toolCallId: `t${i}`, endpoint: { path: "/plans" }, startedAt: `2026-12-11T10:0${i}:00Z`,
            ...(row.outcome === "failure" && { failureTitle: "Service error", status: 500, failureReading: { message: message + "x".repeat(pad), status: 500, requestId: id } }), ...row }));
        const totals = list => ({ total: list.length, success: list.filter(row => row.outcome === "success").length, failure: list.filter(row => row.outcome === "failure").length, unknown: 0 });
        const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone: "UTC", locale: "en-US" }), now: () => new Date("2026-12-15T12:00:00Z"),
            hiddenCards: () => ({ refs: new Set(hidden.map(id => `card-${id.padStart(32, "0")}`)), unknown: false }),
            fetchImpl: async (url, { body } = {}) => {
                if (!url.endsWith("/api/snapshot")) return Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : {});
                const { groupBy = "tool", filters = {} } = JSON.parse(body), key = groupBy === "workload" ? "workload" : "tool", shown = calls.filter(row => (!filters.workloads || filters.workloads.includes(row.workload)) && (!filters.outcomes || filters.outcomes.includes(row.outcome)));
                return Response.json({ revision: 1, analytics: { unit: "Work IQ tool calls", groupBy, calls: shown, totals: totals(shown), groups: [...new Set(shown.map(row => row[key]))].map(id => { const own = shown.filter(row => row[key] === id); return { id, label: id, count: own.length, ...totals(own) }; }),
                    serviceReadings: readings },
                    scenarios: [...new Set(shown.map(row => row.scenarioId))].map(id => ({ scenarioId: id, sourceSessionId: "c", cardVisibilityRef: `card-${id.padStart(32, "0")}`, interactionBookmark: `interaction-bookmark-v2-${id.padStart(32, "0")}`, userPrompt: { text: "Find", sourceTimestamp: "2026-12-11T09:59:00Z" },
                        toolCalls: shown.filter(row => row.scenarioId === id).map(({ toolCallId }) => ({ toolCallId })), failureFacts: { failures: shown.filter(row => row.scenarioId === id && row.outcome === "failure").map(({ toolCallId, tool }) => ({ toolCallIds: [toolCallId], kind: "service", tool, operation: "/plans" })) } })) });
            } });
        const input = calendarWeek(tool, { from: "2026-12-11", to: "2026-12-12", ...(tool === "wire_query" && { groupBy: "workload" }), asked: ["breakdown", "failures"], ...fields }, "Which services were behind my failures, and what should I do about each one?", source);
        const { textResultForLlm: text } = await toolResult(tool, input, () => tool === "wire_query" ? source.query(input) : source.findFailures(input)), list = text.split("**Why calls failed:**")[1]?.split("\n\n")[0] ?? "";
        // What stands between each failure's name and its error, without the links.
        return { text, labels: list.split("\n").filter(line => /^ *- \*\*/.test(line)).map(line => line.replace(/^.*?\*\* · /, "").replace(/ · (?:WIRE: )?Service error.*$/, "").replace(/\]\([^)]*\)/g, "]")) };
    };
    const explained = "Discovery (finds available API paths, schemas or agents; it does not run the data operation)", worked = { workload: "Teams", tool: "workiq-fetch", outcome: "success" };
    const several = [failed("Mail", "One."), failed("Discovery", "Two."), failed("Discovery", "Three."), failed("Unknown", "Four."), worked];
    for (const asked of [["breakdown", "failures"], ["failures"]])
        assert.deepEqual((await read(several, { asked })).labels, ["Unidentified service · [Open in WIRE]", `${explained} · [Open in WIRE]`, "Discovery · [Open in WIRE]", "Mail · [Open in WIRE]"]);
    // One service is named once, for all of them.
    assert.deepEqual((await read([failed("Mail", "One."), failed("Mail", "Two."), worked])).labels, ["all failures here: Mail · [Open in WIRE]", "[Open in WIRE]"]);
    assert.deepEqual((await read([failed("Mail", "One."), failed("Mail", "One."), worked])).labels, ["Mail · [Open in WIRE 1] [Open in WIRE 2]"]);
    // The same error from two services keeps each service beside its own card and request ID.
    assert.deepEqual((await read([failed("Mail", "One.", { id: "id-mail" }), failed("Discovery", "One.", { id: "id-find" })])).labels, [`${explained}, Work IQ request ID id-find [Open in WIRE 1]; Mail, Work IQ request ID id-mail [Open in WIRE 2]`]);
    assert.deepEqual((await read([failed("Mail", "One.", { id: "id-mail", card: 7 }), failed("Files", "One.", { id: "id-files", card: 7 })])).labels, ["Files, Work IQ request ID id-files and Mail, Work IQ request ID id-mail [Open in WIRE]"]);
    // Two categories that read the same are never merged or taken for each other: then none is named, in either order.
    const twins = [failed("Mail", "One.", { card: 7 }), failed("Discovery", "One.", { card: 7 })], alike = { readings: { Mail: { label: "Discovery" } } };
    for (const rows of [twins, twins.toReversed()]) assert.deepEqual((await read(rows, {}, alike)).labels, ["[Open in WIRE]"]);
    // A closing that comes from a failure's own error text doesn't take in the service.
    const quota = await read([failed("Mail", "Quota exceeded: 100% (10 of 10) used."), failed("Mail", "Quota exceeded: 100% (10 of 10) used.")], { filters: { outcomes: ["failure"] } });
    assert.deepEqual(quota.labels, ["Mail · [Open in WIRE 1] [Open in WIRE 2]"]);
    assert.match(quota.text, /WIRE's closing sentence[^\n]*Quota exceeded: 100% \(10 of 10\) used\.[^\n]*$/);
    assert.doesNotMatch(quota.text.slice(quota.text.lastIndexOf("WIRE's closing sentence")), /Mail/);
    // Every other question, view and list stays as it was.
    for (const [fields, options] of [[{ groupBy: "tool" }], [{ groupBy: undefined }], [{ asked: ["breakdown"] }], [{ asked: ["version", "failures"] }], [{ filters: { workloads: ["Discovery"] } }], [{}, { hidden: ["0"] }], [{ asked: ["overview"] }, { tool: "wire_find_failures" }]]) {
        const { text, labels } = await read(several, fields, options);
        assert.doesNotMatch(text, /finds available API paths/, JSON.stringify(fields));
        assert.ok(labels.every(label => !/^(?:Mail|Discovery|Unidentified service|all failures)/.test(label)), JSON.stringify(labels));
    }
    // Near a size limit the names go, all together, before anything else does.
    const seen = new Set();
    for (let pad = 0; pad < 1_600; pad += 10) {
        const { text, labels } = await read(several.map(row => ({ ...row, pad }))), named = labels.filter(label => /^(?:Mail|Discovery|Unidentified)/.test(label)).length;
        if (labels.length !== 4 || !text.includes("Something may already have been sent or changed.")) continue;
        assert.ok([0, 4].includes(named)); seen.add(named);
    }
    assert.deepEqual([...seen], [4, 0]);
});

test("a failure overview with empty rows groups every reason under its tool without losing shared totals", async () => {
    const input = calendarWeek("wire_find_failures", later, "Where do most of my Work IQ failures come from?");
    const result = await toolResult("wire_find_failures", input, () => ({
        period: { ...later, timeZone }, totals: { calls: 7, failed: 4, succeeded: 3 },
        groups: [{ tool: "workiq-fetch", count: 3, message: "Unavailable." }, { tool: "workiq-ask", count: 1, message: "Busy." }],
        failedByTool: [
            { tool: "workiq-fetch", count: 3, reasons: [{ title: "Service error", count: 2 }, { title: "Not found", count: 1 }] },
            { tool: "workiq-ask", count: 1, reasons: [{ title: "Service error", count: 1 }] },
            { tool: "workiq-retrieve", count: 0, calls: 2 }, { tool: "workiq-search_paths", count: 0, calls: 1 },
        ],
    }));
    const answer = resultData(result.textResultForLlm);
    const { data, chart_spec } = JSON.parse(answer.chartBlock.split("\n")[1]);
    assert.deepEqual(data.values, [
        { k: "workiq-fetch · Service error", n: 2 }, { k: "workiq-fetch · Not found", n: 1 },
        { k: "workiq-ask · Service error", n: 1 }, { k: "workiq-retrieve · no failures", n: 0 },
        { k: "workiq-search_paths · no failures", n: 0 },
    ]);
    assert.deepEqual(JSON.parse(chart_spec.encodings.y.sortBy), data.values.map(row => row.k));
    assert.match(chart_spec.title, /across tools.*Service error.*75% \(3 of 4\)/i);
    // The first line has the reason shared by two tools, with its total; each tool's own part of it and every other reason are beside the tool.
    assert.match(answer.opening, /^By WIRE's labels, Service error: 75% \(3 of 4\) of failures\./);
    assert.match(answer.whereLine, /\n- workiq-fetch 75% \(3\): Service error 50% \(2\), Not found 25% \(1\)\n- workiq-ask 25% \(1\): Service error\n- workiq-retrieve 0% \(0 of 4\).*\n- workiq-search_paths 0% \(0 of 4\)/);
    assert.doesNotMatch(answer.whereLine, /Main reasons/);
});

function normalized(guard, name, args, source = evidence) {
    const words = guard.words();
    const read = calendarWeek(name, askedAbout(name, args), words, source);
    const input = outcomesNotTrend(name, successOverTime(name, read, words), words);
    return guard.withFailureContext(name, guard.withPriorMeasure(name, guard.withSourceCoverage(name, input)));
}

test("only a grouping follow-up inherits a comparison rate, not a new trend or a declared count", async () => {
    const dates = { from: "2026-11-16", to: "2026-12-15" };
    const weekly = { ...dates, splitBy: "source", bucket: "week", splitMeasure: "calls" };
    const daily = { from: "2026-03-01", to: "2026-03-31", splitBy: "tool", bucket: "day", splitMeasure: "calls", asked: ["counts"] };
    for (const [rate, measure] of [["failure", "failureRate"], ["success", "successRate"]]) {
        const after = (words, args, intervening = false) => {
            const guard = createCompletionGuard();
            guard.userMessage({ content: `Compare the ${rate} rates.` });
            normalized(guard, "wire_compare_periods", { baseline: { from: "2026-10-17", to: "2026-11-15" }, later: dates });
            if (intervening) guard.userMessage({ content: "Explain a spreadsheet formula." });
            guard.userMessage({ content: words });
            return normalized(guard, "wire_trends", args);
        };
        for (const [words, args] of [
            ["Show daily usage by tool in March.", daily],
            ["Which services did I use each day last month?", { ...daily, from: "2026-11-01", to: "2026-11-30", splitBy: "service" }],
            ["Now show weekly usage by tool.", { ...weekly, splitBy: "tool" }],
            ["By service for March.", { ...daily, asked: undefined, splitBy: "service" }],
            ["Now weekly by source.", { ...weekly, asked: ["counts"] }],
        ]) {
            const input = after(words, args);
            assert.equal(input.splitMeasure, "calls", words);
            assert.ok(input.countsAsked && !input.failedAsked);
            assert.deepEqual([input.from, input.to, input.splitBy, input.bucket], [args.from, args.to, args.splitBy, args.bucket]);
        }
        const standalone = after("Show daily usage by tool.", { ...weekly, splitBy: "tool", bucket: "day", asked: ["counts"] });
        const counts = await chartOf("wire_trends", standalone, () => evidence.trends(standalone));
        assert.equal(counts.field_display_names.n, "Work IQ tool calls");
        assert.equal(counts.data.values.reduce((sum, row) => sum + row.n, 0), 5);
        const same = after("Now show it weekly by source.", weekly);
        assert.equal(same.splitMeasure, measure);
        const chart = await chartOf("wire_trends", same, () => evidence.trends(same));
        assert.equal(chart.semantic_types.n, "Percentage");
        assert.deepEqual(chart.data.values.map(row => row.n), rate === "failure" ? [75, 0] : [25, 100]);
        assert.equal(after("Break that down by tool instead.", { ...weekly, splitBy: "tool" }).splitMeasure, measure);
        assert.equal(after("Now show it weekly by source.", weekly, true).splitMeasure, "calls");
        const outcome = { ...dates, splitBy: "outcome", bucket: "week" };
        const regroup = "Now split that by week.";
        assert.equal(Boolean(after(regroup, outcome).failedAsked), rate === "failure");
        assert.equal(Boolean(after(regroup, { ...outcome, from: "2026-10-17" }).failedAsked), rate === "failure");
        assert.equal(after(regroup, { ...outcome, asked: ["counts"] }).countsAsked, true);
        assert.equal(after(regroup, { ...outcome, asked: ["failures"] }).failedAsked, true);
        assert.ok(!after("Show the weekly success rate instead.", outcome).failedAsked);
        assert.ok(!after(regroup, { ...outcome, from: daily.from, to: daily.to }).failedAsked);
        assert.ok(!after(regroup, outcome, true).failedAsked);
        assert.equal(after(regroup, { ...dates, bucket: "week", measures: ["usage"] }).splitBy, undefined);
    }
});

test("a weekly follow-up keeps the measure of the answer it follows, not an earlier turn's", () => {
    const dates = { from: "2026-11-16", to: "2026-12-15" };
    const side = origins => ({ period: { ...dates, timeZone }, filters: { origins } });
    const weekly = { ...dates, splitBy: "source", bucket: "week", splitMeasure: "successRate" };
    const run = (guard, name, input) => guard.withPriorMeasure(name, guard.withSourceCoverage(name, calendarWeek(name, askedAbout(name, input), guard.words())));
    const after = (coverage, words) => {
        const guard = createCompletionGuard();
        guard.userMessage({ content: "How did my calls in the Copilot app compare with the command line?" });
        run(guard, "wire_compare", { a: { ...dates, filters: { origins: ["app"] } }, b: { ...dates, filters: { origins: ["cli-windows", "cli-wsl"] } } });
        guard.toolResult(JSON.stringify({ a: side(["app"]), b: side(["cli-windows", "cli-wsl"]) }), "wire_compare");
        if (coverage) {
            guard.userMessage({ content: "Do those groups account for all my calls over those dates?" });
            assert.ok(run(guard, "wire_query", dates).sourceCoverage, "the history check is the answer before the weekly turn");
        }
        guard.userMessage({ content: words });
        return run(guard, "wire_trends", weekly);
    };
    const same = "Can you show those same dates week by week, split by where I used Copilot?";
    assert.deepEqual([after(true, same).splitMeasure, after(true, same).countsAsked], ["calls", true]);
    assert.equal(after(false, same).splitMeasure, "successRate", "right after a comparison of success, the weekly split keeps success");
    assert.equal(after(true, "Can you show those same dates week by week as success rates, split by source?").splitMeasure, "successRate");
    // Whatever the wording, a split that names no measure keeps the previous answer's; naming one decides it.
    for (const words of ["Show week by week, split by where I used Copilot.", "Now weekly, by source.", "Show it per week by history.", "And by week, per origin?", "Same thing, but weekly and split by app vs command line."])
        assert.equal(after(true, words).splitMeasure, "calls", words);
    for (const [words, measure] of [["Weekly failure rate by source.", "failureRate"], ["Show the success rate per week by source.", "successRate"]])
        assert.equal(after(true, words).splitMeasure, measure, words);
});

test("an explicit weekly outcome rate keeps both full calendar windows, quiet weeks and tied rates", async () => {
    const periods = { baseline: { from: "2024-01-01", to: "2024-12-18" }, later: { from: "2025-01-01", to: "2025-12-18" } };
    const calls = [];
    const add = (day, outcomes) => {
        for (const outcome of outcomes) calls.push({ scenarioId: `sample-${calls.length}`, toolCallId: `c-${calls.length}`,
            startedAt: `${day}T18:00:00Z`, tool: "read", outcome });
    };
    add("2024-12-26", ["failure"]); // Between the two windows.
    add("2025-01-01", ["failure", "success"]);
    add("2025-01-06", ["success", "partial"]);
    add("2025-12-18", ["failure", "unknown"]);
    for (let i = 0; i < 13; i++) add(new Date(Date.UTC(2025, 8, 1 + i * 7)).toISOString().slice(0, 10), ["failure", "success", "success"]);
    const source = createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }),
        timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2025-12-18T21:00:00Z"),
        fetchImpl: async (url, { body }) => {
            if (!url.endsWith("/api/snapshot")) return Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : {});
            const { filters } = JSON.parse(body);
            const rows = calls.filter(call => call.startedAt.slice(0, 10) >= filters.from && call.startedAt.slice(0, 10) <= filters.to);
            return Response.json({ revision: 1, scenarios: [], analytics: { calls: rows.reverse() } });
        } });
    const guard = createCompletionGuard();
    guard.userMessage({ content: "Compare failure rates." });
    normalized(guard, "wire_compare_periods", periods, source);
    guard.userMessage({ content: "By week, please." });
    const read = async (period, extra = {}) => {
        const input = normalized(guard, "wire_trends", { ...period, bucket: "week", splitBy: "outcome", ...extra }, source);
        const output = await toolResult("wire_trends", input, () => source.trends(input));
        assert.equal(output.resultType, "success");
        assert.ok(Buffer.byteLength(output.textResultForLlm) <= 18000);
        return { ...output.guided, ready: output.textResultForLlm.split(DATA_MARK)[0] };
    };
    const active = await read(periods.later);
    assert.equal(active.bucket, "week");
    assert.equal(active.buckets.length, 51);
    assert.match(active.ready, /33\.3% \(15 of 45 Work IQ tool calls\) failed/);
    assert.match(active.ready, /No Work IQ tool calls: Jan 13 to Aug 31/);
    assert.match(active.ready, /Jan 6–12: 0% \(0 of 2/);
    assert.equal(active.ready.match(/33\.3% \(1 of 3 Work IQ tool calls\) failed/g)?.length, 13);
    const chart = JSON.parse(active.ready.split("```chart\n")[1].split("\n```")[0]);
    assert.match(chart.chart_spec.title, /tied.*50%|50%.*tied/i);
    assert.deepEqual(chart.data.values.map(row => row.n), [50, 0, ...Array(13).fill(33.3), 50]);
    assert.deepEqual(JSON.parse(chart.chart_spec.encodings.x.sortBy), chart.data.values.map(row => row.k));
    assert.equal(chart.data.values[0].k, "Jan 1–5 (partial)");
    assert.equal(chart.data.values.at(-1).k, "Dec 15–18 (so far)");
    assert.match(active.ready, /from=2025-01-01&to=2025-12-18/);
    assert.match(active.closingSentence, /Jan 1 to Dec 18, 2025.*15 of 45/);
    const quiet = await read(periods.baseline, { asked: ["failures"] });
    assert.equal(quiet.bucket, "week");
    assert.match(quiet.ready, /no Work IQ activity between Jan 1 and Dec 18, 2024/);
    assert.doesNotMatch(quiet.ready, /0%|```chart|per month/);
    assert.match(quiet.ready, /from=2024-01-01&to=2024-12-18/);
    for (const extra of [{ bucket: undefined }, { bucket: "month" }, { splitBy: "tool" }, { asked: ["counts"] }])
        assert.equal((await read(periods.later, extra)).bucket, "month");
    const recent = await read({ from: "2025-12-01", to: periods.later.to }, { asked: ["counts"] });
    assert.equal(recent.bucket, "week");
    assert.equal(JSON.parse(recent.chartBlock.split("\n")[1]).semantic_types.n, "Count");
    const sparse = await read({ from: "2025-01-06", to: "2025-08-31" }, { asked: ["failures"] });
    assert.match(sparse.closingSentence, /Jan 6 to Aug 31.*0% \(0 of 2\) failed/);
    for (let i = 0; i < 53; i++) add(new Date(Date.UTC(2024, 0, 1 + i * 7)).toISOString().slice(0, 10), ["success", "failure", "partial", "unknown"]);
    const dense = await read({ ...periods.baseline, to: "2024-12-31" }, { asked: ["failures"] });
    assert.equal(JSON.parse(dense.ready.split("```chart\n")[1].split("\n```")[0]).data.values.length, 53);
    assert.equal(dense.ready.match(/^- .* Work IQ tool calls\) failed$/gm)?.length, 53);
});

test("one active day gets rates over all its calls, never within outcome groups", async () => {
    const input = { days: 30, splitBy: "outcome", bucket: "day" };
    const read = async (options, words) => {
        const guard = createCompletionGuard();
        if (words) guard.userMessage({ content: words });
        const args = words ? normalized(guard, "wire_trends", { ...input, ...options }) : { ...input, ...options };
        const result = await toolResult("wire_trends", args, () => evidence.trends(args));
        assert.ok(Buffer.byteLength(result.textResultForLlm) <= 18000);
        const ready = result.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
        assert.doesNotMatch(result.textResultForLlm, /0% \(0 of 2 Work IQ tool calls\) failed|100% \(3 of 3 Work IQ tool calls\) failed/);
        const chart = JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]);
        if (!args.countsAsked) assert.match(chart.chart_spec.title, args.failedAsked ? /^60% \(3 of 5\).*failed/ : /^40% \(2 of 5\).*succeeded/);
        assert.match(chart.chart_spec.title, /Dec 11.*only day/);
        assert.doesNotMatch(ready + result.guided.closingSentence, /busiest|most in|least successful|lowest day/i);
        return { ready, closing: result.guided.closingSentence, chart };
    };
    for (const failedAsked of [false, true]) {
        const { ready, closing, chart } = await read({ failedAsked });
        assert.match(ready, /Dec 11.*only day.*calls/i);
        assert.match(ready, /40% \(2 of 5\) succeeded/);
        assert.match(ready, /60% \(3 of 5\) failed/);
        assert.match(ready, /No Work IQ tool calls: Nov 16 to Dec 10; Dec 12 to Dec 15/);
        assert.match(ready, /no other day.*compare/i);
        assert.match(closing, /Dec 11.*only day/i);
        assert.equal(chart.semantic_types.n, "Count");
        assert.equal(new Set(chart.data.values.map(row => row.k)).size, 30);
        assert.equal(chart.data.values.reduce((sum, row) => sum + row.n, 0), 5);
        assert.doesNotMatch(ready, /0 of 0/);
    }
    for (const fields of [{}, { asked: ["counts"] }]) {
        for (const words of ["How many Work IQ calls did I make each day?", "Daily call counts"]) {
            const { ready, closing, chart } = await read(fields, words);
            for (const line of [ready.split("\n")[0], closing, chart.chart_spec.title])
                assert.match(line, /^5 Work IQ tool calls.*Dec 11/);
            assert.match(ready, /Dec 11: 5 Work IQ tool calls, 40% \(2 of 5\) succeeded/);
            assert.doesNotMatch(ready, /0 of 0/);
        }
        const mixed = await read(fields, "Was my busiest day the one with the lowest success rate?");
        for (const line of [mixed.ready, mixed.closing])
            assert.match(line, /Dec 11.*only day.*40% \(2 of 5\) succeeded/i);
    }
    for (const fields of [{}, { asked: [] }]) {
        const counts = await read(fields, "Plot the call count per day to see if the busiest day had the lowest success rate.");
        assert.match(counts.chart.chart_spec.title, /^5 Work IQ tool calls/);
        const rates = await read(fields, "Plot the daily success rate and check if the highest call count fell on the least successful day.");
        assert.match(rates.chart.chart_spec.title, /^40% \(2 of 5\) succeeded/);
    }
    for (const fields of [{}, { asked: ["counts", "failures"] }]) {
        const failed = await read(fields, "How many Work IQ calls failed per day?");
        for (const line of [failed.ready, failed.closing, failed.chart.chart_spec.title])
            assert.match(line, /^60% \(3 of 5 Work IQ tool calls\) failed.*Dec 11/);
        assert.doesNotMatch(failed.ready, /0 of 0/);
    }
    const rate = await read({ asked: [] }, "What was my daily success rate?");
    assert.match(rate.closing, /only day.*40% \(2 of 5\) succeeded/);
    const base = await evidence.trends(input);
    const guard = createCompletionGuard();
    guard.userMessage({ content: "Show daily Work IQ call counts." });
    const daily = normalized(guard, "wire_trends", { ...input, asked: ["counts"] });
    const more = await toolResult("wire_trends", daily, () => ({ ...base, series: base.series.map(series => series.label !== "failure" ? series
        : { ...series, calls: series.calls + 1, points: [...series.points, { bucket: "2026-12-12", calls: 1, succeeded: 0, failed: 1 }] }) }));
    assert.match(more.guided.answerBlock, /6 Work IQ tool calls.*busiest day was Dec 11.*83\.3% \(5 of 6\)/);
    assert.doesNotMatch(more.guided.chartBlock, /only day/);
    const series = ["Tool completed", "Unknown"].map((label, i) => ({
        label, calls: 1, points: [{ bucket: "2026-12-11", calls: 1, succeeded: i ? 0 : 1, failed: 0 }],
    }));
    const zero = await toolResult("wire_trends", { ...input, failedAsked: true }, () => ({ ...base, series }));
    const chart = JSON.parse(zero.textResultForLlm.split("```chart\n")[1].split("\n```")[0]);
    assert.match(chart.chart_spec.title, /^0% \(0 of 2\) failed/);
    assert.match(zero.guided.closingSentence, /50% \(1 of 2\) succeeded; 0% \(0 of 2\) failed/);
    assert.ok(chart.data.values.some(item => item.result === "Unknown" && item.n === 1));
});

test("daily call volume and the lowest success rate compare all active dates, including ties", async () => {
    const read = async (rows, asked, words = "Did the day with the most calls also have the lowest success rate?", filters = {}) => {
        const guard = createCompletionGuard();
        guard.userMessage({ content: words });
        const input = normalized(guard, "wire_trends", { ...later, filters, splitBy: "outcome", bucket: "day", ...(asked && { asked }) });
        const base = await evidence.trends(input);
        const series = ["success", "failure"].map(label => {
            const points = rows.map(([total, ok], i) => {
                const succeeded = label === "success" ? ok : 0, failed = label === "failure" ? total - ok : 0;
                return { bucket: base.buckets[i].from, calls: succeeded + failed, succeeded, failed };
            }).filter(point => point.calls);
            return { label, points, calls: points.reduce((sum, point) => sum + point.calls, 0) };
        });
        const packet = await toolResult("wire_trends", input, () => ({ ...base, series }));
        assert.ok(Buffer.byteLength(packet.textResultForLlm) <= 18000);
        const ready = packet.textResultForLlm.split(DATA_MARK)[0].slice(ANSWER_LEAD.length).trim();
        const chart = JSON.parse(ready.split("```chart\n")[1].split("\n```")[0]);
        assert.ok(ready.includes("http://wire.invalid/trends?"));
        return { ready, chart, close: packet.guided.closingSentence };
    };
    const dates = [[3, 3], [0, 0], [6, 2], [4, 3]];
    const compact = await read(dates, undefined, "Call count per day");
    const declared = await read(dates, ["counts"], "Daily Work IQ calls");
    assert.deepEqual(compact.chart, declared.chart);
    assert.equal(compact.close, declared.close);
    assert.match(compact.ready, /Dec 10: no Work IQ tool calls.*Dec 11: 6 Work IQ tool calls/s);
    const compare = "Was the busiest day also the least successful?";
    for (const asked of [["counts"], undefined, []]) {
        const counts = await read(dates, asked, `Chart my daily call counts. ${compare}`, { origins: ["app"], tool: "workiq-fetch" });
        assert.equal(counts.chart.chart_spec.chartType, "Stacked Bar Chart");
        assert.equal(counts.chart.semantic_types.n, "Count");
        assert.deepEqual(counts.chart.data.values.map(row => row.n), [3, 0, 2, 4, 3, 1, 0, 0, 0]);
        assert.match(counts.ready, /Dec 9: 3 Work IQ tool calls.*Dec 10: no Work IQ tool calls.*Dec 11: 6 Work IQ tool calls.*Dec 12: 4 Work IQ tool calls/is);
        assert.match(counts.close, /Dec 11.*most calls.*lowest success rate/);
        for (const text of [counts.ready.split("```")[0], counts.chart.chart_spec.subtitle]) {
            assert.match(text, /Copilot app only/);
            assert.match(text, /workiq-fetch only/);
        }
        assert.doesNotMatch(counts.ready, /0 of 0/);
    }
    for (const asked of [undefined, []]) {
        const rates = await read(dates, asked, `Plot the success rate by day. ${compare}`, { origins: ["cli-wsl"] });
        assert.equal(rates.chart.chart_spec.chartType, "Line Chart");
        assert.deepEqual(rates.chart.data.values.map(row => row.n), [100, 33.3, 75]);
        assert.match(rates.ready.split("```")[0], /Dec 9.*100% \(3 of 3\).*Dec 11.*33\.3% \(2 of 6\).*Dec 12.*75% \(3 of 4\)/is);
        assert.match(rates.chart.chart_spec.subtitle, /Copilot CLI in WSL only/);
        assert.doesNotMatch(rates.ready, /Copilot app|0 of 0/);
        const combined = await read(dates, asked, "Chart the daily call counts and check whether the busiest day had the lowest success rate.");
        assert.equal(combined.chart.chart_spec.chartType, "Stacked Bar Chart");
        assert.deepEqual(combined.chart.data.values, declared.chart.data.values);
        assert.equal(combined.close, rates.close);
        const opposite = await read(dates, asked, "Chart success rates by day and tell me the daily call counts. Was the busiest day the least successful?");
        assert.equal(opposite.chart.chart_spec.chartType, "Line Chart");
        assert.deepEqual(opposite.chart.data.values, rates.chart.data.values);
        assert.match(opposite.ready, /Dec 12: 4 Work IQ tool calls/);
    }
    for (const asked of [undefined, [], ["counts"]]) {
        const same = await read([[2, 2], [0, 0], [6, 3]], asked);
        assert.match(same.ready, /^Dec 11 had the most calls and the lowest success rate/);
        assert.match(same.ready, /75% \(6 of 8\).*50% \(3 of 6\) succeeded/);
        assert.match(same.close, /Dec 11 had the most calls and the lowest success rate/);
        assert.deepEqual(same.chart.data.values.map(row => row.n), asked?.includes("counts") ? [2, 0, 3, 3, 0, 0, 0, 0] : [100, 50]);
        assert.match(same.chart.chart_spec.title, /Dec 11.*most calls.*lowest success rate/);
        const different = await read([[6, 5], [2, 0]], asked, "Was the busiest day also the least successful?");
        assert.doesNotMatch(different.ready, /Copilot app only|Copilot CLI/);
        assert.match(different.close, /no day had both/i);
        assert.match(different.ready, /Dec 9.*75% \(6 of 8\).*83\.3% \(5 of 6\).*Dec 10.*25% \(2 of 8\).*0% \(0 of 2\)/is);
        assert.doesNotMatch(different.ready, /0 of 0/);
    }
    const tied = await read([[6, 6], [6, 2], [3, 1], [0, 0], [3, 1], [3, 1]], []);
    assert.match(tied.close, /Dec 10 tied for the most calls and tied for the lowest success rate/);
    for (const label of ["Dec 9", "Dec 10", "Dec 11", "Dec 13", "Dec 14"]) assert.ok(tied.ready.split("```")[0].includes(label));
    assert.match(tied.ready.split("```")[0], /Dec 12: no Work IQ tool calls\n/);
    const rounded = await read([[3001, 1501], [2, 1]], []);
    assert.match(rounded.close, /no day had both/i, "displayed 50% rates are not necessarily tied");
    const shared = await read([[2, 1], [2, 1], [1, 1]], []);
    assert.match(shared.close, /multiple days tied for both/i);
    assert.match(shared.ready, /Dec 9.*most calls \(tie\).*lowest success rate \(tie\).*Dec 10.*most calls \(tie\).*lowest success rate \(tie\)/is);
});

test("weekly activity by source keeps successful-only sources and quiet weeks", async () => {
    const split = { days: 30, splitBy: "source", bucket: "week" };
    const input = calendarWeek("wire_trends", split, "Break all my calls down by source each week.");
    const { data, chart_spec, field_display_names, answer } = await chartOf("wire_trends", input, () => evidence.trends(input));
    assert.equal(field_display_names.n, "Work IQ tool calls");
    assert.deepEqual(data.values.filter(row => row.n).map(row => [row.s, row.n]), [["Copilot app", 4], ["Copilot CLI in WSL", 1]]);
    assert.equal(new Set(data.values.map(row => row.k)).size, 5);
    assert.match(chart_spec.subtitle, /Nov 16 to Dec 15.*Los Angeles/);
    assert.match(chart_spec.title, /across all sources.*100% \(5 of 5\)/i);
    assert.match(answer, /80% \(4 of 5\).*20% \(1 of 5\)/s);
    const weekly = await toolResult("wire_trends", input, () => evidence.trends(input));
    assert.match(weekly.guided.answerBlock.split("\n")[0], /Dec 7–13.*100% \(5 of 5\)/);
    assert.match(weekly.guided.closingSentence, /Dec 7–13.*100% \(5 of 5\)/);
    const failures = calendarWeek("wire_trends", split, "Show weekly failures by source.");
    const failed = await chartOf("wire_trends", failures, () => evidence.trends(failures));
    assert.equal(failed.field_display_names.n, "Failed Work IQ tool calls");
    assert.deepEqual(failed.data.values.filter(row => row.n).map(row => row.n), [3]);
    assert.deepEqual(failed.data.values.filter(row => row.s === "Copilot CLI in WSL"), [{ k: "Dec 7–13", s: "Copilot CLI in WSL", n: 0 }]);
    const followUp = calendarWeek("wire_trends", { ...split, splitMeasure: "failures" }, "And week by week?");
    const same = await chartOf("wire_trends", followUp, () => evidence.trends(followUp));
    assert.deepEqual(same.data.values, failed.data.values);
    for (const words of ["And week by week?", "Break it down weekly", "Split by where I used Copilot"]) {
        const unclear = calendarWeek("wire_trends", split, words);
        const checked = await toolResult("wire_trends", unclear, () => evidence.trends(unclear));
        assert.match(checked.guided.answerBlock, /Which measure/);
        assert.ok(!checked.guided.chartBlock);
    }
    const rate = calendarWeek("wire_trends", split, "How did the success rate vary each week by source?");
    const rates = await chartOf("wire_trends", rate, () => evidence.trends(rate));
    assert.equal(rates.semantic_types.n, "Percentage");
    assert.deepEqual(rates.data.values.map(row => [row.series, row.n]), [["Copilot app", 25], ["Copilot CLI in WSL", 100]]);
    assert.match(rates.answer, /25% \(1 of 4\).*100% \(1 of 1\)/s);
    assert.doesNotMatch(rates.answer, /0 of 0/);
});

test("failed calls by prompt size compare measured interactions on either side of the median", async () => {
    const input = calendarWeek("wire_trends", { days: 90, measures: ["prompt-size"] }, "Over the last 90 days, did longer prompts have failed calls more often?");
    const { data, chart_spec, semantic_types } = await chartOf("wire_trends", input, () => evidence.trends(input));
    assert.deepEqual(data.values, [{ k: "30 characters or fewer", n: 66.7 }, { k: "Over 30 characters", n: 50 }]);
    assert.equal(semantic_types.n, "Percentage");
    assert.match(chart_spec.title, /66\.7% \(2 of 3\).*50% \(1 of 2\)/);
    assert.match(chart_spec.subtitle, /interactions with a failed Work IQ call.*Sep 17 to Dec 15 \(so far\), Los Angeles time/);
    const { guided } = await toolResult("wire_trends", input, () => evidence.trends(input));
    assert.match(guided.answerBlock.split("\n")[0], /50% \(1 of 2\).*66\.7% \(2 of 3\)/);
    assert.match(guided.answerBlock, /100% \(5 of 5 interactions\).*measured/);
    assert.match(guided.closingSentence, /50% \(1 of 2\).*66\.7% \(2 of 3\)/);
});

// Invented calls through the same projection WIRE serves, so counts, filters and hidden cards behave as they do in WIRE.
function comparisonStore(records, { hide = [], unknown = false } = {}) {
    let id = 0;
    const stored = records.map(({ day, calls: own }) => {
        const n = ++id;
        return { scenarioId: `store-${n}`, sourceSessionId: `chat-${n}`, workloadKind: "recorded-history", cardVisibilityRef: `card-${String(n).padStart(32, "0")}`,
            userPrompt: { text: "Invented request", sourceTimestamp: `${day}T17:00:00Z` },
            toolCalls: own.map(([tool, ok, entityUrl], k) => ({ tool, toolCallId: `call-${n}-${k}`, startEventId: `start-${n}-${k}`, startedAt: `${day}T17:0${k}:00Z`,
                durationMs: 1000, toolSucceeded: ok, requestArgs: entityUrl ? { entityUrl } : {} })) };
    });
    const refs = new Set(hide.map(n => stored[n].cardVisibilityRef));
    return createWireEvidence({ findWire: async () => ({ origin: "http://wire.invalid" }), timeContext: () => ({ timeZone, locale: "en-US" }), now: () => new Date("2026-12-20T18:00:00Z"),
        hiddenCards: () => ({ refs, unknown }), fetchImpl: async (url, { body }) => {
            if (url.endsWith("/api/session")) return Response.json({ capability: "a".repeat(64) });
            if (url.endsWith("/api/session/release")) return Response.json({});
            assert.ok(url.endsWith("/api/snapshot"));
            return Response.json({ revision: 1, scenarios: stored, analytics: buildActivityAnalytics(stored, JSON.parse(body)) });
        } });
}
const mail = "/me/messages/invented", events = "/me/events/invented";
async function movementOf(source, a = {}, b = {}, words = "Which tool's success rate fell the most?") {
    const input = calendarWeek("wire_compare", { a: { ...baseline, ...a }, b: { ...later, ...b }, groupBy: "tool", asked: ["largestDecline"] }, words, source);
    const result = await toolResult("wire_compare", input, () => source.compareScopes(input));
    assert.equal(result.resultType, "success");
    return { text: result.textResultForLlm, ready: result.textResultForLlm.split(DATA_MARK)[0], guided: result.guided };
}

test("a comparison of tools never says a period lacked a tool whose card is hidden, or hints at what a hidden card holds", async () => {
    const visible = [{ day: "2026-12-03", calls: [["workiq-ask", true]] }, { day: "2026-12-10", calls: [["workiq-fetch", false, mail]] }];
    const shared = comparisonStore([...visible, { day: "2026-12-04", calls: [["workiq-fetch", true, mail]] }], { hide: [2] });
    const other = comparisonStore([...visible, { day: "2026-12-11", calls: [["workiq-search_paths", true], ["workiq-search_paths", true]] }], { hide: [2] });
    const [first, second] = [await movementOf(shared), await movementOf(other)];
    assert.equal(first.text, second.text, "the answer can't depend on what a hidden card contains");
    assert.match(first.guided.closingSentence, /^No tool had calls in both periods \(visible calls only\)\.$/);
    assert.match(first.ready, /Some activity is hidden in WIRE\. This comparison covers visible calls only\./);
    assert.doesNotMatch((await movementOf(comparisonStore(visible))).ready, /visible|hidden/i);
    const measured = comparisonStore([...visible, { day: "2026-12-04", calls: [["workiq-fetch", true, mail]] }, { day: "2026-12-05", calls: [["workiq-ask", true]] }], { hide: [3] });
    const ranked = await movementOf(measured);
    assert.match(ranked.guided.closingSentence, /visible calls only/);
    assert.match(JSON.parse(ranked.guided.chartBlock.split("\n")[1]).chart_spec.subtitle, /visible calls only/i);
});

test("a comparison whose hide settings can't be read gives no figure, ranking or empty period", async () => {
    const hidden = { some: true, unchecked: true, note: "WIRE couldn't read which activity is hidden." };
    const coverage = await toolResult("wire_compare", {}, () => ({ period: { ...baseline, timeZone }, timeZone, hidden, sourceCoverage: { calls: 0, groups: [] }, wireUrl: "http://wire.invalid/analyze?from=2026-12-02&to=2026-12-08" }));
    assert.match(coverage.guided.answerBlock, /^WIRE couldn't check which activity is hidden, so it can't confirm that these histories cover every call\. Dec 2 to Dec 8, Los Angeles time\./);
    assert.doesNotMatch(coverage.textResultForLlm, /no visible|"calls":0/);
    const side = period => ({ period: { ...period, timeZone }, totals: { calls: 0, succeeded: 0, failed: 0 }, topGroups: [], wireUrl: `http://wire.invalid/analyze?from=${period.from}&to=${period.to}` });
    const both = { a: side(baseline), b: side(later), hidden, groupChange: { status: "complete", compared: 0 } };
    const periods = { baseline: { ...baseline, ...side(baseline) }, later: { ...later, ...side(later) }, timeZone, hidden, wireUrl: "http://wire.invalid/compare" };
    for (const [tool, input, result] of [["wire_compare", { movement: "largestDecline" }, both], ["wire_compare", {}, both], ["wire_compare_periods", { successRateAsked: true }, periods]]) {
        const { textResultForLlm, guided } = await toolResult(tool, input, () => result);
        assert.match(guided.answerBlock, /^WIRE couldn't check which activity is hidden, so it can't compare these calls\./);
        assert.equal(guided.closingSentence, "WIRE couldn't check which activity is hidden, so it can't compare these calls.");
        assert.match(guided.answerBlock, /Dec 2 to Dec 8.*Dec 9 to Dec 15.*Los Angeles time/);
        assert.doesNotMatch(textResultForLlm, /```chart|no Work IQ|No tool|Too little|"calls":0|compared/);
    }
});

const pairOf = filters => ({ a: { label: "A", filters, period: { ...baseline, timeZone }, totals: { calls: 9, succeeded: 8, failed: 1 } },
    b: { label: "B", filters, period: { ...later, timeZone }, totals: { calls: 9, succeeded: 7, failed: 2 } } });

test("a comparison names the filters both sides share and never credits a tool with a change of filter", async () => {
    const source = comparisonStore([
        { day: "2026-12-03", calls: [["workiq-fetch", true, mail], ["workiq-fetch", true, mail], ["workiq-fetch", false, events]] },
        { day: "2026-12-10", calls: [["workiq-fetch", false, mail], ["workiq-fetch", true, mail], ["workiq-fetch", false, events]] }]);
    const only = (...workloads) => ({ filters: { workloads } });
    const mailOnly = await movementOf(source, only("Mail"), only("Mail"));
    assert.match(mailOnly.guided.closingSentence, /workiq-fetch.*100% \(2 of 2\).*50% \(1 of 2\).*\(Mail only\)/);
    assert.match(JSON.parse(mailOnly.guided.chartBlock.split("\n")[1]).chart_spec.subtitle, /Mail only/);
    const none = await movementOf(source, only("Teams"), only("Teams"));
    assert.match(none.guided.closingSentence, /^No tool had calls in both periods \(Teams only\)\.$/);
    const crossed = await movementOf(source, only("Mail"), only("Calendar"));
    assert.doesNotMatch(crossed.ready, /comparable|percentage points|down 100/);
    assert.match(crossed.ready, /- Mail[^\n]*100% \(2 of 2\) succeeded[^]*- Calendar[^\n]*0% \(0 of 1\) succeeded/);
    assert.deepEqual([...new Set(JSON.parse(crossed.guided.chartBlock.split("\n")[1]).data.values.map(row => row.k))], ["Mail", "Calendar"], "the screen's service names, not filter keys");

    assert.doesNotMatch(crossed.text, /largestDecline|down 100/, "no ranking in the data behind the answer either");

    const sides = async (a, b) => {
        const input = { a: { ...later, ...a }, b: { ...later, ...b }, groupBy: "tool" };
        const { guided } = await toolResult("wire_compare", input, () => source.compareScopes(input));
        return { ready: guided.answerBlock, subtitle: JSON.parse(guided.chartBlock.split("\n")[1]).chart_spec.subtitle };
    };
    const outcomes = await sides({ label: "Fetches", filters: { workloads: ["Mail"], tools: ["workiq-fetch"] } }, { label: "Everything", filters: { workloads: ["Mail"] } });
    assert.match(outcomes.ready, /Work IQ tool calls[^\n]*Mail only/);
    assert.match(outcomes.subtitle, /Mail only/);
    assert.doesNotMatch(outcomes.subtitle, /workiq-fetch only/, "a filter on one side isn't the scope of both");
    const wider = await sides({ label: "Mail", ...only("Mail", "Calendar") }, { label: "Teams and mail", ...only("Teams", "Mail") });
    assert.match(wider.ready, /- Mail \(Mail or Calendar\): /, "a label can't name one service when the filter counted two");
    assert.match(wider.ready, /- Teams and mail: /);
    const both = await sides({ label: "Mail", days: 7, ...only("Mail", "Calendar") }, { label: "Fetches", filters: { workloads: ["Mail", "Calendar"], tools: ["workiq-fetch"] } });
    assert.match(both.ready, /- Mail \(Mail or Calendar\): /, "a filter both sides share still counts more than the label says");
    const inbox = await sides({ label: "Inbox", filters: { workloads: ["Mail", "Calendar"], tools: ["workiq-fetch", "workiq-ask"] } }, { label: "Mail", ...only("Mail") });
    assert.match(inbox.ready, /- Inbox \(Mail or Calendar; workiq-fetch or workiq-ask\): /, "a label that names none of what was counted gets all of it");
    const tasks = await sides({ label: "Fetch Tasks", filters: { tools: ["workiq-fetch", "workiq-ask"] } }, { label: "All" });
    assert.match(tasks.ready, /- Fetch Tasks \(workiq-fetch or workiq-ask\): /, "\"ask\" inside another word names nothing");
    const unfinished = await toolResult("wire_compare", { movement: "largestDecline" }, () => ({ ...pairOf({ workloads: ["Mail"] }), groupChange: { status: "unavailable" } }));
    assert.match(unfinished.guided.closingSentence, /can't rank the changes \(Mail only\)\.$/);
    const weeks = pairOf({ workloads: ["Mail"] });
    Object.assign(weeks.a, { label: "Last week" });
    Object.assign(weeks.b, { label: "This week", filters: { workloads: ["Calendar"] } });
    const crossedWeeks = (await toolResult("wire_compare", {}, () => weeks)).guided;
    assert.match(crossedWeeks.answerBlock, /- Last week \(Mail\): [^]*- This week \(Calendar\): /, "a time can't stand in for a filter that also changed");
    weeks.b.totals = { calls: 0, succeeded: 0, failed: 0 };
    assert.match(JSON.parse((await toolResult("wire_compare", {}, () => weeks)).guided.chartBlock.split("\n")[1]).chart_spec.title, /^No Work IQ tool calls for This week \(Calendar\) to compare$/);
    const projects = pairOf({});
    projects.a = { ...projects.a, label: null, filters: { projectIds: ["project-red"] } };
    projects.b = { ...projects.b, label: null, filters: { projectIds: ["project-blue"] } };
    assert.match((await toolResult("wire_compare", {}, () => projects)).guided.answerBlock, /- project project-red: [^]*- project project-blue: /, "each rate keeps the project it belongs to");
    const quiet = pairOf({ workloads: ["Mail"] });
    quiet.b.totals = { calls: 0, succeeded: 0, failed: 0 };
    assert.match(JSON.parse((await toolResult("wire_compare", {}, () => quiet)).guided.chartBlock.split("\n")[1]).chart_spec.title, /^No Work IQ tool calls \(Mail only\) for B to compare$/);
    const stub = async filters => { const { guided } = await toolResult("wire_compare", {}, () => pairOf(filters));
        return { ready: guided.answerBlock, subtitle: JSON.parse(guided.chartBlock.split("\n")[1]).chart_spec.subtitle }; };
    assert.match((await stub({ projectIds: ["p", null] })).ready, /selected project or calls with no project recorded only/);
    const unplaced = await stub({ projectIds: [null], sources: ["github-copilot"] });
    assert.match(unplaced.ready, /calls with no project recorded/);
    assert.match(unplaced.subtitle, /GitHub Copilot/);
});

test("a period comparison's words carry its filters, not only its chart", async () => {
    const side = (period, calls, succeeded) => ({ ...period, totals: { calls, succeeded, failed: calls - succeeded } });
    const read = async (filters, before, after, hidden) => (await toolResult("wire_compare_periods", { successRateAsked: true },
        () => ({ baseline: side(baseline, ...before), later: side(later, ...after), timeZone, filters, ...(hidden && { hidden: { some: true } }) }))).guided;
    const thin = await read({ workloads: ["Mail"], outcomes: ["failure"] }, [0, 0], [4, 0]);
    assert.match(thin.answerBlock, /no Work IQ tool calls for Dec 2 to Dec 8 and only 4 Work IQ tool calls for Dec 9 to Dec 15 \(Mail, failed calls only\)/);
    assert.match(thin.answerBlock, /- Dec 2 to Dec 8: no Work IQ tool calls \(Mail, failed calls only\)/);
    assert.match(JSON.parse(thin.chartBlock.split("\n")[1]).chart_spec.title, /^No Work IQ tool calls \(Mail, failed calls only\) for Dec 2 to Dec 8/);
    const { guided: early } = await toolResult("wire_compare_periods", {}, () => ({ baseline: side(baseline, 6, 5), later: side(later, 8, 7), timeZone, filters: { tools: ["workiq-ask"] },
        asked: { period: later, calls: 0, baseline } }));
    assert.match(early.answerBlock, /This week so far [^\n]* had no Work IQ tool calls \(workiq-ask only\), too few to compare/);
    const rated = await read({ promptAuthors: ["agent"], workloads: ["Mail", "Calendar"] }, [10, 9], [10, 7]);
    assert.match(rated.answerBlock, /Dec 2 to Dec 8 against Dec 9 to Dec 15, Mail or Calendar, Agent prompts only, Los Angeles time/);
    assert.match(rated.closingSentence, /Mail or Calendar, Agent prompts only/);
    assert.match(JSON.parse(rated.chartBlock.split("\n")[1]).chart_spec.subtitle, /Mail or Calendar, Agent prompts only/);
    const chosen = await read({ workloads: ["Mail"], outcomes: ["failure"] }, [10, 0], [12, 0]);
    assert.equal(chosen.closingSentence, "Work IQ tool calls (Mail, failed calls only): 10 for Dec 2 to Dec 8 and 12 for Dec 9 to Dec 15.");
    const failures = (await toolResult("wire_compare_periods", { failureRateAsked: true },
        () => ({ baseline: side(baseline, 10, 9), later: side(later, 10, 7), timeZone, filters: { workloads: ["Mail"] } }))).guided;
    assert.match(failures.closingSentence, /^Failure rate in the later period \(Mail only\): 20 percentage points higher/);
    assert.match((await read({}, [10, 9], [10, 7], true)).answerBlock, /Some activity is hidden in WIRE\. This comparison covers visible calls only\./);
    assert.doesNotMatch((await read({}, [10, 9], [10, 7])).answerBlock, / only\b|hidden/);
});