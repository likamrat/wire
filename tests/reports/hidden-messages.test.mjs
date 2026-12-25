import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createExportController } from "../../lib/export.mjs";
import { cardVisibilityRef } from "../../lib/report-visibility.mjs";
import { startServer } from "../../lib/server.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { nothingHidden, privateFixture } from "../support/helpers.mjs";
import { reportContextFixture } from "./report-context-fixture.mjs";
import { hiddenChat as chat, markers } from "./hidden-messages-fixture.mjs";

const timeContext = { timeZone: "UTC", locale: "en-US" };
const focus = { version: 1, preset: "custom", outcome: "all", services: [] };
const options = patch => ({ formats: ["html", "json", "markdown"], timeContext, saveMode: "local", dateSelection: { range: "capture" }, reportFocus: focus, resultTextKind: "errors", ...patch });
const browser = (hidden = []) => ({ browser: true, visibility: { ...nothingHidden(), hidden }, visibilitySource: () => null });
async function setup(t, records = chat()) {
    const { context } = await privateFixture(t, records), controller = createExportController(context), state = await loadBoardState(context);
    const ref = record => cardVisibilityRef(state, record);
    return { context, controller, state, records, ref,
        prepare: async (ids, services, patch) => controller.preview("panel", undefined, options(patch),
            { kind: "selected", scenarioIds: ids, revision: (await loadBoardState(context)).revision }, undefined, services),
        save: (preview, services, keepChatDetailsConfirmed = false) => controller.confirm("panel", preview.previewId, true, timeContext,
            { ...services, localSave: { ...preview.localSaveRequest, keepChatDetailsConfirmed } }) };
}
async function pdfText(value) {
    const document = await getDocument({ data: new Uint8Array(Buffer.from(value.data, "base64")), verbosity: 0 }).promise;
    let text = JSON.stringify(await document.getMetadata());
    for (let page = 1; page <= document.numPages; page++) text += (await (await document.getPage(page)).getTextContent()).items.map(item => item.str).join(" ");
    return text;
}
const leaks = text => Object.values(markers).filter(marker => text.replace(/\s+/g, " ").includes(marker));

test("nothing from a hidden interaction reaches the preview data or any file, and files don't say it was hidden", { timeout: 60000 }, async t => {
    const app = await setup(t), [a, h] = app.records;
    for (const promptMode of ["masked", "original", "none"]) {
        const preview = await app.prepare([a.scenarioId], browser([app.ref(h)]), { promptMode, formats: ["html", "pdf", "json", "markdown"], resultText: true });
        const { "product-report.pdf": pdf, ...files } = preview.files;
        assert.deepEqual(leaks(JSON.stringify(preview) + await pdfText(pdf)), [], promptMode);
        assert.equal(preview.visibility.messagesLeftOut, true);
        const saved = files["product-report.json"] + files["product-report.md"] + files["coverage-and-redaction-manifest.json"] + await pdfText(pdf);
        assert.doesNotMatch(saved, /hidden in|\bhide\b|leftOut|LeftOut|messagesLeftOut|card-[a-f0-9]{32}/);
        const copy = JSON.parse(files["product-report.json"]).records[0].prompts.find(prompt => prompt.kind === "followup");
        assert.deepEqual([copy.label, copy.status, copy.omitted, copy.text, copy.authorship], ["Message not included in this report", "full", true, null, undefined]);
        if (promptMode === "none") continue;
        assert.match(files["product-report.md"], /- Message not included in this report\.\n/);
        assert.match(files["product-report.html"], /<p class="prompt-empty">Message not included in this report\.<\/p>/);
        assert.match(files["product-report.md"], /Read the handoff notes\./);
        assert.deepEqual([preview.snapshot.promptCoverage.included, preview.snapshot.promptCoverage.omitted, preview.snapshot.promptCoverage.unavailable], [1, 1, 0]);
    }
    const shown = await app.prepare([a.scenarioId], browser());
    assert.deepEqual(leaks(shown.files["product-report.html"]), [markers.prompt], "checked with nothing hidden still includes the next message");
    assert.equal(shown.visibility.messagesLeftOut, false);
    await assert.rejects(app.prepare([a.scenarioId, h.scenarioId], browser([app.ref(h)])), /could show a hidden interaction/);
});

