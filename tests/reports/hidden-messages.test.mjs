import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { assessmentRef } from "../../lib/assessment-read-model.mjs";
import { createExportController } from "../../lib/export.mjs";
import { startServer } from "../../lib/server.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { nothingHidden, privateFixture } from "../support/helpers.mjs";
import { reportContextFixture } from "./report-context-fixture.mjs";
import { hiddenChat as chat, markers } from "./hidden-messages-fixture.mjs";

// Written out here so this file also runs on versions from before the fix.
const cardVisibilityRef = (state, record) => assessmentRef(state, "card", [record.sourceHost ?? null, record.sourceSessionId ?? null, record.userPrompt?.sourceEventId ?? null, record.scenarioId]);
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
        assert.deepEqual(preview.visibility.leftOut, { hidden: true, unsure: false });
        const saved = files["product-report.json"] + files["product-report.md"] + files["coverage-and-redaction-manifest.json"] + await pdfText(pdf);
        assert.doesNotMatch(saved, /hidden in|\bhide\b|leftOut|LeftOut|visibility|card-[a-f0-9]{32}/);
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
    assert.deepEqual(shown.visibility.leftOut, { hidden: false, unsure: false });
    await assert.rejects(app.prepare([a.scenarioId, h.scenarioId], browser([app.ref(h)])), /could show a hidden interaction/);
});

// Which later messages survive, one by one. Every case hides the second interaction unless it says otherwise.
test("a later message is left out only when it belongs, or could belong, to a hidden interaction in its own chat", { timeout: 60000 }, async t => {
    const at = second => `2026-10-02T09:00:${String(second).padStart(2, "0")}.000Z`, second = app => [app.ref(app.records[1])];
    const lunch = { text: "Book a table for lunch.", sourceTimestamp: at(4) };
    const copy = (patch = {}, remove = ["sourceEventId"]) => ([a]) => { const kept = a.followUpPrompts[0]; for (const key of remove) delete kept[key]; Object.assign(kept, patch); };
    const both = (...changes) => records => changes.forEach(change => change(records));
    const cases = [
        // [name, change, expected reason or null when kept, what to hide]
        ["a message ID links it to the hidden interaction", null, "hidden"],
        ["a matching ID, although its text and time are missing", copy({ text: null, status: "unavailable" }, ["sourceTimestamp"]), "hidden"],
        ["no ID, but the same complete text and time", copy(), "hidden"],
        ["no ID or time, same complete text", copy({}, ["sourceEventId", "sourceTimestamp"]), "unsure"],
        ["no ID, same complete text, another time", copy({ sourceTimestamp: at(4) }), "unsure"],
        ["no ID, partly kept text that fits the hidden prompt", copy({ text: "INVENTED_HIDDEN", status: "partial" }), "unsure"],
        ["no ID, partly kept text that doesn't fit it", copy({ text: "Book a table", status: "partial", sourceTimestamp: at(4) }), null],
        ["no ID, other text, with the hidden interaction nearby", copy(lunch), null],
        ["no ID, other text at the same time", copy({ text: lunch.text }), null],
        ["no ID, a complete message that starts the hidden prompt", copy({ text: "INVENTED_HIDDEN" }), null],
        ["two trusted IDs, same words", copy({ sourceEventId: "another-event" }, []), null],
        ["an ID of its own that the hidden interaction only keeps a copy of",
            ([a, h]) => { a.followUpPrompts = [{ ...a.followUpPrompts[0], ...lunch, sourceEventId: "no-call" }]; h.followUpPrompts = [{ ...a.followUpPrompts[0] }]; }, null],
        ["a visible interaction's own prompt, although the hidden one keeps a copy",
            copy({ sourceEventId: "third", text: "Check the room booking.", sourceTimestamp: at(12) }, []), null],
        ["no ID, matched by time and text to a visible interaction; the hidden one used the same words",
            both(copy({ text: "Check the room booking.", sourceTimestamp: at(12) }), ([, h]) => { h.userPrompt.text = "Check the room booking."; }), null],
        ["no ID, matched equally to a visible and a hidden interaction",
            both(copy({ text: "Check the room booking.", sourceTimestamp: at(12) }), ([, h, c]) => { h.userPrompt.text = c.userPrompt.text; h.userPrompt.sourceTimestamp = c.userPrompt.sourceTimestamp; }), "unsure"],
        ["the hidden prompt has no recorded text", both(copy(lunch), ([, h]) => { Object.assign(h.userPrompt, { text: null, status: "unavailable" }); }), null],
        ["the same message ID in another chat", ([, h]) => { h.sourceSessionId = "another-chat"; }, null],
        ["an unrelated interaction is hidden", null, null, app => [app.ref(app.records[2])]],
        ["an addition whose own time is missing, matched by ID",
            ([a, h]) => { const { sourceTimestamp, ...addition } = h.followUpPrompts[0]; a.followUpPrompts = [{ ...addition, association: a.followUpPrompts[0].association }]; h.followUpPrompts[0] = addition; }, "hidden"],
        ["the hidden interaction was collected twice", records => { records.push({ ...structuredClone(records[1]), scenarioId: "copilot-duplicate" }); }, "hidden", app => [app.ref(app.records[3])]],
        ["an old reference that matches nothing, and no ID", copy(lunch), null, () => [`card-${"0".repeat(32)}`]],
    ];
    const reasons = [];
    for (const [name, change, expected, hide = second] of cases) {
        const records = chat(); change?.(records);
        const message = records[0].followUpPrompts[0], app = await setup(t, records);
        const preview = await app.prepare([records[0].scenarioId], browser(hide(app)));
        const [origin, later] = JSON.parse(preview.files["product-report.json"]).records[0].prompts;
        assert.equal(origin.text, "Read the handoff notes.", name);
        assert.deepEqual([later.text, later.label === "Message not included in this report"], expected ? [null, true] : [message.text, false], name);
        reasons.push([name, expected, preview.visibility.leftOut]);
    }
    for (const [name, expected, leftOut] of reasons) assert.deepEqual(leftOut, { hidden: expected === "hidden", unsure: expected === "unsure" }, name);
});

