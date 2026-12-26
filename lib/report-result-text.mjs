import { projectReportCopy } from "./prompt-projection.mjs";
import { reportContextRef } from "./report-ref.mjs";
import { retainedErrorDiagnostic, errorDiagnostic } from "./failure-details.mjs";
import { normalizeResultEvidence } from "./result-evidence.mjs";
import { BoardError } from "./store.mjs";
import { RESULT_TEXT_LIMITS, resultTextCoverage, validateReportResultText } from "./report-result-text-shape.mjs";
import { resultCohortFacts, freezeReportResultFacts, hasRecordedErrorDetail } from "./report-result-contract.mjs";

const CODE = /^-?[A-Za-z0-9_.-]{1,100}$/, httpError = value => value >= 400;

// Decides once what a report says about each recorded error text and code, from the calls it measures and the person's
// choices. Every format, count label and file reads this. Codes are decided even when error messages are off.
export function projectReportResultText(projection, key, options) {
    const on = options.resultText === true, choices = new Map((options.overrides ?? []).map(edit => [edit.key, edit]));
    const entries = new Map(), repeated = new Map();
    let bytes = 0;
    const keyOf = (observationRef, kind, index, entryIndex, channel) =>
        reportContextRef(key, "result-copy", JSON.stringify([observationRef, entryIndex, kind, index, ...(channel ? [channel] : [])]));
    function add(source, kind, index, label, original, sourceStatus, entryIndex = null, channel = null) {
        const copyKey = keyOf(source.observationRef, kind, index, entryIndex, channel), existing = entries.get(copyKey);
        if (existing) {
            if (on && (existing.original !== original || existing.source !== source.source || existing.sourceStatus !== sourceStatus)) {
                throw new BoardError("Retained result-text variants conflict. Narrow the selection; no text was substituted.", 422);
            }
            if (!existing.memberRefs.includes(source.memberRef)) existing.memberRefs.push(source.memberRef);
            return copyKey;
        }
        bytes += Buffer.byteLength(original ?? "");
        if (on && (entries.size >= RESULT_TEXT_LIMITS.copies || bytes > RESULT_TEXT_LIMITS.bytes)) {
            throw new BoardError("Result-text copies exceed the 3000-copy or 4 MiB limit. Narrow the report or turn off result text.", 422);
        }
        entries.set(copyKey, { key: copyKey, memberRefs: [source.memberRef], observationRef: source.observationRef,
            source: source.source, kind, index, entryIndex, label, original, sourceStatus,
            status: original === null ? "unavailable" : "full" });
        return copyKey;
    }
    for (const source of projection.sources) {
        const result = normalizeResultEvidence(source.resultEvidence);
        const diagnostic = retainedErrorDiagnostic(source.diagnostic ?? result?.diagnostic);
        function addDiagnostic(value, entryIndex = null, channel = null) {
            add(source, "error-message", 0, channel ? "Recorded result error" : "Recorded error", value.message ?? null, value.status, entryIndex, channel);
            for (const [index, detail] of (value.details ?? []).entries()) {
                if (detail.message) add(source, "error-detail", index, channel ? "Result error detail" : "Error detail", detail.message, value.status, entryIndex, channel);
                if (detail.code != null) add(source, "error-code", index + 1, channel ? "Recorded result error code" : "Recorded error code", String(detail.code), value.status, entryIndex, channel);
            }
            if (value.code != null) add(source, "error-code", 0, channel ? "Recorded result error code" : "Recorded error code", String(value.code), value.status, entryIndex, channel);
        }
        if (diagnostic) {
            addDiagnostic(diagnostic);
        } else if (source.legacyFailure?.version === 1 && source.legacyFailure.reason === "error-code-recorded") {
            const screened = errorDiagnostic({ code: source.legacyFailure.code }, "completion-error");
            // With nothing recorded for the call itself, this code may only repeat its entries'. It goes when they all do.
            if (screened.code != null) repeated.set(add(source, "error-code", 0, "Recorded error code", String(screened.code), "not-retained"),
                (source.returnedEntries ?? []).filter(entry => String(retainedErrorDiagnostic(entry.errorDiagnostic)?.code) === String(screened.code)).map(entry => keyOf(source.observationRef, "error-code", 0, entry.index)));
        }
        if (source.diagnostic && result?.diagnostic
            && JSON.stringify(diagnostic) !== JSON.stringify(result.diagnostic)) addDiagnostic(result.diagnostic, null, "result-error");
        if (result?.description && options.resultTextKind !== "errors") {
            add(source, "source-description", 0, "Source description", result.description.text || null, result.description.status);
        }
        for (const entry of source.returnedEntries ?? []) {
            const diagnostic = retainedErrorDiagnostic(entry.errorDiagnostic);
            if (diagnostic) addDiagnostic(diagnostic, entry.index);
        }
    }
    const masked = { ...options, promptMode: "masked" }, project = (entry, choice) => projectReportCopy(entry, masked, choice);
    for (const [copyKey, sameCode] of repeated) if (!choices.has(copyKey) && sameCode.length
        && sameCode.every(other => disclosedCode(project(entries.get(other), choices.get(other))).state !== "recorded")) choices.set(copyKey, { key: copyKey, omit: true });
    const messages = [...entries.values()].filter(entry => entry.kind !== "error-code");
    const review = new Map([...entries.values()].filter(entry => on || entry.kind === "error-code").map(entry => [entry.key, project(entry, choices.get(entry.key))]));
    const copies = on ? [...review.values()].map(({ original, segments, edited, ...copy }) => copy) : [];
    const copyOf = (observationRef, kind, index, entryIndex = null, channel = null) => review.get(keyOf(observationRef, kind, index, entryIndex, channel));
    function code(observationRef, value, index = 0, entryIndex = null, channel = null) {
        const copy = copyOf(observationRef, "error-code", index, entryIndex, channel);
        return disclosedCode(copy?.original === String(value) ? copy : project({ original: String(value) }));
    }
    const gone = (...fact) => ["left-out", "edited"].includes(code(...fact).state);
    function facts(value) {
        let changed = false;
        function fact(item, observationRef, entryIndex) {
            if (item.errorCode === null || !gone(observationRef, item.errorCode, 0, entryIndex)) return item;
            changed = true;
            const next = { ...item, errorCode: null, errorCodeStatus: "withheld" };
            // Leaving out the only sign of an error still says there was one, so the counts stay as recorded.
            return hasRecordedErrorDetail(next) || [next.statusCode, next.errorStatusCode, ...Object.values(next.statusConflict ?? {})].some(httpError)
                ? next : { ...next, diagnosticStatus: "redacted" };
        }
        const calls = value.calls.map(call => ({ ...call, observations: call.observations.map(observation => {
            const next = { ...fact(observation, observation.ref, null), returnedEntries: observation.returnedEntries?.map(entry => fact(entry, observation.ref, entry.index)) ?? null };
            if (hasRecordedErrorDetail(next) || next.returnedEntries?.some(hasRecordedErrorDetail)) next.errorDetailVersion = 1;
            return next;
        }) }));
        return changed ? freezeReportResultFacts(calls, value.namespace) : value;
    }
    // The record's own rows for the same returned entries. A call ID is only unique in its chat, and one call can have two
    // completions, so a row uses a choice only from its exact call. Otherwise a code choice it can't be matched to holds its codes back.
    const chosen = [...choices].some(([copyKey, edit]) => review.get(copyKey)?.kind === "error-code" && (edit.omit === true || edit.text !== undefined));
    let held = 0;
    function record(shown, { sourceSessionId, toolCalls = [] }) {
        return { ...shown, toolCalls: shown.toolCalls.map((tool, index) => {
            const call = toolCalls[index], same = projection.sources.filter(value => value.call && sourceSessionId && value.sourceSessionId === sourceSessionId
                && call.completionEventId && value.call.completionEventId === call.completionEventId
                && ["toolCallId", "startEventId"].some(field => call[field] && value.call[field] === call[field]));
            const source = projection.sources.find(value => value.call === call) ?? (same.length === 1 ? same[0] : null);
            return { ...tool, apiResults: tool.apiResults.map((entry, at) => {
                const { errorCode, index: place } = call.apiResults[at];
                if (entry.errorCode === null) return entry;
                const left = gone(source?.observationRef ?? null, errorCode, 0, place), copy = source && copyOf(source.observationRef, "error-code", 0, place);
                const unsettled = !left && chosen && source?.call !== call && copy?.original !== String(errorCode);
                if (unsettled) held++;
                return left || unsettled ? { ...entry, errorCode: "[left out]" } : entry;
            }) };
        }) };
    }
    return { code, held: () => held, copyOf, facts, record, review: [...review.values()],
        // Calls whose saved wording is out of the report only because error messages are off.
        off: new Set(on ? [] : messages.filter(entry => entry.original !== null && choices.get(entry.key)?.omit !== true).flatMap(entry => entry.memberRefs)),
        frozen: on ? validateReportResultText({ version: 1, mode: "masked", copies, coverage: resultTextCoverage(copies) }, projection.facts) : null };
}

