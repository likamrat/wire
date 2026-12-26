import { historicalComparison, inspectComparisonPair } from "../comparison/historical-comparison-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, privateFixture } from "../support/helpers.mjs";
import { buildSanitizedBundle, createExportController } from "../../lib/export.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { loadSavedReportSource, readSavedArtifactFile, readSavedComparison } from "../../lib/report-artifacts.mjs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildPeriodComparison } from "../../lib/period-comparison.mjs";
import { projectReportResults } from "../../lib/report-result-projection.mjs";
import { compareReportResultFacts, validateReportResultFacts, reportObservationHasError } from "../../lib/report-result-facts.mjs";
import { resultMetadata } from "../../lib/history.mjs";
import { extractReportFile } from "../../lib/search-corpus-report-content.mjs";
import { comparisonDocumentText } from "../../lib/search-corpus-content.mjs";
import { projectReportResultText, projectComparisonResultText } from "../../lib/report-result-text.mjs";
import { reportResultHtml, resultTextHtml, comparisonResultTextHtml, resultComparisonContent, resultComparisonHtml, resultComparisonMarkdown } from "../../lib/report-result-output.mjs";
import { compareFrozenReportFacts } from "../../lib/frozen-report-comparison.mjs";
import { renderComparisonHtml, renderComparisonMarkdown } from "../../lib/report-presentation.mjs";
import { validateComparisonResultText } from "../../lib/report-result-text-shape.mjs";
import { renderPdf } from "../../lib/pdf.mjs";
import { errorDiagnostic } from "../../lib/failure-details.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

async function preserveReportProof(name, bundle) {
    if (!process.env.WIRE_REPORT_PROOFS) return;
    await mkdir(process.env.WIRE_REPORT_PROOFS, { recursive: true });
    for (const [file, value] of Object.entries(bundle.files)) {
        const suffix = file === "coverage-and-redaction-manifest.json" ? "manifest.json" : file.split(".").at(-1);
        const bytes = value?.encoding === "base64" ? Buffer.from(value.data, "base64") : value;
        await writeFile(path.join(process.env.WIRE_REPORT_PROOFS, `${name}.${suffix}`), bytes);
    }
}

function sourceRecord(applicationError) {
    const record = fixture("result-report");
    record.toolCalls[0].resultEvidence = { version: 1, source: "sdk-result", applicationError, statusCode: null,
        contentStatus: "body-excluded", resultCount: null,
        ...(applicationError ? { diagnostic: { version: 1, source: "mcp-result-text", status: "recorded",
            message: "Required scope [Tasks.ReadWrite] is missing." } } : {}) };
    return record;
}

test("result reading uses grammatical coverage and human descriptions without changing facts", () => {
    const project = flag => projectReportResults([sourceRecord(flag)], "a".repeat(64)).facts;
    const unknown = project(null), before = JSON.stringify(unknown);
    assert.doesNotMatch(reportResultHtml(unknown), /\b1 calls\b|\b1 application errors\b|structured result facts/);
    assert.equal(JSON.stringify(unknown), before);
    const compared = compareReportResultFacts(project(false), project(true)), frozen = JSON.stringify(compared);
    assert.doesNotMatch(resultComparisonContent(compared).shared, /typed result facts|call reference/);
    assert.equal(JSON.stringify(compared), frozen);
    const older = fixture("older-result-reading");
    older.toolCalls[0].apiResults = [];
    const oldOutput = reportResultHtml(projectReportResults([older], "a".repeat(64)).facts);
    assert.match(oldOutput, /Report call 1/);
    assert.match(oldOutput, /result-body details were not saved/);
    assert.doesNotMatch(oldOutput, /manifest lists 1 more call/);
});

test("result-text reading distinguishes not selected, selected empty and source text not included", () => {
    const facts = projectReportResults([sourceRecord(false)], "a".repeat(64)).facts;
    const empty = { version: 1, mode: "masked", copies: [],
        coverage: { total: 0, included: 0, omitted: 0, unavailable: 0, edited: 0, bytes: 0 } };
    assert.match(resultTextHtml(undefined, facts), /not selected/);
    assert.match(resultTextHtml(empty, facts), /selected.*no copies/);
    assert.doesNotMatch(resultTextHtml(empty, facts), /0 masked|0 omitted|0 unavailable/);
    assert.equal(comparisonResultTextHtml(undefined), "", "Legacy comparison output stays unchanged");
    assert.match(comparisonResultTextHtml(null), /not selected for this comparison/);
    const selected = comparisonResultTextHtml({ version: 1, mode: "masked", sources: [
        { resultText: null, reason: "not-in-source-report" }, { resultText: empty, reason: null },
    ] });
    assert.match(selected, /not included in this saved report/);
    assert.match(selected, /selected.*no copies/);
    assert.doesNotMatch(selected, /0 masked|0 omitted|0 unavailable/);
});

for (const field of ["call", "entry"]) test(`pagination-only ${field} change is visible in comparison output and Search`, async () => {
    const before = projectReportResults([sourceRecord(false)], "a".repeat(64)).facts, after = structuredClone(before);
    const observation = after.calls[0].observations[0];
    if (field === "call") observation.paginationPresent = true;
    else observation.returnedEntries[0].paginationPresent = true;
    const comparison = compareReportResultFacts(before, after);
    assert.equal(comparison.shared.changedTypedFacts, 1);
    const detail = resultComparisonContent(comparison).changes[0];
    assert.notEqual(detail.baseline, detail.later);
    assert.match(detail.later, /next-page indication: recorded/);
    for (const output of [resultComparisonHtml(comparison), resultComparisonMarkdown(comparison).join("\n"),
        comparisonDocumentText({ resultComparison: comparison })]) assert.match(output, /next-page indication: recorded/);
    if (field === "entry") {
        const bytes = await renderPdf(`<!doctype html><html><body>${resultComparisonHtml(comparison)}</body></html>`);
        assert.match(await fileText("pagination.pdf", bytes), /next-\s*page indication: recorded/);
    }
});

