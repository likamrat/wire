import test from "node:test";
import assert from "node:assert/strict";
import { extractScenarios, scanHistory, readEventWindow } from "../../lib/history.mjs";
import { readFile, writeFile, appendFile, rename, open, stat } from "node:fs/promises";
import path from "node:path";
import { promptAuthorship, createPromptAuthorship } from "../../lib/prompt-authorship.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createExportController } from "../../lib/export.mjs";
import { buildAssessmentModel } from "../../lib/assessment-read-model.mjs";
import { directMessageReference, promptInstallation } from "../analyze/prompt-authorship-fixture.mjs";
import { TAIL_LIMITS } from "../../lib/collector-io.mjs";
import { qualifyRetainedKickoff, qualifyRetainedPromptEvents } from "../../lib/prompt-qualification.mjs";
import { discoverSources } from "../../lib/source-discovery.mjs";
import { randomUUID } from "node:crypto";
import { evaluationRecordFingerprint } from "../../lib/evaluation-fingerprint.mjs";
import { hash } from "../../lib/collector-io.mjs";
import { ContractError, validateInteraction } from "../../lib/assessment-contract.mjs";
import { scanRecordedGraphHistory, mergeGraphScenarios } from "../../lib/graph-history-io.mjs";
import { mergedRecords } from "../../lib/collector.mjs";
import { buildActivityAnalytics } from "../../lib/activity-analytics.mjs";
import { createPercentageCharts } from "../../lib/percentage-charts.mjs";
import { createRequestContext } from "../../web/request-context.mjs";
import { buildTrends } from "../../lib/trends.mjs";
import { collectFidelity, fidelityEvents, imageReminder, imageReferences } from "./evidence-fidelity-fixture.mjs";
import { reportPromptOriginReason } from "../../lib/report-presentation.mjs";
import { addGraphRecord } from "../../lib/collection.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { currentStatePayload } from "../../lib/server.mjs";

function extract(data) {
    return extractScenarios([
        { id: "prompt", type: "user.message", timestamp: "2026-10-06T12:00:00Z", data },
        { id: "call", type: "tool.execution_start", timestamp: "2026-10-06T12:00:01Z",
            data: { toolName: "workiq-ask", toolCallId: "synthetic-call", arguments: { question: "Invented tool question" } } },
    ], { sessionId: "synthetic-session" }, "2026-10-06T00:00:00Z", "2026-10-07T00:00:00Z").scenarios[0];
}

test("the app direct-message reference suffix preserves qualified origin without supplying an author", () => {
    const content = "Invented direct request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const metadata = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle" };
    const transformedContent = stamp + content + directMessageReference();
    const record = extract({ ...metadata, transformedContent });
    assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.equal(record.userPrompt.text, content);
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + sender + content + directMessageReference() }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(extract({ ...metadata, source: "user", transformedContent: stamp + sender + content + directMessageReference() }).userPrompt.authorship,
        { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
    for (const [source, actor] of [["agent-invented", "agent"], ["system", "agent"], ["autopilot", "agent"]]) {
        assert.equal(extract({ ...metadata, source, transformedContent }).userPrompt.authorship.actor, actor);
    }
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z",
        data: { ...metadata, transformedContent } }, { agentCreatedFirstMessage: true }).actor, "unknown");
    for (const data of [
        { content: content + directMessageReference() },
        { ...metadata, transformedContent: content + directMessageReference() },
        { ...metadata, transformedContent: stamp + "<unknown_context>Invented context.</unknown_context>" + content + directMessageReference() },
        { ...metadata, messageId: "not-an-id", transformedContent },
        { ...metadata, transformedContent: transformedContent.replace("12:00:00", "11:00:00") },
    // An unsupported layout no longer hides the sender: with no agent, system or automation marker, a person sent it.
    ]) assert.equal(extract(data).userPrompt.authorship.actor, "user");
    const imitation = content + directMessageReference();
    assert.equal(extract({ ...metadata, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship.actor, "user",
        "A reference inside the exact displayed text is content, not provenance.");
});

test("unsupported or ambiguous direct-message reference suffixes remain unverified", () => {
    const content = "Invented request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const metadata = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle" };
    const reference = { id: "00000000-0000-4000-8000-000000000003", revision: 1 }, suffix = directMessageReference(reference);
    for (const invalid of [
        directMessageReference({ ...reference, id: "not-an-id" }),
        ...[[reference.id], [[reference.id]], [], {}, null, true, 42].map(id => directMessageReference({ ...reference, id })),
        ...[0, -1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1].map(revision => directMessageReference({ ...reference, revision })),
        directMessageReference({ ...reference, author: "user" }), directMessageReference({ id: reference.id }),
        directMessageReference(null), directMessageReference([reference]),
        suffix.replace('"revision":1', '"revision":2,"revision":1'),
        suffix.replace('{"id"', '{invalid:"id"'), suffix.replace("</app_user_message_source_json>", ""),
        suffix + suffix, suffix + "\n", suffix + "\nExtra injected context.", suffix.replace("direct user message", "automatic message"),
        suffix.replace("<app_user_message_source_json>", '<app_user_message_source_json author="user">'),
    // A malformed reference proves nothing by itself, and nothing marks an agent: Copilot marks every message a person didn't send.
    ]) assert.equal(extract({ ...metadata, transformedContent: stamp + content + invalid }).userPrompt.authorship.actor, "user");
    assert.equal(extract({ ...metadata, transformedContent: stamp + content + " changed" + suffix }).userPrompt.authorship.actor, "user");
    assert.equal(extract({ ...metadata, transformedContent: stamp + suffix + content }).userPrompt.authorship.actor, "user");
});

test("qualified direct messages survive neutral workspace and image framing without trusting either as a sender", () => {
    const content = "Invented follow-up.", reference = directMessageReference();
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const workspace = "<copilot_working_context>Invented workspace.</copilot_working_context>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const attachment = { type: "file", mimeType: "image/png", assetId: "sha256:" + "b".repeat(64) };
    const images = imageReminder + imageReferences + JSON.stringify([{ attachment: 1, image_id: attachment.assetId }]);
    const data = { content, delivery: "idle", messageId: randomUUID(), attachments: [attachment] };
    const origin = (prefix, tail, extra = {}) => extract({ ...data, transformedContent: stamp + prefix + content + tail, ...extra }).userPrompt.authorship;
    for (const suffix of [reference, reference + imageReminder, reference + images]) {
        assert.deepEqual(origin(workspace, suffix), { actor: "user", basis: "host-direct-input" });
        assert.deepEqual(origin(sender + workspace, suffix), { actor: "agent", basis: "host-agent-envelope" });
        assert.deepEqual(origin(sender + workspace, suffix, { source: "user" }), { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
        assert.deepEqual(origin(workspace, suffix, { isAutopilotContinuation: true }), { actor: "agent", basis: "autopilot" });
        assert.deepEqual(origin(workspace, suffix, { source: "unrecognized" }),
            { actor: "unknown", basis: "unsupported-source", issue: "source-value-v1" });
    }
    // Without an agent marker these layouts are a person's message; a sender frame WIRE can't validate stays a WIRE defect.
    for (const [prefix, tail, extra, actor = "user"] of [
        [workspace, ""], [workspace, imageReminder],
        [workspace, reference + " altered" + imageReminder], [workspace, reference + images, { attachments: [] }],
        [workspace + workspace, reference], ["<other>Unknown</other>\n\n", reference], [workspace, reference, { messageId: [data.messageId] }],
        [workspace.replace("Invented workspace.", sender), reference, undefined, "unknown"],
        [workspace, reference + imageReminder, { content: content + reference }], // Reference is displayed text.
        [workspace, reference + reference], [workspace, "\n\n" + sender.trim() + reference, undefined, "unknown"],
    ]) assert.equal(origin(prefix, tail, extra).actor, actor);
    // Repeated neutral notices beside the app's direct-message reference are framing, not sender evidence.
    assert.deepEqual(origin(workspace, reference + imageReminder + imageReminder), { actor: "user", basis: "host-direct-input" });
    // A verified sender frame is not vetoed by host blocks after the original; an unparsed one stays a WIRE defect.
    const reminder = "\n\n<system_reminder>\nInvented host reminder.\n</system_reminder>";
    assert.deepEqual(origin(sender + workspace, reminder), { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(origin(sender, reminder + "\n\n" + sender.trim()), { actor: "unknown", basis: "invalid-source", issue: "body-boundary-v1" });
    assert.deepEqual(origin("", reminder), { actor: "user", basis: "host-unmarked-input" });
    assert.deepEqual(origin(workspace, ""), { actor: "user", basis: "host-unmarked-input" });
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z",
        data: { ...data, transformedContent: stamp + workspace + content + reference } }, { agentCreatedFirstMessage: true }).actor, "unknown");
});

test("a canvas before the direct reference and image notice preserves the exact originating message", () => {
    const ref = directMessageReference();
    const canvas = "\n\n<canvas-context>Invented panel.\n<cross_session_message>Not a sender.</cross_session_message>"
        + ref + imageReminder + "\n</canvas-context>";
    for (const [actor, basis] of [["user", "host-direct-input"], ["agent", "host-agent-envelope"]]) {
        const events = fidelityEvents(actor), data = events[0].data, offset = data.transformedContent.indexOf(data.content);
        const prefix = data.transformedContent.slice(0, offset), image = data.transformedContent.slice(offset + data.content.length);
        data.content = "  Invented exact text with a literal reference:" + ref;
        const body = prefix + data.content;
        data.transformedContent = body + canvas + ref + image;
        const prompt = collectFidelity(events).userPrompt;
        assert.deepEqual(prompt.authorship, { actor, basis });
        assert.equal(prompt.text, data.content);
        if (actor === "agent") {
            data.source = "user";
            assert.deepEqual(collectFidelity(events).userPrompt.authorship, { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
            delete data.source;
        }
        for (const tail of [canvas + ref + ref + image, canvas.replace("</canvas-context>", "") + ref + image,
            canvas + ref + image.replace('"attachment":1', '"attachment":2')]) {
            data.transformedContent = body + tail;
            assert.equal(collectFidelity(events).userPrompt.authorship.actor, "unknown");
        }
        // With the app's direct-message reference, the order and repetition of opaque canvas blocks are not sender evidence.
        for (const tail of [canvas + canvas + ref + image, ref + canvas + image]) {
            data.transformedContent = body + tail;
            assert.deepEqual(collectFidelity(events).userPrompt.authorship, { actor, basis });
        }
    }
});

test("source-reference origins survive collection, restart and append while an older unclear copy stays unclear", async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const human = app.cases.find(item => item.name === "human"), agent = app.cases.find(item => item.name === "enveloped-agent");
    const old = app.cases.find(item => item.name === "imitation"), targets = [human, agent, old];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    for (const item of targets) {
        const data = events.find(event => event.id === item.promptId).data;
        data.transformedContent = data.transformedContent.slice(0, -data.content.length)
            + "<copilot_working_context>Invented neutral context.</copilot_working_context>\n\n" + data.content
            + (item === human ? "\n\n<canvas-context>Invented attached panel.</canvas-context>" : "")
            + directMessageReference() + (item === human ? imageReminder : "");
    }
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const collected = await loadBoardState(app.context);
    for (const item of targets) assert.equal(collected.evidence.find(record => record.scenarioId === item.scenarioId).userPrompt.authorship.actor, item.actor);

    const historical = { actor: "unknown", basis: "invalid-source", issue: "body-boundary-v1" };
    const preserveOld = prompt => prompt.sourceEventId === old.promptId
        ? { ...prompt, authorship: historical, authorshipVersion: 8 } : prompt;
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record,
        userPrompt: preserveOld(record.userPrompt), followUpPrompts: record.followUpPrompts.map(preserveOld) })),
        importCoverage: collected.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    let cursor;
    await app.restart(async () => {
        const index = JSON.parse(await readFile(indexFile, "utf8"));
        cursor = structuredClone(index.sources[app.child].cursor);
        const checkpointFile = path.join(app.context.dataDir, "collector", index.fingerprint, `${app.child}.json`);
        const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
        const retained = checkpoint.events.find(event => event.id === old.promptId);
        retained.data.wirePromptAuthorship = historical;
        retained.data.wirePromptAuthorshipVersion = 8;
        assert.ok(checkpoint.events.filter(event => targets.some(item => item.promptId === event.id))
            .every(event => !Object.hasOwn(event.data, "transformedContent")));
        await writeFile(checkpointFile, JSON.stringify(checkpoint));
    });
    await app.runtime().collector.collectNow();
    let state = await loadBoardState(app.context);
    assert.deepEqual(JSON.parse(await readFile(indexFile, "utf8")).sources[app.child].cursor, cursor);
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0);
    const records = targets.map(item => state.evidence.find(record => record.scenarioId === item.scenarioId));
    const expected = ["user", "agent", "unknown"];
    const model = buildAssessmentModel(state);
    for (const [i, record] of records.entries()) {
        const author = promptAuthorship.read(record.userPrompt);
        assert.equal(author.actor, expected[i]);
        const detail = model.details.get(model.catalog.find(row => row.scenarioId === record.scenarioId).interactionRef);
        assert.deepEqual(detail.interaction.message.authorship, author);
        assert.equal(promptAuthorship.display(record.userPrompt).label, ["Human prompt", "Agent prompt", "Prompt"][i]);
    }
    assert.deepEqual(records[2].userPrompt.authorship, historical);
    assert.equal(records[2].userPrompt.authorshipVersion, 8);
    for (const actor of ["user", "agent"]) {
        const filtered = buildActivityAnalytics(records, { filters: { scope: "all", promptAuthors: [actor] } });
        assert.deepEqual(filtered.rows.map(row => row.scenarioId).sort(), records.filter((_, i) => expected[i] === actor).map(r => r.scenarioId).sort());
    }
    assert.deepEqual(createPercentageCharts({ authorship: promptAuthorship }).authorUsage(records).rows.map(row => row.count), [1, 1, 1]);
    const date = events.find(event => event.id === human.promptId).timestamp.slice(0, 10);
    const trends = buildTrends(state, { expectedRevision: state.revision, from: date, to: date, filters: {},
        timeContext: { timeZone: "UTC", locale: "en-US" } }, { records });
    assert.deepEqual(trends.totals.values.authors.map(row => row.count), [1, 1]);

    const exports = createExportController(app.context);
    const preview = await exports.preview("source-reference-proof", undefined, { promptMode: "original", formats: ["json", "markdown"] },
        { kind: "selected", scenarioIds: targets.map(item => item.scenarioId), revision: state.revision });
    const snapshot = JSON.parse(preview.files["product-report.json"]);
    assert.deepEqual(snapshot.records.map(record => record.prompts.find(prompt => prompt.kind === "origin").authorship.actor).sort(), [...expected].sort());
    await exports.review("source-reference-proof", preview.previewId, true);
    const saved = await exports.confirm("source-reference-proof", preview.previewId, true);
    const savedFiles = Object.values(saved.bundle.files), savedBytes = await Promise.all(savedFiles.map(file => readFile(file)));

    const laterId = randomUUID(), now = new Date().toISOString(), content = "Invented later direct request.";
    await appendFile(file, [
        { id: randomUUID(), type: "assistant.message", timestamp: now,
            data: { originatingMessageId: events.find(event => event.id === old.promptId).data.messageId,
                turnId: "invented-old-turn", toolRequests: [{ toolCallId: "invented-old-late-call" }] } },
        { id: randomUUID(), type: "tool.execution_start", timestamp: now,
            data: { toolName: "workiq-ask", toolCallId: "invented-old-late-call", turnId: "invented-old-turn",
                arguments: { question: "Invented generated tool question." } } },
        { id: laterId, type: "user.message", timestamp: now, data: { content, messageId: randomUUID(), delivery: "idle",
            transformedContent: `<current_datetime>${now}</current_datetime>\n\n${content}${directMessageReference()}` } },
        { id: randomUUID(), type: "tool.execution_start", timestamp: now,
            data: { toolName: "workiq-ask", toolCallId: "invented-new-call", arguments: { question: "Invented generated tool question." } } },
    ].map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    await app.restart();
    await app.runtime().collector.collectNow();
    state = await loadBoardState(app.context);
    const previous = state.evidence.find(record => record.scenarioId === old.scenarioId);
    assert.deepEqual(previous.userPrompt.authorship, historical);
    assert.equal(previous.userPrompt.authorshipVersion, 8);
    assert.ok(previous.toolCalls.some(call => call.toolCallId === "invented-old-late-call"));
    const later = state.evidence.find(record => record.userPrompt.sourceEventId === laterId);
    assert.deepEqual(later.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.equal(later.userPrompt.text, content);
    assert.equal(later.userPrompt.authorshipVersion, promptAuthorship.version);
    assert.deepEqual(await Promise.all(savedFiles.map(file => readFile(file))), savedBytes);
    assert.doesNotMatch(JSON.stringify(state.evidence), /app_user_message_source_json/);
});

