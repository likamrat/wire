import test from "node:test";
import assert from "node:assert/strict";
import { promptAuthorship } from "../../lib/prompt-authorship.mjs";
import { retainedPromptSize, promptSizeMembers, promptSizeStats } from "../../lib/prompt-size.mjs";
import { createTextAccess } from "../../web/text-access.mjs";
import { projectPrompts } from "../../lib/prompt-projection.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { createExportController } from "../../lib/export.mjs";
import { createCorpusSources } from "../../lib/search-corpus-sources.mjs";
import { inventedSource } from "../search/search-corpus-fixture.mjs";
import { indexSearchText, rankTextSearch } from "../../lib/search-text.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { extractReportFile } from "../../lib/search-corpus-report-content.mjs";

const automatic = {
    text: "", status: "full", authorship: { actor: "unknown", basis: "conflicting-source" },
    capture: { version: 1, kind: "automatic-continuation", original: "empty", hostContext: "not-collected", reason: null },
};

test("original prompt size preserves Unicode, whitespace and the difference between zero and missing", () => {
    const label = (text, status = "full", extra = {}) => retainedPromptSize({ text, status, ...extra }).label;
    assert.equal(label("Résumé ✅ for Zoë — 東京 👍🏽"), "24 characters (41 bytes)");
    assert.equal(label("a".repeat(9198)), "9,198 characters (9.2 kB)");
    const message = { capture: { ...automatic.capture, kind: "message" } };
    assert.equal(label(" \n ", "full", message), "3 characters (3 bytes)");
    assert.equal(label("", "full", message), "0 characters (empty message)");
    assert.equal(label("👍🏽", "partial"), "At least 2 characters");
    assert.equal(label("", "full"), "Not measured");
    assert.equal(label("excluded", "unavailable"), "Not measured");
    assert.equal(retainedPromptSize(automatic).label, "No new message");
});

test("daily and frozen prompt statistics count each original once and exclude incomplete sizes", () => {
    const record = (id, text, status = "full") => ({ scenarioId:id, sourceSessionId:"sample", userPrompt:{sourceEventId:id,text,status} });
    const a=record("a","東京"), b=record("b","smaller");
    const rows=[a, {...a,scenarioId:"a-copy"}, b, record("partial","longer than either","partial"), record("missing",null,"unavailable")];
    const sizes=promptSizeMembers(rows).map(m=>m.size);
    const reading=promptSizeStats(sizes);
    assert.deepEqual([reading.measured,reading.eligible,reading.partial,reading.unavailable],[2,4,1,1]);
    assert.deepEqual(reading.bytes,{median:6,p95:7,smaller:0,larger:1});
    assert.equal(reading.characters.median,2);
    assert.equal(promptSizeStats(sizes.slice(0,1)).bytes.p95,null);
    const conflict={...a,userPrompt:{...a.userPrompt,text:"another copy"}};
    for (const pair of [[a,conflict],[conflict,a]]) assert.equal(promptSizeMembers(pair)[0].size.state,"unavailable");
});

test("automatic activity is not a recording failure or a claim of verified agent authorship", () => {
    const access = createTextAccess({}, {}, promptAuthorship, {});
    const before = structuredClone(automatic);
    assert.equal(access.describePrompt(automatic).label, "Author unverified (automatic continuation)");
    assert.equal(access.describePrompt(automatic).notice, "Work continued without a new message.");
    assert.equal(promptAuthorship.read(automatic).actor, "unknown");
    assert.deepEqual(automatic, before);
});

test("new report copies distinguish automatic activity from missing original text without inventing content", () => {
    const projected = projectPrompts({ userPrompt: automatic, followUpPrompts: [], toolCalls: [] }, "synthetic",
        { promptMode: "original" });
    assert.equal(projected.prompts[0].text, null);
    assert.equal(projected.prompts[0].activityState, "automatic");
    assert.equal(projected.prompts[0].availabilityNote, "No new message was sent.");
    assert.equal(projected.coverage.unavailable, 0);
    assert.equal(projected.coverage.noNewMessage, 1);
});