test("a later message is left out only when it belongs, or could belong, to a hidden interaction in its own chat", async t => {
    async function left(change, hide, id = 0) {
        const records = chat(); change?.(records);
        const app = await setup(t, records), preview = await app.prepare([records[id].scenarioId], browser(hide(app)));
        return preview.visibility.messagesLeftOut;
    }
    const hideSecond = app => [app.ref(app.records[1])], noId = ([a]) => { delete a.followUpPrompts[0].sourceEventId; };
    assert.equal(await left(noId, hideSecond), true, "no message ID");
    assert.equal(await left(records => { noId(records); records[0].followUpPrompts[0].text = "INVENTED_HIDDEN"; records[0].followUpPrompts[0].status = "partial"; }, hideSecond), true, "a partial copy without an ID");
    assert.equal(await left(records => { noId(records); records[0].followUpPrompts[0].text = "Book a table for lunch."; records[0].followUpPrompts[0].sourceTimestamp = "2026-10-02T09:00:04.000Z"; }, hideSecond), false, "clearly another message");
    assert.equal(await left(null, app => [app.ref(app.records[2])]), false, "an unrelated interaction in the chat");
    assert.equal(await left(records => { records[0].followUpPrompts[0].sourceEventId = "third"; records[0].followUpPrompts[0].text = "Check the room booking."; }, hideSecond), false,
        "a visible interaction's own prompt, although the hidden one keeps a copy");
    assert.equal(await left(([, h]) => { h.sourceSessionId = "another-chat"; }, hideSecond), false, "the same message ID in another chat");
    assert.equal(await left(null, () => [`card-${"0".repeat(32)}`]), false, "a reference to something else");
    assert.equal(await left(noId, () => [`card-${"0".repeat(32)}`]), true, "an unknown reference can't clear a copy without an ID");
});

test("linked context refuses a hidden neighbor before reading its reply and drops a hidden message with no link", async t => {
    const { context, records } = await reportContextFixture(t), controller = createExportController(context), state = await loadBoardState(context);
    const prepare = (record, hidden) => controller.preview("panel", undefined, { recordedContext: true, promptMode: "original", formats: ["html", "json", "markdown"], timeContext },
        { kind: "selected", revision: state.revision, scenarioIds: [record.scenarioId] }, undefined, browser(hidden));
    const reply = path.join(context.dataDir, "assessment-evidence", state.personalEvaluation.captures[0].payloadFile);
    for (const [selected, neighbor] of [records, records.toReversed()]) {
        const linked = await prepare(selected, []);
        assert.ok(JSON.stringify(linked).includes(JSON.stringify(neighbor.userPrompt.text).slice(1, -1)));
        assert.ok(linked.visibility.linked.includes(cardVisibilityRef(state, neighbor)), "hiding it later must withdraw this preview");
        await assert.rejects(prepare(selected, [cardVisibilityRef(state, neighbor)]), /could show a hidden interaction/);
    }
    await writeFile(reply, "UNREADABLE_REPLY");
    await assert.rejects(prepare(records[1], []), /capture-integrity-failed/);
    await assert.rejects(prepare(records[1], [cardVisibilityRef(state, records[0])]), /could show a hidden interaction/, "refused before the reply is read");
    const app = await setup(t, chat().map((record, index) => index === 1 ? { ...record, userPrompt: { ...record.userPrompt, sourceTimestamp: "2026-01-01T00:00:00.000Z" } } : record));
    const preview = await app.prepare([app.records[0].scenarioId], browser([app.ref(app.records[1])]), { recordedContext: true });
    assert.deepEqual(leaks(JSON.stringify(preview)), [], "conflicting times leave no neighbor to refuse");
});

