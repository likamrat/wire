import test from "node:test";
import assert from "node:assert/strict";
import { proposeReportContext, reportPromptAllowed } from "../../lib/report-context.mjs";
import { retainedContextFixture } from "../reader/request-context-fixture.mjs";
import { reportContextFixture } from "./report-context-fixture.mjs";
import { createExportController, buildSanitizedBundle, addsNothing } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { privateFixture, fixture } from "../support/helpers.mjs";
import { createReportDraft } from "../../web/report-draft.mjs";

test("report context uses the reader's exact links without enlarging analytical membership", () => {
    const { records } = retainedContextFixture();
    const selected = [records[1]], before = structuredClone(selected);
    const proposal = proposeReportContext(records, selected, ["user", "agent", "unknown"]);
    assert.deepEqual(proposal.anchors[0].groups.map(group => group.scenario.scenarioId),
        records.slice(0, 3).map(record => record.scenarioId));
    assert.equal(proposal.anchors[0].groups.some(group => group.scenario === records[3]), false);
    assert.deepEqual(selected, before);
    const disconnected = structuredClone(records[0]);
    disconnected.scenarioId = "same-chat-without-link";
    disconnected.followUpPrompts = [];
    disconnected.userPrompt.sourceEventId = "no-link";
    assert.equal(proposeReportContext([...records, disconnected], selected, ["user"]).anchors[0].groups.length, 3);
});

test("bounded copies preserve counts and verdict scopes and mask every contextual field", async t => {
    const { context, records } = await reportContextFixture(t);
    const controller = createExportController(context);
    const state = await loadBoardState(context);
    const selection = { kind: "selected", revision: state.revision, scenarioIds: [records[1].scenarioId], promptAuthors: ["user"] };
    const plain = await controller.preview("context-owner", undefined, { formats: ["json", "markdown"] }, selection);
    const withContext = await controller.preview("context-owner", undefined,
        { formats: ["json", "markdown"], recordedContext: true }, selection);
    assert.deepEqual(withContext.snapshot.selectionScope, plain.snapshot.selectionScope);
    assert.deepEqual(withContext.records, plain.records);
    assert.deepEqual(withContext.snapshot.summary, plain.snapshot.summary);
    const metrics = bundle => bundle.snapshot.evaluationFacts.metrics.map(({ createdAt, ...metric }) => metric);
    assert.deepEqual(metrics(withContext), metrics(plain), "Only preparation timestamps may differ, never metric identities or populations");
    const oldVerdict = state.personalEvaluation.feedback.records[0].assessment;
    assert.equal(withContext.snapshot.evaluationFacts.memberships.some(item => item.interactionRef === oldVerdict.interactionRef), false,
        "The earlier five-document verdict never becomes the changed three-document result's verdict");
    const frozen = withContext.snapshot.recordedContext;
    assert.equal(frozen.schemaVersion, 1);
    assert.match(JSON.stringify(frozen), /Find five synthetic/);
    assert.match(JSON.stringify(frozen), /Three synthetic documents/);
    assert.match(JSON.stringify(frozen), /Here are three synthetic/);
    assert.doesNotMatch(JSON.stringify(frozen), /first@example|reply@example|tenant\.example|UNRELATED_CONTEXT/);
    assert.match(withContext.files["product-report.md"], /Here are three synthetic/);
    assert.equal(withContext.contextReview.some(entry => entry.kind === "response"), true);
    assert.equal(withContext.contextReview.some(entry => Object.hasOwn(entry, "at")), false);
    assert.doesNotMatch(JSON.stringify(frozen), /payloadFile|textRef|deletionKeys|dependencies|sourceConfigRef|sourceEventId/);
});

test("the recorded selector adds no new 500-anchor cap and excludes ineligible source context explicitly", () => {
    const original = retainedContextFixture().records[0];
    const records = Array.from({ length: 501 }, (_, index) => ({ ...original, scenarioId: `group-${index}`,
        sourceSessionId: `chat-${index}`, followUpPrompts: [] }));
    assert.equal(proposeReportContext(records, records, ["user"]).anchors.length, 501);
    const linked = retainedContextFixture().records;
    linked[0].sample = true;
    const proposal = proposeReportContext(linked, [linked[1]], ["user"]);
    assert.equal(proposal.anchors[0].sourceExcludedGroups, 1);
    assert.equal(proposal.anchors[0].groups.some(group => group.scenario === linked[0]), false);
});

