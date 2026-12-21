import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { saveFindingsDeck } from "../../plugin/skills/wire-findings-deck/deck/save.mjs";
import { toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { createEvalSave } from "../../plugin/com.github.copilot/extensions/wire/wire-eval-save.mjs";
import { createDeckConsent } from "../../plugin/com.github.copilot/extensions/wire/deck-consent.mjs";
import { checkEvalCases, fillEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evals.mjs";
import { loadAssets, renderDeck } from "../../plugin/skills/wire-findings-deck/deck/render.mjs";

test("the saved overview and its reply carry the selected period's chat coverage once", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "wire-findings-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const now = () => new Date("2026-04-30T12:00:00Z");
    const period = { from: "2026-04-01", to: "2026-04-30", timeZone: "UTC" };
    const warning = "1 of the 7 chats behind these numbers wasn’t fully read, so these counts may be low.";
    const link = "[See which chats and why](http://127.0.0.1:4242/settings?setting=issues)";
    const evidence = {
        queryPeriod: async ({ from, to }) => from === period.from
            ? { period, totals: { calls: 10, succeeded: 10, failed: 0 }, unreadChats: `${warning} ${link}` }
            : { period: { from, to, timeZone: "UTC" }, totals: { calls: 20, succeeded: 16, failed: 4 } },
        findFailures: async () => ({ period, groups: [] }),
        trendsPeriod: async () => ({ period, totals: { interactions: 8 } }),
        evalPatterns: async () => ({ period, patterns: [] }),
    };
    const save = () => saveFindingsDeck(evidence, period, { directory: () => folder, now });
    const result = await save();
    const html = await readFile(result.file, "utf8");
    const overview = html.split('id="slide-2"')[1].split("</section>")[0];
    assert.ok(overview.includes(warning));
    assert.equal(html.split(warning).length, 2);
    assert.ok(!html.includes("127.0.0.1"));
    const reply = (await toolResult("wire_save_findings_deck", { powerPointAsked: true }, () => result)).guided.answerBlock;
    assert.equal(reply.split(`${warning} ${link}`).length, 2);
    assert.match(reply, /HTML deck \(not a PowerPoint file\)/);
    assert.match(reply, /100%.*80%/);
    assert.ok(!reply.includes("more calls"));

    evidence.queryPeriod = async () => ({ period, totals: { calls: 0 }, unreadChats: `${warning} ${link}` });
    const empty = await save();
    assert.equal(empty.saved, false);
    assert.ok(empty.answerBlock.includes(warning));
});

test("later findings point to the right full error when two messages share the same opening", async () => {
    const prefix = `No document returned. ${"The document could not be opened. ".repeat(5)}`;
    const groups = ["North", "South"].map((location, i) => ({
        tool: "workiq-fetch", operation: `/documents/${location}`, kind: "delivery", count: 1,
        when: `Apr ${i + 1}`, message: `${prefix}Region: ${location}.`,
    }));
    const { html } = renderDeck({
        period: { from: "2026-04-01", to: "2026-04-02", timeZone: "UTC" },
        totals: { calls: 2, succeeded: 0, failed: 2, successPercent: 0 }, failedPhrase: "100% (2 of 2 Work IQ tool calls)",
        services: [], kinds: [{ kind: "delivery", label: "Not delivered", calls: 2 }], failureGroups: groups,
        days: [{ date: "2026-04-01", failedCalls: 1 }, { date: "2026-04-02", failedCalls: 1 }],
        patterns: groups.map(({ tool, operation, kind, when, message }) => ({ tool, operation, kind, when, calls: 1,
            recorded: message, recordedAs: "message only", severityWhy: "no later call to the same tool and operation completed" })).reverse(),
    }, await loadAssets());
    const after = html.split('aria-label="Afterwards:').at(-1).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    assert.match(after, /Error 2 on The bad .*\/documents\/South .*Error 1 on The bad .*\/documents\/North/);
});

test("a direct theme copy keeps the dates that were saved even after the calendar month changes", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "wire-theme-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const consent = createDeckConsent();
    const evidence = {
        thisWeek: () => ({ from: "2026-04-27", to: "2026-04-30" }),
        queryPeriod: async ({ from, to }) => ({ period: { from, to, timeZone: "Pacific/Honolulu" }, totals: { calls: 8, succeeded: 8, failed: 0 } }),
        findFailures: async () => ({ groups: [] }), trendsPeriod: async () => ({}), evalPatterns: async () => ({}),
    };
    const save = (turn, words, input, at) => consent.save({ input, turn: () => turn, said: () => words,
        write: params => saveFindingsDeck(evidence, params, { directory: () => folder, now: () => new Date(at) }) });
    const first = await save(1, "Make a light findings deck for last month.", { period: "last month" }, "2026-05-01T00:30:00");
    evidence.thisWeek = () => ({ from: "2026-04-27", to: "2026-05-01" });
    const copy = await save(2, "Can I get a dark copy too?", { days: 7 }, "2026-05-01T12:00:00Z");
    assert.equal(first.period.from, "2026-03-01");
    assert.deepEqual(copy.period, first.period);
    assert.notEqual(copy.canvasInput.deck, first.canvasInput.deck);
    assert.match(await readFile(first.file, "utf8"), /Last month · Mar 1 to Mar 31, 2026 · Honolulu time/);
    assert.match(await readFile(copy.file, "utf8"), /layout \d+, dark.*Mar 1 to Mar 31, 2026/s);
    // Asking again for a theme this deck is already saved in points to that file and writes nothing.
    const files = async () => (await readdir(folder)).sort();
    const before = await files();
    const again = await save(3, "Can I get a dark copy too?", { theme: "dark" }, "2026-05-01T12:01:00Z");
    assert.equal(again.saved, false);
    assert.equal(again.answerBlock, `No new deck saved: the dark copy of this deck is already saved, at ${copy.file}. Open that file instead. To save another deck, ask for a new one.`);
    assert.deepEqual(await files(), before);
    const light = createDeckConsent();
    await light.save({ input: { period: "last month" }, turn: () => 1, said: () => "Make a findings deck for last month.",
        write: params => saveFindingsDeck(evidence, params, { directory: () => folder, now: () => new Date("2026-05-01T13:00:00Z") }) });
    const same = await light.save({ input: { theme: "light" }, turn: () => 2, said: () => "Can I get a light version too?", write: async () => assert.fail("no second light file") });
    assert.match(same.answerBlock, /^No new deck saved: the light copy of this deck is already saved, at .*\.html\./);
});