test("Save refuses a preview made before the hide, writes nothing, then saves the rebuilt report once", async t => {
    const app = await setup(t), [a, h, c] = app.records;
    const controllerSave = async () => (await loadBoardState(app.context)).exports.length;
    // The second request's own record isn't collected yet, so only its message is known when the report is prepared.
    await replaceEvidence(app.context, () => ({ records: app.state.evidence.filter(record => record.scenarioId !== h.scenarioId), importCoverage: { counts: {}, roster: [] } }));
    const note = { scenarioId: null, text: "Ask about the outage." };
    const first = await app.prepare([a.scenarioId, c.scenarioId], browser());
    note.scenarioId = first.records[0].scenarioId;
    assert.deepEqual(leaks(first.files["product-report.html"]), [markers.prompt]);
    await assert.rejects(app.save(first, browser([app.ref(h)])), /since hidden in Analyze/);
    assert.equal(await controllerSave(), 0);
    const again = await app.prepare([a.scenarioId, c.scenarioId], browser());
    await assert.rejects(app.controller.review("panel", again.previewId, true, timeContext, browser([app.ref(h)])), /since hidden in Analyze/);
    const edits = [{ key: again.promptReview.find(copy => copy.kind === "origin" && copy.original === "Check the room booking.").key, text: "Check the booking." },
        { key: again.promptReview.find(copy => copy.kind === "followup").key, text: "INVENTED_HIDDEN_PROMPT, reworded" }];
    const rebuilt = await app.controller.preview("panel", undefined, options({ overrides: edits, reportNotes: [note], manualTerms: ["handoff"] }), undefined, undefined,
        { ...browser([app.ref(h)]), rebuildFrom: again.previewId });
    assert.deepEqual(leaks(JSON.stringify(rebuilt)), [], "a stale edit can't bring the wording back");
    assert.match(rebuilt.files["product-report.md"], /Check the booking\./); assert.match(rebuilt.files["product-report.md"], /Ask about the outage\./);
    assert.match(rebuilt.files["product-report.md"], /Read the \\?\[manual redaction/);
    for (const key of ["reportPopulation", "resultFacts", "selectionScope", "dateRange"]) assert.deepEqual(rebuilt.snapshot[key], again.snapshot[key]);
    await assert.rejects(app.save({ ...rebuilt, localSaveRequest: again.localSaveRequest }, browser([app.ref(h)])), error => error.status === 428);
    const { bundle } = await app.save(rebuilt, browser([app.ref(h), `card-${"1".repeat(32)}`]));
    assert.equal(await controllerSave(), 1, "hiding something unrelated doesn't stop the save");
    assert.equal(bundle.scenarioIds.length, 2);
    assert.deepEqual(leaks((await app.prepare([a.scenarioId], browser())).files["product-report.html"]), [markers.prompt], "restoring returns the message to a new preview");
});

test("browser report requests without a current, readable declaration are refused", async t => {
    const { context } = await privateFixture(t, chat()), exports = createExportController(context), { revision, evidence } = await loadBoardState(context);
    const runtime = await startServer(context, exports, { port: 0, collector: { timers: false } }); t.after(() => runtime.close());
    const origin = new URL(runtime.url).origin; let capability;
    const post = async (route, body) => {
        const response = await fetch(origin + route, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1",
            ...(capability ? { "X-Board-Capability": capability } : {}) }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
    };
    capability = (await post("/api/session", {})).body.capability;
    const visibility = nothingHidden((await post("/api/snapshot", {})).body.namedDrafts?.source);
    const input = { options: options(), selection: { kind: "selected", scenarioIds: [evidence[0].scenarioId], revision } };
    const bad = [undefined, null, { ...visibility, hidden: null }, { ...visibility, hidden: ["unreadable"] }, { version: 1, hidden: [] }, { ...visibility, source: "another-account" }];
    for (const value of bad) for (const [route, body] of [["/api/preview", { ...input, visibility: value }],
        ["/api/canvas", { action: "preview_export", input: { ...input, visibility: value } }]]) {
        const refused = await post(route, body);
        assert.equal(refused.status, 409); assert.match(refused.body.error, /WIRE couldn't (check|confirm)/); assert.equal(refused.body.files, undefined);
    }
    const preview = (await post("/api/preview", { ...input, visibility })).body;
    assert.ok(preview.previewId, preview.error);
    const save = { previewId: preview.previewId, confirmed: true, timeContext, localSave: { ...preview.localSaveRequest, keepChatDetailsConfirmed: false } };
    for (const value of bad) {
        assert.equal((await post("/api/privacy-review", { previewId: preview.previewId, disclosureReviewed: true, timeContext, visibility: value })).status, 409);
        for (const [route, body] of [["/api/export", { ...save, visibility: value }], ["/api/canvas", { action: "confirm_export", input: { ...save, visibility: value } }]]) {
            assert.equal((await post(route, body)).status, 409);
        }
    }
    assert.equal((await loadBoardState(context)).exports.length, 0);
    assert.equal((await post("/api/export", { ...save, visibility })).status, 200);
});
