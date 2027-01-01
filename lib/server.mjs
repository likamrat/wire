import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BoardError, chatVisibility, loadBoardState, mergeEvidenceWithState, moveCard, resolveDataDir, exclusiveBoard } from "./store.mjs";
import { createEvidenceReclaimer } from "./evidence-retention.mjs";
import { renderHtmlShell } from "./render.mjs";
import { isPagePath } from "./page-path.mjs";
import { loadBrowserAssets } from "./browser-assets.mjs";
import { createDocumentationSource } from "./documentation-source.mjs";
import { createDocumentationRoutes } from "./documentation-http.mjs";
import { refreshHistory, recordMetadata, coverageFor, withHistoryReadFacts } from "./collection.mjs";
import { loadHistoryChecks } from "./history-checks.mjs";
import { retainedMessageRelation } from "./history.mjs";
import { chatOrigin } from "./retained-population.mjs";
import { buildActivityAnalytics as buildAnalytics, buildActivitySelection, buildRequestActivity, projectPromptOrigins } from "./activity-analytics.mjs";
import { buildFailureComparison, buildFailureFacts, scopedFirstMatches, shownFailureFacts } from "./failure-facts.mjs";
import { callAdvice } from "./call-advice.mjs";
import { interactionRunFacts, requestEffortReadings } from "../web/run-facts.mjs";
import { validateAnalyticsInput } from "./analytics-input.mjs";
import { time } from "./time.mjs";
import { buildExportCatalog } from "./export-selection.mjs";
import { savedStateFacts } from "./saved-state-facts.mjs";
import { namedDraftCatalog, editNamedDrafts, namedDraftSource } from "./named-report-drafts.mjs";
import { cardVisibilityRef } from "./report-visibility.mjs";
import { createCollector, collectorFor, collectionSummary } from "./collector.mjs";
import { createCollectionStatus } from "./collection-status.mjs";
import { SOURCE_CHANGE_RETRY_MS } from "./source-reader.mjs";
import { BOARD_ID } from "./evidence.mjs";
import { pickSourcePath } from "./source-path-picker.mjs";
import { chatCopy } from "./chat-copy.mjs";
import { createRecorderDiagnostics } from "./recorder-diagnostics.mjs";
import { createDeletionController } from "./deletion.mjs";
import { validateBackfillCheckpoint } from "./collector-backfill.mjs";
import { createRecollectionController } from "./recollection.mjs";
import { createUsageRecordCountController } from "./usage-record-counting.mjs";
import { createChatCountInspection } from "./chat-count-inspection.mjs";
import { FAVICON_PATH, logoSvg } from "./branding.mjs";
import { REQUESTS } from "./assessment-contract.mjs";
import { executeAssessmentAction, assessmentError, assessmentStatus } from "./assessment.mjs";
import { assessmentRef, cachedAssessmentModel, invalidateAssessmentCache, finalizePersonalEvaluationCleanup } from "./assessment-read-model.mjs";
import { selectPersonalEvaluationCleanup } from "./personal-evaluation.mjs";
import { createSavedArtifactDescriptor, describeSavedArtifact, readSavedComparison, readSavedReportDocument, readSavedReportView, readSavedArtifactFile, readLegacyReportOriginal, assertLegacyReportOriginalCurrent } from "./report-artifacts.mjs";
import { activityDeletionVersion } from "./deletion-identities.mjs";
import { cleanupDeletedEvaluationWork } from "./evaluation-controller.mjs";
import { buildPeriodComparison, validatePeriodComparisonInput } from "./period-comparison.mjs";
import { buildTrends, validateTrendsInput } from "./trends.mjs";
import { createLiveSearch } from "./live-search.mjs";
import { projectInteractionModels } from "./interaction-model.mjs";
import { addedSources, withRecordedTrims } from "./interaction-usage.mjs";
import { interactionClientIds } from "./client-ids.mjs";
import { promptSizeMembers } from "./prompt-size.mjs";
import { promptAuthorship, collectedCopies } from "./prompt-authorship.mjs";
import { serviceCategories } from "./service-categories.mjs";
import { createGitHubProfile } from "./github-profile.mjs";
import { createGitHubProfileRoutes, GITHUB_PROFILE_PATH } from "./github-profile-http.mjs";
import { ACCESS_PATHS, ACCESS_TIMING, assertRuntimeAccess } from "./runtime-access.mjs";
import { takeReportSaveRefusal } from "./export.mjs";
import { assertReleasedRequest } from "./release-policy.mjs";
import { DEFAULT_RUNTIME_PORT } from "./runtime-endpoint.mjs";
import { createUpdateBridge, quiesceConflict, updateConflict, validateUpdateRequest } from "./update-bridge.mjs";
import { INTENTION_ACTIONS, executeIntentionAction, intentionReadModel } from "./tool-intentions.mjs";

const assessmentRoutes = {
    "/api/assessment/detail": "get_interaction", "/api/assessment/overview": "get_assessment_overview",
    "/api/assessment/consent": "get_assessment_consent", "/api/assessment/evidence": "get_interaction_evidence",
    "/api/assessment/consent/set": "set_assessment_consent",
    "/api/assessment/mutation/status": "get_mutation_status",
};
const intentionRoutes = {
    "/api/tool-intentions/consent/set": "set_tool_intention_consent",
    "/api/tool-intentions/mutation/status": "get_tool_intention_mutation_status",
};
const browserModules = Object.freeze({
    "/assets/assessment-contract.mjs": "./assessment-contract.mjs",
    "/assets/period-comparison-math.mjs": "./period-comparison-math.mjs",
    "/assets/report-result-contract.mjs": "./report-result-contract.mjs",
    "/web/recorded-results.mjs": "../web/recorded-results.mjs",
    "/assets/report-outcome-comparison.mjs": "./report-outcome-comparison.mjs",
    "/assets/report-metric-comparison.mjs": "./report-metric-comparison.mjs",
    "/assets/wire-report-metric-adapter.mjs": "./wire-report-metric-adapter.mjs",
    "/assets/marked.mjs": "../node_modules/marked/lib/marked.esm.js",
    "/assets/pdf.mjs": "../node_modules/pdfjs-dist/build/pdf.mjs",
    "/assets/pdf.worker.mjs": "../node_modules/pdfjs-dist/build/pdf.worker.mjs",
});
const searchSafeReads = new Set([
    ...Object.entries(assessmentRoutes).filter(([, action]) => action.startsWith("get_")).map(([route]) => route),
    "/api/tool-intentions/mutation/status",
    "/api/period-comparison", "/api/trends", "/api/collection/status", "/api/collection/sources/status",
    "/api/analytics", "/api/snapshot", "/api/refresh", "/api/interaction/client-ids",
    "/api/artifact-deletion/status", "/api/report-artifacts/list", "/api/report-drafts/list",
    "/api/report-comparison/open",
    "/api/recollection/sources", "/api/recollection/status", "/api/usage-records/status", "/api/deletion/status", "/api/record/status",
    "/api/report/open", "/api/report-original", "/api/report-file", "/api/artifact-file", "/api/session/release",
    "/api/preview", "/api/privacy-review", "/api/cancel-preview",
]);

function sessionCatalog(state, scenarios) {
    const roster = state.importCoverage?.roster ?? [];
    const status = createCollectionStatus();
    const issues = new Map(status.coverage(roster, roster, scenarios.map(s => s.sourceSessionId)).issues.map(row => [row.sessionId, row]));
    const sources = new Map();
    for (const scenario of scenarios) if (scenario.sourceSessionId && !sources.has(scenario.sourceSessionId)) sources.set(scenario.sourceSessionId, {
        sessionId: scenario.sourceSessionId, name: scenario.sourceSessionName || (["copilot-app", "copilot-app-chat"].includes(scenario.sourceHost) ? chatCopy.unnamed : "Source name not recorded"),
        projectId: scenario.projectId, project: scenario.project, eligible: !scenario.collectionInactive && !scenario.isLegacy,
        disposition: scenario.currentSourceDisposition || "preserved-evidence", coverageKnown: false,
        ...(scenario.chatState ? { chatState: scenario.chatState } : {}),
    });
    for (const source of roster) if (source.sessionId && (chatVisibility(state).archived || !(source.archivedAt || source.disposition === "archived"))) sources.set(source.sessionId, {
        sessionId: source.sessionId, name: source.name || sources.get(source.sessionId)?.name || chatCopy.unnamed,
        projectId: source.projectId, project: source.project, projectType: source.projectType,
        eligible: source.eligible === true, disposition: source.disposition, coverageKnown: true,
        // When the source app created and last updated the chat, as of the roster check; null when it doesn't say.
        createdAt: source.createdAt ?? null, updatedAt: source.updatedAt ?? null,
        ...(source.archivedAt || source.disposition === "archived" ? { chatState: "archived" } : {}),
        scanned: source.scanned === true, pending: !source.error && (!source.scanned || (source.cursor?.backlogBytes ?? 0) > (source.cursor?.partialBytes ?? 0)),
        reasons: issues.get(source.sessionId)?.reasons ?? [], unavailable: issues.get(source.sessionId)?.unavailable ?? false,
        readGap: status.readGap(issues.get(source.sessionId)),
    });
    return [...sources.values()];
}

async function sourceAwareCollectionStatus(session, services, revision) {
    if (!services.copilotOnly || !services.globalCollectionControl || !collectorFor(session)) {
        throw Object.assign(new BoardError("Source-aware collection status is not attached.", 503),
            { code: "SOURCE_AWARE_COLLECTION_UNAVAILABLE" });
    }
    const before = await services.globalCollectionControl();
    const github = collectionSummary(await collectorFor(session).status(revision));
    const current = await services.globalCollectionControl();
    const gate = current.globalCollection;
    if (before.generation !== current.generation || before.authorizationRevision !== current.authorizationRevision) {
        throw Object.assign(new BoardError("Collection authority changed while source status was read.", 409),
            { code: "SOURCE_AWARE_COLLECTION_STALE" });
    }
    const githubActions = ["configure"];
    if (github.config?.approved) {
        githubActions.push("set-interval");
        if (services.manualCollectionAvailable?.()) githubActions.push("collect-now");
    }
    return {
        schemaVersion: 1, kind: "source-aware-collection", generation: current.generation,
        authorizationRevision: current.authorizationRevision,
        global: gate === null ? { state: "legacy-compatible", revision: null, actions: ["pause", "resume"] }
            : { state: "committed", revision: gate.revision, paused: gate.paused, actions: [gate.paused ? "resume" : "pause"] },
        github: { status: github, actions: githubActions },
    };
}

async function draftSource(session, services) {
    const collector = collectorFor(session);
    if (!collector || services.copilotOnly && typeof services.localSignIn !== "string") return null;
    let source;
    try { source = await collector.draftSourceBinding(); }
    catch (error) {
        if (!["source_mapping_unsupported", "source_metadata_unavailable", "source_metadata_invalid", "source_reader_unavailable",
            "COLLECTION_SOURCE_CHANGED", "host_path_unavailable", "source_store_foreign", "ENOENT", "EACCES", "EPERM", "EIO"].includes(error.code)) throw error;
        return null;
    }
    if (!source) return null;
    // Drafts belong to this store and, with an approved source, to that Copilot app account; never to one WIRE sign-in.
    const retained = source.key[0] === "retained-store";
    const owner = gate => JSON.stringify(["named-owner-v2", gate, source.key]);
    const key = owner(services.copilotOnly ? ["copilot-local", retained ? "store" : "source-account"]
        : services.readGeneration === undefined ? ["unbound"] : ["fixture", services.readGeneration]);
    // Before v0.2.15, drafts kept without an approved source belonged to the WIRE sign-in that made them; keep them.
    const earlier = services.copilotOnly && retained && Array.isArray(services.signIns)
        ? services.signIns.map(signIn => owner(["copilot-local", signIn])) : [];
    return { key: earlier.length ? Object.freeze({ key, earlier: Object.freeze(earlier) }) : key, current: source.current, check() {
        if (!source.current()) throw Object.assign(new BoardError("The Copilot app kept updating its database while WIRE confirmed which account owns your report drafts. Nothing was changed or lost; try again in a moment.", 409),
            { code: "REPORT_DRAFT_SOURCE_CHANGED" });
    } };
}

