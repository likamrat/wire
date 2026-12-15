import test from "node:test";
import assert from "node:assert/strict";
import { buildSanitizedBundle } from "../../lib/export.mjs";
import { fixture } from "../support/helpers.mjs";
import { renderMarkdownReport } from "../../lib/product-report.mjs";

test("two-sender reports distinguish missing and delivery-only evidence from an unreadable message layout", async () => {
    const records = ["missing-source", "system-source", "invalid-source"].map((basis, i) => {
        const record = fixture(`sender-${i}`);
        record.userPrompt.sourceEventId = `event-${i}`;
        record.userPrompt.authorship = { actor: "unknown", basis, ...(i === 2 && { issue: "body-boundary-v1" }) };
        record.followUpPrompts = [];
        return record;
    });
    const { snapshot, files } = await buildSanitizedBundle(records, "a".repeat(64), { promptMode: "original", formats: ["html", "markdown"] });
    for (const report of [files["product-report.html"], files["product-report.md"]]) {
        assert.match(report, /The saved message does not say whether a person or an agent sent it\./);
        assert.match(report, /The record shows that Copilot delivered the message, but not who wrote it\./);
        assert.match(report, /WIRE could not match the original prompt to a supported host message layout\./);
        assert.match(report, /This table excludes 3 prompts because WIRE couldn't identify the sender\./);
        assert.doesNotMatch(report, /This is a problem in WIRE|Sender unclear|Author not verified/);
    }
    const prior = structuredClone(snapshot);
    delete prior.presentation.senderVersion;
    const original = renderMarkdownReport(prior.records, { snapshot: prior });
    assert.match(original, /Author not verified\. The host did not record the author/);
    assert.match(original, /Sender unclear/);
});

for (const provenance of ["human-authored", "coordinator-message", "recorded-user-message-origin-unverified"]) {
    test(`new report prompt captions stay neutral for ${provenance}`, async () => {
        const source = fixture(`captions-${provenance}`);
        source.userPrompt = { text: "SYNTHETIC_PROMPT_CAPTION", status: "full", provenance };
        source.followUpPrompts = [];
        source.toolCalls.push({
            tool: "workiq-search_paths", toolCallId: "caption-query", startEventId: "caption-query-start",
            requestArgs: { query: "/me/messages", filter: "SYNTHETIC_API_FILTER" },
            reportedOutcome: "succeeded", toolSucceeded: true, apiResults: [],
        }, {
            tool: "workiq-ask", toolCallId: "caption-question", startEventId: "caption-question-start",
            requestArgs: { question: "SYNTHETIC_TOOL_QUESTION" }, reportedOutcome: "unknown", toolSucceeded: null, apiResults: [],
        });
        const before = structuredClone(source);
        const bundle = await buildSanitizedBundle([source], "a".repeat(64), { promptMode: "masked", formats: ["html", "json", "markdown"] });
        for (const artifact of [bundle.previewHtml, bundle.files["product-report.html"], bundle.files["product-report.md"]]) {
            assert.match(artifact, /WIRE couldn(?:'|&#39;)t identify who sent this prompt\. This older record did not retain verifiable author metadata\./);
            assert.match(artifact, /This table excludes 1 prompt because WIRE couldn't identify the sender\./);
            assert.doesNotMatch(artifact, /Author not verified|Sender unclear|This is a problem in WIRE/);
            assert.equal(artifact.split("SYNTHETIC_PROMPT_CAPTION").length - 1, 1);
            for (const label of ["Tool 2: query", "Tool 2: filter", "Tool 3: question"]) {
                assert.ok(artifact.includes(label), `Missing source label: ${label}`);
            }
            assert.match(artifact, /Recorded tool argument/);
            assert.doesNotMatch(artifact, /Agent-to-tool prompt|Reviewed request excerpt/);
        }
        assert.equal(bundle.records[0].prompts.find(prompt => prompt.kind === "origin").label, "Original request", "Stored projection label is not renamed");
        assert.equal(JSON.parse(bundle.files["product-report.json"]).records[0].prompts.find(prompt => prompt.kind === "origin").label, "Original request");
        assert.deepEqual(source, before);
    });
}