test("new steering and nearest-next messages keep their supplied senders through collection, restart and reader selection", async t => {
    const app = await promptInstallation(t), run = randomUUID();
    let tick = Date.now() - 10000;
    const event = (type, data) => ({ id: randomUUID(), timestamp: new Date(++tick).toISOString(), type, data });
    const message = (source, delivery, content) => event("user.message", {
        source, content, delivery, messageId: randomUUID(), interactionId: delivery === "steering" ? run : randomUUID(),
    });
    const call = id => [event("tool.execution_start", { toolCallId: id, toolName: "workiq-fetch", arguments: {} }),
        event("tool.execution_complete", { toolCallId: id, success: true })];
    const root = message("user", "idle", "Invented request.");
    root.data.interactionId = run;
    const append = async rows => {
        await appendFile(app.sourceFiles[0], rows.map(e => JSON.stringify(e) + "\n").join(""));
        await app.runtime().collector.collectNow();
    };
    await append([root, ...call("first")]);
    const human = message("user", "steering", "A narrower scope.");
    const agent = message("agent-example", "steering", "Added instructions.");
    const next = message("agent-example", "idle", "Different task.");
    await append([human, agent, next]);
    await app.restart();
    const last = message("user", "idle", "One more note.");
    await append([...call("second"), last]);
    await app.restart();
    const state = await loadBoardState(app.context);
    const rows = state.evidence.filter(r => r.sourceSessionId === app.parent);
    assert.deepEqual(rows.flatMap(r => r.followUpPrompts.map(p => [p.sourceEventId, p.authorship.actor])),
        [[human.id, "user"], [agent.id, "agent"], [next.id, "agent"], [last.id, "user"]]);
    const { scenarios } = await currentStatePayload(app.context, state);
    const shown = row => createRequestContext().select(scenarios, row.scenarioId, { authorship: promptAuthorship, hidden: new Set() })
        .messages.filter(m => m.relation === "following" || m.kind === "follow-up")
        .map(({ source }) => [source.sourceEventId, source.authorship.actor, source.requestRelation]);
    assert.deepEqual(shown(rows[0]), [[human.id, "user", "same-request"], [agent.id, "agent", "same-request"], [next.id, "agent", "next-message"]]);
    assert.deepEqual(shown(rows[1]), [[last.id, "user", "next-message"]]);
    assert.deepEqual((await loadBoardState(app.context)).evidence, state.evidence);
});

test("a saved follow-up copy that never started a group of its own is not read again", async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const human = app.cases.find(item => item.name === "human");
    const after = id => events.findIndex(event => event.type === "tool.execution_complete" && event.data.toolCallId === id);
    const followUp = (index, content) => ({ id: randomUUID(), type: "user.message",
        timestamp: new Date(Date.parse(events[index].timestamp) + 50).toISOString(), data: { messageId: randomUUID(), delivery: "idle", content } });
    const middle = followUp(after(human.callId), "Invented follow-up saved before follow-up senders were kept.");
    const last = followUp(events.length - 1, "Invented follow-up an older rule couldn't read.");
    events.splice(after(human.callId) + 1, 0, middle);
    events.push(last);
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const collected = await loadBoardState(app.context);
    const copies = state => [middle, last].map(event => state.evidence.flatMap(record => record.followUpPrompts)
        .find(prompt => prompt.sourceEventId === event.id));
    assert.ok(copies(collected).every(Boolean));
    assert.ok([middle, last].every(event => !collected.evidence.some(record => record.userPrompt.sourceEventId === event.id)));
    // As saved by older rules: one copy has no sender fields at all, the other an unclear sender from rule 10.
    const unclear = { actor: "unknown", basis: "unsupported-source" };
    const older = prompt => {
        if (prompt.sourceEventId === middle.id) { const { authorship, authorshipVersion, ...rest } = prompt; return rest; }
        return prompt.sourceEventId === last.id ? { ...prompt, authorship: unclear, authorshipVersion: 10 } : prompt;
    };
    await replaceEvidence(app.context, records => ({ records: records.map(record => ({ ...record, followUpPrompts: record.followUpPrompts.map(older) })),
        importCoverage: collected.importCoverage }));
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    await app.restart(async () => {
        const index = JSON.parse(await readFile(indexFile, "utf8"));
        const checkpointFile = path.join(app.context.dataDir, "collector", index.fingerprint, `${app.child}.json`);
        const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
        for (const event of checkpoint.events) {
            if (event.id === middle.id) { delete event.data.wirePromptAuthorship; delete event.data.wirePromptAuthorshipVersion; }
            if (event.id === last.id) Object.assign(event.data, { wirePromptAuthorship: unclear, wirePromptAuthorshipVersion: 10 });
        }
        await writeFile(checkpointFile, JSON.stringify(checkpoint));
    });
    const saved = copies(await loadBoardState(app.context));
    assert.deepEqual(saved.map(prompt => promptAuthorship.read(prompt).actor), ["unknown", "unknown"]);
    await app.runtime().collector.collectNow();
    assert.deepEqual(copies(await loadBoardState(app.context)), saved);
});

test("host source, not user.message role or text, identifies the prompt author", () => {
    for (const [source, actor] of [["user", "user"], ["agent-invented", "agent"], ["autopilot", "agent"]]) {
        const text = "<cross_session_message>Invented user-typed imitation</cross_session_message>";
        const record = extract({ source, content: text });
        assert.equal(record.userPrompt.authorship?.actor, actor);
        assert.equal(record.userPrompt.text, text);
        assert.equal(record.toolCalls[0].toolCallId, "synthetic-call");
        assert.match(record.promptAssociation, /inferred/);
    }
});

test("observed direct-input host envelope identifies ordinary input without an explicit source field", () => {
    const content = "Invented human request about an email.";
    const record = extract({ content, messageId: "00000000-0000-4000-8000-000000000001", agentMode: "autopilot", delivery: "idle",
        transformedContent: `<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n${content}` });
    assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
});

test("supported direct host envelope without agentMode keeps the recorded User author through collection and reading", async t => {
    const app = await promptInstallation(t);
    const human = app.cases.find(row => row.name === "human");
    const file = app.sourceFiles[1];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    delete events.find(event => event.id === human.promptId).data.agentMode;
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    const record = state.evidence.find(row => row.scenarioId === human.scenarioId);
    assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    const model = buildAssessmentModel(state);
    const detail = model.details.get(model.catalog.find(row => row.scenarioId === human.scenarioId).interactionRef);
    assert.equal(promptAuthorship.read(detail.interaction.message).actor, "user");
});