// The Copilot app writes its database while it runs, so an activity read can overlap a write that leaves the
// account unchanged. Confirm the draft owner again briefly, as a source read does, before reporting the change.
async function currentDraftSource(session, services) {
    for (let attempt = 0; ; attempt++) {
        const draft = await draftSource(session, services);
        if (!draft || draft.current() || attempt >= SOURCE_CHANGE_RETRY_MS.length) return draft;
        await delay(SOURCE_CHANGE_RETRY_MS[attempt]);
    }
}

// What a browser's report request must prove about its hidden interactions, and whose they are. A review or save settles
// the owner as it's admitted, so a sign-out that is waiting for it can't change the answer.
async function admittedReportBrowser(session, input, services) {
    const browser = reportBrowser(session, input, services);
    let source, failed;
    // A failure to confirm the owner belongs to the save itself, which can prove that nothing was written.
    try { source = await browser.visibilitySource(await loadBoardState(session)); }
    catch (error) { failed = error; }
    return { ...browser, visibilitySource() { if (failed) throw failed; return source; } };
}
const reportBrowser = (session, input, services) => ({ browser: true, visibility: input?.visibility, visibilitySource: async state => {
    const draft = await currentDraftSource(session, services);
    draft?.check();
    return draft ? namedDraftSource(state, draft.key) : null;
} });