// A recorded code after the person's choices and the privacy screen.
function disclosedCode(copy) {
    if (copy.omitted || copy.representation !== "edited-copy" && copy.changes.some(change => change.category === "manual")) return { state: "left-out" };
    if (copy.representation === "edited-copy") return { state: "edited", text: copy.text };
    return CODE.test(copy.text) && !copy.changes.length ? { state: "recorded", text: copy.text } : { state: "withheld" };
}

export function projectComparisonResultText(loaded, options, comparison) {
    if (options.resultText !== true) return null;
    if (comparison?.schemaVersion !== 1) throw new TypeError("Saved result copies require a source-qualified comparison.");
    const selected = resultCohortFacts(loaded[0].resultFacts, loaded[1].resultFacts, options.cohort, comparison);
    let copies = 0, bytes = 0;
    const sources = loaded.map((source, index) => {
        const facts = selected?.[index ? "later" : "baseline"];
        if (!selected || !facts) return { report: source.reference, resultText: null, reason: "cohort-unqualified" };
        const unavailableSources = selected.unavailableSources[index ? "later" : "baseline"];
        if (unavailableSources.length && !facts.calls.length) return { report: source.reference, resultText: null, reason: "cohort-unqualified" };
        if (!source.resultText) return { report: source.reference, resultText: null, reason: "not-in-source-report" };
        const members = new Set(facts.calls.map(call => call.ref));
        const projected = source.resultText.copies.flatMap(copy => {
            const memberRefs = copy.memberRefs.filter(ref => members.has(ref));
            if (!memberRefs.length) return [];
            const next = structuredClone({ ...copy, memberRefs });
            if (copy.text !== null) {
                const masked = projectReportCopy({ ...copy, original: copy.text }, { ...options, promptMode: "masked", overrides: [] });
                next.text = masked.text;
                next.changes.push(...masked.changes);
            }
            copies++; bytes += Buffer.byteLength(next.text ?? "");
            return [next];
        });
        const resultText = validateReportResultText({ version: 1, mode: "masked", copies: projected, coverage: resultTextCoverage(projected) }, facts);
        return { report: source.reference, resultText, reason: null, ...(unavailableSources.length ? { unavailableSources } : {}) };
    });
    if (copies > RESULT_TEXT_LIMITS.copies || bytes > RESULT_TEXT_LIMITS.bytes) throw new BoardError("Comparison result text exceeds the copy limit. Turn off result text or use smaller source reports.", 422);
    return { version: 1, mode: "masked", cohort: options.cohort, sources };
}