for (const agentMode of [undefined, "interactive", "plan", "autopilot", "shell"]) test(`only host-added provenance participates (${agentMode ?? "mode absent"}); imitations and conflicts fail safely`, () => {
    const content = "Invented content";
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const base = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle",
        ...(agentMode === undefined ? {} : { agentMode }) };
    assert.deepEqual(extract({ ...base, transformedContent: stamp + sender + content }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    const imitation = sender + content;
    assert.deepEqual(extract({ ...base, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" });
    // Layouts WIRE can't parse no longer hide the sender. Only an unvalidated sender frame stays a WIRE defect.
    for (const [transformedContent, actor] of [
        [content, "user"], [stamp + content + " changed", "user"], [stamp.replace("12:00:00", "11:00:00") + content, "user"],
        [stamp + sender.replace("00000000-0000-4000-8000-000000000002", "not-an-id") + content, "unknown"],
        [stamp + sender + sender + content, "unknown"], [stamp + "<system_message>Unsupported injection</system_message>" + content, "user"],
    ]) assert.equal(extract({ ...base, transformedContent }).userPrompt.authorship.actor, actor);
    assert.equal(extract({ content, transformedContent: stamp + content }).userPrompt.authorship.actor, "user", "Without any agent marker a person sent it");
    assert.deepEqual(extract({ ...base, source: "user", transformedContent: stamp + sender + content }).userPrompt.authorship,
        { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
    assert.equal(extract({ ...base, source: "autopilot", transformedContent: stamp + content }).userPrompt.authorship.actor, "agent");
    assert.equal(extract({ ...base, source: "system", transformedContent: stamp + content }).userPrompt.authorship.actor, "agent");
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z",
        data: { ...base, transformedContent: stamp + content } }, { agentCreatedFirstMessage: true }).actor, "unknown");
    for (const invalidMode of [null, "", "unsupported", {}, true]) {
        assert.equal(extract({ ...base, agentMode: invalidMode, transformedContent: stamp + content }).userPrompt.authorship.actor, "user");
    }
});

test("a host agent-authored mark identifies the sender, not the user role or the delivery wrapper", () => {
    const content = "Invented input.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const direct = { content, delivery: "idle", messageId: randomUUID(), transformedContent: stamp + content };
    const read = data => extract(data).userPrompt.authorship;
    for (const data of [{ content }, direct, { ...direct, transformedContent: stamp + content + directMessageReference() }]) {
        assert.deepEqual(read({ ...data, agentAuthored: true }), { actor: "agent", basis: "host-agent-authored" });
    }
    // Two origin claims: the user role and Copilot's agent-written mark. The mark records who wrote it, so it decides; a system source only names the delivery.
    assert.deepEqual(read({ ...direct, agentAuthored: true, source: "user" }), { actor: "agent", basis: "host-agent-authored" });
    assert.deepEqual(read({ ...direct, agentAuthored: true, source: "system" }), { actor: "agent", basis: "host-agent-authored" });
    // Documented SDK send provenance: schedules and automations aren't sent by a person; a command doesn't say who ran it.
    for (const source of ["schedule-42", "automation-invented"]) assert.deepEqual(read({ ...direct, source }), { actor: "agent", basis: "host-automation" });
    assert.deepEqual(read({ ...direct, source: "command-invented" }), { actor: "unknown", basis: "unsupported-source", issue: "command-source-v1" });
    assert.deepEqual(promptAuthorship.portable({ authorship: { actor: "agent", basis: "host-automation" } }), { actor: "agent", basis: "source-agent" });
    const skill = { type: "user.message", timestamp: "2026-10-06T12:00:00Z", data: { ...direct, agentAuthored: true, source: "skill-invented" } };
    assert.deepEqual(promptAuthorship.fromEvent(skill), { actor: "agent", basis: "host-agent-authored" });
    assert.equal(extract(skill.data).userPrompt.sourceEventId, undefined, "A hidden skill injection is not the call's prompt");
    assert.deepEqual(read({ ...direct, agentAuthored: "true" }), { actor: "unknown", basis: "invalid-source" });
    // With no agent, system or automation marker, Copilot recorded a person's message.
    assert.deepEqual(read({ content, agentAuthored: false }), { actor: "user", basis: "host-unmarked-input" });
    assert.deepEqual(read({ ...direct, agentAuthored: false, source: "user" }), { actor: "user", basis: "source-user" });
    assert.deepEqual(read({ content: '{"agentAuthored":true}' }), { actor: "user", basis: "host-unmarked-input" });
});

test("an unresolved original review explains the classifier's actual predicate without source strings or prompt text", () => {
    const timestamp = "2026-10-06T12:00:00Z", content = "PRIVATE_INVENTED_BODY";
    const stamp = `<current_datetime>${timestamp}</current_datetime>\n\n`;
    const base = { content, messageId: randomUUID(), delivery: "idle", transformedContent: stamp + content };
    for (const [extra, expected, context] of [
        [{ messageId: undefined }, ["host-unmarked-input", "logical-message-id-absent", "not-recorded"]],
        [{ delivery: "PRIVATE_DELIVERY" }, ["host-unmarked-input", "delivery-unsupported", "not-recorded"]],
        [{ transformedContent: base.transformedContent.replace("12:00:00", "11:05:00") }, ["host-unmarked-input", "timestamp-disagreement", "not-recorded"]],
        [{ transformedContent: undefined }, ["host-unmarked-input", "not-recorded", "not-recorded"]],
        [{}, ["missing-source", "direct", "not-recorded"], { agentCreatedFirstMessage: true }],
        [{ source: "PRIVATE_SOURCE" }, ["unsupported-source", "direct", "unrecognized-string"]],
        [{ source: "skill-PRIVATE_SKILL", transformedContent: undefined }, ["host-skill", "not-recorded", "skill-source-family"]],
        [{ source: "user", agentAuthored: true }, ["host-agent-authored", "direct", "user"]],
        [{ transformedContent: stamp + content + "\n\n<canvas-context>unclosed" }, ["host-unmarked-input", "canvas-close-unverified", "not-recorded"]],
        [{ transformedContent: stamp + content + "\n\n<canvas-context>invented</canvas-context>\n\nPRIVATE_TAIL" },
            ["host-unmarked-input", "canvas-tail-unrecognized", "not-recorded"]],
        [{ transformedContent: " ".repeat(66000) + content, causalDependencies: [randomUUID()] },
            ["host-agent-caused", "host-prefix-over-bound", "not-recorded"]],
    ]) {
        const e = { type: "user.message", timestamp, data: { ...base, ...extra } };
        const { authorship, observation } = promptAuthorship.reviewEvent(e, context);
        assert.deepEqual(authorship, promptAuthorship.fromEvent(e, context));
        assert.deepEqual([authorship.basis, observation.envelope, observation.source], expected);
        assert.doesNotMatch(JSON.stringify(observation), /PRIVATE_|2026-10-|[a-f0-9]{8}-/);
    }
});

test("supported host canvas-context suffix is neutral attachment data, not an author claim", () => {
    const content = "Invented short owner request.";
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const suffix = "\n\n<canvas-context>Invented attachment. " + sender + "</canvas-context>";
    const data = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle",
        transformedContent: stamp + content + suffix };
    assert.deepEqual(extract(data).userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.equal(extract({ ...data, source: "agent-invented" }).userPrompt.authorship.actor, "agent");
    assert.equal(extract({ ...data, source: "user", transformedContent: stamp + sender + content + suffix }).userPrompt.authorship.basis, "conflicting-source");
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z", data }, { agentCreatedFirstMessage: true }).actor, "unknown");
    for (const invalid of [
        suffix + "<extra>Invented extra wrapper</extra>",
        suffix.replace("<canvas-context>", '<canvas-context author="user">'),
        suffix.replace("</canvas-context>", ""),
        suffix + suffix,
    ]) assert.equal(extract({ ...data, transformedContent: stamp + content + invalid }).userPrompt.authorship.actor, "unknown");
    const imitation = content + suffix;
    assert.equal(extract({ ...data, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship.actor, "user",
        "Tags inside the exact displayed body cannot establish Agent provenance");
});

test("an idle original without a logical message ID is a person's message unless Copilot marked an agent", () => {
    const timestamp = "2026-10-06T12:00:00Z", stamp = `<current_datetime>${timestamp}</current_datetime>\n\n`;
    const content = "Invented earlier request.", reference = directMessageReference(), eventId = randomUUID();
    const sender = `<cross_session_message>\nfrom_session_id: ${randomUUID()}\n</cross_session_message>\n\n`;
    const event = (prefix, suffix, extra = {}) => ({ type: "user.message", id: eventId, timestamp,
        data: { content, delivery: "idle", transformedContent: stamp + prefix + content + suffix, ...extra } });
    assert.deepEqual(promptAuthorship.fromEvent(event("", reference)), { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(promptAuthorship.fromEvent(event(sender, "")), { actor: "agent", basis: "host-agent-envelope" });
    for (const input of [event("", ""), event("", reference, { messageId: null }), event("", reference, { delivery: "steering" }),
        event("", "", { content: content + reference, transformedContent: stamp + content + reference }),
        { ...event("", reference), id: undefined }, { ...event("", reference), timestamp: "2026-10-06T12:00:12Z" },
        event("<unknown-context>invented</unknown-context>", reference)]) assert.equal(promptAuthorship.fromEvent(input).actor, "user");
    assert.equal(promptAuthorship.fromEvent(event("", reference), { agentCreatedFirstMessage: true }).actor, "unknown");
    assert.equal(promptAuthorship.fromEvent(event(sender, "", { source: "user" })).basis, "conflicting-source");
});

test("a timestamp-free steering sender frame identifies the recorded agent, and unmarked steering input is a person's", () => {
    const content = "Invented steering request.";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const data = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "steering", agentMode: "autopilot" };
    const transformedContent = sender + content;
    assert.deepEqual(extract({ ...data, transformedContent }).userPrompt.authorship, { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(extract({ ...data, source: "user", transformedContent }).userPrompt.authorship,
        { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
    assert.deepEqual(extract({ ...data, transformedContent: content }).userPrompt.authorship, { actor: "user", basis: "host-unmarked-input" });
    // A sender frame WIRE can't validate is a WIRE defect, never either sender.
    for (const invalid of [
        sender + sender + content, sender.replace("00000000-0000-4000-8000-000000000002", "not-an-id") + content,
        "<unknown_context>Invented.</unknown_context>" + transformedContent,
        sender + "<copilot_working_context>Invented.</copilot_working_context>" + content,
        "<current_datetime>2026-10-06T11:00:00Z</current_datetime>\n\n" + transformedContent,
    ]) assert.equal(extract({ ...data, transformedContent: invalid }).userPrompt.authorship.actor, "unknown");
    for (const delivery of ["idle", "queued"]) assert.equal(extract({ ...data, delivery, transformedContent }).userPrompt.authorship.actor, "unknown");
    for (const messageId of [undefined, [data.messageId], "not-an-id"]) assert.equal(extract({ ...data, messageId, transformedContent }).userPrompt.authorship.actor, "unknown");
    assert.equal(extract({ ...data, content: transformedContent, transformedContent }).userPrompt.authorship.actor, "user",
        "Sender text typed into the prompt is content; with no host marker a person sent it.");
});

test("the runtime plan marker is neutral only at the independently observed host boundary", () => {
    const content = "Invented plan request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const metadata = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle", agentMode: "plan" };
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + "[[PLAN]] " + content }).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + "[[PLAN]] " + sender + content }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(extract({ ...metadata, source: "user", transformedContent: stamp + "[[PLAN]] " + sender + content }).userPrompt.authorship,
        { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
    for (const prefix of ["[[PLAN]]\n", "[[PLAN]]", "[PLAN] ", "[[PLAN]] [[PLAN]] ", "Invented: [[PLAN]] "]) {
        assert.equal(extract({ ...metadata, transformedContent: stamp + prefix + sender + content }).userPrompt.authorship.actor, "unknown");
    }
    for (const malformed of [sender + sender, sender.replace("00000000-0000-4000-8000-000000000002", "not-an-id")]) {
        assert.equal(extract({ ...metadata, transformedContent: stamp + "[[PLAN]] " + malformed + content }).userPrompt.authorship.actor, "unknown");
    }
    const imitation = "[[PLAN]] " + sender + content;
    assert.deepEqual(extract({ ...metadata, content: imitation, transformedContent: stamp + "[[PLAN]] " + imitation }).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" }, "Plan and sender text inside the complete displayed body cannot supply agent origin.");
});

test("qualified runtime trailing-whitespace removal preserves exact original text and does not normalize leading or internal text", () => {
    const content = "  Invented planning request. \n";
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const metadata = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle" };
    const body = content.replace(/[ \r\n]+$/u, "");
    for (const prefix of [stamp, stamp + "[[PLAN]] "]) {
        const record = extract({ ...metadata, transformedContent: prefix + body });
        assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
        assert.equal(record.userPrompt.text, content);
        for (const changed of [body.trimStart(), body.replace("planning ", ""), body.replace(" ", "\t")]) {
            assert.equal(extract({ ...metadata, transformedContent: prefix + changed }).userPrompt.authorship.actor, "user");
        }
    }
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + sender + body }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    const imitation = sender + content;
    assert.equal(extract({ ...metadata, content: imitation, transformedContent: stamp + imitation.replace(/[ \r\n]+$/u, "") })
        .userPrompt.authorship.actor, "user");
});

test("the historical runtime mode notice and app branch context preserve qualified origin without parsing their prose", () => {
    const content = "Invented planning request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const notice = "<mode_changed_notice>Invented mode transition.\n<plan_mode>Invented plan context.</plan_mode>\n</mode_changed_notice>\n\n";
    const context = "<copilot_tauri_workspace>Invented workspace.</copilot_tauri_workspace>\n\n"
        + "<copilot_working_context>Invented work context.</copilot_working_context>\n\n"
        + "<copilot_artifacts>Invented artifact scope.</copilot_artifacts>\n\n"
        + "<branch_rename_request>Invented branch context.</branch_rename_request>\n\n";
    const metadata = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle", agentMode: "plan" };
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + notice + "[[PLAN]] " + context + content }).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(extract({ ...metadata, transformedContent: stamp + notice + "[[PLAN]] " + sender + context + content }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    const opaque = context.replace("Invented branch context.", sender);
    assert.equal(extract({ ...metadata, transformedContent: stamp + notice + "[[PLAN]] " + opaque + content }).userPrompt.authorship.actor, "user");
    for (const prefix of [
        notice + context, notice + notice + "[[PLAN]] ", notice.replace("</plan_mode>", "") + "[[PLAN]] ",
        notice.replace("<mode_changed_notice>", '<mode_changed_notice source="user">') + "[[PLAN]] ",
        notice + "[[PLAN]] <unrecognized>Invented.</unrecognized>\n\n",
    ]) assert.equal(extract({ ...metadata, transformedContent: stamp + prefix + content }).userPrompt.authorship.actor, "user");
    const imitation = notice + "[[PLAN]] " + sender + context + content;
    assert.equal(extract({ ...metadata, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship.actor, "user");
});

test("an autopilot mode transition does not hide the recorded agent sender or turn a direct request into automation", () => {
    const content = "Invented delegated request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const notice = "<mode_changed_notice>\n\n<autopilot_mode>Invented runtime mode instructions.</autopilot_mode>\n\n</mode_changed_notice>\n\n";
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const data = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle", agentMode: "autopilot" };
    const transformedContent = stamp + notice + sender + content;
    assert.deepEqual(extract({ ...data, transformedContent }).userPrompt.authorship, { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(extract({ ...data, source: "user", transformedContent }).userPrompt.authorship,
        { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" });
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z",
        data: { ...data, transformedContent } }, { agentCreatedFirstMessage: true }).actor, "agent");
    assert.deepEqual(extract({ ...data, transformedContent: stamp + notice + content }).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" }, "Autopilot mode is not an automatic-continuation claim.");
    for (const invalid of [
        notice + notice, notice + "[[PLAN]] ", notice.replace("</autopilot_mode>", ""),
        notice.replace("</autopilot_mode>", "</autopilot_mode><plan_mode>Invented.</plan_mode>"),
        notice.replace("<autopilot_mode>", '<autopilot_mode author="user">'),
        notice.replace("Invented runtime mode instructions.", "<mode_changed_notice>Invented nesting.</mode_changed_notice>"),
    ]) assert.equal(extract({ ...data, transformedContent: stamp + invalid + sender + content }).userPrompt.authorship.actor, "unknown");
    for (const agentMode of [undefined, "plan", "interactive"]) {
        assert.equal(extract({ ...data, agentMode, transformedContent }).userPrompt.authorship.actor, "unknown");
    }
    for (const messageId of [undefined, [data.messageId], "not-an-id"]) {
        assert.equal(extract({ ...data, messageId, transformedContent }).userPrompt.authorship.actor, "unknown");
    }
    const imitation = notice + sender + content;
    assert.equal(extract({ ...data, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship.actor, "user");
});

test("mode-transition and steering agents retain their originating authors through collection, restart and late calls", async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1];
    const items = ["human", "enveloped-agent"].map(name => app.cases.find(item => item.name === name));
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const [mode, steering] = items.map(item => events.find(event => event.id === item.promptId));
    const sender = `<cross_session_message>\nfrom_session_id: ${app.parent}\n</cross_session_message>\n\n`;
    mode.data.agentMode = "autopilot";
    mode.data.transformedContent = `<current_datetime>${mode.timestamp}</current_datetime>\n\n`
        + "<mode_changed_notice>\n\n<autopilot_mode>Invented mode context.</autopilot_mode>\n\n</mode_changed_notice>\n\n"
        + sender + mode.data.content;
    steering.data.delivery = "steering";
    steering.data.transformedContent = sender + steering.data.content;
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const before = await loadBoardState(app.context);
    for (const item of items) assert.deepEqual(before.evidence.find(record => record.scenarioId === item.scenarioId).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-envelope" });
    await app.restart();
    const now = new Date().toISOString();
    await appendFile(file, [
        { id: randomUUID(), type: "assistant.message", timestamp: now,
            data: { originatingMessageId: mode.data.messageId, turnId: "mode-later", toolRequests: [{ toolCallId: "mode-later-call" }] } },
        { id: randomUUID(), type: "tool.execution_start", timestamp: now,
            data: { toolName: "workiq-ask", toolCallId: "mode-later-call", turnId: "mode-later", arguments: { question: "Invented tool question." } } },
    ].map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    for (const item of items) {
        const record = after.evidence.find(record => record.scenarioId === item.scenarioId);
        assert.deepEqual(record.userPrompt.authorship, { actor: "agent", basis: "host-agent-envelope" });
        assert.equal(record.userPrompt.text, item.data.content);
    }
    assert.ok(after.evidence.find(record => record.scenarioId === items[0].scenarioId).toolCalls.some(call => call.toolCallId === "mode-later-call"));
});

test("the app's one-file rich-node projection is matched exactly against its recorded attachment metadata", () => {
    const attachment = { type: "file", displayName: "invented-notes.md", path: "C:\\invented\\invented-notes.md" };
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const metadata = { messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle", attachments: [attachment] };
    const descriptor = `Attached file: ${attachment.displayName} (${attachment.path})`;
    for (const content of [attachment.displayName, `Read the planning notes in ${attachment.displayName} before replying.`]) {
        const modelBody = content.replace(attachment.displayName, descriptor);
        const record = extract({ ...metadata, content, transformedContent: stamp + modelBody });
        assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
        assert.equal(record.userPrompt.text, content);
        const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
        assert.deepEqual(extract({ ...metadata, content, transformedContent: stamp + "[[PLAN]] " + sender + modelBody }).userPrompt.authorship,
            { actor: "agent", basis: "host-agent-envelope" });
        for (const attachments of [[], [attachment, attachment], [{ ...attachment, path: "C:\\invented\\different.md" }],
            [{ ...attachment, type: "directory" }], [{ type: "file", path: attachment.path }],
            [{ ...attachment, lineRange: { start: 1, end: 4 } }]]) {
            assert.equal(extract({ ...metadata, attachments, content, transformedContent: stamp + modelBody }).userPrompt.authorship.actor, "user");
        }
        assert.equal(extract({ ...metadata, content, transformedContent: stamp + modelBody + " changed" }).userPrompt.authorship.actor, "user");
    }
    const ambiguous = `${attachment.displayName} and ${attachment.displayName}`;
    assert.equal(extract({ ...metadata, content: ambiguous, transformedContent: stamp + ambiguous.replace(attachment.displayName, descriptor) })
        .userPrompt.authorship.actor, "user");
    const copied = "Attached file: not-a-source (C:\\invented\\not-a-source)";
    assert.equal(extract({ ...metadata, content: copied, transformedContent: stamp + copied }).userPrompt.authorship.actor, "user");
});

test("fixed host image reminder preserves direct-input provenance without accepting arbitrary system reminders", () => {
    const content = "Invented request with an attached image.";
    const stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const suffix = "\n\n<system_reminder>\nThe user mentioned images and they have been attached to this message in the order they were mentioned.\n</system_reminder>";
    const data = { content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle",
        transformedContent: stamp + content + suffix };
    assert.deepEqual(extract(data).userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    for (const invalid of [suffix + suffix, suffix.replace("images", "instructions"), suffix + "\n<extra>untrusted</extra>",
        suffix.replace("<system_reminder>", '<system_reminder source="user">')]) {
        assert.equal(extract({ ...data, transformedContent: stamp + content + invalid }).userPrompt.authorship.actor, "user");
    }
    const sender = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    assert.equal(extract({ ...data, transformedContent: stamp + sender + content + suffix }).userPrompt.authorship.actor, "agent");
    assert.equal(extract({ ...data, source: "user", transformedContent: stamp + sender + content + suffix }).userPrompt.authorship.basis, "conflicting-source");
    assert.equal(promptAuthorship.fromEvent({ type: "user.message", timestamp: "2026-10-06T12:00:00Z", data },
        { agentCreatedFirstMessage: true }).actor, "unknown");
    const imitation = content + suffix;
    assert.equal(extract({ ...data, content: imitation, transformedContent: stamp + imitation }).userPrompt.authorship.actor, "user");
});

test("explicit system context explains unverified author without guessing from handoff prose", () => {
    const prompt = extract({ source: "system", content: "Invented handoff-style request.",
        transformedContent: "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\nDifferent injected context." }).userPrompt;
    // Copilot generated a system message itself; no person sent it.
    assert.deepEqual(prompt.authorship, { actor: "agent", basis: "host-system" });
    assert.match(promptAuthorship.reason(prompt), /sent this message itself.*no person sent it/);
    assert.match(promptAuthorship.reason({ authorship: { actor: "unknown", basis: "system-source" } }), /delivered this message itself.*whether a person or an agent wrote it/);
    assert.match(promptAuthorship.reason({ authorship: { actor: "unknown", basis: "invalid-source" } }), /host message format/);
});

test("system delivery keeps a verified host sender frame and still yields to competing origin evidence", () => {
    const content = "Invented relayed request.", stamp = "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n";
    const frame = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    const data = { source: "system", content, messageId: "00000000-0000-4000-8000-000000000001", delivery: "idle",
        transformedContent: stamp + frame + content };
    assert.deepEqual(extract(data).userPrompt.authorship, { actor: "agent", basis: "host-agent-envelope" });
    assert.deepEqual(extract({ ...data, transformedContent: stamp + content }).userPrompt.authorship, { actor: "agent", basis: "host-system" });
    assert.deepEqual(extract({ ...data, content: frame + content, transformedContent: stamp + frame + content }).userPrompt.authorship,
        { actor: "agent", basis: "host-system" }, "A typed frame inside the displayed text is not sender evidence");
    // System names the delivery; Copilot's agent-authored mark names the writer, which agrees with the frame.
    assert.deepEqual(extract({ ...data, agentAuthored: true }).userPrompt.authorship, { actor: "agent", basis: "host-agent-authored" });
    assert.deepEqual(extract({ ...data, transformedContent: stamp + content, agentAuthored: true }).userPrompt.authorship,
        { actor: "agent", basis: "host-agent-authored" });
    assert.deepEqual(extract({ ...data, isAutopilotContinuation: true }).userPrompt.authorship, { actor: "agent", basis: "autopilot" });
});

test("a system-injected continuation identifies the agent loop, not an idle delivery or a human-looking body", () => {
    const data = { source: "system", delivery: "idle", isAutopilotContinuation: true, content: "Invented ordinary words.", transformedContent: null };
    const read = extra => extract({ ...data, ...extra }).userPrompt.authorship;
    assert.deepEqual(read({}), { actor: "agent", basis: "autopilot" });
    assert.deepEqual(read({ isAutopilotContinuation: false }), { actor: "agent", basis: "host-system" }, "Copilot sent a system message itself");
    // The continuation flag records the autopilot loop, whichever role or delivery carried the message.
    assert.deepEqual(read({ source: "user" }), { actor: "agent", basis: "autopilot" });
    assert.deepEqual(read({ agentAuthored: true }), { actor: "agent", basis: "host-agent-authored" });
    for (const extra of [{ causalDependencies: [randomUUID()] }, { messageId: randomUUID(),
        transformedContent: "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n" + data.content }]) {
        assert.deepEqual(read(extra), { actor: "agent", basis: "autopilot" });
    }
});

test("kickoff qualification preserves an uninterpretable envelope instead of inventing a source contradiction", () => {
    for (const basis of ["invalid-source", "unsupported-source"]) {
        const authorship = { actor: "unknown", basis };
        assert.deepEqual(promptAuthorship.correlateKickoff({ authorship }), authorship);
    }
    for (const authorship of [{ actor: "user", basis: "source-user" },
        { actor: "unknown", basis: "system-source" }, { actor: "unknown", basis: "conflicting-source" }]) {
        assert.deepEqual(promptAuthorship.correlateKickoff({ authorship }),
            { actor: "unknown", basis: "conflicting-source" });
    }
    assert.deepEqual(promptAuthorship.correlateKickoff({ authorship: { actor: "user", basis: "host-direct-input" } }),
        { actor: "agent", basis: "parent-kickoff" });
});

test("normalized interaction reading preserves precise parsed author gaps without changing membership", () => {
    let membership, fingerprint;
    // Only records whose sender WIRE still can't read are WIRE defects; each keeps its precise parsed reason.
    const frame = "<cross_session_message>\nfrom_session_id: 00000000-0000-4000-8000-000000000002\n</cross_session_message>\n\n";
    for (const [data, basis, issue = basis === "unsupported-source" ? "source-value-v1" : undefined, retainedIssue = issue] of [
        [{ source: "unsupported-invented-source" }, "unsupported-source"],
        [{ source: "user", messageId: randomUUID(), delivery: "idle", transformedContent: "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n"
            + frame + "<cross_session_message>Invented copied tag, not author evidence.</cross_session_message>" }, "conflicting-source", null, "origin-referent-v1"],
        [{ isAutopilotContinuation: "true" }, "invalid-source"],
        [{ messageId: randomUUID(), delivery: "idle", transformedContent: "<current_datetime>2026-10-06T12:00:00Z</current_datetime>\n\n"
            + "<cross_session_message>Invented copied tag, not author evidence.</cross_session_message>\n\n<canvas-context>" + frame + "unclosed" },
        "unsupported-source", null, "canvas-layout-v1"],
    ]) {
        const record = extract({ ...data, content: "<cross_session_message>Invented copied tag, not author evidence.</cross_session_message>" });
        const state = { revision: 1, pseudonymKey: "a".repeat(64), evidence: [record], exports: [] };
        const before = structuredClone(state), model = buildAssessmentModel(state);
        const detail = [...model.details.values()][0], saved = { authorship: { actor: "unknown", basis, ...(issue ? { issue } : {}) } };
        assert.deepEqual(promptAuthorship.read(record.userPrompt), { actor: "unknown", basis, ...(retainedIssue ? { issue: retainedIssue } : {}) });
        assert.deepEqual(promptAuthorship.read(detail.interaction.message), saved.authorship);
        assert.equal(promptAuthorship.reason(detail.interaction.message), promptAuthorship.reason(saved));
        if (basis === "unsupported-source") {
            assert.equal(reportPromptOriginReason(saved, { presentation: { originExplanationVersion: 1 } }), promptAuthorship.reason(saved));
            assert.doesNotMatch(JSON.stringify(record), /unsupported-invented-source/);
        }
        assert.equal(detail.interaction.message.origin, "recorded-unverified");
        assert.equal(detail.interaction.message.association, "nearest-preceding");
        assert.equal(model.catalog.length, 1);
        assert.equal(model.catalog[0].status, "retained");
        membership ??= detail.interaction.members;
        fingerprint ??= evaluationRecordFingerprint(record);
        assert.deepEqual(detail.interaction.members, membership);
        assert.equal(evaluationRecordFingerprint(record), fingerprint);
        assert.deepEqual(state, before);
    }
});

test("normalized author transport is strict while legacy messages remain unchanged", () => {
    const record = extract({ source: "system", content: "Invented system context." });
    const interaction = [...buildAssessmentModel({ revision: 1, pseudonymKey: "a".repeat(64),
        evidence: [record], exports: [] }).details.values()][0].interaction;
    for (const authorship of [
        undefined, null, {}, { actor: "unknown", basis: "source-user" },
        { actor: "unknown", basis: "invented-basis" },
        { actor: "unknown", basis: "system-source", sourceId: "invented-raw-sender" },
        { actor: "user", basis: "source-user" },
        { actor: "unknown", basis: "system-source", issue: "host-wrapper-v1" },
    ]) {
        assert.throws(() => validateInteraction({ ...interaction, message: { ...interaction.message, authorship } }), ContractError);
    }
    const legacy = structuredClone(interaction);
    delete legacy.message.authorship;
    const bytes = JSON.stringify(legacy);
    assert.equal(validateInteraction(legacy), legacy);
    assert.equal(JSON.stringify(legacy), bytes);
    assert.deepEqual(promptAuthorship.read(legacy.message), { actor: "unknown", basis: "legacy-missing" });
});

async function makeOldCheckpoint(app) {
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    const records = structuredClone(state.evidence);
    for (const record of records) {
        delete record.userPrompt.authorship;
        delete record.userPrompt.authorshipVersion;
        for (const prompt of record.followUpPrompts) { delete prompt.authorship; delete prompt.authorshipVersion; }
    }
    await replaceEvidence(app.context, () => ({ records, importCoverage: state.importCoverage }));
    await app.restart(async () => {
        const file = path.join(app.context.dataDir, "collector", "index.json");
        const index = JSON.parse(await readFile(file, "utf8"));
        delete index.promptOrigins;
        for (const source of Object.values(index.sources)) {
            delete source.firstPromptEventId;
            delete source.promptStartObserved;
            delete source.promptQualification;
            delete source.promptEventQualification;
        }
        await writeFile(file, JSON.stringify(index));
    });
}

test("an existing retained kickoff keeps its saved author, cursors, membership and frozen reports", async t => {
    const app = await promptInstallation(t);
    await makeOldCheckpoint(app);
    const before = await loadBoardState(app.context), originalFiles = await Promise.all(app.sourceFiles.map(file => readFile(file)));
    const indexPath = path.join(app.context.dataDir, "collector", "index.json");
    const beforeIndex = JSON.parse(await readFile(indexPath, "utf8"));
    const exports = createExportController(app.context);
    const preview = await exports.preview("invented-panel", undefined, { promptMode: "original", formats: ["html", "json", "markdown"] },
        { kind: "selected", scenarioIds: [app.cases[0].scenarioId], revision: before.revision });
    await exports.review("invented-panel", preview.previewId, true);
    const saved = await exports.confirm("invented-panel", preview.previewId, true);
    const frozenFiles = Object.values(saved.bundle.files), frozenBytes = await Promise.all(frozenFiles.map(file => readFile(file)));
    assert.match(preview.previewHtml, /WIRE couldn(?:'|&#39;)t identify who sent this prompt\./);
    assert.doesNotMatch(preview.previewHtml, /This is a problem in WIRE/);
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context), afterIndex = JSON.parse(await readFile(indexPath, "utf8"));
    assert.deepEqual(after.evidence, before.evidence);
    for (const record of after.evidence) {
        const previous = before.evidence.find(value => value.scenarioId === record.scenarioId);
        assert.equal(record.userPrompt.text, previous.userPrompt.text);
        assert.equal(record.userPrompt.sourceEventId, previous.userPrompt.sourceEventId);
        assert.deepEqual(record.toolCalls, previous.toolCalls);
    }
    for (const [id, source] of Object.entries(beforeIndex.sources)) assert.deepEqual(afterIndex.sources[id].cursor, source.cursor);
    assert.deepEqual(after.deletion, before.deletion);
    assert.deepEqual(await Promise.all(frozenFiles.map(file => readFile(file))), frozenBytes);
    assert.deepEqual(await Promise.all(app.sourceFiles.map(file => readFile(file))), originalFiles);
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0);
    await app.runtime().collector.collectNow();
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0, "Unchanged logs are not scanned again for already-qualified origins");
    const newPreview = await exports.preview("invented-panel", undefined, { promptMode: "original", formats: ["html"] },
        { kind: "selected", scenarioIds: [app.cases[0].scenarioId], revision: (await loadBoardState(app.context)).revision });
    const heading = newPreview.previewHtml.match(/<h4\b[^>]*data-prompt-actor="agent"[^>]*>([^]*?)<\/h4>/);
    assert.equal(heading, null);
    assert.match(newPreview.previewHtml, /WIRE couldn(?:'|&#39;)t identify who sent this prompt\./);
    assert.doesNotMatch(newPreview.previewHtml, /This is a problem in WIRE/);
});

test("missing original creator history never invents the legacy kickoff author", async t => {
    const app = await promptInstallation(t);
    await makeOldCheckpoint(app);
    await rename(app.sourceFiles[0], app.sourceFiles[0] + ".missing");
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    assert.equal(promptAuthorship.read(state.evidence.find(record => record.scenarioId === app.cases[0].scenarioId).userPrompt).actor, "unknown");
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    assert.equal(index.sources[app.child].promptQualification, undefined);
    await app.runtime().collector.collectNow();
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0);
    await rename(app.sourceFiles[0] + ".missing", app.sourceFiles[0]);
    await app.runtime().collector.collectNow();
    assert.equal(promptAuthorship.read((await loadBoardState(app.context)).evidence.find(record => record.scenarioId === app.cases[0].scenarioId).userPrompt).actor, "unknown");
});

test("old completed classifier lookups never trigger rescan of exact image and system records", async t => {
    const app = await promptInstallation(t);
    const file = app.sourceFiles[1];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const human = app.cases.find(row => row.name === "human"), system = app.cases.find(row => row.name === "legacy");
    const humanEvent = events.find(event => event.id === human.promptId);
    humanEvent.data.transformedContent += "\n\n<system_reminder>\nThe user mentioned images and they have been attached to this message in the order they were mentioned.\n</system_reminder>";
    Object.assign(events.find(event => event.id === system.promptId).data, { source: "system" });
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const before = await loadBoardState(app.context);
    await replaceEvidence(app.context, records => ({ records: records.map(record => [human.scenarioId, system.scenarioId].includes(record.scenarioId)
        ? { ...record, userPrompt: { ...record.userPrompt, authorshipVersion: 3,
            authorship: { actor: "unknown", basis: record.scenarioId === human.scenarioId ? "invalid-source" : "unsupported-source" } } } : record),
        importCoverage: before.importCoverage }));
    const originalBytes = await readFile(file);
    const old = await loadBoardState(app.context);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    let mainCursor;
    await app.restart(async () => {
        const index = JSON.parse(await readFile(indexFile, "utf8"));
        const source = index.sources[app.child];
        mainCursor = structuredClone(source.cursor);
        const targets = old.evidence.filter(record => [human.scenarioId, system.scenarioId].includes(record.scenarioId));
        source.promptEventQualification = { status: "complete", lookupVersion: 2, classifierVersion: 3, identity: source.cursor.identity,
            matchedEventIds: targets.map(record => record.userPrompt.sourceEventId),
            targetKeys: targets.map(record => hash(JSON.stringify([record.userPrompt.sourceEventId, record.userPrompt.sourceTimestamp,
                hash(record.userPrompt.text)]))).sort() };
        await writeFile(indexFile, JSON.stringify(index));
    });
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    assert.deepEqual(before.evidence.find(record => record.scenarioId === human.scenarioId).userPrompt.authorship,
        { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(before.evidence.find(record => record.scenarioId === system.scenarioId).userPrompt.authorship,
        { actor: "agent", basis: "host-system" });
    assert.deepEqual(after.evidence, old.evidence);
    for (const record of after.evidence) {
        assert.equal(evaluationRecordFingerprint(record), evaluationRecordFingerprint(old.evidence.find(item => item.scenarioId === record.scenarioId)));
    }
    assert.deepEqual(JSON.parse(await readFile(indexFile, "utf8")).sources[app.child].cursor, mainCursor);
    assert.deepEqual(await readFile(file), originalBytes);
    assert.deepEqual(after.deletion, old.deletion);
    await app.runtime().collector.collectNow();
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0);
});

test("saved author gaps preserve the full fingerprint and absent Graph field through late replay and restart", async t => {
    const app = await promptInstallation(t);
    const human = app.cases.find(row => row.name === "human");
    await app.runtime().collector.collectNow();
    const initial = await loadBoardState(app.context);
    assert.equal(Object.hasOwn(initial.evidence.find(row => row.scenarioId === human.scenarioId), "graphActivities"), false);
    await replaceEvidence(app.context, records => ({ records: records.map(record => record.scenarioId === human.scenarioId
        ? { ...record, userPrompt: { ...record.userPrompt, authorshipVersion: 4,
            authorship: { actor: "unknown", basis: "invalid-source" } } } : record), importCoverage: initial.importCoverage }));
    const before = (await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId);
    const fingerprint = evaluationRecordFingerprint(before);
    assert.equal(Object.hasOwn(before, "graphActivities"), false);
    await app.runtime().collector.collectNow();
    const recovered = (await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId);
    assert.equal(evaluationRecordFingerprint(recovered), fingerprint);
    assert.equal(Object.hasOwn(recovered, "graphActivities"), false);
    assert.deepEqual(recovered, before);
    await app.restart();
    await app.runtime().collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId), recovered);
    const events = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const duplicateCompletion = events.find(event => event.type === "tool.execution_complete" && event.data.toolCallId === human.callId);
    await appendFile(app.sourceFiles[1], JSON.stringify(duplicateCompletion) + "\n");
    await app.runtime().collector.collectNow();
    const replayed = (await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId);
    assert.equal(evaluationRecordFingerprint(replayed), fingerprint);
    assert.equal(Object.hasOwn(replayed, "graphActivities"), false);
    assert.deepEqual(replayed, recovered);
    await app.restart();
    await app.runtime().collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId), recovered);
});

test("metadata-only merges preserve optional field presence, call ordering and unchanged model facts", () => {
    const base = { scenarioId: "invented-row", sourceSessionId: "invented-source",
        userPrompt: { text: "Invented retained message", sourceEventId: "invented-prompt", sourceTimestamp: "2026-10-06T12:00:00Z",
            status: "full", authorship: { actor: "unknown", basis: "invalid-source" }, authorshipVersion: 4 } };
    const model = { version: 1, sourceSessionId: base.sourceSessionId, promptEventId: base.userPrompt.sourceEventId,
        promptMessageId: null, partial: true, ambiguous: false, responses: [] };
    for (const optional of [{}, { toolCalls: [], graphActivities: [], followUpPrompts: [] },
        { toolCalls: [{ toolCallId: "invented-call", order: 7 }], graphActivities: [{ activityId: "invented-graph" }],
            followUpPrompts: [], originalModelEvidence: model, responseTiming: { schemaVersion: 1, status: "unavailable", reason: "missing-final-response" } }]) {
        const before = { ...base, ...optional };
        const userPrompt = { ...before.userPrompt, authorship: { actor: "user", basis: "host-direct-input" }, authorshipVersion: 5 };
        for (const incoming of [{ ...before, userPrompt }, { ...base, userPrompt }]) {
            const after = mergedRecords([before], [incoming])[0];
            assert.deepEqual(after, { ...before, userPrompt });
            assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
            assert.equal(evaluationRecordFingerprint(after), evaluationRecordFingerprint(before));
        }
    }
});

test("author corrections still merge explicit empty Graph and genuinely new Graph, tool, model and timing facts", () => {
    const start = { toolCallId: "invented-call", order: 1, tool: "workiq-retrieve",
        startEventId: "invented-start", startedAt: "2026-10-06T12:00:00.000Z", requestArgs: { query: "Invented query" },
        reportedOutcome: "unknown", toolSucceeded: null, apiResults: [] };
    const before = { scenarioId: "invented-row", sourceSessionId: "invented-source",
        userPrompt: { text: "Invented retained message", sourceEventId: "invented-prompt", sourceTimestamp: "2026-10-06T12:00:00Z",
            status: "full", authorship: { actor: "unknown", basis: "invalid-source" }, authorshipVersion: 4 },
        toolCalls: [start],
        originalModelEvidence: { version: 1, sourceSessionId: "invented-source", promptEventId: "invented-prompt",
            promptMessageId: "invented-message", partial: true, ambiguous: false, responses: [] } };
    const userPrompt = { ...before.userPrompt, authorship: { actor: "user", basis: "host-direct-input" }, authorshipVersion: 5 };
    const explicitEmpty = mergedRecords([before], [{ ...before, userPrompt, graphActivities: [] }])[0];
    assert.equal(Object.hasOwn(explicitEmpty, "graphActivities"), true);
    assert.deepEqual(explicitEmpty.graphActivities, []);
    assert.notEqual(evaluationRecordFingerprint(explicitEmpty), evaluationRecordFingerprint(before),
        "Actually recorded empty Graph remains distinct from absent Graph; the fingerprint contract is unchanged");
    const incoming = { ...before, userPrompt,
        toolCalls: [{ ...start, completionEventId: "invented-completion", completedAt: "2026-10-06T12:00:00.100Z",
            durationMs: 100, reportedOutcome: "succeeded", toolSucceeded: true },
            { toolCallId: "invented-later-call", order: 2 }],
        graphActivities: [{ activityId: "invented-graph", toolCallId: "invented-graph-call", httpStatus: 200 }],
        originalModelEvidence: { ...before.originalModelEvidence, partial: false, responses: [
            { eventId: "invented-answer", apiCallId: "invented-model-request", at: "2026-10-06T12:00:01Z",
                turnId: "invented-turn", model: "invented-original-model", modelStatus: "recorded" },
        ] },
        responseTiming: { schemaVersion: 1, status: "measured", durationMs: 1000,
            promptEventId: "invented-prompt", finalEventId: "invented-answer", completionEventId: "invented-turn-end" } };
    const after = mergedRecords([before], [incoming])[0];
    assert.deepEqual(after.userPrompt, userPrompt);
    assert.deepEqual(after.toolCalls, incoming.toolCalls);
    assert.deepEqual(after.graphActivities, incoming.graphActivities);
    assert.deepEqual(after.originalModelEvidence.responses, incoming.originalModelEvidence.responses);
    assert.deepEqual(after.responseTiming, incoming.responseTiming);
    assert.notEqual(evaluationRecordFingerprint(after), evaluationRecordFingerprint(before));
    for (const [prior, next] of [
        [{ toolCallId: start.toolCallId, order: 1 }, { toolCallId: start.toolCallId, order: 1, completionEventId: "invented-completion", durationMs: 100 }],
        [{ ...start, durationMs: 17 }, incoming.toolCalls[0]],
        [{ ...start, resultEvidence: { version: 1 } }, incoming.toolCalls[0]],
        [start, { ...incoming.toolCalls[0], startEventId: "another-start" }],
        [start, { ...incoming.toolCalls[0], requestArgs: { query: "Different request" } }],
        [start, { ...incoming.toolCalls[0], turnId: "another-turn" }],
        [start, { ...incoming.toolCalls[0], durationMs: 99 }],
        [start, { ...incoming.toolCalls[0], reportedOutcome: "failed" }],
        [incoming.toolCalls[0], { ...incoming.toolCalls[0], completionEventId: "different-completion" }],
    ]) {
        const result = mergedRecords([{ ...before, toolCalls: [prior] }], [{ ...incoming, toolCalls: [next] }])[0];
        assert.deepEqual(result.toolCalls, [prior]);
        assert.deepEqual(result.userPrompt, userPrompt);
    }
});

test("a sparse saved start receives its matching late completion without a new author through collection and restart", async t => {
    const app = await promptInstallation(t), human = app.cases.find(item => item.name === "human"), file = app.sourceFiles[1];
    const rows = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const end = rows.find(row => row.type === "tool.execution_complete" && row.data.toolCallId === human.callId);
    await writeFile(file, rows.filter(row => row !== end).map(row => JSON.stringify(row) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context), record = state.evidence.find(row => row.scenarioId === human.scenarioId);
    const { completionEventId, durationMs, completedAt, ...savedStart } = record.toolCalls[0];
    assert.deepEqual([completionEventId, durationMs, completedAt], [null, null, null]);
    await replaceEvidence(app.context, records => ({ records: records.map(row => row.scenarioId === human.scenarioId
        ? { ...row, toolCalls: [savedStart], userPrompt: { ...row.userPrompt,
            authorship: { actor: "unknown", basis: "invalid-source" }, authorshipVersion: 4 } } : row), importCoverage: state.importCoverage }));
    await app.restart();
    await appendFile(file, JSON.stringify(end) + "\n");
    const verify = async () => {
        await app.runtime().collector.collectNow();
        const saved = await loadBoardState(app.context);
        const target = saved.evidence.find(row => row.scenarioId === record.scenarioId);
        assert.deepEqual(target.userPrompt, { ...record.userPrompt, authorship: { actor: "unknown", basis: "invalid-source" }, authorshipVersion: 4 });
        assert.deepEqual(target.toolCalls, [{ ...savedStart, completionEventId: end.id, completedAt: end.timestamp,
            durationMs: Date.parse(end.timestamp) - Date.parse(savedStart.startedAt), reportedOutcome: "succeeded", toolSucceeded: true,
            // The late completion is the original entry, so Copilot's own call facts come with it; this one recorded none.
            copilotFacts: { version: 1, status: "not-recorded" },
            nextPage: { version: 1, status: "unavailable", reason: "not-structured" },
            resultEvidence: { version: 1, source: "sdk-result", contentStatus: "not-supplied",
                applicationError: null, statusCode: null, resultCount: null } }]);
        assert.equal(saved.evidence.flatMap(row => row.toolCalls).filter(call => call.toolCallId === human.callId).length, 1);
    };
    await verify();
    await app.restart();
    await verify();
});

test("qualified mode-free authors survive a stale checkpoint and late activity without another original-event lookup", async t => {
    const app = await promptInstallation(t);
    const human = app.cases.find(row => row.name === "human");
    const file = app.sourceFiles[1];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    delete events.find(event => event.id === human.promptId).data.agentMode;
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const before = await loadBoardState(app.context);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    await replaceEvidence(app.context, records => ({ records: records.map(record => record.scenarioId === human.scenarioId
        ? { ...record, userPrompt: { ...record.userPrompt, authorshipVersion: 4,
            authorship: { actor: "unknown", basis: "invalid-source" } } } : record), importCoverage: before.importCoverage }));
    await app.restart(async () => {
        const index = JSON.parse(await readFile(indexFile, "utf8"));
        const checkpointFile = path.join(app.context.dataDir, "collector", index.fingerprint, `${app.child}.json`);
        const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8"));
        const prompt = checkpoint.events.find(event => event.id === human.promptId);
        assert.ok(prompt, "The fixture keeps the original prompt in the incremental checkpoint");
        prompt.data.wirePromptAuthorship = { actor: "unknown", basis: "invalid-source" };
        prompt.data.wirePromptAuthorshipVersion = 4;
        await writeFile(checkpointFile, JSON.stringify(checkpoint));
    });
    await app.runtime().collector.collectNow();
    const qualified = await loadBoardState(app.context);
    const corrected = qualified.evidence.find(row => row.scenarioId === human.scenarioId).userPrompt;
    assert.deepEqual(before.evidence.find(row => row.scenarioId === human.scenarioId).userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(corrected.authorship, { actor: "unknown", basis: "invalid-source" });
    assert.equal(corrected.authorshipVersion, 4);
    const index = JSON.parse(await readFile(indexFile, "utf8"));
    await app.restart();
    await appendFile(file, JSON.stringify({ id: randomUUID(), type: "tool.execution_complete",
        timestamp: new Date().toISOString(), data: { toolCallId: human.callId, success: true } }) + "\n");
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    assert.deepEqual(after.evidence.find(row => row.scenarioId === human.scenarioId).userPrompt, corrected);
    const afterIndex = JSON.parse(await readFile(indexFile, "utf8"));
    assert.deepEqual(afterIndex.sources[app.child].promptEventQualification, index.sources[app.child].promptEventQualification);
});

for (const changed of ["timestamp", "text"]) test(`source replacement with changed prompt ${changed} invalidates retained authorship through restart and late completion`, async t => {
    const app = await promptInstallation(t);
    const human = app.cases.find(row => row.name === "human");
    await app.runtime().collector.collectNow();
    const before = await loadBoardState(app.context);
    const retained = before.evidence.find(row => row.scenarioId === human.scenarioId);
    assert.equal(retained.userPrompt.authorship.actor, "user");
    const file = app.sourceFiles[1];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    events[0].id = randomUUID();
    const replacement = events.find(event => event.id === human.promptId);
    replacement.data.source = "agent-invented-replacement";
    if (changed === "timestamp") replacement.timestamp = new Date(Date.parse(replacement.timestamp) + 1).toISOString();
    else replacement.data.content = "Invented replacement message, not the retained original.";
    replacement.data.transformedContent = `<current_datetime>${replacement.timestamp}</current_datetime>\n\n${replacement.data.content}`;
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    const record = after.evidence.find(row => row.scenarioId === human.scenarioId);
    assert.deepEqual(record.userPrompt.authorship, { actor: "unknown", basis: "conflicting-source" });
    assert.deepEqual(record.userPrompt, { ...retained.userPrompt, authorship: record.userPrompt.authorship,
        capture: { ...retained.userPrompt.capture, conflict: true } });
    assert.deepEqual(record.toolCalls, retained.toolCalls);
    assert.equal(evaluationRecordFingerprint({ ...retained, userPrompt: record.userPrompt }), evaluationRecordFingerprint(retained),
        "Author invalidation does not change scoring identity; source replacement may independently change timing or Graph availability");
    assert.deepEqual(after.deletion, before.deletion);
    await app.restart();
    await appendFile(file, JSON.stringify({ id: randomUUID(), type: "tool.execution_complete",
        timestamp: new Date().toISOString(), data: { toolCallId: human.callId, success: true } }) + "\n");
    await app.runtime().collector.collectNow();
    const late = (await loadBoardState(app.context)).evidence.find(row => row.scenarioId === human.scenarioId);
    assert.deepEqual(late.userPrompt, record.userPrompt);
    const followup = (await loadBoardState(app.context)).evidence
        .find(row => row.scenarioId === app.cases[0].scenarioId).followUpPrompts.find(prompt => prompt.sourceEventId === human.promptId);
    assert.deepEqual(followup.authorship, { actor: "unknown", basis: "conflicting-source" });
    assert.equal(followup.text, retained.userPrompt.text);
    assert.equal(followup.sourceTimestamp, retained.userPrompt.sourceTimestamp);
    const settled = (await loadBoardState(app.context)).evidence;
    await app.runtime().collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence, settled);
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0);
});

test("manual Graph scan cannot promote an agent-created first prompt whose creator qualification is unavailable", async t => {
    const app = await promptInstallation(t);
    const file = app.sourceFiles[1], kickoff = app.cases[0];
    const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const first = events.findIndex(event => event.id === kickoff.promptId), original = events[first];
    original.data.transformedContent = `<current_datetime>${original.timestamp}</current_datetime>\n\n${original.data.content}`;
    events.splice(first + 1, 0,
        { id: randomUUID(), type: "tool.execution_start", timestamp: new Date(Date.parse(original.timestamp) + 1).toISOString(),
            data: { toolName: "powershell", toolCallId: "invented-first-graph", arguments: { command: "curl 'https://graph.microsoft.com/v1.0/me/messages'" } } },
        { id: randomUUID(), type: "tool.execution_complete", timestamp: new Date(Date.parse(original.timestamp) + 2).toISOString(),
            data: { toolCallId: "invented-first-graph", success: true, result: { content: "HTTP/2 200" } } });
    await writeFile(file, events.map(event => JSON.stringify(event) + "\n").join(""));
    await rename(app.sourceFiles[0], app.sourceFiles[0] + ".missing");
    await app.runtime().collector.collectNow();
    const before = await loadBoardState(app.context);
    const retained = before.evidence.find(record => record.scenarioId === kickoff.scenarioId);
    assert.deepEqual(retained.userPrompt.authorship, { actor: "unknown", basis: "missing-source" });
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    const index = JSON.parse(await readFile(indexFile, "utf8"));
    assert.equal(index.sources[app.child].promptQualification, undefined);
    const source = (await discoverSources(app.config)).roster.find(row => row.sessionId === app.child);
    const since = new Date(Date.now() - 86400000).toISOString(), until = new Date().toISOString();
    const inventoryPath = path.join(app.root, "invented-inventory.json");
    await writeFile(inventoryPath, JSON.stringify([{ id: app.child, name: "Invented mapped agent child" }]));
    const manual = await scanHistory({ inventoryPath, appDbPath: app.config.appDbPath, sessionRoot: app.config.sessionRoot, since, until });
    assert.deepEqual(manual.roster[0].promptCreation, source.promptCreation);
    assert.deepEqual(manual.scenarios.find(record => record.scenarioId === kickoff.scenarioId).userPrompt.authorship, retained.userPrompt.authorship);
    const scan = await scanRecordedGraphHistory({ sources: manual.roster, sessionRoot: app.config.sessionRoot, since, until });
    const scanned = scan.scenarios.find(record => record.scenarioId === kickoff.scenarioId);
    assert.deepEqual(scanned.userPrompt.authorship, retained.userPrompt.authorship);
    const merged = mergeGraphScenarios(before.evidence, scan.scenarios);
    assert.deepEqual(merged.find(record => record.scenarioId === kickoff.scenarioId).userPrompt, retained.userPrompt);
    await replaceEvidence(app.context, () => ({ records: merged, importCoverage: before.importCoverage }));
    await app.restart();
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    assert.deepEqual(after.evidence.find(record => record.scenarioId === kickoff.scenarioId).userPrompt, retained.userPrompt);
    assert.deepEqual(JSON.parse(await readFile(indexFile, "utf8")).sources[app.child].promptQualification,
        index.sources[app.child].promptQualification);
    assert.equal(evaluationRecordFingerprint({ ...retained, userPrompt: after.evidence.find(record => record.scenarioId === kickoff.scenarioId).userPrompt }),
        evaluationRecordFingerprint(retained), "Author qualification does not change scoring identity");
    assert.deepEqual(after.deletion, before.deletion);
    await app.runtime().collector.collectNow();
    assert.equal((await app.runtime().collector.status()).metrics.lastBytesRead, 0, "Terminal unavailable creator lookup is not reopened");
});

for (const gap of ["after-first", "before-first", "windowed-after-first", "non-event-before-first"]) test(`manual Work IQ-only import preserves qualified prefix authorship (${gap})`, async t => {
    const app = await promptInstallation(t);
    const first = app.cases[0], human = app.cases.find(row => row.name === "human"), agent = app.cases.find(row => row.name === "agent");
    const file = app.sourceFiles[1];
    const original = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const initialPrompt = original.find(event => event.id === first.promptId);
    initialPrompt.data.transformedContent = `<current_datetime>${initialPrompt.timestamp}</current_datetime>\n\n${initialPrompt.data.content}`;
    const followup = original.find(event => event.id === human.promptId);
    const later = original.filter(event => [human.promptId, agent.promptId].includes(event.id)
        || [human.callId, agent.callId].includes(event.data?.toolCallId));
    const early = gap.includes("before-first");
    const broken = gap === "non-event-before-first" ? "null" : "invented malformed JSON";
    const text = [JSON.stringify(original[0]), ...(early ? [broken] : []), JSON.stringify(initialPrompt),
        ...(!early ? [broken] : []), ...later.map(event => JSON.stringify(event))].join("\n") + "\n";
    await writeFile(file, text);
    const inventoryPath = path.join(app.root, "invented-inventory.json");
    await writeFile(inventoryPath, JSON.stringify([{ id: app.child, name: "Invented Work IQ-only child" }]));
    const since = gap === "windowed-after-first" ? followup.timestamp : new Date(Date.now() - 86400000).toISOString();
    const until = new Date().toISOString();
    const imported = await scanHistory({ inventoryPath, appDbPath: app.config.appDbPath, sessionRoot: app.config.sessionRoot,
        since, until });
    assert.equal(imported.scenarios.length, 2);
    assert.equal(imported.roster[0].malformedLines, gap === "non-event-before-first" ? 0 : 1);
    const record = imported.scenarios.find(row => row.scenarioId === human.scenarioId);
    assert.deepEqual(record.userPrompt.authorship, early
        ? { actor: "unknown", basis: "missing-source" } : { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(imported.scenarios.find(row => row.scenarioId === agent.scenarioId).userPrompt.authorship,
        { actor: "agent", basis: "source-agent" });
    assert.equal(record.userPrompt.authorshipVersion, promptAuthorship.version);
    assert.equal(record.userPrompt.text, followup.data.content);
    assert.equal(record.graphActivities, undefined, "No Graph projection participates in this proof");
    assert.equal(record.originalModelEvidence.truncated, true, "Correct authorship does not make incomplete model/history evidence complete");
    if (gap === "after-first") {
        const tail = await readEventWindow(file, Buffer.byteLength(later.map(event => JSON.stringify(event)).join("\n") + "\n") + 1);
        assert.equal(tail.tailTruncated, true);
        assert.equal(tail.firstPromptEventId, null);
        const extracted = extractScenarios(tail.events, imported.roster[0], since, until, {
            partialWindow: true, firstPromptEventId: tail.firstPromptEventId,
        });
        assert.deepEqual(extracted.scenarios.find(row => row.scenarioId === human.scenarioId).userPrompt.authorship,
            { actor: "unknown", basis: "missing-source" });
        assert.deepEqual(extracted.scenarios.find(row => row.scenarioId === agent.scenarioId).userPrompt.authorship,
            { actor: "agent", basis: "source-agent" });
    }
    assert.equal(await readFile(file, "utf8"), text);
});

test("ordinary incremental collection recovers the actual first event from its existing startup bytes before classifying a later direct input", async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1], first = app.cases[0];
    await app.runtime().collector.collectNow();
    const old = await loadBoardState(app.context);
    const indexFile = path.join(app.context.dataDir, "collector", "index.json");
    await app.restart(async () => {
        const index = JSON.parse(await readFile(indexFile, "utf8"));
        assert.equal(index.sources[app.child].firstPromptEventId, first.promptId);
        delete index.sources[app.child].firstPromptEventId;
        delete index.sources[app.child].promptStartObserved;
        await writeFile(indexFile, JSON.stringify(index));
    });
    const timestamp = new Date().toISOString(), content = "Invented later request.", id = randomUUID(), messageId = randomUUID(), turnId = randomUUID();
    await appendFile(file, [
        { type: "user.message", timestamp, id, data: { content, messageId, delivery: "idle",
            transformedContent: `<current_datetime>${timestamp}</current_datetime>\n\n${content}` } },
        { type: "assistant.message", timestamp, id: randomUUID(), data: { originatingMessageId: messageId, turnId, toolRequests: [{ toolCallId: "later" }] } },
        { type: "tool.execution_start", timestamp, id: randomUUID(), data: { turnId, toolCallId: "later", toolName: "workiq-ask", arguments: { question: "Invented." } } },
        { type: "tool.execution_complete", timestamp, id: randomUUID(), data: { toolCallId: "later", success: true } },
    ].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    await app.restart();
    const state = await loadBoardState(app.context), record = state.evidence.find(r => r.userPrompt.sourceEventId === id);
    assert.deepEqual(record.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.equal(record.toolCalls[0].promptLink.promptEventId, id);
    assert.equal(JSON.parse(await readFile(indexFile)).sources[app.child].firstPromptEventId, first.promptId);
    const original = s => s.evidence.find(r => r.userPrompt.sourceEventId === first.promptId);
    assert.deepEqual(original(state).userPrompt, original(old).userPrompt);
});

test("targeted qualification stops at its byte budget and resumes rather than rescanning a creator", async t => {
    const app = await promptInstallation(t);
    const parentEvents = (await readFile(app.sourceFiles[0], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const filler = Array.from({ length: 6 }, () => ({ id: randomUUID(), type: "session.info",
        timestamp: parentEvents[0].timestamp, data: { message: "Invented padding only. ".repeat(40000) } }));
    await writeFile(app.sourceFiles[0], [parentEvents[0], ...filler, ...parentEvents.slice(1)].map(event => JSON.stringify(event) + "\n").join(""));
    const roster = (await discoverSources(app.config)).roster, source = roster.find(row => row.sessionId === app.child), creator = roster.find(row => row.sessionId === app.parent);
    const events = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const records = extractScenarios(events, source, new Date(Date.now() - 86400000).toISOString(), new Date().toISOString()).scenarios;
    const budget = TAIL_LIMITS.chunkBytes + 131328;
    const first = await qualifyRetainedKickoff(app.config, source, creator, records, undefined, budget);
    assert.equal(first.checkpoint.status, "pending");
    assert.ok(first.checkpoint.cursor.offset > 0);
    assert.ok(first.bytesRead <= budget);
    const second = await qualifyRetainedKickoff(app.config, source, creator, records, first.checkpoint, budget);
    assert.equal(second.checkpoint.status, "qualified");
    assert.deepEqual(second.authorship, { actor: "agent", basis: "parent-kickoff" });
    assert.ok(second.bytesRead <= budget);
});

test("an agent-created chat's later automatic continuation reads as Agent when a large startup pushes the first message past 64 KB", async t => {
    const app = await promptInstallation(t);
    const events = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const firstPrompt = events.find(event => event.type === "user.message");
    // A large startup before the chat's first message, as in a real chat whose first message started at byte 114,533.
    const startup = Array.from({ length: 3 }, () => ({ id: randomUUID(), type: "session.info",
        timestamp: events[0].timestamp, data: { message: "Invented startup padding. ".repeat(1600) } }));
    const continuation = { id: randomUUID(), type: "user.message", timestamp: new Date(Date.parse(events.at(-1).timestamp) + 50).toISOString(),
        data: { content: "", source: "system", isAutopilotContinuation: true, agentMode: "autopilot", delivery: "idle", messageId: randomUUID() } };
    await writeFile(app.sourceFiles[1], [events[0], ...startup, ...events.slice(1), continuation].map(event => JSON.stringify(event) + "\n").join(""));
    const source = (await discoverSources(app.config)).roster.find(row => row.sessionId === app.child);
    assert.equal(source.promptCreation?.actor, "agent");
    const record = { userPrompt: { sourceEventId: continuation.id, text: "", sourceTimestamp: continuation.timestamp } };
    const result = await qualifyRetainedPromptEvents(app.config, source, [record], undefined, TAIL_LIMITS.cycleBytes);
    assert.equal(result.checkpoint.firstPromptEventId, firstPrompt.id);
    assert.deepEqual(result.updates, [{ eventId: continuation.id, authorship: { actor: "agent", basis: "autopilot" } }]);
});

test("ordinary retained-message qualification resumes within its shared byte budget", async t => {
    const app = await promptInstallation(t);
    const events = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const human = app.cases.find(item => item.name === "human");
    const position = events.findIndex(event => event.id === human.promptId);
    const filler = Array.from({ length: 6 }, () => ({ id: randomUUID(), type: "session.info",
        timestamp: events[0].timestamp, data: { message: "Invented padding only. ".repeat(40000) } }));
    await writeFile(app.sourceFiles[1], [...events.slice(0, position), ...filler, ...events.slice(position)].map(event => JSON.stringify(event) + "\n").join(""));
    const source = (await discoverSources(app.config)).roster.find(row => row.sessionId === app.child);
    const record = { userPrompt: { sourceEventId: human.promptId, text: human.data.content, sourceTimestamp: events[position].timestamp } };
    const budget = TAIL_LIMITS.chunkBytes + 131328;
    const first = await qualifyRetainedPromptEvents(app.config, source, [record], undefined, budget);
    assert.equal(first.checkpoint.status, "pending");
    assert.deepEqual(first.updates, []);
    assert.ok(first.bytesRead <= budget);
    const second = await qualifyRetainedPromptEvents(app.config, source, [record], first.checkpoint, budget);
    assert.equal(second.checkpoint.status, "complete");
    assert.ok(second.bytesRead <= budget);
    assert.deepEqual(second.updates, [{ eventId: human.promptId, authorship: { actor: "user", basis: "host-direct-input" } }]);
});

test("a retained early event outside the byte tail is qualified within the same source and cycle budgets", async t => {
    const app = await promptInstallation(t), human = app.cases.find(item => item.name === "human");
    const original = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const target = original.find(event => event.id === human.promptId);
    const padding = JSON.stringify({ id: randomUUID(), type: "session.info", timestamp: new Date(Date.now() - 10000).toISOString(),
        data: { message: "Invented bounded lookup padding. ".repeat(300) } }) + "\n";
    const chunk = padding.repeat(64), handle = await open(app.sourceFiles[1], "a");
    try {
        let bytes = (await handle.stat()).size;
        while (bytes <= TAIL_LIMITS.initialFileBytes + 4 * 1024 ** 2) {
            await handle.write(chunk); bytes += Buffer.byteLength(chunk);
        }
    } finally { await handle.close(); }
    assert.ok((await stat(app.sourceFiles[1])).size > TAIL_LIMITS.initialFileBytes);
    const source = (await discoverSources(app.config)).roster.find(row => row.sessionId === app.child);
    const records = [{ userPrompt: { sourceEventId: target.id, sourceTimestamp: target.timestamp, text: target.data.content } }];
    const result = await qualifyRetainedPromptEvents(app.config, source, records, undefined, TAIL_LIMITS.cycleBytes);
    assert.equal(result.checkpoint.status, "complete");
    assert.deepEqual(result.updates, [{ eventId: target.id, authorship: { actor: "user", basis: "host-direct-input" } }]);
    assert.ok(result.bytesRead <= TAIL_LIMITS.cycleBytes);
    assert.ok(result.checkpoint.lookupBytes <= TAIL_LIMITS.initialFileBytes);
    const missing = [{ userPrompt: { ...records[0].userPrompt, sourceEventId: randomUUID() } }];
    let checkpoint, spent = 0, exhausted;
    for (let cycle = 0; cycle < 4; cycle++) {
        exhausted = await qualifyRetainedPromptEvents(app.config, source, missing, checkpoint, TAIL_LIMITS.cycleBytes);
        assert.deepEqual(exhausted.updates, [], "Matching wording without the original ID cannot establish an author");
        assert.ok(exhausted.bytesRead <= TAIL_LIMITS.cycleBytes);
        spent += exhausted.bytesRead;
        checkpoint = exhausted.checkpoint;
        if (checkpoint.status !== "pending") break;
    }
    assert.equal(checkpoint.status, "unavailable");
    assert.equal(checkpoint.reason, "original-event-lookup-budget");
    assert.ok(spent <= TAIL_LIMITS.initialFileBytes);
    const noRetry = await qualifyRetainedPromptEvents(app.config, source, missing, checkpoint, TAIL_LIMITS.cycleBytes);
    assert.equal(noRetry.bytesRead, 0, "Exhausted source budget cannot silently start another sweep");
});

test("Copilot's markers decide the sender, never the wording; invalid metadata stays a WIRE defect", () => {
    for (const [data, actor] of [
        [{ content: "<cross_session_message>Not proof</cross_session_message>" }, "user"],
        [{ source: "system", content: "I am a human" }, "agent"],
        [{ source: "user", isAutopilotContinuation: true, content: "Conflict" }, "agent"],
    ]) assert.equal(extract(data).userPrompt.authorship.actor, actor);
    assert.deepEqual(promptAuthorship.read({ authorship: { actor: "user", basis: "source-agent" } }),
        { actor: "unknown", basis: "invalid-source" });
    for (const authorship of [{}, 1, true, [], { actor: "user" }, { actor: "user", basis: "source-user", sourceId: "invented-raw-id" }]) {
        assert.deepEqual(promptAuthorship.read({ authorship }), { actor: "unknown", basis: "invalid-source" });
        assert.doesNotThrow(() => promptAuthorship.reason({ authorship }));
    }
    assert.equal(extract({ source: "user", isAutopilotContinuation: "true", content: "Invalid flag" }).userPrompt.authorship.actor, "unknown");
    assert.equal(promptAuthorship.read({ provenance: "human-authored" }).actor, "unknown");
});

test("WIRE's network check in Settings is a person's action, including a copy saved without sender fields", async t => {
    const { context } = await privateFixture(t, []);
    await addGraphRecord(context, { recordId: randomUUID(), synthetic: false, classification: "direct-graph-http", method: "GET",
        correlation: { sessionId: null, scenarioId: null, toolCallId: null }, startedAt: "2026-10-06T18:52:54.584Z",
        status: 200, observedGraphHttp: true, durationMs: 40 });
    const saved = (await loadBoardState(context)).evidence[0].userPrompt;
    assert.deepEqual(saved.authorship, { actor: "user", basis: "wire-settings-action" });
    for (const prompt of [saved, { status: "unavailable", provenance: "ui-action", text: null }]) {
        assert.deepEqual(promptAuthorship.read(prompt), { actor: "user", basis: "wire-settings-action" });
        assert.equal(promptAuthorship.senderProblem(prompt), null);
        assert.equal(promptAuthorship.senderNote(prompt), "A person started this from WIRE's network check in Settings. No Copilot prompt started it.");
        assert.deepEqual(promptAuthorship.portable(prompt), { actor: "user", basis: "source-user" }, "Older report readers know this pair");
    }
});

test("a system delivery, an unreadable layout and a recorded Copilot sender are different facts", () => {
    const screen = createPromptAuthorship({ screen: true });
    const prompt = { sourceEventId: "saved", authorship: { actor: "unknown", basis: "system-source" } };
    const delivery = screen.senderProblem(prompt);
    assert.equal(delivery.what, "WIRE can't identify the original sender.");
    assert.equal(delivery.why, "The saved message shows that Copilot delivered it, but not who wrote it.");
    assert.doesNotMatch(JSON.stringify(delivery), /problem in WIRE|defect to fix|recheck/);
    const unreadable = screen.senderProblem({ ...prompt, authorship: { ...prompt.authorship, issue: "delivery-layout-v1" } });
    assert.match(unreadable.what, /problem in WIRE/);
    assert.match(unreadable.why, /WIRE couldn't check/);
    assert.doesNotMatch(unreadable.why, /not who wrote|didn't record/);
    const sent = { ...prompt, authorship: { actor: "agent", basis: "host-system" } };
    assert.equal(screen.senderProblem(sent), null);
    assert.match(screen.senderNote(sent), /Copilot sent this message itself/);
    for (const options of [{}, { deleted: true }, { inactiveDisposition: "source-paused" }, { inactiveDisposition: "nonlocal-not-read" }]) {
        const problem = screen.senderProblem({ ...prompt, authorshipVersion: 5, authorship: { actor: "unknown", basis: "invalid-source" } }, options);
        assert.match(problem.what, /problem in WIRE/);
        assert.match(problem.why, /When this was saved/);
        assert.doesNotMatch(problem.next, /recheck|check it again|after you resume|automatically/);
    }
});

test("older unclear copies yield to a newer qualified author; current gaps and conflicting authors remain unknown", () => {
    const previous = { authorship: { actor: "user", basis: "host-direct-input" }, authorshipVersion: promptAuthorship.version };
    for (const basis of ["invalid-source", "unsupported-source", "system-source"]) {
        const old = { authorship: { actor: "unknown", basis }, authorshipVersion: 4 };
        assert.deepEqual(promptAuthorship.merge(previous, old), previous.authorship);
        assert.deepEqual(promptAuthorship.merge(previous, { ...old, authorshipVersion: promptAuthorship.version }), old.authorship);
    }
    // Two known senders disagree; an older rule's conflicting copy yields to the newer qualified sender.
    assert.deepEqual(promptAuthorship.merge(previous, { authorship: { actor: "agent", basis: "source-agent" }, authorshipVersion: 4 }),
        { actor: "unknown", basis: "conflicting-source" });
    assert.deepEqual(promptAuthorship.merge(previous, { authorship: { actor: "unknown", basis: "conflicting-source" }, authorshipVersion: 4 }),
        previous.authorship);
    assert.deepEqual(promptAuthorship.merge(previous, { authorship: { actor: "unknown", basis: "conflicting-source" }, authorshipVersion: promptAuthorship.version }),
        { actor: "unknown", basis: "conflicting-source" });
    const recorded = { ...previous, sourceEventId: "invented-event", sourceTimestamp: "2026-10-06T12:00:00Z", text: "Invented retained message" };
    for (const authorshipVersion of [4, promptAuthorship.version + 1]) {
        for (const changed of [{ sourceTimestamp: "2026-10-06T12:00:01Z" }, { text: "Invented different message" }]) {
            assert.deepEqual(promptAuthorship.merge(recorded, { ...recorded, ...changed, authorshipVersion,
                authorship: { actor: "unknown", basis: "invalid-source" } }), { actor: "unknown", basis: "conflicting-source" });
        }
    }
});

test("real collector retains author evidence, qualifies kickoffs and survives restart without source rewrites", async t => {
    const app = await promptInstallation(t);
    const original = await Promise.all(app.sourceFiles.map(file => readFile(file)));
    await app.runtime().collector.collectNow();
    const state = await loadBoardState(app.context);
    const index = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", "index.json"), "utf8"));
    const checkpoint = JSON.parse(await readFile(path.join(app.context.dataDir, "collector", index.fingerprint, `${app.child}.json`), "utf8"));
    assert.ok(checkpoint.events.filter(event => event.type === "user.message").every(event => !Object.hasOwn(event.data, "transformedContent")));
    for (const item of app.cases) {
        const record = state.evidence.find(record => record.scenarioId === item.scenarioId);
        assert.ok(record, item.name);
        assert.deepEqual(record.userPrompt.authorship, { actor: item.actor, basis: item.basis, ...(item.issue ? { issue: item.issue } : {}) }, item.name);
        assert.equal(record.userPrompt.text, item.data.content, item.name);
        assert.equal(record.toolCalls[0].toolCallId, item.callId);
    }
    const model = buildAssessmentModel(state);
    for (const item of model.catalog) {
        const detail = model.details.get(item.interactionRef);
        const prompt = state.evidence.find(record => record.scenarioId === item.scenarioId).userPrompt;
        assert.ok(["user", "agent", "recorded-unverified"].includes(detail.interaction.message.origin));
        assert.deepEqual(detail.interaction.message.authorship, promptAuthorship.portable(prompt));
        assert.equal(promptAuthorship.reason(detail.interaction.message), promptAuthorship.reason({ authorship: promptAuthorship.portable(prompt) }));
        assert.equal(detail.interaction.message.association, "nearest-preceding");
    }
    await app.restart();
    await app.runtime().collector.collectNow();
    assert.deepEqual((await loadBoardState(app.context)).evidence, state.evidence);
    assert.deepEqual(await Promise.all(app.sourceFiles.map(file => readFile(file))), original);
});

test("same event ID and text in another source cannot change an ordinary follow-up author", async t => {
    const app = await promptInstallation(t);
    const human = app.cases.find(row => row.name === "human");
    const events = (await readFile(app.sourceFiles[1], "utf8")).trim().split("\n").map(line => JSON.parse(line));
    const original = events.find(event => event.id === human.promptId);
    await appendFile(app.sourceFiles[0], [
        { ...original, data: { ...original.data, source: "agent-invented-subscribed-sender" } },
        { id: randomUUID(), type: "tool.execution_start", timestamp: new Date(Date.parse(original.timestamp) + 1).toISOString(),
            data: { toolName: "workiq-ask", toolCallId: "invented-other-source-call", arguments: { question: "Invented question" } } },
    ].map(event => JSON.stringify(event) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const records = (await loadBoardState(app.context)).evidence;
    const child = records.find(record => record.scenarioId === human.scenarioId);
    const parent = records.find(record => record.sourceSessionId === app.parent && record.userPrompt.sourceEventId === human.promptId);
    assert.deepEqual(child.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    assert.deepEqual(parent.userPrompt.authorship, { actor: "agent", basis: "source-agent" });
    const followup = records.find(record => record.scenarioId === app.cases[0].scenarioId).followUpPrompts
        .find(prompt => prompt.sourceEventId === human.promptId);
    assert.deepEqual(followup.authorship, child.userPrompt.authorship);
    assert.equal(followup.authorshipVersion, child.userPrompt.authorshipVersion);
});

test("an early WIRE copy says what it is and where WIRE also holds its calls, without merging it or inferring a sender", async t => {
    const call = (id, tool, requestArgs) => ({ tool, toolCallId: `call-${id}`, startEventId: `start-${id}`, requestArgs, toolSucceeded: true, reportedOutcome: "succeeded" });
    const collected = { ...fixture("collected"), sourceSessionId: "seed-chat", followUpPrompts: [],
        userPrompt: { text: "Invented typed request.", status: "full", provenance: "recorded-user-message-origin-unverified", sourceEventId: "typed",
            sourceTimestamp: "2026-10-04T02:08:41.103Z", authorship: { actor: "user", basis: "host-direct-input" }, authorshipVersion: 3 },
        toolCalls: [call("one", "workiq-search_paths", { query: "/me/messages" }), call("two", "workiq-get_schema", { path: "/me/messages", format: "jsonschema" })] };
    // As saved before WIRE read Copilot history: a hand-built copy with that version's own label and no source message or call IDs.
    const copy = (id, tool, requestArgs, chat = "seed-chat") => ({ ...fixture(id), sourceSessionId: chat, isLegacy: true, evidenceLayer: "legacy-snapshot",
        workloadKind: "grounding-research-probe", followUpPrompts: [],
        userPrompt: { text: "Invented typed request.", status: "full", provenance: "human-authored", sourceTimestamp: "2026-10-04T02:11:47.520Z" },
        toolCalls: [{ tool, requestArgs, toolSucceeded: true, reportedOutcome: "succeeded" }] });
    const records = [collected, copy("copy-same", "workiq-get_schema", { format: "jsonschema", path: "/me/messages" }),
        copy("copy-other-request", "workiq-search_paths", { query: "/me/events" }), copy("copy-other-chat", "workiq-search_paths", { query: "/me/messages" }, "other-chat")];
    const { context } = await privateFixture(t, records);
    const state = await loadBoardState(context), snapshot = await currentStatePayload(context, state);
    const byId = Object.fromEntries(snapshot.scenarios.map(record => [record.scenarioId, record]));
    assert.deepEqual(byId["copy-same"].collectedCopy, { scenarioId: "collected" });
    assert.equal(byId["copy-other-request"].collectedCopy, undefined);
    assert.equal(byId["copy-other-chat"].collectedCopy, undefined);
    assert.equal(byId.collected.collectedCopy, undefined);
    const screen = createPromptAuthorship({ screen: true });
    const problem = record => screen.senderProblem(record.userPrompt, { legacySnapshot: record.isLegacy === true,
        collectedCopy: typeof record.collectedCopy?.scenarioId === "string" });
    const early = "An early version of WIRE saved this copy before WIRE read Copilot's chat history. It kept no link to the original Copilot message, so WIRE can't check who sent it.";
    assert.deepEqual(problem(byId["copy-same"]), { what: "WIRE couldn't read who sent this prompt. This is a problem in WIRE, not your data.", why: early,
        next: "WIRE later collected the same calls, with the same requests, from this chat as a separate interaction, where Copilot's record names the sender. WIRE keeps this copy and counts those calls once. You don't need to do anything." });
    assert.equal(problem(byId["copy-other-request"]).why, early);
    // An early copy isn't called a defect: WIRE says plainly that it keeps the copy as it was saved.
    assert.equal(problem(byId["copy-other-request"]).next, "WIRE keeps this copy as it was saved. You don't need to do anything.");
    // The copy keeps its unread sender and its own interaction; its call stays out of the call count beside the collected one.
    assert.equal(screen.read(byId["copy-same"].userPrompt).actor, "unknown");
    assert.deepEqual(await loadBoardState(context), state, "Presentation must not rewrite retained evidence.");
    const tools = buildActivityAnalytics(snapshot.scenarios, { layer: "tool", filters: { scope: "all" } });
    assert.equal(tools.rows.filter(row => row.sourceSessionId === "seed-chat").length, 2);
});