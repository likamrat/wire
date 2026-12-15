import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { statSync } from "node:fs";
import { AsyncResource } from "node:async_hooks";
import path from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BoardError, loadBoardState, replaceEvidence, resolveDataDir, updateBoardState, stageEvidenceSnapshot, exclusiveBoard, preparePublicationCheck } from "./store.mjs";
import { detectSource, discoverAppCollectionSources, discoverCollectionSources, discoverSources, validateStoredSourcePaths } from "./source-discovery.mjs";
import { bindSourceHost, shareSourceHost, sourceHost } from "./source-host.mjs";
import { sourceMetadataStamp, readSourceMetadata, sourceDatabaseIdentity } from "./source-reader.mjs";
import { unavailableSourceProfile, readSignedInGitHubAccounts } from "./source-profile.mjs";
import { acquireCollectorLock, assertCollectorLockOwned, atomicJson, hash, readJson, readTail, readCompletionLookbehind, tailReadBudget, hasUnfinishedLastEntry, sourceFileStamp, contextFits, TAIL_LIMITS, LARGE_LINE_LIMITS } from "./collector-io.mjs";
import { emptyCollectorIndex, validateCollectorIndex, withCollectorIndexBarrier, installCollectorIndexBarrier } from "./collector-index.mjs";
import { recoverSameReadCompletions, isIncompleteWorkIqCall, withdrawDisputedToolCharges, COMPLETION_QUALIFICATION_VERSION, SAVED_CALL_SINCE,
    FAILURE_REASON_READ_VERSION, failureRereadKey, needsFailureReread, redecodedFailure } from "./completion-recovery.mjs";
import { pruneHistoryChecks } from "./history-checks.mjs";
import { freshCliCallResult } from "./cli-call-chain.mjs";
import { selectBackfillWork, readBackfillChunk, stageBackfillProgress, stageBackfillReset, backfillProgressSummary } from "./collector-backfill.mjs";
import { loadBackfillCheckpoint, publishBackfillCheckpoint } from "./collector-backfill-store.mjs";
import { extractScenarios, promptAnchors, completionResultMetadata, completionResultEvidence, completeWorkIqCall, completionCopilotFacts, failureMetadata, managedErrorServers, qualifiedResultPaths, qualifiedRetrievalResults, returnedTextBytes, stopReason } from "./history.mjs";
import { errorEnvelopeServer } from "./workiq-error-envelope.mjs";
import { correctionContext } from "./recollection-corrections.mjs";
import { extractGraphActivities, isHistoryTool, isWorkIqTool, completeGraphActivity } from "./graph-history.mjs";
import { completionMetadata } from "./graph-history-io.mjs";
import { textFindings } from "./privacy.mjs";
import { createCollectionStatus, SOURCE_CHANGE_SETTLE_MS } from "./collection-status.mjs";
import { buildActivitySelection } from "./activity-analytics.mjs";
import { filterDeletedRecords, filterDeletedEvents, activityDeletionVersion } from "./deletion-identities.mjs";
import { assessmentSource, invalidateAssessmentCache } from "./assessment-read-model.mjs";
import { collectRecordedAnswerCandidates, commitRecordedAnswers } from "./assessment-capture.mjs";
import { captureIntentionsFor, collectIntentionCandidates, commitToolIntentions } from "./tool-intentions.mjs";
import { promptAuthorship, promptCapture, promptRecord, mergePromptMetadata } from "./prompt-authorship.mjs";
import { historyGap, isHistoryGap, retainedToolRequestIds, retainCompetingPromptStarts, alignPromptUpdates, canLinkMissingPrompt } from "./prompt-linkage.mjs";
import { qualifyRetainedKickoff, qualifyRetainedPromptEvents, PROMPT_LOOKUP_VERSION } from "./prompt-qualification.mjs";
import { CALL_RELINK_VERSION, applyCallRelinks, mergeSamePromptGroups, relinkProofs, relinkPromptsToRead, relinkReleasedAnchors, relinkSkeleton, relinkTargetKeys, relinkTargets } from "./call-relink.mjs";
import { retainResponseTimingEvent, recordedResponseTiming } from "./response-timing.mjs";
import { previousCallAt, previousCallReading, retainToolTokens, retainUsageReceipt, retainUsageBoundary, retainedInteractionId, retainedUsage, responseProgress, revisitsUsage, retainedReceiptContext, usageMatcherEvents, recoveredUsageMember, recoveredUsageStamp, recoveredUsageSource, modelRequestKey, meteringDependency, sameJournalCharge, sameReceiptData, keepFirstJournalReceipts, usageCharges, withAnswer, journalPreviousCall, USAGE_QUALIFICATION_VERSION, SAVED_USAGE_QUALIFICATION_VERSION } from "./usage-receipts.mjs";
import { readUsageIndex, usageIndexFile, indexedUsage, indexedTurnChange, certifiedIndexReceipts, rebindsCertifiedReceipt, recordIndexBindings, indexedPreviousCall } from "./copilot-usage-index.mjs";
import { hostPaths } from "./host-paths.mjs";
import { qualifyRetainedResponseTimings, qualifyRetainedInteractionModels } from "./response-timing-qualification.mjs";
import { retainInteractionModelMetadata, recordedInteractionModels, mergeInteractionModelEvidence, interactionModelFact, restoreRetainedInteractionModelMetadata } from "./interaction-model.mjs";
import { assertRuntimeAccess } from "./runtime-access.mjs";
import { CLI_ORIGINS, detectCliSources, discoverCliRoster, isManagedCliWorkIq, rawSessionId, recordOrigin, sessionOrigin, validateCliSources } from "./cli-sources.mjs";
import { checkedOrigins, openWorkIqConnectionLog, summarizeWorkIqStatus } from "./workiq-connection.mjs";

import { hasCompletionReference, registeredReferenceSource, validateCompletionReferenceFence,
    validateReferenceCheckpoint, hydrateCheckpointReferences, referencedCheckpoint } from "./checkpoint-references.mjs";
import { recordedCallFacts, keptChatSetup } from "../web/copilot-facts.mjs";
import { recordedNextPage } from "../web/fetch-patterns.mjs";
import { RUN_FACT_TYPES, isRunFactEvent, retainRunEvent, retainedRunData, withRunFacts, createRunFold, foldRawPage, needsRunFacts, needsCallAgent, needsRequestEffort } from "./run-facts.mjs";
import { strongerCallAgent } from "../web/run-facts.mjs";

const credential = value => textFindings(typeof value === "string" ? value : JSON.stringify(value)).some(f => f.mandatory);
const historyStatus = createCollectionStatus();
const dateNow = () => new Date().toISOString();
const collectionFailureCodes = new Set([
    "COLLECTION_SOURCE_CHANGED", "COLLECTION_RECORDS_CHANGED", "COLLECTOR_LOCK_CHANGED",
    "BACKFILL_CHECKPOINT_CHANGED", "BACKFILL_GENERATION_CHANGED", "BACKFILL_PUBLICATION_REVOKED",
    "source_metadata_unavailable", "source_metadata_invalid", "source_mapping_unsupported", "source_reader_unavailable",
    "host_path_unavailable", "source_store_foreign", "collection_acquisition_superseded", "collection_configuration_outcome_unknown",
    "CHECKPOINT_REFERENCE_INVALID", "CHECKPOINT_REFERENCE_LIMIT", "RETAINED_REPAIR_PENDING", "window_narrowing_unavailable",
    "wire_access_admission_failed", "wire_access_revoked", "wire_access_storage_failed", "session_expired",
    "EIO", "ENOSPC", "EACCES", "EPERM", "ENOENT", "ENOTDIR", "EROFS", "EBUSY", "EMFILE", "ENFILE",
]);
const sourceChangeKinds = new Set(["history-identity", "history-size", "history-times", "metadata-stamp", "metadata-read", "metadata-identity", "membership", "usage-records-account"]);
function collectionFailureDiagnostic(error, stage) {
    const diagnostic = { code: collectionFailureCodes.has(error.code) ? error.code : "COLLECTION_FAILED", stage };
    const causes = [];
    for (let current = error, depth = 0; current && depth < 4; current = current.cause, depth++) {
        if (depth) causes.push(collectionFailureCodes.has(current.code) ? current.code : "UNCLASSIFIED");
        if (!diagnostic.sourceChange && sourceChangeKinds.has(current.sourceChange)) diagnostic.sourceChange = current.sourceChange;
    }
    if (causes.length) diagnostic.causeCodes = causes;
    return diagnostic;
}
// Reading the model call before each prompt from what Copilot still holds, for counts saved before WIRE kept it.
// 2: a round without a receipt earlier in the chat no longer hides the calls recorded after it.
// 3: a request opened after the last counted call is saved as the reason the prompt's input can't be measured.
const USAGE_BASELINE_VERSION = 3;
// 1: Copilot's facts about each saved Work IQ call (result saved to a file, limits, failure type and step) and the chat's start setup.
// 2: also whether each call's result pointed to another page.
const COPILOT_FACTS_READ_VERSION = 2;
const checkpointIdentity = index => JSON.stringify(Object.entries(index.sources).map(([id, row]) => {
    const { lastCheckedAt, lastAttemptAt, ...durable } = row;
    return [id, durable];
}));
const controllers = new Map();
export const collectorFor = session => controllers.get(resolveDataDir(session));
export function collectionSummary(status) {
    const { cursors, historyIssues, ...summary } = status;
    return { ...summary, sources: status.sources && Object.fromEntries(Object.entries(status.sources).map(([origin, entry]) =>
        [origin, entry?.workIq ? { ...entry, workIq: summarizeWorkIqStatus(entry.workIq) } : entry])),
    lastCheck: status.lastCheck ? {
        ...status.lastCheck, changes: { added: status.lastCheck.changes.added, updated: status.lastCheck.changes.updated },
    } : null, discovery: status.discovery ? {
        ...status.discovery, roster: undefined, unmappedWorkspaces: undefined,
    } : null };
}

export function retainEvent(event, counts, promptContext) {
    if (isHistoryGap(event)) return historyGap(event.id, event.data.reason, event.data.offset, event.data.projected);
    const { id, type, timestamp } = event ?? {}, data = event?.data ?? {};
    if (typeof id !== "string" || typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) return null;
    // The CLI writes its memory injection as a message inside the prompt's run. It isn't a prompt and isn't kept.
    if (type === "user.message" && promptContext?.cliOrigin && data.source === "memory" && data.messageId === undefined) return null;
    if (type === "session.usage_record") return promptContext?.metering ? retainUsageReceipt(event) : null;
    if (type === "session.completion_receipt") return promptContext?.metering ? retainUsageBoundary(event) : null;
    // The producer ending the session bounds any exchange still open. Only its type and, for a crash, a screened reason are kept.
    if (type === "session.shutdown") return promptContext?.metering && !event.agentId && !event.checkpoint
        && !event.ephemeral && !data.parentToolCallId ? { id, type, timestamp, data: { wireRunFact: retainedRunData(event) } } : null;
    // Copilot's record of how a request ran: errors, trims, model switches, agent selection and sub-agent ends.
    if (RUN_FACT_TYPES.has(type)) return retainRunEvent(event);
    // A background notification is the provenance of the assistant message the producer writes next; no content is kept.
    if (type === "system.notification") return promptContext?.metering && !event.agentId ? { id, type, timestamp, data: {} } : null;
    if (type === "tool.execution_complete") {
        const graph = completionMetadata(event);
        const qualifiedPayload = promptContext?.usagePayloads?.has(event);
        const toolReceipt = (qualifiedPayload || promptContext?.toolMeterEvents?.has(event))
            && promptContext.sourceSessionId && retainToolTokens(event, promptContext.sourceSessionId);
        const server = promptContext?.managedErrorServers?.get(event);
        const wireResultEvidence = completionResultEvidence(data, server, promptContext?.retrievalResults?.has(event));
        const results = completionResultMetadata(data, server, promptContext?.resultPaths?.has(event)).map(r => ({
            statusCode: r.statusCode, error: r.errorCode ? { code: r.errorCode } : null,
            ...(r.path ? { path: r.path } : {}),
            ...(r.errorDiagnostic ? { wireErrorDiagnostic: r.errorDiagnostic } : {}),
            ...(r.paginationPresent ? { body: { "@odata.nextLink": "[present; URL excluded]" } } : {}),
        }));
        return { id, type, timestamp, ...(typeof event.agentId === "string" ? { agentId: event.agentId } : {}), data: { ...graph.data, model: data.model,
            ...(toolReceipt ? {wireToolTokenReceipt:toolReceipt} : {}),
            ...(qualifiedPayload ? { wireReturnedTextBytes: returnedTextBytes(data.result) } : {}),
            ...((facts => facts ? { wireCopilotFacts: facts } : {})(completionCopilotFacts(data))),
            // Whether the result pointed to another page: the marker's existence only, never the link or the result.
            wireNextPage: recordedNextPage(data),
            wireFailureEvidence: failureMetadata(data, server, wireResultEvidence?.diagnostic), wireResultEvidence, result: {
            content: credential(graph.data.result.content) ? "" : graph.data.result.content,
            structuredContent: { ...graph.data.result.structuredContent, results },
        } } };
    }
    if (type === "user.message") {
        const wirePromptAuthorship = promptAuthorship.fromEvent(event, promptContext);
        const wirePromptAuthorshipVersion = promptAuthorship.version;
        // Delivery and the run digest are metering facts: a withheld prompt still contests ownership,
        // and a steering message continues the interaction it was delivered into.
        const metering = { ...retainedInteractionId(data),
            ...(["idle", "queued", "steering"].includes(data.delivery) ? { wireDelivery: data.delivery } : {}),
            ...(typeof data.source === "string" && data.source.startsWith("skill-") ? { wireHostInjection: true } : {}),
            ...(event.agentId || event.checkpoint || event.ephemeral || data.parentToolCallId ? { wireUsageExcluded: true } : {}) };
        if (typeof data.content !== "string" || credential(data.content)) {
            if (typeof data.content !== "string") counts.unsupportedPromptContents = (counts.unsupportedPromptContents ?? 0) + 1;
            else counts.credentialExclusions++;
            return { id, type, timestamp, data: { content: null, wirePromptAuthorship, wirePromptAuthorshipVersion, ...metering,
                wirePromptCapture: promptCapture(event, typeof data.content !== "string" ? "unsupported-content" : "credential-excluded"),
                ...(typeof data.messageId === "string" ? { messageId: data.messageId } : {}) } };
        }
        return { id, type, timestamp, data: { content: data.content, wirePromptAuthorship, wirePromptAuthorshipVersion, ...metering,
            wirePromptCapture: promptCapture(event),
            ...(typeof data.messageId === "string" ? { messageId: data.messageId } : {}) } };
    }
    if (type === "assistant.message") {
        const timing = retainResponseTimingEvent(event);
        const fallback = typeof data.content === "string" && /fallback|falling back|instead|switch/i.test(data.content) && !credential(data.content);
        return timing ? { ...timing, data: { ...timing.data, wireOriginalModel: retainInteractionModelMetadata(event), ...retainedInteractionId(data),
            ...(event.checkpoint || event.ephemeral ? { wireUsageExcluded:true } : {}),
            wireToolRequestIds: retainedToolRequestIds(event),
            ...(fallback ? { content: data.content } : {}) } } : null;
    }
    if (type === "assistant.turn_start" || type === "assistant.turn_end") {
        const boundary = retainResponseTimingEvent(event);
        if (boundary && (event.checkpoint || event.ephemeral)) boundary.data.wireUsageExcluded = true;
        return boundary;
    }
    if (type !== "tool.execution_start" && type !== "subagent.started") {
        // Copilot's record that it stopped the main request: keep only that fact and a short reason code.
        return type === "abort" && event.agentId === undefined && !event.checkpoint && !event.ephemeral
            ? { id, type, timestamp, data: stopReason(data.reason) ? { reason: data.reason } : {} } : null;
    }
    const managedWorkIq = promptContext?.managedWorkIqEventIds?.has(id) === true;
    if (type === "tool.execution_start" && !isHistoryTool({ ...data, wireManagedWorkIq: managedWorkIq })) return null;
    if (credential(data.arguments ?? {})) { counts.credentialExclusions++; return null; }
    return { id, type, timestamp, ...(typeof event.agentId === "string" ? { agentId: event.agentId } : {}), data: {
        toolCallId: data.toolCallId, toolName: data.toolName, mcpToolName: data.mcpToolName,
        mcpServerName: data.mcpServerName, mcpConfigServerName: data.mcpConfigServerName,
        arguments: data.arguments, parentToolCallId: data.parentToolCallId, model: data.model,
        wireParentInvocation: data.parentToolCallId == null ? "source-field-absent" : "recorded",
        // The SDK marks a sub-agent's events with a top-level agentId. Keep only whether it was recorded, not its value.
        wireAgentMarker: event.agentId === undefined ? "source-field-absent"
            : typeof event.agentId === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(event.agentId) ? "recorded" : "invalid",
        turnId: data.turnId, mcpTransport: data.mcpTransport,
        // A sub-agent's own start names it; the user approved keeping agent names. Its description isn't kept.
        ...(type === "subagent.started" ? { wireRunFact: retainedRunData(event) } : {}),
        ...(event.checkpoint || event.ephemeral ? {wireUsageExcluded:true} : {}),
        ...(managedWorkIq ? { wireManagedWorkIq: true } : {}),
    } };
}

// A reprojected record can match an older start whose empty completion fields
// were omitted. This is not authority to recover a completion from a saved start.
function matchesSparseStart(previous, incoming) {
    if (!isIncompleteWorkIqCall({ completionEventId: null, completedAt: null, durationMs: null, ...previous })
        || previous.resultEvidence != null || typeof previous.startEventId !== "string" || !previous.startEventId
        || typeof previous.toolCallId !== "string" || !previous.toolCallId
        || typeof previous.tool !== "string" || !isWorkIqTool({ toolName: previous.tool }) || !previous.requestArgs || typeof previous.requestArgs !== "object"
        || Array.isArray(previous.requestArgs)
        || typeof incoming.completionEventId !== "string" || !incoming.completionEventId || incoming.completionEventId === previous.startEventId
        || typeof previous.startedAt !== "string" || typeof incoming.completedAt !== "string"
        || !Number.isSafeInteger(incoming.durationMs) || incoming.durationMs < 0
        || incoming.durationMs !== Date.parse(incoming.completedAt) - Date.parse(previous.startedAt)
        || typeof incoming.toolSucceeded !== "boolean" || incoming.reportedOutcome !== (incoming.toolSucceeded ? "succeeded" : "failed")
        || !Array.isArray(incoming.apiResults)) return false;
    const completionFields = ["order", "completionEventId", "completedAt", "durationMs", "toolSucceeded", "reportedOutcome",
        "apiResults", "resultEvidence", "failureEvidence", "returnedTextBytes", "toolTokenReceipt", "stoppedEvidence", "copilotFacts", "agentAttribution",
        "nextPage"];
    const start = call => Object.fromEntries(Object.entries(call).filter(([key]) => !completionFields.includes(key)));
    return isDeepStrictEqual(start(previous), start(incoming));
}

function completionUpdate(previous, incoming, key, sameOrigin = false, acceptNewLink, provedToolDisputes, delegationPrompt = null) {
    if (!previous) return incoming;
    if (sameOrigin && key === "toolCallId" && incoming.toolTokenReceipt?.conflict
        && isDeepStrictEqual(provedToolDisputes?.get(incoming.toolTokenReceipt), previous)) {
        previous = { ...previous, toolTokenReceipt: incoming.toolTokenReceipt };
    }
    const sameStart = key === "toolCallId" && ["startEventId", "startedAt", "turnId", "parentToolCallId", "tool"].every(field => previous[field] === incoming[field]);
    // Copies of one start must agree on Copilot's sub-agent marker. Disagreement is kept as a conflict and never resolved by a later copy;
    // a call saved before the marker was kept stays without it rather than acquiring it from a later read.
    if (sameStart && Object.hasOwn(previous, "agentMarkerEvidence")) {
        const marker = previous.agentMarkerEvidence === "conflict" || Object.hasOwn(incoming, "agentMarkerEvidence")
            && incoming.agentMarkerEvidence !== previous.agentMarkerEvidence ? "conflict" : previous.agentMarkerEvidence;
        previous = { ...previous, agentMarkerEvidence: marker };
        incoming = { ...incoming, agentMarkerEvidence: marker };
        if (marker === "conflict") {
            // Whether a sub-agent made the call is disputed, so neither a direct link nor a delegation can stand.
            const withdraw = ({ promptLink: _link, ...call }) => ({ ...call, delegation: { version: 1, conflict: true } });
            previous = withdraw(previous); incoming = withdraw(incoming);
        }
    } else if (sameStart && Object.hasOwn(incoming, "agentMarkerEvidence")) {
        const { agentMarkerEvidence: _unknownBefore, ...rest } = incoming;
        incoming = rest;
    }
    if (sameStart && previous.promptLink && !incoming.promptLink) {
        // A late completion or a smaller subsequent read cannot erase a previously proved start-to-prompt link.
        incoming = { ...incoming, promptLink: previous.promptLink };
    }
    // Likewise a read whose context no longer holds Copilot's stop keeps the stop it already proved.
    if (sameStart && previous.stoppedEvidence && !incoming.stoppedEvidence && !incoming.completionEventId) {
        incoming = { ...incoming, stoppedEvidence: previous.stoppedEvidence };
    }
    // The agent that ran the call is kept once found; copies of one start keep the stronger reading (withRunFacts).
    if (sameStart && (Object.hasOwn(previous, "agentAttribution") || Object.hasOwn(incoming, "agentAttribution"))) {
        const agentAttribution = strongerCallAgent(previous.agentAttribution, incoming.agentAttribution);
        if (agentAttribution) { previous = { ...previous, agentAttribution }; incoming = { ...incoming, agentAttribution }; }
    }
    // Likewise a later read whose context no longer holds the sub-agent chain cannot erase a proved delegation,
    // but a recorded contradiction withdraws it, and a withdrawn fact is never restored by a later read.
    if (sameStart && previous.delegation?.conflict && incoming.delegation && !incoming.delegation.conflict) incoming = { ...incoming, delegation: previous.delegation };
    if (sameStart && incoming.delegation?.conflict && previous.delegation && !previous.delegation.conflict) previous = { ...previous, delegation: incoming.delegation };
    if (sameStart && previous.delegation && !incoming.delegation) incoming = { ...incoming, delegation: previous.delegation };
    // A proved delegation for this record's own prompt can join a saved call whose other facts are unchanged.
    if (sameStart && !Object.hasOwn(previous, "delegation") && incoming.delegation?.version === 1 && !previous.promptLink && !incoming.promptLink
        && typeof delegationPrompt === "string" && incoming.delegation.promptEventId === delegationPrompt) {
        const { delegation, order: _o, ...newFacts } = incoming, { order: _p, ...oldFacts } = previous;
        if (isDeepStrictEqual(oldFacts, newFacts)) return { ...previous, delegation };
    }
    const excluded = code => {
        console.warn("[workiq-collector] completion excluded", { code });
        return previous;
    };
    // Copilot's facts belong to the completion they were read from. A copy read before WIRE kept them, or from a
    // retained entry that predates them, neither erases nor contests the facts already saved for that completion.
    if (sameStart && previous.completionEventId && previous.completionEventId === incoming.completionEventId) {
        // A copy saved before WIRE kept the experiment signal takes only that signal from a read that has it.
        const signal = incoming.copilotFacts?.experimentSignal;
        if (signal && previous.copilotFacts?.version === 1 && !Object.hasOwn(previous.copilotFacts, "experimentSignal")) {
            previous = { ...previous, copilotFacts: { ...previous.copilotFacts, experimentSignal: signal } };
        }
        if (Object.hasOwn(previous, "copilotFacts")) incoming = { ...incoming, copilotFacts: previous.copilotFacts };
        else if (Object.hasOwn(incoming, "copilotFacts")) previous = { ...previous, copilotFacts: incoming.copilotFacts };
    }
    // The same rule for whether the completion's result pointed to another page.
    if (sameStart && previous.completionEventId && previous.completionEventId === incoming.completionEventId) {
        if (Object.hasOwn(previous, "nextPage")) incoming = { ...incoming, nextPage: previous.nextPage };
        else if (Object.hasOwn(incoming, "nextPage")) previous = { ...previous, nextPage: incoming.nextPage };
    }
    if (previous.completionEventId && !incoming.completionEventId) return previous;
    if (!incoming.completionEventId) return incoming;
    if (key === "toolCallId") {
        if (!previous.completionEventId) return isIncompleteWorkIqCall(previous) || sameOrigin && matchesSparseStart(previous, incoming)
            ? incoming : excluded("COMPLETION_TARGET_UNQUALIFIED");
        const { order: previousOrder, ...oldFacts } = previous;
        const { order: incomingOrder, ...newFacts } = incoming;
        if (sameOrigin && acceptNewLink && !Object.hasOwn(previous, "promptLink") && incoming.promptLink?.version === 1) {
            const { promptLink, ...withoutLink } = newFacts;
            if (isDeepStrictEqual(oldFacts, withoutLink) && acceptNewLink(incoming)) return { ...previous, promptLink };
        }
        return isDeepStrictEqual(oldFacts, newFacts) ? previous : redecodedFailure(previous, incoming) ?? excluded("COMPLETION_ALREADY_RECORDED");
    } else if (["activityId", "sourceSessionId", "startEventId", "startedAt", "toolCallId", "endpoint", "method"]
        .some(name => !isDeepStrictEqual(previous[name], incoming[name]))
        || previous.completionEventId && previous.completionEventId !== incoming.completionEventId
        || previous.httpStatus != null && previous.httpStatus !== incoming.httpStatus
        || previous.evidenceLevel === "output-visible-http" && incoming.evidenceLevel !== previous.evidenceLevel
        || (previous.evidenceRefs ?? []).some(ref => !(incoming.evidenceRefs ?? []).some(next => isDeepStrictEqual(ref, next)))) {
        return excluded("COMPLETION_FACT_CONFLICT");
    }
    return incoming;
}

// The chat's start record names the Copilot version and effort setting it started with. A saved interaction takes
// them once, from its own chat; a value already kept is never replaced by a later read.
export function withChatSetup(records, sourceSessionId, setup) {
    if (!keptChatSetup(setup)) return records;
    return records.map(record => record.sourceSessionId !== sourceSessionId || keptChatSetup(record.chatSetup)
        || !(record.toolCalls?.length || record.graphActivities?.length) ? record : { ...record, chatSetup: setup });
}
const needsCopilotFacts = call => typeof call?.completionEventId === "string" && call.completionEventId && typeof call.completedAt === "string"
    && typeof call.toolSucceeded === "boolean" && call.tool?.startsWith("workiq-") && !(Object.hasOwn(call, "copilotFacts") && Object.hasOwn(call, "nextPage"));

export function mergedRecords(current, updates, acceptNewLink, provedToolDisputes) {
    const groups = new Map(current.map(s => [s.scenarioId, s]));
    function mergeItems(old = [], added = [], key, sameOrigin = false, acceptLink, delegationPrompt = null) {
        const items = new Map(old.map(item => [item[key], item]));
        for (const item of added) {
            const previous = items.get(item[key]);
            items.set(item[key], completionUpdate(previous, item, key, sameOrigin, acceptLink, provedToolDisputes, delegationPrompt));
        }
        return [...items.values()].map((item, index) => key === "toolCallId" ? { ...item, order: index + 1 } : item);
    }
    for (const next of updates) {
        const prior = groups.get(next.scenarioId);
        if (!prior) { groups.set(next.scenarioId, next.usageProgress === null ? (({ usageProgress, ...rest }) => rest)(next) : next); continue; }
        if (prior.sourceSessionId !== next.sourceSessionId) continue;
        if (JSON.stringify(prior) === JSON.stringify(next)) continue;
        const incomingChanged = key => Object.hasOwn(next, key) && !isDeepStrictEqual(prior[key], next[key]);
        const linkMissing = canLinkMissingPrompt(prior, next);
        const { promptAssociationEvidence, ...incoming } = next;
        const merged = {
            ...incoming, ...prior,
            ...(Object.hasOwn(next, "usageCalls") && prior.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId
                ? { usageCalls: next.usageCalls } : {}),
            ...(Object.hasOwn(next, "usageGap") && prior.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId
                ? { usageGap: next.usageGap } : {}),
            ...(Object.hasOwn(next, "requestEfforts") && prior.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId
                ? { requestEfforts: next.requestEfforts } : {}),
            ...(linkMissing ? { userPrompt: next.userPrompt, promptAssociationEvidence } : {}),
            ...(next.originalModelEvidence && incomingChanged("originalModelEvidence")
                ? { originalModelEvidence: mergeInteractionModelEvidence(prior.originalModelEvidence, next.originalModelEvidence) } : {}),
            ...(next.responseTiming && (next.responseTiming.status === "measured" || prior.responseTiming?.status !== "measured"
                || ["later-work-after-final-response", "deleted-timing-dependency", "conflicting-timing-events", "invalid-response-timing"].includes(next.responseTiming.reason))
                ? { responseTiming: next.responseTiming } : {}),
            ...(next.userPrompt?.authorship && prior.sourceSessionId === next.sourceSessionId
                && prior.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId
                ? { userPrompt: mergePromptMetadata(prior.userPrompt, next.userPrompt) } : {}),
            ...(incomingChanged("toolCalls") ? { toolCalls: mergeItems(prior.toolCalls, next.toolCalls, "toolCallId",
                Boolean(typeof prior.sourceSessionId === "string" && prior.sourceSessionId && prior.userPrompt?.sourceEventId
                    && typeof prior.userPrompt.sourceTimestamp === "string" && typeof prior.userPrompt.text === "string"
                    && prior.userPrompt.sourceEventId === next.userPrompt?.sourceEventId
                    && prior.userPrompt.sourceTimestamp === next.userPrompt.sourceTimestamp
                    && prior.userPrompt.text === next.userPrompt.text),
                acceptNewLink && (call => call.promptLink.promptEventId === next.userPrompt.sourceEventId
                    && [prior, next].every(r => !r.userPrompt?.capture?.conflict && r.userPrompt?.capture?.reason !== "ambiguous-link")
                    && acceptNewLink(next, call)),
                // The prompt this record keeps after the merge; a delegation naming any other prompt is not admitted.
                [prior, next].some(r => r.userPrompt?.capture?.conflict || r.userPrompt?.capture?.reason === "ambiguous-link") ? null
                    : linkMissing ? next.userPrompt.sourceEventId
                    : prior.userPrompt?.sourceEventId && prior.userPrompt.sourceEventId === next.userPrompt?.sourceEventId ? prior.userPrompt.sourceEventId : null) } : {}),
            ...(incomingChanged("graphActivities") ? { graphActivities: mergeItems(prior.graphActivities, next.graphActivities, "activityId") } : {}),
            ...(incomingChanged("followUpPrompts") ? { followUpPrompts: prior.followUpPrompts?.length ? prior.followUpPrompts.map(prompt => {
                const update = prior.sourceSessionId === next.sourceSessionId && next.followUpPrompts?.find(value =>
                    value.sourceEventId === prompt.sourceEventId);
                return update?.authorship ? mergePromptMetadata(prompt, update) : prompt;
            }) : next.followUpPrompts } : {}),
        };
        // Whether Copilot was seen writing the response comes only from the usage read, never from other updates.
        if (Object.hasOwn(next, "usageProgress") && prior.userPrompt?.sourceEventId === next.userPrompt?.sourceEventId) merged.usageProgress = next.usageProgress;
        if (merged.usageProgress == null) delete merged.usageProgress;
        groups.set(next.scenarioId, merged);
    }
    return [...groups.values()];
}

