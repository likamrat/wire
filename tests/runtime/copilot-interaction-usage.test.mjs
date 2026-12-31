import assert from "node:assert/strict";
import test from "node:test";
import { addedSources, recordedUsage } from "../../lib/interaction-usage.mjs";
import { errorDiagnostic } from "../../lib/failure-details.mjs";
import { STEERING_FOLLOW_UP } from "../../lib/history.mjs";
import { promptAuthorship } from "../../lib/prompt-authorship.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { createRequestContext } from "../../web/request-context.mjs";
import { recordedResponseTiming } from "../../lib/response-timing.mjs";
import { createRequestTiming } from "../../web/request-timing.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { createCallInvestigation } from "../../web/call-investigation.mjs";
import { createUsageReading } from "../../web/usage-reading.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { askedAbout, createCompletionGuard } from "../../plugin/com.github.copilot/extensions/wire/wire-completion.mjs";
import manifest from "../../plugin/com.github.copilot/extensions/wire/extension.json" with { type: "json" };
import { calendarWeek, createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { resultData, toolResult } from "../../plugin/com.github.copilot/extensions/wire/wire-guidance.mjs";

const step = (n, input, output, cacheRead = 0) => ({
    apiCallId: `model-request-${n}`, receiptId: `receipt-${n}`, model: "example", at: `2026-10-01T09:00:0${n}Z`,
    tokens: { freshInput: input - cacheRead, cacheRead, cacheWrite: 0, output },
});
const question = "How many tokens did this prompt add, how much came from tool results, and how much did Copilot write?";

function cardEvidence(snapshot, hidden = []) {
    return createWireEvidence({
        findWire: async () => ({ origin: "http://wire.invalid" }),
        hiddenCards: () => ({ refs: new Set(hidden), unknown: false }),
        fetchImpl: async url => Response.json(url.endsWith("/api/session") ? { capability: "a".repeat(64) } : url.endsWith("/api/snapshot") ? snapshot : {}),
    });
}

function readCard(snapshot, { hidden = false } = {}) {
    const evidence = cardEvidence(snapshot, hidden ? [snapshot.scenarios[0].cardVisibilityRef] : []);
    return (words = question, selection = { record: snapshot.scenarios[0].interactionBookmark }) => {
        const input = calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction", selection), words, evidence);
        return toolResult("wire_get_interaction", input, () => evidence.getInteraction(input));
    };
}

test("the permitted prompt read keeps each sender separate and withholds hidden events in either role", async t => {
    const visible = fixture("visible"), other = fixture("other");
    const message = (id, actor, basis, issue) => ({ sourceEventId: `event-${id}`, text: `message ${id}`, status: "full",
        sourceTimestamp: `2026-10-01T10:00:0${id}Z`, authorship: { actor, basis, ...(issue && { issue }) } });
    visible.userPrompt = message(1, "user", "source-user");
    visible.followUpPrompts = [{ ...message(2, "agent", "host-system"), association: STEERING_FOLLOW_UP },
        message(3, "unknown", "system-source"), message(4, "unknown", "system-source", "delivery-layout-v1"),
        message(5, "agent", "autopilot"), message(6, "agent", "host-skill")];
    other.userPrompt = visible.followUpPrompts[3];
    other.followUpPrompts = [visible.followUpPrompts[4]];
    const { context } = await privateFixture(t, [visible, other]);
    const snapshot = await currentStatePayload(context);
    const hidden = snapshot.scenarios.find(r => r.scenarioId === "other");
    const evidence = cardEvidence(snapshot, [hidden.cardVisibilityRef]);
    const read = () => evidence.promptText({ interactionId: "visible" });
    const result = await read();
    assert.equal(result.prompt.sender, "Human");
    assert.equal(result.followUps[0].sender, "Agent");
    assert.match(result.followUps[0].senderReason, /Copilot sent this message itself/);
    assert.deepEqual(result.contextMessages.map(item => item.sender), [null, null]);
    assert.match(result.contextMessages[0].senderReason, /not who wrote/);
    assert.match(result.contextMessages[1].senderReason, /couldn't check what the model received/);
    assert.doesNotMatch(JSON.stringify(result), /message [56]|automatically|skill instructions|event-|delivery-layout|authorship/);
    hidden.followUpPrompts.push(visible.userPrompt);
    assert.equal((await read()).prompt, null);
    const ordinary = await evidence.getInteraction({ interactionId: "visible" });
    assert.doesNotMatch(JSON.stringify(ordinary), /message [1-6]|senderReason|Copilot sent this message itself|2026-10-01T10:00:01Z/);
    hidden.sourceSessionId = "cli-wsl.test-session";
    hidden.chatOrigin = "cli-wsl";
    assert.equal((await read()).contextMessages.length, 4);
    assert.equal((await read()).prompt.sender, "Human");
    const selected = snapshot.scenarios.find(r => r.scenarioId === "visible");
    selected.chatOrigin = "cli-wsl";
    assert.equal((await read()).prompt, null, "qualified and legacy copies in the same source still overlap");
});

test("the permitted read agrees with the reader on one exact visible sender without changing the later message's relation", async t => {
    const selected = fixture("selected"), other = fixture("other");
    selected.userPrompt = { ...selected.userPrompt, sourceEventId: "root", sourceTimestamp: "2026-10-01T10:00:00Z" };
    const later = { sourceEventId: "later", sourceTimestamp: "2026-10-01T10:00:01Z", text: "  Just Monday.\n", status: "full",
        provenance: "recorded-user-message-origin-unverified", association: STEERING_FOLLOW_UP };
    selected.followUpPrompts = [later];
    other.userPrompt = { ...later, association: undefined, authorship: { actor: "agent", basis: "host-system" } };
    const { context } = await privateFixture(t, [selected, other]);
    const snapshot = await currentStatePayload(context);
    const anchor = snapshot.scenarios.find(r => r.scenarioId === "selected"), donor = snapshot.scenarios.find(r => r.scenarioId === "other");
    const reader = createRequestContext();
    const read = async (records, hidden = []) => {
        const input = { interactionId: "selected" };
        const evidence = cardEvidence({ ...snapshot, scenarios: [anchor, ...records] }, hidden);
        const answer = await toolResult("wire_get_prompt_text", input, () => evidence.promptText(input));
        assert.doesNotMatch(answer.textResultForLlm, /SYNTHETIC_PRIVATE_FOLLOWUP|private donor|sourceEventId|host-system|senderReading|cardVisibilityRef/);
        return JSON.parse(answer.textResultForLlm);
    };
    const compare = async (records, expected) => {
        const message = reader.select([anchor, ...records], "selected", { authorship: promptAuthorship, hidden: new Set() })
            .messages.find(item => item.source.sourceEventId === "later").source;
        assert.equal(promptAuthorship.read(message).actor, expected);
        const { followUps, contextMessages } = await read(records);
        assert.equal(contextMessages.length, 0);
        assert.equal(followUps[0].requestRelation, "same-request");
        assert.equal(followUps[0].text, later.text);
        assert.equal(followUps[0].sender, expected === "agent" ? "Agent" : null);
        if (expected === "agent") assert.equal(followUps[0].senderReason, promptAuthorship.senderNote(message));
    };
    await compare([donor], "agent");
    const copy = { ...donor, userPrompt: { ...selected.userPrompt, sourceEventId: "different", text: "private donor" },
        followUpPrompts: [{ ...donor.userPrompt, requestRelation: "next-message", senderReading: donor.promptSender }] };
    await compare([copy], "agent");
    for (const records of [[], [donor, { ...copy, scenarioId: "duplicate" }], [{ ...donor, sourceSessionId: "different" }],
        [{ ...donor, sourceHost: "copilot-app-chat" }], [{ ...donor, chatOrigin: "cli-wsl" }], [{ ...donor, sourceOrigin: "cli-windows" }],
        ...[{ text: later.text.trim() }, { status: "partial" }, { sourceTimestamp: "2026-10-01T10:00:02Z" },
            { sourceEventId: "different" }, { capture: { conflict: true } }, { capture: { reason: "ambiguous-link" } },
            { requestRelation: "conflicting" }, { authorship: { actor: "unknown", basis: "conflicting-source" } }]
            .map(change => [{ ...donor, userPrompt: { ...donor.userPrompt, ...change } }])]) {
        await compare(records, "unknown");
    }
    for (const hidden of [donor, copy]) assert.deepEqual((await read([hidden], [hidden.cardVisibilityRef])).followUps, []);
    const ordinary = await cardEvidence(snapshot).getInteraction({ interactionId: "selected" });
    assert.doesNotMatch(JSON.stringify(ordinary), /Just Monday|Copilot sent this message itself/);
    const [own] = anchor.followUpPrompts;
    assert.equal(own.authorship, undefined);
    anchor.followUpPrompts.push({ ...own });
    await compare([donor], "unknown");
    anchor.followUpPrompts.pop();
    own.requestRelation = "next-message";
    const next = await read([donor]);
    assert.equal(next.followUps.length, 0);
    assert.equal(next.contextMessages[0].sender, "Agent");
    assert.equal(next.contextMessages[0].requestRelation, "next-message");
    own.requestRelation = "same-request";
    own.authorship = { actor: "unknown", basis: "conflicting-source" };
    await compare([donor], "unknown");
    own.authorship = { actor: "user", basis: "source-user" };
    own.senderReading = { sender: "Human", senderReason: promptAuthorship.senderNote(own) };
    assert.equal((await read([donor])).followUps[0].sender, "Human");
});

test("request context separates measured text, the card clock and the chat's state without exposing prompt text", async t => {
    const r = fixture("context");
    r.userPrompt = { ...r.userPrompt, text: "éa", status: "partial", authorship: { actor: "unknown", basis: "system-source" } };
    r.project = "C:\\private\\local-project";
    r.toolCalls[0].startedAt = "2026-10-01T10:00:05Z";
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const read = readCard(snapshot);
    const result = await read("What was the prompt size and when did it start? Was this chat associated with a project?");
    const sent = JSON.parse(result.textResultForLlm);
    assert.deepEqual(sent.requestContext.promptSize, { state: "partial", characters: 2, bytes: 3 });
    assert.equal(sent.requestContext.promptRecordedAt, null);
    assert.equal(sent.requestContext.cardTimeSource, "first timed call");
    assert.equal(sent.requestContext.project, "associated");
    assert.match(sent.requestContext.association, /does not establish/);
    assert.equal(sent.requestContext.author, "author not recorded", "A question about the prompt's time still says who sent it");
    assert.doesNotMatch(result.textResultForLlm, /éa|local-project|test-project|system-source/);
    snapshot.scenarios[0].userPrompt.sourceTimestamp = "2026-10-01T10:00:01Z";
    snapshot.scenarios[0].chatState = "archived";
    const again = (await read("Show the chat state and prompt size.")).guided.requestContext;
    assert.equal(again.promptRecordedAt, "2026-10-01T10:00:01Z");
    assert.equal(again.cardTimeSource, "prompt");
    assert.equal(again.chatState, "archived");
    for (const row of snapshot.analytics.calls) row.promptAuthor = "agent";
    assert.equal((await read("Was this prompt sent by me or by an agent?")).guided.requestContext.author, "written by an agent");
    snapshot.scenarios[0].promptSize = { state: "unavailable", notice: "private text" };
    const absent = await read("How many characters did the prompt contain?");
    assert.equal(absent.guided.requestContext.promptSize.characters, null);
    assert.doesNotMatch(absent.textResultForLlm, /private text|éa/);
    assert.equal((await read("How many tokens did this prompt add?")).guided.requestContext, undefined);
    const length = (await read("How long was the prompt in characters?")).guided;
    assert.equal(length.responseTiming, undefined);
    assert.equal(length.closingSentence, undefined);
});

test("call completion, target coverage and status conflicts stay with the selected request", async t => {
    const r = fixture("coverage");
    Object.assign(r.toolCalls[0], { completionEventId: "do-not-disclose", completedAt: "2026-10-01T10:00:12Z",
        reportedOutcome: "partial", toolSucceeded: true, requestedApiPath: undefined,
        requestArgs: { entityUrls: ["/me/messages/private-one", "/me/drive/items/private-two"] },
        resultEvidence: { version: 1, source: "sdk-result", contentStatus: "body-excluded", applicationError: null,
            statusCode: null, resultCount: 3, statusConflict: { structured: 200, text: 403 },
            description: { version: 1, status: "recorded", text: "Not for ordinary disclosure" } } });
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const read = readCard(snapshot);
    const result = await read("Which targets were requested, how many entries were retained and when did each call end?");
    const sent = JSON.parse(result.textResultForLlm);
    const [item] = sent.calls;
    assert.deepEqual(item.completion, { completedAt: "2026-10-01T10:00:12Z", eventRecorded: true, reportedOutcome: "partial", executionSucceeded: true });
    assert.deepEqual(item.resultMetadata.requestedTargets, ["/me/messages/{id}", "/me/drive/items/{id}"]);
    assert.deepEqual(item.resultMetadata.requestedServices, ["Mail", "Files"]);
    assert.equal(item.resultMetadata.directlyObserved, false);
    assert.deepEqual(item.resultMetadata.statusConflict, { structured: 200, text: 403 });
    assert.deepEqual([item.resultMetadata.supplied, item.resultMetadata.retained, item.resultMetadata.sourceDescriptionStatus], [3, 1, "recorded"]);
    assert.doesNotMatch(result.textResultForLlm, /do-not-disclose|private-one|private-two|ordinary disclosure|SYNTHETIC_PRIVATE/);
    const saved = (await read("Was a reply saved and when?")).guided;
    assert.match(saved.replyAvailability, /cannot verify/i);
    const source = snapshot.scenarios[0].toolCalls[0];
    delete source.completionEventId;
    delete source.completedAt;
    source.resultEvidence.contentStatus = "partial";
    source.resultEvidence.resultCount = null;
    const partial = (await read("What completion evidence and returned entry coverage are available?")).guided.calls[0];
    assert.equal(partial.completion.eventRecorded, false);
    assert.equal(partial.completion.completedAt, null);
    assert.equal(partial.resultMetadata.supplied, null);
    assert.equal(partial.resultMetadata.retained, 1);
});

test("requested search sources do not establish which apps ran or expose unrecognized arguments", async t => {
    const r = fixture("search");
    r.toolCalls = [{ tool: "workiq-retrieve", toolCallId: "lookup", startEventId: "start", reportedOutcome: "succeeded",
        requestArgs: { capabilities: [{ name: "Email" }, { name: "private-source" }], query: "private-query" } }];
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const answer = await readCard(snapshot)("Which sources did the search request, and which services did it actually use?");
    const [call] = JSON.parse(answer.textResultForLlm).calls;
    assert.equal(call.resultMetadata.requestedSearchScope.label, "Requested sources: email");
    assert.match(call.resultMetadata.requestedSearchScope.description, /could not be identified/);
    assert.equal(call.resultMetadata.requestedServices, null);
    assert.equal(call.resultMetadata.directlyObserved, null);
    assert.equal(call.resultMetadata.retained, null);
    assert.doesNotMatch(answer.textResultForLlm, /private-source|private-query|SYNTHETIC_PRIVATE/);
});

test("linked call effort, shared model cost and measured tool amounts stay separate from gross and added input", async t => {
    const record = fixture("models");
    record.usageCalls = [{ ...step(1, 1300, 80, 1000), linkedToolStarts: ["start-a", "start-b"], effort: { status: "recorded", value: "high" } },
        { ...step(2, 1500, 42, 1300), answer: true }];
    record.toolCalls = ["a", "b"].map((toolCallId, i) => ({ ...record.toolCalls[0], toolCallId, startEventId: `start-${toolCallId}`,
        completionEventId: `end-${toolCallId}`, toolTokenReceipt: { operationRef: toolCallId.repeat(64),
            ...(i ? { conflict: true } : { input: 0, output: 21, total: 21 }) } }));
    const { context } = await privateFixture(t, [record]);
    const snapshot = await currentStatePayload(context);
    snapshot.modelNames = { example: "Model A" };
    snapshot.analytics.calls[0].responseModel = "Model B";
    const read = readCard(snapshot);
    const result = await read("Which model and effort were linked to each call? Show the tool tokens, gross input, cache and model steps.");
    const sent = JSON.parse(result.textResultForLlm);
    assert.match(sent.effortCounts, /high \(1\).*not kept \(1\)/i);
    assert.equal(sent.calls[0].linkedModel, "Model A");
    assert.equal(sent.calls[0].responseModel, "Model B");
    assert.match(sent.calls[1].effortUsed, /High effort/);
    assert.deepEqual(sent.calls[0].toolTokens, { input: 0, output: 21, total: 21 });
    assert.equal(sent.calls[1].toolTokenConflict, true);
    assert.deepEqual(sent.calls[0].requestingModelCharge, { total: 1380, linkedCalls: 2 });
    assert.equal(sent.modelUsage.grossInput, 2800);
    assert.equal(sent.modelUsage.cacheRead, 2300);
    assert.deepEqual(sent.modelUsage.steps.map(s => [s.input, s.output]), [[1300, 80], [1500, 42]]);
    assert.match(sent.present, /shared.*once/i);
    assert.doesNotMatch(result.textResultForLlm, /apiCallId|receiptId|model-request-|test-session|SYNTHETIC_PRIVATE/);
    assert.equal((await read()).guided.modelUsage, undefined);
    const toolOnly = (await read("How many tokens did each tool use?")).guided;
    assert.equal(toolOnly.calls[0].toolTokens.total, 21);
    assert.equal(toolOnly.closingSentence, undefined);
    const reading = snapshot.scenarios[0].runFactsReading;
    reading.requestEffort.plain = "Partial record of model calls: high (1)";
    reading.calls.b.requestEffort = { status: "conflicting", model: null };
    const partial = (await read("How many model calls ran at each effort?")).guided;
    assert.match(partial.effortCounts, /Partial.*high \(1\)/);
    assert.equal(partial.calls[1].linkedModel, null);
});

test("asked who sent a request and in which chat, the answer names the chat WIRE recorded and never a placeholder", async t => {
    const asked = fixture("named"), other = fixture("other");
    Object.assign(asked.toolCalls[0], { toolSucceeded: false, failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded" },
        apiResults: [{ index: 0, statusCode: 403, evidenceLevel: "intermediary-reported", errorDiagnostic: errorDiagnostic({ message: "The folder is locked." }, "workiq-error-json") }] });
    other.userPrompt.sourceEventId = "other-prompt";
    const { context } = await privateFixture(t, [asked, other]);
    const snapshot = await currentStatePayload(context);
    const card = snapshot.scenarios.find(item => item.scenarioId === "named"), hidden = snapshot.scenarios.find(item => item.scenarioId === "other");
    const read = async (about = ["failure", "requestContext", "modelDetails"], hiddenRefs = []) => {
        const evidence = cardEvidence(snapshot, hiddenRefs);
        const input = calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction", { record: card.interactionBookmark, about }), "Who asked for this and in which chat?", evidence);
        const result = await toolResult("wire_get_interaction", input, () => evidence.getInteraction(input));
        return { text: result.textResultForLlm, ...resultData(result.textResultForLlm) };
    };
    card.sourceSessionName = 'Plan "Cedar"\nlaunch';
    const named = await read();
    assert.equal(named.requestContext.chat, '"Plan "Cedar"\nlaunch" chat, Copilot app');
    assert.match(named.present, /asked which chat, give its chat once, as written/);
    assert.doesNotMatch(named.text, /SYNTHETIC_PRIVATE/);
    const why = await read(["reasoning", "requestContext"]);
    assert.match(why.present, /Post `answerBlock` as written and stop.*Only if asked which chat, add requestContext\.chat/);
    assert.doesNotMatch((await read(["reasoning"])).present, /which chat, (?:add|give)/);
    for (const gap of [null, "Chat name not recorded", "Chat name withheld", "Copilot chat name not recorded"]) {
        card.sourceSessionName = gap;
        assert.equal((await read()).requestContext.chat, "Copilot app");
    }
    card.chatOrigin = null;
    assert.equal((await read()).requestContext.chat, null);
    card.sourceSessionName = "Cedar launch";
    delete card.userPrompt.text;
    assert.equal((await read()).requestContext.chat, '"Cedar launch" chat', "missing prompt text doesn't withhold the chat");
    const withheld = await read(undefined, [hidden.cardVisibilityRef]);
    assert.equal(withheld.requestContext, undefined);
    assert.doesNotMatch(withheld.text, /Cedar launch/);
});

test("asked what each call was for, a call without Copilot's note says WIRE has none, only beside one that has a note", async t => {
    const r = fixture("notes"), call = r.toolCalls[0];
    r.toolCalls = [1, 2, 3, 4].map(n => ({ ...call, toolCallId: `call-${n}`, startEventId: `start-${n}`, startedAt: `2026-10-01T10:00:0${n}Z` }));
    Object.assign(r.toolCalls[2], { reportedOutcome: "failed", toolSucceeded: false });
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const read = async (calls, active = true) => {
        snapshot.toolIntentions = { consent: { state: "enabled", on: true, active }, calls: { notes: calls } };
        const { guided } = await readCard(snapshot)("What did Copilot say each call in this request was for?", { record: snapshot.scenarios[0].interactionBookmark, about: ["reasoning"] });
        assert.ok(guided.answerBlock.includes(guided.callLines));
        return { ...guided, notes: guided.callLines.split("\n").map(line => /Copilot's note: .*$/.exec(line)?.[0] ?? null) };
    };
    const kept = { "call-2": { text: "Read the plan", completeness: "bounded-fragment" }, "call-4": { text: "", completeness: "full-record" } };
    const none = "Copilot's note: none in WIRE";
    assert.deepEqual((await read(kept)).notes, [none, "Copilot's note: \"Read the plan…\"", none, none]);
    for (const without of [await read({}), await read(kept, false)]) {
        assert.deepEqual(without.notes, [null, null, null, null]);
        assert.match(without.opening, /WIRE has no call description available for this request\.$/);
    }
});

test("a long request still fits in one read when the answer names its chat or says WIRE has no note, and loses no call", async t => {
    const r = fixture("long"), call = r.toolCalls[0];
    r.toolCalls = Array.from({ length: 48 }, (_, n) => ({ ...call, toolCallId: `call-${n}`, startEventId: `start-${n}`, startedAt: `2026-10-01T10:${String(n).padStart(2, "0")}:00Z` }));
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const read = async (calls, about = ["reasoning"]) => {
        snapshot.toolIntentions = { consent: { state: "enabled", on: true, active: true }, calls: { long: calls } };
        return (await readCard(snapshot)("What did Copilot say each call was for?", { record: snapshot.scenarios[0].interactionBookmark, about })).textResultForLlm;
    };
    const without = await read({}), text = await read({ "call-47": { text: "Read the plan", completeness: "full-record" } });
    assert.ok(Buffer.byteLength(without) <= 18_000);
    assert.ok(Buffer.byteLength(text) <= 18_000, `${Buffer.byteLength(text)} bytes`);
    const answer = text.split("\n\n**Request:**")[0];
    assert.equal(answer.match(/· Copilot's note: none in WIRE$/gm).length, 47);
    assert.match(answer, /· Copilot's note: "Read the plan"$/m);
    assert.equal(resultData(without).callLines.split("\n").length, 48, "a list without notes stays as it was");
    snapshot.scenarios[0].sourceSessionName = "Cedar launch ".repeat(100).trim();
    const chat = await read({}, ["reasoning", "requestContext"]);
    assert.ok(Buffer.byteLength(chat) <= 18_000, `${Buffer.byteLength(chat)} bytes`);
    assert.equal(chat.split("\n\n[Open in WIRE]")[0].match(/^- workiq-/gm).length, 48);
    assert.match(resultData(chat).requestContext.chat, /^"Cedar launch .*" chat, Copilot app$/);
});

test("near the size limit, the chat's name gives way before an answer loses an error, a completed call's returned entries' included", async t => {
    const r = fixture("failures"), call = r.toolCalls[0];
    const errors = [1, 2, 3, 4, 5].map(n => `Folder ${n} is locked${" for the amber team".repeat(3)}${"!".repeat(135)}`);
    r.toolCalls = errors.map((message, n) => ({ ...call, toolCallId: `call-${n}`, startEventId: `start-${n}`, startedAt: `2026-10-01T10:00:0${n}Z`, toolSucceeded: false,
        failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded" },
        apiResults: [{ index: 0, statusCode: 403, errorCode: "FileDenied", evidenceLevel: "intermediary-reported",
            errorDiagnostic: errorDiagnostic({ message, code: "FileDenied" }, "workiq-error-json") }] }));
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    snapshot.scenarios[0].sourceSessionName = "Cedar launch";
    const read = async length => {
        snapshot.scenarios[0].promptAssociation = "x".repeat(length);
        const answer = await readCard(snapshot)("Who asked for this, in which chat, and why did its failed calls fail?",
            { record: snapshot.scenarios[0].interactionBookmark, about: ["failure", "requestContext", "modelDetails"] });
        const lines = answer.guided.parts.map(part => part.line).join("\n");
        for (const error of errors) assert.ok(lines.includes(`"${error}"`) && answer.textResultForLlm.includes(error), `${length}: ${error.slice(0, 18)}`);
        return resultData(answer.textResultForLlm);
    };
    assert.equal((await read(700)).requestContext.chat, '"Cedar launch" chat, Copilot app');
    const full = await read(1500);
    assert.equal(full.requestContext.chat, undefined);
    assert.doesNotMatch(full.present, /which chat, give/);

    const partly = fixture("entries"), refused = Array.from({ length: 18 }, (_, n) => `Entry ${n + 1} was refused.`);
    partly.toolCalls = refused.map((message, n) => ({ ...call, toolCallId: `call-${n}`, startEventId: `start-${n}`, startedAt: `2026-10-01T10:${n + 10}:00Z`, toolSucceeded: true, failureEvidence: undefined,
        apiResults: [{ index: 0, statusCode: 200 }, { index: 1, statusCode: 403, errorCode: "FileDenied", evidenceLevel: "intermediary-reported", errorDiagnostic: errorDiagnostic({ message, code: "FileDenied" }, "workiq-error-json") }] }));
    const entries = await currentStatePayload((await privateFixture(t, [partly])).context);
    Object.assign(entries.scenarios[0], { sourceSessionName: "Cedar launch", promptAssociation: "" });
    const listed = (await readCard(entries)("What did each returned entry say?", { record: entries.scenarios[0].interactionBookmark, about: ["requestContext", "entries"] })).textResultForLlm;
    assert.deepEqual(refused.filter(message => !listed.includes(message)), []);
});

test("a failed call's position in a request uses only its linked prompt and recorded boundaries", async t => {
    const r = fixture("call-window");
    r.userPrompt = { ...r.userPrompt, sourceEventId: "private-prompt-event", sourceTimestamp: "2026-10-01T10:00:01.150Z" };
    r.responseTiming = recordedResponseTiming([
        { id: r.userPrompt.sourceEventId, type: "user.message", timestamp: r.userPrompt.sourceTimestamp, data: {} },
        { id: "final", type: "assistant.message", timestamp: "2026-10-01T10:00:14.150Z", data: { content: "Private response", turnId: "turn", phase: "final_answer" } },
        { id: "end", type: "assistant.turn_end", timestamp: "2026-10-01T10:00:15Z", data: { turnId: "turn" } },
    ], r.userPrompt);
    r.sourceSessionName = "Calendar lookup";
    const support = "11111111-2222-4333-8444-000000000000";
    const call = r.toolCalls[0];
    Object.assign(call, { startedAt: "2026-10-01T10:00:03.475Z", completedAt: "2026-10-01T10:00:06.307Z", durationMs: 2832,
        completionEventId: "private-end-event", reportedOutcome: "failed", toolSucceeded: false,
        promptLink: { version: 1, promptEventId: r.userPrompt.sourceEventId, requestEventId: "private-model-event" },
        apiResults: [{ index: 0, statusCode: 503, errorCode: "ServiceBusy", evidenceLevel: "intermediary-reported" }] });
    r.toolCalls.push({ ...fixture("sibling").toolCalls[0], startedAt: "2026-10-01T10:00:07Z", completedAt: "2026-10-01T10:00:08Z" });
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const card = snapshot.scenarios[0], failed = card.toolCalls[0];
    const row = snapshot.analytics.calls.find(item => item.toolCallId === call.toolCallId);
    row.failureReading = { requestId: support, message: "Calendar is busy.", codes: ["ServiceBusy"], returned: [{ status: 503 }] };
    failed.returnedTextBytes = 247;
    card.toolCalls[1].returnedTextBytes = 9181;
    const read = readCard(snapshot);
    const lookup = about => read("How far into the request was the failed call?", { record: card.interactionBookmark, ...(about && { about }) });
    for (const about of [undefined, ["failure", "run", "copilotFailure"], ["elapsed", "timing", "completion", "requestContext"]]) {
        const answer = await lookup(about);
        const sent = JSON.parse(answer.textResultForLlm);
        assert.match(sent.opening, /started 2\.325 s.*ended 5\.157 s.*prompt/i);
        assert.match(sent.opening, /exact.*not recorded/i);
        assert.equal(sent.closingSentence, sent.opening);
        assert.match(sent.failureContext, /workiq-fetch.*calendarView.*03\.475.*06\.307.*returned entry.*503.*Calendar is busy.*Lookup only/is);
        assert.doesNotMatch(sent.failureContext, /repeat only this lookup/i);
        assert.match(sent.failureContext, /prompt.*01\.150/i);
        assert.ok(sent.failureContext.includes(support) && sent.failureContext.includes(card.interactionBookmark));
        assert.match(sent.failureContext, /Calendar lookup/);
        assert.doesNotMatch(answer.textResultForLlm, /private-(prompt|model|end)-event|failed at|time of failure: \d/i);
        if (about?.includes("requestContext")) assert.doesNotMatch(answer.textResultForLlm, /SYNTHETIC_PRIVATE/);
        const guard = createCompletionGuard();
        guard.userMessage({ content: "When in the request?" });
        guard.toolResult(JSON.stringify(answer.guided), "wire_get_interaction");
        guard.assistantMessage(`${sent.opening}\n${sent.failureContext}`);
        const finish = guard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "The call failed at the end." } });
        assert.equal(finish?.modifiedArgs.summary, sent.opening);
    }
    const declared = ["failure", "timing"];
    for (const about of [declared, [...declared, "elapsed"], [...declared, "elapsed", "requestContext"]]) {
        const answer = await lookup(about);
        const { evidenceUrl, opening, failureContext } = answer.guided;
        assert.doesNotMatch(answer.textResultForLlm, /failureInterval/);
        const link = `[View request](${evidenceUrl})`;
        const statement = "The failed call started 2.325 s and ended 5.157 s after the prompt.";
        const formatted = "The failed call started **2.325 seconds** and ended **5.157 seconds** after your prompt.";
        const guard = createCompletionGuard();
        const close = summary => guard.preToolUse({ toolName: "task_complete", toolArgs: { summary } })?.modifiedArgs.summary;
        const post = text => {
            guard.userMessage({ content: "How far into the request was the failure?" });
            guard.toolResult(JSON.stringify(answer.guided), "wire_get_interaction");
            if (about.includes("elapsed")) {
                guard.assistantMessage(`${opening}\n${failureContext}`, { agentId: "worker" });
                guard.postToolUse({ toolName: "task", toolArgs: { agent_type: "wire:wire" } });
                assert.equal(close("Done."), undefined);
            }
            guard.assistantMessage(text);
        };
        post(`${formatted} No precise failure time is available.\n${link}`);
        assert.equal(close("The error occurred after 2.325 seconds."), statement);
        assert.equal(close("The call took 2.832 seconds."), statement);
        assert.equal(close(opening), undefined, "leave the verified closing alone");
        assert.equal(guard.preToolUse({ toolName: "task_complete", agentId: "worker", toolArgs: { summary: "Done." } }), undefined);
        post(`The failed call started 2.325 s and ended 5.157 s after you asked.\n${link}`);
        assert.equal(close("The failed call ended 5.157 seconds after you asked."), undefined);
        post(`${statement} ${link}`);
        assert.equal(close("Done."), statement, "don't add an unposted qualification");
        for (const other of [formatted.replace("2.325", "2.326"), formatted.replace("started", "ended"),
            formatted.replace("your prompt", "the previous call"), `> ${formatted}`, "The call lasted 2.832 seconds."]) {
            post(`${other}\n${link}`);
            assert.equal(close("Done."), undefined);
            assert.equal(close("The call lasted 2.832 seconds."), undefined);
        }
        post(`${formatted}\n[Other request](http://wire.invalid/request?record=other)`);
        assert.equal(close("Done."), undefined);
        post(`${formatted}\n${link}`);
        guard.toolResult(JSON.stringify({ totals: { calls: 0 } }), "wire_query");
        assert.equal(close("Done."), undefined, "a different lookup retires the interval");
        guard.userMessage({ content: "Show another example." });
        guard.assistantMessage(`${formatted}\n${link}`);
        assert.equal(close("Done."), undefined);
    }
    for (const about of [undefined, declared]) {
        const result = await read("What interval passed between asking and the tool call failing?",
            { record: card.interactionBookmark, ...(about && { about }) });
        const sent = JSON.parse(result.textResultForLlm);
        assert.match(sent.opening, /started 2\.325 s.*ended 5\.157 s.*exact failure instant was not recorded/);
        assert.equal(sent.closingSentence, sent.opening);
        assert.ok(sent.failureContext.includes(support));
    }
    const duration = await read("How long did the failed call take?", { record: card.interactionBookmark, about: declared });
    assert.doesNotMatch(duration.guided.opening ?? "", /after the prompt/);
    const durationGuard = createCompletionGuard();
    durationGuard.userMessage({ content: "How long did the failed call take?" });
    durationGuard.toolResult(JSON.stringify(duration.guided), "wire_get_interaction");
    durationGuard.assistantMessage(`The call lasted 2.832 seconds. [View request](${duration.guided.evidenceUrl})`);
    assert.equal(durationGuard.preToolUse({ toolName: "task_complete", toolArgs: { summary: "The call lasted 2.832 seconds." } }), undefined);
    const supportTiming = [...declared, "elapsed", "ids", "completion"];
    const phaseQuestion = "Compare the delay ahead of the failed operation with its duration.";
    const phases = async about => {
        const packet = await read(phaseQuestion, { record: card.interactionBookmark, ...(about && { about }) });
        const sent = resultData(packet.textResultForLlm);
        assert.equal(sent.calls.length, 2);
        assert.equal(sent.calls.find(call => call.outcome === "success").promptOffsets, undefined);
        const failure = sent.calls.find(call => call.outcome === "failure");
        assert.equal(failure.durationMs, 2832);
        assert.doesNotMatch(packet.textResultForLlm, /private-(prompt|model|end)-event|Private response/);
        if (about?.includes("elapsed"))
            assert.deepEqual(sent.responseTiming, { status: "measured", durationMs: 13000 });
        if (about?.includes("completion")) assert.equal(failure.completion.eventRecorded, true);
        if (about?.includes("ids")) assert.match(sent.idLines, /Copilot session ID: test-session/);
        if (about?.includes("timing") && about.includes("elapsed"))
            assert.match(sent.present, /responseTiming only.*final response.*promptOffsets\.startMs.*call start/is);
        assert.doesNotMatch(sent.opening ?? "", /after the prompt/);
        return failure.promptOffsets;
    };
    for (const about of [undefined, declared, [...declared, "elapsed"], [...declared, "ids", "completion"], supportTiming]) {
        const offsets = await phases(about);
        assert.equal(offsets?.startMs, 2325);
        assert.equal(offsets.endMs, 5157);
    }
    assert.equal(await phases(["timing"]), undefined);
    assert.equal(await phases(["failure", "elapsed"]), undefined);
    const supportClock = await read("Which timestamp should I use for the error in a support ticket?", {
        record: card.interactionBookmark, about: ["timing", "completion", "ids", "failure", "unkept"],
    });
    const clockReply = resultData(supportClock.textResultForLlm);
    assert.match(clockReply.opening, /exact failure time.*not recorded separately.*call start or end/i);
    assert.equal(clockReply.closingSentence, clockReply.opening);
    assert.match(clockReply.present, /history.*doesn't predict/i);
    assert.match(clockReply.idLines, /Copilot session ID: test-session/);
    assert.match(clockReply.calls.find(item => item.outcome === "failure").ended, /06\.307/);
    assert.doesNotMatch(duration.guided.opening ?? "", /exact failure time/i);
    const promptClock = await read("What time did I send the prompt for the failed call?", {
        record: card.interactionBookmark, about: ["timing", "failure", "ids", "requestContext"],
    });
    assert.match(promptClock.guided.opening, /^Prompt:/);
    const multiple = [...declared, "ids", "completion", "textSize"];
    const combined = JSON.parse((await lookup(multiple)).textResultForLlm);
    assert.match(combined.opening, /started 2\.325 s/);
    assert.match(combined.idLines, /Copilot session ID: test-session/);
    assert.equal(combined.calls.length, 1);
    assert.equal(combined.calls[0].completion.eventRecorded, true);
    assert.equal(combined.calls[0].returnedTextBytes, 247);
    assert.ok(combined.failureContext.includes(support));
    assert.doesNotMatch(JSON.stringify(combined), /9181|private-(prompt|end|model)-event/);
    const precise = JSON.parse((await lookup(["timing", "requestContext", "entries", "resultMetadata", "replyAvailability"])).textResultForLlm);
    assert.equal(precise.calls[0].returnedEntries[0].httpStatus, 503);
    assert.equal(precise.calls[0].resultMetadata.retained, 1);
    assert.match(precise.replyAvailability, /cannot verify/i);
    assert.equal(precise.calls[0].returnedTextBytes, undefined);
    assert.doesNotMatch(JSON.stringify(precise), /SYNTHETIC_PRIVATE|idLines|private-end-event|eventRecorded/);
    const simple = JSON.parse((await lookup(declared)).textResultForLlm);
    assert.doesNotMatch(JSON.stringify(simple), /returnedTextBytes|idLines|eventRecorded|returnedEntries|requestArgs|toolCallId/);
    const clock = card.userPrompt.sourceTimestamp;
    card.userPrompt.sourceTimestamp = "2026-10-01T10:00Z";
    assert.match((await lookup(declared)).guided.opening, /can't verify/, "a minute-only timestamp cannot support millisecond offsets");
    card.userPrompt.sourceTimestamp = clock;
    const sibling = snapshot.analytics.calls.find(item => item.toolCallId !== call.toolCallId);
    sibling.outcome = "failure";
    sibling.failureReading = { message: "Other error.", requestId: "other-reference" };
    const guard = createCompletionGuard();
    guard.userMessage({ content: "How far into this request did the call fail?" });
    guard.toolResult(JSON.stringify({ totals: { failed: 1 }, failures: [{ interactionId: card.scenarioId, toolCallId: call.toolCallId }] }), "wire_find_failures");
    const evidence = cardEvidence(snapshot);
    const selected = guard.withFailureContext("wire_get_interaction", calendarWeek("wire_get_interaction",
        askedAbout("wire_get_interaction", { record: card.interactionBookmark, about: multiple }), guard.words(), evidence));
    const match = await toolResult("wire_get_interaction", selected, () => evidence.getInteraction(selected));
    assert.match(match.guided.opening, /started 2\.325 s/);
    assert.ok(match.textResultForLlm.includes(support));
    assert.doesNotMatch(match.textResultForLlm, /other-reference|9181/);
    assert.equal(JSON.parse(match.textResultForLlm).calls[0].returnedTextBytes, 247);
    const originalFacts = card.failureFacts;
    card.failureFacts = { failures: [{ toolCallIds: [sibling.toolCallId, row.toolCallId], requestId: "other-reference" }] };
    delete row.failureReading.requestId;
    const noId = await toolResult("wire_get_interaction", selected, () => evidence.getInteraction(selected));
    assert.match(noId.guided.failureContext, /no Work IQ request ID recorded/);
    assert.doesNotMatch(noId.textResultForLlm, /other-reference/);
    row.failureReading.requestId = support;
    card.failureFacts = originalFacts;
    assert.doesNotMatch((await lookup(declared)).guided.opening ?? "", /2\.325/, "no selection by row order");
    sibling.outcome = "success";
    delete sibling.failureReading;
    const whole = await read("How long from my prompt to the final response for this failed request?");
    assert.match(whole.guided.opening, /prompt to final response/i);
    const other = { ...card, scenarioId: "hidden", cardVisibilityRef: `card-${"b".repeat(32)}` };
    snapshot.scenarios.push(other);
    const hidden = cardEvidence(snapshot, [other.cardVisibilityRef]);
    const hiddenArgs = calendarWeek("wire_get_interaction", askedAbout("wire_get_interaction",
        { interactionId: card.scenarioId, about: supportTiming }), phaseQuestion, hidden);
    const hiddenPhases = await toolResult("wire_get_interaction", hiddenArgs, () => hidden.getInteraction(hiddenArgs));
    assert.equal(resultData(hiddenPhases.textResultForLlm).calls.find(item => item.outcome === "failure").promptOffsets, null);
    assert.doesNotMatch(hiddenPhases.textResultForLlm, /01\.150|2\.325|5\.157|SYNTHETIC_PRIVATE/);
    const args = calendarWeek("wire_get_interaction", { interactionId: card.scenarioId }, "How many seconds after the prompt did the tool fail?");
    const withheld = await toolResult("wire_get_interaction", args, () => hidden.getInteraction(args));
    assert.match(withheld.guided.opening, /can't verify/);
    assert.doesNotMatch(withheld.textResultForLlm, /01\.150|2\.325|5\.157|SYNTHETIC_PRIVATE/);
    const mixedHidden = await toolResult("wire_get_interaction", selected, () => hidden.getInteraction(selected));
    assert.doesNotMatch(mixedHidden.textResultForLlm, /01\.150|2\.325|5\.157|SYNTHETIC_PRIVATE|9181|private-end-event/);
    assert.equal(JSON.parse(mixedHidden.textResultForLlm).calls[0].returnedTextBytes, 247);
    snapshot.scenarios.pop();
    card.toolCalls.push({ ...failed, completedAt: "2026-10-01T10:11:10Z" });
    assert.match((await lookup(declared)).guided.opening, /can't verify/);
    card.toolCalls.pop();
    delete failed.completedAt;
    assert.match((await lookup(declared)).guided.opening, /started 2\.325 s.*end.*unavailable/i);
    assert.equal((await phases(supportTiming)).endMs, null);
    failed.completedAt = "2026-10-01T10:00:02Z";
    assert.doesNotMatch((await lookup(declared)).textResultForLlm, /ended [\d.-]+ s|:02\.000/);
    failed.completedAt = call.completedAt;
    card.userPrompt.sourceTimestamp = failed.startedAt;
    assert.match((await lookup(declared)).guided.opening, /started 0 s.*ended 2\.832 s/);
    failed.promptLink.promptEventId = "different";
    assert.match((await lookup(declared)).guided.opening, /can't verify|unavailable/i);
    assert.equal(await phases(declared), null);
    assert.equal(await phases(supportTiming), null);
    failed.promptLink.promptEventId = card.userPrompt.sourceEventId;
    delete card.userPrompt.sourceTimestamp;
    assert.equal(await phases(supportTiming), null);
    const unknown = await lookup(declared);
    assert.match(unknown.guided.opening, /can't verify|unavailable/i);
    assert.doesNotMatch(unknown.guided.opening, /0 s|2\.325|5\.157/);
});

test("a card reports only its verified prompt-to-final interval, including zero and unmeasured time", async t => {
    const r = fixture("elapsed");
    const prompt = { id: "prompt", type: "user.message", timestamp: "2026-10-01T10:00:00Z", data: {} };
    r.userPrompt = { ...r.userPrompt, sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp };
    r.responseTiming = recordedResponseTiming([prompt,
        { id: "final", type: "assistant.message", timestamp: "2026-10-01T10:00:12.345Z", data: { content: "Private response", turnId: "turn", phase: "final_answer" } },
        { id: "end", type: "assistant.turn_end", timestamp: "2026-10-01T10:00:15Z", data: { turnId: "turn" } }], r.userPrompt);
    r.toolCalls[0].durationMs = 452;
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const read = readCard(snapshot);
    const reader = createRequestTiming();
    const answer = () => read("How much time elapsed from my prompt to Copilot's final response?");
    const result = await answer();
    assert.deepEqual(reader.response(r.scenarioId, snapshot.assessment), { status: "measured", durationMs: 12345 });
    assert.deepEqual(result.guided.responseTiming, reader.response(r.scenarioId, snapshot.assessment));
    assert.match(result.guided.opening, /prompt to final response.*12,345 ms/i);
    assert.equal(result.guided.closingSentence, result.guided.opening);
    assert.equal(result.guided.calls[0].durationMs, 452, "call time is separate from end-to-end time");
    const waited = JSON.parse((await read("How long was I waiting for a reply on this card?")).textResultForLlm);
    assert.equal(waited.opening, result.guided.opening);
    assert.equal(waited.closingSentence, waited.opening);
    const perTool = JSON.parse((await read("What was each tool call's response time?")).textResultForLlm);
    assert.equal(perTool.calls[0].durationMs, 452);
    assert.doesNotMatch(`${perTool.opening} ${perTool.closingSentence}`, /12,345|final response/);
    assert.match(perTool.present, /call's own durationMs/);
    const mixed = JSON.parse((await read("How long from prompt to final response, and which operations ran?")).textResultForLlm);
    assert.equal(mixed.calls[0].operation, "/me/calendarView");
    assert.equal(mixed.opening, waited.opening);
    assert.doesNotMatch(result.textResultForLlm, /Private response|promptEventId|completionEventId|finalEventId/);
    const timing = snapshot.assessment.catalog[0].responseTiming;
    timing.durationMs = 0;
    assert.match((await answer()).guided.opening, /: 0 ms/);
    timing.durationMs = null;
    timing.status = "unavailable";
    assert.match((await answer()).guided.opening, /unavailable/i);
    timing.sourceRevision++;
    assert.equal((await answer()).guided.responseTiming.status, "error");
    snapshot.assessment.catalog = [];
    assert.equal((await answer()).guided.responseTiming.durationMs, null, "a raw timing on the record cannot replace a missing qualified reading");
});

test("returned text and reported entries belong to one call, not the file, sibling or parent duration", async t => {
    const r = fixture("results");
    const call = r.toolCalls[0];
    call.durationMs = 4123;
    call.returnedTextBytes = 81;
    call.copilotFacts = { version: 1, status: "recorded", savedToFile: { originalBytes: 48230 },
        largeResultLimitBytes: 20000, contextTokens: 430, contextTokenLimit: 10000 };
    call.requestArgs = { entityUrls: ["/me/messages", "/me/drive"] };
    delete call.requestedApiPath;
    call.apiResults = [
        { index: 4, path: "/me/messages/private-message-id", statusCode: 200, durationMs: 0 },
        { index: 4, path: "/me/drive/items/private-drive-id", statusCode: 403, durationMs: 127, errorCode: "AccessDenied",
            errorDiagnostic: errorDiagnostic({ code: "PolicyDenied", statusCode: 409, message: "The file cannot be opened.",
                details: [{ code: "CheckAccess", message: "Check access for person@example.invalid" }],
                requestId: "11111111-2222-4333-8444-555555555555" }, "result-error") },
        { index: 7, statusCode: null },
    ];
    r.toolCalls.push({ ...call, toolCallId: "second", startEventId: "second-start", returnedTextBytes: 0,
        toolSucceeded: false, reportedOutcome: "failed", copilotFacts: undefined, apiResults: [{ index: 0, statusCode: 200, durationMs: 10,
            errorDiagnostic: errorDiagnostic({ message: "The document is restricted." }, "result-error") }] });
    r.toolCalls.push({ ...call, toolCallId: "third", startEventId: "third-start", requestArgs: { entityUrls: ["/me/calendarView"] },
        reportedOutcome: "partial", returnedTextBytes: undefined, copilotFacts: undefined, apiResults: [{ index: 0, statusCode: 206 }] });
    r.toolCalls.push({ ...call, toolCallId: "fourth", startEventId: "fourth-start", requestArgs: { entityUrls: ["/me/messages"] },
        returnedTextBytes: 13, copilotFacts: undefined, apiResults: [{ index: 0, statusCode: 200 }] });
    const { context } = await privateFixture(t, [r]);
    const snapshot = await currentStatePayload(context);
    const question = "What was the returned text size versus the original file size? Show the service, operation, status and duration of each returned entry.";
    const answer = await readCard(snapshot)(question);
    const { calls } = JSON.parse(answer.textResultForLlm);
    const completed = calls.find(c => c.outcome === "success" && c.returnedEntries.length === 3), failed = calls.find(c => c.outcome === "failure");
    const entries = snapshot.requestActivity["reported-api"].filter(row => row.toolCallId === call.toolCallId);
    const reader = createRecordedResults({ screen: true }), investigation = createCallInvestigation();
    assert.equal(entries.length, 3);
    assert.equal(completed.returnedTextBytes, 81);
    assert.equal(completed.copilotFacts.originalBytes, 48230);
    assert.equal(failed.returnedTextBytes, 0);
    assert.deepEqual(completed.returnedEntries.map(e => [e.service, e.operation, e.httpStatus, e.durationMs]), [
        ["Mail", "/me/messages/{id}", 200, 0], ["Files", "/me/drive/items/{id}", 403, 127], [null, null, null, null],
    ]);
    assert.deepEqual(completed.returnedEntries.map(e => e.durationMs), entries.map(row => investigation.duration(reader.returnedResult(call, row), "reported-api")));
    const [first, deniedEntry, unknown] = completed.returnedEntries;
    assert.equal(deniedEntry.errorCode, "AccessDenied");
    assert.deepEqual(deniedEntry.diagnostic, { status: "redacted", code: "PolicyDenied", httpStatus: 409,
        message: "The file cannot be opened.", details: [{ code: "CheckAccess", message: "Check access for [redacted]" }] });
    assert.equal(deniedEntry.httpStatus, 403, "a conflicting diagnostic doesn't replace the reported status");
    assert.equal(first.diagnostic, undefined);
    assert.equal(unknown.diagnostic, undefined);
    assert.deepEqual(failed.returnedEntries[0].diagnostic, { status: "sensitive-excluded" });
    assert.doesNotMatch(answer.textResultForLlm, /11111111-|person@example\.invalid|errorDiagnostic|private-drive-id|document is restricted/);
    const size = JSON.parse((await readCard(snapshot)("Compare the returned text size with Copilot's file threshold and context usage.")).textResultForLlm);
    const file = size.calls.find(c => c.returnedTextBytes === 81).copilotFacts;
    assert.deepEqual([file.originalBytes, file.largeResultLimitBytes, file.contextTokens, file.contextTokenLimit], [48230, 20000, 430, 10000]);
    assert.deepEqual(failed.returnedEntries.map(e => [e.httpStatus, e.durationMs]), [[200, 10]]);
    const partial = calls.find(c => c.outcome === "partial");
    assert.deepEqual(partial.returnedEntries, [{ service: "Calendar", operation: "/me/calendarView", operationSource: "single call target",
        outcome: "success", httpStatus: 206, durationMs: null }]);
    assert.doesNotMatch(answer.textResultForLlm, /private-message-id|private-drive-id|result:\[|second-start|toolCallId|model request ID|SYNTHETIC_PRIVATE/);
    assert.match(answer.guided.present, /returnedTextBytes.*originalBytes/s);
    assert.match(answer.guided.present, /returnedEntries.*parent/s);
    const reasoning = await readCard(snapshot)("Why did Copilot call these tools?");
    assert.match(reasoning.guided.opening, /not the model's reasoning/);
    assert.match(reasoning.guided.callLines, /workiq-fetch.*completed.*no call HTTP status/i);
    assert.doesNotMatch(reasoning.guided.callLines, /Returned entry|AccessDenied|HTTP 200|The file cannot be opened/);
    const breakdown = await readCard(snapshot)("Why did Copilot call these tools? Include each returned entry and its status.");
    const steps = breakdown.guided.callLines;
    assert.match(steps, /workiq-fetch.*completed.*no call HTTP status.*\n  - .*\/me\/messages\/\{id\}.*HTTP 200.*\n  - .*\/me\/drive\/items\/\{id\}.*HTTP 403.*AccessDenied.*The file cannot be opened\./i);
    assert.match(steps, /workiq-fetch.*failed.*no call HTTP status.*\n  - .*HTTP 200/i);
    assert.match(steps, /workiq-fetch.*completed.*no call HTTP status.*\n  - .*\/me\/messages .*single call target.*HTTP 200/i);
    assert.doesNotMatch(steps, /^- workiq-fetch.*call HTTP 200/m);
    assert.doesNotMatch(steps, /private-drive-id|person@example\.invalid|document is restricted/);
    assert.ok(reasoning.textResultForLlm.includes("no call HTTP status"));
    const denied = await readCard(snapshot, { hidden: true })(question);
    assert.match(denied.textResultForLlm, /interaction_hidden/);
    assert.doesNotMatch(denied.textResultForLlm, /48230|returnedEntries/);
    delete snapshot.scenarios[0].toolCalls[0].returnedTextBytes;
    delete snapshot.requestActivity;
    const missing = (await readCard(snapshot)(question)).guided.calls.find(c => c.outcome === "success" && c.copilotFacts);
    assert.equal(missing.returnedTextBytes, null);
    assert.equal(missing.copilotFacts.originalBytes, 48230);
    assert.equal(missing.returnedEntries, null);
});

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
    // The reader's explanation of what the input was measured from, and each unknown it states, reach the agent in the same words.
    const explained = texts.filter(text => /^(WIRE (measured|counted|couldn.t link)|This prompt started|The first request was smaller)|can.t separate final-answer/.test(text));
    assert.ok(explained.length, "the reader explains its baseline");
    for (const text of explained) assert.ok(result.guided.tokenLines.includes(text.replaceAll("\u2019", "'")), `agent says: ${text}`);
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

test("a smaller model request that a recorded history trim explains is named as that trim in the reader and the agent", async t => {
    const trimmed = fixture("trimmed"), older = fixture("older");
    for (const record of [trimmed, older]) {
        record.usageBaseline = { input: 8400, at: "2026-10-01T08:59:00Z" };
        record.usageCalls = [step(1, 14720, 134, 8400), step(2, 15980, 200, 14720), { ...step(3, 2300, 90), answer: true }];
    }
    // Copilot recorded a successful main-chat summary between the second and third model requests; the older copy kept no run facts.
    trimmed.runFacts = { version: 1, seenFromPrompt: true, gaps: false, closedBy: null, closedAt: null, lastWorkAt: null, omittedEvents: 0,
        events: [{ eventId: "trim", at: "2026-10-01T09:00:02.500Z", kind: "compaction", scope: "main", success: true, preTokens: 16000, postTokens: 2200 }] };
    const { context } = await privateFixture(t, [trimmed, older]);
    const snapshot = await currentStatePayload(context);
    const said = card => {
        const texts = [], node = text => {
            texts.push(text ?? "");
            return { dataset: {}, classList: { add() {} }, append() {}, insertRow: () => node(), createTHead: () => node(), createTBody: () => node() };
        };
        createUsageReading({ addedSources }).usageReading((tag, cls, text) => node(text), node(), card, String, () => "");
        return texts;
    };
    for (const [record, sentence] of [
        [trimmed, "One request was smaller than the one before it (15,980 to 2,300 tokens) because Copilot summarized the chat history between them. It adds nothing."],
        [older, "One request was smaller than the one before it (15,980 to 2,300 tokens): Copilot condensed the conversation or sent a separate request, and the records don't say which. It adds nothing."]]) {
        const card = snapshot.scenarios.find(scenario => scenario.scenarioId === record.scenarioId);
        assert.ok(said(card).includes(sentence), `reader says: ${sentence}`);
        const result = await readCard(snapshot)(question, { record: card.interactionBookmark });
        assert.ok(result.guided.tokenLines.split("\n").includes(sentence), `agent says the same: ${result.guided.tokenLines}`);
    }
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
    assert.match(await lines({ usage: warm, usageSources: addedSources(warm) }), /20 tokens.*didn't already have cached.*4,000 tokens/s);
    const cold = recordedUsage([{ ...step(1, 5500, 20), linkedToolStarts: ["a"] }, { ...step(2, 5560, 4), linkedToolStarts: ["b"] }, step(3, 5574, 7)], { input: 5000 });
    assert.match(await lines({ usage: cold, usageSources: addedSources(cold, starts) }),
        /550 tokens.*together: 50 tokens.*workiq-fetch results: 40 tokens.*workiq-retrieve results: 10 tokens.*Re-sent context: 5,000 tokens/s);
});