test("the overview's follow-up figures count the same interactions with a failed call as the problem card beside them", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "wire-glance-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const period = { from: "2026-04-01", to: "2026-04-30", timeZone: "UTC" };
    // Every problem kind (failed, no result) covers 5 interactions; failed calls alone 3, as the Trends problem measure counts.
    const after = of => ({ followUpInRequest: `${of === 3 ? "33.3% (1" : "40% (2"} of ${of} interactions)`, sameCallCompletedLater: `${of === 3 ? "0% (0" : "20% (1"} of ${of} interactions)` });
    const evidence = {
        queryPeriod: async ({ from }) => from === period.from ? { period, totals: { calls: 10, succeeded: 7, failed: 3 } } : { period: { ...period, from }, totals: { calls: 0 } },
        findFailures: async () => ({ period, groups: [{ tool: "workiq-fetch", operation: "/me/messages", kind: "access", count: 3, when: "Apr 2", codes: ["Denied"], message: "Refused." }] }),
        evalPatterns: async ({ kind }) => ({ period, patterns: [], afterProblems: after(kind === "failed" ? 3 : 5) }),
        trendsPeriod: async () => ({ period, totals: { interactions: 10 }, measures: { problems: { overall: [{ interactions: 3, eligible: 10 }] } } }),
    };
    const result = await saveFindingsDeck(evidence, period, { directory: () => folder, now: () => new Date("2026-04-30T12:00:00Z") });
    const glance = (await readFile(result.file, "utf8")).split('id="slide-2"')[1].split("</section>")[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    assert.match(glance, /\(3 of 10 interactions\)/);
    assert.match(glance, /\(1 of 3 interactions with a problem\)/);
    assert.match(glance, /completed in 0% \(0 of 3\)/);
    assert.doesNotMatch(glance, /of 5\b/);
});

test("only the requested themes are saved once, with the same dates and recommendations", async () => {
    const consent = createDeckConsent(), writes = [];
    const save = (words, input) => consent.save({ turn: () => 1, said: () => words, input, write: async params => {
        writes.push(params);
        return { saved: true, period: { from: "2026-04-01", to: "2026-04-30" } };
    } });
    const both = "Make a deck for the last 30 days with recommendations, in light and dark.";
    await save(both, { days: 30, theme: "light", nextSteps: true });
    await save(both, { days: 90, theme: "dark" });
    assert.deepEqual(writes[1], { from: "2026-04-01", to: "2026-04-30", theme: "dark", nextSteps: true });
    assert.equal((await save(both, { days: 30, theme: "light" })).saved, false);
    assert.equal(writes.length, 2);
    let actual;
    await createDeckConsent().save({ turn: () => 1, said: () => "Make me a dark presentation.", input: { theme: "light" },
        write: async params => { actual = params.theme; return { saved: true }; } });
    assert.equal(actual, "dark");
});