function evidenceChanges(before, after) {
    const content = row => {
        // Request-level readings (how the run went, paging and repeats across calls) are re-read, not a change to this call.
        const { scenarioId, scenarioIds, scope, archiveVerified, projectId, runFacts, fetchPattern, ...evidence } = row;
        return evidence;
    };
    const entries = records => {
        const rows = layer => buildActivitySelection(records, { layer, filters: { scope: "all", includeMetadata: true } }).rows;
        const reported = new Map();
        for (const row of rows("reported-api")) {
            if (!reported.has(row.parentCallId)) reported.set(row.parentCallId, []);
            reported.get(row.parentCallId).push(content(row));
        }
        return new Map([
            ...rows("tool").map(row => ({ row, kind: "tool", results: reported.get(row.id) ?? [] })),
            ...[...rows("direct-request"), ...rows("code-reference")].map(row => ({ row, kind: "graph" })),
        ].map(({ row, kind, results }) => [row.id, {
            kind, rowId: row.id, id: kind === "tool" ? row.toolCallId ?? row.id : row.activityId, sourceSessionId: row.sourceSessionId,
            fingerprint: JSON.stringify([content(row), results]),
        }]));
    };
    const previous = entries(before), items = [];
    for (const [rowId, item] of entries(after)) {
        const prior = previous.get(rowId);
        if (prior?.fingerprint === item.fingerprint) continue;
        const { fingerprint, ...identity } = item;
        items.push({ ...identity, change: prior ? "updated" : "added" });
    }
    return { added: items.filter(item => item.change === "added").length, updated: items.filter(item => item.change === "updated").length, items };
}

// Pruning an earlier final response is not new evidence that its original model
// was partial. Keep that claim only past a distinct prompt, with no reused links.
function followsCompletedModelInteraction(record,retained,incoming) {
    const m=record.originalModelEvidence, timing=record.responseTiming;
    const eventIds=new Set([m.promptEventId,timing.finalEventId,timing.completionEventId,...m.responses.map(r=>r.eventId)]);
    const apiIds=new Set(m.responses.map(modelRequestKey).filter(Boolean)), turns=new Set(m.responses.map(r=>r.turnId).filter(Boolean));
    const later=e=>e?.type==="user.message" && !eventIds.has(e.id) && e.data.messageId!==m.promptMessageId
        && Date.parse(e.timestamp)>Date.parse(timing.completedAt);
    let separate=later(retained.findLast(e=>e.type==="user.message" || isHistoryGap(e)));
    for (const e of incoming) {
        if(isHistoryGap(e) || eventIds.has(e.id) || m.promptMessageId && [e.data.messageId,e.data.originatingMessageId].includes(m.promptMessageId)
            || turns.has(e.data.turnId) || apiIds.has(modelRequestKey(e.data.wireOriginalModel))) return false;
        if(e.type==="user.message") separate=later(e);
        if(!separate) return false;
    }
    return separate;
}

// New main-agent activity between a prompt and the next independent prompt continues that exchange.
export function extendsExchange(events, incoming, record, observed) {
    const start = events.findIndex(e => e.type === "user.message" && e.id === record.userPrompt?.sourceEventId);
    if (start < 0) return false;
    const next = events.findIndex((e, i) => i > start && e.type === "user.message" && e.data?.wireDelivery !== "steering");
    const fresh = new Set(incoming.filter(e => !e.agentId && !e.data?.wireUsageExcluded && !observed.has(e.id)
        && ["assistant.turn_start", "assistant.message"].includes(e.type)).map(e => e.id));
    return events.slice(start + 1, next < 0 ? undefined : next).some(e => fresh.has(e.id));
}
// The checkpoint namespace of a strictly wider window over the same approved paths, with its length.
const widerWindow = (config, fingerprint) => [30, 90, 120].filter(days => days > config.windowDays)
    .find(days => hash(JSON.stringify([config.appDbPath, config.sessionRoot, days])) === fingerprint);
// Receipts the window doesn't cover aren't kept for a later read. Ownership comes from the same explicit
// links the matcher uses, the run ID and the request's originating message, never from position, so a late
// charge after a newer prompt is still recognized. A total already counted keeps exactly its own receipts.
export function withoutUsageBefore(events, records, sourceId, since) {
    const start = Date.parse(since), before = at => Number.isFinite(Date.parse(at)) && Date.parse(at) < start;
    const owned = records.filter(r => r.sourceSessionId === sourceId), outside = owned.filter(r => before(r.userPrompt?.sourceTimestamp));
    const prompts = new Set(outside.map(r => r.userPrompt.sourceEventId));
    for (const e of events) if (e.type === "user.message" && before(e.timestamp)) prompts.add(e.id);
    const runs = new Set(), messages = new Set(), requests = new Set();
    for (const e of events) if (e.type === "user.message" && prompts.has(e.id)) {
        if (e.data?.wireUsageOrigin) runs.add(e.data.wireUsageOrigin);
        if (e.data?.messageId) messages.add(e.data.messageId);
    }
    for (const e of events) {
        const data = e.data ?? {}, request = modelRequestKey(data.wireOriginalModel);
        if (request && (runs.has(data.wireUsageOrigin) || messages.has(data.originatingMessageId))) requests.add(request);
    }
    const counted = new Set(owned.flatMap(r => (r.usageCalls ?? []).map(call => call.receiptId)));
    const tools = new Set(outside.filter(r => !r.usageCalls?.length).flatMap(r => (r.toolCalls ?? []).map(call => call.toolCallId)));
    return events.flatMap(e => {
        if (e.type === "session.usage_record" && !counted.has(e.id) && (runs.has(e.data?.origin) || requests.has(e.data?.apiCallId))) return [];
        if (e.type === "tool.execution_complete" && e.data?.wireToolTokenReceipt && tools.has(e.data.toolCallId)) {
            const { wireToolTokenReceipt, ...data } = e.data;
            return [{ ...e, data }];
        }
        return [e];
    });
}
function resumesCheckedChat(retained, incoming, record) {
    const separate = e => e?.type === "user.message" && e.id !== record.userPrompt.sourceEventId
        && ["idle", "queued"].includes(e.data.wireDelivery) && !e.agentId && !e.data.parentToolCallId
        && !e.data.wireUsageExcluded && !e.data.wirePromptCapture?.conflict
        && !["credential-excluded", "unsupported-content"].includes(e.data.wirePromptCapture?.reason)
        && Date.parse(e.timestamp) > Date.parse(record.userPrompt.sourceTimestamp);
    if (separate(retained.findLast(e => e.type === "user.message" || e.type === "session.shutdown" || isHistoryGap(e)))) return false;
    for (const e of incoming) {
        if (separate(e)) return false;
        if (["assistant.turn_start", "assistant.message", "tool.execution_start", "subagent.started", "user.message"].includes(e.type)
            || e.type === "session.usage_record" && !record.usageCalls.some(c => c.apiCallId === e.data.apiCallId)) return true;
    }
    return false;
}
const disputedUsageReceipt = e => ({ ...e, data: { ...e.data, tokens: null, wireReceiptConflict: true } });
// A read that finds nothing new is no evidence that a response ended or kept going: what WIRE last saw it writing stays, as earlier evidence.
const quietResponses = (records, sourceId) => records.some(r => r.sourceSessionId === sourceId && r.usageProgress?.state === "writing")
    ? records.map(r => r.sourceSessionId === sourceId && r.usageProgress?.state === "writing" ? { ...r, usageProgress: { ...r.usageProgress, state: "seen" } } : r) : records;

export function continuingUsageContext(events,records,sourceId,diagnostics,protectedOwners=new Set()) {
    // Decide receipt ownership on the matcher view, so links compacted by an earlier cycle still count.
    const kept = new Set(retainedReceiptContext(usageMatcherEvents(events),records,sourceId).map(e => e.id));
    // The newest exchange may still be linking its receipts; elsewhere, a dropped receipt after a prompt
    // is marked so it cannot silently stop contesting that exchange.
    const openFrom = events.findLastIndex(e => e.type === "user.message" && e.data?.wireDelivery !== "steering");
    // A charge for a run that no closed exchange started can still belong to a later prompt. Keep it until
    // that prompt's exchange is matched, so dropping it cannot turn a contested later total into a verified one.
    const started = new Set(events.slice(0, Math.max(openFrom, 0)).filter(e => e.type === "user.message" && e.data?.wireUsageOrigin).map(e => e.data.wireUsageOrigin));
    const unstartedRun = e => e.type === "session.usage_record" && typeof e.data?.origin === "string" && e.data.origin !== "" && !started.has(e.data.origin);
    let seenPrompt = false, marked = false;
    const filtered = events.flatMap((e, i) => {
        if (e.type === "user.message") { seenPrompt = true; marked = false; }
        if (kept.has(e.id) || i > openFrom && openFrom >= 0 || unstartedRun(e)) return [e];
        if (!seenPrompt || marked) return [];
        marked = true;
        return [historyGap(`wire-gap-${hash("unbound-receipt:" + e.id)}`, "context-evicted")];
    });
    const owners = records.filter(r=>r.sourceSessionId===sourceId && r.usageCalls?.length);
    // The exchange before the open one may still be counted from the app's per-call rows on a later read.
    const pending = new Set(records.filter(r => r.sourceSessionId === sourceId && !r.usageCalls?.length && r.toolCalls?.length)
        .map(r => r.userPrompt?.sourceEventId).filter(Boolean));
    return contextAfter(filtered,diagnostics,owners,owners.filter(r=>protectedOwners.has(r.scenarioId)),pending);
}
// contextFits decides by the checkpoint's last prompt or gap. An eviction marker placed after an exempt prompt capture takes
// that place, so the capture then counts toward the bytes; trim again with that room set aside until the result fits.
export function contextAfter(events, diagnostics, meteringOwners = [], protectedOwners = [], pendingPrompts = new Set()) {
    const evictions = diagnostics.contextEvictions ?? 0;
    for (let budget = TAIL_LIMITS.maxContextBytes, tries = 0; ; tries++) {
        diagnostics.contextEvictions = evictions;
        const { result, pendingBytes } = boundedContext(events, diagnostics, meteringOwners, protectedOwners, pendingPrompts, budget);
        if (contextFits(result) || tries === 3) return result;
        budget -= pendingBytes + 4096;
    }
}
function boundedContext(events, diagnostics, meteringOwners, protectedOwners, pendingPrompts, budget) {
    const completions = new Set(events.filter(e => e.type === "tool.execution_complete").map(e => e.data.toolCallId));
    const starts = new Set(events.filter(e => e.type === "tool.execution_start").map(e => e.data.toolCallId));
    // An orphan completion carries no call evidence, but nested or excluded work still bars completeness.
    const useful = events.filter(e => e.type !== "tool.execution_complete"
        || !Number.isNaN(e.data.toolCallId) && starts.has(e.data.toolCallId)
        || e.agentId || e.data?.parentToolCallId || e.data?.wireUsageExcluded);
    // Keep recent context, full script snapshots and unresolved calls. Evictions are disclosed, never reconstructed.
    const wanted = new Set(useful.filter(e => !isRunFactEvent(e)).slice(-300).map(e => e.id)), meterOnly=new Set();
    // A withheld interaction's whole exchange during an idle reread, through the prompt that ends it, outlives the
    // general caps until the last part decides it, so no eviction marker can open a gap inside it. Each exchange is
    // protected whole or not at all, and only while every protected exchange still fits the ordinary checkpoint budget.
    const ownerSets = [];
    if (protectedOwners.length) {
        for (const r of protectedOwners) {
            const set = new Set(), at = useful.findIndex(e => e.id === r.userPrompt?.sourceEventId);
            if (at < 0) continue;
            const next = useful.findIndex((other, j) => j > at && other.type === "user.message" && other.data?.wireDelivery !== "steering");
            for (let j = at; j <= (next < 0 ? useful.length - 1 : next); j++) {
                const event = useful[j], type = event.type === "wire.usage_link" ? event.data.meteringType : event.type;
                set.add(event.id);
                if (j !== at && j !== next && ["assistant.message", "assistant.turn_start", "assistant.turn_end", "session.usage_record",
                    "session.completion_receipt", "subagent.started", "session.shutdown", "system.notification"].includes(type)) meterOnly.add(event.id);
                else wanted.add(event.id);
            }
            // Its own receipts and model requests, including a charge recorded after the next prompt.
            const apis = new Set(), turns = new Set();
            for (const c of r.usageCalls) { apis.add(c.apiCallId); set.add(c.receiptId); for (const id of c.linkedToolStarts ?? []) set.add(id); }
            for (const e of useful) if (apis.has(modelRequestKey(e.data.wireOriginalModel)) || e.type === "session.usage_record" && set.has(e.id)) {
                set.add(e.id); turns.add(e.data.turnId);
            }
            turns.delete(undefined);
            for (const e of useful) if ((e.type === "assistant.turn_end" || e.data.meteringType === "assistant.turn_end") && turns.has(e.data.turnId)) set.add(e.id);
            ownerSets.push(set);
        }
    }
    if (meteringOwners.length) {
        const apis=new Set(),turns=new Set(),prompts=new Set();
        for (const r of meteringOwners) for(const c of r.usageCalls??[]) {
            apis.add(c.apiCallId);meterOnly.add(c.receiptId);prompts.add(r.userPrompt?.sourceEventId);
            for (const id of c.linkedToolStarts??[]) meterOnly.add(id);
        }
        for (const e of useful) {
            if (prompts.has(e.id)) wanted.add(e.id);
            if (apis.has(modelRequestKey(e.data.wireOriginalModel))) {meterOnly.add(e.id);turns.add(e.data.turnId);}
            if(e.type==="session.completion_receipt" && prompts.has(e.data.start)) {meterOnly.add(e.id);meterOnly.add(e.data.end);}
        }
        turns.delete(undefined);
        for (const e of useful) if((e.type==="assistant.turn_end"||e.data.meteringType==="assistant.turn_end") && turns.has(e.data.turnId)) meterOnly.add(e.id);
    }
    // A later start can still name an earlier assistant request. Keep all claims,
    // including competing ones; the byte/event caps below still apply.
    let prompt;
    for (const e of useful) {
        if (isHistoryGap(e)) { prompt = e; wanted.add(e.id); }
        if (e.type === "user.message") prompt = e;
        if (e.type === "tool.execution_start" && (!completions.has(e.data.toolCallId) || /\*\*\* Add File:/.test(JSON.stringify(e.data.arguments)))) {
            wanted.add(e.id);
            if (prompt) wanted.add(prompt.id);
        }
        if (prompt) wanted.add(prompt.id);
    }
    // A long exchange can still be open. Keep its metering dependencies rather than silently
    // pruning early rounds that a later closure would otherwise undercount. A sub-agent's own rounds are never
    // part of the main chat's total from the log (its start already bars that), and its charges come from the
    // app's per-call rows. Only its start and turn starts (which name the spawning task) are kept, so the main
    // rounds the app's rows are matched to keep the room.
    const openFrom = useful.findLastIndex(e => e.type === "user.message" && e.data?.wireDelivery !== "steering");
    const kindOf = e => e.type === "wire.usage_link" ? e.data.meteringType : e.type;
    const mainRound = e => ["subagent.started", "assistant.turn_start"].includes(kindOf(e)) || !e.agentId && !e.data?.parentToolCallId;
    const roundTypes = ["assistant.message", "assistant.turn_start", "assistant.turn_end", "tool.execution_start", "session.usage_record",
        "session.completion_receipt", "subagent.started", "session.shutdown", "system.notification"];
    // The open prompt's input is measured from the last main-chat call before it, so that call and what follows it stay too.
    const callBefore = openFrom < 0 ? -1 : useful.findLastIndex((e, i) => i < openFrom && e.type === "session.usage_record" && e.data?.tokens);
    // An uncounted interaction in the exchange before keeps its main rounds until the next prompt closes the open one.
    const previousFrom = openFrom < 0 ? -1 : useful.findLastIndex((e, i) => i < openFrom && e.type === "user.message" && e.data?.wireDelivery !== "steering");
    const keepFrom = previousFrom >= 0 && pendingPrompts.has(useful[previousFrom].id) ? previousFrom + 1 : callBefore < 0 ? openFrom + 1 : callBefore;
    const openExchange = new Set(openFrom < 0 ? [] : useful.slice(keepFrom).filter(e => mainRound(e) && roundTypes.includes(kindOf(e))).map(e => e.id));
    // How the open request runs (and a switch made before it, after the request before) is saved only with its interaction,
    // which may not exist until its first call: keep these small run records for the last two requests.
    const runFrom = previousFrom >= 0 ? previousFrom : openFrom;
    const openRun = new Set(runFrom < 0 ? [] : useful.slice(runFrom + 1).filter(e => RUN_FACT_TYPES.has(e.type) || e.type === "abort").map(e => e.id));
    const meteringType = e => e.type === "wire.usage_link" ? e.data.meteringType : e.type;
    const metering = new Set(["assistant.message", "assistant.turn_start", "assistant.turn_end", "session.usage_record", "session.completion_receipt", "subagent.started", "session.shutdown", "system.notification"]);
    // A kept sub-agent start already records the nesting, so its own pruned entries mark no missing history.
    const nestedKept = new Set(useful.filter(e => e.type === "subagent.started" && e.agentId && openExchange.has(e.id)).map(e => e.agentId));
    let seenPrompt = false, pruned = null;
    let retained = useful.flatMap(e => {
        const kept = contextEvent(e);
        if (e.type === "user.message") seenPrompt = true;
        // Pruning an earlier exchange's metering evidence is marked where it happened, so a late
        // receipt reports missing history instead of a smaller exact total.
        // Any nesting or exclusion evidence is a completeness barrier, whatever its event type.
        const barrier = e.agentId || e.data?.parentToolCallId || e.data?.wireUsageExcluded;
        if (!kept.length && seenPrompt && (metering.has(meteringType(e)) || barrier) && !nestedKept.has(e.agentId)) {
            if (pruned) return [];
            pruned = historyGap(`wire-gap-${hash("pruned:" + e.id)}`, "context-evicted");
            return [pruned];
        }
        if (kept.length) pruned = null;
        return kept;
    });
    function contextEvent(e) {
        if (wanted.has(e.id)) return [e];
        // Nesting is evidence against completeness; it must outlive compaction too.
        if (e.type === "subagent.started" && openExchange.has(e.id)) return [e];
        if (openRun.has(e.id)) return [e];
        if (e.type !== "assistant.message" || !e.data.wireToolRequestIds?.some(id => !completions.has(id))) return meterOnly.has(e.id) || openExchange.has(e.id) ? [meteringDependency(e)] : [];
        // The request needs its existing correlation metadata, not fallback reply text.
        const { content, ...data } = e.data;
        return [{ ...e, data }];
    }
    let pending = retained.findLast(event => event.type === "user.message" || isHistoryGap(event));
    if (pending && Buffer.byteLength(JSON.stringify(pending)) > TAIL_LIMITS.maxPendingPromptBytes) {
        const gap = historyGap(`wire-gap-${hash(pending.id)}`, "context-evicted");
        retained = retained.map(event => event === pending ? gap : event);
        pending = gap;
        diagnostics.contextEvictions++;
    }
    const exempt = isHistoryGap(pending) || pending?.data?.wirePromptCapture?.version === 1 ? pending : undefined;
    const eventSize = event => Buffer.byteLength(JSON.stringify(event)) + (event.type === "assistant.message"
        && event.data.wireToolRequestIds?.length && !event.data.wireIncompletePromptLink
        ? Buffer.byteLength(',"wireIncompletePromptLink":true') : 0);
    // Protected events still count toward the caps; they are only evicted last. An exchange that doesn't fit beside those
    // already protected is left to ordinary eviction, so its total stays unavailable rather than oversizing the checkpoint.
    const kept = new Set();
    if (ownerSets.length) {
        const byId = new Map(retained.map(event => [event.id, event]));
        let keptBytes = 2 + (pending && pending !== exempt ? eventSize(pending) + 1 : 0), keptCount = pending ? 1 : 0;
        for (const set of ownerSets) {
            const added = [...set].filter(id => byId.has(id) && !kept.has(id) && byId.get(id) !== exempt);
            const bytes = added.reduce((n, id) => n + eventSize(byId.get(id)) + 1, 0);
            if (keptBytes + bytes > budget - 4096 || keptCount + added.length > TAIL_LIMITS.maxContextEvents - 8) continue;
            keptBytes += bytes; keptCount += added.length;
            for (const id of set) kept.add(id);
        }
    }
    let remaining = retained.length, generalCount = 0, generalBytes = 2;
    // Size the general JSON array once, including its brackets and commas; only qualified pending originals have a separate allowance.
    const sizes = retained.map(event => {
        if (event === exempt) return 0;
        // Leave room for an ambiguity marker if trimming removes another claim.
        const size = eventSize(event);
        generalBytes += size + (generalCount++ > 0 ? 1 : 0);
        return size;
    });
    const result = [], lostClaims = new Set(), lostMessages = new Set();
    for (let i = 0; i < retained.length; i++) {
        const event = retained[i];
        if ((remaining > TAIL_LIMITS.maxContextEvents || generalBytes > budget) && event !== pending && !kept.has(event.id)) {
            remaining--;
            if (event !== exempt) {
                generalBytes -= sizes[i] + (generalCount > 1 ? 1 : 0);
                generalCount--;
            }
            if (event.type === "assistant.message") for (const id of event.data.wireToolRequestIds ?? []) lostClaims.add(id);
            if (event.type === "user.message" && event.data.messageId) lostMessages.add(event.data.messageId);
            diagnostics.contextEvictions++;
            // Evicting after the newest prompt leaves a hole in its exchange: mark exactly where.
            if (pending && result.includes(pending) && !isHistoryGap(result.at(-1))) result.push(historyGap(`wire-gap-${hash("evicted:" + event.id)}`, "context-evicted"));
        } else result.push(event);
    }
    if (remaining > TAIL_LIMITS.maxContextEvents || generalBytes > budget) {
        throw new BoardError("Pending prompt metadata exceeds the bounded context budget.", 422);
    }
    // Pruning a competing claim or a same-ID prompt must not turn the survivor into proof.
    return { pendingBytes: exempt ? Buffer.byteLength(JSON.stringify(exempt)) : 0,
        result: lostClaims.size || lostMessages.size ? result.map(event => event.type === "assistant.message" && event.data.wireToolRequestIds?.length
            && (lostMessages.has(event.data.originatingMessageId) || event.data.wireToolRequestIds?.some(id => lostClaims.has(id)))
            ? { ...event, data: { ...event.data, wireIncompletePromptLink: true } } : event) : result };
}

// CLI chats WIRE collected whose folder a complete listing of their source no longer has: the CLI deleted them.
// A source that wasn't listed completely this time (paused, WSL stopped, unreadable, removed) keeps what was known.
export function cliDeletedChats(discovery, records, previous) {
    const deleted = new Set();
    const collected = [...new Set(records.map(record => record.sourceSessionId).filter(id => sessionOrigin(id) !== "app"))];
    for (const origin of CLI_ORIGINS) {
        const folders = discovery?.origins?.[origin]?.folders;
        if (folders) { for (const id of collected) if (sessionOrigin(id) === origin && !folders.has(rawSessionId(id))) deleted.add(id); }
        else for (const id of previous?.dynamic?.cliDeleted ?? []) if (sessionOrigin(id) === origin && collected.includes(id)) deleted.add(id);
    }
    return [...deleted].sort();
}

// Archived app chats past the bounded chat list that WIRE holds activity from: kept so that activity stays hidden while
// archived chats are off. The rest of that list isn't saved.
export function archivedBeyondLimit(discovery, records) {
    const archived = new Set(discovery?.archivedBeyondLimit ?? []);
    return archived.size ? [...new Set(records.map(record => record.sourceSessionId).filter(id => archived.has(id)))].sort() : [];
}

export function collectionCoverage(discovery, rows, records, since, until, previous) {
    const eligible = new Set(discovery.roster.filter(r => r.eligible).map(r => r.sessionId));
    const active = records.filter(s => !s.isLegacy && eligible.has(s.sourceSessionId));
    const calls = active.flatMap(s => s.toolCalls ?? []).filter(c => c.tool?.startsWith("workiq-") && c.startedAt >= since);
    const included = new Set(active.filter(s => s.toolCalls?.some(c => c.startedAt >= since)).map(s => s.sourceSessionId));
    const graph = active.flatMap(s => s.graphActivities ?? []);
    const roster = discovery.roster.map(source => ({ ...source, ...rows[source.sessionId],
        disposition: !source.eligible ? source.disposition : rows[source.sessionId]?.error ? "history-read-failed"
            : !rows[source.sessionId]?.scanned ? "awaiting-history-read" : included.has(source.sessionId) ? "included" : "no-qualifying-calls-in-window",
    }));
    return {
        schemaVersion: 2, discoveryMethod: discovery.adapter, checkedAt: discovery.checkedAt, since, until,
        counts: { listed: discovery.counts.sessions, eligible: eligible.size, scanned: roster.filter(r => r.scanned).length,
            includedSessions: included.size, includedProjects: new Set(active.filter(s => included.has(s.sourceSessionId)).map(s => s.projectId).filter(Boolean)).size,
            includedCalls: calls.length, includedScenarios: active.filter(s => included.has(s.sourceSessionId)).length,
            failed: roster.filter(r => r.eligible && r.error).length, excluded: roster.filter(r => !r.eligible).length },
        roster,
        dynamic: { adapter: discovery.adapter, counts: discovery.counts, limits: { ...discovery.limits, ...TAIL_LIMITS },
            cliDeleted: cliDeletedChats(discovery, records, previous),
            archivedBeyondLimit: archivedBeyondLimit(discovery, records) },
        graphHistory: { since, until, scannedAt: until, limits: TAIL_LIMITS, exclusions: {},
            coverage: { sourcesRequested: eligible.size, sourcesScanned: roster.filter(r => r.scanned).length,
                graphActivities: graph.length, requestedDirectSites: graph.filter(a => !a.synthetic && a.evidenceLevel !== "code-reference").length,
                outputVisibleStatuses: graph.filter(a => !a.synthetic && a.evidenceLevel === "output-visible-http").length,
                codeReferences: graph.filter(a => !a.synthetic && a.evidenceLevel === "code-reference").length,
                syntheticReferences: graph.filter(a => a.synthetic).length } },
    };
}