test("new reviewed-report facts preserve application result independently of successful completion", async () => {
    const bundle = await buildSanitizedBundle([sourceRecord(true)], "a".repeat(64),
        { promptMode: "none", formats: ["json", "html", "markdown"] });
    assert.equal(bundle.snapshot.resultFacts?.version, 1);
    assert.equal(bundle.snapshot.resultFacts.calls[0].observations[0].applicationError, true);
    assert.equal(bundle.snapshot.records[0].toolCalls[0].toolSucceeded, true);
    assert.match(Object.values(bundle.files).find(value => typeof value === "string" && value.includes("<html")), /application error/i);
    assert.doesNotMatch(JSON.stringify(bundle.files), /Required scope/, "Typed result coverage does not silently disclose source prose");
});

test("reviewed saved reports and comparisons retain changed application flags with unchanged completion", async t => {
    const { context } = await privateFixture(t, [sourceRecord(false)]);
    const controller = createExportController(context), owner = "result-report-owner";
    async function saveReport() {
        const state = await loadBoardState(context);
        const preview = await controller.preview(owner, undefined,
            { promptMode: "none", resultText: true, formats: ["json", "html", "markdown"] }, { kind: "all", revision: state.revision });
        await assert.rejects(() => controller.confirm(owner, preview.previewId, true), /review/i);
        await controller.review(owner, preview.previewId, true);
        const saved = await controller.confirm(owner, preview.previewId, true);
        return saved.bundle.bundleId;
    }
    const earlier = await saveReport();
    const original = await readSavedArtifactFile(context, await loadBoardState(context), earlier, "report", "json");
    await replaceEvidence(context, () => ({ records: [sourceRecord(true)] }));
    const later = await saveReport(), state = await loadBoardState(context);
    const retained = await loadSavedReportSource(context, state, later);
    assert.equal(retained.resultFacts.calls[0].observations[0].applicationError, true);
    const inspected = await inspectComparisonPair(context, state, earlier, later);
    assert.equal(inspected.comparison.toolComparison.raw.change.success, 0);
    assert.equal(inspected.comparison.resultComparison.groups[0].applicationErrorDelta, 100);
    assert.equal(inspected.comparison.resultTextSources, undefined, "Comparison result text is separately default-off");
    const disjoint = await historicalComparison(context, earlier, later,
        { cohort: "non-overlapping", resultText: true, formats: ["json"] });
    assert.ok(disjoint.comparison.resultTextSources.sources.every(source => source.resultText.copies.length === 0));
    assert.equal(disjoint.comparison.resultComparison.reason, "empty-population");
    const preview = await historicalComparison(context, earlier, later,
        { formats: ["json", "html", "markdown", "pdf"], resultText: true, manualTerms: ["Tasks.ReadWrite"] });
    await preserveReportProof("result-sdk-comparison", preview);
    assert.match(preview.previewHtml, /Application-result comparison/);
    assert.match(preview.previewHtml, /\+100\.0 percentage points/);
    assert.match(preview.previewHtml, /Required scope/);
    assert.match(comparisonDocumentText(preview.comparison), /Required scope/);
    assert.doesNotMatch(comparisonDocumentText(preview.comparison), /result-copy-[a-f0-9]{16}/);
    assert.doesNotMatch(preview.previewHtml, /Tasks.ReadWrite/);
    for (const [name, bytes] of Object.entries(preview.files)) {
        const data = typeof bytes === "object" && bytes.encoding === "base64" ? Buffer.from(bytes.data, "base64") : bytes;
        assert.match(await fileText(name, data), /Required scope/, name);
    }

    const saved = preview;
    const reopened = await readSavedComparison(context, await loadBoardState(context), saved.bundle.bundleId);
    assert.equal(reopened.comparison.resultComparison.groups[0].applicationErrorDelta, 100);
    assert.match(reopened.comparison.resultTextSources.sources[1].resultText.copies[0].text, /manual redaction/);
    const after = await readSavedArtifactFile(context, await loadBoardState(context), earlier, "report", "json");
    assert.deepEqual(after.bytes, original.bytes);
});

async function fileText(name, bytes) {
    if (!name.endsWith(".pdf")) return name.endsWith(".md") ? String(bytes).replace(/\\([\[\]{}])/g, "$1") : String(bytes);
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    const pdf = await task.promise;
    try {
        const pages = [];
        for (let index = 1; index <= pdf.numPages; index++) pages.push((await (await pdf.getPage(index)).getTextContent()).items.map(item => item.str).join(" "));
        return pages.join("\n");
    } finally { await task.destroy(); }
}

test("result text is separately opted in, always masked, editable and independent of prompt/reply inclusion", async () => {
    const record = sourceRecord(true);
    const options = { promptMode: "none", resultText: true, formats: ["json", "html", "markdown", "pdf"] };
    const bundle = await buildSanitizedBundle([record], "a".repeat(64), options);
    await preserveReportProof("result-sdk-report", bundle);
    assert.equal(bundle.snapshot.resultText.mode, "masked");
    assert.equal(bundle.snapshot.resultText.copies[0].text, "Required scope [Tasks.ReadWrite] is missing.");
    for (const [name, bytes] of Object.entries(bundle.files)) {
        assert.match(await fileText(name, bytes), /Required scope/, name);
        assert.doesNotMatch(await fileText(name, bytes), /SYNTHETIC_PRIVATE_PROMPT/, name);
    }
    const searched = await extractReportFile({ format: "json", bytes: Buffer.from(bundle.files["product-report.json"]),
        snapshot: bundle.snapshot, manifest: JSON.parse(bundle.files["coverage-and-redaction-manifest.json"]) });
    assert.match(searched.content, /Required scope \[Tasks.ReadWrite\]/);
    const key = bundle.resultReview[0].key;
    const edited = await buildSanitizedBundle([record], "a".repeat(64), { ...options, formats: ["json", "html"],
        overrides: [{ key, text: "Edited report copy: see the retained scope error." }] });
    assert.equal(edited.snapshot.resultText.copies[0].representation, "edited-copy");
    assert.equal(edited.snapshot.resultFacts.calls[0].observations[0].applicationError, true);
    assert.match(edited.previewHtml, /not original wording/);
    const masked = await buildSanitizedBundle([record], "a".repeat(64), { ...options, formats: ["html"], manualTerms: ["Tasks.ReadWrite"] });
    assert.doesNotMatch(masked.previewHtml, /Tasks.ReadWrite/);
    const omitted = await buildSanitizedBundle([record], "a".repeat(64), { ...options, formats: ["json"], overrides: [{ key, omit: true }] });
    assert.equal(omitted.snapshot.resultText.copies[0].text, null);
    assert.equal(omitted.snapshot.resultText.copies[0].representation, "omitted");
    const off = await buildSanitizedBundle([record], "a".repeat(64), { ...options, resultText: false, formats: ["json"], overrides: [{ key, text: "Waiting result edit" }] });
    assert.doesNotMatch(JSON.stringify(off.files), /Waiting result edit|Required scope/);
    assert.deepEqual(off.endedEdits, []);
});

