import assert from "node:assert/strict";
import test from "node:test";
import { addedSources, recordedUsage } from "../../lib/interaction-usage.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { createUsageReading } from "../../web/usage-reading.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { askedAbout } from "../../plugin/com.github.copilot/extensions/wire/wire-completion.mjs";
import manifest from "../../plugin/com.github.copilot/extensions/wire/extension.json" with { type: "json" };
import { calendarWeek, createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";

const step = (n, input, output, cacheRead = 0) => ({
    apiCallId: `model-request-${n}`, receiptId: `receipt-${n}`, model: "example", at: `2026-10-01T09:00:0${n}Z`,
    tokens: { freshInput: input - cacheRead, cacheRead, cacheWrite: 0, output },
});
const question = "How many tokens did this prompt add, how much came from tool results, and how much did Copilot write?";

function readCard(snapshot, { hidden = false } = {}) {
    const evidence = createWireEvidence({
        findWire: async () => ({ origin: "http://wire.invalid" }),
        hiddenCards: () => ({ refs: new Set(hidden ? [snapshot.scenarios[0].cardVisibilityRef] : []), unknown: false }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot") ? snapshot : {}),
    });
    return (words = question, selection = { record: snapshot.scenarios[0].interactionBookmark }) => {
        const input = calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction", selection), words, evidence);
        return toolResult("wire_get_interaction", input, () => evidence.getInteraction(input));
    };
}

test("a selected card's added input, grouped results and output match the reader, not period usage or result bytes", async t => {
    const record = fixture("metered");
    record.usageBaseline = { input: 8400, at: "2026-10-01T08:59:00Z" };
    record.toolCalls = [1, 2, 3].map(n => ({ ...record.toolCalls[0], toolCallId: `call-${n}`, startEventId: `start-${n}` }));
    record.toolCalls[1].returnedTextBytes = 1890;
    record.toolCalls[2].returnedTextBytes = 2472;
    record.usageCalls = [{ ...step(1, 14720, 134, 8400), linkedToolStarts: record.toolCalls.map(call => call.startEventId) },
        { ...step(2, 15980, 484, 14720), linkedToolStarts: [], answer: true }];
    const { context } = await privateFixture(t, [record, { ...fixture("other"), sourceSessionId: "other-chat" }]);
    const snapshot = await currentStatePayload(context);
    snapshot.scenarios.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId));
    const card = snapshot.scenarios[0];
    const texts = [], node = text => {
        texts.push(text ?? "");
        return { dataset: {}, classList: { add() {} }, append() {}, insertRow: () => node(), createTHead: () => node(), createTBody: () => node() };
    };
    createUsageReading({ addedSources }).usageReading((tag, cls, text) => node(text), node(), card, String, () => "");
    const read = readCard(snapshot);
    const result = await read();
    assert.equal(result.resultType, "success");
    for (const value of [7446, 6320, 1126, 23120, 618, 484, 134]) {
        assert.ok(texts.join(" ").includes(value.toLocaleString()), `reader ${value}`);
        assert.ok(result.textResultForLlm.includes(value.toLocaleString("en-US")), `agent ${value}`);
    }
    assert.match(result.guided.tokenLines, /7,446.*618.*6,320.*workiq-fetch.*1,126.*23,120.*484.*134/s);
    assert.equal(result.guided.tokenLines.match(/1,126/g).length, 1);
    assert.match(result.guided.closingSentence, /7,446.*618/);
    assert.ok(result.textResultForLlm.includes(card.interactionBookmark));
    assert.doesNotMatch(result.textResultForLlm, /SYNTHETIC_PRIVATE|model-request-|receipt-|linkedToolStarts|start-1|30,700|1,890|2,472|4,362/);
    assert.doesNotMatch((await read("Which tools ran on this card?")).textResultForLlm, /tokenLines|7,446/);
    assert.doesNotMatch((await read("Were the access tokens expired?")).textResultForLlm, /tokenLines|7,446/);
    const refused = await readCard(snapshot, { hidden: true })();
    assert.match(refused.textResultForLlm, /interaction_hidden/);
    assert.doesNotMatch(refused.textResultForLlm, /7,446|1,126/);
    assert.equal(calendarWeek("wire_trends", { measures: ["usage"] }, "Show input and output tokens this month.").tokenSplit, true);
});

