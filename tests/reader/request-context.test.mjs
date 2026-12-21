import test from "node:test";
import assert from "node:assert/strict";
import { createRequestContext } from "../../web/request-context.mjs";
import { createPromptAuthorship } from "../../lib/prompt-authorship.mjs";
import { retainedContextFixture } from "./request-context-fixture.mjs";

test("source-derived adjacency exposes changed requests without claiming a task or complete chat", () => {
    const { records } = retainedContextFixture(), before = structuredClone(records), reader = createRequestContext();
    assert.equal(records[0].followUpPrompts.length, 1);
    assert.match(records[0].followUpPrompts[0].association, /inferred, not confirmed/);
    assert.equal(records[1].responseTiming.respondedAt, "2026-09-30T12:00:07Z");
    assert.equal(records[1].toolCalls[0].toolSucceeded, true);
    const context = reader.select(records, records[0].scenarioId);
    assert.deepEqual(context.groups.map(group => group.scenario.scenarioId), records.slice(0, 2).map(record => record.scenarioId));
    assert.deepEqual(context.messages.map(message => message.source.sourceEventId), ["five", "three"],
        "A neighboring group's follow-ups do not extend the one-hop boundary");
    assert.match(context.boundary, /at most one linked group/);
    assert.deepEqual(records, before, "Selection does not mutate source or historical verdicts");
    const fromReply = reader.select(records, records[1].scenarioId);
    assert.deepEqual(fromReply.groups.map(group => group.relation), ["preceding", "selected", "following"]);
    assert.equal(fromReply.groups.some(group => group.scenario.scenarioId === records[3].scenarioId), false);
});

test("missing, ambiguous, cross-chat and conflicting links do not silently widen context", () => {
    const { records } = retainedContextFixture(), reader = createRequestContext();
    const anchor = records[0], next = records[1];
    for (const neighbor of [
        { ...next, sourceSessionId: "different-chat" },
        { ...next, userPrompt: { ...next.userPrompt, sourceEventId: "different-message" } },
    ]) assert.equal(reader.select([anchor, neighbor], anchor.scenarioId).groups.length, 1);
    for (const timestamp of [undefined, "not-a-date", "2026-09-30T11:00:00Z"]) {
        const context = reader.select([anchor, { ...next, userPrompt: { ...next.userPrompt, sourceTimestamp: timestamp } }], anchor.scenarioId);
        assert.equal(context.groups.length, 1);
        assert.match(context.gaps[0], /missing or conflicting chronology/);
    }
    const ambiguous = reader.select([anchor, next, { ...next, scenarioId: "ambiguous-copy" }], anchor.scenarioId);
    assert.equal(ambiguous.groups.length, 1);
    assert.match(ambiguous.gaps[0], /Multiple retained groups/);
    assert.equal(reader.select(records, "missing").groups.length, 0);
    const sameInstant = { ...anchor, userPrompt: { ...anchor.userPrompt, sourceTimestamp: next.userPrompt.sourceTimestamp } };
    assert.equal(reader.select([sameInstant, next], sameInstant.scenarioId).groups.length, 2,
        "A recorded following-message link can establish adjacency when timestamps tie");
});

test("selection preserves exact text states and authorship; unknown timestamps are not invented", () => {
    const { records } = retainedContextFixture(), reader = createRequestContext();
    records[0].userPrompt = { ...records[0].userPrompt, status: "partial", text: "  Exact\r\nfragment  ",
        authorship: { actor: "agent", basis: "source-agent" } };
    records[0].followUpPrompts.push({ status: "unavailable", sourceEventId: "missing", authorship: { actor: "unknown", basis: "missing-source" } });
    const context = reader.select([records[0]], records[0].scenarioId);
    assert.equal(context.messages[0].source, records[0].userPrompt);
    assert.deepEqual(context.messages[0].source.authorship, { actor: "agent", basis: "source-agent" });
    assert.equal(context.messages.at(-1).source.status, "unavailable");
    assert.equal(context.messages.at(-1).key, `followup:${records[0].scenarioId}:missing`);
    assert.equal(reader.compare({ at: undefined }, { at: undefined }), 0);
    assert.ok(reader.compare({ at: undefined }, { at: records[0].capturedAt }) > 0);
});

