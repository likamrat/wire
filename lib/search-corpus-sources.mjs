import { lstat } from "node:fs/promises";
import { BOARD_ID } from "./evidence.mjs";
import { loadBoardState, exclusiveBoard, mergeEvidenceWithState, resolveDataDir } from "./store.mjs";
import { safeDeletionFile } from "./deletion-storage.mjs";
import { buildActivitySelection } from "./activity-analytics.mjs";
import { cachedAssessmentModel } from "./assessment-read-model.mjs";
import { assessmentError, readRetainedResponse } from "./assessment.mjs";
import { artifactIndexFingerprint, readSavedReportFile, readSavedComparison, savedArtifact } from "./report-artifacts.mjs";
import { extractReportFile, ReportContentError } from "./search-corpus-report-content.mjs";
import { PdfCorpusError } from "./search-corpus-pdf.mjs";
import { retainedPromptStatus, textFindings } from "./privacy.mjs";
import { promptAuthorship, promptAvailabilityFields } from "./prompt-authorship.mjs";
import { createRequestContext } from "../web/request-context.mjs";
import { createCallInvestigation } from "../web/call-investigation.mjs";
import { createSettingsNavigation } from "../web/settings-navigation.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { corpusHash, corpusId, corpusText, comparisonDocumentText, freezeCorpus, retainedTextTitle } from "./search-corpus-content.mjs";
import { retainedErrorDiagnostic } from "./failure-details.mjs";
import { normalizeResultEvidence } from "./result-evidence.mjs";