const CALL_ID = "11111111-2222-4333-8444-555555555555", ENTRY_ID = "66666666-7777-4888-8999-aaaaaaaaaaaa";
function deniedRecord(change = () => {}, id = "denied") {
    const record = fixture(id), call = record.toolCalls[0], path = "/me/drive/root:/Falcon/manager/plan.docx:/content";
    const diagnostic = errorDiagnostic({ code: "accessDenied", message: "Access denied to the Falcon plan for Nadia Brook.", requestId: CALL_ID }, "result-error");
    Object.assign(call, { toolSucceeded: false, reportedOutcome: "failed", requestArgs: { entityUrls: [path] }, requestedApiPath: path,
        startedAt: "2026-12-20T17:42:10.000Z", durationMs: 1250, completionEventId: "end-" + id, apiResults: [],
        resultEvidence: { version: 1, source: "sdk-result", applicationError: true, statusCode: 403, contentStatus: "body-excluded", resultCount: null, diagnostic } });
    change(call, record);
    return record;
}
const savedText = async bundle => Object.fromEntries(await Promise.all(Object.entries(bundle.files).map(async ([name, bytes]) => [name, (await fileText(name, bytes)).replace(/\s+/g, " ")])));
const failedOptions = { formats: ["json", "html", "markdown", "pdf"], resultText: true, resultTextKind: "errors", timeContext: { timeZone: "America/New_York", locale: "en-US" } };
const failedRows = (bundle, index = 0) => Object.fromEntries(bundle.snapshot.failedCalls.calls[index].rows.map(row => [row.name, row]));