test("a message stays out after its hidden interaction is no longer collected", { timeout: 60000 }, async t => {
    const drop = async (app, ids) => replaceEvidence(app.context, () => ({ records: app.state.evidence.filter(record => !ids.includes(record.scenarioId)), importCoverage: { counts: {}, roster: [] } }));
    const text = preview => JSON.parse(preview.files["product-report.json"]).records[0].prompts[1].text;
    // Its reference still follows from the message's own ID.
    const derived = await setup(t), [a, h] = derived.records;
    await drop(derived, [h.scenarioId]);
    assert.equal(text(await derived.prepare([a.scenarioId], browser([derived.ref(h)]))), null);
    assert.equal(text(await derived.prepare([a.scenarioId], browser())), markers.prompt, "with nothing hidden it's an ordinary later message");
    // Without an ID, only what WIRE established while the interaction was there can say so.
    const records = chat(); delete records[0].followUpPrompts[0].sourceEventId;
    const known = await setup(t, records), hidden = browser([known.ref(records[1])]);
    const first = await known.prepare([records[0].scenarioId], browser());
    assert.equal(text(first), markers.prompt);
    await drop(known, [records[1].scenarioId]);
    assert.equal(text(await known.prepare([records[0].scenarioId], hidden)), null);
    // A report prepared before it disappeared is refused too, and keeps its population when rebuilt.
    const held = await known.prepare([records[0].scenarioId], browser());
    await assert.rejects(known.save(held, hidden), error => error.code === "report_visibility_changed");
    assert.equal((await loadBoardState(known.context)).exports.length, 0);
});