const settings = createSettingsNavigation();
const context = createRequestContext(), calls = createCallInvestigation();
const results = createRecordedResults();
function diagnosticText(value) {
    const diagnostic = retainedErrorDiagnostic(value);
    return diagnostic ? [diagnostic.code, diagnostic.statusCode, diagnostic.message,
        ...(diagnostic.details ?? []).flatMap(detail => [detail.code, detail.statusCode, detail.message])]
        .filter(value => value !== null && value !== undefined).join("\n") : "";
}
const hashPattern = /^[a-f0-9]{64}$/;
const artifactPattern = /^export-[a-f0-9-]{36}$/;
const cleanIdentity = value => typeof value === "string" && value.length > 0 && !/[\u0000-\u001f\\/?#]/.test(value)
    && !/^(?:[a-z]:|https?:|file:)/i.test(value)
    && !textFindings(value).some(item => item.mandatory);
// Retained identifiers and facet names are Search navigation descriptors, never HTTP hrefs.
const privateRoute = (view, parameters) => `#${view}?${new URLSearchParams(parameters)}`;

export class CorpusSourceError extends Error {
    constructor(code) { super(`Search corpus unavailable (${code}).`); this.code = code; }
}

export function projectSavedSearchTitle(document, extractedTitle) {
    if (!Object.hasOwn(document, "canonicalTitle")) return extractedTitle;
    const title = document.canonicalTitle;
    if (typeof title !== "string" || !title.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(title)) {
        throw new CorpusSourceError("invalid-canonical-title");
    }
    return title;
}

export function corpusErrorCode(error) {
    if (error instanceof CorpusSourceError || error instanceof ReportContentError || error instanceof PdfCorpusError) return error.code;
    if (/^wire_access_/.test(error.code ?? "")) return error.code;
    if (["ENOENT", "ENOTDIR"].includes(error.code) || error.status === 404) return "missing";
    if (["EACCES", "EPERM"].includes(error.code)) return "inaccessible";
    if (error.status === 403) return "unauthorized";
    if (error.status === 503) return "cleanup-pending";
    if (error.status === 409 || /^stale-/.test(error.code ?? "")) return "stale-or-integrity";
    if (error instanceof SyntaxError || error instanceof TypeError || error.status === 422) return "corrupt-or-unsupported";
    return "read-failed";
}

function entry(kind, identity, { title, content, source, target, coverage = {}, hasCanonicalTitle = false }) {
    if (!hashPattern.test(source.revision)) throw new CorpusSourceError("invalid-source-revision");
    const text = corpusText(content), safeTitle = hasCanonicalTitle && ["report", "comparison"].includes(kind) ? title
        : ["interaction", "context", "reply"].includes(kind) ? retainedTextTitle(text, corpusText(title)) : corpusText(title);
    const item = {
        id: corpusId(kind, identity), type: kind,
        category: ({ interaction: "Interactions", context: "Conversation context", reply: "Retained replies",
            action: "Recorded actions", tool: "Tools", service: "Services", report: "Saved reports",
            comparison: "Saved comparisons", view: "Views", setting: "Settings" })[kind],
        title: safeTitle, content: text, excerpt: text, contentHash: corpusHash(text),
        source, target, coverage,
    };
    item.revision = corpusHash(item);
    return freezeCorpus(item);
}

const views = [
    ["analyze", "Analyze", "Recorded activity and interactions", "/"],
    ["calls", "Activity", "Recorded calls and their exact action details inside each interaction", "/", "activityView"],
    ["compare-periods", "Compare", "Compare retained activity across two periods", "/compare"],
    ["time", "Activity over time", "Recorded activity by day, week or month", "/?chart=time"],
    ["category", "By category", "Recorded tool and service categories", "/?chart=workload"],
    ["endpoint", "By path or operation", "Recorded API paths and operations", "/?chart=endpoint"],
    ["breakdowns", "Tools and Services", "Recorded tool calls and known service involvement", "/", "percentageCharts"],
    ["timing", "Recorded timing", "Read individual tool latencies inside each interaction", "/", "activityView"],
    ["findings", "Failed calls", "Recorded tool failures and saved error information", "/?result=failure", "activityView"],
    ["reports", "Saved reports", "Read approved frozen saved reports and comparisons", "/reports"],
    ["settings", "Settings", "Collection, source access, themes, regional preferences, privacy and help", "/settings"],
    ["collection-status", "Collection status", "Retained history coverage and reading issues", "/collection-status"],
];

function fixedEntries() {
    const result = views.map(([id, title, content, href, focus]) => entry("view", id, {
        title, content, target: { kind: "route", href, ...(focus ? { focus } : {}) },
        source: { kind: "fixed-navigation", id: corpusId("source", ["view", id]), label: "WIRE navigation",
            revision: corpusHash([id, title, content, href, focus ?? null]) },
    }));
    for (const setting of settings.entries) {
        const resolved = settings.resolve({ setting: setting.id });
        const category = setting.view === "collection-status" ? "Collection status"
            : settings.categories.find(item => item.id === resolved.section).title;
        const href = resolved.view === "collection-status" ? "/collection-status?" + new URLSearchParams({ setting: resolved.setting })
            : "/settings?" + new URLSearchParams({ section: resolved.section, setting: resolved.setting });
        const content = [setting.title, category, setting.context, setting.synonyms].join("\n");
        result.push(entry("setting", setting.id, {
            title: setting.title, content, target: { kind: "route", href },
            source: { kind: "fixed-navigation", id: corpusId("source", ["setting", setting.id]), label: `Settings / ${category}`,
                revision: corpusHash([setting.id, content, href]) },
        }));
    }
    return result;
}

// A full board read verified file-backed evidence against its SHA-256 `evidenceFile` name, which the stamp includes.
function stamp(state, source, evidence = state.evidenceFile ? null : state.evidence ?? []) {
    return corpusHash([
        state.revision, state.evidenceRevision, state.evidenceFile ?? null, evidence,
        state.deletion ?? null, state.artifactDeletion ?? null, state.exports,
        state.personalEvaluation?.consent ?? null, state.personalEvaluation?.captures ?? [], source, null,
    ]);
}

function readSource(sourceFor, state) {
    const source = sourceFor(state);
    if (!source || typeof source.then === "function" || typeof source.available !== "boolean"
        || !Number.isSafeInteger(source.sourceConfigRevision) || source.sourceConfigRevision < 0
        || source.available && !/^sourceconfig-[a-f0-9]{32}$/.test(source.sourceConfigRef)
        || source.sourceConfigRef !== null && typeof source.sourceConfigRef !== "string") {
        throw new CorpusSourceError("current-source-unavailable");
    }
    return Object.freeze(source.available
        ? { available: true, sourceConfigRef: source.sourceConfigRef, sourceConfigRevision: source.sourceConfigRevision }
        : { available: false, sourceConfigRef: null, sourceConfigRevision: 0 });
}

function artifactRevision(artifact, document) {
    return corpusHash([artifactIndexFingerprint(artifact), artifact.privacyReview, artifact.promptMode ?? null,
        artifact.manifestHash, artifact.kind === "comparison" ? comparisonDocumentText(document.comparison) : [document.format, document.sha256]]);
}

export function createSavedCorpusEntry(artifact, document, extracted, revision = artifactRevision(artifact, document)) {
    const kind = artifact.kind ?? "report";
    const { content } = extracted;
    const title = projectSavedSearchTitle(document, extracted.title);
    if (!content.trim() && !title?.trim()) throw new CorpusSourceError("empty-artifact-content");
    return entry(kind, artifact.bundleId, {
        title: title || (kind === "report" ? "Saved report" : "Saved comparison"), content,
        hasCanonicalTitle: Object.hasOwn(document, "canonicalTitle"),
        source: { kind: `saved-${kind}`, id: corpusId("source", [kind, artifact.bundleId]),
            label: kind === "report" ? "Approved frozen report" : "Approved frozen comparison", revision },
        target: { kind: kind === "report" ? document.format === "html" ? "open-saved-report" : "open-saved-report-file" : "open-saved-comparison",
            ...(kind === "report" && document.format !== "html" ? { format: document.format } : {}),
            bundleId: artifact.bundleId, revision, manifestHash: artifact.manifestHash,
            documentHash: kind === "report" ? document.sha256 : corpusHash(content) },
        coverage: { textMode: document.artifact.promptMode ?? "unrecorded", frozen: true, ...extracted.coverage },
    });
}

export function createCorpusSources(session, { source: sourceFor }) {
    if (typeof sourceFor !== "function") throw new TypeError("Search requires a current read-only source callback.");

    async function checkStateFile() {
        const file = await safeDeletionFile(resolveDataDir(session), `${BOARD_ID}.state.json`);
        const info = await lstat(file);
        if (!info.isFile()) throw new CorpusSourceError("invalid-private-state");
    }
    async function scan(check = () => {}, signal, acceptedPdf) {
        check();
        await checkStateFile();
        const state = await loadBoardState(session, { readOnly: true });
        // loadBoardState just verified the SHA-256 of the bytes it parsed. Capture that proof
        // before any source callback; legacy inline records still need a full content comparison.
        const replyEvidence = state.evidenceFile || state.evidence || [];
        const source = readSource(sourceFor, state);
        check();
        if (state.deletion?.pending) throw new CorpusSourceError("cleanup-pending");
        const frameStamp = stamp(state, source);
        const records = mergeEvidenceWithState(state);
        const activity = Object.fromEntries(createRecordedResults().layers.map(layer =>
            [layer, buildActivitySelection(records, { layer, filters: { scope: "all", includeMetadata: true } }).rows]));
        const entries = fixedEntries(), issues = [];
        const issue = (kind, identity, code, types = kind === "replies" ? ["reply"] : kind === "artifact" ? ["report", "comparison"] : [kind]) => issues.push({
            sourceId: corpusId("source", [kind, identity]), code,
            types,
        });
        const retainedRevision = corpusHash([state.evidenceRevision, records]);
        const chatStateLabels = { archived: "Archived chat", deleted: "Deleted chat" };
        const retainedSource = record => ({
            kind: "retained-activity", id: corpusId("source", ["interaction", record.scenarioId]),
            label: corpusText((record.sourceSessionName || "Retained local interaction")
                + (Object.hasOwn(chatStateLabels, record.chatState ?? "") ? " · " + chatStateLabels[record.chatState] : "")), revision: retainedRevision,
        });
        for (const record of records) {
            if (!cleanIdentity(record.scenarioId)) { issue("interaction", record.scenarioId, "invalid-target", ["interaction", "context"]); continue; }
            const target = { kind: "route", href: privateRoute("request", { request: record.scenarioId }) };
            const selected = context.select(records, record.scenarioId), own = selected.messages.filter(message => message.scenarioId === record.scenarioId);
            for (const message of own) {
                const type = message.kind === "prompt" ? "interaction" : "context";
                const availability = promptAvailabilityFields(message.source);
                let completeness;
                try { completeness = retainedPromptStatus(message.source ?? { status: "unavailable" }); }
                catch (error) { issue(type, message.key, corpusErrorCode(error)); continue; }
                if (completeness === "unavailable" || typeof message.source?.text !== "string") {
                    if (availability.activityState !== "automatic") issue(type, message.key, "text-unavailable");
                    completeness = "unavailable";
                }
                const author = promptAuthorship.read(message.source);
                const display = promptAuthorship.display(message.source, { twoSenders: true });
                entries.push(entry(type, message.key, {
                    title: display.automatic ? display.label
                        : message.kind === "prompt" ? "Recorded request" : "Retained follow-up",
                    content: completeness === "unavailable" ? "" : promptAuthorship.typedText(message.source), source: retainedSource(record),
                    target: type === "interaction" && completeness !== "unavailable" ? { ...target, focus: "selectedContext" } : target,
                    coverage: { completeness, ...availability, author: author.actor, authorBasis: author.basis,
                        relation: message.relation, gaps: [...selected.gaps], limitation: selected.limitation,
                        linkedInteractions: selected.groups.map(group => corpusId("interaction", `prompt:${group.scenario.scenarioId}`)) },
                }));
            }
        }
        const toolEntries = new Map(), serviceEntries = new Map();
        for (const [layer, rows] of Object.entries(activity)) for (const row of rows) {
            const record = records.find(item => item.scenarioId === row.scenarioId);
            if (!record || !cleanIdentity(record.scenarioId)) { issue("action", row.id, "invalid-target"); continue; }
            const request = { request: record.scenarioId, layer, call: row.id,
                ...(layer === "reported-api" ? { callRevision: String(state.revision) } : {}) };
            const resolved = calls.resolve(activity, records, request, state.revision);
            if (resolved.status !== "available") { issue("action", [layer, row.id], "invalid-target"); continue; }
            if ([record.sourceSessionId, row.toolCallId, row.activityId, row.recordId, resolved.source.startEventId]
                .some(value => value !== null && value !== undefined && !cleanIdentity(value))) {
                issue("action", [layer, row.id], "invalid-target"); continue;
            }
            const tool = row.tool;
            const endpoint = row.endpoint;
            const failure = layer === "tool" && resolved.source.failureEvidence?.version === 1 ? resolved.source.failureEvidence : null;
            const diagnostics = layer === "tool" ? [failure?.diagnostic, normalizeResultEvidence(resolved.source.resultEvidence)?.diagnostic,
                ...(resolved.source.apiResults ?? []).map(result => result.errorDiagnostic)]
                : layer === "reported-api" ? [results.returnedResult(resolved.source, row)?.errorDiagnostic] : [];
            const content = [tool, layer, row.outcome, row.status === null ? null : row.status,
                endpoint?.method, endpoint?.path, ...(endpoint?.queryShape ?? []),
                ...[failure?.code, failure?.reason, failure?.messageSignal].filter(value => typeof value === "string"),
                ...diagnostics.map(diagnosticText).filter(Boolean),
                ...(row.serviceAssociation?.services ?? []).map(service => typeof service === "string" ? service : service.service),
            ].filter(value => value !== null && value !== undefined).join("\n");
            const operation = endpoint?.path ? [endpoint.method, endpoint.path].filter(value => typeof value === "string" && value).join(" ") : null;
            entries.push(entry("action", [layer, row.id], {
                title: tool || "Recorded action", content, source: retainedSource(record),
                target: { kind: "route", href: privateRoute("request", request) },
                coverage: { layer, outcome: row.outcome, attribution: row.serviceAssociation?.status ?? "unavailable",
                    ...(operation && corpusText(operation) === operation ? { operation } : {}) },
            }));
            const listReachable = layer === "http" || row.workload !== "Platform metadata";
            if (listReachable && tool && !toolEntries.has(tool)) toolEntries.set(tool, layer);
            for (const service of listReachable ? row.serviceAssociation?.services ?? [] : []) {
                const name = typeof service === "string" ? service : service.service;
                if (typeof name === "string" && !serviceEntries.has(name)) serviceEntries.set(name, layer);
            }
        }
        for (const [type, names] of [["tool", toolEntries], ["service", serviceEntries]]) for (const [name, layer] of names) {
            if (corpusText(name) !== name) { issue(type, name, "invalid-target"); continue; }
            entries.push(entry(type, name, {
                title: name, content: name,
                source: { kind: "retained-activity", id: corpusId("source", [type, name]), label: "Recorded activity", revision: retainedRevision },
                target: { kind: "route", href: privateRoute("analyze", { layer, scope: "all", [type === "tool" ? "tool" : "services"]: name }) },
                coverage: { layer },
            }));
        }
        // Analyze and the assessment reader share this model for the same state and source.
        const model = cachedAssessmentModel(state, source);
        const captures = state.personalEvaluation?.captures ?? [];
        if (!source.available || model.consent.state !== "enabled") {
            issue("replies", "retained", !source.available ? "source-unavailable" : model.consent.state === "revoked" ? "revoked" : "not-authorized");
        } else if (source.available && model.consent.state === "enabled") {
            // Share the before/after board checks for a small group of concurrent local reads.
            // Each envelope still goes through the authorized reader; never hold the writer queue for file I/O.
            const authority = stamp(state, source, replyEvidence);
            const sourceStamp = JSON.stringify(source);
            let unreadSinceBoardCheck = 0;
            const verify = async (full = false) => {
                check();
                // The current source is read synchronously, so a replaced source stops the next group of reads.
                if (JSON.stringify(readSource(sourceFor, state)) !== sourceStamp) throw new CorpusSourceError("stale");
                // Rereading the board waits behind every other WIRE read, so on a busy WIRE each group of eight waited
                // its turn twice. The board is reread after every 64 replies and at the end; the last check also
                // verifies the evidence snapshot bytes. Between rereads the state file alone shows a change: the
                // snapshot is named by its SHA-256.
                if (!full && unreadSinceBoardCheck < 64) return;
                unreadSinceBoardCheck = 0;
                const current = await loadBoardState(session, { readOnly: true, stateOnly: !full });
                const evidence = current.evidenceFile || current.evidence || [];
                check();
                if (current.deletion?.pending || current.pseudonymKey !== state.pseudonymKey
                    || stamp(current, readSource(sourceFor, current), evidence) !== authority) throw new CorpusSourceError("stale");
            };
            const batchSize = 8;
            // Search shows only activity Settings shows; a saved reply from a hidden chat is left out with its chat, not as a gap.
            const shown = new Set(records.map(record => record.scenarioId));
            const visible = captures.filter(capture => {
                const record = model.internals.get(capture.observation.interactionRef)?.record;
                return !record || shown.has(record.scenarioId);
            });
            for (let offset = 0; offset < visible.length; offset += batchSize) {
                await verify();
                const batch = visible.slice(offset, offset + batchSize);
                unreadSinceBoardCheck += batch.length;
                const read = await Promise.allSettled(batch.map(async capture => {
                    check();
                    const { interactionRef, observationRef } = capture.observation;
                    const view = model.details.get(interactionRef), record = model.internals.get(interactionRef)?.record;
                    // A call this reply was saved with is no longer part of the interaction, so the reply no longer matches it.
                    if (view && record && !view.observations.some(item => item.observationRef === observationRef)) throw new CorpusSourceError("reply-unmatched");
                    if (!view || !record || !cleanIdentity(record.scenarioId)) throw new CorpusSourceError("unauthorized");
                    const result = await readRetainedResponse(session, state, view, observationRef);
                    return entry("reply", observationRef, {
                        title: "Retained Copilot reply", content: result.text,
                        source: { kind: "retained-reply", id: corpusId("source", ["reply", observationRef]),
                            label: "Locally retained Copilot reply", revision: corpusHash([capture, model.basis, source]) },
                        target: { kind: "route", href: privateRoute("request", { request: record.scenarioId }) },
                        coverage: { completeness: result.completeness, finality: result.finality, author: "assistant" },
                    });
                }));
                await verify(offset + batchSize >= visible.length);
                for (const [i, result] of read.entries()) {
                    if (result.status === "fulfilled") entries.push(result.value);
                    else issue("reply", batch[i].observation.observationRef, corpusErrorCode(assessmentError(result.reason)));
                }
            }
            if (!captures.length) issue("replies", "retained", "not-retained");
        }
        const readArtifacts = async registeredEntries => {
            for (const registered of registeredEntries) {
                check();
                const kind = registered.kind ?? "report";
                if (!["report", "comparison"].includes(kind) || !artifactPattern.test(registered.bundleId)) {
                    issue("artifact", registered.bundleId, "invalid-target"); continue;
                }
                try {
                    const artifact = savedArtifact(state, registered.bundleId, kind);
                    const document = kind === "report" ? await readSavedReportFile(session, state, artifact.bundleId)
                        : await readSavedComparison(session, state, artifact.bundleId);
                    check();
                    const revision = artifactRevision(artifact, document);
                    // Reuse only the projection: readSavedReportFile just verified the manifest and bytes.
                    const prior = kind === "report" && document.format === "pdf" ? acceptedPdf?.(frameStamp, revision) : undefined;
                    let extracted;
                    if (!prior) extracted = kind === "report" ? await extractReportFile(document, { signal })
                        : { content: comparisonDocumentText(document.comparison), coverage: {} };
                    check();
                    entries.push(prior ?? createSavedCorpusEntry(artifact, document, extracted, revision));
                } catch (error) { issue(kind, registered.bundleId, corpusErrorCode(error)); }
            }
        };
        await readArtifacts(state.exports);
        if (new Set(entries.map(item => item.id)).size !== entries.length) throw new CorpusSourceError("duplicate-canonical-id");
        entries.sort((a, b) => a.id.localeCompare(b.id));
        issues.sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.code.localeCompare(b.code));
        return { entries: freezeCorpus(entries), issues: freezeCorpus(issues), stamp: frameStamp };
    }
    // Reads an accepted frame's saved files outside the writer queue, so a slow read never holds it;
    // `current` then reverifies them inside the queue.
    async function readSavedFiles(frame) {
        await checkStateFile();
        const state = await loadBoardState(session, { readOnly: true, stateOnly: true });
        for (const item of frame.entries) if (["report", "comparison"].includes(item.type)) {
            const artifact = savedArtifact(state, item.target.bundleId, item.type);
            const document = item.type === "report" ? await readSavedReportFile(session, state, artifact.bundleId)
                : await readSavedComparison(session, state, artifact.bundleId);
            if (artifactRevision(artifact, document) !== item.source.revision) throw new CorpusSourceError("stale");
        }
    }
    async function current(frame, consume) {
        // The final synchronous publication shares the existing board writer queue.
        // Payload reads above deliberately stay outside it: the accepted reply reader owns its own guards.
        await checkStateFile();
        return exclusiveBoard(session, async state => {
            if (state.deletion?.pending || stamp(state, readSource(sourceFor, state)) !== frame.stamp) {
                throw new CorpusSourceError("stale");
            }
            for (const item of frame.entries) if (["report", "comparison"].includes(item.type)) {
                const artifact = savedArtifact(state, item.target.bundleId, item.type);
                const document = item.type === "report" ? await readSavedReportFile(session, state, artifact.bundleId)
                    : await readSavedComparison(session, state, artifact.bundleId);
                if (artifactRevision(artifact, document) !== item.source.revision) throw new CorpusSourceError("stale");
            }
            if (stamp(state, readSource(sourceFor, state)) !== frame.stamp) throw new CorpusSourceError("stale");
            return consume();
        }, { readOnly: true });
    }
    return { scan, current, readSavedFiles };
}