test("each failed call shows its recorded details together and says what's missing, in every format", { timeout: 60000 }, async () => {
    const entry = (index, statusCode, code, message, requestId) => ({ index, statusCode, evidenceLevel: "intermediary-reported", ...(code ? { errorCode: code,
        errorDiagnostic: errorDiagnostic({ code, message, requestId }, "result-error") } : {}) });
    for (const [name, change, expected, absent = []] of [
        ["complete", call => { call.requestIds = { version: 1, call: [CALL_ID], error: [], entries: [] }; },
            ["workiq-fetch", "/me/drive/root/", "HTTP 403", "accessDenied", "Access denied to the Falcon plan", "12:42:10 PM", "2026-12-20T17:42:10.000Z", `${CALL_ID}. Work IQ's own ID for the whole call.`]],
        ["saved before WIRE kept whose ID is whose", () => {}, [`${CALL_ID}. Recorded with this error; WIRE can't tell who issued it.`], ["Work IQ request ID", "for the whole call."]],
        ["two IDs in one place", call => { call.requestIds = { version: 1, call: [CALL_ID, ENTRY_ID], error: [], entries: [] }; },
            [`${CALL_ID}. Work IQ's own ID for the whole call. One of 2 different IDs`, `${ENTRY_ID}. Work IQ's own ID for the whole call. One of 2 different IDs`], ["Work IQ request ID"]],
        ["entries keep their own outcome, position and ID", call => {
            call.apiResults = [entry(0, 200), entry(2, 404, "itemNotFound", "The item was not found.", ENTRY_ID)];
            call.resultEvidence.contentStatus = "partial"; call.requestIds = { version: 1, call: [], error: [], entries: [{ index: 2, requestIds: [ENTRY_ID] }] };
        }, ["Returned entry 1: Succeeded, HTTP 200", "Returned entry 3", "HTTP 404", "itemNotFound", "The item was not found.", `${ENTRY_ID}. Recorded on this entry; WIRE can't tell who issued it.`, "The total entry count is unknown."]],
        ["an entry's outcome comes from its status, then its code, and never from an ID or a message", call => {
            const read = (index, statusCode, error) => ({ index, statusCode, evidenceLevel: "intermediary-reported", errorCode: error.code ?? null, errorDiagnostic: errorDiagnostic({ requestId: CALL_ID, ...error }, "result-error") });
            call.apiResults = [read(0, 200, {}), read(1, 200, { code: "odd", message: "Odd but done." }), read(2, null, { code: -32001 }), read(3, null, { message: "Only words." }), read(4, null, { code: "gone", statusCode: 410 }), read(5, 302, {})];
            call.requestIds = { version: 1, call: [CALL_ID], error: [], entries: [] };
        }, ["Succeeded by its status, but an error was recorded with it", "Odd but done.", "-32001", "Only words.", "HTTP 410", "Unclear: its status is neither success nor failure"]],
        ["disagreeing statuses", call => { call.resultEvidence.statusConflict = { structured: 403, text: 500 }; call.resultEvidence.statusCode = null; },
            ["Structured result: 403; Text result: 500. Neither replaces the other."]],
        ["every status, wherever it was recorded", call => {
            const at = (statusCode, message, details) => errorDiagnostic({ statusCode, message, details }, "result-error");
            call.resultEvidence.statusConflict = { structured: 503, text: 429 }; call.resultEvidence.statusCode = null;
            call.resultEvidence.diagnostic = at(500, "Try later.", [{ statusCode: 500, message: "One." }, { statusCode: 500, message: "Two." }]);
            call.failureEvidence = { version: 1, reason: "error-details-excluded", code: null, messageStatus: "text-excluded", messageSignal: null, diagnostic: errorDiagnostic({ statusCode: 409, message: "Changed." }, "completion-error") };
            call.apiResults = [{ index: 0, statusCode: 418, evidenceLevel: "intermediary-reported", errorCode: null, errorDiagnostic: at(418, "Short.", [{ statusCode: 451, message: "Why." }]) }];
        }, ["Structured result: 503; Text result: 429; The call's error: 409; Its result's error: 500; Its result's error, detail 1: 500; Its result's error, detail 2: 500. None replaces another.",
            "Returned status: 418; Its error: 418; Its error, detail 1: 451"]],
        ["nothing kept", call => { delete call.resultEvidence; delete call.startedAt; delete call.durationMs;
            call.failureEvidence = { version: 1, reason: "error-details-excluded", code: null, messageStatus: "text-excluded", messageSignal: null }; },
            ["WIRE didn't save the message.", "WIRE has no request ID for this call."], [CALL_ID, "Access denied"]],
        ["withheld as sensitive", call => { delete call.resultEvidence; call.failureEvidence = { version: 1, reason: "error-details-excluded", code: null, messageStatus: "sensitive-excluded",
            messageSignal: null, diagnostic: { version: 1, source: "completion-error", status: "sensitive-excluded" } }; },
            ["WIRE withheld the message as sensitive.", "WIRE withheld this error as sensitive and didn't keep any request ID from it."], [CALL_ID]],
        ["time without a zone", call => { call.startedAt = "2026-12-20 17:42"; }, ["Recorded without a time zone, so WIRE can't give the exact time."], ["12:42:10"]],
    ]) {
        const bundle = await buildSanitizedBundle([deniedRecord(change)], "a".repeat(64), failedOptions);
        for (const [file, text] of Object.entries(await savedText(bundle))) {
            const plain = text.replace(/\\([\\`*_[\]{}|])/g, "$1").replaceAll("&#39;", "'");
            for (const value of expected) assert.ok(plain.includes(value) || plain.includes(value.replace("Returned entry 1: Succeeded, HTTP 200", '"text":"Succeeded"')) || file.endsWith(".json") && /^Returned entry/.test(value), `${name}, ${file}: ${value}`);
            for (const value of absent) assert.ok(!plain.includes(value), `${name}, ${file} must not claim: ${value}`);
        }
        assert.equal(/Work IQ request ID<\/dt>/.test(bundle.previewHtml), /own ID for the whole call\./.test(bundle.previewHtml) && name !== "two IDs in one place", name);
        assert.doesNotMatch(bundle.previewHtml, /Source event timestamps are withheld/);
        if (name.startsWith("an entry's outcome")) assert.deepEqual(bundle.snapshot.failedCalls.calls[0].entries.map(value => value.rows[0].value), ["succeeded", "succeeded", "failed", null, "failed", null]);
        const restored = structuredClone(JSON.parse(bundle.files["product-report.json"]).failedCalls);
        assert.deepEqual(restored, JSON.parse(bundle.files["coverage-and-redaction-manifest.json"]).failedCalls);
    }
    const quiet = await buildSanitizedBundle([fixture("fine")], "a".repeat(64), failedOptions);
    assert.equal(Object.hasOwn(quiet.snapshot, "failedCalls"), false);
    assert.doesNotMatch(quiet.previewHtml, /failed-calls|Failed calls/);
    assert.match(quiet.previewHtml, /Source event timestamps are withheld/);
});

test("error messages off, edits and omissions leave a failed call's other facts and never pass for recorded wording", async () => {
    const first = await buildSanitizedBundle([deniedRecord()], "a".repeat(64), failedOptions), key = first.resultReview.find(copy => copy.kind === "error-message").key;
    for (const [options, reason] of [
        [{ resultText: false }, "Left out: error messages are turned off in this report."],
        [{ overrides: [{ key, omit: true }] }, "Left out by the report's author."],
        [{ overrides: [{ key, text: "I was refused." }] }, "I was refused. (reworded by the report's author, not the recorded wording)"],
    ]) {
        const bundle = await buildSanitizedBundle([deniedRecord()], "a".repeat(64), { ...failedOptions, ...options }), rows = failedRows(bundle);
        assert.equal(rows.reason.text, reason);
        assert.deepEqual([rows.status.value, rows.code.value, rows.startedAt.value, rows.requestId.value], [403, "accessDenied", "2026-12-20T17:42:10.000Z", CALL_ID]);
        for (const text of Object.values(await savedText(bundle))) assert.doesNotMatch(text, /Falcon plan/);
        assert.equal(bundle.messagesOff, options.resultText === false ? 1 : 0, "The page offers messages only where turning them on would add one");
    }
    const kept = await buildSanitizedBundle([deniedRecord()], "a".repeat(64), { ...failedOptions, resultText: false, overrides: [{ key, omit: true }] });
    assert.equal(kept.messagesOff, 0, "A message the person left out isn't offered back");
    const none = await buildSanitizedBundle([deniedRecord(call => { delete call.resultEvidence.diagnostic.message; call.resultEvidence.diagnostic.status = "not-supplied"; })], "a".repeat(64), { ...failedOptions, resultText: false });
    assert.equal(failedRows(none).reason.text, "The error has no message.");
});

test("a hidden word leaves every file, and a recorded name WIRE can't change is reported and can be left out", { timeout: 60000 }, async () => {
    const record = deniedRecord(call => { call.requestIds = { version: 1, call: [CALL_ID], error: [], entries: [] }; });
    const terms = ["Falcon", "nadia brook", "MANAGER", "accessDenied", CALL_ID], options = { ...failedOptions, title: "Falcon outage", promptMode: "original", manualTerms: terms };
    const bundle = await buildSanitizedBundle([record], "a".repeat(64), options);
    for (const [name, text] of Object.entries(await savedText(bundle))) for (const term of terms) assert.ok(!text.toLowerCase().includes(term.toLowerCase()), `${name}: ${term}`);
    assert.equal(failedRows(bundle).code.text, "Left out by the report's author.");
    assert.deepEqual(bundle.remainingWords, []);
    // Each word is looked for on its own, so one never brings back part of another, and titles follow the path.
    const owned = deniedRecord(call => { call.requestedApiPath = "/users/manager/messages"; call.requestArgs = { entityUrls: [call.requestedApiPath] }; });
    for (const manualTerms of [["users/manager"], ["users", "users/manager"], ["users/manager", "users"], ["s/man", "ager/mess"], ["anag"]]) {
        const paths = await buildSanitizedBundle([owned], "a".repeat(64), { ...failedOptions, formats: ["json", "html", "markdown"], manualTerms });
        for (const [name, text] of Object.entries(paths.files)) assert.doesNotMatch(text, /manager|m\[manual/i, `${name}: ${manualTerms}`);
    }
    // A recorded name leaves the readable files. The two files that keep it are named with the reason; the same word elsewhere goes from every file.
    const named = deniedRecord(call => { call.resultEvidence.diagnostic.message = "Fetch refused for Nadia."; });
    for (const [formats, files] of [[failedOptions.formats, ["json", "manifest"]], [["html"], ["manifest"]]]) {
        const left = await buildSanitizedBundle([named], "a".repeat(64), { ...failedOptions, formats, manualTerms: ["WorkIQ-fetch", "fetch refused"] });
        assert.deepEqual(left.remainingWords, [{ term: "WorkIQ-fetch", wording: false, files, names: [{ kind: "tool name", value: "workiq-fetch" }] }]);
        for (const [name, text] of Object.entries(await savedText(left))) {
            assert.equal(/workiq-fetch/i.test(text), name.endsWith(".json"), name);
            assert.doesNotMatch(text, /fetch refused/i, name);
        }
    }
    const dated = await buildSanitizedBundle([record], "a".repeat(64), { ...failedOptions, manualTerms: ["America/New_York", "42:10"] });
    assert.deepEqual(dated.remainingWords.map(({ term, files }) => [term, files]), [["America/New_York", ["json", "manifest"]]], "The start time goes from every file; the report's own time zone stays in two");
    for (const [name, text] of Object.entries(await savedText(dated))) { assert.doesNotMatch(text, /42:10/, name); assert.equal(text.includes("America/New_York"), name.endsWith(".json"), name); }
});

test("leaving out, hiding or rewording a code removes it from every file, with messages on or off, and changes no count", { timeout: 60000 }, async () => {
    const coded = (callCode, resultCode, entryCode) => deniedRecord(call => {
        const result = errorDiagnostic({ code: resultCode ?? callCode, message: "Refused." }, "result-error");
        call.resultEvidence.diagnostic = result;
        if (resultCode) call.failureEvidence = { version: 1, reason: "error-code-recorded", code: callCode, messageStatus: "text-excluded", messageSignal: null, diagnostic: errorDiagnostic({ code: callCode, message: "Bad call." }, "completion-error") };
        if (entryCode) { delete call.resultEvidence; call.failureEvidence = { version: 1, reason: "error-code-recorded", code: entryCode, messageStatus: "text-excluded", messageSignal: null };
            call.apiResults = [{ index: 0, statusCode: null, errorCode: entryCode, evidenceLevel: "intermediary-reported", errorDiagnostic: errorDiagnostic({ code: entryCode }, "result-error") }]; }
    });
    const formats = ["json", "html", "markdown"], shape = bundle => [bundle.snapshot.summary.takeaways, bundle.snapshot.resultFacts.calls.map(call => call.observations.map(reportObservationHasError))];
    for (const [name, record] of [["call and result agree", coded("AccessDenied")], ["they differ", coded("AccessDenied", "BadRequest")], ["only an entry has one", coded(null, null, "AccessDenied")]]) for (const resultText of [true, false]) {
        const build = options => buildSanitizedBundle([record], "a".repeat(64), { ...failedOptions, formats, resultText, ...options });
        const whole = await build({}), keys = (await build({ resultText: true })).resultReview.filter(copy => copy.kind === "error-code" && copy.original === "AccessDenied" && (name !== "only an entry has one" || copy.entryIndex === 0)).map(copy => copy.key);
        assert.ok(keys.length && whole.files["product-report.json"].includes("AccessDenied"), name);
        for (const [choice, options] of [["hidden", { manualTerms: ["accessdenied"] }], ["left out", { overrides: keys.map(key => ({ key, omit: true })) }], ["reworded", { overrides: keys.map(key => ({ key, omit: false, text: "BadRequest" })) }]]) {
            const bundle = await build(options), label = `${name}, ${choice}, messages ${resultText}`, code = failedRows(bundle).code.text;
            for (const [file, text] of Object.entries(bundle.files)) assert.doesNotMatch(text, /AccessDenied/, `${label}: ${file}`);
            assert.deepEqual(shape(bundle), shape(whole), label);
            if (name === "they differ") assert.match(code, choice === "reworded" ? /^The call: BadRequest \(changed by the report's author\); Its result: BadRequest\. The recorded codes differ\./ : /^The call: Left out by the report's author; Its result: BadRequest\. The recorded codes differ\./, label);
            for (const file of ["product-report.html", "product-report.md"]) assert.match(bundle.files[file], /Recorded details, with changes marked/, label);
        }
    }
});
test("an error is called the call's or its result's only when the record proves it, in every format", { timeout: 60000 }, async t => {
    const error = (source, statusCode = 409, extra = {}) => errorDiagnostic({ statusCode, message: "Refused.", ...extra }, source), ids = { version: 1, call: [], error: [], entries: [] };
    const shape = ({ own, other, content = "body-excluded", kept, status = null, flag = null, evidence = true, entry }) => call => {
        call.resultEvidence = { version: 1, source: "sdk-result", applicationError: flag, statusCode: status, contentStatus: content, resultCount: null, ...(other ? { diagnostic: other } : {}) };
        if (!evidence) delete call.resultEvidence;
        if (own) call.failureEvidence = { version: 1, reason: "error-details-excluded", code: null, messageStatus: "text-excluded", messageSignal: null, diagnostic: own };
        if (kept) call.requestIds = ids;
        if (entry) call.apiResults = [{ index: 0, statusCode: 403, errorCode: null, evidenceLevel: "intermediary-reported", errorDiagnostic: entry }];
    };
    const wrapped = error("workiq-error-json"), plain = error("completion-error"), proven = [["call", "result"]];
    for (const [name, options, status, channels = [[]]] of [
        ["only the result had an error", { own: error("result-error", 409, { details: [{ statusCode: 451, message: "Why." }] }) }, "Its result's error: 409; Its result's error, detail 1: 451"],
        ["the result's own text", { own: error("mcp-result-text") }, "HTTP 409 (its result's error)"],
        ["no result was supplied", { own: plain, content: "not-supplied" }, "HTTP 409 (the call's error)"],
        ["an error written from either side", { own: plain }, "HTTP 409"],
        ["a wrapped error from either side", { own: wrapped }, "HTTP 409"],
        ["a wrapped error with the call's ID record", { own: wrapped, kept: true }, "HTTP 409 (the call's error)"],
        ["an older record with no result facts", { own: error("completion-error", 409, { details: [{ statusCode: 451, message: "Why." }] }), evidence: false }, "Recorded error: 409; Recorded error, detail 1: 451"],
        ["a source WIRE doesn't write", { own: error("native-tool-error"), content: "not-supplied" }, "HTTP 409"],
        ["both, and they differ", { own: wrapped, other: error("result-error", 500) }, "The call's error: 409; Its result's error: 500. Neither replaces the other.", proven],
        ["both, wrapped and different", { own: plain, other: error("workiq-error-json", 500) }, "The call's error: 409; Its result's error: 500. Neither replaces the other.", proven],
        ["one of the two can't be named", { own: error("native-tool-error"), other: error("result-error", 500) }, "Recorded error: 409; Its result's error: 500. Neither replaces the other.", [["result"]]],
        ["both, exactly the same", { own: wrapped, other: wrapped }, "HTTP 409 (the call's error; its result's error)"],
        ["a plain status that could be either's", { own: wrapped, status: 503 }, "Recorded status: 503; Recorded error: 409. Neither replaces the other."],
        ["a plain status on the call's error response", { own: wrapped, status: 503, kept: true }, "The call's error response: 503; The call's error: 409. Neither replaces the other."],
        ["a plain status beside the tool's own flag", { own: plain, status: 503, flag: true }, "The tool's result: 503; Recorded error: 409. Neither replaces the other."],
        ["a plain status beside an entry the result returned", { own: plain, status: 503, entry: error("result-error", 403) }, "The tool's result: 503; Recorded error: 409. Neither replaces the other."],
        ["a plain status on a result too large to keep", { own: plain, status: 503, content: "size-excluded" }, "The tool's result: 503; Recorded error: 409. Neither replaces the other."],
        ["a plain status with an error only the result had", { own: error("result-error"), status: 503 }, "The tool's result: 503; Its result's error: 409. Neither replaces the other."],
    ]) {
        const bundle = await buildSanitizedBundle([deniedRecord(shape(options))], "a".repeat(64), failedOptions), rows = bundle.snapshot.failedCalls.calls[0].rows;
        assert.equal(rows.find(row => row.name === "status").text, status, name);
        assert.deepEqual([rows.filter(row => row.name === "reason").map(row => row.channel).filter(Boolean)], channels, name);
        for (const [file, text] of Object.entries(await savedText(bundle))) assert.ok(text.replaceAll("&#39;", "'").includes(status), `${name}: ${file}`);
        const hidden = await buildSanitizedBundle([deniedRecord(shape(options))], "a".repeat(64), { ...failedOptions, formats: ["html", "markdown", "json"], manualTerms: ["409"] });
        for (const file of ["product-report.html", "product-report.md"]) assert.doesNotMatch(hidden.files[file].replace(/<[^>]*>/g, " "), /(?<![\w-])409(?![\w-])/, `${name}: hidden in ${file}`);
    }
    // Codes that disagree use the same names, and the headline and pattern table don't call an unproven status the result's.
    const coded = await buildSanitizedBundle([deniedRecord(shape({ own: error("workiq-error-json", 409, { code: "Aa" }), other: error("result-error", 409, { code: "Bb" }) }))], "a".repeat(64), { ...failedOptions, formats: ["json"] });
    assert.match(failedRows(coded).code.text, /^The call: Aa; Its result: Bb\./);
    const { context } = await privateFixture(t, [deniedRecord(shape({ own: wrapped, status: 503, kept: true }))]), state = await loadBoardState(context);
    const shown = await createExportController(context).preview("source", undefined, { ...failedOptions, formats: ["html"], dateSelection: { range: "capture" }, reportFocus: { version: 1, preset: "errors", outcome: "errors", services: [] } }, { kind: "all", revision: state.revision });
    assert.match(shown.previewHtml, /<h2>workiq-fetch · status 503<\/h2>/); assert.match(shown.previewHtml, /Reported status/); assert.doesNotMatch(shown.previewHtml, /result status/i);
});

test("a hidden status leaves the readable files wherever it was recorded, with the right notice, and changes no count", { timeout: 60000 }, async t => {
    const error = (statusCode, details) => errorDiagnostic({ message: "Refused.", statusCode, details }, "result-error"), other = errorDiagnostic({ code: "failure", message: "Closed." }, "completion-error");
    const entry = (statusCode, diagnostic) => call => { delete call.resultEvidence; call.apiResults = [{ index: 0, statusCode, evidenceLevel: "intermediary-reported", errorCode: null, errorDiagnostic: diagnostic }]; };
    const result = (diagnostic, own) => call => { call.resultEvidence.statusCode = null; call.resultEvidence.diagnostic = diagnostic;
        if (own) call.failureEvidence = { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null, diagnostic: own }; };
    for (const [name, change] of [["the tool", call => { call.resultEvidence.statusCode = 418; }], ["the call's error", result(error(418))], ["the result's error beside the call's", result(error(418), other)],
        ["a detail in the call's error", result(error(null, [{ statusCode: 418, message: "Why." }]))], ["an entry", entry(418, error())], ["an entry's error", entry(null, error(418))], ["a detail in an entry's error", entry(403, error(null, [{ statusCode: 418, message: "Why." }]))]])
        for (const resultText of [true, false]) {
            const build = options => buildSanitizedBundle([deniedRecord(change)], "a".repeat(64), { ...failedOptions, resultText, ...options });
            const whole = await build({}), hidden = await build({ manualTerms: ["418"] }), label = `${name}, messages ${resultText}`, facts = bundle => bundle.snapshot.resultFacts;
            for (const [file, text] of Object.entries(await savedText(whole))) assert.match(text, /(?<![\w-])418(?![\w-])/, `${label}: ${file} shows it`);
            for (const [file, text] of Object.entries(await savedText(hidden))) assert.equal(/(?<![\w-])418(?![\w-])/.test(text.replace(/<[^>]*>/g, " ")), file.endsWith(".json"), `${label}: ${file}`);
            assert.deepEqual(hidden.remainingWords, [{ term: "418", names: [{ kind: "status", value: "418" }], wording: false, files: ["json", "manifest"] }], label);
            assert.deepEqual([facts(hidden), hidden.snapshot.summary, hidden.snapshot.failedCalls], [facts(whole), whole.snapshot.summary, whole.snapshot.failedCalls], label);
        }
    // The headline can't say no status was saved when the call's details show one.
    const preset = { version: 1, preset: "errors", outcome: "errors", services: [] }, { context } = await privateFixture(t, [deniedRecord(call => { result(error(500), other)(call); call.resultEvidence.applicationError = null; })]), state = await loadBoardState(context);
    const shown = await createExportController(context).preview("headline", undefined, { ...failedOptions, formats: ["html"], dateSelection: { range: "capture" }, reportFocus: preset }, { kind: "all", revision: state.revision });
    assert.match(shown.previewHtml, /<h2>workiq-fetch · failed<\/h2>/);
});

test("a code left out of one call never reaches, or misses, another that shares its call ID", async () => {
    const coded = (id, chat, code, completion) => deniedRecord((call, record) => { record.sourceSessionId = chat; record.userPrompt.sourceEventId = "asked-" + id;
        Object.assign(call, { toolCallId: "call-1", startEventId: "start-" + id, completionEventId: completion }); delete call.resultEvidence;
        call.apiResults = [{ index: 0, statusCode: 403, errorCode: code, evidenceLevel: "intermediary-reported", errorDiagnostic: errorDiagnostic({ code, message: "No." }, "result-error") }]; }, id);
    const twice = coded("one", "alpha", "BadRequest", "end-one"), same = { ...structuredClone(twice), scenarioId: "second-owner" };
    for (const [name, records, expected, held] of [
        ["another chat", [coded("one", "alpha", "AccessDenied", "end-one"), coded("two", "beta", "BadRequest", "end-two")], ["AccessDenied", "[left out]"], 0],
        ["one call in two interactions", [twice, same], ["[left out]", "[left out]"], 0],
        ["another completion", [twice, coded("two", "alpha", "AccessDenied", "end-two")], ["[left out]", "[left out]"], 1],
        ["a completion that wasn't kept", [twice, coded("two", "alpha", "AccessDenied", null)], ["[left out]", "[left out]"], 1],
    ]) for (const resultText of [true, false]) {
        const build = options => buildSanitizedBundle(records, "a".repeat(64), { ...failedOptions, formats: ["json", "html"], ...options }), codes = bundle => bundle.records.map(record => record.toolCalls[0].apiResults[0].errorCode);
        const whole = await build({}), overrides = whole.resultReview.filter(copy => copy.kind === "error-code" && copy.original === "BadRequest").map(copy => ({ key: copy.key, omit: true }));
        assert.ok(overrides.length && !codes(whole).includes("[left out]"), "Without a choice, nothing is held back");
        const left = await build({ resultText, overrides });
        assert.deepEqual([codes(left), left.codesHeld], [expected, held], `${name}, messages ${resultText}`);
        for (const [file, text] of Object.entries(left.files)) assert.doesNotMatch(text, /BadRequest/, `${name}: ${file}`);
    }
});

test("a period report shows the failed calls each period measures, and hiding a word covers both", { timeout: 60000 }, async t => {
    const records = ["2026-10-01", "2026-10-02"].map((day, index) => {
        const record = deniedRecord(call => { call.startedAt = `${day}T12:00:00.000Z`; call.apiResults = [{ index: 0, statusCode: null, evidenceLevel: "intermediary-reported", errorCode: null, errorDiagnostic: errorDiagnostic({ statusCode: 451, message: "No." }, "result-error") }]; call.requestIds = { version: 1, call: [[CALL_ID, ENTRY_ID][index]], error: [], entries: [] }; }, "period-" + index);
        record.capturedAt = `${day}T12:00:00.000Z`;
        return record;
    });
    const { context } = await privateFixture(t, records), state = await loadBoardState(context), reports = createExportController(context);
    for (const layer of ["tool", "reported-api"]) {
        const value = buildPeriodComparison(state, { schemaVersion: 1, expectedRevision: state.revision, scenarioIds: records.map(record => record.scenarioId), withinServices: [],
            options: { layer, filters: { scope: "all" }, timeContext: { timeZone: "UTC", locale: "en-US" } },
            periods: { baseline: { from: "2026-10-01", to: "2026-10-01" }, later: { from: "2026-10-02", to: "2026-10-02" } } });
        const preview = await reports.preview("period", undefined, { formats: ["json", "html", "markdown", "pdf"], ...(layer === "tool" ? { resultText: true } : {}),
            manualTerms: ["Falcon", "accessDenied", "451"], timeContext: value.timeContext }, undefined, value);
        assert.equal(preview.snapshot.failedCalls?.calls.length, layer === "tool" ? 2 : undefined, layer);
        for (const [name, bytes] of Object.entries(preview.files)) {
            const text = (await fileText(name, bytes?.encoding ? Buffer.from(bytes.data, "base64") : bytes)).replace(/\s+/g, " ");
            assert.doesNotMatch(text, /Falcon|accessDenied/i, name);
            if (layer !== "tool") continue;
            assert.equal(/\b451\b/.test(text), name.endsWith(".json"), name);
            assert.ok(text.includes(CALL_ID) && text.includes(ENTRY_ID), name);
            const order = ["Period A: failed calls", CALL_ID, "Period B: failed calls", ENTRY_ID].map(part => text.indexOf(part));
            if (!name.endsWith(".json")) assert.deepEqual(order, order.toSorted((a, b) => a - b), name);
        }
    }
});
test("live period result facts and reviewed period files preserve the exact call cohorts", async t => {
    const records = [false, true].map((flag, index) => {
        const record = sourceRecord(flag);
        record.scenarioId += index;
        record.capturedAt = `2026-10-0${index + 1}T12:00:00.000Z`;
        record.toolCalls[0].toolCallId += index;
        record.toolCalls[0].startEventId += index;
        record.toolCalls[0].startedAt = record.capturedAt;
        return record;
    });
    const { context } = await privateFixture(t, records), state = await loadBoardState(context);
    const value = buildPeriodComparison(state, { schemaVersion: 1, expectedRevision: state.revision,
        scenarioIds: records.map(record => record.scenarioId), withinServices: [],
        options: { layer: "tool", filters: { scope: "all" }, timeContext: { timeZone: "UTC", locale: "en-US" } },
        periods: { baseline: { from: "2026-10-01", to: "2026-10-01" }, later: { from: "2026-10-02", to: "2026-10-02" } } });
    assert.equal(value.periods.baseline.resultFacts.calls.length, 1);
    assert.equal(value.periods.later.resultFacts.calls.length, 1);
    assert.equal(value.resultComparison.groups[0].applicationErrorDelta, 100);
    const reports = createExportController(context), owner = "period-result-owner";
    const preview = await reports.preview(owner, undefined, { promptMode: "none", resultText: true,
        timeContext: value.timeContext, formats: ["json", "html", "markdown", "pdf"] }, undefined, value);
    assert.equal(preview.snapshot.resultFacts, undefined, "The text-copy union is not a third measured population");
    assert.deepEqual(preview.snapshot.periodComparison.resultComparison, value.resultComparison);
    for (const [name, bytes] of Object.entries(preview.files)) {
        const data = typeof bytes === "object" && bytes.encoding === "base64" ? Buffer.from(bytes.data, "base64") : bytes;
        const text = await fileText(name, data);
        assert.match(text, /application/i, name);
        assert.match(text, /Required scope/, name);
    }
    await reports.review(owner, preview.previewId, true, value.timeContext);
    const saved = await reports.confirm(owner, preview.previewId, true, value.timeContext);
    const file = await readSavedArtifactFile(context, await loadBoardState(context), saved.bundle.bundleId, "report", "json");
    assert.equal(JSON.parse(file.bytes).periodComparison.resultComparison.groups[0].applicationErrorDelta, 100);
});

test("returned API entries keep their own statuses, error copies and original positions across report comparison", async () => {
    const before = sourceRecord(null), after = sourceRecord(null);
    for (const [record, status] of [[before, 200], [after, 403]]) {
        record.toolCalls[0].resultEvidence.resultCount = 2;
        record.toolCalls[0].apiResults = resultMetadata(JSON.stringify({ results: [
            { status: 200, body: { value: [{ invented: 1 }, { invented: 2 }], "@odata.count": 91,
                "@odata.nextLink": "https://invented.invalid/next" } },
            { status, ...(status === 403 ? { error: { code: "AccessDenied", message: "Entry-specific permission is missing." } } : {}) },
        ] }));
    }
    const projection = record => projectReportResults([record], "a".repeat(64)).facts;
    const old = projection(before), current = projection(after);
    const comparison = compareReportResultFacts(old, current);
    assert.equal(comparison.shared.changedTypedFacts, 1);
    assert.equal(comparison.groups[0].applicationErrorDelta, null);
    assert.equal(current.calls[0].completion, "succeeded");
    assert.deepEqual(current.calls[0].observations[0].returnedEntries.map(entry => entry.statusCode), [200, 403]);
    assert.equal(current.calls[0].observations[0].resultCount, 2);
    assert.doesNotMatch(JSON.stringify(current), /odata|invented|Entry-specific/);
    assert.equal(current.calls[0].observations[0].returnedEntries[0].itemCount, undefined);
    const bundle = await buildSanitizedBundle([after], "a".repeat(64), { promptMode: "none", resultText: true, formats: ["json", "html", "markdown", "pdf"] });
    assert.equal(bundle.snapshot.resultText.copies[0].entryIndex, 1);
    for (const [name, bytes] of Object.entries(bundle.files)) {
        const text = await fileText(name, bytes);
        assert.match(text, /Entry-specific permission/, name);
        if (!name.endsWith(".json")) assert.match(text, /returned API entry 2|Returned API entry 2/, name);
    }
    const altered = structuredClone(current);
    altered.calls[0].observations[0].returnedEntries[1].index = 0;
    assert.throws(() => validateReportResultFacts(altered), /Invalid frozen result/);
});

test("result-text size and count limits refuse rather than silently dropping disclosure copies", () => {
    for (const [count, message] of [[3001, "Recorded error detail."], [600, "Recorded error detail. ".repeat(350)]]) {
        const sources = Array.from({ length: count }, (_, index) => ({
            memberRef: "record-" + "a".repeat(32), observationRef: "result-observation-" + index.toString(16).padStart(16, "0"),
            source: "github-copilot", diagnostic: { version: 1, source: "completion-error", status: "recorded", message },
        }));
        assert.throws(() => projectReportResultText({ sources }, "a".repeat(64), { resultText: true }), /3000-copy or 4 MiB limit/);
        assert.equal(projectReportResultText({ sources }, "a".repeat(64), { resultText: false }).frozen, null);
    }
});