// Version 2 marks a configuration that only source-aware builds can honor: a paused app, a CLI source, or a
// store holding CLI chats. Builds before CLI sources accept only version 1 and refuse to start rather than
// read the app despite its pause or show CLI chats as the app's. Once written it is never lowered.
const SOURCE_AWARE_CONFIG = 2;
// Read even while a sealed deletion is pending: its records still hold CLI chats until the cleanup finishes.
const committedStateOf = session => exclusiveBoard(session, state => state, { readOnly: true });
function sourceAware(config, index, state) {
    return config?.appPaused === true || Object.keys(config?.cliSources ?? {}).length > 0
        || Object.keys(index?.sources ?? {}).some(id => sessionOrigin(id) !== "app")
        || (state?.evidence ?? []).some(record => recordOrigin(record) !== "app" || sessionOrigin(record.sourceSessionId) !== "app");
}
export async function createCollector(session, { timers = true, onCommitted = () => {}, access, requireRequestAdmission = false, maintenanceOperation, exactRecords = false, cliDetection: fixedCliDetection } = {}) {
    if (typeof onCommitted !== "function") throw new TypeError("A collection observer must be a function.");
    if (access !== undefined) assertRuntimeAccess(access);
    if (requireRequestAdmission && !access) throw new TypeError("Request admission requires a trusted runtime access binding.");
    const dir = resolveDataDir(session);
    if (controllers.has(dir)) throw new BoardError("A collector already owns this store in this process.", 409);
    const release = await acquireCollectorLock(dir);
    const root = path.join(dir, "collector");
    let config, index, timer, running, closing, closed = false, discovery, connected = false, discoveryAt = null, rotation = 0, workIqLog;
    // Never-read chats whose logs haven't changed since the window start; checked again every cycle, never stored.
    const windowSkipped = new Set();
    // Chats whose large entry waited because another chat was read first. They go first next cycle, once.
    const deferredFirst = new Set();
    const coverageRows = () => ({ ...Object.fromEntries([...windowSkipped].map(id => [id, { scanned: true }])), ...index.sources });
    let authorizationReady = !access;
    let indexVersionFloor = 1;
    let acquisitionEpoch = 0;
    let releaseAuthorization;
    let lastError = null, lastFailure = null, changing = false, settings = Promise.resolve(), manualCheck, manualCheckBasis, lastCheck, lastCheckWarning = null;
    let updateFenced = false, updatePaused = false, queuedSettings = 0;
    // The selected source's last read model display names, only for the configuration they were read under.
    let lastModelNames = null;
    // Call intentions (kept only with consent) whose call wasn't kept yet when read. Memory only, dropped when the grant changes.
    let pendingIntentions = { consentRevision: null, items: [] };
    // Approval to read Copilot's token records names one file and the GitHub account that approved it. It holds while
    // that account is signed in to the same app database, whichever account the active workspace selects, and across
    // signing out and back in as the same GitHub user. A signed-out account, a replaced database or a changed path stops
    // the reads until someone approves again.
    let usageRecordsLapsed = false;
    async function usageRecordsAccount(files) {
        const profile = await readSourceMetadata(files, { profileOnly: true });
        return profile.state === "available" && profile.sourceIdentity
            ? { account: grantAccount(profile.sourceIdentity, profile.account), user: grantUser(profile.sourceIdentity, profile.account) } : null;
    }
    // The app's account row id changes when someone signs out and back in; the GitHub login on the same database doesn't.
    const grantAccount = (sourceIdentity, account) => hash(JSON.stringify([sourceIdentity, account.host, account.id, account.login.toLowerCase()]));
    const grantUser = (sourceIdentity, account) => hash(JSON.stringify(["user", sourceIdentity, account.host, account.login.toLowerCase()]));
    const grantMatches = (grant, sourceIdentity, row) => grantAccount(sourceIdentity, row) === grant.account
        || typeof grant.user === "string" && grantUser(sourceIdentity, row) === grant.user;
    // The signed-in row this approval names, false when none does, or null when the app's accounts can't be read.
    async function grantSignedInAccount(grant, files) {
        if (files.windowsDatabase) {
            const profile = await readSourceMetadata(files, { profileOnly: true });
            if (profile?.state !== "available" || !profile.sourceIdentity) return null;
            return grantMatches(grant, profile.sourceIdentity, profile.account) && { identity: profile.sourceIdentity, row: profile.account };
        }
        files.assertCurrent();
        let identity, accounts;
        try { identity = sourceDatabaseIdentity(files); accounts = readSignedInGitHubAccounts(files.databaseFile()); }
        catch { return null; }
        files.assertCurrent();
        if (!accounts) return null;
        try { if (sourceDatabaseIdentity(files) !== identity) return null; } catch { return null; }
        const row = accounts.find(account => grantMatches(grant, identity, account));
        return row ? { identity, row } : false;
    }
    async function grantAccountSignedIn(grant, files) {
        const found = await grantSignedInAccount(grant, files);
        return found === null ? null : Boolean(found);
    }
    async function usageRecordsGrantCurrent(expected, files) {
        const grant = expected.usageRecordsGrant;
        // Only a positively identified account can hold or match the approval; unknown never equals unknown.
        const current = Boolean(grant && typeof grant.account === "string" && grant.account
            && grant.file === usageIndexFile(files.databaseFile()) && await grantAccountSignedIn(grant, files) === true);
        if (expected === config) usageRecordsLapsed = !current;
        return current;
    }
    const updateBlocked = () => new BoardError("Collection is paused for the WIRE app update.", 409);
    let cliDetection = null, cliDetecting = null;
    // Tests never look for this machine's Copilot CLIs, homes or WSL: node --test marks its processes, and a test that
    // starts WIRE as its own process sets WIRE_CLI_DETECTION=none. A fixture that needs a CLI supplies invented detection.
    const noDetection = process.env.NODE_TEST_CONTEXT !== undefined || process.env.WIRE_CLI_DETECTION === "none";
    const NOT_FOUND = Object.freeze(Object.fromEntries(CLI_ORIGINS.map(origin => [origin, Object.freeze({ sessionRoot: null, available: false, reason: "not-found" })])));
    // Detection can wait on WSL, so status never waits for it: it reports the last result and refreshes in the background.
    function detectedCli() {
        if (fixedCliDetection !== undefined) return fixedCliDetection;
        if (noDetection) return NOT_FOUND;
        if ((!cliDetection || Date.now() - cliDetection.at > 60000) && !cliDetecting) {
            cliDetecting = detectCliSources({ appSessionRoot: config?.sessionRoot })
                .then(value => { cliDetection = { at: Date.now(), value }; }, () => {})
                .finally(() => { cliDetecting = null; });
        }
        return cliDetection?.value ?? null;
    }
    // One entry per origin: what is approved, whether it is reading, and how much it has kept.
    async function sourcesStatus(state) {
        const kept = { app: 0, "cli-windows": 0, "cli-wsl": 0 };
        for (const record of state.evidence ?? []) if (["copilot-app", "copilot-app-chat"].includes(record.sourceHost)) kept[recordOrigin(record)]++;
        const detection = detectedCli();
        const origins = discovery?.origins;
        const result = { app: { approved: Boolean(config?.approved), paused: config?.appPaused === true,
            state: !config ? "not-approved" : config.appPaused ? "paused" : "available",
            chats: origins?.app?.counts?.eligible ?? discovery?.counts?.eligible ?? 0, interactions: kept.app,
            ...(config?.approved ? { workIq: workIqLog.status("app") } : {}) } };
        for (const origin of CLI_ORIGINS) {
            const entry = config?.cliSources?.[origin];
            const detected = detection ? detection[origin] ?? { available: false, sessionRoot: null } : null;
            if (!entry) { result[origin] = { approved: false, detected, interactions: kept[origin] }; continue; }
            // A CLI's token file is never read: no non-secret account record can bind it to the signed-in user.
            result[origin] = { approved: true, sessionRoot: entry.sessionRoot, paused: entry.paused, approvedAt: entry.approvedAt,
                state: entry.paused ? "paused" : origins?.[origin]?.state ?? "pending", chats: origins?.[origin]?.counts?.eligible ?? 0,
                interactions: kept[origin], usageRecords: "history-only", workIq: workIqLog.status(origin) };
        }
        return result;
    }
    let responseTimingJob = null;
    let modelQualification = null;
    const modelStatus = value => value ? {
        operationId: value.operationId, phase: value.phase, requested: value.requested,
        applied: value.applied, results: value.results, bytesRead: value.bytesRead, error: value.error ?? null,
    } : null;
    const responseTimingCheckpoints = new Map();
    const timingStatus = () => responseTimingJob ? {
        operationId: responseTimingJob.operationId, phase: responseTimingJob.phase,
        requested: responseTimingJob.scenarioIds.length, results: responseTimingJob.results,
        error: responseTimingJob.error ?? null,
    } : null;
    const timingIdentity = records => hash(JSON.stringify(records.map(record => [
        record.scenarioId, record.sourceSessionId, record.userPrompt?.sourceEventId, record.userPrompt?.sourceTimestamp,
        record.assessmentMembershipPruned === true, (record.toolCalls ?? []).map(call => [call.toolCallId, call.startEventId]),
    ]).sort((a, b) => a[0].localeCompare(b[0]))));
    try {
        config = await readJson(path.join(root, "config.json"));
        lastCheck = await readJson(path.join(root, "last-check.json"));
        if (lastCheck && lastCheck.schemaVersion !== 2) {
            if (Number.isSafeInteger(lastCheck.revision) && lastCheck.beforeRevision === lastCheck.revision) {
                lastCheck = { ...lastCheck, schemaVersion: 2, changes: { added: 0, updated: 0, items: [] },
                    correction: "Earlier raw-alias novelty counts were not canonical. An unchanged committed revision proves this check persisted no evidence changes." };
            } else {
                lastCheck = null;
                lastCheckWarning = "An earlier manual check has noncanonical novelty counts and cannot be reused. Check the approved source again for a confirmed result.";
            }
        }
        index = validateCollectorIndex(await readJson(path.join(root, "index.json"), emptyCollectorIndex()));
        workIqLog = await openWorkIqConnectionLog(root);
        if (index.completionReferenceMaintenance && !isDeepStrictEqual(index.completionReferenceMaintenance, maintenanceOperation)) {
            throw Object.assign(new BoardError("Sealed evidence maintenance is unfinished. Keep collection stopped and resume its existing sealed journal.", 409),
                { code: "RETAINED_REPAIR_PENDING" });
        }
        indexVersionFloor = index.schemaVersion;
        if (config && (![1, SOURCE_AWARE_CONFIG].includes(config.schemaVersion) || config.approved !== true)) throw new Error("Invalid collector approval configuration.");
        // Fence a store that earlier source-aware builds wrote as version 1, before any read can be scheduled.
        if (config && config.schemaVersion === 1 && sourceAware(config, index, await committedStateOf(session))) {
            config = { ...config, schemaVersion: SOURCE_AWARE_CONFIG };
            await atomicJson(path.join(root, "config.json"), config);
        }
        await bindSourceHost(session, config);
        if (index.schemaVersion === 4) validateCompletionReferenceFence(index, await loadBoardState(session, { readOnly: true }), dir);
        if (access) { await access.initializeCollection(session, config); authorizationReady = true; }
    } catch (error) { await release(); throw error; }

    // Notifications may arm a timer under the lifecycle guard; only its deferred run changes context.
    const timerScope = access && timers ? new AsyncResource("WIRECollectorTimer", { requireManualDestroy: true }) : null;
    const runScheduled = () => { run(false).catch(() => {}); };
    const timerCallback = timerScope ? timerScope.bind(runScheduled) : runScheduled;
    function schedule() {
        clearTimeout(timer);
        if (!timers || closed || updateFenced || updatePaused || changing || !config?.enabled || !authorizationReady || access && !access.collectionAvailable()) return;
        timer = setTimeout(timerCallback, config.pollSeconds * 1000);
        timer.unref();
    }
    function changeSetting(work) {
        if (updateFenced) return Promise.reject(updateBlocked());
        queuedSettings++;
        const next = settings.then(async () => {
            changing = true; clearTimeout(timer);
            try { return await work(); }
            finally { changing = false; queuedSettings--; schedule(); }
        });
        settings = next.catch(() => {});
        return next;
    }
    function checkConfigVersion(expected) {
        if (expected !== undefined && expected !== (config ? hash(JSON.stringify(config)) : null)) {
            throw new BoardError("Collection settings changed in another panel. Read the current connection before saving; no settings were replaced.", 409);
        }
    }
    async function waitForRun() {
        try { if (running) await running; }
        catch (error) {
            const code = error.code === "wire_access_admission_failed" ? error.cause?.code : error.code;
            if (!access || !["collection_acquisition_superseded", "wire_access_revoked"].includes(code)) throw error;
        }
    }
    // A strictly shorter window over the same approved paths carries each checked chat's cursor and checkpoint,
    // so nothing already read is read again. A missing checkpoint or no room to register a reference-backed
    // checkpoint refuses the change: no chat restarts from zero and no registration is evicted.
    async function narrowingCarry(next) {
        const fingerprint = hash(JSON.stringify([next.appDbPath, next.sessionRoot, next.windowDays]));
        const previous = index.fingerprint, days = previous && previous !== fingerprint ? widerWindow(next, previous) : undefined;
        if (!days) return null;
        const refuse = reason => Object.assign(new BoardError(`WIRE can't continue every chat it already checked under a shorter window, and won't read them again from the start. Keep the ${days}-day window.`, 409),
            { code: "window_narrowing_unavailable", reason });
        const registry = index.schemaVersion === 4 ? [...index.completionReferenceSources] : null, carried = new Map();
        for (const [id, row] of Object.entries(index.sources)) {
            if (!row?.cursor) continue;
            const saved = await readJson(path.join(root, previous, `${id}.json`));
            if (!saved) throw refuse("checkpoint-missing");
            validateReferenceCheckpoint(saved, { index, sourceSessionId: id, fingerprint: previous });
            // Earlier namespaces keep their registrations, so their files stay valid for deletion and repair.
            if (saved.schemaVersion === 2 && !registry.some(entry => entry.fingerprint === fingerprint && entry.sourceSessionId === id)) {
                registry.push({ fingerprint, sourceSessionId: id });
            }
            carried.set(id, saved);
        }
        if (registry && registry.length > 64) throw refuse("reference-capacity");
        return { carried, registry };
    }    function validateConfiguration(input) {
        if (!input || input.approved !== true || ![5, 15, 30, 60].includes(input.pollSeconds)
            || ![7, 30, 90, 120].includes(input.windowDays) || typeof input.enabled !== "boolean"
            || input.usageRecords !== undefined && typeof input.usageRecords !== "boolean"
            || input.appPaused !== undefined && typeof input.appPaused !== "boolean"
            || ["archivedChats", "deletedChats"].some(key => input[key] !== undefined && typeof input[key] !== "boolean")
            || Object.keys(input).some(k => !["appDbPath", "sessionRoot", "approved", "enabled", "windowDays", "pollSeconds", "usageRecords", "appPaused", "cliSources", "archivedChats", "deletedChats", "expectedConfigVersion"].includes(k))) {
            throw new BoardError("Approve a local source, choose 7/30/90/120 days and a 5/15/30/60-second cadence.", 422);
        }
        validateStoredSourcePaths(input);
        validateCliSources(input.cliSources);
    }
    // Resolves the requested CLI sources into stored approvals. Omitted sources stay as approved; a changed folder starts fresh.
    async function effectiveSources(input) {
        const requested = Object.hasOwn(input, "cliSources") ? input.cliSources : config?.cliSources;
        const appPaused = Object.hasOwn(input, "appPaused") ? input.appPaused : config?.appPaused;
        const { cliSources: _cli, appPaused: _paused, archivedChats: _archived, deletedChats: _deleted, ...rest } = input;
        // Archived and deleted chats stay out unless someone turns them on; a save that omits either keeps its saved choice.
        const chats = Object.fromEntries(["archivedChats", "deletedChats"].map(key => [key, Object.hasOwn(input, key) ? input[key] : config?.[key]])
            .filter(([, value]) => value === true));
        const next = { ...rest, ...(appPaused ? { appPaused: true } : {}), ...chats };
        if (!requested || !Object.keys(requested).length) return next;
        next.cliSources = {};
        for (const origin of CLI_ORIGINS) {
            const entry = requested[origin];
            if (!entry) continue;
            const prior = config?.cliSources?.[origin], sameRoot = prior?.sessionRoot === entry.sessionRoot;
            let info;
            try { info = await stat(hostPaths.local(entry.sessionRoot)); }
            catch (error) {
                throw Object.assign(new BoardError(`The GitHub Copilot CLI chat history folder could not be opened (${error.code ?? "unavailable"}). Nothing was changed.`, 422),
                    { code: "source_paths_invalid" });
            }
            if (!info.isDirectory()) throw Object.assign(new BoardError("Choose the GitHub Copilot CLI session-state folder.", 422), { code: "source_paths_invalid" });
            if (entry.usageRecords === true) throw Object.assign(new BoardError("WIRE can't verify which account a CLI's token file belongs to, so it doesn't read it. Token counts come from each chat's own records.", 422),
                { code: "usage_account_unavailable" });
            // Any earlier token-file approval is dropped, never carried.
            next.cliSources[origin] = { sessionRoot: entry.sessionRoot, paused: entry.paused, approvedAt: sameRoot && prior.approvedAt ? prior.approvedAt : dateNow() };
            // Deleted CLI chats stay hidden unless someone turns them on; a save that omits the choice keeps it.
            if (Object.hasOwn(entry, "deletedChats") ? entry.deletedChats === true : prior?.deletedChats === true) next.cliSources[origin].deletedChats = true;
        }
        return next;
    }
    function configurationOutcomeUnknown(cause) {
        const error = Object.assign(new BoardError("Collection settings were saved but follow-up synchronization or acquisition failed. Read current settings before another change; nothing was replayed.", 409),
            { code: "collection_configuration_outcome_unknown", cause });
        recordFailure(error, "settings");
        return error;
    }
    function recordFailure(error, stage) {
        const diagnostic = collectionFailureDiagnostic(error, stage);
        if (["metadata-identity", "metadata-stamp", "metadata-read", "membership"].includes(diagnostic.sourceChange)) discoveryAt = null;
        // A change by the Copilot app, alone or stopping a publication, is named for what it is and counted across checks.
        const sourceChanged = ["metadata-read", "metadata-stamp", "membership", "history-size", "history-times"].includes(diagnostic.sourceChange)
            && (diagnostic.code === "COLLECTION_SOURCE_CHANGED" || diagnostic.causeCodes?.includes("COLLECTION_SOURCE_CHANGED"));
        const continuing = sourceChanged && lastFailure?.repeats && !lastFailure.nextCompletedAt;
        const failedAt = dateNow(), repeats = continuing ? lastFailure.repeats + 1 : 1;
        // `since` is when this run of source changes began; status reads it to tell settling from a lasting failure.
        lastFailure = { ...diagnostic, failedAt, nextCompletedAt: null, ...(sourceChanged ? { repeats, since: continuing ? lastFailure.since : failedAt } : {}) };
        lastError = sourceChanged ? (diagnostic.code === "COLLECTION_SOURCE_CHANGED"
            ? "The Copilot app changed its chats while WIRE was reading them, so WIRE set that read aside. Last good evidence was retained."
            : "The Copilot app changed its chats while WIRE was saving this check, so WIRE stopped the save. It isn't repeated; the next check starts from what was saved.")
            : error instanceof BoardError ? error.message : `Collection failed (${error.code ?? "INTERNAL"}). Last good evidence and checkpoints retained.`;
        console.error("[workiq-collector] collection failed", diagnostic, lastFailure.failedAt);
    }
    function requestAdmission(value) {
        if (value === undefined && !requireRequestAdmission) return null;
        if (!value || typeof value.check !== "function" || typeof value.dispatched !== "function") {
            throw Object.assign(new BoardError("Backend collection request admission is required.", 503),
                { code: "mutation_admission_required" });
        }
        return value;
    }
    const stateIdentity = state => hash(JSON.stringify([
        state, state.evidence ?? [], state.importCoverage ?? null, assessmentSource(state, config),
    ]));
    function assertExpectedBasis(expected) {
        if (expected && (expected.configVersion !== (config ? hash(JSON.stringify(config)) : null)
            || expected.generation !== access?.control().generation)) {
            throw Object.assign(new BoardError("The captured GitHub collection settings changed. No source check was started.", 409),
                { code: "COLLECTION_EXPECTED_BASIS_CHANGED" });
        }
    }
    async function run(reconcile, manual = false, request, expected) {
        if (session.waitForWriterActivation) await session.waitForWriterActivation();
        if (updateFenced) throw updateBlocked();
        if (closed) throw new BoardError("Collection runtime is stopped.", 409);
        if (!config?.approved) throw new BoardError("Connect and approve a local Copilot source first.", 428);
        if (!authorizationReady) throw new BoardError("Committed collection settings need authorization synchronization. Restart before acquiring more source data.", 503);
        assertExpectedBasis(expected);
        if (running) { await running; return api.status(); }
        let stateChanged = true, workIqReadings = null;
        running = (async () => {
            const start = Date.now();
            const checkId = randomUUID(), configVersion = hash(JSON.stringify(config));
            const acquiredEpoch = acquisitionEpoch;
            function assertAcquisitionCurrent() {
                request?.check();
                if (closed || access && (acquiredEpoch !== acquisitionEpoch || configVersion !== hash(JSON.stringify(config)))) {
                    throw Object.assign(new BoardError("Collection was superseded by a settings or shutdown request. No stale cycle was admitted.", 409),
                        { code: "collection_acquisition_superseded" });
                }
            }
            const previousIndex = structuredClone(index);
            let publicationAdmitted = false, publicationStarted = false, publicationOwnerHost, publicationStage = "source-read", publicationFailure;
            try {
                const acquisition = await access?.acquireCollectionLease(manual ? request : undefined);
                assertAcquisitionCurrent();
                assertExpectedBasis(expected);
                const files = sourceHost(config);
                files.assertCurrent();
                const verifySourceRead = async () => {
                    if (access) await access.assertCollectionLease(acquisition);
                    assertAcquisitionCurrent();
                };
                if (reconcile || discoveryAt === null || Date.now() - discoveryAt >= 30000) {
                    // A refused reconciliation cannot recover using the previous cached roster.
                    discoveryAt = null;
                    const discovered = await discoverCollectionSources(config, verifySourceRead);
                    assertAcquisitionCurrent();
                    discovery = discovered;
                    discoveryAt = Date.now();
                    // The Work IQ plugin and address each checked source's Copilot home names at this check.
                    workIqReadings = await workIqLog.read(config, checkedOrigins(config, discovery), verifySourceRead);
                }
                connected = true;
                const state = await loadBoardState(session);
                if (index.schemaVersion === 4) validateCompletionReferenceFence(index, state, dir);
                const beforeIdentity = stateIdentity(state);
                const answerCandidates = [];
                const captureAnswers = state.personalEvaluation?.consent?.state === "enabled"
                    && state.personalEvaluation.consent.categories.includes("answer")
                    && state.personalEvaluation.consent.sourceConfigRef === assessmentSource(state, config).sourceConfigRef;
                const intentionCandidates = [];
                const captureIntentions = captureIntentionsFor(state, assessmentSource(state, config));
                let records = state.evidence ?? [];
                const initialRecords = JSON.stringify(records);
                const since = new Date(Date.now() - config.windowDays * 86400000).toISOString();
                const until = dateNow();
                const fromMs = Date.parse(since), toMs = Date.parse(until);
                const promptInWindow = record => {
                    const at = Date.parse(record.userPrompt?.sourceTimestamp);
                    return at >= fromMs && at <= toMs;
                };
                const indexEligible = record => promptInWindow(record) && (!record.usageCalls?.length || record.usageCalls[0].source === "copilot-usage-index");
                // A saved interaction WIRE never counted, with no recorded reason, prompted before the window. Only a saved
                // interaction can take a total, so counting it from its own chat log acquires nothing else from those dates.
                const agedUncounted = record => record.workloadKind === "recorded-history" && !record.isLegacy && record.toolCalls?.length > 0
                    && !record.usageCalls?.length && (record.usageGap == null || record.usageGap === "not-counted-since-read")
                    && Date.parse(record.userPrompt?.sourceTimestamp) < fromMs && typeof record.userPrompt?.sourceEventId === "string";
const keptIndexBindings = record => {
    const bindings = [...new Map(recordIndexBindings(record).map(b => [b.receiptId, b])).values()];
    return bindings.length ? bindings : undefined;
};
                const publicationSources = new Map();
                const cliWorkspaces = new Map();
                const sourceMembership = source => JSON.stringify([source.sessionId, source.appId, source.eligible,
                    source.workspaceIds ?? [], source.activeWorkspaceIds ?? [], source.projectId, source.projectType,
                    source.archiveEvidence ?? null, source.promptCreation ?? null, source.managedWorkIqEventIds ?? []]);
                // The app binds an event ID, not a spelling of the connector name.
                const needsManagedMapping = e => e.type === "tool.execution_start"
                    && isWorkIqTool(e.data, true) && !isWorkIqTool(e.data, false);
                const managedEventIds = async (source, events) => {
                    if (source.origin) return new Set(events.filter(event => event.type === "tool.execution_start"
                        && isManagedCliWorkIq(event.data) && isWorkIqTool(event.data, true)).map(event => event.id));
                    if (events.some(event => needsManagedMapping(event)
                        || event.type === "tool.execution_complete" && event.data?.success === false
                        && errorEnvelopeServer(event.data.error?.message)?.startsWith("cc-"))) {
                        const latest = await discoverAppCollectionSources(config, verifySourceRead);
                        assertAcquisitionCurrent();
                        if (latest.sourceIdentity !== discovery.sourceIdentity) throw changedSource("metadata-identity");
                        const current = latest.roster.find(row => row.sessionId === source.sessionId && row.eligible);
                        if (!current) throw changedSource("membership");
                        source.managedWorkIqEventIds = current.managedWorkIqEventIds ?? [];
                    }
                    return new Set(source.managedWorkIqEventIds ?? []);
                };
                const metadataStamp = () => sourceMetadataStamp(files);
                let checkedMetadataStamp = discovery.metadataStamp;
                const usageRead = new Set();
                const changedSource = sourceChange => Object.assign(new BoardError("Source or collection membership changed before publication. Read current state before another check.", 409),
                    { code: "COLLECTION_SOURCE_CHANGED", sourceChange });
                const pinCliWorkspace = async (source, file) => {
                    if (cliWorkspaces.has(source.sessionId)) return;
                    const selectedId = rawSessionId(source.sessionId), entry = config.cliSources[source.origin];
                    await verifySourceRead();
                    const found = await discoverCliRoster(source.origin, entry, discovery, { selectedId, appSessionRoot: config.sessionRoot });
                    await verifySourceRead();
                    if (!found.workspaceStamp || found.roster.length !== 1 || sourceMembership(found.roster[0]) !== sourceMembership(source)) throw changedSource("membership");
                    cliWorkspaces.set(source.sessionId, { file: path.join(path.dirname(file), "workspace.yaml"), stamp: found.workspaceStamp,
                        shared: hostPaths.same(entry.sessionRoot, config.sessionRoot), selectedId });
                };
                const checkStamp = (expected, actual) => {
                    if (actual === expected) return;
                    const before = expected.split(":"), current = actual.split(":");
                    throw changedSource(before.slice(0, 3).join(":") !== current.slice(0, 3).join(":")
                        ? "history-identity" : before[3] !== current[3] ? "history-size" : "history-times");
                };
                const assertPublicationCurrent = () => {
                    assertAcquisitionCurrent();
                    files.assertCurrent();
                    if (!publicationSources.size) return;
                    for (const workspace of cliWorkspaces.values()) {
                        const info = statSync(workspace.file, { throwIfNoEntry: false });
                        if (!info || sourceFileStamp(info) !== workspace.stamp) throw changedSource("membership");
                    }
                    for (const frame of publicationSources.values()) {
                        const stamp = sourceFileStamp(statSync(files.historyFile(frame.sourceId)));
                        checkStamp(frame.stamp, stamp);
                    }
                    const currentStamp = metadataStamp();
                    if (currentStamp !== checkedMetadataStamp) throw changedSource("metadata-stamp");
                    assertAcquisitionCurrent();
                };
                const revalidateMetadata = async failedCheck => {
                    if (failedCheck && (failedCheck.code !== "COLLECTION_SOURCE_CHANGED"
                        || failedCheck.sourceChange !== "metadata-stamp")) throw failedCheck;
                    assertAcquisitionCurrent();
                    files.assertCurrent();
                    if (publicationSources.size && metadataStamp() !== checkedMetadataStamp) {
                        // Within admission the collector already holds the lease; do not reenter its queue.
                        const latest = await discoverAppCollectionSources(config, publicationAdmitted ? assertAcquisitionCurrent : verifySourceRead);
                        assertAcquisitionCurrent();
                        if (latest.sourceIdentity !== discovery.sourceIdentity) throw changedSource("metadata-identity");
                        for (const w of cliWorkspaces.values()) if (w.shared && (latest.counts?.skippedByLimit !== 0
                            || latest.roster.some(row => row.sessionId === w.selectedId))) throw changedSource("membership");
                        const current = new Map([...discovery.roster.filter(source => source.origin), ...latest.roster].map(source => [source.sessionId, source]));
                        for (const [id, frame] of publicationSources) {
                            if (!current.get(id) || sourceMembership(current.get(id)) !== frame.membership) throw changedSource("membership");
                        }
                        checkedMetadataStamp = latest.metadataStamp;
                    }
                    // Totals read from Copilot's token records commit only while the same account still holds the approval.
                    if (usageRead.size && !await usageRecordsGrantCurrent(config, files)) throw changedSource("usage-records-account");
                    assertAcquisitionCurrent();
                };
                const checkPublication = () => preparePublicationCheck(assertPublicationCurrent, revalidateMetadata);
                const bindPublicationSource = (source, file, stamp, pinStamp = false) => {
                    const membership = sourceMembership(source), prior = publicationSources.get(source.sessionId);
                    // Prefix and live-tail reads can consult this source in the same cycle.
                    // A newer lookup cannot replace the basis of an earlier classification.
                    if (prior && prior.membership !== membership) throw changedSource("membership");
                    if (prior && (pinStamp || prior.pinStamp)) checkStamp(prior.stamp, stamp);
                    publicationSources.set(source.sessionId, { file, sourceId: source.sessionId, stamp, membership, pinStamp: pinStamp || prior?.pinStamp });
                };
                let backfillPrevious = null, backfillNext = null, backfillState = null, backfillProblem = null;
                const fingerprint = hash(JSON.stringify([config.appDbPath, config.sessionRoot, config.windowDays]));
                const pending = [], carried = new Map();
                if (index.fingerprint !== fingerprint) {
                    // A shorter window continues every checked chat from its saved position, or the cycle refuses
                    // before reading. Only a longer window or changed paths start the chats over.
                    const plan = await narrowingCarry(config);
                    if (plan) {
                        if (plan.registry) index.completionReferenceSources = plan.registry;
                        for (const [id, saved] of plan.carried) {
                            const events = withoutUsageBefore(saved.events, records, id, since);
                            carried.set(id, saved.schemaVersion === 2
                                ? { ...saved, events, completionReferences: { ...saved.completionReferences, fingerprint } } : { ...saved, events });
                            pending.push([path.join(root, fingerprint, `${id}.json`), carried.get(id)]);
                        }
                    } else { index.sources = {}; index.promptOrigins = []; }
                    index.fingerprint = fingerprint;
                }
                const promptHash = text => createHmac("sha256", state.pseudonymKey).update(text).digest("hex");
                const origins = new Map((index.promptOrigins ?? []).map(origin => [origin.eventId, origin]));
                const eligible = discovery.roster.filter(r => r.eligible);
                const reviews = new Map();
                const checkedLogs = new Map(Object.values(state.usageRecordCounts?.operations ?? {})
                    .filter(op => op.source === "chat-log" && op.phase === "complete" && op.journalMember && op.journalProof)
                    .map(op => [op.journalMember, op]));
                if (state.recollection?.operations && state.pseudonymKey) for (const r of records) {
                    const op = state.recollection.operations[r.toolCalls?.[0]?.recollection?.operationId];
                    if (op?.phase !== "complete" || !op.usageProofs) continue;
                    const proof = op.usageProofs[recoveredUsageMember(state.pseudonymKey, r)];
                    if (proof) reviews.set(r.scenarioId, proof);
                }
                const recoveredBySource = manual && reviews.size ? Map.groupBy(records.filter(r => !r.usageCalls?.length && reviews.has(r.scenarioId)), r => r.sourceSessionId) : new Map();
                const usageReview = (r, source, cursor, managed) => {
                    const proof = reviews.get(r.scenarioId), id = r.toolCalls?.[0]?.recollection?.operationId;
                    if (!proof || !discovery.sourceIdentity || r.assessmentMembershipPruned
                        || !promptInWindow(r)
                        || !r.toolCalls.every(c => c.recollection?.operationId === id && !c.recollection.previouslyDeleted && managed.has(c.startEventId))) return;
                    const basis = recoveredUsageSource(discovery.sourceIdentity, config, source, cursor);
                    return calls => proof === recoveredUsageStamp(state.pseudonymKey, basis, r, calls);
                };
                // Chats already read to their end come first, so new activity stays current while chats still being
                // read for the first time (for example archived chats after an upgrade) catch up in the remaining budget.
                const caughtUp = source => {
                    const row = index.sources[source.sessionId];
                    return Boolean(row?.cursor) && !row.error && row.cursor.backlogBytes === row.cursor.partialBytes;
                };
                const rotated = [...eligible.slice(rotation), ...eligible.slice(0, rotation)];
                // A large entry is read whole only by the chat read first in a cycle, so a chat that had to wait for one leads.
                const waiting = source => deferredFirst.has(source.sessionId), rest = rotated.filter(source => !waiting(source));
                const ordered = [...rotated.filter(waiting), ...rest.filter(caughtUp), ...rest.filter(source => !caughtUp(source))];
                // Chats still catching up share at most half the cycle, so the sender and token passes below keep their budget.
                const catchUpBytes = TAIL_LIMITS.cycleBytes / 2;
                const retainedSources = new Set(records.map(record => record.sourceSessionId));
                let bytes = 0, checked = 0;
                const provedLinks = new Set();
                const provedToolDisputes = new WeakMap();
                const linkKey = (record, call) => JSON.stringify([record.sourceSessionId, record.scenarioId, call.startEventId, call.toolCallId,
                    call.promptLink.promptEventId, call.promptLink.requestEventId]);
                const newlyReadLink = (source, file, stamp, previous, originals) => {
                    let fresh;
                    return (record, call) => {
                        if (record.sourceSessionId !== source.sessionId) return false;
                        if (!fresh) {
                            fresh = new Set();
                            const seen = new Set(previous.map(e => e.id));
                            for (const event of originals) {
                                if (seen.has(event.id)) fresh.delete(event.id);
                                else if (event.type === "assistant.message" && !event.checkpoint && !event.ephemeral
                                    && !event.agentId && !event.data?.parentToolCallId && retainedToolRequestIds(event).length) fresh.add(event.id);
                                seen.add(event.id);
                            }
                        }
                        if (!fresh.has(call.promptLink.requestEventId)) return false;
                        bindPublicationSource(source, file, stamp, true);
                        provedLinks.add(linkKey(record, call));
                        return true;
                    };
                };
                const publishNewLink = (record, call) => provedLinks.has(linkKey(record, call));
                for (const source of ordered) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    if (closed || bytes >= TAIL_LIMITS.cycleBytes) break;
                    const id = source.sessionId;
                    let file, wideFrom = null;
                    const checkpointPath = path.join(root, fingerprint, `${id}.json`);
                    try {
                        file = files.historyFile(id);
                        const info = await stat(file);
                        const stamp = [info.size, info.mtimeMs, info.ctimeMs, info.ino, info.birthtimeMs].join(":");
                        // A chat WIRE has never read, with nothing retained, whose log last changed before the current window start
                        // can't hold activity in the window. It gets no first read until its log changes or the window covers it.
                        // A missing, zero or future modification time is read normally.
                        if (!index.sources[id] && !carried.has(id) && !retainedSources.has(id) && !registeredReferenceSource(index, fingerprint, id)
                            && Number.isFinite(info.mtimeMs) && info.mtimeMs > 0 && info.mtimeMs <= toMs && info.mtimeMs < fromMs) {
                            windowSkipped.add(id);
                            checked++;
                            continue;
                        }
                        windowSkipped.delete(id);
                        if (!caughtUp(source) && bytes >= catchUpBytes) continue;
                        let saved, projectedSaved;
                        if (registeredReferenceSource(index, fingerprint, id)) {
                            saved = carried.get(id) ?? await readJson(checkpointPath);
                            if (saved?.schemaVersion !== 2) throw new BoardError("Registered completion-reference checkpoint is missing or incompatible.", 409);
                            validateReferenceCheckpoint(saved, { index, sourceSessionId: id });
                            if (index.sources[id]?.cursor) projectedSaved = hydrateCheckpointReferences(saved,
                                { state, dataDir: dir, index, sourceSessionId: id });
                            bindPublicationSource(source, file, sourceFileStamp(info));
                        }
                        const sourceState = index.sources[id], priorCursor = sourceState?.cursor;
                        const openSaved = r => r.sourceSessionId === id && r.workloadKind === "recorded-history" && !r.isLegacy
                            && r.toolCalls?.some(isIncompleteWorkIqCall);
                        // A chat read before the current counting rules is read again once from byte 0, when it still has an
                        // in-window interaction without a total. Only a log the previous read covered completely from its start,
                        // unchanged and with nothing dropped or invalid, qualifies, whatever its size; a tail-only reading is never
                        // credited as whole. The reread continues in parts across cycles until it reaches the end.
                        // The same reread runs once (SAVED_USAGE_QUALIFICATION_VERSION) when the chat has a saved interaction WIRE
                        // never counted from before the window.
                        // The same reread runs once after an update whose reader or call matcher accepts more
                        // (COMPLETION_QUALIFICATION_VERSION), when the chat still has a saved Work IQ call without a result, whatever its age.
                        const usageTrigger = sourceState?.usageQualification !== USAGE_QUALIFICATION_VERSION
                            && records.some(r => r.sourceSessionId === id && r.toolCalls?.length && !r.usageCalls?.length && promptInWindow(r));
                        const agedTrigger = sourceState?.savedUsageQualification !== SAVED_USAGE_QUALIFICATION_VERSION
                            && records.some(r => r.sourceSessionId === id && agedUncounted(r));
                        const completionTrigger = sourceState?.completionQualification !== COMPLETION_QUALIFICATION_VERSION && records.some(openSaved);
                        const requalify = sourceState?.fileStamp === stamp && !sourceState.error
                            && (usageTrigger || agedTrigger || completionTrigger)
                            && priorCursor?.offset === info.size && priorCursor.droppedBytes === 0
                            && !priorCursor.malformedLines && !priorCursor.backlogBytes && !priorCursor.partialBytes && !priorCursor.skipping
                            && !registeredReferenceSource(index, fingerprint, id);
                        // While that reread continues over an unchanged log, existing totals stay as they were. New entries end
                        // that protection and the ordinary rules apply.
                        const pendingQualification = sourceState?.usageQualifying?.version === USAGE_QUALIFICATION_VERSION ? sourceState.usageQualifying : null;
                        const requalifying = requalify || pendingQualification?.stamp === stamp;
                        // A reread only for saved interactions from before the window counts them and changes nothing else in the chat.
                        const agedOnly = requalify ? agedTrigger && !usageTrigger && !completionTrigger
                            : requalifying && pendingQualification.agedOnly === true;
                        const beforeRead = agedOnly ? new Map(records.filter(r => r.sourceSessionId === id).map(r => [r.scenarioId, r])) : null;
                        // During that reread nothing is published for an interaction that had no total; its count is decided
                        // only from the part that reaches the end of the unchanged log. No per-interaction result is kept between
                        // parts: receipts read earlier stay only in the chat's checkpoint, which deletion already redacts.
                        const unpublished = r => requalifying && r.toolCalls?.length && !r.usageCalls?.length && (promptInWindow(r) || agedUncounted(r));
                        if (!requalify && index.sources[id]?.fileStamp === stamp && index.sources[id].cursor?.backlogBytes === index.sources[id].cursor?.partialBytes && !index.sources[id].error) {
                            const missing = recoveredBySource.get(id);
                            if (missing?.length && !index.sources[id].cursor.backlogBytes) {
                                saved ??= await readJson(checkpointPath);
                                if (!saved || !isDeepStrictEqual(saved.cursor, index.sources[id].cursor) || !contextFits(saved.events)) {
                                    throw new BoardError("The saved token evidence does not match this chat's collection checkpoint.", 409);
                                }
                                validateReferenceCheckpoint(saved, { index, sourceSessionId: id });
                                const retained = usageMatcherEvents(filterDeletedEvents(saved.events, id, state.deletion));
                                const managed = new Set(source.managedWorkIqEventIds ?? []), counted = new Map();
                                for (const record of missing) {
                                    const verify = usageReview(record, source, saved.cursor, managed);
                                    const calls = verify && retainedUsage(retained, record, false, undefined, { matchesReview: verify });
                                    if (calls && verify(calls)) counted.set(record.scenarioId, calls);
                                }
                                if (counted.size) {
                                    bindPublicationSource(source, file, sourceFileStamp(info), true);
                                    records = filterDeletedRecords(records.map(r => counted.has(r.scenarioId)
                                        ? { ...r, usageCalls: counted.get(r.scenarioId), usageGap: null } : r), state.deletion);
                                }
                            }
                            // An unchanged chat isn't read again, so a saved interaction without a total or a reason
                            // would otherwise stay unexplained. Say only what is known: it hasn't been counted since this read.
                            if (!index.sources[id].cursor.backlogBytes) {
                                const unexplained = new Set(records.filter(r => r.sourceSessionId === id && !r.usageCalls?.length && r.usageGap == null
                                    && r.toolCalls?.length && promptInWindow(r)).map(r => r.scenarioId));
                                if (unexplained.size) records = records.map(r => unexplained.has(r.scenarioId) ? { ...r, usageGap: "not-counted-since-read" } : r);
                            }
                            index.sources[id].lastCheckedAt = until;
                            index.sources[id].lastAttemptAt = until;
                            records = quietResponses(records, id);
                            checked++;
                            continue;
                        }
                        if (requalify) saved = null;
                        else saved ??= carried.get(id) ?? await readJson(checkpointPath);
                        if (saved) validateReferenceCheckpoint(saved, { index, sourceSessionId: id });
                        const old = saved?.cursor;
                        const budget = tailReadBudget(old, TAIL_LIMITS.cycleBytes - bytes);
                        if (!budget) continue;
                        let tail, completionDeferred = false, runFactsState = null;
                        const sourceStartBytes = bytes;
                        let lookbehindDeferredAt = null;
                        // An app chat read first in this cycle may take one large entry whole (LARGE_LINE_LIMITS.entryBytes).
                        // If a cycle that did so failed for this chat, the next reads that position under the ordinary
                        // limits, so an unexpected failure can't reread the same large entry every cycle.
                        const wideRead = sessionOrigin(id) === "app" && bytes === 0 && index.sources[id]?.wideReadRefusedAt !== (old?.offset ?? 0);
                        deferredFirst.delete(id);
                        // Verify the boundary anchor even on same-sized rewrites; no history rescan.
                        tail = await readTail(file, id, old, budget, { completionMetadata: true, startAtBeginning: requalify,
                            fetchBindings: !requalifying && !source.origin && !files.windowsDatabase,
                            ...(sessionOrigin(id) !== "app" ? { cliMetering: { extraBytes: TAIL_LIMITS.cycleBytes - bytes - budget, verify: async () => {
                                if (access) await access.assertCollectionLease(acquisition);
                                assertAcquisitionCurrent();
                            } } } : { copilotTelemetry: true, largeLines: { extraBytes: (wideRead ? LARGE_LINE_LIMITS.cycleBytes : TAIL_LIMITS.cycleBytes) - bytes - budget,
                                ...(wideRead ? { entryBytes: LARGE_LINE_LIMITS.entryBytes } : {}), defer: bytes > 0, verify: async () => {
                                if (access) await access.assertCollectionLease(acquisition);
                                assertAcquisitionCurrent();
                            } } }),
                            firstPromptSource: source.promptCreation?.actor === "agent" ? index.sources[id] ?? {} : undefined });
                        // That entry's completion may still need to read back over its hook, which holds the same result.
                        // When the ordinary cycle can't, this cycle may read that far; nothing else is read in it.
                        const cycleLimit = wideRead && tail.largeEntryBytes
                            && tail.bytesRead + tail.largeEntryBytes + 2 * TAIL_LIMITS.chunkBytes > TAIL_LIMITS.cycleBytes
                            ? LARGE_LINE_LIMITS.cycleBytes : TAIL_LIMITS.cycleBytes;
                        const lookbehind = cycleLimit > TAIL_LIMITS.cycleBytes ? { entryBytes: LARGE_LINE_LIMITS.entryBytes } : {};
                        if (wideRead && tail.largeEntryBytes) wideFrom = old?.offset ?? 0;
                        // Waiting behind another chat earns first place once; waiting while already first doesn't.
                        if (tail.deferred) { if (sourceStartBytes > 0) deferredFirst.add(id); bytes += tail.bytesRead; break; }
                        if (requalify && (tail.cursor.identity !== priorCursor.identity || tail.cursor.droppedBytes !== 0)) {
                            throw Object.assign(new BoardError("Source history changed before WIRE could count it again. Prior evidence retained.", 409),
                                { code: "HISTORY_SOURCE_CHANGED", bytesRead: tail.bytesRead });
                        }
                        if (tail.meteringProof) bindPublicationSource(source, file, tail.recovery.sourceStamp, true);
                        const managedWorkIqEventIds = await managedEventIds(source, tail.events);
                        const errorServers = managedErrorServers(tail.events, tail.reset ? [] : saved?.events ?? [], managedWorkIqEventIds);
                        const fetchPins = new Map(), pendingFetch = new Map();
                        const { startupBytes, startupSha256 } = tail.recovery;
                        if (startupSha256 && discovery.sourceIdentity) {
                            const generation = hash(tail.cursor.identity), database = discovery.sourceIdentity;
                            for (const e of tail.reset ? [] : saved?.events ?? []) {
                                const pin = e.data?.wireFetchStart;
                                if (pin?.generation === generation && pin.database === database && managedWorkIqEventIds.has(e.id)) pendingFetch.set(e.data.toolCallId, pin);
                            }
                            for (const { event, offset, endOffset, lineSha256 } of tail.recovery.original) {
                                if (!lineSha256 || endOffset - offset > TAIL_LIMITS.maxLineBytes) continue;
                                const { data } = event, region = { offset, bytes: endOffset - offset, sha256: lineSha256 };
                                if (event.type === "tool.execution_start" && data.mcpToolName === "fetch" && managedWorkIqEventIds.has(event.id)) {
                                    const pin = { generation, database, sourceStart: region };
                                    pendingFetch.set(data.toolCallId, pin);
                                    fetchPins.set(event, { wireFetchStart: pin });
                                } else if (errorServers.has(event) && pendingFetch.has(data.toolCallId)) {
                                    fetchPins.set(event, { wireOriginalFetch: { ...pendingFetch.get(data.toolCallId),
                                        sourceEvent: { ...region, startupBytes, startupSha256 } } });
                                }
                            }
                        }
                        const resultPaths = qualifiedResultPaths(tail.events, tail.reset ? [] : saved?.events ?? [], managedWorkIqEventIds);
                        const retrievalResults = qualifiedRetrievalResults(tail.events, tail.reset ? [] : saved?.events ?? [], managedWorkIqEventIds);
                        const usagePayloads = qualifiedResultPaths(tail.events, tail.reset ? [] : saved?.events ?? [], managedWorkIqEventIds, true);
                        if (!tail.reset && saved?.schemaVersion === 2 && !projectedSaved) {
                            projectedSaved = hydrateCheckpointReferences(saved, { state, dataDir: dir, index,
                                sourceSessionId: id, sourceIdentity: tail.cursor.identity });
                        }
                        bytes += tail.bytesRead;
                        let cliEntries;
                        if (!tail.reset && tail.recovery.cliResults?.length) {
                            const { original, projected, cliResults } = tail.recovery;
                            const observed = new Map([...original, ...projected, ...cliResults].map(item => [item.offset, item]));
                            const starts = new Set(original.filter(i => i.event.type === "tool.execution_start").map(i => i.event.data?.toolCallId));
                            const pending = new Set(records.filter(r => r.sourceSessionId === id && promptInWindow(r))
                                .flatMap(r => (r.toolCalls ?? []).filter(isIncompleteWorkIqCall).map(c => c.toolCallId)));
                            const earlier = old && cliResults.find(i => !starts.has(i.event.data.toolCallId) && pending.has(i.event.data.toolCallId));
                            let prior = [];
                            if (earlier && old.offset > tail.cursor.droppedBytes) {
                                // Do not publish even a partial page before the original parents can be checked.
                                if (bytes + TAIL_LIMITS.chunkBytes > TAIL_LIMITS.cycleBytes) break;
                                await pinCliWorkspace(source, file);
                                await verifySourceRead();
                                const fresh = await readCompletionLookbehind(file, id, earlier, tail.recovery, TAIL_LIMITS.cycleBytes - bytes, tail.cursor.droppedBytes);
                                bytes += fresh.bytesRead;
                                prior = fresh.recovery.original.filter(item => item.endOffset <= tail.recovery.readStart);
                            }
                            cliEntries = [...prior, ...observed.values()].sort((a, b) => a.offset - b.offset);
                        }
                        // A negative mapping is a read dependency too: a binding arriving
                        // before checkpoint publication must not strand this original past EOF.
                        if (tail.firstPromptBoundary || errorServers.size || retrievalResults.size || tail.recovery.projected.length || tail.recovery.failedProjected?.length || tail.cursor.partialBytes > TAIL_LIMITS.maxLineBytes
                            || tail.events.some(e => e.type === "tool.execution_start" && managedWorkIqEventIds.has(e.id)
                                || needsManagedMapping(e))) {
                            bindPublicationSource(source, file, tail.recovery.sourceStamp);
                        }
                        const promptStartObserved = tail.cursor.droppedBytes === 0
                            && (!old || tail.reset || index.sources[id]?.promptStartObserved === true);
                        const firstPromptEventId = (!tail.reset && index.sources[id]?.cursor?.identity === tail.cursor.identity ? index.sources[id].firstPromptEventId : null)
                            ?? (tail.firstPromptBoundary ? tail.firstPromptBoundary.id
                                : promptStartObserved ? tail.events.find(event => event.type === "user.message")?.id : null);
                        const diagnostics = { credentialExclusions: 0, contextEvictions: 0, ...(saved?.diagnostics ?? {}) };
                        if (tail.events.length) {
                            for (const event of tail.events) {
                                const data = event.data, text = data?.arguments?.kickoff?.prompt;
                                if (event.type !== "external_tool.requested" || data?.toolName !== "create_session"
                                    || data.sessionId !== rawSessionId(id) || typeof event.id !== "string" || !Number.isFinite(Date.parse(event.timestamp))
                                    || typeof text !== "string" || !text || credential(text)) continue;
                                origins.set(event.id, { eventId: event.id, creatorSessionId: id, timestamp: event.timestamp, promptHash: promptHash(text) });
                            }
                            if (captureAnswers) answerCandidates.push(...collectRecordedAnswerCandidates(
                                filterDeletedEvents((tail.reset ? [] : saved?.events ?? []).concat(tail.events), id, state.deletion),
                                new Set(tail.events.map(event => event.id)), id,
                            ));
                            if (captureIntentions) intentionCandidates.push(...collectIntentionCandidates(tail.events, new Set(tail.events.map(event => event.id)), id));
                            const incoming = tail.events.map(e => {
                                const compact = retainEvent(e, diagnostics, {
                                    managedWorkIqEventIds, managedErrorServers: errorServers, resultPaths, retrievalResults, usagePayloads, metering:true, sourceSessionId:id, cliOrigin: Boolean(source.origin),
                                    agentCreatedFirstMessage: source.promptCreation?.actor === "agent" && (!firstPromptEventId || e.id === firstPromptEventId),
                                });
                                if (compact && fetchPins.has(e)) Object.assign(compact.data, fetchPins.get(e));
                                return compact;
                            }).flatMap(e => {
                                if (!e) return [];
                                if (credential(e)) {
                                    diagnostics.credentialExclusions++;
                                    return e.type === "user.message"
                                        ? [historyGap(`wire-gap-${hash(e.id)}`, "credential-excluded")] : [];
                                }
                                return [e];
                            });
                            const retained = restoreRetainedInteractionModelMetadata(tail.reset ? [] : saved?.events ?? [], records, id).map(event =>
                                event.type === "user.message" && event.data?.wirePromptAuthorship === undefined
                                    ? { ...event, data: { ...event.data, wirePromptAuthorship: { actor: "unknown", basis: "legacy-missing" } } } : event);
                            const modelEvents = filterDeletedEvents(retained.concat(incoming), id, state.deletion);
                            const meteringEvents = usageMatcherEvents(modelEvents);
                            const unique = new Map();
                            for (const event of retainCompetingPromptStarts(modelEvents)) {
                                const previous = unique.get(event.id);
                                if (previous?.type === "session.usage_record" && event.type === previous.type
                                    && (!sameReceiptData(previous.data, event.data) || previous.timestamp !== event.timestamp)) {
                                    unique.set(event.id, disputedUsageReceipt(previous));
                                    continue;
                                }
                                // A copy kept before WIRE kept the request's effort yields to the same receipt read with it.
                                if (previous?.type === "session.usage_record" && event.type === previous.type && previous.data.effort) continue;
                                if (hasCompletionReference(previous)) {
                                    if (previous.type !== event.type || previous.timestamp !== event.timestamp
                                        || previous.data.toolCallId !== event.data?.toolCallId || previous.data.success !== event.data?.success) {
                                        throw new BoardError("A source event conflicts with a retained completion reference.", 409);
                                    }
                                    continue;
                                }
                                if (previous?.type === "user.message" && event.type === "user.message" && event.data?.wirePromptCapture) {
                                    const conflict = previous.timestamp !== event.timestamp || previous.data?.content !== event.data.content
                                        || previous.data?.wirePromptCapture?.conflict;
                                    unique.set(event.id, { ...event, data: { ...event.data,
                                        ...(conflict ? { wirePromptCapture: { ...event.data.wirePromptCapture, conflict: true } } : {}),
                                        wirePromptAuthorship: promptAuthorship.merge(promptRecord(previous), promptRecord(event)),
                                    } });
                                } else unique.set(event.id, event);
                            }
                            const compactEvents = filterDeletedEvents([...unique.values()], id, state.deletion);
                            const referenceEvents = new Map((projectedSaved ?? []).map(event => [event.id, event]));
                            const events = compactEvents.map(event => hasCompletionReference(event) ? referenceEvents.get(event.id) : event);
                            if (events.some(event => !event)) throw new BoardError("A retained completion reference could not be resolved.", 409);
                            const partialWindow = tail.cursor.droppedBytes > 0 || tail.cursor.malformedLines > 0
                                || tail.cursor.oversizedLines > 0 || diagnostics.contextEvictions > 0 || diagnostics.credentialExclusions > 0
                                || diagnostics.unsupportedPromptContents > 0;
                            const previousModels = new Map(records.filter(r => r.sourceSessionId === id && r.originalModelEvidence?.partial === false
                                && r.responseTiming?.status === "measured").map(r=>[r.scenarioId,r]));
                            // Run facts are kept from the first read after WIRE began keeping them: a prompt read since then has all
                            // its run records in this chat's checkpoint. The chat's main-agent selection carries across reads.
                            const priorRunState = tail.reset ? null : index.sources[id]?.runFactsState ?? null;
                            const incomingIds = new Set(incoming.map(e => e.id));
                            const firstIncoming = incoming.map(e => e.timestamp).filter(t => Number.isFinite(Date.parse(t))).sort()[0] ?? null;
                            const runFactsSince = priorRunState?.since ?? firstIncoming;
                            // Skill loads are kept from the first read after WIRE began keeping them, which can be later than run facts.
                            const skillsSince = priorRunState ? priorRunState.skillsSince ?? firstIncoming : runFactsSince;
                            const readFromStart = (!old || tail.reset) && tail.cursor.droppedBytes === 0;
                            const runFactsOptions = {
                                seen: prompt => incomingIds.has(prompt.id) || Boolean(runFactsSince) && Date.parse(prompt.timestamp) > Date.parse(runFactsSince),
                                seenSkills: prompt => incomingIds.has(prompt.id) || Boolean(skillsSince) && Date.parse(prompt.timestamp) > Date.parse(skillsSince),
                                agentSelection: priorRunState ? priorRunState.agentSelection ?? null : readFromStart ? { none: true } : null,
                                chatSkills: priorRunState ? priorRunState.chatSkills ?? null : readFromStart ? { complete: true, loads: [] } : null,
                            };
                            const workiq = extractScenarios(events, source, since, until, { partialWindow, modelEvents, retainedEvents: true, existingPromptAnchors: promptAnchors(records, id), runFactsOptions });
                            const graph = extractGraphActivities(events, source, { since, until, partialWindow, modelEvents, existingPromptAnchors: promptAnchors(records, id) });
                            records = mergedRecords(records, alignPromptUpdates(records, [...workiq.scenarios, ...graph.scenarios]),
                                old && !tail.reset ? newlyReadLink(source, file, tail.recovery.sourceStamp, retained, tail.events) : undefined);
                            records = withChatSetup(records, id, tail.chatSetup);
                            records = withRunFacts(records, id, workiq.runFacts);
                            runFactsState = { version: 1, since: runFactsSince, skillsSince, agentSelection: workiq.runFacts.agentSelection ?? null,
                                chatSkills: workiq.runFacts.chatSkills ?? null };
                            const completions = new Map(incoming.filter(e => e.type === "tool.execution_complete").map(e => [e.data.toolCallId, e]));
                            const incomingStarts = new Map();
                            for (const start of incoming.filter(event => event.type === "tool.execution_start")) {
                                if (!incomingStarts.has(start.data.toolCallId)) incomingStarts.set(start.data.toolCallId, []);
                                incomingStarts.get(start.data.toolCallId).push(start);
                            }
                            // The app's per-call records are read only with their own approval in source review,
                            // and only while that approval still names this exact file and Copilot account.
                            // Only the app's own token file is read, and only for the app's chats.
                            const usageIndex = !requalifying && sessionOrigin(id) === "app" && config.usageRecords === true && !files.windowsDatabase
                                && records.some(r => r.sourceSessionId === id && r.toolCalls?.length && indexEligible(r)) && await usageRecordsGrantCurrent(config, files)
                                ? (() => { usageRead.add("app"); try { return readUsageIndex(usageIndexFile(files.databaseFile()), id); }
                                    catch (error) { if (error.code !== "usage_index_unreadable") throw error; return { unreadable: error.reason }; } })() : null;
                            const readableIndex = usageIndex?.unreadable ? null : usageIndex;
                            let certifiedIndex;
                            const unfinishedLastEntry = hasUnfinishedLastEntry(tail.cursor);
                            const observedIds = new Set(retained.map(event => event.id));
                            const newReceipts = incoming.filter(e => e.type === "session.usage_record");
                            const byReceipt = Map.groupBy(newReceipts, e => e.id);
                            const byRequest = Map.groupBy(newReceipts, e => e.data.apiCallId);
                            const disputedReceiptIds = new Set();
                            const foreignReceipts = new Set(newReceipts.filter(e => e.data.accounting?.source && e.data.accounting.source !== rawSessionId(id))
                                .map(e => e.data.apiCallId));
                            // Only entries written after a read that had already reached the end of this log show a response still being written.
                            const appended = new Set(old && !tail.reset && (old.backlogBytes ?? 0) === (old.partialBytes ?? 0) ? incoming.map(e => e.id) : []);
                            const finalPart = !tail.cursor.backlogBytes && !tail.cursor.partialBytes && tail.cursor.droppedBytes === 0 && !tail.cursor.malformedLines;
                            // Calls found for a withheld interaction before the last part. They are never published or saved
                            // on the interaction; they only keep its evidence in this chat's checkpoint until the last part.
                            const provisional = new Map();
                            records = records.map(original => {
                                if (original.sourceSessionId !== id) return original;
                                const held = !finalPart && unpublished(original);
                                const record = original;
                                let originalModelEvidence = recordedInteractionModels(modelEvents, record, { partialWindow });
                                const prior = previousModels.get(record.scenarioId);
                                if (prior && originalModelEvidence?.partial && !tail.reset && !partialWindow
                                    && isDeepStrictEqual({...originalModelEvidence,partial:false},prior.originalModelEvidence)
                                    && followsCompletedModelInteraction(prior,retained,incoming)) originalModelEvidence=prior.originalModelEvidence;
                                const recomputeTiming = events.some(event => event.type === "user.message" && event.id === record.userPrompt?.sourceEventId)
                                    && (record.responseTiming?.status !== "measured" || events.some(event => event.id === record.responseTiming.finalEventId));
                                const responseTiming = recomputeTiming ? recordedResponseTiming(events, record.userPrompt) : record.responseTiming;
                                let usageGap, requestEfforts;
                                // A changed window rereads the chat from its start. An interaction prompted before the
                                // window keeps exactly the usage it already had; nothing outside the window is acquired.
                                const promptAt = Date.parse(record.userPrompt?.sourceTimestamp);
                                const outsideWindow = Number.isFinite(promptAt) && promptAt < Date.parse(since);
                                // A skipped region or withheld entry elsewhere in the chat cannot hide this exchange's
                                // calls: retainedUsage refuses any gap from the prompt to the next prompt instead.
                                const foreignClaim = foreignReceipts.size > 0 && record.usageCalls?.some(c =>
                                    c.source !== "copilot-usage-index" && foreignReceipts.has(c.apiCallId));
                                let changedReceipt = false;
                                if (byReceipt.size) for (const c of record.usageCalls ?? []) {
                                    if (c.source === "copilot-usage-index") continue;
                                    if (byReceipt.get(c.receiptId)?.some(e => e.timestamp !== c.at || e.data.apiCallId !== c.apiCallId)) {
                                        changedReceipt = true; disputedReceiptIds.add(c.receiptId);
                                    }
                                    for (const e of byRequest.get(c.apiCallId) ?? []) if (!sameJournalCharge(c, e.data)) {
                                        changedReceipt = true; disputedReceiptIds.add(e.id);
                                    }
                                }
                                const conflict = foreignClaim ? "receipt-source-conflict" : changedReceipt ? "conflicting-receipt" : null;
                                // Reconciliation can still see an older prompt in a newly opened checkpoint.
                                // Check existing counts for disputes, but don't fill a blank outside the approved window,
                                // except a saved interaction WIRE never counted, during the reread that counts it.
                                const agedFill = requalifying && agedUncounted(record);
                                const canMeter = !outsideWindow && promptInWindow(record) || agedFill;
                                let usageCalls = conflict || !canMeter ? null : retainedUsage(meteringEvents, record, false, reason => {
                                    usageGap = reason; return null;
                                }, { matchesReview: old && !tail.reset ? usageReview(record, source, tail.cursor, managedWorkIqEventIds) : undefined,
                                    onEfforts: efforts => { requestEfforts = efforts; } });
                                if (conflict) usageGap = conflict;
                                if (old && !tail.reset && usageCalls && record.usageCalls?.length) {
                                    usageCalls = keepFirstJournalReceipts(usageCalls, record.usageCalls);
                                }
                                // Kept counts still take the answer request from an identical fresh reading of their charges.
                                const answered = !conflict && withAnswer(record.usageCalls, usageCalls);
                                // The original check saw an independent later prompt in both the chat and the
                                // checkpoint. An unrelated append cannot make an older, incomplete projection
                                // a better reading than the independently verified whole exchange.
                                let keepChecked = false, disputedCheck = false;
                                if (checkedLogs.size && record.usageCalls?.length && old && !tail.reset && !conflict) {
                                    const review = checkedLogs.get(recoveredUsageMember(state.pseudonymKey, record));
                                    if (review && review.journalProof === recoveredUsageStamp(state.pseudonymKey,
                                        recoveredUsageSource(discovery.sourceIdentity, config, source, old), record, record.usageCalls)) {
                                        bindPublicationSource(source, file, tail.recovery.sourceStamp, true);
                                        const resumed = (review.journalShutdown || review.journalCompleted) && resumesCheckedChat(retained, incoming, record);
                                        const contested = resumed || revisitsUsage(incoming, record, meteringEvents)
                                            || extendsExchange(meteringEvents, incoming, record, observedIds);
                                        if (!contested) { keepChecked = true; usageCalls = null; }
                                        else if (resumed || !isDeepStrictEqual(usageCharges(usageCalls), usageCharges(record.usageCalls))) {
                                            disputedCheck = true; usageCalls = null; usageGap = "chat-log-exchange-changed";
                                        }
                                    }
                                }
                                if (usageCalls && reviews.has(record.scenarioId)) bindPublicationSource(source, file, tail.recovery.sourceStamp, true);
                                // Journal receipts win. Otherwise the app's own per-call index can establish the
                                // exchange total, including for older journals and steered or partial windows. A total
                                // the journal already verified is never replaced or cleared through the index.
                                const checkIndex = !usageCalls && indexEligible(record) && record.toolCalls?.length;
                                const projected = checkIndex && readableIndex ? indexedUsage(meteringEvents, record, readableIndex, reason => {
                                    if (reason === "index-missing-requests" || reason === "index-call-before-prompt") usageGap = reason;
                                    if (reason === "index-prompt-unbound" && record.usageGap === "index-prompt-changed") usageGap = record.usageGap;
                                    return null;
                                }) : null;
                                // A row the app refiled under another turn is withdrawn, never transferred to the other prompt.
                                certifiedIndex ??= certifiedIndexReceipts(records, id);
                                const rebinds = projected && rebindsCertifiedReceipt(certifiedIndex, record, projected);
                                const indexed = rebinds ? null : projected;
                                if (rebinds) usageGap = "index-calls-changed";
                                if (indexed && !unfinishedLastEntry) { usageCalls = indexed; usageGap = undefined; }
                                else if (indexed) usageGap = "unfinished-chat-entry";
                                else if (checkIndex && usageIndex?.unreadable) usageGap = "index-unreadable";
                                // Keep an indexed total that aged out of the compact context, but never one the
                                // app has since extended or changed.
                                const priorIndexed = !outsideWindow && !usageCalls && record.usageCalls?.[0]?.source === "copilot-usage-index";
                                const indexChange = priorIndexed && readableIndex
                                    && (usageGap === "index-missing-requests" ? usageGap : indexedTurnChange(readableIndex, record));
                                if (indexChange) usageGap = indexChange;
                                const staleIndexed = priorIndexed && (indexChange || extendsExchange(meteringEvents, incoming, record, observedIds));
                                const keepIndexed = priorIndexed && !staleIndexed;
                                // Missing history never clears a verified total, even when an unchanged event is redelivered.
                                // Reading a chat again to count what it missed never changes a total it already has,
                                // unless a recorded charge now contradicts it.
                                // A saved interaction from before the window takes only a total this reread verifies; nothing else about it changes.
                                const changedUsage = agedFill ? Boolean(usageCalls) && !conflict
                                    : !(requalifying && record.usageCalls?.length && !conflict) && !outsideWindow && (usageCalls || staleIndexed || conflict || disputedCheck || record.usageCalls && !keepIndexed && !keepChecked && usageGap !== "history-gap"
                                    && (revisitsUsage(incoming, record, meteringEvents) || !partialWindow && usageGap !== "outside-read-window"));
                                // Writing needs an entry appended to this response's own open turn. Afterwards, while nothing recorded
                                // ends the exchange, the earlier observation stays as "seen"; anything that ends or invalidates it clears it.
                                const { usageProgress: priorProgress, ...current } = record;
                                const progress = canMeter && !(changedUsage ? usageCalls : record.usageCalls)?.length
                                    ? responseProgress(meteringEvents, record, appended) : { open: false, writtenAt: null };
                                const usageProgress = !progress.open ? null : progress.writtenAt ? { state: "writing", at: progress.writtenAt }
                                    : priorProgress && !tail.reset ? { state: "seen", at: priorProgress.at } : null;
                                // The call before the prompt, which the prompt's input is measured from. A chat's first prompt has none.
                                const callBefore = calls => (calls[0]?.source === "copilot-usage-index"
                                    ? indexedPreviousCall(readableIndex, calls, record.userPrompt?.sourceTimestamp)
                                    : journalPreviousCall(meteringEvents, record)) ?? (firstPromptEventId && record.userPrompt?.sourceEventId === firstPromptEventId
                                        ? { input: 0, chatStart: true } : undefined);
                                // A total saved before WIRE kept that call takes it when this read still has it; the total itself doesn't change.
                                const lateBaseline = !changedUsage && record.usageCalls?.length && !record.usageBaseline ? callBefore(record.usageCalls) : undefined;
                                const next = { ...current, usageProgress,
                                    ...(requestEfforts || record.requestEfforts && (changedUsage || conflict || ["invalid-receipt", "conflicting-receipt", "conflicting-link"].includes(usageGap))
                                        ? { requestEfforts } : {}),
                                    ...(changedUsage ? { usageCalls, usageGap: usageGap ?? null,
                                        // Kept with the count it belongs to.
                                        usageBaseline: !usageCalls ? undefined : callBefore(usageCalls),
                                        // A withdrawn indexed total keeps the app turns it was certified with, so no later projection moves them.
                                        indexBindings: usageCalls ? undefined : keptIndexBindings(record) }
                                        : answered ? { usageCalls: answered }
                                        : !record.usageCalls && recomputeTiming && usageGap ? { usageGap }
                                        : record.usageGap === "not-counted-since-read" ? { usageGap: !record.usageCalls?.length && usageGap || null } : {}),
                                    ...(lateBaseline ? { usageBaseline: lateBaseline } : {}),
                                    ...(originalModelEvidence ? { originalModelEvidence } : {}),
                                    ...(recomputeTiming ? { responseTiming } : {}),
                                    toolCalls: (record.toolCalls ?? []).map(call => completions.has(call.toolCallId) && call.tool?.startsWith("workiq-")
                                        && !tail.reset && (incomingStarts.get(call.toolCallId) ?? [])
                                            .every(start => start.id === call.startEventId && start.timestamp === call.startedAt
                                                && isDeepStrictEqual(start.data.arguments, call.requestArgs)
                                                && (start.data.parentToolCallId ?? null) === call.parentToolCallId
                                                && (start.data.turnId ?? null) === call.turnId)
                                        ? completionUpdate(call, completeWorkIqCall(call, completions.get(call.toolCallId), undefined, true, true), "toolCallId") : call),
                                    ...(record.graphActivities ? { graphActivities: record.graphActivities.map(activity => completions.has(activity.toolCallId)
                                        ? completionUpdate(activity, completeGraphActivity(activity, completions.get(activity.toolCallId),
                                            record.graphActivities.filter(a => a.toolCallId === activity.toolCallId && a.evidenceLevel !== "code-reference").length), "activityId")
                                        : activity) } : {}),
                                };
                                if (!held) return finalPart && unpublished(original) && !next.usageCalls?.length && !next.usageGap && usageGap
                                    ? { ...next, usageGap } : next;
                                if (next.usageCalls?.length) provisional.set(original.scenarioId, next.usageCalls);
                                const { usageCalls: _heldCalls, usageGap: _heldGap, usageBaseline: _heldBaseline, ...withheld } = next;
                                return { ...withheld, ...(Object.hasOwn(original, "usageCalls") ? { usageCalls: original.usageCalls } : {}),
                                    ...(Object.hasOwn(original, "usageBaseline") ? { usageBaseline: original.usageBaseline } : {}),
                                    ...(Object.hasOwn(original, "usageGap") ? { usageGap: original.usageGap } : {}) };
                            });
                            if (cliEntries) {
                                for (const end of tail.recovery.cliResults) {
                                    const callId = end.event.data.toolCallId;
                                    const local = records.filter(r => r.sourceSessionId === id);
                                    const owners = local.flatMap(record => (record.toolCalls ?? []).filter(c => c.toolCallId === callId).map(call => ({ record, call })));
                                    if (owners.length !== 1 || !isIncompleteWorkIqCall(owners[0].call)
                                        || !old && state.evidence.some(r => r.sourceSessionId === id && r.toolCalls?.some(c => c.toolCallId === callId))
                                        || local.some(r => r.toolCalls?.some(c => c.completionEventId === end.event.id))
                                        || retained.some(e => e.id === end.event.id || e.data?.toolCallId === callId
                                            && (e.type === "tool.execution_complete" || e.type === "tool.execution_start" && e.id !== owners[0].call.startEventId))) continue;
                                    const { record, call } = owners[0];
                                    const next = freshCliCallResult({ source, record, call, end, since, until, deletion: state.deletion, context: modelEvents,
                                        entries: cliEntries });
                                    if (next) {
                                        await pinCliWorkspace(source, file);
                                        records = records.map(r => r === record ? { ...r, toolCalls: r.toolCalls.map(c => c === call ? next : c) } : r);
                                    }
                                }
                            }
                            const completionEntries = [...tail.recovery.projected, ...tail.recovery.failedProjected ?? []];
                            if (completionEntries.length && !tail.reset) {
                                const recovered = recoverSameReadCompletions({ sourceSessionId: id,
                                    sourceIdentity: tail.recovery.sourceIdentity, since: SAVED_CALL_SINCE, until,
                                    readStart: tail.recovery.readStart, readEnd: tail.recovery.readEnd,
                                    original: tail.recovery.original, projected: completionEntries,
                                    records, deletion: state.deletion, collectToolTokens: true, managedStartIds: managedWorkIqEventIds });
                                if (recovered.dispositions.some(result => result.status === "recovered")) {
                                    records = recovered.records;
                                    bindPublicationSource(source, file, tail.recovery.sourceStamp);
                                }
                                for (const disposition of recovered.dispositions.filter(value => value.reason === "ambiguous-or-missing-match")) {
                                    const completion = completionEntries.find(entry => entry.offset === disposition.offset);
                                    const observed = [...tail.recovery.original, ...completionEntries];
                                    if (tail.recovery.original.some(entry => entry.event.type === "tool.execution_start"
                                        && entry.event.data.toolCallId === completion.event.data.toolCallId)) continue;
                                    if (observed.filter(entry => entry.event.type === "tool.execution_complete"
                                        && entry.event.data.toolCallId === completion.event.data.toolCallId).length !== 1
                                        || observed.filter(entry => entry.event.id === completion.event.id).length !== 1) continue;
                                    const targets = records.filter(record => record.sourceSessionId === id).flatMap(record => record.toolCalls ?? [])
                                        .filter(call => call.toolCallId === completion.event.data.toolCallId);
                                    const startTime = Date.parse(targets[0]?.startedAt), endTime = Date.parse(completion.event.timestamp);
                                    if (targets.length !== 1 || !isIncompleteWorkIqCall(targets[0])
                                        || !Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime
                                        || startTime < Date.parse(SAVED_CALL_SINCE) || endTime > Date.parse(until)) continue;
                                    if (bytes + TAIL_LIMITS.chunkBytes > cycleLimit) {
                                        completionDeferred = true;
                                        tail.cursor = completion.cursorBefore;
                                        break;
                                    }
                                    if (access) await access.assertCollectionLease(acquisition);
                                    assertAcquisitionCurrent();
                                    const fresh = await readCompletionLookbehind(file, id, completion, tail.recovery, cycleLimit - bytes, undefined, lookbehind);
                                    bytes += fresh.bytesRead;
                                    // The start lies behind large entries and this cycle had no room to read back that far. Retry from
                                    // this completion in a later cycle rather than pass it unmatched; a chat read first in its cycle
                                    // already had the whole budget, so it isn't deferred again.
                                    if (fresh.reason === "lookbehind-budget" && sourceStartBytes > 0 && index.sources[id]?.lookbehindDeferredAt !== completion.offset) {
                                        lookbehindDeferredAt = completion.offset;
                                        completionDeferred = true;
                                        tail.cursor = completion.cursorBefore;
                                        break;
                                    }
                                    if (!fresh.recovery) {
                                        diagnostics.completionSpanLimits = (diagnostics.completionSpanLimits ?? 0) + 1;
                                        continue;
                                    }
                                    const freshProjected = [...fresh.recovery.projected, ...fresh.recovery.failedProjected ?? []];
                                    const freshEvents = [...fresh.recovery.original, ...freshProjected].map(entry => entry.event);
                                    const eventIds = new Set(freshEvents.map(event => event.id));
                                    const invocationIds = new Set(freshEvents.filter(event => event.type === "hook.start" || event.type === "hook.end")
                                        .map(event => event.data.hookInvocationId));
                                    const outside = observed.filter(entry => entry.offset < fresh.recovery.readStart
                                        || entry.endOffset > fresh.recovery.readEnd);
                                    if (outside.some(({ event }) => eventIds.has(event.id)
                                        || (event.type === "hook.start" || event.type === "hook.end") && invocationIds.has(event.data.hookInvocationId)
                                        || (event.type === "tool.execution_start" || event.type === "tool.execution_complete")
                                            && event.data.toolCallId === completion.event.data.toolCallId)) continue;
                                    const qualified = recoverSameReadCompletions({ sourceSessionId: id, since: SAVED_CALL_SINCE, until,
                                        ...fresh.recovery, projected: freshProjected, records, deletion: state.deletion, collectToolTokens: true, managedStartIds: managedWorkIqEventIds,
                                        completionOffsets: new Set([completion.offset]) });
                                    records = qualified.records;
                                    bindPublicationSource(source, file, fresh.recovery.sourceStamp);
                                }
                            }
                            if (old && !tail.reset) {
                                const checked = withdrawDisputedToolCharges(records, id, retained, tail.recovery, state.deletion, provedToolDisputes);
                                if (checked !== records) bindPublicationSource(source, file, tail.recovery.sourceStamp, true);
                                records = checked;
                            }
                            records = filterDeletedRecords(records, state.deletion);
                            if (beforeRead) records = records.flatMap(r => r.sourceSessionId !== id ? [r] : !beforeRead.has(r.scenarioId) ? []
                                : [agedUncounted(beforeRead.get(r.scenarioId)) ? { ...beforeRead.get(r.scenarioId), ...(r.usageCalls?.length ? { usageCalls: r.usageCalls } : {}),
                                    usageGap: r.usageGap ?? null, ...(r.usageBaseline ? { usageBaseline: r.usageBaseline } : {}) } : beforeRead.get(r.scenarioId)]);
                            // The earlier receipt may survive only on the saved interaction. Keep the same
                            // invalid-count marker as for collisions found inside the journal checkpoint.
                            const checkpointEvents = disputedReceiptIds.size ? compactEvents.map(e => e.type === "session.usage_record" && disputedReceiptIds.has(e.id)
                                ? disputedUsageReceipt(e) : e) : compactEvents;
                            const owners = provisional.size ? records.map(r => r.sourceSessionId === id && provisional.has(r.scenarioId)
                                ? { ...r, usageCalls: provisional.get(r.scenarioId) } : r) : records;
                            const nextCheckpoint = { schemaVersion: 1, cursor: tail.cursor,
                                // While a reread counts a saved interaction from before the window, its receipts stay between parts.
                                events: continuingUsageContext(withoutUsageBefore(checkpointEvents, owners, id,
                                    requalifying && owners.some(r => r.sourceSessionId === id && agedUncounted(r)) ? SAVED_CALL_SINCE : since), owners, id, diagnostics, new Set(provisional.keys())), diagnostics };
                            pending.push([checkpointPath, saved?.schemaVersion === 2 ? referencedCheckpoint(nextCheckpoint, index, id) : nextCheckpoint]);
                        } else if (!saved || tail.cursor.offset !== old.offset || tail.reset) {
                            const nextCheckpoint = { schemaVersion: 1, cursor: tail.cursor, events: tail.reset ? [] : saved?.events ?? [], diagnostics };
                            pending.push([checkpointPath, saved?.schemaVersion === 2 ? referencedCheckpoint(nextCheckpoint, index, id) : nextCheckpoint]);
                        }
                        // Why large entries in an app chat couldn't supply a result, for its cards. Counts only, for entries
                        // this read consumed; a deferred completion is counted when it is read again. largeCountsSince is the
                        // offset where counting began: large entries before it were read by a WIRE that kept no counts, or
                        // counted them under another entry limit (largeEntryLimit).
                        if (sessionOrigin(id) === "app" && (!old || tail.reset || tail.cursor.offset !== old.offset)) {
                            const counted = entry => Number.isSafeInteger(entry.offset) && entry.offset < tail.cursor.offset;
                            if (!old || tail.reset || !Number.isSafeInteger(diagnostics.largeCountsSince)
                                || diagnostics.largeEntryLimit !== LARGE_LINE_LIMITS.entryBytes) {
                                for (const key of ["largeEntriesRead", "largeOverLimit", "largeUnknownFields", "largeUnmatched"]) delete diagnostics[key];
                                diagnostics.largeCountsSince = !old || tail.reset ? 0 : old.offset;
                                diagnostics.largeEntryLimit = LARGE_LINE_LIMITS.entryBytes;
                            }
                            const add = (key, n) => { if (n > 0) diagnostics[key] = (diagnostics[key] ?? 0) + n; };
                            const unread = (tail.recovery?.unreadLarge ?? []).filter(counted);
                            add("largeEntriesRead", tail.cursor.oversizedLines - (tail.reset || !old ? 0 : old.oversizedLines ?? 0));
                            add("largeOverLimit", unread.filter(entry => entry.reason === "entry-limit").length);
                            add("largeUnknownFields", unread.filter(entry => (entry.reason === "unsupported-fields" || entry.reason === "unsupported-hook" && entry.fields?.length)
                                && ["tool.execution_complete", "hook.start"].includes(entry.type)).length);
                            const open = new Set(records.filter(record => record.sourceSessionId === id)
                                .flatMap(record => (record.toolCalls ?? []).filter(isIncompleteWorkIqCall).map(call => call.toolCallId)));
                            add("largeUnmatched", [...tail.recovery?.projected ?? [], ...tail.recovery?.failedProjected ?? []]
                                .filter(entry => entry.sha256 && counted(entry) && open.has(entry.event.data?.toolCallId)).length);
                        }
                        if (!tail.events.length) records = quietResponses(records, id);
                        // A read that began at byte 0 under the current counting rules qualifies the chat once it reaches the
                        // end with nothing dropped or invalid. Until then it stays pending. If the log changes during a reread
                        // of an idle chat, the reread is abandoned: the ordinary rules apply, and the chat can qualify again
                        // once it is idle. The pending marker names no interaction, receipt or request.
                        const qualifying = !old || tail.reset ? { version: USAGE_QUALIFICATION_VERSION, ...(requalify ? { stamp } : {}), ...(requalify && agedOnly ? { agedOnly } : {}) }
                            : pendingQualification && (pendingQualification.stamp === stamp ? { version: USAGE_QUALIFICATION_VERSION, stamp, ...(agedOnly ? { agedOnly } : {}) }
                                : pendingQualification.stamp ? null : { version: USAGE_QUALIFICATION_VERSION });
                        const covered = Boolean(qualifying) && tail.cursor.droppedBytes === 0 && !tail.cursor.malformedLines;
                        const complete = covered && !tail.cursor.backlogBytes && !tail.cursor.partialBytes;
                        const usageQualification = complete
                            ? { usageQualification: USAGE_QUALIFICATION_VERSION }
                            : { ...(sourceState?.usageQualification ? { usageQualification: sourceState.usageQualification } : {}),
                                ...(covered ? { usageQualifying: qualifying } : {}) };
                        // Only the reread that counts saved interactions from before the window qualifies the chat for them.
                        const savedUsageQualification = complete && requalifying ? SAVED_USAGE_QUALIFICATION_VERSION : sourceState?.savedUsageQualification;
                        // A whole read under the current reader, or no Work IQ call left without a result, needs no recheck.
                        const completionQualification = complete || !records.some(openSaved) ? COMPLETION_QUALIFICATION_VERSION
                            : sourceState?.completionQualification;
                        index.sources[id] = { scanned: true, logBytes: info.size, fileStamp: stamp, cursor: tail.cursor, diagnostics,
                            ...(index.sources[id]?.backfill ? { backfill: index.sources[id].backfill } : {}),
                            ...(index.sources[id]?.usageBaselineRead ? { usageBaselineRead: index.sources[id].usageBaselineRead } : {}),
                            ...(index.sources[id]?.copilotFactsRead && !tail.reset ? { copilotFactsRead: index.sources[id].copilotFactsRead } : {}),
                            chatSetup: { ...tail.chatSetup, startupEventId: tail.startupEventId },
                            ...(runFactsState ? { runFactsState } : index.sources[id]?.runFactsState && !tail.reset ? { runFactsState: index.sources[id].runFactsState } : {}),
                            ...usageQualification,
                            ...(completionQualification ? { completionQualification } : {}),
                            ...(savedUsageQualification ? { savedUsageQualification } : {}),
                            promptStartObserved: tail.firstPromptBoundary ? Boolean(firstPromptEventId
                                || tail.firstPromptBoundary.prefix?.offset === tail.cursor.offset) : promptStartObserved, firstPromptEventId,
                            ...(tail.firstPromptBoundary?.prefix ? { firstPromptPrefix: tail.firstPromptBoundary.prefix } : {}),
                            promptQualification: tail.reset || index.sources[id]?.error ? undefined : index.sources[id]?.promptQualification,
                            promptEventQualification: tail.reset || index.sources[id]?.error ? undefined : index.sources[id]?.promptEventQualification,
                            error: completionDeferred ? "The read budget was used before the original completion chain could be verified. Collection will retry from that completion." : null,
                            errorCode: completionDeferred ? "COMPLETION_READ_DEFERRED" : null, lastCheckedAt: until, lastAttemptAt: until,
                            ...(lookbehindDeferredAt !== null ? { lookbehindDeferredAt } : {}) };
                    } catch (error) {
                        if (["COLLECTION_SOURCE_CHANGED", "collection_acquisition_superseded", "wire_access_revoked"].includes(error.code)) throw error;
                        bytes += error.bytesRead ?? 0;
                        index.sources[id] = { ...index.sources[id], error: error instanceof BoardError ? error.message : `Source unavailable (${error.code ?? "READ_FAILED"}). Prior evidence retained.`, errorCode: error.code ?? "SOURCE_READ_FAILED", lastAttemptAt: until,
                            ...(wideFrom === null ? {} : { wideReadRefusedAt: wideFrom }) };
                    }
                    checked++;
                }
                // Only already-consumed, approved events participate. Never reopen a parent's history here.
                const originLimit = 2000;
                index.promptOrigins = [...origins.values()].slice(-originLimit);
                index.metrics.promptOriginEvictions = (index.metrics.promptOriginEvictions ?? 0) + Math.max(0, origins.size - originLimit);
                const sources = new Map(eligible.map(source => [source.sessionId, source]));
                records = records.map(record => {
                    const source = sources.get(record.sourceSessionId), prompt = record.userPrompt;
                    const creator = source?.promptCreation?.creatorSessionId;
                    if (!creator || !prompt?.text || prompt.sourceEventId !== index.sources[record.sourceSessionId]?.firstPromptEventId) return record;
                    const matchingCreators = eligible.filter(candidate => candidate.sessionId === creator || candidate.appId === creator || candidate.workspaceIds.includes(creator));
                    if (matchingCreators.length !== 1) return record;
                    const match = index.promptOrigins.some(origin => origin.creatorSessionId === matchingCreators[0].sessionId
                        && origin.timestamp <= prompt.sourceTimestamp && origin.promptHash === promptHash(prompt.text));
                    return match ? { ...record, userPrompt: { ...prompt, authorship: promptAuthorship.correlateKickoff(prompt) } } : record;
                });
                // A chat's first prompt, read from the chat's start, has no model call before it. A total saved before WIRE kept
                // the call before each prompt learns that here; nothing is read and the total itself doesn't change.
                records = records.map(record => {
                    const chat = index.sources[record.sourceSessionId];
                    return record.usageCalls?.length && !record.usageBaseline && chat?.promptStartObserved === true && !chat.error
                        && chat.firstPromptEventId && record.userPrompt?.sourceEventId === chat.firstPromptEventId
                        ? { ...record, usageBaseline: { input: 0, chatStart: true } } : record;
                });
                // Recover only author metadata for exact retained messages, within the existing
                // source and cycle bounds. A prompt WIRE already retained is rechecked even after it leaves the
                // collection window: the read is limited to that prompt's own chat and changes only its sender.
                // An omitted field in a stripped checkpoint is not a user source.
                const qualifiedSources = new Set();
                for (const source of eligible) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    if (qualifiedSources.size >= 2 || bytes + TAIL_LIMITS.chunkBytes + 131328 > TAIL_LIMITS.cycleBytes) break;
                    // Every saved prompt without a sender is rechecked against its original under the current rule,
                    // including a follow-up copy whose message never started a group of its own.
                    const rechecks = prompt => typeof prompt?.sourceEventId === "string" && prompt.sourceEventId
                        && typeof prompt.text === "string" && prompt.sourceTimestamp <= until
                        && (prompt.authorshipVersion ?? 0) < promptAuthorship.version
                        && promptAuthorship.read(prompt).actor === "unknown" && prompt.capture?.conflict !== true;
                    const candidates = [...new Map(records.filter(record => record.sourceSessionId === source.sessionId)
                        .flatMap(record => [record.userPrompt, ...(record.followUpPrompts ?? [])]).filter(rechecks)
                        .map(prompt => [prompt.sourceEventId, prompt])).values()];
                    if (!candidates.length) continue;
                    const sourceCheckpoint = index.sources[source.sessionId];
                    const identity = sourceCheckpoint?.error ? null : sourceCheckpoint?.cursor?.identity ?? null;
                    const targetKeys = candidates.map(prompt => hash(JSON.stringify([
                        prompt.sourceEventId, prompt.sourceTimestamp, promptHash(prompt.text),
                    ]))).sort();
                    const prior = sourceCheckpoint?.promptEventQualification;
                    const priorTargets = new Set(prior?.targetKeys ?? []);
                    const reusable = prior?.lookupVersion === PROMPT_LOOKUP_VERSION && prior?.classifierVersion === promptAuthorship.version && prior?.identity === identity
                        && targetKeys.every(key => priorTargets.has(key));
                    if (reusable && prior.status !== "pending") continue;
                    const result = await qualifyRetainedPromptEvents(config, source, candidates.map(prompt => ({ userPrompt: prompt })),
                        reusable ? prior : undefined, TAIL_LIMITS.cycleBytes - bytes);
                    bytes += result.bytesRead; qualifiedSources.add(source.sessionId);
                    index.sources[source.sessionId] = { ...sourceCheckpoint,
                        ...(result.checkpoint?.firstPromptEventId ? { firstPromptEventId: result.checkpoint.firstPromptEventId, promptStartObserved: true } : {}),
                        promptEventQualification: { ...result.checkpoint, lookupVersion: PROMPT_LOOKUP_VERSION, classifierVersion: promptAuthorship.version, identity,
                            targetKeys: reusable ? prior.targetKeys : targetKeys } };
                    const updates = new Map(result.updates.map(update => [update.eventId, update.authorship]));
                    const checked = new Map(candidates.map(prompt => [prompt.sourceEventId, prompt]));
                    // The original read under the current rule decides; an older rule's unclear copy can't outvote it.
                    // Only copies of the exact message that was checked take the result.
                    const recheck = prompt => updates.has(prompt?.sourceEventId) && rechecks(prompt)
                        && prompt.sourceTimestamp === checked.get(prompt.sourceEventId).sourceTimestamp
                        && prompt.text === checked.get(prompt.sourceEventId).text
                        ? { ...prompt, authorshipVersion: promptAuthorship.version,
                            authorship: promptAuthorship.read({ authorship: updates.get(prompt.sourceEventId) }) } : prompt;
                    records = records.map(record => {
                        if (record.sourceSessionId !== source.sessionId) return record;
                        const userPrompt = recheck(record.userPrompt), followUpPrompts = record.followUpPrompts?.map(recheck);
                        return userPrompt === record.userPrompt && (followUpPrompts ?? []).every((prompt, i) => prompt === record.followUpPrompts[i])
                            ? record : { ...record, userPrompt, ...(followUpPrompts ? { followUpPrompts } : {}) };
                    });
                }
                // Groups emptied by a proven move are retired at publication too, which otherwise merges onto stored evidence.
                const retiredScenarioIds = new Set();
                // A saved token count is judged on the stored records: this cycle's copy can have withdrawn it for display
                // (for example after new activity), but the stored group and its count must never be folded or retired.
                const storedCounts = new Set((state.evidence ?? []).filter(record => record.usageCalls?.length).map(record => record.scenarioId));
                for (const source of eligible) {
                    const merged = mergeSamePromptGroups(records, source.sessionId, storedCounts);
                    if (!merged.retired.size) continue;
                    merged.retired.forEach(id => retiredScenarioIds.add(id));
                    records = merged.records;
                }
                // Calls saved without a proven originating prompt, or under skill instructions an older rule saved as the prompt,
                // move to the prompt Copilot's own records name. The chat's original history is read from its start in bounded pages
                // across cycles, with no collection window. Between cycles only link IDs and the read position are kept, never text,
                // and they are removed once the chat has nothing left to move or stops being an eligible source.
                // Saved call facts and frozen reports are unchanged.
                // What earlier checks for missing results found stays only for calls still open in eligible chats.
                await pruneHistoryChecks(dir, records, new Set(eligible.map(source => source.sessionId)));
                const relinkDir = path.join(root, "call-relink");
                const relinking = new Set(eligible.filter(source => relinkTargets(records, source.sessionId, storedCounts).length).map(source => `${hash(source.sessionId)}.json`));
                for (const name of await readdir(relinkDir).catch(error => error.code === "ENOENT" ? [] : Promise.reject(error))) {
                    if (!relinking.has(name)) await rm(path.join(relinkDir, name), { force: true });
                }
                for (const source of eligible) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    const targets = relinkTargets(records, source.sessionId, storedCounts);
                    if (!targets.length) continue;
                    const sourceCheckpoint = index.sources[source.sessionId];
                    const identity = sourceCheckpoint?.error ? null : sourceCheckpoint?.cursor?.identity ?? null;
                    const prior = sourceCheckpoint?.callRelink;
                    if (prior?.version === CALL_RELINK_VERSION && prior.status !== "pending" && prior.identity === identity
                        && isDeepStrictEqual(prior.targetKeys, relinkTargetKeys(targets))) continue;
                    const overhead = 65536 + 256;
                    if (bytes + TAIL_LIMITS.chunkBytes + overhead > TAIL_LIMITS.cycleBytes) break;
                    const file = files.historyFile(source.sessionId), pagesFile = path.join(relinkDir, `${hash(source.sessionId)}.json`);
                    const saved = await readJson(pagesFile), resumed = saved?.version === CALL_RELINK_VERSION && saved.sessionId === source.sessionId;
                    let cursor = resumed ? saved.cursor : undefined, pages = resumed ? saved.pages : [], skeleton = resumed ? saved.events : [];
                    let read = resumed && saved.read === true, status = "pending", reason;
                    const firstPromptEventId = sourceCheckpoint?.firstPromptEventId ?? undefined;
                    const retainFor = managedWorkIqEventIds => e => {
                        const compact = retainEvent(e, { credentialExclusions: 0, contextEvictions: 0 }, { managedWorkIqEventIds, metering: true,
                            sourceSessionId: source.sessionId, cliOrigin: Boolean(source.origin),
                            agentCreatedFirstMessage: source.promptCreation?.actor === "agent" && (!firstPromptEventId || e.id === firstPromptEventId) });
                        return !compact || !credential(compact) ? compact : compact.type === "user.message" ? historyGap(`wire-gap-${hash(compact.id)}`, "credential-excluded") : null;
                    };
                    try {
                        while (!read && bytes + TAIL_LIMITS.chunkBytes + overhead <= TAIL_LIMITS.cycleBytes) {
                            const tail = await readTail(file, source.sessionId, cursor, TAIL_LIMITS.chunkBytes, { startAtBeginning: true });
                            bytes += tail.bytesRead + overhead;
                            // A replaced or truncated history starts the read over; nothing from the old copy is kept.
                            if (tail.reset) { pages = []; skeleton = []; }
                            pages.push(tail.reset ? null : cursor ?? null);
                            cursor = tail.cursor;
                            const retain = retainFor(await managedEventIds(source, tail.events));
                            skeleton.push(...tail.events.flatMap(e => relinkSkeleton(retain(e), pages.length - 1) ?? []));
                            if (cursor.backlogBytes <= cursor.partialBytes) read = true;
                        }
                        if (read) {
                            const extract = events => extractScenarios([...new Map(filterDeletedEvents(retainCompetingPromptStarts(events), source.sessionId, state.deletion)
                                .map(event => [event.id, event])).values()], source, "1970-01-01T00:00:00.000Z", until,
                                { firstPromptEventId, retainedEvents: true, existingPromptAnchors: anchors }).scenarios;
                            const anchors = promptAnchors(records, source.sessionId);
                            for (const id of relinkReleasedAnchors(targets)) anchors.delete(id);
                            let proofs = relinkProofs(targets, extract(skeleton));
                            // A prompt with no saved interaction needs its text: read only its own page again, in memory.
                            const wanted = relinkPromptsToRead(records, source.sessionId, proofs);
                            const wantedPages = [...new Set(skeleton.filter(e => e.type === "user.message" && wanted.has(e.id)).map(e => e.data.wireRelinkPage))];
                            if (bytes + wantedPages.length * (TAIL_LIMITS.chunkBytes + overhead) <= TAIL_LIMITS.cycleBytes) {
                                const restored = new Map();
                                for (const page of wantedPages) {
                                    const tail = await readTail(file, source.sessionId, pages[page] ?? undefined, TAIL_LIMITS.chunkBytes, { startAtBeginning: true });
                                    bytes += tail.bytesRead + overhead;
                                    if (tail.reset) continue;
                                    const retain = retainFor(await managedEventIds(source, tail.events));
                                    for (const e of tail.events) if (wanted.has(e.id)) {
                                        const kept = retain(e);
                                        if (kept?.type === "user.message" && kept.timestamp === skeleton.find(s => s.id === e.id)?.timestamp) restored.set(e.id, kept);
                                    }
                                }
                                if (restored.size) proofs = relinkProofs(targets, extract(skeleton.map(e => restored.get(e.id) ?? e)));
                                const relinked = applyCallRelinks(records, source.sessionId, proofs, storedCounts);
                                for (const record of records) if (!relinked.records.some(next => next.scenarioId === record.scenarioId)) retiredScenarioIds.add(record.scenarioId);
                                records = filterDeletedRecords(relinked.records, state.deletion);
                                status = "complete";
                            }
                        }
                    } catch (error) {
                        if (!["ENOENT", "EACCES", "EPERM", "HISTORY_STARTUP_INVALID", "HISTORY_IDENTITY_UNSUPPORTED"].includes(error.code)) throw error;
                        bytes += error.bytesRead ?? 0; status = "unavailable"; reason = "original-history-unavailable";
                    }
                    if (status === "pending") {
                        await mkdir(relinkDir, { recursive: true });
                        await atomicJson(pagesFile, { version: CALL_RELINK_VERSION, sessionId: source.sessionId, read, cursor, pages, events: skeleton });
                    } else await rm(pagesFile, { force: true });
                    index.sources[source.sessionId] = { ...index.sources[source.sessionId], callRelink: { version: CALL_RELINK_VERSION, status,
                        identity, ...(reason ? { reason } : {}), targetKeys: relinkTargetKeys(relinkTargets(records, source.sessionId, storedCounts)) } };
                }
                // A token count saved before WIRE kept the model call before its prompt takes that call from what Copilot still holds:
                // the app's own token records for a count made from them, otherwise the chat's log, read from its start in bounded
                // pages across cycles. Between cycles only the read position and the last main-chat call's input and time are kept.
                // The count itself never changes. A prompt whose call before it Copilot no longer holds stays without one.
                for (const source of eligible) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    const id = source.sessionId, sourceCheckpoint = index.sources[id];
                    const pending = () => records.filter(r => r.sourceSessionId === id && r.usageCalls?.length && !r.usageBaseline
                        && typeof r.userPrompt?.sourceEventId === "string" && Number.isFinite(Date.parse(r.userPrompt.sourceTimestamp)));
                    const keys = () => [...new Set(pending().map(r => r.userPrompt.sourceEventId))].sort();
                    if (!pending().length) {
                        if (sourceCheckpoint?.usageBaselineRead) { const { usageBaselineRead: _done, ...kept } = sourceCheckpoint; index.sources[id] = kept; }
                        continue;
                    }
                    const identity = sourceCheckpoint?.error ? null : sourceCheckpoint?.cursor?.identity ?? null;
                    const prior = sourceCheckpoint?.usageBaselineRead;
                    if (!identity || prior?.version === USAGE_BASELINE_VERSION && prior.status !== "pending" && prior.identity === identity
                        && isDeepStrictEqual(prior.targetKeys, keys())) continue;
                    const found = new Map(), apply = () => {
                        if (found.size) records = records.map(r => r.sourceSessionId === id && r.usageCalls?.length && !r.usageBaseline
                            && found.has(r.userPrompt?.sourceEventId) ? { ...r, usageBaseline: found.get(r.userPrompt.sourceEventId) } : r);
                    };
                    const indexedTargets = pending().filter(r => r.usageCalls[0]?.source === "copilot-usage-index");
                    if (indexedTargets.length && sessionOrigin(id) === "app" && config.usageRecords === true && !files.windowsDatabase
                        && await usageRecordsGrantCurrent(config, files)) {
                        usageRead.add("app");
                        let usageIndex = null;
                        try { usageIndex = readUsageIndex(usageIndexFile(files.databaseFile()), id); }
                        catch (error) { if (error.code !== "usage_index_unreadable") throw error; }
                        for (const r of indexedTargets) {
                            const before = usageIndex && indexedPreviousCall(usageIndex, r.usageCalls, r.userPrompt.sourceTimestamp);
                            if (before) found.set(r.userPrompt.sourceEventId, before);
                        }
                        apply();
                    }
                    const wanted = new Map(pending().filter(r => r.usageCalls[0]?.source !== "copilot-usage-index")
                        .map(r => [r.userPrompt.sourceEventId, Date.parse(r.userPrompt.sourceTimestamp)]));
                    const resumed = prior?.version === USAGE_BASELINE_VERSION && prior.status === "pending" && prior.identity === identity
                        && isDeepStrictEqual(prior.targetKeys, keys());
                    let cursor = resumed ? prior.cursor : undefined, reading = resumed ? prior.reading : undefined, status = "pending";
                    const overhead = 65536 + 256;
                    if (!wanted.size) status = "complete";
                    else try {
                        while (status === "pending" && bytes + TAIL_LIMITS.chunkBytes + overhead <= TAIL_LIMITS.cycleBytes) {
                            const tail = await readTail(files.historyFile(id), id, cursor, TAIL_LIMITS.chunkBytes, { startAtBeginning: true });
                            bytes += tail.bytesRead + overhead;
                            if (tail.cursor.identity !== identity) { status = "unavailable"; break; }
                            if (tail.reset) reading = undefined;
                            cursor = tail.cursor;
                            for (const e of tail.events) {
                                if (e.type === "user.message" && !e.agentId && wanted.get(e.id) === Date.parse(e.timestamp)) {
                                    const before = previousCallAt(reading ?? { last: "start", open: 0 });
                                    if (before) found.set(e.id, before);
                                }
                                reading = previousCallReading(reading, e);
                            }
                            if (cursor.backlogBytes <= cursor.partialBytes) status = "complete";
                        }
                    } catch (error) {
                        if (!["ENOENT", "EACCES", "EPERM", "HISTORY_STARTUP_INVALID", "HISTORY_IDENTITY_UNSUPPORTED"].includes(error.code)) throw error;
                        bytes += error.bytesRead ?? 0; status = "unavailable";
                    }
                    apply();
                    const { usageBaselineRead: _previous, ...row } = index.sources[id];
                    index.sources[id] = !keys().length ? row : { ...row, usageBaselineRead: status === "pending"
                        ? { version: USAGE_BASELINE_VERSION, status, identity, cursor, reading, targetKeys: keys() }
                        : { version: USAGE_BASELINE_VERSION, status, identity, targetKeys: keys() } };
                    if (status === "pending") break;
                }
                // A failed Work IQ call an older decoder saved without a readable reason, without Work IQ's request ID, or without the
                // statuses and codes of an error the privacy screen withheld, takes them from
                // its own completion, read again under the current decoder (FAILURE_REASON_READ_VERSION). The chat is read from its start
                // in bounded pages across cycles, with no size limit. Between cycles only the read position and the identifying fields of
                // starts already matched (ID, time, tool, server, turn) are kept, never arguments or error text. Only those calls' error
                // fields change. The chat's checkpoint keeps each call's outcome: those restored, and those whose completion gave nothing more.
                for (const source of eligible) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    const id = source.sessionId, sourceCheckpoint = index.sources[id];
                    const targets = () => new Map(records.filter(r => r.sourceSessionId === id)
                        .flatMap(r => (r.toolCalls ?? []).filter(needsFailureReread)).map(call => [call.toolCallId, call]));
                    // A call's key says what it still needs, so a call saved again without its reason is read again.
                    const keys = () => [...targets().values()].map(failureRereadKey).sort();
                    if (!targets().size) {
                        // A finished restoration keeps its record of which calls it restored.
                        if (sourceCheckpoint?.failureReasonRead && !sourceCheckpoint.failureReasonRead.restored?.length) {
                            const { failureReasonRead: _done, ...kept } = sourceCheckpoint; index.sources[id] = kept;
                        }
                        continue;
                    }
                    const identity = sourceCheckpoint?.error ? null : sourceCheckpoint?.cursor?.identity ?? null;
                    const prior = sourceCheckpoint?.failureReasonRead;
                    // A finished read of this unchanged chat is repeated only for calls whose need is new; the others keep its outcome.
                    const finished = prior?.version === FAILURE_REASON_READ_VERSION && prior.status !== "pending" && prior.identity === identity;
                    const onlyKeys = finished ? keys().filter(key => !prior.targetKeys?.includes(key)) : null;
                    if (!identity || finished && !onlyKeys.length) continue;
                    if (bytes + TAIL_LIMITS.chunkBytes + 65792 > TAIL_LIMITS.cycleBytes) break;
                    const resumed = prior?.version === FAILURE_REASON_READ_VERSION && prior.status === "pending" && prior.identity === identity
                        && isDeepStrictEqual(prior.targetKeys, keys());
                    const only = new Set(resumed ? prior.onlyKeys ?? [] : onlyKeys ?? []);
                    let cursor = resumed ? prior.cursor : undefined, status = "pending";
                    // A start read in an earlier page is kept as its identifying fields only; its arguments were checked then.
                    const starts = new Map((resumed ? prior.starts ?? [] : []).map(start => [start.data.toolCallId, start]));
                    const restored = new Set(resumed || finished ? prior.restored ?? [] : []);
                    const managed = new Set(source.managedWorkIqEventIds ?? []);
                    const startMatches = (start, call) => start.id === call.startEventId && start.timestamp === call.startedAt
                        && call.tool === `workiq-${start.data?.mcpToolName ?? start.data?.toolName?.replace(/^workiq-/, "")}`
                        && (call.turnId ?? null) === (start.data?.turnId ?? null) && (call.parentToolCallId ?? null) === (start.data?.parentToolCallId ?? null)
                        && (!call.requestArgs || isDeepStrictEqual(call.requestArgs, start.data?.arguments));
                    try {
                        while (status === "pending" && bytes + TAIL_LIMITS.chunkBytes + 65792 <= TAIL_LIMITS.cycleBytes) {
                            const tail = await readTail(files.historyFile(id), id, cursor, TAIL_LIMITS.chunkBytes, { startAtBeginning: true });
                            bytes += tail.bytesRead + 65792;
                            if (tail.cursor.identity !== identity) { status = "unavailable"; break; }
                            if (tail.reset) starts.clear();
                            cursor = tail.cursor;
                            const scoped = () => new Map([...targets()].filter(([, call]) => !only.size || only.has(failureRereadKey(call))));
                            let wanted = scoped();
                            for (const event of filterDeletedEvents(tail.events, id, state.deletion)) {
                                const call = wanted.get(event.data?.toolCallId);
                                if (!call) continue;
                                if (event.type === "tool.execution_start" && startMatches(event, call) && !credential(event.data.arguments ?? {})) {
                                    const data = Object.fromEntries(["toolCallId", "toolName", "mcpToolName", "mcpServerName", "mcpConfigServerName", "turnId"]
                                        .filter(key => event.data[key] != null).map(key => [key, event.data[key]]));
                                    starts.set(call.toolCallId, { id: event.id, type: event.type, timestamp: event.timestamp,
                                        ...(typeof event.agentId === "string" ? { agentId: event.agentId } : {}), data: { ...data, arguments: {} } });
                                }
                                const start = starts.get(call.toolCallId);
                                if (event.type !== "tool.execution_complete" || event.id !== call.completionEventId || !start
                                    || event.timestamp !== call.completedAt || event.data?.success !== false
                                    || (start.agentId ?? null) !== (event.agentId ?? null)) continue;
                                const retained = retainEvent(event, { credentialExclusions: 0 },
                                    { managedErrorServers: managedErrorServers([event], [start], managed) });
                                if (!retained || credential(retained)) continue;
                                const next = completeWorkIqCall({ ...call }, retained);
                                const update = redecodedFailure(call, { ...call, failureEvidence: next.failureEvidence, apiResults: next.apiResults,
                                    ...(next.resultEvidence ? { resultEvidence: next.resultEvidence } : {}),
                                    completionEventId: next.completionEventId, reportedOutcome: next.reportedOutcome });
                                if (!update) continue;
                                restored.add(call.toolCallId);
                                records = records.map(r => r.sourceSessionId !== id || !r.toolCalls?.includes(call) ? r
                                    : { ...r, toolCalls: r.toolCalls.map(c => c === call ? update : c) });
                                wanted = scoped();
                            }
                            if (!scoped().size || cursor.backlogBytes <= cursor.partialBytes) status = "complete";
                        }
                    } catch (error) {
                        if (!["ENOENT", "EACCES", "EPERM", "HISTORY_STARTUP_INVALID", "HISTORY_IDENTITY_UNSUPPORTED"].includes(error.code)) throw error;
                        bytes += error.bytesRead ?? 0; status = "unavailable";
                    }
                    const outcome = restored.size ? { restored: [...restored].sort() } : {};
                    const { failureReasonRead: _previous, ...row } = index.sources[id];
                    index.sources[id] = !keys().length && !restored.size ? row : { ...row, failureReasonRead: status === "pending"
                        ? { version: FAILURE_REASON_READ_VERSION, status, identity, cursor, starts: [...starts.values()], targetKeys: keys(), ...(only.size ? { onlyKeys: [...only] } : {}), ...outcome }
                        : { version: FAILURE_REASON_READ_VERSION, status, identity, targetKeys: keys(), ...outcome } };
                    if (status === "pending") break;
                }
                // Copilot's own facts for Work IQ calls and chats WIRE saved before it kept them (COPILOT_FACTS_READ_VERSION):
                // each call's telemetry from its own completion, and the chat's Copilot version and effort setting from its
                // start record. The chat is read from its start in bounded pages across cycles; between cycles only the read
                // position is kept. A completion must match the saved call's completion ID, time and outcome. Only those facts
                // are added: a completion without telemetry is saved as not recorded, and a call whose completion can't be read
                // (history gone, entry too large or unreadable) stays without them, shown as not kept. Never result text.
                // The chats read are those whose calls WIRE shows: every chat it collects and, with archived chats included,
                // archived chats past the app's bounded list that it holds activity from.
                const shownBeyondLimit = config?.archivedChats === true ? archivedBeyondLimit(discovery, records).map(sessionId => ({ sessionId })) : [];
                for (const source of [...eligible, ...shownBeyondLimit]) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    const id = source.sessionId, sourceCheckpoint = index.sources[id];
                    const identity = sourceCheckpoint?.error ? null : sourceCheckpoint?.cursor?.identity ?? null;
                    // The start record ordinary collection last read for this same chat file needs no read of its own.
                    const known = sourceCheckpoint?.chatSetup;
                    if (identity && typeof known?.startupEventId === "string" && identity.endsWith(`:${known.startupEventId}`)) {
                        records = withChatSetup(records, id, keptChatSetup(known));
                    }
                    const targets = () => new Map(records.filter(r => r.sourceSessionId === id)
                        .flatMap(r => (r.toolCalls ?? []).filter(needsCopilotFacts)).map(call => [call.toolCallId, call]));
                    const setupMissing = () => records.some(r => r.sourceSessionId === id && (r.toolCalls?.length || r.graphActivities?.length)
                        && !keptChatSetup(r.chatSetup));
                    // How each saved request ran and which agent ran each call, for interactions saved before WIRE kept them
                    // or first read partway: the same read, from the chat's start, places them exactly as a new read would.
                    const runKeys = () => records.filter(r => r.sourceSessionId === id).flatMap(r => [
                        ...(needsRunFacts(r) ? [`run:${r.userPrompt.sourceEventId}`] : []),
                        ...(r.toolCalls ?? []).filter(needsCallAgent).map(call => `agent:${call.toolCallId}`)]);
                    // The effort Copilot recorded on each counted model request, for counts saved before WIRE kept it.
                    const effortTargets = () => new Map(records.filter(r => r.sourceSessionId === id).flatMap(r => (r.usageCalls ?? []).filter(needsRequestEffort))
                        .map(u => [u.receiptId, u]));
                    const keys = () => [...targets().keys(), ...runKeys(), ...[...effortTargets().keys()].map(receipt => `effort:${receipt}`)].sort()
                        .concat(setupMissing() ? ["chat-setup"] : []);
                    if (!keys().length) {
                        if (sourceCheckpoint?.copilotFactsRead) { const { copilotFactsRead: _done, ...kept } = sourceCheckpoint; index.sources[id] = kept; }
                        continue;
                    }
                    const prior = sourceCheckpoint?.copilotFactsRead;
                    // Run facts alone wait until this chat's own reads, including any earlier-history read, have caught up.
                    if (!targets().size && !setupMissing() && (["pending", "reading"].includes(sourceCheckpoint?.backfill?.phase)
                        || sourceCheckpoint?.cursor?.backlogBytes > 0)) continue;
                    const sameTargets = prior?.version === COPILOT_FACTS_READ_VERSION && prior.identity === identity && isDeepStrictEqual(prior.targetKeys, keys());
                    if (!identity || sameTargets && !["pending", "retry"].includes(prior.status)) continue;
                    if (bytes + TAIL_LIMITS.chunkBytes + 65792 > TAIL_LIMITS.cycleBytes) break;
                    // A completion too large for what's left of this cycle is read in a later one, from the chat's start, a few times at most.
                    const tries = sameTargets && prior.status === "retry" ? prior.tries ?? 1 : 0;
                    let cursor = sameTargets && prior.status === "pending" ? prior.cursor : undefined, status = "pending", budgetMiss = false;
                    // Read from the start, the chat had no agent selection or skill load until one is recorded.
                    let runFold = runKeys().length ? createRunFold({ agentSelection: { none: true }, chatSkills: { complete: true, loads: [] },
                        restore: cursor && prior.runFold ? prior.runFold : null }) : null;
                    try {
                        while (status === "pending" && bytes + TAIL_LIMITS.chunkBytes + 65792 <= TAIL_LIMITS.cycleBytes) {
                            const budget = targets().size || runFold || effortTargets().size ? TAIL_LIMITS.chunkBytes : 65536;
                            // A large completion is read in pieces within this cycle's budget, as ordinary collection reads one.
                            const tail = await readTail(files.historyFile(id), id, cursor, budget,
                                { startAtBeginning: true, completionMetadata: true, copilotTelemetry: true,
                                    largeLines: { extraBytes: Math.max(0, TAIL_LIMITS.cycleBytes - bytes - budget - 65792), defer: false, verify: async () => {
                                        if (access) await access.assertCollectionLease(acquisition);
                                        assertAcquisitionCurrent();
                                    } } });
                            bytes += tail.bytesRead + 65792;
                            if (tail.cursor.identity !== identity) { status = "unavailable"; break; }
                            cursor = tail.cursor;
                            budgetMiss ||= Boolean(tail.unreadLarge?.some(entry => entry.reason === "read-budget"));
                            records = withChatSetup(records, id, tail.chatSetup);
                            const wanted = targets(), found = new Map();
                            const read = [...filterDeletedEvents(tail.events, id, state.deletion).map(event => [event, true]),
                                ...filterDeletedEvents(tail.recovery.projected.map(entry => entry.event), id, state.deletion).map(event => [event, false])];
                            for (const [event, ordinary] of read) {
                                const call = wanted.get(event.data?.toolCallId);
                                if (!call || event.type !== "tool.execution_complete" || event.id !== call.completionEventId
                                    || event.timestamp !== call.completedAt || event.data.success !== call.toolSucceeded
                                    || event.checkpoint || event.ephemeral || event.data.toolTelemetry === false) continue;
                                // A large entry is read with its telemetry selected, so its absence there is Copilot's too.
                                found.set(call.toolCallId, { copilotFacts: recordedCallFacts(ordinary || Object.hasOwn(event.data, "toolTelemetry") ? event.data.toolTelemetry : undefined, event.data.rte),
                                    // Whether its result pointed to another page; a large entry's result isn't read, so that is unavailable.
                                    nextPage: recordedNextPage(event.data) });
                            }
                            if (found.size) records = records.map(r => r.sourceSessionId !== id || !r.toolCalls?.some(c => needsCopilotFacts(c) && found.has(c.toolCallId)) ? r
                                : { ...r, toolCalls: r.toolCalls.map(c => !needsCopilotFacts(c) || !found.has(c.toolCallId) ? c : { ...c,
                                    ...(!Object.hasOwn(c, "copilotFacts") ? { copilotFacts: found.get(c.toolCallId).copilotFacts }
                                        // A call saved with Copilot's facts before WIRE kept the experiment signal takes only that signal.
                                        : c.copilotFacts?.version === 1 && !Object.hasOwn(c.copilotFacts, "experimentSignal") && found.get(c.toolCallId).copilotFacts.experimentSignal
                                            ? { copilotFacts: { ...c.copilotFacts, experimentSignal: found.get(c.toolCallId).copilotFacts.experimentSignal } } : {}),
                                    ...(!Object.hasOwn(c, "nextPage") ? { nextPage: found.get(c.toolCallId).nextPage } : {}) }) });
                            // Only the same receipt, for the same request with the same charge, gives a saved count its effort.
                            const efforts = effortTargets(), effortFound = new Map();
                            if (efforts.size) for (const event of filterDeletedEvents(tail.events, id, state.deletion)) {
                                const saved = event.type === "session.usage_record" && efforts.get(event.id), kept = saved && retainUsageReceipt(event);
                                if (kept?.data?.effort && kept.timestamp === saved.at && kept.data.apiCallId === saved.apiCallId && sameJournalCharge(saved, kept.data)) effortFound.set(event.id, kept.data.effort);
                            }
                            if (effortFound.size) records = records.map(r => r.sourceSessionId !== id || !r.usageCalls?.some(u => needsRequestEffort(u) && effortFound.has(u.receiptId)) ? r
                                : { ...r, usageCalls: r.usageCalls.map(u => needsRequestEffort(u) && effortFound.has(u.receiptId) ? { ...u, effort: effortFound.get(u.receiptId) } : u) });
                            const atEnd = cursor.backlogBytes <= cursor.partialBytes;
                            if (runFold) {
                                foldRawPage(runFold, filterDeletedEvents(tail.events, id, state.deletion),
                                    new Set(records.filter(r => r.sourceSessionId === id && typeof r.userPrompt?.sourceEventId === "string").map(r => r.userPrompt.sourceEventId)));
                                const read = runFold.result();
                                // The request still open at the page's end is placed once the next page (or the end) closes it.
                                if (!atEnd && read.openPrompt) read.runs.delete(read.openPrompt);
                                records = withRunFacts(records, id, read, { reread: true });
                                if (atEnd) {
                                    // Ordinary collection carries on from here knowing the chat's agent selection and skill loads, when it has read this far too.
                                    const runState = index.sources[id]?.runFactsState;
                                    if (index.sources[id]?.cursor?.offset === cursor.offset && (!runState?.agentSelection || !runState?.chatSkills?.complete)) {
                                        index.sources[id] = { ...index.sources[id], runFactsState: { ...runState, version: 1, since: runState?.since ?? null,
                                            agentSelection: runState?.agentSelection ?? read.agentSelection,
                                            chatSkills: runState?.chatSkills?.complete ? runState.chatSkills : read.chatSkills } };
                                    }
                                }
                                runFold = createRunFold({ restore: runFold.state() });
                            }
                            if (!targets().size && !runFold && !effortTargets().size || atEnd) status = "complete";
                        }
                    } catch (error) {
                        if (!["ENOENT", "EACCES", "EPERM", "HISTORY_STARTUP_INVALID", "HISTORY_IDENTITY_UNSUPPORTED"].includes(error.code)) throw error;
                        bytes += error.bytesRead ?? 0; status = "unavailable";
                    }
                    if (status === "complete" && budgetMiss && targets().size && tries < 3) status = "retry";
                    const { copilotFactsRead: _previous, ...row } = index.sources[id];
                    index.sources[id] = !keys().length ? row : { ...row, copilotFactsRead: status === "pending"
                        ? { version: COPILOT_FACTS_READ_VERSION, status, identity, cursor, targetKeys: keys(), ...(runFold ? { runFold: runFold.state() } : {}) }
                        : { version: COPILOT_FACTS_READ_VERSION, status, identity, targetKeys: keys(), ...(status === "retry" ? { tries: tries + 1 } : {}) } };
                    if (status === "pending") break;
                }
                // Reading a message as a person's because Copilot recorded no agent marker is sound only when nothing says an agent
                // created the chat. A first message with creator evidence (creator details on its workspace, or an exact kickoff
                // in another chat's create_session call) is an agent's when that chat's creator ID links the kickoff, otherwise a
                // WIRE defect, never a person's by default.
                records = records.map(record => {
                    const source = sources.get(record.sourceSessionId), prompt = record.userPrompt;
                    if (!source || typeof prompt?.text !== "string" || prompt.sourceEventId !== index.sources[record.sourceSessionId]?.firstPromptEventId
                        || promptAuthorship.read(prompt).basis !== "host-unmarked-input") return record;
                    const kickoffs = index.promptOrigins.filter(origin => origin.creatorSessionId !== record.sourceSessionId
                        && origin.timestamp <= prompt.sourceTimestamp && origin.promptHash === promptHash(prompt.text));
                    if (!kickoffs.length && !source.creatorEvidence) return record;
                    const creatorId = source.creatorEvidence?.creatorSessionId;
                    const creators = creatorId ? eligible.filter(candidate => candidate.sessionId === creatorId || candidate.appId === creatorId
                        || candidate.workspaceIds.includes(creatorId)) : [];
                    const linked = creators.length === 1 && kickoffs.some(origin => origin.creatorSessionId === creators[0].sessionId);
                    return { ...record, userPrompt: { ...prompt, authorship: linked ? promptAuthorship.correlateKickoff(prompt)
                        : { actor: "unknown", basis: "unsupported-source", issue: "creator-kickoff-v1" } } };
                });
                for (const source of eligible) {
                    if (access) { await access.assertCollectionLease(acquisition); assertAcquisitionCurrent(); }
                    if (bytes + TAIL_LIMITS.chunkBytes + 131328 > TAIL_LIMITS.cycleBytes) break;
                    if (qualifiedSources.size >= 2 && !qualifiedSources.has(source.sessionId)) continue;
                    const creatorId = source.promptCreation?.creatorSessionId;
                    const candidates = records.filter(record => record.sourceSessionId === source.sessionId
                        && record.userPrompt?.sourceEventId && record.userPrompt.sourceTimestamp >= since
                        && record.userPrompt.sourceTimestamp <= until
                        && (["legacy-missing", "missing-source"].includes(promptAuthorship.read(record.userPrompt).basis)
                            || record.userPrompt.sourceEventId === index.sources[source.sessionId]?.firstPromptEventId
                                && promptAuthorship.read(record.userPrompt).actor === "user"));
                    const prior = index.sources[source.sessionId]?.promptQualification;
                    if (!creatorId || !candidates.length) continue;
                    const creators = eligible.filter(candidate => candidate.sessionId === creatorId || candidate.appId === creatorId || candidate.workspaceIds.includes(creatorId));
                    if (creators.length !== 1) continue;
                    const creatorCheckpoint = index.sources[creators[0].sessionId];
                    const creatorIdentity = creatorCheckpoint?.error ? null : creatorCheckpoint?.cursor?.identity ?? null;
                    if (prior && prior.status !== "pending" && prior.creatorIdentity === creatorIdentity) continue;
                    const result = await qualifyRetainedKickoff(config, source, creators[0], candidates,
                        prior?.creatorIdentity === creatorIdentity ? prior : undefined, TAIL_LIMITS.cycleBytes - bytes);
                    bytes += result.bytesRead; qualifiedSources.add(source.sessionId);
                    index.sources[source.sessionId] = { ...index.sources[source.sessionId],
                        promptQualification: { ...result.checkpoint, creatorIdentity } };
                    if (result.authorship) records = records.map(record => record.sourceSessionId === source.sessionId
                        && record.userPrompt?.sourceEventId === result.eventId
                        ? { ...record, userPrompt: { ...record.userPrompt, authorship: result.authorship } } : record);
                }
                const attributedPrompts = new Map(records.filter(record => record.userPrompt?.authorship)
                    .map(record => [JSON.stringify([record.sourceSessionId, record.userPrompt.sourceEventId]), record.userPrompt]));
                records = records.map(record => !record.followUpPrompts?.length ? record : { ...record,
                    followUpPrompts: record.followUpPrompts.map(prompt => {
                        const origin = attributedPrompts.get(JSON.stringify([record.sourceSessionId, prompt.sourceEventId]));
                        // A copy saved by an older rule takes the origin's sender once the current rule has read the original.
                        const rechecked = origin?.authorshipVersion === promptAuthorship.version && (prompt.authorshipVersion ?? 0) < promptAuthorship.version
                            && promptAuthorship.read(prompt).actor === "unknown";
                        return origin && origin.sourceTimestamp === prompt.sourceTimestamp && origin.text === prompt.text
                            ? { ...prompt, authorship: rechecked ? promptAuthorship.read(origin) : promptAuthorship.merge(prompt, origin),
                                ...(origin.authorshipVersion ? { authorshipVersion: Math.max(prompt.authorshipVersion ?? 1, origin.authorshipVersion) } : {}) } : prompt;
                    }),
                });
                if (responseTimingJob?.phase === "pending") {
                    const job = responseTimingJob, selected = records.filter(record => job.scenarioIds.includes(record.scenarioId));
                    if (job.configVersion !== configVersion || job.deletionVersion !== activityDeletionVersion(state)
                        || selected.length !== job.scenarioIds.length || timingIdentity(selected) !== job.membership) {
                        job.phase = "invalidated"; job.error = "Selected evidence or source scope changed. Nothing was restored.";
                        job.scenarioIds = []; job.results = []; responseTimingCheckpoints.clear();
                    } else {
                        let sources = 0;
                        for (const sourceId of new Set(selected.map(record => record.sourceSessionId))) {
                            const source = eligible.find(source => source.sessionId === sourceId);
                            const owned = selected.filter(record => record.sourceSessionId === sourceId);
                            if (!source) {
                                for (const record of owned) if (!job.results.some(result => result.scenarioId === record.scenarioId)) {
                                    job.results.push({ scenarioId: record.scenarioId, status: "unavailable", reason: "source-not-eligible" });
                                }
                                continue;
                            }
                            if (owned.every(record => job.results.some(result => result.scenarioId === record.scenarioId))) continue;
                            if (sources >= 2 || bytes + TAIL_LIMITS.chunkBytes + 65792 > TAIL_LIMITS.cycleBytes) break;
                            const result = await qualifyRetainedResponseTimings(config, source, owned,
                                responseTimingCheckpoints.get(sourceId), TAIL_LIMITS.cycleBytes - bytes, since);
                            bytes += result.bytesRead; sources++;
                            responseTimingCheckpoints.set(sourceId, result.checkpoint);
                            if (result.checkpoint.status !== "complete") continue;
                            for (const record of owned) {
                                const timing = result.checkpoint.timings[record.userPrompt?.sourceEventId]
                                    ?? { schemaVersion: 1, status: "unavailable", reason: "outside-approved-window" };
                                job.results.push({ scenarioId: record.scenarioId, status: timing.status, reason: timing.reason });
                                if (timing.status === "measured") records = records.map(current => current.scenarioId === record.scenarioId
                                    ? { ...current, responseTiming: timing } : current);
                            }
                        }
                    }
                }
                // Prefix work runs after every live-tail and existing qualification opportunity.
                try {
                    backfillPrevious = await loadBackfillCheckpoint(root);
                    // Prefix progress from a wider window over the same paths stays; only its namespace changes.
                    const rebound = backfillPrevious && widerWindow(config, backfillPrevious.checkpoint.backfill.fingerprint)
                        ? { ...backfillPrevious.checkpoint, backfill: { ...backfillPrevious.checkpoint.backfill, fingerprint } } : null;
                    const options = { fingerprint, deletionVersion: activityDeletionVersion(state),
                        sources: eligible.map(source => ({ ...source, ...index.sources[source.sessionId] })),
                        availableBytes: Math.max(0, TAIL_LIMITS.cycleBytes - bytes),
                        mode: manual ? "manual" : "automatic", enabled: config.enabled,
                        globalPaused: !manual && access ? !access.collectionAvailable() : false,
                        automaticAvailable: !access || access.collectionAvailable(), manualAvailable: manual,
                        backfillAttempted: false };
                    let selection = selectBackfillWork(rebound ?? backfillPrevious?.checkpoint, options);
                    if (selection.clearContext && backfillPrevious && selection.kind === "state-only") {
                        backfillNext = stageBackfillReset(backfillPrevious.checkpoint, selection);
                        selection = selectBackfillWork(backfillNext, options);
                    }
                    if (selection.kind === "read") {
                        if (access) await access.assertCollectionLease(acquisition);
                        assertAcquisitionCurrent();
                        const source = eligible.find(source => source.sessionId === selection.sessionId);
                        const file = files.historyFile(selection.sessionId);
                        const read = await readBackfillChunk(file, selection, source.promptCreation?.actor === "agent" ? index.sources[source.sessionId] : undefined);
                        const managedWorkIqEventIds = await managedEventIds(source, read.events);
                        const errorServers = managedErrorServers(read.events, selection.context, managedWorkIqEventIds);
                        const resultPaths = qualifiedResultPaths(read.events, selection.context, managedWorkIqEventIds);
                        const retrievalResults = qualifiedRetrievalResults(read.events, selection.context, managedWorkIqEventIds);
                        const usagePayloads = qualifiedResultPaths(read.events, selection.context, managedWorkIqEventIds, true);
                        bytes += read.bytesRead;
                        const diagnostics = { credentialExclusions: 0, contextEvictions: 0, ...selection.diagnostics };
                        const firstPromptEventId = index.sources[source.sessionId]?.firstPromptEventId
                            ?? (read.firstPromptBoundary ? read.firstPromptBoundary.id
                                : !selection.cursor ? read.events.find(event => event.type === "user.message")?.id : undefined);
                        if (firstPromptEventId) {
                            index.sources[source.sessionId].firstPromptEventId = firstPromptEventId;
                            index.sources[source.sessionId].promptStartObserved = true;
                            delete index.sources[source.sessionId].firstPromptPrefix;
                        } else if (read.firstPromptBoundary?.prefix) index.sources[source.sessionId].firstPromptPrefix = read.firstPromptBoundary.prefix;
                        else if (read.firstPromptBoundary) delete index.sources[source.sessionId].firstPromptPrefix;
                        const incoming = read.events.map(event => retainEvent(event, diagnostics, {
                            managedWorkIqEventIds, managedErrorServers: errorServers, resultPaths, retrievalResults, usagePayloads, sourceSessionId: source.sessionId, cliOrigin: Boolean(source.origin),
                            agentCreatedFirstMessage: source.promptCreation?.actor === "agent"
                                && (!firstPromptEventId || event.id === firstPromptEventId),
                        })).flatMap(event => {
                            if (!event) return [];
                            if (!credential(event)) return [event];
                            diagnostics.credentialExclusions++;
                            return event.type === "user.message"
                                ? [historyGap(`wire-gap-${hash(event.id)}`, "credential-excluded")] : [];
                        });
                        const visible = filterDeletedEvents(selection.context.concat(incoming), source.sessionId, state.deletion);
                        const events = filterDeletedEvents([...new Map(retainCompetingPromptStarts(visible).map(event => [event.id, event])).values()],
                            source.sessionId, state.deletion);
                        const workiq = extractScenarios(events, source, since, until, { partialWindow: true, firstPromptEventId, retainedEvents: true, existingPromptAnchors: promptAnchors(records, source.sessionId) });
                        const graph = extractGraphActivities(events, source, { since, until, partialWindow: true, firstPromptEventId, existingPromptAnchors: promptAnchors(records, source.sessionId) });
                        const updates = alignPromptUpdates(records, [...workiq.scenarios, ...graph.scenarios]);
                        records = filterDeletedRecords(mergedRecords(records, updates,
                            newlyReadLink(source, file, read.sourceStamp, selection.context, read.events)), state.deletion);
                        backfillNext = stageBackfillProgress(selection, read, { events: contextAfter(events, diagnostics), diagnostics });
                        bindPublicationSource(source, file, read.sourceStamp);
                    } else if (selection.clearContext && backfillPrevious && !backfillNext) {
                        backfillNext = stageBackfillReset(backfillPrevious.checkpoint, selection);
                    }
                    if (rebound && !backfillNext) backfillNext = rebound;
                    backfillState = backfillNext ?? backfillPrevious?.checkpoint ?? null;
                } catch (error) {
                    bytes += error.bytesRead ?? 0;
                    if (!["BACKFILL_CHECKPOINT_CLEANUP_REQUIRED", "BACKFILL_CHECKPOINT_CHANGED", "BACKFILL_GENERATION_CHANGED",
                        "ENOENT", "EACCES", "EPERM"].includes(error.code)) throw error;
                    backfillProblem = error.code;
                    backfillNext = null;
                    backfillState = backfillPrevious?.checkpoint ?? null;
                    console.warn("[workiq-collector] backfill deferred", { code: error.code });
                }
                const prefixRows = new Map(backfillState?.backfill.sources.map(row => [row.sessionId, row]) ?? []);
                for (const source of eligible) {
                    const row = index.sources[source.sessionId];
                    if (!row) continue;
                    const prefix = prefixRows.get(source.sessionId);
                    if (prefix) row.backfill = { ...row.backfill, phase: prefix.phase, omittedBytes: prefix.endOffset,
                        boundaryGap: Boolean(row.backfill?.boundaryGap || prefix.boundaryGap),
                        ...(backfillState?.backfillSource === source.sessionId ? {
                            malformedLines: Math.max(row.backfill?.malformedLines ?? 0, backfillState.cursor.malformedLines),
                            oversizedLines: Math.max(row.backfill?.oversizedLines ?? 0, backfillState.cursor.oversizedLines),
                            contextEvictions: Math.max(row.backfill?.contextEvictions ?? 0, backfillState.diagnostics.contextEvictions ?? 0),
                        } : {}) };
                    row.backfillPending = !row.error && row.cursor?.droppedBytes > 0
                        && (!prefix || ["pending", "reading"].includes(prefix.phase));
                }
                index.backfill = { ...backfillProgressSummary(backfillState),
                    pendingSources: eligible.filter(source => index.sources[source.sessionId]?.backfillPending).length,
                    ...(backfillProblem ? { problem: backfillProblem } : {}) };
                rotation = eligible.length ? (rotation + checked) % eligible.length : 0;
                // An archived or unarchived chat stays eligible; its archived time still republishes the label it shows.
                // createdAt never changes for a chat; it is here so a roster saved before WIRE kept it is republished once.
                const eligibility = discovery.roster.map(r => [r.sessionId, r.eligible, r.disposition, r.projectId, r.project, r.projectType, r.name, r.archivedAt ?? null, r.createdAt ?? null]);
                const eligibilityHash = hash(JSON.stringify([fingerprint, eligibility, config.windowDays]));
                const changed = initialRecords !== JSON.stringify(records);
                const historyCoverage = historyStatus.coverage(discovery.roster,
                    Object.entries(coverageRows()).map(([sessionId, row]) => ({ sessionId, ...row }))).summary;
                const historyHash = hash(JSON.stringify(historyCoverage));
                // A CLI chat deleted since the last publication changes what Analyze shows even when nothing else did.
                const cliDeleted = cliDeletedChats(discovery, records, state.importCoverage);
                const coverageChanged = state.importCoverage?.dynamic?.eligibilityHash !== eligibilityHash
                    || state.importCoverage?.dynamic?.historyHash !== historyHash
                    || !isDeepStrictEqual(state.importCoverage?.dynamic?.cliDeleted ?? [], cliDeleted)
                    || !isDeepStrictEqual(state.importCoverage?.dynamic?.archivedBeyondLimit ?? [], archivedBeyondLimit(discovery, records));
                const commit = async () => {
                    publicationStage = "admission";
                    await assertCollectorLockOwned(dir);
                    await checkPublication();
                    const strictPublication = publicationSources.size > 0 || backfillNext !== null;
                    let expectedRevision = state.revision, expectedEvidenceRevision = state.evidenceRevision ?? state.revision;
                    request?.dispatched();
                    publicationStarted = true;
                    index.ownerHost = files.ownerHost;
                    publicationOwnerHost = files.ownerHost;
                    // Keep the in-process floor even if publication fails with an uncertain result.
                    indexVersionFloor = Math.max(3, index.schemaVersion);
                    publicationStage = "index-barrier";
                    await installCollectorIndexBarrier(root, assertAcquisitionCurrent, files.ownerHost);
                    index = withCollectorIndexBarrier(index);
                    assertAcquisitionCurrent();
                    if (changed || coverageChanged) {
                        publicationStage = "evidence";
                        const imported = collectionCoverage(discovery, coverageRows(), records, since, until, state.importCoverage);
                        imported.dynamic.eligibilityHash = eligibilityHash;
                        imported.dynamic.historyHash = historyHash;
                        imported.dynamic.historyCoverage = historyCoverage;
                        // Rebase on current evidence inside the writer queue: recorder/review writes are never lost.
                        if (publicationSources.size || backfillNext) {
                            await exclusiveBoard(session, async (current, save) => {
                                await assertCollectorLockOwned(dir);
                                await checkPublication();
                                if (current.revision !== state.revision || activityDeletionVersion(current) !== activityDeletionVersion(state)) {
                                    throw Object.assign(new BoardError("Stored activity changed before bounded history publication. No stale recovery was applied.", 409),
                                        { code: "COLLECTION_RECORDS_CHANGED" });
                                }
                                await stageEvidenceSnapshot(session, current, {
                                    records: filterDeletedRecords(mergedRecords((current.evidence ?? []).filter(record => !retiredScenarioIds.has(record.scenarioId) || record.usageCalls?.length),
                                        records, publishNewLink, provedToolDisputes), current.deletion),
                                    importCoverage: imported,
                                });
                                current.revision++;
                                await save(current, assertPublicationCurrent, revalidateMetadata);
                                expectedRevision = current.revision;
                                expectedEvidenceRevision = current.evidenceRevision ?? current.revision;
                            });
                        } else await replaceEvidence(session, current => ({ records: mergedRecords(current.filter(record => !retiredScenarioIds.has(record.scenarioId) || record.usageCalls?.length),
                            records, publishNewLink), importCoverage: imported }));
                        if (changed) index.lastNewDataAt = until;
                    }
                    publicationStage = "reply-capture";
                    const captureCounts = answerCandidates.length ? await commitRecordedAnswers(session, answerCandidates, {
                        consentRevision: state.personalEvaluation.consent.revision, source: assessmentSource(state, config),
                    }) : { captured: 0, excluded: 0, suppressed: 0, unassociated: 0 };
                    if (captureCounts.captured) { expectedRevision++; expectedEvidenceRevision++; }
                    publicationStage = "intention-capture";
                    let intentionCounts = null;
                    if (captureIntentions) {
                        // A call can start in a later read than the message that announced it; its intention waits here, in memory only, for a while.
                        const carried = pendingIntentions.consentRevision === captureIntentions.consentRevision
                            ? pendingIntentions.items.filter(item => Date.now() - item.at < 15 * 60000) : [];
                        const at = new Map([...carried.map(item => [item.candidate, item.at]), ...intentionCandidates.map(candidate => [candidate, Date.now()])]);
                        const result = await commitToolIntentions(session, [...at.keys()], { ...captureIntentions, assertCurrent: () => { assertAcquisitionCurrent(); files.assertCurrent(); } });
                        intentionCounts = result.counts;
                        pendingIntentions = { consentRevision: captureIntentions.consentRevision,
                            items: result.unmatched.map(candidate => ({ candidate, at: at.get(candidate) })).slice(-256) };
                        if (result.saved) expectedRevision++;
                    } else pendingIntentions = { consentRevision: null, items: [] };
                    const finishPublication = async lockedState => {
                        if (backfillNext) {
                            publicationStage = "prefix";
                            await checkPublication();
                            await publishBackfillCheckpoint(root, backfillPrevious, backfillNext,
                                { assertCurrent: assertPublicationCurrent, preparePublication: revalidateMetadata });
                        }
                        // Evidence commits before cursor advancement. A crash here safely replays idempotent IDs.
                        for (const [file, checkpoint] of pending) {
                            publicationStage = "checkpoint";
                            await atomicJson(file, checkpoint, {
                                assertCurrent: publicationSources.has(path.basename(file, ".json")) ? assertPublicationCurrent : assertAcquisitionCurrent,
                                ...(publicationSources.has(path.basename(file, ".json")) ? { preparePublication: revalidateMetadata } : {}),
                            });
                        }
                        index.lastCheckedAt = until;
                        index.metrics = { totalBytesRead: index.metrics.totalBytesRead + bytes, cycles: index.metrics.cycles + 1,
                            lastBytesRead: bytes, lastSourcesChecked: checked, lastDurationMs: Date.now() - start, assessmentCapture: captureCounts,
                            ...(intentionCounts ? { intentionCapture: intentionCounts } : {}) };
                        if (pending.length || backfillNext || coverageChanged || !isDeepStrictEqual(index.ownerHost, previousIndex.ownerHost)
                            || index.fingerprint !== previousIndex.fingerprint
                            || checkpointIdentity(index) !== checkpointIdentity(previousIndex)
                            || JSON.stringify(index.backfill) !== JSON.stringify(previousIndex.backfill)) {
                            publicationStage = "index";
                            await atomicJson(path.join(root, "index.json"), index,
                                { assertCurrent: assertPublicationCurrent, preparePublication: revalidateMetadata });
                        }
                        if (responseTimingJob?.phase === "pending" && responseTimingJob.results.length === responseTimingJob.scenarioIds.length) {
                            responseTimingJob.phase = "complete";
                            responseTimingCheckpoints.clear();
                        }
                        const committedState = lockedState ?? await loadBoardState(session);
                        stateChanged = beforeIdentity !== stateIdentity(committedState);
                        const check = {
                            schemaVersion: 2, id: checkId, startedAt: new Date(start).toISOString(), completedAt: dateNow(),
                            configVersion, beforeRevision: state.revision, revision: committedState.revision,
                            changes: changed ? evidenceChanges(state.evidence ?? [], records) : { added: 0, updated: 0, items: [] }, coverageChanged,
                            coverage: historyCoverage, sourcesChecked: checked, eligibleSources: eligible.length,
                            pendingSources: historyCoverage.pending, partialSources: eligible.filter(source => index.sources[source.sessionId]?.cursor?.partialBytes).length,
                            skippedSources: discovery.counts.skippedByLimit,
                        };
                        check.outcome = historyCoverage.affected || check.pendingSources || check.partialSources || check.skippedSources || checked < eligible.length ? "partial" : "complete";
                        if (manual) {
                            publicationStage = "receipt";
                            await atomicJson(path.join(root, "last-check.json"), check,
                                { assertCurrent: assertPublicationCurrent, preparePublication: revalidateMetadata });
                            lastCheck = check;
                            lastCheckWarning = null;
                        }
                        if (lastFailure && !lastFailure.nextCompletedAt) lastFailure = { ...lastFailure, nextCompletedAt: check.completedAt };
                        lastError = null;
                        return check;
                    };
                    if (strictPublication) return exclusiveBoard(session, async current => {
                        publicationStage = "progress-admission";
                        await assertCollectorLockOwned(dir);
                        await checkPublication();
                        if (current.revision !== expectedRevision || (current.evidenceRevision ?? current.revision) !== expectedEvidenceRevision
                            || activityDeletionVersion(current) !== activityDeletionVersion(state)) {
                            throw Object.assign(new BoardError("Stored activity changed before bounded progress publication. No stale cursor was admitted.", 409),
                                { code: "COLLECTION_RECORDS_CHANGED" });
                        }
                        return finishPublication(current);
                    });
                    return finishPublication();
                };
                await checkPublication();
                const observedCommit = async () => {
                    publicationAdmitted = true;
                    try { return await commit(); }
                    catch (error) { publicationFailure = error; throw error; }
                };
                return await (access ? access.admitCollection(acquisition, observedCommit) : observedCommit());
            } catch (error) {
                if (publicationFailure && error !== publicationFailure && error.cause === undefined) error.cause = publicationFailure;
                if (responseTimingJob?.phase === "pending") {
                    responseTimingJob.phase = "failed";
                    responseTimingJob.error = "Metadata qualification failed. Read current facts; the request will not be replayed.";
                    responseTimingJob.results = [];
                    responseTimingCheckpoints.clear();
                }
                index = indexVersionFloor >= 2 ? withCollectorIndexBarrier({
                    ...previousIndex, ...(publicationOwnerHost ? { ownerHost: publicationOwnerHost } : {}),
                }) : previousIndex;
                if (publicationStarted && error.code !== "wire_access_admission_failed") {
                    error = Object.assign(new BoardError("Collection publication was interrupted after dispatch. Read current state before another check; nothing was replayed.", 409),
                        { code: "wire_access_admission_failed", cause: error });
                }
                // A cycle stopped by a Settings change or by WIRE signing out didn't fail to read; the change that
                // stopped it reports what happens next, and the next check after sign-in starts normally.
                if (!["collection_acquisition_superseded", "wire_access_revoked"].includes(error.code)) {
                    connected = false;
                    recordFailure(error, publicationStage);
                }
                throw error;
            }
        })();
        let check;
        try { check = await running; }
        finally { running = null; schedule(); }
        // Only a check that committed records what it read of each source's Work IQ plugin.
        if (workIqReadings) await workIqLog.commit(workIqReadings);
        // A completed source check need not change the board. Keep checkpoint timing
        // out of this signal, but include retained text, coverage and authorization.
        try { await onCommitted(check, { stateChanged }); }
        catch (error) {
            console.error("[workiq-collector] post-commit observer failed", { code: error.code ?? "COLLECTION_OBSERVER_FAILED" });
        }
        return { ...await api.status(), check };
    }
    const api = {
        async qualifyInteractionModels(input) {
            if (access) throw Object.assign(new BoardError("Metadata qualification admission is not integrated.", 503), { code: "wire_access_writer_integration_pending" });
            return changeSetting(async () => {
                if (running) await running;
                if (closed || !config?.approved || !config.enabled) throw new BoardError("Approved interval collection must already be enabled; no setting was changed.", 428);
                if (!input || Object.keys(input).some(key => !["operationId", "scenarioIds", "expectedSourceRevision"].includes(key))
                    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.operationId ?? "")
                    || !Array.isArray(input.scenarioIds) || !input.scenarioIds.length || input.scenarioIds.length > 6
                    || input.scenarioIds.some(id => typeof id !== "string" || !id || id.length > 300)
                    || new Set(input.scenarioIds).size !== input.scenarioIds.length
                    || !Number.isSafeInteger(input.expectedSourceRevision) || input.expectedSourceRevision < 0) {
                    throw new BoardError("Choose at most six exact retained requests and their current source revision.", 422);
                }
                const inputHash = hash(JSON.stringify([input.operationId, [...input.scenarioIds].sort(), input.expectedSourceRevision]));
                const current = await loadBoardState(session);
                const prior = [modelQualification, current.originalModelQualification].find(value => value?.operationId === input.operationId);
                if (prior) {
                    if (prior.inputHash !== inputHash) throw new BoardError("Metadata operation identity was reused for a different scope.", 409);
                    return modelStatus(prior);
                }
                if ((current.evidenceRevision ?? current.revision) !== input.expectedSourceRevision) throw new BoardError("Source evidence changed. Read current facts before qualifying metadata.", 409);
                const since = new Date(Date.now() - config.windowDays * 86400000).toISOString(), until = dateNow();
                const selected = (current.evidence ?? []).filter(record => input.scenarioIds.includes(record.scenarioId));
                if (selected.length !== input.scenarioIds.length || selected.some(record => record.assessmentMembershipPruned
                    || !record.userPrompt?.sourceEventId || !Number.isFinite(Date.parse(record.userPrompt.sourceTimestamp))
                    || record.userPrompt.sourceTimestamp < since || record.userPrompt.sourceTimestamp > until)) {
                    throw new BoardError("The selected retained request membership is incomplete or outside the approved window.", 409);
                }
                if (selected.some(record => selected.some(other => other.sourceSessionId === record.sourceSessionId
                    && other.userPrompt.sourceEventId === record.userPrompt.sourceEventId
                    && other.userPrompt.sourceTimestamp !== record.userPrompt.sourceTimestamp))) {
                    throw new BoardError("Selected prompt aliases have conflicting timestamps. No model metadata was changed.", 409);
                }
                const sourceIds = [...new Set(selected.map(record => record.sourceSessionId))];
                if (sourceIds.length > 2) throw new BoardError("Qualify at most two exact source chats in one bounded operation.", 422);
                const roster = (await discoverSources(config)).roster;
                if (sourceIds.some(id => !roster.some(source => source.sessionId === id && source.eligible))) {
                    throw new BoardError("A selected source is no longer eligible. No model metadata was changed.", 409);
                }
                const membership = timingIdentity(selected), deletionVersion = activityDeletionVersion(current);
                const configVersion = hash(JSON.stringify(config)), candidates = new Map(), stamps = [];
                modelQualification = { version: 1, operationId: input.operationId, inputHash, phase: "pending",
                    requested: selected.length, applied: 0, results: [], bytesRead: 0 };
                const fileStamp = info => [info.size, info.mtimeMs, info.ctimeMs, info.ino, info.birthtimeMs].join(":");
                const files = sourceHost(config);
                try {
                    for (const sourceId of sourceIds) {
                        const source = roster.find(source => source.sessionId === sourceId);
                        const owned = selected.filter(record => record.sourceSessionId === sourceId);
                        const stamp = fileStamp(await stat(files.historyFile(sourceId)));
                        const result = await qualifyRetainedInteractionModels(config, source, owned, undefined,
                            TAIL_LIMITS.cycleBytes - modelQualification.bytesRead, since);
                        modelQualification.bytesRead += result.bytesRead;
                        const changed = fileStamp(await stat(files.historyFile(sourceId))) !== stamp;
                        stamps.push({ sourceId, stamp });
                        for (const record of owned) {
                            const evidence = result.checkpoint.models[record.userPrompt.sourceEventId];
                            const fact = evidence ? interactionModelFact({ ...record, originalModelEvidence: evidence }) : null;
                            const allowed = evidence && filterDeletedRecords([{ ...record, originalModelEvidence: evidence }], current.deletion)[0]?.originalModelEvidence;
                            const reason = changed ? "source-changed" : result.checkpoint.status !== "complete" ? "metadata-byte-bound"
                                : result.checkpoint.reason ?? (!evidence ? "interaction-link-unavailable"
                                    : !isDeepStrictEqual(allowed, evidence) ? "deleted-model-dependency"
                                    : evidence.truncated ? "model-evidence-limit"
                                    : !["recorded", "partial"].includes(fact.status) ? fact.status : null);
                            modelQualification.results.push({ status: reason ? "unavailable" : fact.status, reason });
                            if (!reason) candidates.set(record.scenarioId, evidence);
                        }
                    }
                    if (candidates.size !== selected.length) {
                        modelQualification.phase = "unavailable";
                        modelQualification.error = "No model metadata was changed. Every selected request must have supported original model evidence within the read bounds.";
                        return modelStatus(modelQualification);
                    }
                    const latestRoster = (await discoverSources(config)).roster;
                    if (sourceIds.some(id => !latestRoster.some(source => source.sessionId === id && source.eligible))
                        || (await Promise.all(stamps.map(async entry =>
                            fileStamp(await stat(files.historyFile(entry.sourceId))) === entry.stamp))).some(same => !same)) {
                        throw new BoardError("Selected source metadata changed during qualification. Nothing was restored.", 409);
                    }
                    const receipt = { ...modelQualification, phase: "complete",
                        applied: selected.filter(record => !isDeepStrictEqual(record.originalModelEvidence, candidates.get(record.scenarioId))).length };
                    if (!receipt.applied) {
                        if ((await loadBoardState(session)).evidenceRevision !== input.expectedSourceRevision) {
                            throw new BoardError("Source evidence changed during qualification. Nothing was restored.", 409);
                        }
                        modelQualification = receipt;
                        return modelStatus(receipt);
                    }
                    await updateBoardState(session, async state => {
                        const retained = (state.evidence ?? []).filter(record => input.scenarioIds.includes(record.scenarioId));
                        if (closed || !config?.approved || !config.enabled
                            || state.evidenceRevision !== input.expectedSourceRevision || timingIdentity(retained) !== membership
                            || activityDeletionVersion(state) !== deletionVersion || hash(JSON.stringify(config)) !== configVersion) {
                            throw new BoardError("Source evidence changed during qualification. Nothing was restored.", 409);
                        }
                        if (receipt.applied) {
                            const continuation = state.continuation;
                            await stageEvidenceSnapshot(session, state, {
                                records: state.evidence.map(record => candidates.has(record.scenarioId)
                                    ? { ...record, originalModelEvidence: candidates.get(record.scenarioId) } : record),
                                importCoverage: state.importCoverage,
                            });
                            state.continuation = continuation;
                        }
                        // Receipt and evidence pointer commit together; a lost response can be retried after restart.
                        state.originalModelQualification = receipt;
                    });
                    modelQualification = receipt;
                    try { await onCommitted(null, { stateChanged: true, kind: "model-metadata" }); }
                    catch (error) {
                        console.error("[workiq-collector] post-commit observer failed", { code: error.code ?? "COLLECTION_OBSERVER_FAILED" });
                    }
                    return modelStatus(receipt);
                } catch (error) {
                    modelQualification.phase = "failed";
                    modelQualification.error = error instanceof BoardError ? error.message
                        : `Model metadata qualification failed (${error.code ?? "READ_FAILED"}). No model metadata was committed.`;
                    console.error("[workiq-collector] model metadata qualification failed", { code: error.code ?? "MODEL_QUALIFICATION_FAILED" });
                    if (error instanceof BoardError) throw error;
                    throw new BoardError(modelQualification.error, 503);
                }
            });
        },
        async qualifyResponseTimings(input) {
            if (access) throw Object.assign(new BoardError("Timing qualification admission is not integrated.", 503), { code: "wire_access_writer_integration_pending" });
            return changeSetting(async () => {
                if (running) await running;
                if (closed || !config?.approved || !config.enabled) throw new BoardError("Approved interval collection must already be enabled; no setting was changed.", 428);
                if (!input || Object.keys(input).some(key => !["operationId", "scenarioIds", "expectedSourceRevision"].includes(key))
                    || !/^[a-f0-9-]{36}$/i.test(input.operationId ?? "")
                    || !Array.isArray(input.scenarioIds) || !input.scenarioIds.length || input.scenarioIds.length > 6
                    || input.scenarioIds.some(id => typeof id !== "string" || !id || id.length > 300)
                    || new Set(input.scenarioIds).size !== input.scenarioIds.length || !Number.isSafeInteger(input.expectedSourceRevision)) {
                    throw new BoardError("Choose at most six exact retained requests and their current source revision.", 422);
                }
                const inputHash = hash(JSON.stringify(input));
                if (responseTimingJob?.operationId === input.operationId) {
                    if (responseTimingJob.inputHash !== inputHash) throw new BoardError("Metadata operation identity was reused for a different scope.", 409);
                    return timingStatus();
                }
                if (responseTimingJob?.phase === "pending") throw new BoardError("A metadata qualification is already pending. Read its status.", 409);
                const current = await loadBoardState(session);
                if ((current.evidenceRevision ?? current.revision) !== input.expectedSourceRevision) throw new BoardError("Source evidence changed. Read current facts before qualifying metadata.", 409);
                const selected = (current.evidence ?? []).filter(record => input.scenarioIds.includes(record.scenarioId));
                if (selected.length !== input.scenarioIds.length || selected.some(record => record.assessmentMembershipPruned || !record.userPrompt?.sourceEventId)) {
                    throw new BoardError("The selected retained request membership is incomplete or no longer available.", 409);
                }
                responseTimingCheckpoints.clear();
                responseTimingJob = { operationId: input.operationId, inputHash, phase: "pending",
                    scenarioIds: [...input.scenarioIds], membership: timingIdentity(selected), results: [],
                    configVersion: hash(JSON.stringify(config)), deletionVersion: activityDeletionVersion(current) };
                return timingStatus();
            });
        },
        approvedRecollectionSource() {
            if (access) throw Object.assign(new BoardError("Recollection admission is not integrated.", 503), { code: "wire_access_writer_integration_pending" });
            if (closed || !config?.approved) throw new BoardError("Connect and approve a local Copilot source before recollecting.", 428);
            const copy = structuredClone(config);
            shareSourceHost(config, copy);
            return copy;
        },
        async inspectOriginalFetch(owner, ticket, input) {
            if (!access?.copilotOnly || input?.readOriginal !== true || !Number.isSafeInteger(input.expectedEvidenceRevision)
                || ![input.scenarioId, input.completionEventId].every(k => typeof k === "string" && k.length > 0 && k.length <= 512)
                || Object.keys(input).some(k => !["scenarioId", "completionEventId", "expectedEvidenceRevision", "readOriginal"].includes(k))) {
                throw new BoardError("An explicit original diagnostic read for one retained completion is required.", 403);
            }
            const scope = await api.openRecollectionScope(owner, ticket, "fetch-diagnostic");
            await scope.verify();
            const snapshot = await loadBoardState(session, { readOnly: true });
            const { inspectBoundFetch } = await import("./failure-evidence-maintenance.mjs");
            const { result, verify } = await inspectBoundFetch(snapshot, index, input, scope);
            await scope.verify();
            return exclusiveBoard(session, current => {
                scope.check(); verify?.();
                if (current.revision !== snapshot.revision || current.evidenceFile !== snapshot.evidenceFile || current.deletion?.pending) {
                    throw new BoardError("The selected evidence changed during diagnostic inspection.", 409);
                }
                return result;
            }, { readOnly: true });
        },
        async openRecollectionScope(owner, ticket, purpose) {
            // Counting tokens in chats already read uses the same token-record approval check as collection.
            const usageRecordsCurrent = expected => async () => expected === config && expected.usageRecords === true
                && !sourceHost(expected).windowsDatabase && await usageRecordsGrantCurrent(expected, sourceHost(expected));
            if (!access) return { config: api.approvedRecollectionSource(), check() {}, async verify() {},
                admit: work => work(), dispatched() {}, newOnly: false, usageRecordsCurrent: usageRecordsCurrent(config) };
            if (!access.copilotOnly || !access.beginRecollection) throw Object.assign(new BoardError(
                "This runtime cannot authorize history recovery.", 503), { code: "wire_access_writer_integration_pending" });
            if (closed || !config?.approved || !config.enabled || !authorizationReady) throw new BoardError(
                "History recovery requires an approved, active source. No collection setting was changed.", 409);
            const epoch = acquisitionEpoch, expected = config;
            const grant = await access.beginRecollection(ticket, owner, purpose);
            const check = () => {
                grant.check();
                if (closed || !authorizationReady || expected !== config || epoch !== acquisitionEpoch) {
                    throw new BoardError("The approved collection source changed. Nothing was replayed.", 409);
                }
            };
            check();
            const copy = structuredClone(config);
            shareSourceHost(config, copy);
            return { ...grant, config: copy, newOnly: true, check, verify: async () => { await grant.verify(); check(); },
                usageRecordsCurrent: usageRecordsCurrent(expected),
                correctionContext: async sourceId => {
                    await grant.verify(); check();
                    if (index.fingerprint !== hash(JSON.stringify([config.appDbPath, config.sessionRoot, config.windowDays]))) return null;
                    return correctionContext(dir, index, sourceId);
                } };
        },
        assessmentSource(state) { return assessmentSource(state, config); },
        async screenModelNames(ids) {
            const expected = config;
            if (!ids.size || closed || changing || !expected?.approved || !authorizationReady) return {};
            const files = sourceHost(expected);
            const current = () => !closed && !changing && expected === config && authorizationReady;
            // The app writes its database while a chat runs; a read overlapping a write keeps this source's last read names.
            const kept = () => current() && lastModelNames?.config === expected
                ? Object.fromEntries([...ids].filter(id => lastModelNames.names.has(id)).map(id => [id, lastModelNames.names.get(id)])) : {};
            try {
                const catalog = await readSourceMetadata(files, { modelCatalog:true });
                if (!current()) return {};
                if (sourceMetadataStamp(files) !== catalog.metadataStamp) return kept();
                lastModelNames = { config: expected, names: new Map(catalog.entries) };
                return Object.fromEntries(catalog.entries.filter(([id]) => ids.has(id)));
            } catch (error) {
                if (["source_metadata_unavailable","source_metadata_invalid","source_reader_unavailable","COLLECTION_SOURCE_CHANGED",
                    "host_path_unavailable","source_store_foreign","ENOENT","EACCES","EPERM","EIO"].includes(error.code)) return kept();
                throw error;
            }
        },
        async draftSourceBinding() {
            const expected = config;
            const current = () => !closed && !changing && authorizationReady && expected === config;
            if (!current()) return null;
            if (!expected?.approved) return { key: ["retained-store"], current };
            const files = sourceHost(expected);
            const profile = await readSourceMetadata(files, { profileOnly: true });
            if (!current() || profile.state !== "available" || !profile.sourceIdentity) return null;
            return {
                key: ["approved-app", expected.appDbPath, expected.sessionRoot, profile.sourceIdentity,
                    profile.account.host, profile.account.id, profile.account.login.toLowerCase()],
                current: () => current() && sourceMetadataStamp(files) === profile.metadataStamp,
            };
        },
        async readAppProfile() {
            if (closed || changing || !config?.approved || !authorizationReady) return unavailableSourceProfile("app-profile-source-unavailable");
            const expected = config;
            const result = await readSourceMetadata(sourceHost(expected), { profileOnly: true });
            if (closed || changing || config !== expected || !authorizationReady) return unavailableSourceProfile("app-profile-source-changed");
            return { ...result, revision: hash(JSON.stringify([expected.appDbPath, expected.sessionRoot, result.sourceIdentity, result.revision])) };
        },
        exclusiveActivity(work) {
            return changeSetting(async () => {
                if (running) await running;
                return work();
            });
        },
        busyForUpdate() {
            return Boolean(closed || running || queuedSettings || manualCheck || responseTimingJob?.phase === "pending" || modelQualification?.phase === "pending");
        },
        // An update stops scheduled passes without interrupting the current one.
        pauseForUpdate() { updatePaused = true; clearTimeout(timer); },
        // Unsaved edits are restored only for the same approved source locations.
        sourceBasis: () => JSON.stringify([config?.approved === true, config?.appDbPath ?? null, config?.sessionRoot ?? null]),
        pendingForUpdate() {
            if (closed) return "collection shutdown";
            if (manualCheck) return "the source check";
            if (running) return "the current collection pass";
            if (queuedSettings) return "the current collection step";
            if (responseTimingJob?.phase === "pending") return "response timing";
            if (modelQualification?.phase === "pending") return "model qualification";
            return null;
        },
        fenceForUpdate() {
            if (api.busyForUpdate()) {
                throw new BoardError("Collection or recovery is still running. Finish it and click Update again.", 409);
            }
            updateFenced = true;
            clearTimeout(timer);
        },
        resumeAfterUpdate() { updateFenced = false; updatePaused = false; schedule(); },
        async configure(input, admission) {
            const request = requestAdmission(admission);
            request?.check();
            if (access) {
                validateConfiguration(input);
                checkConfigVersion(input?.expectedConfigVersion);
                acquisitionEpoch++;
            }
            return changeSetting(async () => {
                if (closed) throw new BoardError("Collection runtime is stopped.", 409);
                await waitForRun();
                request?.check();
                checkConfigVersion(input?.expectedConfigVersion);
                validateConfiguration(input);
                input = await effectiveSources(input);
                const guard = await access?.read("collector-settings");
                let persisted = false;
                try {
                    await bindSourceHost(session, input);
                    if (access) await access.validateCollectionSource(input);
                    let rootInfo;
                    try { rootInfo = await stat(sourceHost(input).historyRoot()); }
                    catch (error) {
                        if (hostPaths.missingLocalSource(input.appDbPath, error)) {
                            throw Object.assign(new BoardError("The metadata database was not found (ENOENT). Check the data.db path.", 422),
                                { code: "source_paths_invalid", cause: error.cause });
                        }
                        if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error;
                        throw new BoardError(`The session-state directory could not be opened (${error.code}). Check the source path and local access. The current connection is unchanged.`, 422);
                    }
                    if (!rootInfo.isDirectory()) throw new BoardError("Choose a session-state directory.", 422);
                    const discovered = await discoverCollectionSources(input, () => {
                        request?.check();
                        guard?.publish(() => {});
                    });
                    // Only an explicit change to token records mints or drops their approval. An ordinary save keeps the
                    // prior approval exactly as granted (never re-binding it to a newly selected account); a changed
                    // database path drops it.
                    let records;
                    if (input.usageRecords === true) {
                        const approving = sourceHost(input).windowsDatabase ? null : await usageRecordsAccount(sourceHost(input));
                        // First connection starts with token records on by default; without an identified account it
                        // connects the source and leaves them off. Every later request to turn them on stays strict.
                        if (!approving && !config) records = { usageRecords: false };
                        else if (!approving) throw Object.assign(new BoardError("WIRE can't identify the Copilot account for this source, so it won't read token records. You can keep them off and continue using the current connection.", 422), { code: "usage_account_unavailable" });
                        else records = { usageRecords: true, usageRecordsGrant: { file: usageIndexFile(sourceHost(input).databaseFile()), ...approving } };
                    } else if (input.usageRecords === false) records = { usageRecords: false };
                    else if (config?.usageRecords === true && config.appDbPath === input.appDbPath && config.sessionRoot === input.sessionRoot) {
                        let grant = config.usageRecordsGrant;
                        // An approval saved before WIRE named the GitHub user gains that name from the account it already names.
                        if (grant && typeof grant.account === "string" && grant.user === undefined) {
                            const found = await grantSignedInAccount(grant, sourceHost(input));
                            if (found) grant = { ...grant, user: grantUser(found.identity, found.row) };
                        }
                        records = { usageRecords: true, ...(grant ? { usageRecordsGrant: grant } : {}) };
                    } else records = config && Object.hasOwn(config, "usageRecords") ? { usageRecords: false } : {};
                    // A shorter window is saved only if every checked chat can continue from its saved position.
                    await narrowingCarry(input);
                    const verified = guard ? guard.publish(() => discovered) : discovered;
                    const persist = async () => {
                        request?.check();
                        request?.dispatched();
                        await mkdir(root, { recursive: true });
                        if (!config) {
                            const state = await loadBoardState(session);
                            await atomicJson(path.join(root, "before-dynamic-state.json"), state);
                        } else await copyFile(path.join(root, "config.json"), path.join(root, "previous-config.json"));
                        const { expectedConfigVersion, usageRecords: _records, ...preferences } = input;
                        const next = { ...preferences, ...records, schemaVersion: 1, approvedAt: dateNow(), sourceAdapter: verified.adapter };
                        if (config?.schemaVersion === SOURCE_AWARE_CONFIG || sourceAware(next, index, await committedStateOf(session))) next.schemaVersion = SOURCE_AWARE_CONFIG;
                        await atomicJson(path.join(root, "config.json"), next);
                        persisted = true;
                        // A CLI folder that changed or was removed starts from a fresh cursor; its kept records stay.
                        for (const origin of CLI_ORIGINS) if (config?.cliSources?.[origin]
                            && config.cliSources[origin].sessionRoot !== next.cliSources?.[origin]?.sessionRoot) {
                            for (const id of Object.keys(index.sources)) if (sessionOrigin(id) === origin) delete index.sources[id];
                        }
                        const previous = config;
                        shareSourceHost(input, next);
                        config = next; discovery = verified; discoveryAt = Date.now(); connected = true; lastError = null; lastFailure = null;
                        // A save that carries the app's approval over unchanged keeps its standing; only a new grant is re-read.
                        const carried = previous?.usageRecordsGrant && isDeepStrictEqual(previous.usageRecordsGrant, next.usageRecordsGrant)
                            && previous.appDbPath === next.appDbPath && previous.sessionRoot === next.sessionRoot;
                        if (!carried) usageRecordsLapsed = next.usageRecords === true && !(await usageRecordsGrantCurrent(next, sourceHost(next)));
                        else {
                            // A momentarily unreadable account list keeps the standing; a signed-out account never keeps it.
                            const signedIn = await grantAccountSignedIn(next.usageRecordsGrant, sourceHost(next));
                            if (signedIn !== null) usageRecordsLapsed = !signedIn;
                        }
                        if (access) authorizationReady = false;
                        const currentState = await loadBoardState(session);
                        // What Analyze, Search, Trends and reports show follows the saved choice at once, even with collection paused.
                        const visibility = { archived: next.archivedChats === true, deleted: next.deletedChats === true };
                        const cliVisibility = Object.fromEntries(Object.entries(next.cliSources ?? {}).map(([origin, entry]) => [origin, { deleted: entry.deletedChats === true }]));
                        const savedApp = { archived: currentState.chatVisibility?.archived === true, deleted: currentState.chatVisibility?.deleted === true };
                        if (!isDeepStrictEqual(savedApp, visibility) || !isDeepStrictEqual(currentState.cliChatVisibility ?? {}, cliVisibility)) {
                            await updateBoardState(session, state => { state.chatVisibility = visibility; state.cliChatVisibility = cliVisibility; state.evidenceRevision++; });
                        }
                        if (currentState.personalEvaluation) {
                            await updateBoardState(session, state => {
                                const source = assessmentSource(state, config);
                                if (JSON.stringify(state.personalEvaluation.source) !== JSON.stringify(source)) state.evidenceRevision++;
                                state.personalEvaluation.source = source;
                            });
                            invalidateAssessmentCache();
                        }
                    };
                    await (guard ? guard.admit(persist) : persist());
                    if (access) { await access.synchronizeCollection(config); authorizationReady = true; }
                    schedule();
                    return await (input.enabled && (!access || access.collectionAvailable())
                        ? run(true, false, request) : api.status());
                } catch (error) {
                    if (access && persisted) throw configurationOutcomeUnknown(error);
                    throw error;
                } finally { guard?.release(); }
            });
        },
        async setEnabled(enabled, expectedConfigVersion, admission) {
            const request = requestAdmission(admission);
            request?.check();
            if (access) {
                if (closed || typeof enabled !== "boolean" || !config) throw new BoardError("Connect a source before changing collection.", 422);
                checkConfigVersion(expectedConfigVersion);
                acquisitionEpoch++;
            }
            return changeSetting(async () => {
            if (closed) throw new BoardError("Collection runtime is stopped.", 409);
            if (typeof enabled !== "boolean" || !config) throw new BoardError("Connect a source before changing collection.", 422);
            clearTimeout(timer);
            await waitForRun();
            request?.check();
            checkConfigVersion(expectedConfigVersion);
            const next = { ...config, enabled };
            const guard = await access?.read("collector-settings");
            let persisted = false;
            try {
                const persist = async () => {
                    request?.check();
                    request?.dispatched();
                    await atomicJson(path.join(root, "config.json"), next);
                    persisted = true;
                    shareSourceHost(config, next);
                    config = next;
                    if (access) authorizationReady = false;
                };
                await (guard ? guard.admit(persist) : persist());
                if (access) { await access.synchronizeCollection(config); authorizationReady = true; }
            } catch (error) {
                if (access && persisted) throw configurationOutcomeUnknown(error);
                throw error;
            } finally { guard?.release(); }
            schedule();
            return api.status();
            });
        },
        collectNow(admission, expectedBasis) {
            if (updateFenced) return Promise.reject(updateBlocked());
            const request = requestAdmission(admission);
            request?.check();
            let expected;
            if (expectedBasis !== undefined) {
                if (!access || !expectedBasis || Object.getPrototypeOf(expectedBasis) !== Object.prototype
                    || Object.keys(expectedBasis).length !== 2 || !Object.hasOwn(expectedBasis, "generation") || !Object.hasOwn(expectedBasis, "configVersion")
                    || !Number.isSafeInteger(expectedBasis.generation) || expectedBasis.generation < 0
                    || typeof expectedBasis.configVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedBasis.configVersion)) {
                    throw Object.assign(new BoardError("The captured GitHub collection basis is invalid.", 422),
                        { code: "COLLECTION_EXPECTED_BASIS_INVALID" });
                }
                expected = Object.freeze({ ...expectedBasis });
            }
            assertExpectedBasis(expected);
            if (expected && manualCheck && (!manualCheckBasis || expected.configVersion !== manualCheckBasis.configVersion
                || expected.generation !== manualCheckBasis.generation)) {
                throw Object.assign(new BoardError("Another GitHub check does not carry this captured basis. No additional source check was started.", 409),
                    { code: "COLLECTION_EXPECTED_BASIS_CHANGED" });
            }
            // Manual callers share one reconciled cycle, never a possibly unreconciled background tail.
            if (!manualCheck) {
                manualCheckBasis = expected;
                manualCheck = changeSetting(async () => {
                    if (running) await running;
                    request?.check();
                    assertExpectedBasis(expected);
                    return run(true, true, request, expected);
                }).finally(() => { manualCheck = undefined; manualCheckBasis = undefined; });
            }
            return manualCheck.then(value => { request?.check(); return value; });
        },
        async status(revision) {
            const state = await loadBoardState(session);
            revision ??= state.revision;
            const activeIds = discovery ? new Set(discovery.roster.filter(r => r.eligible).map(r => r.sessionId)) : null;
            const sources = Object.entries(index.sources).filter(([id]) => !activeIds || activeIds.has(id)).map(([, value]) => value);
            const sum = read => sources.reduce((total, row) => total + (read(row) ?? 0), 0);
            const cursors = Object.entries(index.sources).map(([sessionId, value]) => ({ sessionId, ...value }));
            const coverageCursors = Object.entries(coverageRows()).map(([sessionId, value]) => ({ sessionId, ...value }));
            const history = historyStatus.coverage(discovery?.roster, coverageCursors, (state.evidence ?? []).map(row => row.sourceSessionId));
            for (const issue of history.issues) {
                if (credential(issue.name)) issue.name = "Copilot chat name withheld";
                if (issue.project && credential(issue.project)) issue.project = "Project name withheld";
            }
            const lastCheckedAt = lastCheck?.configVersion === (config ? hash(JSON.stringify(config)) : null) && lastCheck.startedAt > (index.lastCheckedAt ?? "")
                ? lastCheck.startedAt : index.lastCheckedAt;
            const checkedWindow = config && index.fingerprint === hash(JSON.stringify([config.appDbPath, config.sessionRoot, config.windowDays])) && lastCheckedAt
                ? { since: new Date(Date.parse(lastCheckedAt) - config.windowDays * 86400000).toISOString(), until: lastCheckedAt }
                : null;
            // A chat still being written stops checks that read it; that's routine while it lasts less than the settle time.
            const failure = Number.isSafeInteger(lastFailure?.repeats) && !lastFailure.nextCompletedAt
                ? { ...lastFailure, retrying: Date.now() - Date.parse(lastFailure.since) < SOURCE_CHANGE_SETTLE_MS } : lastFailure;
            return {
                state: closed ? "stopped" : !config ? "disconnected" : lastError && !failure?.retrying ? "error" : running ? "collecting" : config.enabled ? "collecting-on-interval" : "paused",
                connected, config, configVersion: config ? hash(JSON.stringify(config)) : null,
                sources: await sourcesStatus(state),
                usageRecordsReview: Boolean(config?.approved && !Object.hasOwn(config, "usageRecords") && !config.usageRecordsGrant),
                usageRecords: config?.usageRecords !== true ? "off"
                    : usageRecordsLapsed || !(typeof config.usageRecordsGrant?.account === "string" && config.usageRecordsGrant.account
                        && typeof config.usageRecordsGrant.file === "string") ? "approval-changed" : "on",
                recollection: { version: 1, mode: !access ? "explicit" : access.copilotOnly ? "new-only" : "unavailable",
                    ...(exactRecords === true && access?.copilotOnly ? { exactRecordsAvailable: true } : {}),
                    available: !closed && Boolean(config?.approved) && (!access || Boolean(access.copilotOnly
                        && config.enabled && authorizationReady && access.collectionAvailable())) },
                suggestedSource: config ? null : await detectSource(), error: lastError, lastFailure: failure,
                revision, deletionVersion: activityDeletionVersion(state), artifactRevision: state.artifactDeletion?.revision ?? 0,
                lastCheckedAt, lastNewDataAt: index.lastNewDataAt, checkedWindow,
                lastCheck, lastCheckWarning,
                backfill: index.backfill ?? null,
                responseTimingQualification: timingStatus(),
                interactionModelQualification: modelStatus(modelQualification ?? state.originalModelQualification),
                cadence: { pollSeconds: config?.pollSeconds ?? 5, reconciliationSeconds: 30, browserPollSeconds: 5 },
                metrics: { ...index.metrics, backlogBytes: sum(r => r.cursor?.backlogBytes), partialSources: sources.filter(r => r.cursor?.partialBytes).length,
                    truncatedSources: sources.filter(r => r.cursor?.droppedBytes).length, rotations: sum(r => r.cursor?.rotations),
                    malformedLines: sum(r => (r.cursor?.malformedLines ?? 0) + (r.backfill?.malformedLines ?? 0)),
                    oversizedLines: sum(r => (r.cursor?.oversizedLines ?? 0) + (r.backfill?.oversizedLines ?? 0)),
                    credentialExclusions: sum(r => r.diagnostics?.credentialExclusions),
                    unsupportedPromptContents: sum(r => r.diagnostics?.unsupportedPromptContents),
                    contextEvictions: sum(r => (r.diagnostics?.contextEvictions ?? 0) + (r.backfill?.contextEvictions ?? 0)) },
                discovery: discovery ? { ...discovery, sourceIdentity: undefined } : null, sourceErrors: discovery ? history.summary.unavailable : null,
                historyCoverage: discovery ? history.summary : null, historyIssues: history.issues,
                // The same plain line Collection status shows about chats WIRE couldn't read in full, or null.
                historyGap: discovery ? historyStatus.gapLine(history.summary) : null,
                cursors,
                limits: TAIL_LIMITS,
            };
        },
        async close() {
            if (closing) return closing;
            closed = true; clearTimeout(timer);
            releaseAuthorization?.();
            closing = (async () => {
                await settings;
                if (manualCheck) await manualCheck.catch(() => {});
                if (running) await running.catch(() => {});
                await workIqLog?.flush();
                controllers.delete(dir);
                try { await release(); }
                finally { timerScope?.emitDestroy(); }
            })();
            return closing;
        },
    };
    controllers.set(dir, api);
    releaseAuthorization = access?.subscribeCollection(schedule);
    schedule();
    return api;
}