test("previousOf carries only the token topic, never the current card's amounts", async () => {
    const about = manifest.tools.find(tool => tool.name === "wire_get_interaction").parameters.properties.about;
    assert.ok(about.items.enum.includes("tokens"));
    assert.equal(about.maxItems, about.items.enum.length);
    const prior = recordedUsage([step(1, 14720, 134, 8400), { ...step(2, 9972, 350, 9132), answer: true }], { input: 8400 });
    const records = [recordedUsage([step(1, 1300, 618)], { input: 200 }), prior, null].map((usage, i) => ({
        ...fixture(`record-${i}`), capturedAt: `2026-10-0${3 - i}T09:00:00Z`, usage, usageSources: addedSources(usage),
        interactionBookmark: `interaction-bookmark-v2-${String(i).repeat(32)}`,
        userPrompt: { authorship: { actor: "agent" } }, ...(!usage && { usageGap: "partial-receipts" }),
    }));
    const read = readCard({ scenarios: records, analytics: { calls: records.map(r => ({ scenarioId: r.scenarioId, tool: "workiq-fetch" })) } });
    const first = await read();
    assert.match(first.guided.tokenLines, /1,100.*618/);
    const previous = await read("And the preceding one?", { previousOf: first.guided.interactionId, about: ["tokens"] });
    assert.match(previous.guided.tokenLines, /6,320.*484.*smaller.*17,532.*350.*134/s);
    assert.match(previous.guided.tokenLines, /doesn't mean the tools returned nothing/);
    assert.match(previous.guided.reply, /preceding visible request/);
    assert.ok(previous.textResultForLlm.includes(records[1].interactionBookmark));
    assert.doesNotMatch(previous.textResultForLlm, /your message|1,100|618/i);
    const absent = await read("And before that?", { previousOf: previous.guided.interactionId, about: ["tokens"] });
    assert.match(absent.guided.tokenLines, /no verified token count.*Some model calls/s);
    assert.doesNotMatch(absent.textResultForLlm, /6,320|484|17,532|0 tokens/);
});

test("unknown input, aggregate-only output and conflicting charges never borrow a split", async () => {
    const metered = recordedUsage([step(1, 3400, 91)], { input: 3000 });
    const card = { ...fixture(), interactionBookmark: `interaction-bookmark-v2-${"a".repeat(32)}` };
    const lines = async fields => (await readCard({ scenarios: [{ ...card, ...fields }] })()).guided.tokenLines;
    const old = await lines({ usage: metered });
    assert.match(old, /400 tokens.*91 tokens.*doesn't provide the split.*can't separate final-answer/s);
    const unknown = await lines({ usage: recordedUsage([step(1, 3400, 91)], { unmetered: true }) });
    assert.match(unknown, /Input added: unavailable.*91 tokens.*preceding model request had no token count/s);
    assert.doesNotMatch(unknown, /3,400|added: 0/);
    const delegated = await lines({ usage: recordedUsage([{ ...step(1, 3700, 47), subagent: true }]) });
    assert.match(delegated, /Input added: unavailable.*47 tokens.*Only sub-agent/s);
    assert.doesNotMatch(delegated, /3,700/);
    assert.match(await lines({ usage: null, usageGap: "shared-model-charge" }), /no verified token count.*same model charge/s);
    const starts = [{ startEventId: "a", tool: "workiq-fetch" }, { startEventId: "b", tool: "workiq-retrieve" }];
    const start = recordedUsage([{ ...step(1, 90, 12), linkedToolStarts: ["a", "b"] }, step(2, 157, 14), step(3, 190, 6)], { input: 0, chatStart: true });
    const grouped = await lines({ usage: start, usageSources: addedSources(start, starts) });
    assert.match(grouped, /164 tokens.*setup, prompt and attached context: 90 tokens.*workiq-fetch and workiq-retrieve results: 55 tokens.*Other tools and context: 19 tokens/s);
    assert.equal(grouped.match(/55 tokens/g).length, 1);
    const warm = recordedUsage([step(1, 4020, 88, 4000)]);
    assert.match(await lines({ usage: warm, usageSources: addedSources(warm) }), /20 tokens.*didn't re-read from cache.*4,000 tokens/s);
    const cold = recordedUsage([{ ...step(1, 5500, 20), linkedToolStarts: ["a"] }, { ...step(2, 5560, 4), linkedToolStarts: ["b"] }, step(3, 5574, 7)], { input: 5000 });
    assert.match(await lines({ usage: cold, usageSources: addedSources(cold, starts) }),
        /550 tokens.*together: 50 tokens.*workiq-fetch results: 40 tokens.*workiq-retrieve results: 10 tokens.*Re-sent context: 5,000 tokens/s);
});