test("unknown, excluded, conflicting and deleted originals never become normal automatic activity", () => {
    for (const value of [
        { ...automatic, status: "unavailable", text: null },
        { ...automatic, capture: { ...automatic.capture, conflict: true } },
        { ...automatic, capture: { ...automatic.capture, original: "recorded" } },
        { ...automatic, capture: { ...automatic.capture, version: 99 } },
        { ...automatic, capture: undefined },
    ]) {
        assert.notEqual(promptAuthorship.availability(value).state, "automatic");
        const reading = createTextAccess({}, {}, promptAuthorship, {}).describePrompt(value);
        assert.equal(reading.automatic, false);
        assert.notEqual(reading.notice, "Work continued without a new message.");
    }
    const legacy = { text: "", status: "full", authorship: { actor: "agent", basis: "autopilot" } };
    assert.equal(promptAuthorship.availability(legacy).state, "automatic");
    assert.equal(promptAuthorship.capture(legacy), null);
    assert.equal(promptAuthorship.availability({ text: "", status: "full" }).state, "unavailable");
    assert.equal(promptAuthorship.availability({ ...automatic, status: "partial" }).state, "unavailable");
});

test("real Search and all report formats agree on normal automatic activity without rewriting retained bytes", async t => {
    const records = ["first", "second"].map(id => ({ ...fixture(id), followUpPrompts: [],
        userPrompt: { ...automatic, ...(id === "first" ? { authorship: { actor: "agent", basis: "autopilot" } } : {}),
            sourceEventId: `prompt-${id}`, sourceTimestamp: "2026-09-30T12:00:00.000Z" } }));
    const { context } = await privateFixture(t, records);
    const state = await loadBoardState(context), retainedFile = path.join(context.dataDir, "private-evidence", state.evidenceFile);
    const bytes = await readFile(retainedFile);
    const preview = await createExportController(context).preview("capture-proof", undefined, {
        promptMode: "original", formats: ["html", "json", "markdown", "pdf"], recordedContext: true,
    }, { kind: "selected", revision: state.revision, scenarioIds: records.map(record => record.scenarioId),
        promptAuthors: ["user", "agent", "unknown"] });
    assert.equal(preview.snapshot.promptCoverage.unavailable, 0);
    assert.equal(preview.snapshot.promptCoverage.noNewMessage, 2);
    assert.equal(preview.snapshot.recordedContext.coverage.noNewMessage, 2);
    for (const name of ["product-report.html", "product-report.md"]) {
        assert.match(preview.files[name], /Agent prompt \(automatic continuation\)/);
        assert.match(preview.files[name], /[>*\s]Prompt \(automatic continuation\)/);
        assert.doesNotMatch(preview.files[name], /Author unverified|Sender unclear/);
        assert.match(preview.files[name], /Work continued without a new message/);
        assert.doesNotMatch(preview.files[name], /Automatic continuation: Source text unavailable|Originating prompt omitted or unavailable/);
    }
    for (const record of preview.records) assert.equal(record.prompts.find(prompt => prompt.kind === "origin").activityState, "automatic");
    const json = await extractReportFile({ format: "json", snapshot: preview.snapshot,
        manifest: JSON.parse(preview.files["coverage-and-redaction-manifest.json"]) });
    const pdf = await extractReportFile({ format: "pdf", bytes: Buffer.from(preview.files["product-report.pdf"].data, "base64") });
    for (const copy of [json, pdf]) assert.match(copy.content, /Agent prompt \(automatic continuation\)/);
    assert.match(json.content, /No\s+new\s+message\s+was\s+sent/);
    assert.match(pdf.content, /Work continued without a new message/);
    const frame = await createCorpusSources(context, { source: inventedSource }).scan();
    const interactions = frame.entries.filter(entry => entry.type === "interaction");
    assert.equal(interactions.length, 2);
    assert.ok(interactions.every(entry => /^(Agent prompt|Prompt) \(automatic continuation\)$/.test(entry.title) && entry.content === ""
        && entry.coverage.activityState === "automatic" && entry.coverage.availabilityNote === "No new message was sent."));
    assert.equal(frame.issues.filter(issue => issue.types.includes("interaction") && issue.code === "text-unavailable").length, 0);
    const matches = await rankTextSearch(interactions.map(indexSearchText), "Automatic continuation", ["interaction"], new AbortController().signal);
    assert.equal(matches.length, 2);
    const agents = await rankTextSearch(interactions.map(indexSearchText), "Agent prompt", ["interaction"], new AbortController().signal);
    assert.equal(agents.length, 1);
    assert.deepEqual(await readFile(retainedFile), bytes);
    assert.deepEqual((await loadBoardState(context)).evidence, state.evidence);
});
