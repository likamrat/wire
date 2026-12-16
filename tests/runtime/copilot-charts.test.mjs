import assert from "node:assert/strict";
import test from "node:test";
import { calendarWeek, createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { resultData, toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";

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
    assert.equal(change.semantic_types.n, "Percentage");
    assert.deepEqual(change.data.values.map(row => [row.series, row.n]), [["Dec 2 to Dec 8", 100], ["Dec 9 to Dec 15 (so far)", 50]]);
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
    const empty = await toolResult("wire_compare", input, () => ({ ...measured,
        a: { ...measured.a, totals: { calls: 0, succeeded: 0, failed: 0 } } }));
    assert.match(empty.textResultForLlm, /no Work IQ tool calls for Your prompts/);
    assert.doesNotMatch(empty.textResultForLlm, /give the observed percentage-point difference|0 of 0|percentage points (higher|lower)|difference in percentage points/i);
    const counts = JSON.parse(empty.guided.chartBlock.split("\n")[1]);
    assert.equal(counts.semantic_types.n, "Count");
    assert.deepEqual(counts.data.values.map(row => row.n), [0, 1]);
    assert.match(answer, /14.3 percentage points higher/);
});

test("later calls and later completions both use all interactions with a problem", async () => {
    const input = calendarWeek("wire_eval_patterns", { days: 30 }, "Was the same call tried again over the last 30 days?");
    const { data, chart_spec, semantic_types } = await chartOf("wire_eval_patterns", input, () => evidence.evalPatterns(input));
    assert.deepEqual(data.values.map(row => row.n), [66.7, 33.3]);
    assert.equal(semantic_types.n, "Percentage");
    assert.match(chart_spec.title, /66\.7% \(2 of 3\).*33\.3% \(1 of 3\)/);
    assert.match(chart_spec.subtitle, /percentage of interactions.*problem.*Nov 16 to Dec 15 \(so far\), Los Angeles time/i);
});

test("weekly activity by source keeps successful-only sources and quiet weeks, unlike a failure split", async () => {
    const split = { days: 30, splitBy: "source", bucket: "week" };
    const input = calendarWeek("wire_trends", split, "Break all my calls down by source each week.");
    const { data, chart_spec, field_display_names, answer } = await chartOf("wire_trends", input, () => evidence.trends(input));
    assert.equal(field_display_names.n, "Work IQ tool calls");
    assert.deepEqual(data.values.filter(row => row.n).map(row => [row.s, row.n]), [["Copilot app", 4], ["Copilot CLI in WSL", 1]]);
    assert.equal(new Set(data.values.map(row => row.k)).size, 5);
    assert.match(chart_spec.subtitle, /Nov 16 to Dec 15.*Los Angeles/);
    assert.match(answer, /80% \(4 of 5\).*20% \(1 of 5\)/s);
    const failures = calendarWeek("wire_trends", split, "Show weekly failures by source.");
    const failed = await chartOf("wire_trends", failures, () => evidence.trends(failures));
    assert.equal(failed.field_display_names.n, "Failed Work IQ tool calls");
    assert.deepEqual(failed.data.values.filter(row => row.n).map(row => row.n), [3]);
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
});
