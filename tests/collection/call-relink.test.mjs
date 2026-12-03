import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { promptInstallation, directMessageReference } from "../analyze/prompt-authorship-fixture.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createExportController } from "../../lib/export.mjs";
import { promptAuthorship, promptRecord } from "../../lib/prompt-authorship.mjs";
import { unavailablePrompt } from "../../lib/prompt-linkage.mjs";
import { applyCallRelinks, mergeSamePromptGroups, relinkProofs, relinkTargets } from "../../lib/call-relink.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";

// Invented history: calls an older WIRE saved without their originating prompt, or under skill instructions it saved as the prompt.
test("saved calls move once to the prompt Copilot's recorded links name, through restart, without changing frozen reports", { timeout: 90000 }, async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1], child = app.child;
    await app.runtime().collector.collectNow();
    let clock = Math.max(...(await readFile(file, "utf8")).trim().split("\n").map(line => Date.parse(JSON.parse(line).timestamp)));
    const event = (type, data, agentId) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), ...(agentId ? { agentId } : {}), data });
    const prompt = (content, extra = {}) => {
        const e = event("user.message", { content, messageId: randomUUID(), delivery: "idle", ...extra });
        e.data.transformedContent = `<current_datetime>${e.timestamp}</current_datetime>\n\n${content}${directMessageReference()}`;
        return e;
    };
    const workiq = (agentId, turnId, origin, extra = {}) => {
        const toolCallId = randomUUID();
        return { toolCallId, events: [
            ...(origin ? [event("assistant.message", { originatingMessageId: origin, turnId, toolRequests: [{ toolCallId }], ...extra }, agentId)] : []),
            event("tool.execution_start", { toolName: "workiq-ask", mcpServerName: "workiq", mcpToolName: "ask", toolCallId, turnId, arguments: { question: "Invented." } }, agentId),
            event("tool.execution_complete", { toolCallId, success: true }, agentId)] };
    };
    const spawn = (human, agentId) => {
        const task = randomUUID(), rootTurn = randomUUID(), subTurn = randomUUID();
        return { task, subTurn, events: [event("assistant.message", { originatingMessageId: human.data.messageId, turnId: rootTurn, toolRequests: [{ toolCallId: task }] }),
            event("subagent.started", { toolCallId: task, agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented." }),
            event("assistant.turn_start", { turnId: subTurn, parentToolCallId: task }, agentId)] };
    };
    // A: a request with its own call and a sub-agent's call. B: a request whose only call a sub-agent made.
    const humanA = prompt("Invented request with its own call and a sub-agent."), ownA = workiq(undefined, randomUUID(), humanA.data.messageId);
    const spawnA = spawn(humanA, "explore-a"), delegatedA = workiq("explore-a", spawnA.subTurn, randomUUID());
    const humanB = prompt("Invented request a sub-agent answers alone."), spawnB = spawn(humanB, "explore-b");
    const delegatedB = workiq("explore-b", spawnB.subTurn, randomUUID());
    // C: a reply naming a message that isn't recorded, which must stay unlinked. D: skill instructions inside a run whose reply names them.
    const plain = workiq(undefined, randomUUID(), randomUUID());
    const run = randomUUID(), humanD = prompt("Invented request that loads a skill.", { interactionId: run });
    const skill = event("user.message", { content: "Invented skill instructions.", messageId: randomUUID(), source: "skill-invented", interactionId: run });
    const skillTurn = randomUUID(), viaSkill = workiq(undefined, skillTurn, skill.data.messageId, { interactionId: run });
    await appendFile(file, [humanA, ...ownA.events, ...spawnA.events, ...delegatedA.events, humanB, ...spawnB.events, ...delegatedB.events,
        ...plain.events, humanD, skill, ...viaSkill.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const owner = (state, call) => state.evidence.filter(r => r.toolCalls.some(c => c.toolCallId === call.toolCallId));
    const current = await loadBoardState(app.context);
    for (const [call, human] of [[delegatedA, humanA], [delegatedB, humanB], [viaSkill, humanD]]) {
        assert.equal(owner(current, call)[0].userPrompt.sourceEventId, human.id, "Current collection links new calls by their recorded chain");
    }

    // Rewrite the saved store into the shape an older WIRE left: two unlinked groups and one group anchored on the skill.
    const strip = ({ delegation: _d, promptLink: _l, ...call }) => ({ ...call, order: 1 });
    const unlinkedCopy = (template, call) => {
        const { originalModelEvidence: _m, responseTiming: _r, usageCalls: _u, usageProgress: _p, usageGap: _g, ...base } = template;
        const saved = owner(current, call)[0].toolCalls.find(c => c.toolCallId === call.toolCallId);
        return { ...base, scenarioId: `history-${child}-${saved.startEventId}`, userPrompt: unavailablePrompt("unlinked"),
            promptAssociationEvidence: { version: 1, method: "unavailable" }, followUpPrompts: [], toolCalls: [strip(saved)] };
    };
    const ownerA = owner(current, ownA)[0];
    const old = [unlinkedCopy(ownerA, delegatedA), unlinkedCopy(ownerA, delegatedB)];
    const skillPrompt = { ...promptRecord(skill), authorship: { actor: "agent", basis: "host-skill" }, authorshipVersion: promptAuthorship.version };
    const savedSkillCall = owner(current, viaSkill)[0].toolCalls.find(c => c.toolCallId === viaSkill.toolCallId);
    old.push({ ...old[0], scenarioId: `history-${child}-${skill.id}`, userPrompt: skillPrompt,
        promptAssociationEvidence: { version: 1, method: "recorded-order" }, toolCalls: [strip(savedSkillCall)] });
    const movedIds = new Set([delegatedA, delegatedB, viaSkill].map(call => call.toolCallId));
    await replaceEvidence(app.context, () => ({ importCoverage: current.importCoverage, records: [...current.evidence
        .filter(r => !(r.sourceSessionId === child && [humanB.id, humanD.id].includes(r.userPrompt?.sourceEventId)))
        .map(r => ({ ...r, toolCalls: r.toolCalls.filter(c => !movedIds.has(c.toolCallId)).map((c, i) => ({ ...c, order: i + 1 })) })), ...old] }));
    const before = await loadBoardState(app.context);
    assert.equal(relinkTargets(before.evidence, child).length, 4, "Three old groups plus the call with no recorded link");

    // A report frozen before the move keeps its exact bytes.
    const exports = createExportController(app.context);
    const preview = await exports.preview("invented-relink", undefined, { promptMode: "original", formats: ["html", "json", "markdown"] },
        { kind: "selected", scenarioIds: [ownerA.scenarioId, old[0].scenarioId], revision: before.revision });
    await exports.review("invented-relink", preview.previewId, true);
    const saved = await exports.confirm("invented-relink", preview.previewId, true);
    const frozen = await Promise.all(Object.values(saved.bundle.files).map(path => readFile(path)));

    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    const only = call => { const rows = owner(after, call); assert.equal(rows.length, 1, "Each call lives in exactly one interaction"); return rows[0]; };
    const a = only(delegatedA);
    assert.equal(a.scenarioId, ownerA.scenarioId);
    assert.deepEqual(a.toolCalls.map(c => c.toolCallId), [ownA.toolCallId, delegatedA.toolCallId]);
    assert.equal(a.toolCalls[1].delegation.taskCallId, spawnA.task);
    assert.equal(a.promptAssociationEvidence.method, "delegated-task");
    const b = only(delegatedB);
    assert.equal(b.scenarioId, `history-${child}-${humanB.id}`);
    assert.deepEqual(b.userPrompt.authorship, { actor: "user", basis: "host-direct-input" });
    const d = only(viaSkill);
    assert.equal(d.userPrompt.sourceEventId, humanD.id);
    assert.equal(d.toolCalls[0].promptLink.promptEventId, humanD.id, "The run's reply links the call; the skill instructions aren't its prompt");
    assert.equal(only(plain).userPrompt.capture.reason, "unlinked", "No recorded link, no move");
    for (const record of old) assert.ok(!after.evidence.some(r => r.scenarioId === record.scenarioId), "Emptied old groups are gone");
    const savedFacts = call => { const { delegation: _d, promptLink: _l, order: _o, ...facts } = call; return facts; };
    for (const call of [delegatedA, delegatedB, viaSkill]) {
        const prior = before.evidence.flatMap(r => r.toolCalls).find(c => c.toolCallId === call.toolCallId);
        assert.deepEqual(savedFacts(only(call).toolCalls.find(c => c.toolCallId === call.toolCallId)), savedFacts(prior), "Saved call facts are unchanged");
    }
    const callIds = state => state.evidence.flatMap(r => r.toolCalls.map(c => c.toolCallId)).sort();
    assert.deepEqual(callIds(after), callIds(before), "The move changes interactions, not the call total");
    const interactions = state => new Set(state.evidence.filter(r => r.sourceSessionId === child).map(r => promptAuthorship.interactionIdentity(r))).size;
    assert.equal(interactions(after), interactions(before) - 1, "The group whose prompt was already saved joins it and is counted once");
    assert.deepEqual(await Promise.all(Object.values(saved.bundle.files).map(path => readFile(path))), frozen);

    // Idempotent: restart, a later read of the same context and new activity leave the moved calls where they are.
    await app.restart();
    await app.runtime().collector.collectNow();
    const later = prompt("Invented later request."), laterCall = workiq(undefined, randomUUID(), later.data.messageId);
    await appendFile(file, [later, ...laterCall.events].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const settled = await loadBoardState(app.context);
    for (const call of [delegatedA, delegatedB, viaSkill, plain]) {
        // The token reading can still add its own status to a new interaction; ownership, prompt, link and call facts can't change.
        const placed = state => owner(state, call).map(r => [r.scenarioId, r.userPrompt, r.promptAssociationEvidence, r.toolCalls]);
        assert.deepEqual(placed(settled), placed(after));
    }
    assert.deepEqual(applyCallRelinks(settled.evidence, child, relinkProofs(relinkTargets(settled.evidence, child), [])).records, settled.evidence);
});


// A chat larger than one cycle's read bound, with a sub-agent's call saved in the older unlinked shape and its read left pending.
async function pendingLongChat(t) {
    const app = await promptInstallation(t), file = app.sourceFiles[1], child = app.child;
    await app.runtime().collector.collectNow();
    let clock = Math.max(...(await readFile(file, "utf8")).trim().split("\n").map(line => Date.parse(JSON.parse(line).timestamp)));
    const event = (type, data, agentId) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), ...(agentId ? { agentId } : {}), data });
    const human = event("user.message", { content: "INVENTED_LONG_CHAT_PROMPT for a sub-agent.", messageId: randomUUID(), delivery: "idle" });
    human.data.transformedContent = `<current_datetime>${human.timestamp}</current_datetime>\n\n${human.data.content}${directMessageReference()}`;
    const task = randomUUID(), rootTurn = randomUUID(), subTurn = randomUUID(), toolCallId = randomUUID();
    const chain = [human, event("assistant.message", { originatingMessageId: human.data.messageId, turnId: rootTurn, content: "INVENTED_REPLY_TEXT", toolRequests: [{ toolCallId: task }] }),
        event("subagent.started", { toolCallId: task, agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented." }),
        event("assistant.turn_start", { turnId: subTurn, parentToolCallId: task }, "explore-long"),
        event("assistant.message", { originatingMessageId: randomUUID(), turnId: subTurn, toolRequests: [{ toolCallId }] }, "explore-long"),
        event("tool.execution_start", { toolName: "workiq-ask", mcpServerName: "workiq", mcpToolName: "ask", toolCallId, turnId: subTurn, arguments: { question: "INVENTED_ARGUMENT" } }, "explore-long"),
        event("tool.execution_complete", { toolCallId, success: true }, "explore-long")];
    // Filler WIRE doesn't keep, so the chat passes 32 MB while its chain sits in the first page.
    const filler = Array.from({ length: 40 }, () => event("session.info", { message: "x".repeat(950000) }));
    await appendFile(file, [...chain, ...filler].map(e => JSON.stringify(e) + "\n").join(""));
    // Let ordinary collection finish the whole file first, so later cycles have nothing new to read.
    const size = (await readFile(file)).length, indexFile = path.join(app.context.dataDir, "collector", "index.json");
    for (let n = 0; n < 30 && JSON.parse(await readFile(indexFile, "utf8")).sources[child]?.cursor?.offset !== size; n++) await app.runtime().collector.collectNow();
    assert.ok(size > 32 * 1024 ** 2, "The invented chat is larger than one cycle's read bound");
    const owner = state => state.evidence.find(r => r.toolCalls.some(c => c.toolCallId === toolCallId));
    const current = await loadBoardState(app.context), linked = owner(current);
    assert.equal(linked.userPrompt.sourceEventId, human.id);
    // Before: the shape an older WIRE saved, with the call in its own group and no prompt, and no group for the prompt.
    const { delegation: _d, ...call } = linked.toolCalls.find(c => c.toolCallId === toolCallId);
    const { originalModelEvidence: _m, responseTiming: _r, usageCalls: _u, usageProgress: _p, usageGap: _g, ...base } = linked;
    const unlinked = { ...base, scenarioId: `history-${child}-${call.startEventId}`, userPrompt: unavailablePrompt("unlinked"),
        promptAssociationEvidence: { version: 1, method: "unavailable" }, followUpPrompts: [], toolCalls: [{ ...call, order: 1 }] };
    await replaceEvidence(app.context, () => ({ importCoverage: current.importCoverage,
        records: [...current.evidence.filter(r => r.scenarioId !== linked.scenarioId), unlinked] }));
    const relinkState = async () => JSON.parse(await readFile(indexFile, "utf8")).sources[child].callRelink;
    const pageDir = path.join(app.context.dataDir, "collector", "call-relink");
    const pages = async () => (await readdir(pageDir).catch(() => [])).map(name => path.join(pageDir, name));
    await app.runtime().collector.collectNow();
    assert.equal((await relinkState()).status, "pending", "One cycle's bound stops the read partway");
    assert.equal((await pages()).length, 1);
    assert.equal(owner(await loadBoardState(app.context)).scenarioId, unlinked.scenarioId, "Nothing moves before the whole history is read");
    return { app, human, task, toolCallId, unlinked, owner, relinkState, pages };
}

test("a chat larger than one cycle's bound is read in text-free pages across cycles before its saved call moves", { timeout: 240000 }, async t => {
    const { app, human, task, toolCallId, unlinked, owner, relinkState, pages } = await pendingLongChat(t);
    const kept = await readFile((await pages())[0], "utf8");
    assert.doesNotMatch(kept, /INVENTED_LONG_CHAT_PROMPT|INVENTED_REPLY_TEXT|INVENTED_ARGUMENT|"content"/, "Pages keep link IDs, never prompt, reply or argument text");
    for (let n = 0; n < 4 && (await relinkState()).status === "pending"; n++) await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context), moved = owner(after);
    assert.equal((await relinkState()).status, "complete");
    assert.deepEqual(await pages(), [], "The pages are removed once the read completes");
    assert.equal(moved.userPrompt.sourceEventId, human.id);
    assert.equal(moved.userPrompt.text, human.data.content, "The new interaction's prompt text comes from rereading its own page");
    assert.equal(moved.toolCalls.find(c => c.toolCallId === toolCallId).delegation.taskCallId, task);
    assert.ok(!after.evidence.some(r => r.scenarioId === unlinked.scenarioId));
    await app.restart();
    await app.runtime().collector.collectNow();
    const settled = await loadBoardState(app.context);
    assert.deepEqual([owner(settled).scenarioId, owner(settled).userPrompt, owner(settled).toolCalls], [moved.scenarioId, moved.userPrompt, moved.toolCalls]);
    assert.deepEqual(await pages(), []);
});

test("deleting activity removes a paused relink read, and a chat with nothing left to move drops its pages", { timeout: 240000 }, async t => {
    const first = await pendingLongChat(t);
    const deletion = createDeletionController(first.app.context);
    const preview = await deletion.preview("invented-owner", { scope: "all" });
    assert.equal((await deletion.confirm("invented-owner", { operationId: preview.operationId, confirmed: true })).phase, "complete");
    assert.deepEqual(await first.pages(), [], "Activity deletion removes the paused read with the rest of the chat's activity");

    const second = await pendingLongChat(t);
    const state = await loadBoardState(second.app.context);
    await replaceEvidence(second.app.context, () => ({ importCoverage: state.importCoverage,
        records: state.evidence.filter(r => r.scenarioId !== second.unlinked.scenarioId) }));
    await second.app.runtime().collector.collectNow();
    assert.deepEqual(await second.pages(), [], "No saved call left to move, so the paused read is dropped");
});
// The live shape after an older collection linked each unlinked group to the prompt in place: one interaction, several cards.
test("saved groups that already name the same prompt fold into one card; an unproven call stays put", { timeout: 90000 }, async t => {
    const app = await promptInstallation(t), file = app.sourceFiles[1], child = app.child;
    await app.runtime().collector.collectNow();
    let clock = Math.max(...(await readFile(file, "utf8")).trim().split("\n").map(line => Date.parse(JSON.parse(line).timestamp)));
    const event = (type, data, agentId) => ({ type, id: randomUUID(), timestamp: new Date(++clock).toISOString(), ...(agentId ? { agentId } : {}), data });
    const human = event("user.message", { content: "Invented request three sub-agent calls answer.", messageId: randomUUID(), delivery: "idle" });
    human.data.transformedContent = `<current_datetime>${human.timestamp}</current_datetime>\n\n${human.data.content}${directMessageReference()}`;
    const task = randomUUID(), subTurn = randomUUID(), callIds = [randomUUID(), randomUUID(), randomUUID()];
    await appendFile(file, [human, event("assistant.message", { originatingMessageId: human.data.messageId, turnId: randomUUID(), toolRequests: [{ toolCallId: task }] }),
        event("subagent.started", { toolCallId: task, agentName: "explore", agentDisplayName: "Explore", agentDescription: "Invented." }),
        event("assistant.turn_start", { turnId: subTurn, parentToolCallId: task }, "explore-fold"),
        ...callIds.flatMap(toolCallId => [event("assistant.message", { originatingMessageId: randomUUID(), turnId: subTurn, toolRequests: [{ toolCallId }] }, "explore-fold"),
            event("tool.execution_start", { toolName: "workiq-ask", mcpServerName: "workiq", mcpToolName: "ask", toolCallId, turnId: subTurn, arguments: { question: "Invented." } }, "explore-fold"),
            event("tool.execution_complete", { toolCallId, success: true }, "explore-fold")])].map(e => JSON.stringify(e) + "\n").join(""));
    await app.runtime().collector.collectNow();
    const current = await loadBoardState(app.context), whole = current.evidence.find(r => r.userPrompt?.sourceEventId === human.id);
    assert.equal(whole.toolCalls.length, 3);
    // Split it into one saved group per call, each already naming the prompt; the third call's link is withdrawn, so it stays apart.
    const split = whole.toolCalls.map((call, index) => ({ ...whole, scenarioId: `history-${child}-${call.startEventId}`,
        toolCalls: [{ ...(index === 2 ? (({ delegation: _d, ...rest }) => rest)(call) : call), order: 1 }] }));
    await replaceEvidence(app.context, () => ({ importCoverage: current.importCoverage,
        records: [...current.evidence.filter(r => r.scenarioId !== whole.scenarioId), ...split] }));
    const before = await loadBoardState(app.context);
    const cards = state => state.evidence.filter(r => r.userPrompt?.sourceEventId === human.id);
    assert.equal(cards(before).length, 3);
    await app.runtime().collector.collectNow();
    const after = await loadBoardState(app.context);
    const grouped = cards(after).map(r => r.toolCalls.map(c => c.toolCallId).sort());
    assert.deepEqual(grouped.map(calls => calls.length).sort(), [1, 2], "The two linked calls share one card; the unproven one isn't folded");
    assert.deepEqual(grouped.flat().sort(), callIds.toSorted());
    assert.equal(new Set(cards(after).map(r => promptAuthorship.interactionIdentity(r))).size, 1, "Still one interaction");
    await app.restart();
    await app.runtime().collector.collectNow();
    assert.deepEqual(cards(await loadBoardState(app.context)).map(r => [r.scenarioId, r.toolCalls]), cards(after).map(r => [r.scenarioId, r.toolCalls]));
});
test("a group with a saved token count is never folded away, even when this cycle's copy has withdrawn the count", () => {
    const sid = "invented-chat", prompt = { text: "Invented request.", status: "full", sourceEventId: "invented-prompt",
        sourceTimestamp: "2026-10-01T12:00:00.000Z", authorship: { actor: "user", basis: "host-direct-input" } };
    const call = id => ({ toolCallId: id, startEventId: `${id}-start`, order: 1, promptLink: { version: 1, promptEventId: prompt.sourceEventId, requestEventId: `${id}-request` } });
    const group = (scenarioId, id, extra = {}) => ({ scenarioId, sourceSessionId: sid, workloadKind: "recorded-history", sample: false,
        userPrompt: prompt, promptAssociationEvidence: { version: 1, method: "explicit-message" }, toolCalls: [call(id)], ...extra });
    const canonical = group(`history-${sid}-${prompt.sourceEventId}`, "a"), sibling = group("invented-sibling", "c");
    const saved = group("invented-counted-copy", "b", { usageCalls: [{ receiptId: "r1", apiCallId: "x1" }, { receiptId: "r2", apiCallId: "x2" }] });
    // The cycle's working copy can drop the count for display after new activity; the stored group still has it.
    const working = [canonical, { ...saved, usageCalls: null, usageGap: "chat-log-exchange-changed" }, sibling];
    const unguarded = mergeSamePromptGroups(working, sid);
    assert.ok(unguarded.retired.has(saved.scenarioId), "Judged on the working copy alone, the counted group would be folded away");
    const { records, retired } = mergeSamePromptGroups(working, sid, new Set([saved.scenarioId]));
    assert.ok(!retired.has(saved.scenarioId), "A stored saved count keeps its group");
    assert.deepEqual(records.find(r => r.scenarioId === saved.scenarioId).toolCalls.map(c => c.toolCallId), ["b"]);
    assert.deepEqual([...retired], [sibling.scenarioId], "Other proven copies still fold");
    assert.deepEqual(records.find(r => r.scenarioId === canonical.scenarioId).toolCalls.map(c => c.toolCallId), ["a", "c"]);
    assert.ok(!relinkTargets([{ ...saved, userPrompt: unavailablePrompt("unlinked"), usageCalls: null }], sid, new Set([saved.scenarioId])).length,
        "The relink never moves calls out of a group with a stored count either");
});