test("the reader preserves the supplied later sender and relation when the same message has its own older group", () => {
    const { records: [anchor, neighbor] } = retainedContextFixture();
    const reader = createRequestContext(), authorship = createPromptAuthorship({ screen: true });
    const copy = anchor.followUpPrompts[0];
    copy.requestRelation = "next-message";
    delete neighbor.userPrompt.authorship;
    delete neighbor.userPrompt.authorshipVersion;
    const before = structuredClone([anchor, neighbor]);
    const linked = reader.select([anchor, neighbor], anchor.scenarioId, { authorship, hidden: new Set() });
    assert.deepEqual(linked.messages.map(m => m.source.sourceEventId), ["five", "three"]);
    assert.deepEqual(linked.messages[1].source.authorship, copy.authorship);
    assert.equal(linked.messages[1].source.requestRelation, "next-message");
    assert.equal(reader.select([anchor, neighbor], anchor.scenarioId).messages[1].source.authorship, undefined,
        "report and search selection still use the saved original");
    assert.deepEqual([anchor, neighbor], before);
});

test("only one visible exact copy can identify a legacy later message, without borrowing the copy's relationship", () => {
    const { records: [anchor, neighbor, other] } = retainedContextFixture();
    const reader = createRequestContext(), authorship = createPromptAuthorship({ screen: true });
    const [message] = anchor.followUpPrompts;
    delete message.authorship;
    delete message.authorshipVersion;
    message.requestRelation = "next-message";
    const donor = { ...other, followUpPrompts: [{ ...message, requestRelation: "same-request",
        authorship: { actor: "agent", basis: "source-agent" } }] };
    const select = (records, hidden = []) => reader.select([anchor, ...records], anchor.scenarioId, { authorship, hidden: new Set(hidden) });
    const later = (...args) => select(...args).messages.find(m => m.source.sourceEventId === message.sourceEventId)?.source;
    assert.equal(later([neighbor]).authorship.actor, "user");
    assert.deepEqual(later([donor]), { ...message, authorship: donor.followUpPrompts[0].authorship });
    assert.equal(select([donor]).groups.length, 1, "the other interaction isn't pulled into the reader");
    assert.equal(later([neighbor], [neighbor.scenarioId]), undefined, "hiding the neighboring original also hides its copy");
    assert.equal(later([donor], [donor.scenarioId])?.authorship, undefined);
    for (const suspect of [[], [{ ...donor, sourceSessionId: "other-chat" }], [{ ...donor, sourceOrigin: "cli-wsl" }],
        [donor, { ...donor, scenarioId: "duplicate" }], [donor, neighbor], [neighbor, { ...neighbor, scenarioId: "ambiguous" }],
        ...[{ text: "changed" }, { sourceTimestamp: "2026-09-30T12:00:06Z" }, { status: "partial" },
            { capture: { conflict: true } }, { authorship: { actor: "unknown", basis: "conflicting-source" } }]
            .map(change => [{ ...donor, followUpPrompts: [{ ...donor.followUpPrompts[0], ...change }] }])]) {
        assert.equal(later(suspect)?.authorship, undefined);
    }
    const different = { ...neighbor, userPrompt: { ...neighbor.userPrompt, text: "Other retained text." } };
    assert.deepEqual(later([different]), message, "same ID and time do not override a content conflict");
    assert.equal(select([different]).groups.length, 1);
    anchor.followUpPrompts.push({ ...message, text: "A conflicting local copy." });
    assert.equal(later([neighbor]).authorship, undefined, "a repeated identity in the selected record is ambiguous too");
    anchor.followUpPrompts.pop();
    assert.equal(message.authorship, undefined);
    message.authorship = { actor: "agent", basis: "source-agent" };
    const conflict = select([neighbor]);
    assert.deepEqual(conflict.messages[1].source.authorship, message.authorship, "the original cannot override a supplied sender on the later message");
    assert.equal(conflict.messages[1].source.requestRelation, "next-message");
    assert.match(conflict.gaps.join(" "), /sender details disagree/);
    assert.deepEqual(neighbor.userPrompt.authorship, { actor: "user", basis: "source-user" });
});