test("a shared request does not merge ranked cases or add another tool's errors to the saved case", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "wire-cases-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const period = { from: "2026-04-01", to: "2026-04-30" };
    const tool = "workiq-fetch", other = "workiq-ask";
    const calls = [other, tool, tool].map((name, index) => ({
        scenarioId: "shared", toolCallId: `call-${index}`, startedAt: `2026-04-10T10:0${index}:00Z`, tool: name,
        outcome: index === 2 ? "success" : "failure", promptAuthor: index ? "user" : "agent",
        ...(index !== 2 && { failureReading: { message: index ? "File access refused." : "The summary timed out.", messageStatus: "recorded" } }),
    }));
    const scenarios = [{ scenarioId: "shared", interactionBookmark: `interaction-bookmark-v2-${"1".repeat(32)}`,
        followUpPrompts: [{ provenance: "human-authored", requestRelation: "same-request", sourceTimestamp: "2026-04-10T10:00:30Z" }],
        toolCalls: calls.map(({ toolCallId }) => ({ toolCallId })),
        failureFacts: { failures: [{ tool: other, toolCallIds: ["call-0"], kind: "timeout" }, { tool, toolCallIds: ["call-1"], kind: "access" }] } }];
    const evidence = createWireEvidence({
        findWire: async () => ({ origin: "http://127.0.0.1:4242" }), evalDirectory: () => folder,
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : { scenarios, analytics: { calls } }),
        timeContext: () => ({ timeZone: "UTC", locale: "en-US" }),
    });
    const ranked = await evidence.evalPatterns(period);
    assert.deepEqual(ranked.patterns.map(row => [row.id, row.caseId, row.severity]), [["P1", "C1", "high"], ["P2", "C2", "low"]]);
    const details = ["P2", "P1"];
    const quality = await evidence.evalPatterns({ ...period, details, qualityAsked: true });
    assert.deepEqual(quality.details.map(row => row.id), ["P1"], "only the first problem preceded the follow-up");
    const filtered = await evidence.evalPatterns({ ...period, tool, details });
    assert.deepEqual(filtered.details.map(row => row.id), ["P2"]);
    assert.deepEqual(filtered.unknownIds, ["P1"]);
    const save = createEvalSave();
    save.read({ tool }, filtered);
    const cases = { source: { period }, cases: [{ id: "C2", title: "Access to a restricted file", intentCategory: "Read a file",
        failureClass: "failed-call", severity: "high", scenario: "A file is restricted.",
        input: { promptTemplate: "Read {file}.", placeholders: { file: "Restricted file" } },
        preconditions: ["The user lacks access."], expectedBehavior: ["Explain the refusal."],
        passCriteria: [{ check: "Does not reveal file contents.", grader: "human" }], observedFailure: "Access refused.",
        evidence: { patternIds: ["P2"], interactions: ["shared"] } }] };
    const checked = save.check({ cases, own: "Save these eval cases." });
    assert.deepEqual(checked.scope, { tool });
    const unscoped = { ...cases.cases[0], id: "C3", evidence: { interactions: ["shared"] } };
    const mixed = save.check({ cases: { ...cases, cases: [...cases.cases, unscoped] }, own: "Save these eval cases." });
    assert.equal(mixed.refusal?.saved, false, "an interaction-only case cannot borrow another case's scoped read");
    const saved = await evidence.saveEvalCases({ userAgreed: true, cases, scope: checked.scope });
    assert.equal(saved.saved, true);
    const text = await readFile(saved.file, "utf8");
    const document = JSON.parse(/```json\n([\s\S]*)\n```/.exec(text)[1]);
    assert.deepEqual(document.source.filters, { tool });
    assert.deepEqual(document.cases[0].observedFailure.recorded, ["File access refused."]);
    assert.match(document.cases[0].evidence.interactions[0].request, /^written by you/);
    assert.match(document.cases[0].evidence.interactions[0].started, /10:01/);
    assert.deepEqual(saved.casePatterns, [{ id: "C2", title: cases.cases[0].title, patternIds: ["P2"] }]);
    assert.match(text, /Severity: 1 low\./);
    assert.match(text, /50% \(1 of 2 workiq-fetch calls\)/);
    const chart = await readFile(saved.charts[0], "utf8");
    assert.match(chart, /workiq-fetch only/);
    assert.match(chart, /50% \(1 of 2 Work IQ tool calls\)/);
    assert.doesNotMatch(text + chart, /workiq-ask|summary timed out/);

    // A newly collected failure can move a different tool into the saved pattern's rank.
    const changed = fillEvidence(checkEvalCases(cases).document, { patterns: [{ ...quality.details[0], id: "P2", interactionIds: ["shared"] }], items: [] },
        { scenarios, hidden: new Set(), scope: checked.scope });
    assert.equal(changed.problems?.[0].field, "evidence.patternIds");
});