// Open tabs ask for the same activity at once, notably when WIRE signs in again. A read that starts while an identical
// one is being built, with no save since that one began, shares its result instead of building it again. Each request
// keeps its own access checks, and nothing is kept once the read finishes.
const snapshotsInFlight = new Map();
async function savedStamp(session) {
    const dir = resolveDataDir(session);
    const parts = await Promise.all([path.join(dir, `${BOARD_ID}.state.json`), path.join(dir, "recollection", "history-checks.json")]
        .map(file => stat(file, { bigint: true }).then(s => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`,
            error => error.code === "ENOENT" ? "absent" : Promise.reject(error))));
    return parts.join("|");
}
async function sharedSnapshot(session, input, services) {
    const key = JSON.stringify([resolveDataDir(session), input, services.copilotOnly === true, services.localSignIn ?? null,
        services.signIns ?? null, services.readGeneration ?? null]);
    const stamp = await savedStamp(session);
    const shared = snapshotsInFlight.get(key);
    if (shared?.stamp === stamp) {
        try {
            const payload = await shared.read;
            if (services.copilotOnly && typeof services.localSignIn === "string") services.collectionAdmission?.check();
            return payload;
        } catch { /* That read failed for its own request; read again for this one. */ }
    }
    const entry = { stamp, read: (async () => currentStatePayload(session, await loadBoardState(session), input, services))() };
    snapshotsInFlight.set(key, entry);
    try { return await entry.read; }
    finally { if (snapshotsInFlight.get(key) === entry) snapshotsInFlight.delete(key); }
}

function readReportState(session, work) {
    return exclusiveBoard(session, state => work(state, () => {}), { readOnly: true });
}

// The same view-scoped note Trends shows: only chats behind these rows, only gaps that can change them.
const historyNotes = createCollectionStatus();
function withHistoryNote(analytics, state, scenarios) {
    const roster = state.importCoverage?.roster;
    const history = roster ? historyNotes.coverage(roster, roster, scenarios.map(record => record.sourceSessionId)) : null;
    return { ...analytics, historyNote: history?.summary.eligible ? historyNotes.viewGap(history.issues,
        analytics.rows.map(row => row.sourceSessionId), { pending: history.summary.pending }) : null };
}
export async function currentStatePayload(session, state, config = { layer: "tool", groupBy: "endpoint", filters: { scope: "all" }, limit: 10 }, services = {}) {
    state ??= await loadBoardState(session);
    const scenarios = projectPromptOrigins(mergeEvidenceWithState(state));
    const { requests, excluded, promptSizes, copies, failureFacts, requestActivity, requestEfforts } = savedStateFacts(resolveDataDir(session), state,
        [services.copilotOnly === true, services.localSignIn ?? null, services.signIns ?? null, services.readGeneration ?? null], () => ({
            ...buildExportCatalog(scenarios),
            promptSizes: new Map(promptSizeMembers(scenarios).map(member => [member.key, member.size])),
            copies: collectedCopies(scenarios), failureFacts: buildFailureFacts(scenarios), requestActivity: buildRequestActivity(scenarios),
            requestEfforts: requestEffortReadings(scenarios),
        }));
    const source = collectorFor(session)?.assessmentSource(state);
    const model = cachedAssessmentModel(state, source);
    // An interaction link names one interaction in this store. It is keyed by the store's own secret, so another
    // store's links never match, and it is published only with records this signed-in read admits: there is no
    // persisted index or lookup-by-URL endpoint. It survives a restart, an update, a new WIRE sign-in and a change
    // of collection settings. Deleting activity changes it, so a deleted interaction collected again never reopens
    // through a link made before the deletion.
    const owner = services.copilotOnly ? ["copilot-local"]
        : services.readGeneration === undefined ? ["unbound"] : ["fixture", services.readGeneration];
    const deletion = activityDeletionVersion(state);
    // Before v0.2.15 a link also named the WIRE sign-in it was made under and the collection settings. Links made
    // under any sign-in this store completed keep opening while those settings stay the same, until a deletion.
    // The page and plugin accept these and continue with the current link.
    const earlierLinks = services.copilotOnly && Array.isArray(services.signIns)
        ? services.signIns.map(signIn => [["copilot-local", signIn], source?.sourceConfigRef ?? null, deletion]) : [];
    const link = (namespace, record) => assessmentRef(state, "interaction-bookmark-v2", [...namespace, record.sourceHost ?? null,
        record.sourceSessionId ?? null, record.userPrompt?.sourceEventId ?? null, record.scenarioId]);
    const senderReading = message => {
        const { actor } = promptAuthorship.read(message);
        return { sender: actor === "user" ? "Human" : actor === "agent" ? "Agent" : null,
            senderReason: actor === "unknown" ? promptAuthorship.unverifiedReason(message) : promptAuthorship.senderNote(message) };
    };
    const ordinary = withHistoryReadFacts(projectInteractionModels(scenarios), state, await loadHistoryChecks(resolveDataDir(session))).map(record => ({ ...record,
        chatOrigin: chatOrigin(record),
        ...(record.workloadKind === "recorded-history" ? { promptAssociation: promptAuthorship.requestLink(record).note,
            promptSender: senderReading(record.userPrompt) } : {}),
        ...(record.followUpPrompts?.length ? { followUpPrompts: record.followUpPrompts.map(message => ({
            ...message, requestRelation: retainedMessageRelation(record.userPrompt, message), senderReading: senderReading(message),
        })) } : {}),
        ...(record.toolCalls && { toolCalls: record.toolCalls.map(call => {
            const scope = call.tool === "workiq-retrieve" && serviceCategories.requestedSearchScope(call);
            // What asking again could do, on the call every screen reads.
            const advice = call.toolSucceeded !== true && callAdvice(call);
            return scope || advice ? { ...call, ...(scope && { requestedSearchScope: { label: scope.label, description: scope.description } }), ...(advice && { advice }) } : call;
        }) }),
        ...(failureFacts.has(record.scenarioId) ? { failureFacts: { ...failureFacts.get(record.scenarioId),
            ...(config.timeContext ? { shown: shownFailureFacts(failureFacts.get(record.scenarioId), config.timeContext) } : {}) } } : {}),
        promptSize: promptSizes.get(promptAuthorship.interactionIdentity(record)),
        ...(record.usage?.prompt?.input != null && { usageSources: addedSources(record.usage, record.toolCalls) }),
        // How the request ran and each call's agent, read once here for the reader, cards and the WIRE agent. A smaller model
        // request that a recorded history trim explains carries that trim, so the token reading names it.
        ...(record.toolCalls?.length ? (reading => ({ runFactsReading: reading, ...(record.usage?.prompt?.condensed?.length
            && { usage: withRecordedTrims(record.usage, reading.historyTrims) }) }))(interactionRunFacts(record, { requestEffort: requestEfforts?.get(record.scenarioId) })) : {}),
        ...(copies.has(record.scenarioId) ? { collectedCopy: { scenarioId: copies.get(record.scenarioId) } } : {}),
        cardVisibilityRef: cardVisibilityRef(state, record),
        interactionBookmark: link([owner, deletion], record),
        ...(earlierLinks.length ? { earlierBookmarks: earlierLinks.map(namespace => link(namespace, record)) } : {}),
    }));
    const analytics = { ...withHistoryNote(buildAnalytics(scenarios, config), state, scenarios), revision: state.revision };
    const payload = {
        boardId: state.boardId, revision: state.revision, deletionVersion: activityDeletionVersion(state),
        artifactRevision: state.artifactDeletion?.revision ?? 0, scenarios: ordinary,
        coverage: { ...coverageFor(state, scenarios) },
        analytics,
        ...(config.compareCall && { failureComparison: buildFailureComparison(analytics.calls, scenarios, config.compareCall) }),
        requestActivity,
        sessions: sessionCatalog(state, scenarios),
        chatVisibility: chatVisibility(state),
        sessionAnalysis: config.filters?.sourceSessionIds?.length === 1
            ? { ...buildAnalytics(scenarios, { ...config, filters: { ...config.filters, outcomes: undefined } }), revision: state.revision } : null,
        continuation: state.continuation, exports: [],
        assessment: { schemaVersion: 1, basis: model.basis, catalog: model.catalog, overview: model.overview,
            consent: model.consent, source: model.source, capabilities: model.capabilities },
        // Copilot's recorded intention for each returned call, only while its own consent is on; never in reports or Search.
        toolIntentions: intentionReadModel(state, source, ordinary),
        exportCatalog: { requests, excluded: { ...excluded } },
        // Both describe the activity this read returns, even if collection commits more while it is built.
        collection: collectorFor(session) ? {
            ...collectionSummary(await collectorFor(session).status(state.revision)),
            ...(services.copilotOnly ? { sourceAware: await sourceAwareCollectionStatus(session, services, state.revision) } : {}),
        } : null,
    };
    payload.exports = state.exports;
    if (config.repeatScope) {
        const { through, hidden } = config.repeatScope;
        // Keep the dated anchors. A candidate must start later and before the
        // local cutoff; an undated row can only make the first match unclear.
        const { from, to, ...filters } = config.filters ?? {}, timeZone = config.timeContext?.timeZone ?? "UTC";
        const until = through && time.range({ to: through }, timeZone).to;
        const invocationCopies = new Map();
        const { rows } = buildActivitySelection(scenarios, { ...config, filters, copies: invocationCopies });
        const candidates = rows.filter(row => !until || !row.startedAt || row.startedAt < until);
        payload.firstMatches = { version: 1, revision: state.revision, from, to, timeZone, through, hidden,
            ...scopedFirstMatches(analytics.calls, candidates, ordinary, requests, hidden, invocationCopies) };
    }
    const signedIn = services.copilotOnly && typeof services.localSignIn === "string";
    if (signedIn) {
        const ids = new Set(ordinary.flatMap(record => [...record.originalModel.models, ...(record.usage?.steps.map(s => s.model) ?? [])]));
        payload.modelNames = await collectorFor(session)?.screenModelNames(ids) ?? {};
    }
    // Bind the draft owner after the other source reads, so it is checked as soon as it is confirmed.
    const draft = await currentDraftSource(session, services);
    if (signedIn) services.collectionAdmission?.check();
    if (draft) { draft.check(); payload.namedDrafts = namedDraftCatalog(state, draft.key, requests); }
    return payload;
}

function validateObject(input, allowed, required = []) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(input, key))) {
        throw new BoardError("Invalid action arguments.");
    }
}

export async function executeAction(session, exports, owner, action, input, services = {}) {
    if (action === "get_trends") {
        validateTrendsInput(input);
        return exclusiveBoard(session, state => buildTrends(state, input), { readOnly: true });
    }
    if (action === "qualify_interaction_models") {
        const collector = collectorFor(session);
        if (!collector) throw new BoardError("Collection is not attached to this runtime.", 503);
        return collector.qualifyInteractionModels(input);
    }
    if (action === "qualify_response_timing") {
        const collector = collectorFor(session);
        if (!collector) throw new BoardError("Collection is not attached to this runtime.", 503);
        return collector.qualifyResponseTimings(input);
    }
    if (Object.hasOwn(REQUESTS, action)) {
        const run = () => executeAssessmentAction(session, owner, action, input, {
            source: state => collectorFor(session)?.assessmentSource(state) ?? state.personalEvaluation?.source,
            commitCaptureRevocation: services.deletion?.commitCaptureRevocation,
            invalidateDerived: () => { exports.invalidateDerived?.(); exports.discardAll(); },
        });
        return action === "set_assessment_consent" && services.coordinateAssessment ? services.coordinateAssessment(run) : run();
    }
    if (INTENTION_ACTIONS.includes(action)) {
        const run = () => executeIntentionAction(session, owner, action, input, {
            source: state => collectorFor(session)?.assessmentSource(state),
            commitIntentionRevocation: services.deletion?.commitIntentionRevocation,
        });
        return action === "set_tool_intention_consent" && services.coordinateAssessment ? services.coordinateAssessment(run) : run();
    }
    if (["collection_status", "configure_collection", "set_collection_enabled", "collect_now"].includes(action)) {
        const collector = collectorFor(session);
        if (!collector) throw new BoardError("Collection is not attached to this runtime.", 503);
        if (action === "configure_collection") return collector.configure(input, services.collectionAdmission);
        if (action === "set_collection_enabled") {
            validateObject(input, ["enabled", "expectedConfigVersion"], ["enabled"]);
            return collector.setEnabled(input.enabled, input.expectedConfigVersion, services.collectionAdmission);
        }
        validateObject(input, action === "collection_status" ? ["details"] : ["expectedBasis"]);
        // Every open tab polls status; it needs only the saved state's markers, never the evidence snapshot.
        const markers = state => ({ assessment: assessmentStatus(state), pending: state.deletion?.pending ? {
            state: "cleanup-pending", revision: state.revision, deletionVersion: activityDeletionVersion(state),
            artifactRevision: state.artifactDeletion?.revision ?? 0,
            assessment: assessmentStatus(state),
        } : null });
        const readMarkers = () => exclusiveBoard(session, markers, { readOnly: true, stateOnly: true })
            .catch(error => [404, 422].includes(error.status) ? exclusiveBoard(session, markers) : Promise.reject(error));
        if (action === "collection_status") {
            const { pending } = await readMarkers();
            if (pending) return pending;
        }
        const status = action === "collect_now" ? await collector.collectNow(services.collectionAdmission, input.expectedBasis) : await collector.status();
        const { assessment } = await readMarkers();
        return { ...(input.details === true ? status : collectionSummary(status)), assessment };
    }
    if (action === "get_period_comparison") {
        validatePeriodComparisonInput(input);
        const state = await loadBoardState(session);
        if (input.semanticSelection && !services.search?.membership) throw new BoardError("search-membership-unavailable", 409);
        const semanticMembership = input.semanticSelection ? services.search.membership(owner, input.semanticSelection.receipt, state, input.options.layer ?? "tool") : undefined;
        return buildPeriodComparison(state, input, { model: cachedAssessmentModel(state, collectorFor(session)?.assessmentSource(state)),
            scenarios: mergeEvidenceWithState(state), semanticMembership });
    }
    if (action === "get_analytics" || action === "get_snapshot") {
        if (action === "get_snapshot" && input?.repeatScope !== undefined) {
            const { repeatScope, ...options } = input;
            validateObject(repeatScope, ["through", "hidden"], ["through", "hidden"]);
            const { through, hidden } = repeatScope;
            if ((options.layer ?? "tool") !== "tool" || (through === null ? options.filters?.to !== undefined
                : typeof options.filters?.to !== "string" || typeof through !== "string" || through < options.filters.to || !/^\d{4}-\d{2}-\d{2}$/.test(through))
                || !Array.isArray(hidden) || hidden.length > 2000 || hidden.some(ref => typeof ref !== "string" || !/^card-[a-f0-9]{32}$/.test(ref)))
                throw new BoardError("Invalid repeat scope.");
            validateAnalyticsInput(options);
            if (through) validateAnalyticsInput({ ...options, filters: { ...options.filters, to: through } });
        } else if (action === "get_snapshot" && input?.compareCall !== undefined) {
            const { compareCall, ...options } = input;
            validateObject(compareCall, ["interactionId", "toolCallId"], ["interactionId"]);
            if ((options.layer ?? "tool") !== "tool" || Object.values(compareCall).some(id => typeof id !== "string" || !id || id.length > 300)) {
                throw new BoardError("Invalid call comparison.");
            }
            validateAnalyticsInput(options);
        } else validateAnalyticsInput(input);
        if (action === "get_snapshot") return sharedSnapshot(session, input, services);
        const state = await loadBoardState(session);
        const scenarios = mergeEvidenceWithState(state);
        return { ...withHistoryNote(buildAnalytics(scenarios, input), state, scenarios), revision: state.revision };
    }
    // One interaction's client IDs (its session ID and each Work IQ call's model request), only when asked for that interaction.
    if (action === "get_client_ids") {
        validateObject(input, ["scenarioId"], ["scenarioId"]);
        const ids = await exclusiveBoard(session, state => interactionClientIds(mergeEvidenceWithState(state), input.scenarioId), { readOnly: true });
        // The snapshot's publication fence: IDs read under one sign-in or access generation are never returned after it changed.
        if (services.copilotOnly && typeof services.localSignIn === "string") services.collectionAdmission?.check();
        return ids;
    }
    if (action === "get_summary") {
        validateObject(input, []);
        const data = await currentStatePayload(session, undefined, undefined, services);
        return { boardId: data.boardId, revision: data.revision, coverage: data.coverage, exports: data.exports };
    }
    if (action === "refresh_history") {
        validateObject(input, []);
        return currentStatePayload(session, await refreshHistory(session), undefined, services);
    }
    if (action === "record_graph_metadata") {
        validateObject(input, ["confirmed"], ["confirmed"]);
        return currentStatePayload(session, await recordMetadata(session, input.confirmed), undefined, services);
    }
    if (action === "get_state" || action === "reload_snapshot") {
        validateObject(input, []);
        return currentStatePayload(session, undefined, undefined, services);
    }
    if (action === "move_card") {
        validateObject(input, ["scenarioId", "toState"], ["scenarioId", "toState"]);
        const work = () => moveCard(session, input.scenarioId, input.toState);
        const state = await (services.commitMutation ? services.commitMutation(work) : work());
        return currentStatePayload(session, state, undefined, services);
    }
    if (action === "preview_export") {
        if (input?.rebuildFrom === undefined) exports.discard(owner);
        try {
            validateObject(input, ["scenarioIds", "options", "selection", "periodComparison", "semanticSelection", "rebuildFrom", "reportView", "namedDraft", "visibility"]);
            if (Object.hasOwn(input, "namedDraft") && (Object.keys(input).some(k => !["selection", "options", "namedDraft", "visibility"].includes(k))
                || !input.namedDraft || input.selection?.kind !== "selected")) {
                throw new BoardError("Choose one current report draft with selected interactions.", 422);
            }
            if (input.rebuildFrom !== undefined && (typeof input.rebuildFrom !== "string"
                || !/^[a-f0-9-]{36}$/.test(input.rebuildFrom)
                || Object.keys(input).some(key => !["options", "rebuildFrom", "visibility"].includes(key)))) {
                throw new BoardError("Update one prepared report without replacing its activity selection.", 422);
            }
        } catch (error) {
            exports.discard(owner);
            throw error;
        }
        // The same display names Analyze and Compare show; a report freezes them with its recorded model IDs.
        const modelNames = async ids => services.copilotOnly && typeof services.localSignIn === "string"
            ? await collectorFor(session)?.screenModelNames(ids) ?? {} : {};
        if (input.rebuildFrom !== undefined) {
            return exports.preview(owner, undefined, input.options, undefined, undefined, {
                ...services, modelNames, ...reportBrowser(session, input, services), rebuildFrom: input.rebuildFrom,
            });
        }
        if (input.selection !== undefined && input.scenarioIds !== undefined) throw new BoardError("Choose one report selection method.", 422);
        if (input.periodComparison !== undefined && (input.selection !== undefined || input.scenarioIds !== undefined)) throw new BoardError("Choose either the accepted comparison or an ordinary report selection.", 422);
        if (input.semanticSelection !== undefined && input.periodComparison === undefined) throw new BoardError("Search membership requires a paired report input.", 422);
        return exports.preview(owner, input.scenarioIds, input.options, input.selection, input.periodComparison, {
            ...services, modelNames, ...reportBrowser(session, input, services),
            ...(input.namedDraft ? { namedDraft: input.namedDraft, namedDraftSource: () => currentDraftSource(session, services) } : {}),
            ...(input.reportView === undefined ? {} : { reportView: input.reportView }),
            semanticSelection: input.semanticSelection,
            resolveSemantic: (receipt, state, layer) => {
                if (!services.search?.membership) throw new BoardError("search-membership-unavailable", 409);
                return services.search.membership(owner, receipt, state, layer);
            },
        });
    }
    if (action === "confirm_export") {
        validateObject(input, ["previewId", "confirmed", "timeContext", "localSave", "visibility"], ["previewId", "confirmed"]);
        const result = await exports.confirm(owner, input.previewId, input.confirmed, input.timeContext, {
            ...services, ...await admittedReportBrowser(session, input, services), ...(input.localSave === undefined ? {} : { localSave: input.localSave }),
        });
        return { bundle: result.bundle, state: await currentStatePayload(session, undefined, undefined, services) };
    }
    throw new BoardError("Unknown action.", 404);
}

function sendJSON(res, status, object) {
    const body = JSON.stringify(object);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
    res.end(body);
}

async function readBody(req) {
    let data = "";
    for await (const chunk of req) {
        data += chunk;
        if (Buffer.byteLength(data) > 8 * 1024 * 1024) throw new BoardError("Request body is too large. Narrow the report selection.", 413);
    }
    try { return JSON.parse(data); }
    catch { throw new BoardError("A valid JSON object is required."); }
}

const startupServers = new WeakMap();

export async function startServer(session, exports, options = {}) {
    const browserAssets = options.frontend === undefined ? null : await loadBrowserAssets({ renderer: options.frontend });
    if (options.collector?.access !== undefined && options.collector.access !== options.access) {
        throw Object.assign(new BoardError("HTTP collector admission requires the same trusted runtime access binding.", 503),
            { code: "wire_access_writer_integration_pending" });
    }
    if (options.createAccess !== undefined) {
        if (typeof options.createAccess !== "function" || options.access !== undefined || options.startupServer !== undefined) {
            throw new BoardError("Runtime access must have one backend owner.", 503);
        }
        const initializing = (req, res) => {
            res.setHeader("Cache-Control", "no-store");
            sendJSON(res, 503, { error: "Local evidence runtime is initializing." });
        };
        const reserved = createServer(initializing);
        await new Promise((resolve, reject) => {
            reserved.once("error", error => {
                // This listener has not called createAccess or opened the store.
                if (error.code === "EADDRINUSE") error.wireRefusedBeforeStore = true;
                reject(error);
            });
            reserved.listen({ port: options.port ?? DEFAULT_RUNTIME_PORT, host: "127.0.0.1", exclusive: true }, resolve);
        });
        startupServers.set(reserved, initializing);
        let started;
        try {
            const initialize = async () => {
                const access = await options.createAccess({ origin: `http://127.0.0.1:${reserved.address().port}` });
                if (access === undefined) throw new BoardError("The configured runtime access owner did not start.", 503);
                started = await startServer(session, exports, { ...options, createAccess: undefined, access, startupServer: reserved });
                return started;
            };
            return await (options.recoverLaunch ? options.recoverLaunch(initialize) : initialize());
        } catch (error) {
            if (started) await started.close();
            else if (reserved.listening) {
                const stopped = new Promise(resolve => reserved.close(resolve));
                reserved.closeAllConnections();
                await stopped;
            }
            throw error;
        } finally { startupServers.delete(reserved); }
    }
    if (options.startupServer !== undefined && !startupServers.has(options.startupServer)) {
        throw new BoardError("The startup endpoint was not reserved by this runtime.", 503);
    }
    const access = options.access;
    const collectionBound = Boolean(access && (options.collector?.access === access || access.copilotOnly));
    if (access !== undefined) {
        assertRuntimeAccess(access);
        await access.assertRuntime(session, options);
    }
    const search = createLiveSearch(session, { ...options.search });
    const recorderDiagnostics = createRecorderDiagnostics(session, options.recorderDiagnostics);
    const deletion = createDeletionController(session, {
        coordinateRecorder: work => recorderDiagnostics.exclusiveActivity(work),
        selectPersonalEvaluationCleanup, finalizePersonalEvaluationCleanup,
        describeSavedArtifact: createSavedArtifactDescriptor(session),
        ...options.deletion,
        validateBackfillCheckpoint,
        requireAdmission: Boolean(access),
        async onSeal(state, operation) {
            search.invalidate();
            invalidateAssessmentCache();
            if (operation.kind !== "artifact-deletion") { exports.invalidateDerived?.(); exports.discardAll(); }
            if (operation.kind === "activity-deletion") await cleanupDeletedEvaluationWork(session, state);
            await options.deletion?.onSeal?.(state, operation);
        },
    });
    const exactRecords = options.exactRecords === true && access?.copilotOnly === true;
    const readSlot = {};
    const recollection = createRecollectionController(session, {
        exactRecords, readSlot,
        coordinateRecorder: work => recorderDiagnostics.exclusiveActivity(work),
        onCommitted() { search.invalidate(); invalidateAssessmentCache(); exports.invalidateDerived?.(); exports.discardAll(); },
    });
    const usageRecordCounts = createUsageRecordCountController(session, {
        readSlot,
        coordinateRecorder: work => recorderDiagnostics.exclusiveActivity(work),
        onCommitted() { search.invalidate(); invalidateAssessmentCache(); exports.invalidateDerived?.(); exports.discardAll(); },
    });
    const inspectChat = options.chatCountInspection === undefined ? null : createChatCountInspection(options.chatCountInspection);
    if (inspectChat && (!access?.copilotOnly || options.collector?.timers !== false)) {
        throw new BoardError("Inspection requires the authenticated Copilot owner with automatic collection disabled.", 409);
    }
    const services = { deletion, search, copilotOnly: access?.copilotOnly === true,
        manualCollectionAvailable: access?.manualCollectionAvailable };
    const sessions = new Map();
    let collector, reclaimer;
    const githubProfile = createGitHubProfile(session, {
        ...(access?.copilotOnly ? { readAppProfile: () => collector.readAppProfile() } : {}),
        ...options.githubProfile,
    });
    const profileRoutes = createGitHubProfileRoutes(githubProfile, {
        ownerActive: owner => [...sessions.values()].some(entry => (entry.owner === owner || entry.privateOwner === owner) && Date.now() - entry.lastUsed < ttlMs),
    });
    const nonce = randomBytes(24).toString("hex");
    const runtimeId = randomUUID();
    const accessBootstrap = Object.freeze({
        schemaVersion: 1, mode: access ? "enforced" : "unbound", runtimeId, ...(access ? ACCESS_TIMING : {}),
        ...(access?.copilotOnly ? { collectionMode: "copilot-only" } : {}),
    });
    const ttlMs = options.sessionTtlMs ?? 30 * 60 * 1000;
    const releaseAccess = access?.subscribe(() => {
        profileRoutes.close();
        githubProfile.invalidate();
        exports.invalidateDerived?.();
        exports.discardAll();
        recollection.release(); usageRecordCounts.release();
        invalidateAssessmentCache();
        search.invalidate("wire-access-revoked");
        for (const entry of sessions.values()) entry.privateOwner = null;
    });
    const routes = { ...assessmentRoutes, ...intentionRoutes, "/api/trends": "get_trends", "/api/period-comparison": "get_period_comparison", "/api/assessment/response-timing/qualify": "qualify_response_timing", "/api/collection/models/qualify": "qualify_interaction_models", "/api/collection/status": "collection_status", "/api/collection/configure": "configure_collection", "/api/collection/enabled": "set_collection_enabled", "/api/collection/now": "collect_now", "/api/analytics": "get_analytics", "/api/snapshot": "get_snapshot", "/api/interaction/client-ids": "get_client_ids", "/api/refresh": "reload_snapshot", "/api/import": "refresh_history", "/api/record": "record_graph_metadata", "/api/move": "move_card", "/api/preview": "preview_export", "/api/export": "confirm_export" };
    let origin, pickerOpen = false;
    let ready = false;
    const watches = new Map();
    const controlError = (code, status) => Object.assign(new BoardError(`WIRE access watch: ${code}.`, status), { code });
    function watch(capability, entry, input, res) {
        if (res.destroyed || res.writableEnded) return;
        validateObject(input, ["schemaVersion", "after"], ["schemaVersion", "after"]);
        if (input.schemaVersion !== 1) throw controlError("wire_access_watch_invalid", 422);
        if (input.after !== null) {
            validateObject(input.after, ["runtimeId", "authorizationRevision"], ["runtimeId", "authorizationRevision"]);
            if (typeof input.after.runtimeId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.after.runtimeId)
                || !Number.isSafeInteger(input.after.authorizationRevision) || input.after.authorizationRevision < 0) {
                throw controlError("wire_access_watch_invalid", 422);
            }
        }
        const current = access.control();
        if (input.after?.runtimeId === runtimeId && input.after.authorizationRevision > current.authorizationRevision) {
            throw controlError("wire_access_watch_future", 409);
        }
        watches.get(capability)?.fail(controlError("wire_access_watch_replaced", 409));
        return new Promise(resolve => {
            let completed = false, timer, unsubscribe;
            const cleanup = () => {
                if (completed) return;
                completed = true;
                clearTimeout(timer); unsubscribe?.();
                if (watches.get(capability) === pending) watches.delete(capability);
                res.off("close", lost);
                resolve();
            };
            function finish(status, body) {
                if (completed) return;
                try {
                    if (!res.destroyed && !res.writableEnded) sendJSON(res, status, body);
                } catch {
                    console.error("[workiq-runtime] access watch delivery failed", { code: "ACCESS_WATCH_DELIVERY_FAILED" });
                    res.destroy();
                } finally { cleanup(); }
            }
            const pending = {
                fail(error) { finish(error.status, { code: error.code, error: error.message }); },
            };
            const lost = () => cleanup();
            function publish(value) {
                if (!ready) return pending.fail(controlError("wire_access_runtime_closed", 503));
                if (sessions.get(capability) !== entry || Date.now() - entry.lastUsed >= ttlMs) {
                    return pending.fail(controlError("session_expired", 403));
                }
                if (!value) return pending.fail(controlError("wire_access_control_unavailable", 503));
                finish(200, { ...accessBootstrap, ...value });
            }
            const observe = value => {
                if (!value || !input.after || input.after.runtimeId !== runtimeId
                    || input.after.authorizationRevision !== value.authorizationRevision) publish(value);
            };
            watches.set(capability, pending);
            res.once("close", lost);
            // Registration and its current-state seed are synchronous; no change can fall between them.
            try {
                const release = access.subscribeControl(observe);
                if (completed) release();
                else {
                    unsubscribe = release;
                    timer = setTimeout(() => {
                        try { publish(access.control()); }
                        catch (error) { pending.fail(error instanceof BoardError ? error : controlError("wire_access_control_unavailable", 503)); }
                    }, Math.max(0, Math.min(ACCESS_TIMING.maxWaitMs, ttlMs - (Date.now() - entry.lastUsed))));
                    timer.unref();
                }
            } catch (error) {
                pending.fail(error instanceof BoardError ? error : controlError("wire_access_control_unavailable", 503));
            }
        });
    }
    function discard(capability) {
        const entry = sessions.get(capability);
        if (entry) {
            watches.get(capability)?.fail(controlError("session_expired", 403));
            access?.releaseOwner(entry.owner);
            const owner = entry.privateOwner ?? entry.owner;
            recollection.release(owner); usageRecordCounts.release(owner);
            exports.discard(owner); profileRoutes.release(owner); void search.release(owner, "session-released");
            documentationRoutes.release(entry.owner);
        }
        sessions.delete(capability);
        updateListeners.get(capability)?.();
    }
    function prune() {
        for (const [capability, entry] of sessions) if (Date.now() - entry.lastUsed >= ttlMs) discard(capability);
    }
    // One update per installation. It never waits for, or asks, other views:
    // each page keeps its own unsaved work across the restart (web/app-update.mjs).
    // Only work running inside this runtime can delay the handoff, and it is named.
    let installationUpdate, appUpdateFenced = false, draining = false, lastRefusal;
    const activeRequests = new Map();
    const updateListeners = new Map();
    const waitLimitMs = options.updateWaitMs ?? 10 * 60000, drainLimitMs = options.updateDrainMs ?? 20000;
    let updateStatusRevision = 0, sharedUpdateStatus, sharedUpdateKey;
    function publishUpdateStatus(status) {
        const key = JSON.stringify(status);
        if (key === sharedUpdateKey) return;
        sharedUpdateKey = key;
        sharedUpdateStatus = { ...status, coordinated: true, statusRevision: ++updateStatusRevision };
        for (const notify of [...updateListeners.values()]) notify();
    }
    const holdKinds = new Set(["settings", "report", "operation"]);
    // A page restores its unsaved edits only into the same store, approved source
    // and WIRE sign-in. Signed out, there is no scope to restore into.
    let storeKey;
    async function draftScope() {
        const identity = access ? await access.draftIdentity() : { wire: "signed-in", signIn: null, partition: null };
        if (identity.wire !== "signed-in") return null;
        storeKey ??= realpath(resolveDataDir(session)).then(async directory => {
            const metadata = await stat(directory, { bigint: true });
            return JSON.stringify([directory, String(metadata.dev), String(metadata.ino)]);
        });
        return createHash("sha256").update(JSON.stringify(["wire-unsaved-edits-v2", await storeKey, collector.sourceBasis(),
            identity.signIn, identity.partition])).digest("hex");
    }
    const requestLabels = [
        ["/api/export", "a report save"], ["/api/report-drafts/edit", "a report draft change"],
        ["/api/preview", "report preparation"], ["/api/privacy-review", "report preparation"], ["/api/report", "opening a report"],
        ["/api/collection/now", "a source check"], ["/api/refresh", "a source check"],
        ["/api/collection/status", "a Collection status read"], ["/api/collection/", "a collection settings change"],
        ["/api/recollection/", "history recollection"], ["/api/deletion/", "an activity deletion"], ["/api/artifact-deletion/", "a saved file deletion"],
        ["/api/usage-records/", "a usage record count"], ["/api/access/", "a WIRE account change"],
        ["/api/assessment/", "an insights change"], ["/api/tool-intentions/", "a privacy setting change"],
        ["/api/import", "an activity import"], ["/api/move", "an activity import"], ["/api/record", "an activity import"],
        ["/api/search/", "a search"],
    ];
    const requestLabel = url => requestLabels.find(([prefix]) => url.startsWith(prefix))?.[1] ?? "loading activity";
    // What is still running inside this runtime, oldest first. Views are never consulted.
    function pendingWork() {
        if (!ready) return { reason: "runtime-not-ready", label: "WIRE startup" };
        const oldest = [...activeRequests.values()].sort((a, b) => a.started - b.started)[0];
        if (oldest) return { reason: "request-active", label: requestLabel(oldest.url) };
        const collecting = collector.pendingForUpdate();
        if (collecting) return { reason: "collection-busy", label: collecting };
        return null;
    }
    function stageMessage(update) {
        switch (update.stage) {
        case "waiting": return `Waiting for ${update.waitingFor} to finish. WIRE installs the update right after.`;
        case "finishing": return `Finishing ${update.waitingFor} before restarting.`;
        case "restarting": return "Restarting WIRE.";
        default: return "Installing the update. WIRE is still running.";
        }
    }
    // An apply reply already names a wait it found, like a later status read.
    const stageFields = update => ({ message: stageMessage(update), operation: update.id,
        updateStage: { step: update.stage, ...(update.waitingFor && ["waiting", "finishing"].includes(update.stage) && { waitingFor: update.waitingFor }) } });
    function observeUpdate(capability, res, statusRevision) {
        const changed = () => statusRevision !== undefined && sharedUpdateStatus && statusRevision < updateStatusRevision;
        return new Promise(resolve => {
            const finish = () => {
                clearTimeout(timer); res.off("close", finish);
                if (updateListeners.get(capability) === finish) updateListeners.delete(capability);
                const entry = sessions.get(capability);
                if (!res.destroyed && (!entry || Date.now() - entry.lastUsed >= ttlMs)) {
                    sendJSON(res, 403, { code: "session_expired", error: "This view no longer has update permission." });
                } else if (!res.destroyed) {
                    const offer = installationUpdate?.notified && installationUpdate;
                    // The page can read this attempt's outcome after a lost reply.
                    if (offer) entry.updateAttempt = offer.outcome;
                    sendJSON(res, 200, !offer && changed() ? { status: sharedUpdateStatus }
                        : { candidate: offer?.candidate ?? null, operation: offer?.id ?? null, ...(offer?.auto && { automatic: true }) });
                }
                resolve();
            };
            const timer = setTimeout(finish, 20000);
            updateListeners.get(capability)?.();
            updateListeners.set(capability, finish); res.once("close", finish);
            if (installationUpdate?.notified || changed() || res.destroyed) finish();
        });
    }
    function clearUpdate(update) {
        if (installationUpdate !== update) return;
        installationUpdate = undefined;
        clearInterval(update.watchTimer);
        if (!appUpdateFenced) collector.resumeAfterUpdate();
    }
    function refuse(update, message, handoff = false) {
        update.outcome.message = message;
        // The launcher reports a refused handoff in its own words; name the work instead.
        if (handoff) lastRefusal = { candidate: update.candidate, message };
        if (update.auto && !update.dispatched) update.outcome.deferred = true;
    }
    async function proceed(update, input) {
        try {
            // Pausing stops the next scheduled pass; the current one finishes at its own checkpoint.
            collector.pauseForUpdate();
            for (const deadline = Date.now() + waitLimitMs;;) {
                if (installationUpdate !== update) return;
                // A closing runtime installs nothing and must not stay alive for this wait.
                if (!ready) { refuse(update, "WIRE stopped before installing the update. Nothing was installed."); clearUpdate(update); return; }
                const work = pendingWork();
                if (!work) break;
                if (Date.now() >= deadline) {
                    refuse(update, `WIRE didn't install the update because ${work.label} was still running after ${Math.round(waitLimitMs / 60000)} minutes. Nothing was installed; WIRE is still running this version. Choose Update and restart again later.`);
                    clearUpdate(update); return;
                }
                if (update.stage !== "waiting" || update.waitingFor !== work.label) Object.assign(update, { stage: "waiting", waitingFor: work.label });
                await delay(50, undefined, { ref: false });
            }
            if (update.auto) autoDispatched = input.candidate;
            Object.assign(update, { stage: "installing", dispatched: true });
            const response = await updates.request(update.auto ? { ...input, operation: update.id } : input);
            if (!["preparing", "restarting"].includes(response.phase)) {
                refuse(update, response.message || "The update was not started.");
                clearUpdate(update); return;
            }
            // A launcher failure before the handoff never calls resume; read it back.
            update.watchTimer = setInterval(() => {
                if (installationUpdate !== update || appUpdateFenced) return;
                updates.request({ action: "status" }).then(status => {
                    if (installationUpdate === update && !appUpdateFenced && !["preparing", "restarting", "checking"].includes(status.phase)) {
                        if (status.phase === "error" && status.message && !update.outcome.message) refuse(update, status.message);
                        clearUpdate(update);
                    }
                }, () => {});
            }, 3000);
            update.watchTimer.unref?.();
        } catch (error) {
            refuse(update, error.code === "wire_update_blocked" ? error.message : "The update could not be started. Check for updates and try again.");
            clearUpdate(update);
        }
    }
    let autoDispatched;
    async function applyUpdate(capability, input) {
        const entry = sessions.get(capability);
        if (installationUpdate) {
            // A second click, in any view, joins the same installation.
            if (installationUpdate.candidate !== input.candidate || !installationUpdate.notified) throw updateConflict("A different update is being prepared.");
            entry.updateAttempt = installationUpdate.outcome;
            return { ...installationUpdate.reply, ...stageFields(installationUpdate) };
        }
        const id = randomUUID();
        const auto = input.action === "auto-apply-v1";
        const update = { id, auto, candidate: input.candidate, outcome: { operation: id }, stage: "installing" };
        installationUpdate = update;
        lastRefusal = undefined;
        try {
            const available = await updates.request({ action: "status" });
            if (available.phase !== "available" || available.candidate !== input.candidate) throw updateConflict("The available update changed. Check again.");
            if (auto && (!available.automatic || available.installWhenSafeV1 !== true || available.availableRelease?.commit !== input.candidate
                || available.autoAttempted || autoDispatched === input.candidate)) throw updateConflict("Automatic installation is not available for this release.");
            if (installationUpdate !== update) throw updateConflict("The update was interrupted. Check again.");
            update.reply = { ...available, phase: "preparing" };
        } catch (error) {
            clearUpdate(update);
            throw error;
        }
        update.notified = true;
        entry.updateAttempt = update.outcome;
        for (const notify of [...updateListeners.values()]) notify();
        void proceed(update, input);
        return { ...update.reply, ...stageFields(update) };
    }
    const updates = createUpdateBridge({ channel: options.updateChannel,
        ...(Object.hasOwn(options, "releaseNotesFetcher") && { releaseNotesFetcher: options.releaseNotesFetcher }),
        // Notes arrived after views last read: share them like any other status change.
        onReleaseNotes() {
            if (installationUpdate || appUpdateFenced) return;
            updates.request({ action: "status" }).then(status => {
                if (!installationUpdate && !appUpdateFenced && !["checking", "preparing", "restarting"].includes(status.phase)) publishUpdateStatus(status);
            }, () => {});
        },
        quiesce() {
            const attempt = installationUpdate;
            if (!attempt?.dispatched) throw quiesceConflict("handoff-ended");
            // New work is refused as not started; admitted work finishes once.
            draining = true;
            return (async () => {
                try {
                    for (const deadline = Date.now() + drainLimitMs;;) {
                        if (attempt !== installationUpdate) throw quiesceConflict("handoff-ended");
                        const work = pendingWork();
                        if (!work) {
                            collector.fenceForUpdate(); appUpdateFenced = true;
                            attempt.stage = "restarting";
                            return;
                        }
                        Object.assign(attempt, { stage: "finishing", waitingFor: work.label });
                        if (Date.now() >= deadline) {
                            refuse(attempt, `WIRE didn't restart because ${work.label} was still running. Nothing was installed; WIRE is still running this version. Choose Update and restart again when it finishes.`, true);
                            throw quiesceConflict(work.reason);
                        }
                        await delay(25);
                    }
                } finally { draining = false; }
            })();
        },
        resume() { collector.resumeAfterUpdate(); appUpdateFenced = false; },
    });
    // A managed runtime runs from an update slot; its original clone's Git directory holds the official refs.
    const managedGitDir = updates.managed && process.env.WIRE_UPDATE_DIRECTORY ? path.dirname(process.env.WIRE_UPDATE_DIRECTORY) : null;
    const documentationRoutes = createDocumentationRoutes(options.documentation?.source ?? createDocumentationSource({
        root: fileURLToPath(new URL("..", import.meta.url)),
        gitDir: managedGitDir, running: updates.build, ...options.documentation?.sourceOptions }), {
        ownerActive: owner => [...sessions.values()].some(entry => entry.owner === owner && Date.now() - entry.lastUsed < ttlMs),
    });
    // A closed or reloaded tab can't always say goodbye. At the cap, the panel silent
    // longest, with nothing in flight (an open page keeps its access watch running), gives way.
    const silentPanelMs = options.silentPanelMs ?? 15000;
    function retireSilentPanel() {
        let quietest;
        for (const [capability, entry] of sessions) {
            if (entry.inFlight > 0 || Date.now() - entry.seen < silentPanelMs) continue;
            if (!quietest || entry.seen < quietest[1].seen) quietest = [capability, entry];
        }
        if (quietest) discard(quietest[0]);
    }
    function issue(browserPage = false, inspectionOnly = false) {
        prune();
        if (sessions.size >= 128) retireSilentPanel();
        if (sessions.size >= 128) throw new BoardError("WIRE already has 128 tabs and panels in use, so this one wasn't opened. Close WIRE tabs you aren't using, then reload this page.", 429);
        const capability = randomBytes(32).toString("hex");
        sessions.set(capability, { owner: randomUUID(), lastUsed: Date.now(), seen: Date.now(), inFlight: 0, browserPage, inspectionOnly });
        return capability;
    }
    const handleRequest = async (req, res) => {
        // Count from admission through completion, including a slow request body and detached HTTP client.
        const operating = req.method === "POST" && !req.url.startsWith("/api/documentation/") && ![ACCESS_PATHS.watch, "/api/app-update", "/api/session/release",
            "/api/app-update/watch", "/api/app-update/release-panel"].includes(req.url);
        if (operating && draining) {
            res.setHeader("Connection", "close");
            return sendJSON(res, 503, { code: "wire_update_restarting",
                error: "WIRE is restarting to install an update. This wasn't started. Do it again after WIRE reopens." });
        }
        if (operating) activeRequests.set(req, { url: req.url, started: Date.now() });
        let mutation = false;
        let detachAccess, readAccess;
        let mutationDispatched = false;
        let globalMutation = false;
        let reportSaveRefusal = null, recollectionRefusal = null;
        let configurationRefused = false;
        let assertRequest = () => {};
        let collectionAdmission = Object.freeze({
            check: () => readAccess ? readAccess.publish(assertRequest) : assertRequest(),
            dispatched: () => { mutationDispatched = true; },
        });
        const commit = work => readAccess ? readAccess.admit(() => {
            assertRequest();
            mutationDispatched = true;
            return work();
        }) : work();
        const requestServices = () => ({
                ...services,
                readGeneration: readAccess?.generation,
                localSignIn: readAccess?.localSignIn,
                signIns: readAccess?.signIns,
                globalCollectionControl: access?.globalCollectionControl
                    ? () => access.globalCollectionControl(collectionAdmission) : undefined,
                commitMutation: commit,
                collectionAdmission: collectionBound ? collectionAdmission : undefined,
                coordinateAssessment: work => recorderDiagnostics.exclusiveActivity(() => {
                    const admitted = () => commit(work);
                    return collectorFor(session)?.exclusiveActivity(admitted) ?? admitted();
                }),
            });
        const action = async (owner, name, input) => {
            try { return await executeAction(session, exports, owner, name, input, requestServices()); }
            catch (error) {
                if (name === "confirm_export") reportSaveRefusal = takeReportSaveRefusal(error, exports, session, owner, input.previewId);
                // The bound collector marks dispatch immediately before the first configuration write.
                configurationRefused = req.url === "/api/collection/configure" && name === "configure_collection"
                    && access?.copilotOnly === true && collectionBound && !mutationDispatched && error instanceof BoardError
                    && ["source_paths_invalid", "source_metadata_unavailable", "source_metadata_invalid",
                        "source_mapping_unsupported", "source_reader_unavailable", "usage_account_unavailable", "window_narrowing_unavailable"].includes(error.code);
                throw error;
            }
        };
        function finishMutation() { if (mutation) { mutation = false; search.endMutation(); } }
        function send(response, status, object) { finishMutation(); return sendJSON(response, status, object); }
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}' 'self'; worker-src 'self'; style-src ${browserAssets ? "'self' " : ""}'unsafe-inline'; font-src data:; img-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'self'`);
        try {
            if (ready && origin && req.method === "GET" && req.url === "/" && req.headers.origin === undefined
                && (!req.headers["sec-fetch-mode"] || req.headers["sec-fetch-mode"] === "navigate")
                && (!req.headers["sec-fetch-dest"] || req.headers["sec-fetch-dest"] === "document")) {
                const alias = new URL(origin);
                alias.hostname = "localhost";
                if (req.headers.host === alias.host) {
                    // Entry spelling only: authority and content are issued at the canonical origin.
                    res.writeHead(302, { Location: `${origin}/`, "Content-Length": "0" });
                    return res.end();
                }
            }
            if (!origin || req.headers.host !== new URL(origin).host) throw new BoardError("Forbidden host.", 403);
            if (req.headers.origin && req.headers.origin !== origin) throw new BoardError("Foreign origin denied.", 403);
            if (!ready) {
                // A reconnecting page can otherwise keep reusing its last socket during clean shutdown.
                res.setHeader("Connection", "close");
                throw new BoardError("The local evidence runtime is not ready.", 503);
            }
            if (sessions.get(req.headers["x-board-capability"])?.inspectionOnly
                && (req.method !== "POST" || req.url !== "/api/usage-records/preview")) {
                throw new BoardError("This panel can only inspect the named count.", 403);
            }
            if (req.method === "GET" && req.url === "/health") return send(res, 200, { service: "workiq-evidence", protocol: 1, runtimeId,
                // What the Copilot plugin can rely on; raised only when the plugin needs something older WIRE lacks.
                pluginApi: 1,
                ...(installationUpdate && { updating: true }),
                ...(updates.managed ? { build: updates.build, clientEntry: browserAssets?.entry ?? null } : {}) });
            if (appUpdateFenced && req.url !== "/api/app-update") throw updateConflict("WIRE is restarting to apply an update.");
            if (req.method === "GET" && req.url === "/assets/chart-image-frame") {
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy":
                    "sandbox allow-same-origin; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" });
                return res.end('<!doctype html><meta name="wire-chart-image"><title>Chart image</title><body></body>');
            }
            const asset = req.method === "GET" && browserAssets?.get(req.url);
            if (asset) {
                res.writeHead(200, { "Content-Type": asset.type, "Content-Length": asset.bytes.length,
                    "Cache-Control": "public, max-age=31536000, immutable" });
                return res.end(asset.bytes);
            }
            if (req.method === "GET" && Object.hasOwn(browserModules, req.url)) {
                const bytes = await readFile(new URL(browserModules[req.url], import.meta.url));
                res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Content-Length": bytes.length });
                return res.end(bytes);
            }
            const pdfResource = /^\/assets\/pdf-(fonts|cmaps)\/([A-Za-z0-9_-]+\.(?:pfb|ttf|bcmap))$/.exec(req.url);
            if (req.method === "GET" && pdfResource) {
                const directory = pdfResource[1] === "fonts" ? "standard_fonts" : "cmaps";
                const bytes = await readFile(new URL(`../node_modules/pdfjs-dist/${directory}/${pdfResource[2]}`, import.meta.url));
                res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": bytes.length });
                return res.end(bytes);
            }
            if (req.method === "GET" && ["/favicon.svg", FAVICON_PATH].includes(req.url)) {
                res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Content-Length": Buffer.byteLength(logoSvg), "Cache-Control": "no-cache" });
                return res.end(logoSvg);
            }
            // Match the request-target's literal path, without decoding or resolving aliases.
            if (req.method === "GET" && isPagePath(req.url.split("?", 1)[0])) {
                // This entry carries this runtime's own current transport. External
                // transports must qualify compatibility before separate issuance.
                const html = renderHtmlShell(issue(true), nonce, accessBootstrap, browserAssets, { copilotAgent: Boolean(options.copilotAgent) });
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                return res.end(html);
            }
            if (req.method === "POST") {
                if (req.headers.origin !== origin) throw new BoardError("Same-origin writes only.", 403);
                if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? "")) throw new BoardError("JSON content type required.", 415);
                if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") throw new BoardError("Same-origin requests only.", 403);
            }
            if (req.method === "POST" && req.url === "/api/session") {
                const request = await readBody(req);
                validateObject(request, inspectChat ? ["inspectionOnly"] : []);
                if (Object.hasOwn(request, "inspectionOnly") && request.inspectionOnly !== true) throw new BoardError("Invalid inspection panel.", 422);
                if (req.headers["x-wire-session-protocol"] !== "1") {
                    throw Object.assign(new BoardError(
                        "This WIRE client needs an update. Reload the page, or update and reload the WIRE canvas extension. No panel was opened.", 409),
                    { code: "WIRE_CLIENT_UPDATE_REQUIRED" });
                }
                return send(res, 200, { capability: issue(false, request.inspectionOnly === true), runtimeId, accessBootstrap,
                    ...(request.inspectionOnly && { inspectionOnly: true }) });
            }
            prune();
            if (profileRoutes.matchesImage(req.url)) {
                if (access) {
                    readAccess = await access.read("profile-image-route");
                    detachAccess = access.bindResponse(res, readAccess, runtimeId);
                }
                return await profileRoutes.image(req, res);
            }
            if (documentationRoutes.matchesAsset(req.url)) return await documentationRoutes.asset(req, res);
            const capability = req.headers["x-board-capability"];
            if (req.url === "/api/app-update/release-panel") {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                const input = await readBody(req);
                validateObject(input, ["startingRuntime"]);
                // A departing page retires only its own grant. It cannot renew one or read data.
                const departing = sessions.get(capability);
                if (!departing?.browserPage || Object.hasOwn(input, "startingRuntime") && input.startingRuntime !== runtimeId)
                    throw new BoardError("Unknown update panel.", 403);
                discard(capability);
                return send(res, 200, { released: true });
            }
            const entry = typeof capability === "string" && /^[a-f0-9]{64}$/.test(capability) ? sessions.get(capability) : undefined;
            if (!entry) return send(res, 403, { code: "session_expired", error: "Local panel connection expired. Reconnect before continuing; actions were not replayed." });
            entry.seen = Date.now(); entry.inFlight++;
            res.once("close", () => { entry.inFlight--; entry.seen = Date.now(); });
            if (entry.reopening && ![ACCESS_PATHS.status, ACCESS_PATHS.watch, "/api/app-update/discovery", "/api/session/release"].includes(req.url))
                throw updateConflict("This WIRE connection is reopening its page; no new work was accepted.");
            collectionAdmission = Object.freeze({ ...collectionAdmission, owner: entry.owner });
            if (![ACCESS_PATHS.watch, "/api/app-update/watch"].includes(req.url)) entry.lastUsed = Date.now();
            const panelActive = () => sessions.get(capability) === entry && Date.now() - entry.lastUsed < ttlMs;
            function assertPanelActive() {
                if (panelActive()) return;
                const error = new BoardError("Local panel connection expired. No action was replayed.", 403);
                error.code = "session_expired";
                throw error;
            }
            assertRequest = assertPanelActive;
            if (req.url === "/api/app-update/watch") {
                if (req.method !== "POST" || !entry.browserPage || !updates.managed) throw updateConflict("Update coordination requires an active WIRE page.");
                const input = await readBody(req);
                assertPanelActive();
                validateObject(input, ["statusRevision"]);
                if (input.statusRevision !== undefined && (!Number.isSafeInteger(input.statusRevision) || input.statusRevision < 0))
                    throw new BoardError("Invalid update status revision.", 422);
                return await observeUpdate(capability, res, input.statusRevision);
            }
            if (req.url === "/api/app-update") {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                if (!entry.browserPage) throw new BoardError("Open WIRE in a browser to manage app updates.", 403);
                const request = await readBody(req);
                validateUpdateRequest(request);
                assertPanelActive();
                if (appUpdateFenced && request.action !== "status") throw updateConflict("An update is already restarting WIRE.");
                if (request.action === "apply" || request.action === "auto-apply-v1") {
                    return send(res, 200, await applyUpdate(capability, request));
                }
                const active = installationUpdate;
                if (active && request.action !== "status" && request.action !== "auto-check") throw updateConflict("WIRE is already preparing an update.");
                if (request.action === "check") lastRefusal = undefined;
                const readRevision = updateStatusRevision;
                const read = active ? { action: "status" } : request;
                const { discoveryTicket, ...status } = await updates.request(updates.managed && ["status","auto-check"].includes(read.action)
                    ? {...read, observer: entry.discoveryId ??= randomUUID()} : read);
                if (status.phase === "error" && lastRefusal && status.candidate === lastRefusal.candidate
                    && status.message.includes(`${lastRefusal.candidate.slice(0, 12)} stopped before restart`)) status.message = lastRefusal.message;
                const published = updates.managed && !active && request.action !== "status" && !["checking","preparing","restarting"].includes(status.phase);
                if (published) publishUpdateStatus(status);
                if (active?.dispatched && !appUpdateFenced && ["error", "manual"].includes(status.phase)) clearUpdate(active);
                if (active?.auto && status.deferredInstall?.operation === active.id && status.phase === "available") {
                    autoDispatched = undefined; clearUpdate(active);
                }
                // A view that learns of the update here can read its outcome later.
                if (active && active === installationUpdate && active.notified) entry.updateAttempt = active.outcome;
                const progress = active && active === installationUpdate
                    ? { phase: active.stage === "restarting" ? "restarting" : "preparing", ...stageFields(active) }
                    : null;
                return send(res, 200, { ...status, ...progress, ...(autoDispatched && autoDispatched === status.candidate && { autoAttempted: true }),
                    ...(discoveryTicket && { discoveryTicket }), ...(updates.managed && { coordinated: true, statusRevision: published ? updateStatusRevision : readRevision }),
                    draftScope: await draftScope() ?? undefined,
                    ...(request.action === "status" && entry.updateAttempt?.message && { refusal: entry.updateAttempt }) });
            }
            if (req.url === ACCESS_PATHS.status) {
                if (req.method !== "GET") throw new BoardError("Method not allowed.", 405);
                if (!access) return send(res, 200, accessBootstrap);
                const status = await access.status();
                assertPanelActive();
                if (collectionBound) status.enforcement.acquisition = access.copilotOnly
                    ? "copilot-collector-integrated" : "fixture-collector-integrated";
                return send(res, 200, { ...status, ...accessBootstrap });
            }
            if (req.url === ACCESS_PATHS.watch) {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                const input = await readBody(req);
                assertPanelActive();
                if (!access) throw controlError("wire_access_unbound", 503);
                return await watch(capability, entry, input, res);
            }
            if (access && [ACCESS_PATHS.command, ACCESS_PATHS.receipt].includes(req.url)) {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                const input = await readBody(req);
                assertPanelActive();
                assertReleasedRequest("copilot-only", req.url, input);
                if (req.url === ACCESS_PATHS.command) return send(res, 200, await access.command(entry.owner, input, panelActive));
                const receipt = await access.receipt(entry.owner, input);
                assertPanelActive();
                return send(res, 200, receipt);
            }
            if (req.url === "/api/session/release") {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                validateObject(await readBody(req), []);
                discard(capability);
                return send(res, 200, { released: true });
            }
            if (access) {
                readAccess = await access.read(entry.owner);
                if (!panelActive()) {
                    readAccess.release();
                    return send(res, 403, { code: "session_expired", error: "Local panel connection expired. No action was replayed." });
                }
                detachAccess = access.bindResponse(res, readAccess, runtimeId);
                entry.privateOwner = readAccess.owner;
            }
            const owner = readAccess?.owner ?? entry.owner;
            if (req.url === "/api/app-update/discovery") {
                if (req.method !== "POST" || !readAccess || !updates.managed || entry.browserPage)
                    throw new BoardError("A current reconnected WIRE session is required.", 403);
                const input = await readBody(req);
                const fields = ["runtimeId","previousRuntime","build","clientEntry","observer","expires","seal"];
                validateObject(input, [...fields, "hold"], fields);
                const {hold, ...ticket} = input;
                if (hold !== undefined && (typeof hold !== "string" || hold !== "" && !holdKinds.has(hold)))
                    throw new BoardError("Unknown reconnected view state.", 422);
                if (input.runtimeId !== runtimeId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.previousRuntime)
                    || input.previousRuntime === runtimeId || input.build !== updates.build || input.clientEntry !== browserAssets?.entry
                    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.observer))
                    throw Object.assign(new BoardError("This tab does not match the running WIRE instance. Reopen WIRE after finishing your work.",409),
                        {code:"wire_update_observer_ineligible"});
                if (entry.updateObserver && entry.updateObserver !== input.observer) throw updateConflict("This connection already has an update observer.");
                const proof = await updates.request({...ticket, action:"verify-discovery"});
                if (proof.verified !== true) throw new BoardError("This tab's update observer could not be verified. Finish your work and reopen WIRE.",403);
                readAccess.publish(assertPanelActive);
                if (appUpdateFenced) throw updateConflict("WIRE is restarting to apply an update.");
                entry.updateObserver = input.observer;
                if (hold === "") {
                    // This document fenced itself before requesting a fresh page. The
                    // verified discovery receipt is not a replacement browser capability.
                    entry.reopening = true;
                    return send(res, 200, { reopen: true, runtimeId });
                }
                if (entry.reopening) throw updateConflict("This WIRE connection already requested a fresh page.");
                // Only a document from a WIRE version before one-click updates observes here. It
                // reopens once its own work is done; it never holds another view's update.
                if (installationUpdate) throw updateConflict("WIRE is preparing an update.");
                // No caller-selected command: even automatic checks are subject
                // to the launcher's saved preference, in-flight check and deadline.
                const status = await updates.request({action:"auto-check"});
                readAccess.publish(assertPanelActive);
                if (!installationUpdate) publishUpdateStatus(status);
                return send(res, 200, { ...status, discoveryTicket:proof.discoveryTicket });
            }
            // Guides are repository documentation, not retained activity; image tickets belong to the panel.
            if (documentationRoutes.matches(req.url)) {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                const input = await readBody(req);
                const result = await documentationRoutes.handle(req.url, input, entry.owner);
                assertPanelActive();
                return send(res, 200, result);
            }
            if (req.url === GITHUB_PROFILE_PATH) {
                if (req.method !== "GET") throw new BoardError("Method not allowed.", 405);
                return send(res, 200, await profileRoutes.read(owner));
            }
            // Whether WIRE's agent is added to GitHub Copilot, and Add. Only the installed WIRE supplies this;
            // without it the offers stay hidden.
            if (req.url === "/api/copilot-agent/status" || req.url === "/api/copilot-agent/add") {
                if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
                validateObject(await readBody(req), []);
                assertPanelActive();
                if (!options.copilotAgent) return send(res, 200, { available: false });
                return send(res, 200, req.url.endsWith("/add") ? options.copilotAgent.add() : await options.copilotAgent.status());
            }
            if (req.method === "GET" && req.url === "/api/state") return send(res, 200,
                await currentStatePayload(session, undefined, undefined, requestServices()));
            if (req.method !== "POST") throw new BoardError("Method not allowed.", 405);
            const input = await readBody(req);
            assertReleasedRequest("copilot-only", req.url, input);
            readAccess?.publish(() => {});
            if (req.url === "/api/collection/pick-path") {
                if (!collectionBound || !access?.copilotOnly) {
                    throw new BoardError("Browsing requires a signed-in local Copilot source. Enter the path directly.", 403);
                }
                if (!entry.browserPage) throw new BoardError("Reload the WIRE page to browse, or enter the path directly.", 403);
                validateObject(input, ["field"], ["field"]);
                collectionAdmission.check();
                if (pickerOpen) throw new BoardError("A source picker is already open. Finish that selection first.", 409);
                pickerOpen = true;
                try {
                    const selected = await pickSourcePath(input.field, readAccess.signal);
                    collectionAdmission.check();
                    return send(res, 200, { path: selected });
                } finally { pickerOpen = false; }
            }
            if (access?.copilotOnly && req.url === "/api/collection/sources/status") {
                validateObject(input, []);
                return send(res, 200, await sourceAwareCollectionStatus(session, requestServices()));
            }
            if (access?.copilotOnly && req.url === "/api/collection/global/enabled") {
                validateObject(input, ["schemaVersion", "enabled", "generation", "authorizationRevision", "expectedRevision"],
                    ["schemaVersion", "enabled", "generation", "authorizationRevision", "expectedRevision"]);
                globalMutation = true;
                await access.setGlobalCollectionEnabled(input, collectionAdmission);
                return send(res, 200, await sourceAwareCollectionStatus(session, requestServices()));
            }
            if (collectionBound && access?.copilotOnly
                && ["/api/recollection/sources", "/api/recollection/preview", "/api/recollection/confirm", "/api/recollection/fetch-diagnostic"].includes(req.url)) {
                readAccess.publish(assertPanelActive);
                const ticket = access.recollectionRequest(readAccess, collectionAdmission, req.url.slice("/api/recollection/".length));
                if (req.url === "/api/recollection/fetch-diagnostic") {
                    const result = await collector.inspectOriginalFetch(owner, ticket, input);
                    return readAccess.publish(() => { assertPanelActive(); return send(res, 200, result); });
                }
                if (req.url === "/api/recollection/sources") {
                    validateObject(input, []);
                    return send(res, 200, await recollection.sources(owner, ticket));
                }
                if (req.url === "/api/recollection/preview") return send(res, 200, await recollection.preview(owner, input, ticket));
                try { return send(res, 200, await recollection.confirm(owner, input, ticket)); }
                catch (error) {
                    const qualifiedRefusal = error.code === "RECOLLECTION_NOT_QUALIFIED"
                        ? input.mode === "verified-records-only" && [409, 413, 422].includes(error.status)
                        : error.status === 409 && ["RECOLLECTION_SELECTION_CHANGED", "RECOLLECTION_EFFECTS_CHANGED", "RECOLLECTION_METADATA_CHANGED",
                            "COLLECTION_SOURCE_CHANGED", "RECOLLECTION_PREVIEW_EXPIRED", "RECOLLECTION_BASIS_CHANGED"].includes(error.code);
                    if (!mutationDispatched && error instanceof BoardError && qualifiedRefusal) {
                        recollectionRefusal = { operationId: input.operationId, outcome: "not-saved" };
                    }
                    throw error;
                }
            }
            if (collectionBound && access?.copilotOnly && ["/api/usage-records/preview", "/api/usage-records/confirm"].includes(req.url)) {
                readAccess.publish(assertPanelActive);
                const purpose = req.url.slice("/api/usage-records/".length);
                if (inspectChat && (!entry.inspectionOnly || purpose !== "preview")) throw new BoardError("Use the approved inspection panel. Nothing was saved.", 403);
                const ticket = access.recollectionRequest(readAccess, collectionAdmission, purpose);
                if (inspectChat) return send(res, 200, await recorderDiagnostics.exclusiveActivity(() => inspectChat(session, collector, owner, ticket, input)));
                if (purpose === "preview") return send(res, 200, await usageRecordCounts.preview(owner, input, ticket));
                try { return send(res, 200, await usageRecordCounts.confirm(owner, input, ticket)); }
                catch (error) {
                    // Only a refusal proven before the writer is reported as not saved; anything later stays uncertain.
                    if (!mutationDispatched && error instanceof BoardError && error.status === 409
                        && ["USAGE_COUNT_CHANGED", "USAGE_COUNT_METADATA_CHANGED", "USAGE_COUNT_EXPIRED", "USAGE_COUNT_UNAVAILABLE"].includes(error.code)) {
                        recollectionRefusal = { operationId: input?.operationId, outcome: "not-saved" };
                    }
                    throw error;
                }
            }
            access?.assertRoute(req.url, input, collectionBound);
            if (req.url === "/api/search/events") return await search.attach(owner, res, input);
            if (req.url === "/api/search/query") return send(res, 200, search.query(owner, input));
            if (req.url === "/api/search/open") return send(res, 200, await search.open(owner, input));
            if (req.url === "/api/search/status") {
                validateObject(input, []);
                return send(res, 200, search.panelStatus(owner));
            }
            if (req.url === "/api/search/cancel") {
                validateObject(input, []);
                return send(res, 200, search.cancel(owner));
            }
            if (req.url === "/api/search/close") {
                validateObject(input, []);
                await search.release(owner);
                return send(res, 200, { state: "closed" });
            }
            const canvasRead = req.url === "/api/canvas" && typeof input?.action === "string"
                && (input.action.startsWith("get_") || ["collection_status", "reload_snapshot", "preview_export"].includes(input.action));
            // Model qualification signals applied changes itself; receipt/no-op reads must not fence Search.
            const modelQualification = req.url === "/api/collection/models/qualify"
                || req.url === "/api/canvas" && input?.action === "qualify_interaction_models";
            // Draft membership is not indexed activity or a saved report. Editing it must not retire analytical Search.
            if (!searchSafeReads.has(req.url) && !canvasRead && !modelQualification && req.url !== "/api/report-drafts/edit") { mutation = true; search.beginMutation(); }
            if (req.url === "/api/artifact-deletion/preview") {
                if (input?.scope === "all-reports") validateObject(input, ["scope"], ["scope"]);
                else validateObject(input, ["artifactKind", "artifactId"], ["artifactKind", "artifactId"]);
                if (!deletion.previewArtifact) throw new BoardError("Saved-artifact deletion is not attached.", 503);
                return send(res, 200, await deletion.previewArtifact(owner, input));
            }
            if (req.url === "/api/artifact-deletion/confirm") {
                validateObject(input, ["operationId", "confirmed"], ["operationId", "confirmed"]);
                if (!deletion.confirmArtifact) throw new BoardError("Saved-artifact deletion is not attached.", 503);
                return send(res, 200, await deletion.confirmArtifact(owner, input, commit));
            }
            if (req.url === "/api/artifact-deletion/status") {
                validateObject(input, ["operationId", "receiptToken"], ["operationId"]);
                if (input.receiptToken !== undefined && (typeof input.receiptToken !== "string" || !/^[a-f0-9]{64}$/.test(input.receiptToken))) throw new BoardError("Invalid artifact receipt capability.", 422);
                return send(res, 200, await deletion.status(input.operationId, owner, input.receiptToken));
            }
            if (req.url === "/api/artifact-deletion/cancel") {
                validateObject(input, ["operationId"], ["operationId"]);
                return send(res, 200, deletion.cancel(owner, input.operationId));
            }
            if (req.url === "/api/report-artifacts/list") {
                validateObject(input, []);
                return send(res, 200, await readReportState(session,
                    state => ({ artifacts: state.exports.map(item => describeSavedArtifact(item, state)) })));
            }
            if (req.url === "/api/report-drafts/list" || req.url === "/api/report-drafts/edit") {
                const services = requestServices();
                const source = () => draftSource(session, services);
                if (req.url.endsWith("/list")) {
                    validateObject(input, []);
                    return send(res, 200, await exclusiveBoard(session, async state => {
                        const binding = await currentDraftSource(session, services);
                        if (!binding) throw new BoardError("The report draft source or account could not be verified.", 409);
                        binding.check(); return namedDraftCatalog(state, binding.key);
                    }, { readOnly: true }));
                }
                const check = () => readAccess ? readAccess.publish(assertRequest) : assertRequest();
                return send(res, 200, await commit(() => editNamedDrafts(session, source, input, check)));
            }
            if (req.url === "/api/report-comparison/open") {
                validateObject(input, ["bundleId"], ["bundleId"]);
                return send(res, 200, await readReportState(session,
                    state => readSavedComparison(session, state, input.bundleId)));
            }
            if (req.url === "/api/recollection/sources") {
                validateObject(input, []);
                return send(res, 200, await recollection.sources());
            }
            if (req.url === "/api/recollection/preview") return send(res, 200, await recollection.preview(owner, input));
            if (req.url === "/api/recollection/confirm") return send(res, 200, await recollection.confirm(owner, input));
            if (req.url === "/api/recollection/status") return send(res, 200, await recollection.status(owner, input));
            if (req.url === "/api/recollection/cancel") return send(res, 200, recollection.cancel(owner, input));
            if (req.url === "/api/usage-records/preview") return send(res, 200, await usageRecordCounts.preview(owner, input));
            if (req.url === "/api/usage-records/confirm") return send(res, 200, await usageRecordCounts.confirm(owner, input));
            if (req.url === "/api/usage-records/status") return send(res, 200, await usageRecordCounts.status(owner, input));
            if (req.url === "/api/usage-records/cancel") return send(res, 200, usageRecordCounts.cancel(owner, input));
            if (req.url === "/api/deletion/preview") return send(res, 200, await deletion.preview(owner, input));
            if (req.url === "/api/deletion/confirm") {
                const result = await deletion.confirm(owner, input, commit);
                if (result.phase === "complete") exports.discardAll();
                return send(res, 200, result);
            }
            if (req.url === "/api/deletion/status") {
                validateObject(input, ["operationId"], ["operationId"]);
                return send(res, 200, await deletion.status(input.operationId));
            }
            if (req.url === "/api/deletion/cancel") {
                validateObject(input, ["operationId"], ["operationId"]);
                return send(res, 200, deletion.cancel(owner, input.operationId));
            }
            if (req.url === "/api/record") {
                validateObject(input, ["confirmed", "attemptId"], ["confirmed", "attemptId"]);
                return send(res, 200, await recorderDiagnostics.start(input));
            }
            if (req.url === "/api/record/status") {
                validateObject(input, ["attemptId"]);
                let canStart = true;
                try { access?.assertRoute("/api/record", {}, collectionBound); }
                catch (error) {
                    if (error.code !== "wire_access_writer_integration_pending") throw error;
                    canStart = false;
                }
                return send(res, 200, { ...await recorderDiagnostics.status(input.attemptId), canStart });
            }
            if (req.url === "/api/privacy-review") {
                validateObject(input, ["previewId", "disclosureReviewed", "timeContext", "visibility"], ["previewId", "disclosureReviewed"]);
                const reviewed = await exports.review(owner, input.previewId, input.disclosureReviewed, input.timeContext,
                    { ...requestServices(), ...await admittedReportBrowser(session, input, requestServices()) });
                return send(res, 200, { ...reviewed });
            }
            if (req.url === "/api/cancel-preview") {
                validateObject(input, ["previewId"], ["previewId"]);
                exports.cancel(owner, input.previewId);
                return send(res, 200, { cancelled: true });
            }
            if (req.url === "/api/report/open") {
                validateObject(input, ["bundleId", "view", "kind", "original"], ["bundleId"]);
                if (input.view !== undefined && input.view !== true
                    || input.kind !== undefined && !["report", "comparison"].includes(input.kind)
                    || input.original !== undefined && input.original !== true
                    || input.view !== true && (input.kind !== undefined || input.original !== undefined)) {
                    throw new BoardError("Choose a supported saved report view.", 422);
                }
                const result = await readReportState(session,
                    state => input.view === true
                        ? readSavedReportView(session, state, input.bundleId, input.kind ?? "report", input.original === true)
                        : readSavedReportDocument(session, state, input.bundleId));
                return send(res, 200, result);
            }
            if (req.url === "/api/report-original") {
                validateObject(input, ["bundleId", "kind", "format"], ["bundleId", "kind", "format"]);
                const { bytes, binding, ...identity } = await readReportState(session, async (state, assertCurrent) => {
                    const original = await readLegacyReportOriginal(session, state, input.bundleId, input.kind, input.format);
                    assertLegacyReportOriginalCurrent(state, original.binding);
                    assertCurrent();
                    return original;
                });
                return send(res, 200, { ...identity, data: bytes.toString("base64"), encoding: "base64" });
            }
            if (req.url === "/api/artifact-file") {
                validateObject(input, ["bundleId", "kind", "format"], ["bundleId", "kind", "format"]);
                const { bytes, ...identity } = await readReportState(session,
                    state => readSavedArtifactFile(session, state, input.bundleId, input.kind, input.format));
                return send(res, 200, { ...identity, data: bytes.toString("base64"), encoding: "base64" });
            }
            if (req.url === "/api/report-file") {
                validateObject(input, ["bundleId", "name"], ["bundleId", "name"]);
                const result = await readReportState(session, async state => {
                    const bundle = state.exports.find((b) => b.bundleId === input.bundleId);
                    const file = bundle?.files?.[input.name];
                    const root = path.join(resolveDataDir(session), "exports");
                    if (!file || typeof file !== "string" || !path.resolve(file).startsWith(root + path.sep) || path.basename(file) !== input.name) throw new BoardError("Saved report file not found. Previews cannot be downloaded as exports.", 404);
                    const bytes = await readFile(file);
                    return { name: input.name, data: bytes.toString("base64"), encoding: "base64" };
                });
                return send(res, 200, result);
            }
            if (req.url === "/api/canvas") {
                validateObject(input, ["action", "input"], ["action", "input"]);
                // Saving call intentions is a choice made only in WIRE's own Settings.
                if (input.action === "set_tool_intention_consent") throw new BoardError("Change this in WIRE Settings.", 403);
                return send(res, 200, await action(owner, input.action, input.input));
            }
            if (!routes[req.url]) throw new BoardError("Not found.", 404);
            return send(res, 200, await action(owner, routes[req.url], input));
        } catch (error) {
            if (readAccess?.signal.aborted || mutationDispatched && error.code === "session_expired") {
                reportSaveRefusal = null;
                recollectionRefusal = null;
                configurationRefused = false;
                if (mutationDispatched) {
                    error = new BoardError("WIRE access changed after this operation began. The local write may have completed. Restore access and check its saved result; do not repeat the operation.", 409);
                    error.code = "wire_access_outcome_unknown";
                } else error = readAccess.signal.reason;
            }
            if (!res.headersSent) detachAccess?.();
            error = assessmentError(error);
            const outcomeUnknown = !reportSaveRefusal && mutationDispatched && (globalMutation || ["wire_access_outcome_unknown", "wire_access_admission_failed",
                "collection_configuration_outcome_unknown"].includes(error.code) || !(error instanceof BoardError) || error.status >= 500);
            if (recollectionRefusal && !outcomeUnknown) console.warn("[workiq-runtime] recollection not saved", {
                at: new Date().toISOString(), code: error.code,
            });
            else if (!(error instanceof BoardError)) console.error("[workiq-runtime] operation failed", { code: "INTERNAL" });
            if (!res.headersSent && !res.destroyed) send(res, error instanceof BoardError ? error.status : 500, {
                ...(error.code ? { code: error.code } : {}),
                ...(outcomeUnknown ? { outcome: "unknown" } : {}),
                ...(configurationRefused ? { configuration: "not-saved" } : {}),
                ...(reportSaveRefusal ? { reportSave: reportSaveRefusal } : {}),
                ...(recollectionRefusal && !outcomeUnknown ? { recollection: recollectionRefusal } : {}),
                error: error instanceof BoardError ? error.message : "Local board operation failed. No success was recorded; read state before retrying.",
            });
        } finally {
            if (operating) activeRequests.delete(req);
            finishMutation();
        }
    };
    const server = options.startupServer ?? createServer();
    const initializing = startupServers.get(server);
    if (initializing) server.removeListener("request", initializing);
    server.on("request", handleRequest);
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    if (!server.listening) {
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen({ port: options.port ?? DEFAULT_RUNTIME_PORT, host: "127.0.0.1", exclusive: true }, resolve);
        }).catch(error => { releaseAccess?.(); throw error; });
    }
    origin = `http://127.0.0.1:${server.address().port}`;
    try {
        // Acquire the fixed listening endpoint before any state initialization/writes.
        collector = await createCollector(session, {
            ...options.collector,
            exactRecords,
            ...(collectionBound ? { access } : {}),
            requireRequestAdmission: collectionBound,
            onCommitted: async (check, change) => {
                if (change?.stateChanged !== false) search.invalidate("collected");
                await options.collector?.onCommitted?.(check, change);
            },
        });
        await deletion.recover();
        await loadBoardState(session);
        ready = true;
        reclaimer = createEvidenceReclaimer(session);
        reclaimer.start();
    } catch (error) {
        updates.close();
        releaseAccess?.();
        await githubProfile.close();
        await search.close();
        if (collector) await collector.close();
        await new Promise(resolve => server.close(resolve));
        throw error;
    }
    const closeServer = server.close;
    const pruneTimer = setInterval(prune, Math.min(ttlMs, 10000));
    pruneTimer.unref();
    server.close = function (callback) {
        ready = false;
        for (const finish of [...updateListeners.values()]) finish();
        updates.close();
        for (const pending of watches.values()) pending.fail(controlError("wire_access_runtime_closed", 503));
        releaseAccess?.();
        for (const entry of sessions.values()) access?.releaseOwner(entry.owner);
        clearInterval(pruneTimer);
        profileRoutes.close();
        documentationRoutes.close();
        Promise.all([search.close(), githubProfile.close(), reclaimer?.close()]).then(() => closeServer.call(server, error => {
            Promise.all([collector.close(), recorderDiagnostics.close()])
                .then(() => callback?.(error), failure => callback?.(failure));
        }), failure => callback?.(failure));
        return server;
    };
    server.on("close", () => { for (const capability of sessions.keys()) discard(capability); });
    return {
        server, collector, search, githubProfile, recorderDiagnostics, url: `${origin}/`, runtimeId, accessBootstrap, clientEntry: browserAssets?.entry ?? null,
        waitForWriterActivation: () => updates.waitForWriterActivation(runtimeId, browserAssets?.entry),
        close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
    };
}