test("author exclusions follow the originating group, including duplicated follow-up copies", () => {
    const { records } = retainedContextFixture();
    records[0].userPrompt.authorship = { actor: "agent", basis: "source-agent" };
    const proposal = proposeReportContext(records, [records[1]], ["user"]);
    assert.equal(proposal.anchors[0].authorExcludedGroups, 1);
    assert.equal(proposal.anchors[0].groups.some(group => group.scenario === records[0]), false);
    records[1].userPrompt.authorship = { actor: "agent", basis: "source-agent" };
    records[0].followUpPrompts[0].authorship = { actor: "user", basis: "source-user" };
    assert.equal(reportPromptAllowed(records, records[0], records[0].followUpPrompts[0], ["user"]), false,
        "The linked originating group's author wins over a copied follow-up author");
    assert.equal(reportPromptAllowed(records, records[0], records[0].followUpPrompts[0], ["agent"]), true);
    const unknown = { status: "full", text: "Unattributed retained fragment" };
    assert.equal(reportPromptAllowed(records, records[0], unknown, ["user"]), false);
    const ungrouped = { ...unknown, sourceEventId: "ungrouped", authorship: { actor: "user", basis: "source-user" } };
    assert.equal(reportPromptAllowed(records, records[0], ungrouped, ["user"]), false, "Known sender alone cannot establish the originating group");
    assert.equal(reportPromptAllowed(records, records[0], ungrouped, ["user", "unknown"]), true);
});

test("excluded neighboring originating group cannot leak through the selected group's old follow-up copy", async t => {
    const { records } = retainedContextFixture();
    records[1].userPrompt.authorship = { actor: "agent", basis: "source-agent" };
    records[1].userPrompt.text = "EXCLUDED_NEIGHBOR_CANARY";
    records[0].followUpPrompts[0].text = "EXCLUDED_NEIGHBOR_CANARY";
    records[0].followUpPrompts[0].authorship = { actor: "user", basis: "source-user" };
    for (const record of records) for (const call of record.toolCalls) call.requestArgs = { entityUrls: ["/me/drive/root/children"] };
    const { context } = await privateFixture(t, records);
    const state = await loadBoardState(context), controller = createExportController(context);
    const preview = await controller.preview("author-owner", undefined, { formats: ["json"] },
        { kind: "selected", revision: state.revision, scenarioIds: [records[0].scenarioId], promptAuthors: ["user"] });
    assert.doesNotMatch(JSON.stringify(preview), /EXCLUDED_NEIGHBOR_CANARY/);
    assert.match(JSON.stringify(preview.records), /excluded.*author/i);
});

test("multiple selected anchors share one edit key for the same recorded message and keep per-anchor relations", async t => {
    const { context, records } = await reportContextFixture(t), controller = createExportController(context);
    const state = await loadBoardState(context), selection = { kind: "selected", revision: state.revision,
        scenarioIds: records.map(record => record.scenarioId), promptAuthors: ["user"] };
    const preview = await controller.preview("anchors", undefined, { recordedContext: true, formats: ["json"] }, selection);
    const copies = [...preview.promptReview, ...preview.contextReview].filter(copy => copy.original === records[1].userPrompt.text);
    assert.equal(copies.length, 1, "The retained correction has one review and edit key across anchors and the prompt appendix");
    const contextEntries = preview.snapshot.recordedContext;
    assert.equal(contextEntries.anchors.length, 2);
    assert.deepEqual(contextEntries.anchors.map(anchor => anchor.groups.map(group => group.relation)),
        [["selected", "following"], ["preceding", "selected"]]);
    const rebuilt = await controller.preview("anchors", undefined, { recordedContext: true, formats: ["json"],
        overrides: [{ key: copies[0].key, text: "One edited correction" }] }, selection);
    assert.equal(rebuilt.records.flatMap(record => record.prompts).filter(copy => copy.key === copies[0].key)
        .every(copy => copy.text === "One edited correction"), true);
    assert.equal(rebuilt.snapshot.recordedContext.entries.filter(copy => copy.key === copies[0].key).length, 1);
    assert.equal(rebuilt.snapshot.selectionScope.requestGroups, 2);
});

test("leaving out linked text preserves selected shared-message edits through real report projection", async t => {
    const { context, records } = await reportContextFixture(t), controller = createExportController(context);
    const state = await loadBoardState(context), selection = { kind: "selected", revision: state.revision,
        scenarioIds: records.map(record => record.scenarioId), promptAuthors: ["user"] };
    const draft = createReportDraft();
    draft.change({ recordedContext: true, formats: ["json"] });
    const preview = await controller.preview("privacy-switch", undefined, draft.options(), selection);
    assert.equal(draft.bindContext(preview), true);
    const shared = preview.promptReview.find(copy => copy.original === records[1].userPrompt.text);
    assert.ok(shared);
    draft.change({ overrides: [{ key: shared.key, text: "Kept correction" }] });
    draft.changePromptMode("none");
    const omitted = await controller.preview("privacy-switch", undefined, draft.options(), selection);
    assert.ok(omitted.records.every(record => record.prompts.every(copy => copy.text === null)));
    assert.equal(omitted.snapshot.recordedContext, undefined);
    assert.equal(draft.bindContext(omitted), true);
    draft.changePromptMode("masked");
    const restored = await controller.preview("privacy-switch", undefined, draft.options(), selection);
    assert.equal(restored.records.flatMap(record => record.prompts).filter(copy => copy.text === "Kept correction").length, 2);
    assert.deepEqual(restored.snapshot.selectionScope, preview.snapshot.selectionScope);
});