test("linked context refuses a hidden neighbor before reading its reply and drops a hidden message with no link", async t => {
    const { context, records } = await reportContextFixture(t), controller = createExportController(context), state = await loadBoardState(context);
    const prepare = async (record, hidden, patch) => controller.preview("panel", undefined, { recordedContext: true, promptMode: "original", formats: ["html", "json", "markdown"], timeContext, ...patch },
        { kind: "selected", revision: (await loadBoardState(context)).revision, scenarioIds: [record.scenarioId] }, undefined, browser(hidden));
    const reply = path.join(context.dataDir, "assessment-evidence", state.personalEvaluation.captures[0].payloadFile);
    for (const [selected, neighbor] of [records, records.toReversed()]) {
        const linked = await prepare(selected, []);
        assert.ok(JSON.stringify(linked).includes(JSON.stringify(neighbor.userPrompt.text).slice(1, -1)));
        await assert.rejects(prepare(selected, [cardVisibilityRef(state, neighbor)]), /could show a hidden interaction/);
        assert.ok(linked.visibility.interactions.some(item => item.refs.includes(cardVisibilityRef(state, neighbor))), "hiding it later must withdraw this preview");
    }
    // A review refused because of the earlier neighbor ends the approval too, not only one refused for the selection.
    for (const [index, patch] of [undefined, options()].entries()) {
        const review = (preview, hidden = []) => controller.review("panel", preview.previewId, true, timeContext, browser(hidden));
        const save = preview => controller.confirm("panel", preview.previewId, true, timeContext, { ...browser(), ...(patch ? { localSave: { ...preview.localSaveRequest, keepChatDetailsConfirmed: true } } : {}) });
        const saved = async () => (await loadBoardState(context)).exports.length;
        const refused = await prepare(records[1], [], patch); if (!patch) await review(refused);
        await assert.rejects(review(refused, [cardVisibilityRef(state, records[0])]), { code: "report_visibility_changed" });
        await assert.rejects(save(refused), { code: "report_visibility_changed" }); await assert.rejects(review(refused), { code: "report_visibility_changed" });
        assert.equal(await saved(), index, "nothing is written on the old approval");
        const good = await prepare(records[1], [], patch); await review(good); await save(good); assert.equal(await saved(), index + 1);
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
    await assert.rejects(app.save(first, browser([app.ref(h)])), /affects this report/);
    assert.equal(await controllerSave(), 0);
    const again = await app.prepare([a.scenarioId, c.scenarioId], browser());
    await assert.rejects(app.controller.review("panel", again.previewId, true, timeContext, browser([app.ref(h)])), /affects this report/);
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
    const prepare = async patch => { const { status, body } = await post("/api/preview", { ...input, ...patch, visibility }); assert.equal(status, 200, body.error); return body; };
    const saveOf = preview => ({ previewId: preview.previewId, confirmed: true, timeContext, localSave: { ...preview.localSaveRequest, keepChatDetailsConfirmed: false } });
    const reviewOf = preview => ({ previewId: preview.previewId, disclosureReviewed: true, timeContext });
    const cards = (await loadBoardState(context)).evidence, hiddenLater = { ...visibility, hidden: [cardVisibilityRef(await loadBoardState(context), cards[1])] };
    const hiddenSelection = { ...visibility, hidden: [cardVisibilityRef(await loadBoardState(context), cards[0])] };
    for (const value of [...bad, hiddenLater, hiddenSelection]) for (const route of ["/api/export", "/api/canvas"]) {
        const preview = await prepare(), save = { ...saveOf(preview), visibility: value };
        const refused = await post(route, route === "/api/canvas" ? { action: "confirm_export", input: save } : save);
        assert.equal(refused.status, 409);
        assert.match(refused.body.code, /^report_visibility_(changed|unavailable)$/);
        assert.deepEqual(refused.body.reportSave, { outcome: "not-published", kind: "report", previewId: preview.previewId, bundleId: preview.bundleId });
        // It can only be rebuilt from now on, even with a good answer and its original approval.
        assert.equal((await post("/api/export", { ...saveOf(preview), visibility })).status, 409);
        assert.equal((await post("/api/privacy-review", { ...reviewOf(preview), visibility })).status, 409);
        await prepare({ selection: undefined, rebuildFrom: preview.previewId });
    }
    // A rebuild refused for its declaration alone, with otherwise valid choices, ends the earlier approval as well.
    for (const value of bad) {
        const preview = await prepare(), refused = await post("/api/preview", { options: input.options, rebuildFrom: preview.previewId, visibility: value });
        assert.deepEqual([refused.status, refused.body.code], [409, "report_visibility_unavailable"]);
        assert.equal((await post("/api/export", { ...saveOf(preview), visibility })).status, 409);
        assert.equal((await post("/api/privacy-review", { ...reviewOf(preview), visibility })).status, 409);
    }
    const reviewed = await prepare();
    assert.equal((await post("/api/privacy-review", { ...reviewOf(reviewed), visibility: hiddenLater })).status, 409);
    assert.equal((await post("/api/export", { ...saveOf(reviewed), visibility })).status, 409);
    assert.equal((await loadBoardState(context)).exports.length, 0);
    const rebuilt = await prepare({ selection: undefined, rebuildFrom: reviewed.previewId });
    const saved = await post("/api/export", { ...saveOf(rebuilt), visibility });
    assert.equal(saved.status, 200); assert.equal(saved.body.bundle.bundleId, rebuilt.bundleId);
    assert.equal((await loadBoardState(context)).exports.length, 1);
    // An ordinary refusal still proves nothing about the save.
    const other = await post("/api/export", { ...saveOf(rebuilt), visibility });
    assert.equal(other.status, 409); assert.equal(other.body.reportSave, undefined);
});