test("unsupported message identity and missing time remain gaps rather than invented source references", async t => {
    const { context, records } = await reportContextFixture(t);
    const before = await loadBoardState(context);
    await replaceEvidence(context, () => ({ records: before.evidence.map(record => record.scenarioId === records[1].scenarioId
        ? { ...record, userPrompt: { ...record.userPrompt, sourceEventId: 17, sourceTimestamp: null } } : record), importCoverage: {} }));
    const state = await loadBoardState(context);
    const preview = await createExportController(context).preview("missing-identity", undefined, { recordedContext: true, formats: ["json"] },
        { kind: "selected", revision: state.revision, scenarioIds: [records[1].scenarioId], promptAuthors: ["user"] });
    const prompt = preview.snapshot.recordedContext.entries.find(entry => entry.kind === "prompt");
    assert.equal(prompt.eventRef, null);
    assert.equal(prompt.timeStatus, "unknown");
    assert.match(preview.snapshot.recordedContext.anchors[0].gaps.join(" "), /message identity was not retained/);
});

const saved = (id, text, at) => ({ text, status: "full", provenance: "human-authored", ...(id ? { sourceEventId: id } : {}), ...(at ? { sourceTimestamp: at } : {}) });
test("what a person leaves out follows the recorded message through moves, edits, copies and gaps, and only they put it back", async () => {
    const chat = messages => { const record = fixture("choices"); record.userPrompt.sourceEventId = "asked"; record.followUpPrompts = messages; return record; };
    const build = (records, overrides = [], known) => buildSanitizedBundle([records].flat(), "a".repeat(64), { formats: ["json", "html", "markdown"], overrides },
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, known);
    const shows = (bundle, text) => Object.values(bundle.files).some(file => file.includes(text));
    const copyOf = (bundle, text) => bundle.promptReview.find(copy => copy.original?.includes(text));
    const first = saved("first", "Harmless first message"), secret = saved("secret", "CANARY second message"), at = "2026-09-30T12:00:00.000Z";
    const alias = chat([]); Object.assign(alias, { scenarioId: "alias", userPrompt: { ...alias.userPrompt, ...secret } }); alias.toolCalls[0].toolCallId = "alias-call"; alias.toolCalls[0].startEventId = "alias-start";
    for (const [name, before, after, { unsure = 0, harmless = true, known } = {}] of [
        ["an earlier message is added", [secret], [first, secret]],
        ["the recorded text changes", [first, secret], [first, { ...secret, text: "CANARY second message, now longer" }]],
        ["another interaction holds the same message", [first, secret], null],
        ["the interaction it was left out in isn't in this report", [first, secret], null, { harmless: false, known: true }],
        ["no ID, but the same text and time", [saved(null, secret.text, at)], [first, saved(null, secret.text, at)]],
        ["no ID or time, and the messages moved", [saved(null, secret.text)], [saved(null, first.text), saved(null, secret.text)], { unsure: 3, harmless: false }],
        ["it gains an ID", [first, saved(null, secret.text)], [first, secret], { unsure: 3, harmless: false }],
        ["it loses its ID", [first, secret], [first, saved(null, secret.text)], { unsure: 3, harmless: false }],
    ]) {
        const source = chat(before), original = await build(source), key = copyOf(original, "CANARY").key;
        assert.ok(shows(original, "CANARY"), name);
        const records = after ? [chat(after)] : known ? [alias] : [source, alias];
        const bundle = await build(records, [{ key, omit: true }], known ? [source, alias] : undefined);
        assert.equal(shows(bundle, "CANARY"), false, name);
        assert.equal(shows(bundle, "Harmless"), harmless, name);
        assert.equal(bundle.promptReview.filter(copy => copy.unsure).length, unsure, name);
        const back = copyOf(bundle, "CANARY");
        const restored = await build(records, [{ key, omit: true }, { key: back.key, omit: false }].filter((edit, index, all) => all.findLastIndex(other => other.key === edit.key) === index), known ? [source, alias] : undefined);
        assert.ok(shows(restored, "CANARY"), `${name}: put back`);
    }
    const reworded = await build(chat([first, saved(null, secret.text)]), [{ key: copyOf(await build(chat([saved(null, secret.text)])), "CANARY").key, text: "Reworded" }]);
    assert.equal(shows(reworded, "CANARY"), false, "Recorded wording doesn't come back when an edit loses its message");
    // A call's own text follows the call.
    const call = (id, question) => ({ tool: "workiq-ask", toolCallId: id, startEventId: "start-" + id, requestArgs: { question }, toolSucceeded: true, reportedOutcome: "succeeded", apiResults: [] });
    const asked = chat([]); asked.toolCalls = [call("secret", "CANARY question")];
    const later = structuredClone(asked); later.toolCalls.unshift(call("other", "Harmless question"));
    const askedKey = copyOf(await build(asked), "CANARY").key, tools = await build(later, [{ key: askedKey, omit: true }]);
    assert.deepEqual([shows(tools, "CANARY"), shows(tools, "Harmless")], [false, true]);
    // A query has only a place among its call's arguments, so when those change, all of that call's text waits for the person.
    const queried = (...query) => { const record = chat([]); record.toolCalls = [{ ...call("queries"), tool: "workiq-retrieve", requestArgs: { query, strategy: "search" } }]; return record; };
    const moved = await build(queried("Newest query", "CANARY query"), [{ key: copyOf(await build(queried("CANARY query")), "CANARY").key, omit: true }]);
    assert.deepEqual([shows(moved, "CANARY"), shows(moved, "Newest"), moved.promptReview.filter(copy => copy.unsure).length], [false, false, 2]);
    // One call kept in two interactions shares its choice. A shared call ID with no chat, or with another completion, can only leave text out.
    for (const [name, change, expected] of [["same call", {}, [false, 0]], ["another completion", { call: { startEventId: "start-again", completionEventId: "end-again" } }, [true, 1]], ["no chat", { record: { sourceSessionId: null } }, [true, 1]], ["another call whose start has that ID", { call: { toolCallId: "elsewhere", startEventId: "secret", completionEventId: "end-again" } }, [true, 0]]]) {
        const pair = ["first-owner", "second-owner"].map((id, index) => { const record = structuredClone(asked); Object.assign(record, { scenarioId: id }, change.record);
            Object.assign(record.toolCalls[0], { completionEventId: "end" }, index ? change.call : {}); record.userPrompt.sourceEventId = id; return record; });
        const keys = (await build(pair)).records.map(record => record.prompts.find(prompt => prompt.kind === "tool").key);
        const back = await build(pair, [{ key: keys[0], omit: true }, { key: keys[1], omit: false }]), left = await build(pair, [{ key: keys[0], omit: true }]);
        assert.deepEqual([back.promptReview.find(copy => copy.key === keys[0]).omitted, left.promptReview.filter(copy => copy.unsure).length], expected, name);
        assert.equal(shows(left, "CANARY"), name.startsWith("another call"), name);
    }
    // A prompt whose interaction changed its reference, chosen in the page: only that chat waits.
    const plain = chat([]), elsewhere = chat([]); delete plain.userPrompt.sourceEventId; plain.userPrompt.text = "CANARY prompt";
    Object.assign(elsewhere, { scenarioId: "elsewhere", sourceSessionId: "another-chat" }); elsewhere.userPrompt.text = "Harmless other chat"; elsewhere.toolCalls[0].toolCallId = "other-call"; elsewhere.toolCalls[0].startEventId = "other-start";
    const { key, chat: from } = copyOf(await build([plain, elsewhere]), "CANARY"), renamed = structuredClone(plain); renamed.scenarioId = "renamed";
    const prompts = await build([renamed, elsewhere], [{ key, omit: true, chat: from }]);
    assert.deepEqual([shows(prompts, "CANARY"), shows(prompts, "Harmless")], [false, true]);
});

test("one-click masking counts as the same report only when nothing new shows", () => {
    const before = { formats: ["html", "json"], promptMode: "original", records: [{ prompts: [{ text: "Mail nadia@example.invalid today", omitted: false }, { text: null, omitted: true }] }], code: "accessDenied" };
    const next = change => { const after = structuredClone(before); after.promptMode = "masked"; after.records[0].prompts[0].text = "Mail [email identifier removed] today"; change(after); return addsNothing(before, after); };
    assert.equal(next(() => {}), true);
    for (const change of [after => { after.records[0].prompts[1] = { text: "Was left out", omitted: false }; }, after => { after.records[0].prompts[0].text += " and Falcon"; },
        after => { after.formats.push("markdown"); }, after => { after.code = "notFound"; }, after => { after.extra = 1; }, after => { delete after.code; }]) assert.equal(next(change), false);
});
