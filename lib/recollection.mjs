import { CLI_ADAPTER, discoverCliRoster, isManagedCliWorkIq, rawSessionId, sessionOrigin } from "./cli-sources.mjs";
import { isWorkIqTool } from "./graph-history.mjs";
import { SESSION_KEY } from "./cli-sources.mjs";
import { stat } from "node:fs/promises";
import { statSync } from "node:fs";
import path from "node:path";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { BoardError, exclusiveBoard, loadBoardState, stageEvidenceSnapshot, resolveDataDir } from "./store.mjs";
import { saveHistoryChecks, UNREADABLE_REASONS } from "./history-checks.mjs";
import { collectorFor, retainEvent, mergedRecords, collectionCoverage } from "./collector.mjs";
import { discoverSources, withCliSources } from "./source-discovery.mjs";
import { sourceHost } from "./source-host.mjs";
import { localCliOwnership, sourceMetadataStamp, SOURCE_CHANGE_RETRY_MS } from "./source-reader.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { readTail, sourceFileStamp, TAIL_LIMITS, LARGE_LINE_LIMITS } from "./collector-io.mjs";
import { extractScenarios, promptAnchors, managedErrorServers, qualifiedResultPaths, qualifiedRetrievalResults } from "./history.mjs";
import { extractGraphActivities } from "./graph-history.mjs";
import { deletionHash, recordUnits, filterDeletedRecords, filterDeletedEvents, activityDeletionVersion, eventIdentity, callIdentity, deletionMarkers } from "./deletion-identities.mjs";
import { textFindings } from "./privacy.mjs";
import { time } from "./time.mjs";
import { sourceCorrections } from "./recollection-corrections.mjs";
import { historyReadSteps } from "./history-read-steps.mjs";
import { retainedUsage, recoveredUsageMember, recoveredUsageStamp, recoveredUsageSource, withAnswer } from "./usage-receipts.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fingerprint = value => deletionHash(JSON.stringify(value));
const safeName = value => textFindings(String(value)).some(f => f.mandatory) ? "Chat name withheld" : value;
const limits = { sources: 128, bytes: TAIL_LIMITS.cycleBytes, records: 20000, extraProjectionPages: 4 };
export const RECOLLECTION_LIMITS = Object.freeze({ ...limits });
const exactMode = "verified-records-only";
const exactCoverage = "day-incomplete";
const exactMemberId = (storeKey, sourceId, c) => createHmac("sha256", storeKey)
    .update(JSON.stringify([exactMode, sourceId, c.toolCallId, c.startEventId, c.completionEventId])).digest("hex");
const exactCheckpointChanged = () => refused("RECOLLECTION_BASIS_CHANGED",
    "The selected chat needs a current, fully read collection checkpoint for verified-record recovery. Nothing was saved.");
const boundary = "Optional response captures and personal feedback stay deleted. Saved reports/comparisons, original Copilot files and source/capture settings stay unchanged. Missing, unsupported, anonymous local-only and HTTP diagnostic history cannot be recovered here.";

const refused = (code, message) => Object.assign(new BoardError(message, 409), { code });
const selectionChanged = () => refused("RECOLLECTION_SELECTION_CHANGED", "The selected chat or its source mapping changed. Preview again.");
function selectedSources(discovery, scope) {
    const roster = new Map(discovery.roster.map(row => [row.sessionId, row]));
    return scope.sourceSessionIds.map(id => {
        const source = roster.get(id);
        if (!source?.eligible) throw refused("RECOLLECTION_SELECTION_CHANGED",
            "A selected chat is no longer eligible in the approved local source. Preview again; nothing was recollected.");
        return { ...source, checkedAt: scope.window.until };
    });
}
function selectedSourceProof(discovery, rows) {
    if (!/^[a-f0-9]{64}$/.test(discovery.sourceIdentity ?? "")) throw selectionChanged();
    return fingerprint([discovery.adapter, discovery.schemaVersion, discovery.sourceIdentity, rows,
        ...(discovery.selectedCli ? [discovery.metadataStamp] : [])]);
}
const cliOwnerStamp = ({ profile, sourceIdentity }, workspaceStamp) => fingerprint([profile.state, profile.account?.id,
    profile.account?.host, profile.account?.login, profile.appClaimsSelected, sourceIdentity, workspaceStamp]);
// CLI chats join the app's list for a selection. A Windows CLI row never stands for a chat the current app list names.
function withCliRows(current, cliRows) {
    const listed = new Set(current.roster.map(row => row.sessionId));
    return cliRows.length ? { ...current, roster: [...current.roster,
        ...cliRows.filter(row => row.origin !== "cli-windows" || !listed.has(rawSessionId(row.sessionId)))] } : current;
}
async function discoverSelection(access, scope, verify = access.verify, expectedProof) {
    const files = sourceHost(access.config);
    if (access.newOnly && cliCorrection(scope) && !files.windowsDatabase) {
        await verify();
        const key = scope.sourceSessionIds[0], origin = sessionOrigin(key), selectedId = rawSessionId(key), entry = access.config.cliSources?.[origin];
        if (!entry || entry.paused) throw selectionChanged();
        const owner = localCliOwnership(files, selectedId);
        if (owner.profile.state !== "available") throw selectionChanged();
        const selected = await discoverCliRoster(origin, entry, { selectedId, appClaimsSelected: owner.profile.appClaimsSelected },
            { appSessionRoot: access.config.sessionRoot, selectedId });
        await verify();
        if (selected.roster.length !== 1 || selected.roster[0].sessionId !== key || !selected.workspaceStamp) throw selectionChanged();
        const discovery = { adapter: CLI_ADAPTER, schemaVersion: 1, sourceIdentity: owner.sourceIdentity, selectedCli: key,
            roster: selected.roster, checkedAt: scope.window.until, metadataStamp: cliOwnerStamp(owner, selected.workspaceStamp) };
        if (expectedProof !== undefined && expectedProof !== selectedSourceProof(discovery, selectedSources(discovery, scope))) throw selectionChanged();
        return discovery;
    }
    const app = await discoverSources(access.config);
    const cliRows = (await withCliSources(app, access.config)).roster.filter(row => row.origin);
    const proof = current => {
        const merged = withCliRows(current, cliRows);
        const observed = selectedSourceProof(merged, selectedSources(merged, scope));
        if (expectedProof !== undefined && observed !== expectedProof) throw selectionChanged();
        return observed;
    };
    return withCliRows(await discoverSources(access.config, { includeIdentity: true, ...(access.newOnly && { selection: { verify, proof } }) }), cliRows);
}

// The whole roster is used for coverage, not as the identity of a user-selected recovery.
function reviewedEffects({ discovery, assertCheckpoints, ...effects }) { return fingerprint(effects); }

async function recheckSelectedMetadata(access, scope, target, verify = access.verify) {
    if (!target.discovery.selectedCli && sourceMetadataStamp(sourceHost(access.config)) === target.discovery.metadataStamp) return;
    await verify();
    const current = await discoverSelection(access, scope, verify, target.selectedSourceProof);
    await verify();
    if (selectedSourceProof(current, selectedSources(current, scope)) !== target.selectedSourceProof) throw selectionChanged();
    target.discovery.metadataStamp = current.metadataStamp;
}

function checkSelectedSources(config, target) {
    const files = sourceHost(config);
    files.assertCurrent();
    const key = target.discovery.selectedCli;
    const stamp = key ? cliOwnerStamp(localCliOwnership(files, rawSessionId(key)),
        sourceFileStamp(statSync(path.join(path.dirname(files.historyFile(key)), "workspace.yaml")))) : sourceMetadataStamp(files);
    if (stamp !== target.discovery.metadataStamp) throw refused("RECOLLECTION_METADATA_CHANGED",
        "The Copilot source changed during validation. Preview again.");
    for (const [id, stamp, unavailable] of target.stamps) {
        let current;
        try { current = sourceFileStamp(statSync(files.historyFile(id))); }
        catch (error) {
            if (stamp === null && unavailable === error.code) continue;
            throw refused("RECOLLECTION_EFFECTS_CHANGED", "Selected source history is no longer available. Preview again.");
        }
        if (current !== stamp) throw refused("RECOLLECTION_EFFECTS_CHANGED", "Selected source history changed. Preview again.");
    }
}

function addMissingRecords(existing, incoming) {
    const records = new Map(existing.map(record => [record.scenarioId, record]));
    for (const next of incoming) {
        const prior = records.get(next.scenarioId);
        if (!prior) { records.set(next.scenarioId, next); continue; }
        if (prior.sourceSessionId !== next.sourceSessionId) throw new BoardError("Selected record ownership changed. Preview again.", 409);
        // A reviewed missing call is not permission to refresh its existing parent's prompt, timing or author.
        records.set(next.scenarioId, { ...prior, toolCalls: [...prior.toolCalls ?? [],
            ...next.toolCalls.map((call, i) => ({ ...call, order: (prior.toolCalls?.length ?? 0) + i + 1 }))],
            ...(next.graphActivities.length ? { graphActivities: [...prior.graphActivities ?? [], ...next.graphActivities] } : {}) });
    }
    return [...records.values()];
}

// What this check found for each saved call it couldn't fill, from what it read: which entries it
// couldn't use and why, whether it read to the end, and whether it saw a completion it couldn't verify
// (with the matching rule it broke). Reasons, rules and field names only, never a value.
function checkOutcomes(sourceSessionId, checkedAt, calls = [], largeEntries, readToEnd, malformedLines) {
    const relevant = largeEntries.filter(entry => entry.reason !== "unsupported-event"
        && (!entry.type || ["tool.execution_complete", "hook.start"].includes(entry.type)));
    const tooLarge = relevant.filter(entry => entry.reason === "entry-limit").length;
    const fields = [...new Set(relevant.flatMap(entry => entry.fields ?? []))].sort().slice(0, 8);
    const unreadable = relevant.length - tooLarge + malformedLines;
    const reasons = [...new Set([...relevant.filter(entry => entry.reason !== "entry-limit" && !entry.fields?.length)
        .map(entry => UNREADABLE_REASONS.has(entry.reason) ? entry.reason : "other"), ...malformedLines ? ["malformed-entry"] : []])].sort().slice(0, 8);
    return calls.map(({ toolCallId, completionSeen, rejection }) => ({ sourceSessionId, toolCallId, checkedAt, tooLarge, unreadable,
        ...(fields.length ? { fields } : {}), ...(reasons.length ? { reasons } : {}),
        ...(completionSeen && rejection ? { rejection } : {}),
        outcome: !readToEnd ? "incomplete" : completionSeen ? "unmatched" : tooLarge ? "entry-limit"
            : fields.length ? "unknown-fields" : unreadable ? "unreadable" : "not-found" }));
}

function validate(input, allowed) {
    if (!input || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new BoardError("Invalid recollection arguments.", 422);
}
function scopeFor(input, config, now, exactAvailable) {
    validate(input, ["sourceSessionIds", "from", "to", "timeContext", "restorePrompts", "correctExisting", "mode"]);
    if (Object.hasOwn(input, "mode") && (input.mode !== exactMode || !exactAvailable)) {
        throw new BoardError("Verified-record recovery is not available in this runtime.", 403);
    }
    if (input.correctExisting !== undefined && typeof input.correctExisting !== "boolean") throw new BoardError("Choose whether to review corrections to saved calls.", 422);
    if (typeof input.restorePrompts !== "boolean") throw new BoardError("Choose whether to restore original prompts.", 422);
    if (!Array.isArray(input.sourceSessionIds) || !input.sourceSessionIds.length || input.sourceSessionIds.length > limits.sources
        || input.sourceSessionIds.some(id => !SESSION_KEY.test(id)) || new Set(input.sourceSessionIds).size !== input.sourceSessionIds.length) {
        throw new BoardError(`Select between 1 and ${limits.sources} eligible local chats.`, 422);
    }
    if (input.mode === exactMode && (input.sourceSessionIds.length !== 1 || input.from !== input.to || input.restorePrompts || input.correctExisting)) {
        throw new BoardError("Verified-record recovery requires one chat, one day and missing calls only.", 422);
    }
    try {
        const context = time.normalize(input.timeContext);
        time.calendar(input.from); time.calendar(input.to);
        const bounds = time.range({ from: input.from, to: input.to }, context.timeZone);
        const window = { since: new Date(now - config.windowDays * 86400000).toISOString(), until: new Date(now).toISOString() };
        const since = new Date(Math.max(Date.parse(bounds.from), Date.parse(window.since))).toISOString();
        const until = new Date(Math.min(Date.parse(bounds.to) - 1, now)).toISOString();
        // Calls WIRE already saved can be checked on any selected day; the collection window limits only new activity.
        // Each chat's read keeps its own bounds (64 MiB of history, 32 MiB per check).
        const savedCalls = input.correctExisting === true && input.restorePrompts === false && input.mode !== exactMode
            && Date.parse(bounds.from) < Date.parse(since);
        const correctSince = savedCalls ? new Date(Date.parse(bounds.from)).toISOString() : since;
        if (correctSince > until) throw new Error("The selected dates do not overlap the already-approved collection window.");
        return { sourceSessionIds: [...input.sourceSessionIds].sort(), from: input.from, to: input.to, timeContext: context,
            restorePrompts: input.restorePrompts, ...(input.mode ? { mode: input.mode } : {}),
            ...(input.correctExisting ? { correctExisting: true } : {}), ...(savedCalls ? { correctSince } : {}), bounds, window, since, until };
    } catch (error) { throw new BoardError(error.message, 422); }
}

const cliCorrection = scope => scope.correctExisting && scope.sourceSessionIds.length === 1 && scope.from === scope.to
    && !scope.restorePrompts && sessionOrigin(scope.sourceSessionIds[0]) !== "app";
// One chat and one day can be read in consecutive bounded steps, including a review of an app chat's saved calls.
const continuable = (access, scope) => access.newOnly && scope.sourceSessionIds.length === 1
    && scope.from === scope.to && !scope.restorePrompts;
const contextLimit = () => new BoardError("This chat exceeds the bounded recovery context. No complete selection was prepared.", 413);
function trackOriginalIdentities(seen, raw) {
    for (const e of raw) {
        if (!["user.message", "tool.execution_start", "tool.execution_complete"].includes(e.type)) continue;
        const key = fingerprint(["event", e.id]), value = fingerprint(e);
        if (seen.events.has(key) && seen.events.get(key) !== value) seen.ambiguous = true;
        seen.events.set(key, value);
        if (e.type !== "user.message" && e.data?.toolCallId) {
            const call = fingerprint([e.type, e.data.toolCallId]);
            if (seen.calls.has(call) && seen.calls.get(call) !== key) seen.ambiguous = true;
            seen.calls.set(call, key);
        }
        if (seen.events.size > limits.records || seen.calls.size > limits.records) throw contextLimit();
    }
}
const ambiguousRead = () => refused("RECOLLECTION_EFFECTS_CHANGED", "Ambiguous call or event identities in the selected history. No continued recovery was prepared.");

async function scan(access, scope, state, carry) {
    const { config } = access;
    await access.verify();
    const discovery = await discoverSelection(access, scope, access.verify, carry?.proof);
    const sources = selectedSources(discovery, scope);
    const proof = selectedSourceProof(discovery, sources);
    let bytes = 0, stepBytes = limits.bytes, extraProjectionPages = limits.extraProjectionPages;
    const updates = [], availability = [], stamps = [], suppressedStarts = carry?.suppressedStarts ?? new Set();
    const usageReviews = new Map(), usageProofs = {}, answerMarks = [];
    let remainingUsageEvents = limits.records;
    const corrections = [], dependencies = [], checkpointChecks = [], historyChecks = [];
    const exact = scope.mode === exactMode;
    let unresolved = 0, checkpointConflicts = 0, continuedRead, exactResult;
    for (const source of sources) {
        await access.verify();
        const managedWorkIqEventIds = new Set(source.managedWorkIqEventIds ?? []);
        const diagnostics = carry?.diagnostics ?? { credentialExclusions: 0 };
        const context = scope.correctExisting || exact ? await access.correctionContext(source.sessionId) : null;
        if (exact && (!context || context.selectedBackfill || context.cursor.backlogBytes || context.cursor.partialBytes
            || context.cursor.droppedBytes || context.cursor.skipping)) throw exactCheckpointChanged();
        const cliReview = access.newOnly && cliCorrection(scope) && (carry?.cliReview ?? {});
        if (cliReview && (!context || context.selectedBackfill || context.cursor.offset > TAIL_LIMITS.initialFileBytes || context.cursor.backlogBytes || context.cursor.partialBytes
            || context.cursor.droppedBytes || context.cursor.skipping)) throw exactCheckpointChanged();
        // An app chat's saved-call review keeps what it has matched so far between reading steps.
        const appReview = !exact && !cliReview && scope.correctExisting && continuable(access, scope) && (carry?.appReview ?? {});
        const checkpointHash = exact || cliReview || appReview ? fingerprint(context?.proof ?? null) : null;
        if (carry && (exact || cliReview) && carry.checkpointHash !== checkpointHash) throw exactCheckpointChanged();
        if (carry && appReview && carry.checkpointHash !== checkpointHash) throw refused("RECOLLECTION_BASIS_CHANGED",
            "WIRE collected more of this chat between reading steps. Preview again.");
        const exactEvidence = exact && (carry?.exactEvidence ?? (await import("./exact-record-evidence.mjs")).createExactEvidence(
            source, scope, { deletion: state.deletion, checkpointEvents: context.events, existingRecords: state.evidence }));
        const qualification = scope.correctExisting && sourceCorrections({ state, source, scope: { ...scope, since: scope.correctSince ?? scope.since }, context, cliReview, appReview });
        if (context) { dependencies.push([source.sessionId, context.proof]); checkpointChecks.push(context.assertCurrent); }
        let info, cursor = carry?.cursor, events = carry?.events ?? [], problem, firstPromptEventId = carry?.firstPromptEventId;
        const largeEntries = carry?.largeEntries ?? [];
        const collected = state.importCoverage?.roster?.find(r => r.sessionId === source.sessionId && r.scanned && !r.error)?.cursor;
        const compareUsage = collected && !exact && !scope.restorePrompts && !scope.correctExisting && managedWorkIqEventIds.size
            && remainingUsageEvents && state.pseudonymKey && discovery.sourceIdentity;
        // Reviewing saved calls also finds which request wrote a counted prompt's answer; nothing else about the count changes.
        const markAnswers = collected && !exact && !scope.restorePrompts && scope.correctExisting && remainingUsageEvents;
        let usageEvents = carry ? carry.usageEvents : compareUsage || markAnswers ? [] : null;
        let usageBytes = carry?.usageBytes ?? 0;
        let contextBytes = carry?.contextBytes ?? 0;
        const pageable = continuable(access, scope);
        const seen = carry?.seen ?? { events: new Map(), calls: new Map(), ambiguous: false };
        try {
            const file = sourceHost(config).historyFile(source.sessionId);
            info = await stat(file);
            const before = sourceFileStamp(info);
            if ((exact || cliReview) && (context.cursor.offset !== info.size || context.cursor.logBytes !== info.size)) throw exactCheckpointChanged();
            if (carry && (!pageable || carry.proof !== proof || carry.stamp !== before)) throw selectionChanged();
            const nextPart = async () => {
                if (sourceFileStamp(await stat(file)) !== before) throw selectionChanged();
                if (info.size > TAIL_LIMITS.initialFileBytes || cursor.droppedBytes) {
                    throw new BoardError("This chat exceeds the 64 MiB history window. Its full selected day cannot be verified.", 413);
                }
                if ((carry?.steps ?? 0) >= 2) throw new BoardError("The three bounded reading steps did not cover this chat. No recovery was prepared.", 413);
                if (seen.ambiguous) throw ambiguousRead();
                if (cursor.offset <= (carry?.cursor.offset ?? 0)) throw contextLimit();
                if (cliReview || appReview) qualification.suspend();
                return { more: { proof, stamp: before, cursor, events, firstPromptEventId, diagnostics, suppressedStarts,
                    ...(exact ? { exactEvidence, checkpointHash } : {}), ...(cliReview ? { cliReview, checkpointHash } : {}),
                    ...(appReview ? { appReview, checkpointHash, largeEntries } : {}),
                    contextBytes, usageEvents, usageBytes, seen, steps: (carry?.steps ?? 0) + 1, totalBytes: (carry?.totalBytes ?? 0) + bytes },
                    discovery, selectedSourceProof: proof, stamps: [[source.sessionId, before]], ...(exact || cliReview || appReview && context ? { assertCheckpoints: context.assertCurrent } : {}),
                    progress: { bytesRead: bytes, totalBytesRead: (carry?.totalBytes ?? 0) + bytes,
                        offset: cursor.offset, remainingBytes: cursor.backlogBytes } };
            };
            // An app chat's saved-call review pages only within the bounds a continued read allows; past them it reports how far it read.
            const canPage = () => !appReview || info.size <= TAIL_LIMITS.initialFileBytes && !cursor?.droppedBytes && (carry?.steps ?? 0) < 2;
            do {
                await access.verify();
                if (pageable && canPage() && stepBytes - bytes <= 65536 + 512 + (cursor?.partialBytes ?? 0) && cursor?.backlogBytes > cursor.partialBytes) return nextPart();
                // A read needs room for its guards; less than that left in the step is the end of this step's reading.
                if (bytes >= stepBytes || pageable && stepBytes - bytes < 65536 + 512) { problem = "The bounded reread budget was reached; unscanned history is not included."; break; }
                const readBudget = Math.min(TAIL_LIMITS.chunkBytes, stepBytes - bytes);
                // A read that starts this step, or follows a large entry read whole in it, may take one large entry whole.
                const wide = bytes === 0 || stepBytes > limits.bytes;
                const tail = await readTail(file, source.sessionId, cursor, readBudget, {
                    completionMetadata: Boolean(qualification || exact), chargeGuards: pageable,
                    ...(qualification && !exact && !cliReview ? { largeLines: { extraBytes: Math.max(0, (wide ? LARGE_LINE_LIMITS.cycleBytes : stepBytes) - bytes - readBudget),
                        ...(wide ? { entryBytes: LARGE_LINE_LIMITS.entryBytes } : {}), verify: access.verify,
                        ...(appReview && canPage() ? { defer: true } : {}) } } : {}),
                    ...(cliReview ? { startAtBeginning: !cursor, fence: { identity: context.cursor.identity, endOffset: context.cursor.offset, anchor: context.cursor.anchor },
                        cliMetering: { extraBytes: limits.bytes - bytes - readBudget, verify: access.verify, correctCalls: true } } : {}),
                    ...(exact ? { nextProjectionPage: async () => {
                        if (extraProjectionPages === 0) return false;
                        extraProjectionPages--;
                        await new Promise(resolve => setImmediate(resolve));
                        await access.verify();
                        return true;
                    } } : {}),
                });
                if (tail.reset) throw new BoardError("Source history changed during preview. Preview again.", 409);
                bytes += tail.bytesRead;
                if (tail.deferred) return nextPart();
                if (wide && tail.largeEntryBytes && bytes + TAIL_LIMITS.chunkBytes > limits.bytes) stepBytes = LARGE_LINE_LIMITS.cycleBytes;
                if (tail.unverifiedCliLine) throw new BoardError("A large CLI entry could not be verified. No saved-call correction can be confirmed.", 422);
                if (exact) {
                    if (tail.cursor.identity !== context.cursor.identity || tail.cursor.droppedBytes || tail.reset) throw exactCheckpointChanged();
                    if (cursor && tail.cursor.offset === cursor.offset && tail.cursor.partialBytes === cursor.partialBytes
                        && readBudget === TAIL_LIMITS.chunkBytes && tail.cursor.backlogBytes > tail.cursor.partialBytes) {
                        throw new BoardError("An entry cannot be classified within a bounded read. No verified calls can be proposed.", 422);
                    }
                    exactEvidence.consume(tail);
                    cursor = tail.cursor;
                    continue;
                }
                // Without a complete readable prefix, the agent-created kickoff is not identifiable.
                if (!firstPromptEventId && tail.cursor.droppedBytes === 0
                    && tail.cursor.malformedLines === 0 && tail.cursor.oversizedLines === 0) {
                    firstPromptEventId = tail.events.find(event => event.type === "user.message")?.id;
                }
                const admittedEvents = filterDeletedEvents(tail.events, source.sessionId, state.deletion);
                if (usageEvents && (admittedEvents.length !== tail.events.length || admittedEvents.some((e, i) => e !== tail.events[i]))) usageEvents = null;
                const raw = access.newOnly ? admittedEvents : tail.events;
                if (pageable) trackOriginalIdentities(seen, raw);
                if (raw !== tail.events) {
                    const admitted = new Set(raw);
                    for (const event of tail.events) if (event.type === "tool.execution_start" && !admitted.has(event)
                        && event.timestamp >= scope.since && event.timestamp <= scope.until && typeof event.data?.toolCallId === "string") {
                        suppressedStarts.add(callIdentity(source.sessionId, event.data.toolCallId));
                    }
                }
                // A CLI records managed Work IQ by the connector's own GitHub-managed identity, as in live collection.
                if (source.origin) for (const event of raw) if (event.type === "tool.execution_start" && isManagedCliWorkIq(event.data)
                    && isWorkIqTool(event.data, true)) managedWorkIqEventIds.add(event.id);
                const errorServers = managedErrorServers(raw, events, managedWorkIqEventIds);
                const resultPaths = qualifiedResultPaths(raw, events, managedWorkIqEventIds);
                const retrievalResults = qualifiedRetrievalResults(raw, events, managedWorkIqEventIds);
                const toolMeterEvents = raw.some(e => e.type === "tool.execution_complete" && e.data?.toolUsage)
                    ? qualifiedResultPaths(raw, events, managedWorkIqEventIds, true) : undefined;
                if (qualification) bytes += await qualification.observe(tail, file, stepBytes - bytes, access,
                    e => retainEvent(e, diagnostics, { managedErrorServers: errorServers, resultPaths, retrievalResults }),
                    stepBytes > limits.bytes ? { entryBytes: LARGE_LINE_LIMITS.entryBytes } : {});
                if (qualification) largeEntries.push(...tail.recovery?.unreadLarge ?? []);
                const retained = raw.map(event => {
                    const kept = retainEvent(event, diagnostics, {
                        managedWorkIqEventIds, managedErrorServers: errorServers, resultPaths, retrievalResults, toolMeterEvents, sourceSessionId: source.sessionId, cliOrigin: Boolean(source.origin),
                        agentCreatedFirstMessage: source.promptCreation?.actor === "agent" && (!firstPromptEventId || event.id === firstPromptEventId),
                    });
                    const metering = kept ?? (usageEvents && ["session.usage_record","session.completion_receipt","session.shutdown","system.notification"].includes(event.type)
                        ? retainEvent(event, diagnostics, { metering: true }) : null);
                    if (metering && textFindings(JSON.stringify(metering)).some(f => f.mandatory)) {
                        usageEvents = null;
                        if (kept) diagnostics.credentialExclusions++;
                        return null;
                    }
                    if (usageEvents && metering) {
                        if (usageEvents.length < TAIL_LIMITS.maxContextEvents) {
                            usageEvents.push(metering);
                            if (!kept) usageBytes += Buffer.byteLength(JSON.stringify(metering));
                        } else usageEvents = null;
                    }
                    return kept;
                }).filter(Boolean);
                if (pageable) {
                    contextBytes += retained.reduce((n, e) => n + Buffer.byteLength(JSON.stringify(e)), 0);
                    if (contextBytes > limits.bytes || events.length + retained.length > limits.records || suppressedStarts.size > limits.records) throw contextLimit();
                    // Shared entries are the same objects as in the call review. Only its extra
                    // receipt fields count again; losing optional metering must not block a call.
                    if (usageEvents && contextBytes + usageBytes > limits.bytes) usageEvents = null;
                }
                for (const event of retained) events.push(event);
                const previous = cursor?.offset;
                cursor = tail.cursor;
                if (cursor.offset === previous && (!pageable || cursor.backlogBytes <= cursor.partialBytes)) break;
            } while (cursor.backlogBytes > cursor.partialBytes);
            if (carry && seen.ambiguous) throw ambiguousRead();
            if (!exact && carry && (cursor.backlogBytes || cursor.droppedBytes || cursor.malformedLines || cursor.oversizedLines && !cliReview && !appReview
                || diagnostics.credentialExclusions || diagnostics.unsupportedPromptContents)) {
                throw new BoardError(`Cannot verify the selected day: ${cursor.backlogBytes} unread bytes, ${cursor.malformedLines} malformed and ${cursor.oversizedLines} oversized entries, ${diagnostics.credentialExclusions} privacy exclusions and ${diagnostics.unsupportedPromptContents ?? 0} unsupported prompts. Nothing can be confirmed.`, 422);
            }
            if (carry) continuedRead = { bytesRead: bytes, totalBytesRead: carry.totalBytes + bytes, steps: carry.steps + 1, remainingBytes: 0 };
            if (sourceFileStamp(await stat(file)) !== before) throw new BoardError("Source history changed during preview. Preview again.", 409);
            if (exact) {
                if (problem || cursor.offset !== context.cursor.offset || cursor.anchor !== context.cursor.anchor || cursor.backlogBytes || cursor.skipping) throw exactCheckpointChanged();
                exactResult = exactEvidence.finish();
                updates.push(...exactResult.records);
            }
            stamps.push([source.sessionId, before]);
        } catch (error) {
            access.check();
            if (error.code?.startsWith("wire_access_") || error.code === "session_expired") throw error;
            if (exact || carry || error instanceof BoardError && (error.status === 409 || error.status === 413)) throw error;
            if (!(error instanceof BoardError) && !["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error;
            problem = error instanceof BoardError ? error.message : `Local history unavailable (${error.code}).`;
            events = [];
            stamps.push([source.sessionId, info ? sourceFileStamp(info) : null, error.code ?? error.message]);
        }
        const partialWindow = Boolean(problem || cursor?.droppedBytes || cursor?.malformedLines
            || cursor?.oversizedLines || diagnostics.credentialExclusions || diagnostics.unsupportedPromptContents);
        let missingResults = 0;
        if (!exact) {
            const existing = promptAnchors(state.evidence, source.sessionId);
            // Dates before the collection window check saved calls only; they never add new activity.
            const newActivity = scope.since <= scope.until;
            const work = newActivity ? extractScenarios(events, source, scope.since, scope.until, { partialWindow, retainedEvents: true, existingPromptAnchors: existing })
                : { scenarios: [], missingResults: 0 };
            const graph = newActivity ? extractGraphActivities(events, source, { since: scope.since, until: scope.until, partialWindow }) : { scenarios: [] };
            updates.push(...work.scenarios, ...graph.scenarios);
            missingResults = work.missingResults;
            if (compareUsage && usageEvents && !partialWindow && !cursor?.backlogBytes && !cursor?.partialBytes && !seen.ambiguous
                && collected.identity === cursor.identity && collected.offset === cursor.offset && collected.anchor === cursor.anchor
                && usageEvents.some(e => e.type === "session.usage_record")) {
                const since = Date.parse(scope.since), until = Date.parse(scope.until);
                const inScope = at => { const ms = Date.parse(at); return ms >= since && ms <= until; };
                for (const r of work.scenarios) {
                    if (usageEvents.length > remainingUsageEvents) break;
                    if (existing.has(r.userPrompt?.sourceEventId) || !r.toolCalls?.length || !inScope(r.userPrompt.sourceTimestamp)
                        || !r.toolCalls.every(c => c.completionEventId && inScope(c.startedAt) && inScope(c.completedAt)
                            && c.promptLink?.version === 1 && c.promptLink.promptEventId === r.userPrompt.sourceEventId
                            && managedWorkIqEventIds.has(c.startEventId))) continue;
                    remainingUsageEvents -= usageEvents.length;
                    const calls = retainedUsage(usageEvents, r, false, undefined, { withinReview: inScope });
                    if (calls?.length && calls.every(c => inScope(c.at))
                        && r.toolCalls.every(t => calls.some(c => c.linkedToolStarts?.includes(t.startEventId)))) {
                        usageReviews.set(r.scenarioId, recoveredUsageStamp(state.pseudonymKey,
                            recoveredUsageSource(discovery.sourceIdentity, config, source, collected), r, calls));
                    }
                }
            }
            // An oversized entry alone doesn't stop this: the exchange's own reading refuses any gap that could hide a charge.
            if (markAnswers && usageEvents && !problem && !cursor?.droppedBytes && !cursor?.malformedLines && !cursor?.backlogBytes && !cursor?.partialBytes
                && !diagnostics.credentialExclusions && !diagnostics.unsupportedPromptContents && !seen.ambiguous
                && collected.identity === cursor.identity && collected.offset === cursor.offset && collected.anchor === cursor.anchor) {
                const inScope = at => { const ms = Date.parse(at); return ms >= Date.parse(scope.since) && ms <= Date.parse(scope.until); };
                for (const saved of state.evidence) {
                    if (saved.sourceSessionId !== source.sessionId || !saved.usageCalls?.length || saved.usageCalls.some(c => c.answer === true)
                        || !inScope(saved.userPrompt?.sourceTimestamp)) continue;
                    if (usageEvents.length > remainingUsageEvents) break;
                    remainingUsageEvents -= usageEvents.length;
                            const usageCalls = withAnswer(saved.usageCalls, retainedUsage(usageEvents, saved, false, undefined,
                        // A gap marker has no time of its own; whether it can hide a charge is the exchange reading's decision.
                        { withinReview: at => at === undefined || inScope(at) }));
                    if (usageCalls) answerMarks.push({ scenarioId: saved.scenarioId, before: fingerprint(saved.usageCalls), usageCalls });
                }
            }
        }
        if (qualification) {
            const result = qualification.finish(problem ? null : cursor);
            if (!problem) corrections.push(...result.changes);
            unresolved += result.unresolved + (problem ? result.changes.length : 0);
            checkpointConflicts += result.checkpointConflicts;
            historyChecks.push(...checkOutcomes(source.sessionId, scope.window.until, result.unresolvedCalls, largeEntries,
                !problem && cursor && !cursor.backlogBytes && !cursor.droppedBytes, cursor?.malformedLines ?? 0));
        }
        availability.push({ sourceSessionId: source.sessionId, name: safeName(source.name), problem: problem ?? null,
            droppedBytes: cursor?.droppedBytes ?? 0, unreadBytes: cursor?.backlogBytes ?? 0,
            malformedLines: cursor?.malformedLines ?? 0, oversizedLines: cursor?.oversizedLines ?? 0,
            credentialExclusions: diagnostics.credentialExclusions,
            ...(diagnostics.unsupportedPromptContents ? { unsupportedPromptContents: diagnostics.unsupportedPromptContents } : {}),
            ...(exact ? {} : { missingResults }) });
    }
    const currentUnits = (state.evidence ?? []).flatMap(recordUnits);
    const currentAliases = new Map(currentUnits.flatMap(unit => unit.aliases.map(alias => [alias, unit])));
    const parents = exact && new Map(state.evidence.map(row => [row.scenarioId, row]));
    const usedEnds = exact && new Set(currentUnits.filter(unit => unit.family === "toolCalls" && unit.item.completionEventId)
        .map(unit => eventIdentity(unit.record.sourceSessionId, unit.item.completionEventId)));
    const deleted = deletionMarkers(state.deletion?.identities);
    const deletedEvents = deletionMarkers(state.deletion?.events), deletedCalls = deletionMarkers(state.deletion?.contextCalls);
    const promptAuthorizations = structuredClone(state.deletion?.promptAuthorizations ?? {});
    const selectedAliases = new Set(), selected = [];
    const restoredPrompts = new Set();
    let alreadyPresent = 0, unsupported = 0, reauthorized = 0, toolCalls = 0, graphRecords = 0, promptOnly = 0, excludedDeleted = 0;
    for (const record of mergedRecords([], updates)) {
        const parent = exact && parents.get(record.scenarioId);
        const incompatibleParent = parent && (parent.sourceSessionId !== record.sourceSessionId
            || parent.userPrompt?.sourceEventId !== record.userPrompt?.sourceEventId
            || parent.userPrompt?.sourceTimestamp !== record.userPrompt?.sourceTimestamp
            || parent.userPrompt?.text !== record.userPrompt?.text);
        const next = { ...record, toolCalls: [], graphActivities: [] };
        const purgedPrompts = [record.userPrompt, ...record.followUpPrompts ?? []].filter(prompt =>
            scope.restorePrompts && prompt?.sourceEventId && typeof prompt.text === "string" && prompt.text.length
            && deletedEvents.has(eventIdentity(record.sourceSessionId, prompt.sourceEventId)));
        for (const unit of recordUnits(record)) {
            const at = Date.parse(unit.at);
            if (unit.local || !["toolCalls", "graphActivities"].includes(unit.family) || !Number.isFinite(at)
                || at < Date.parse(scope.since) || at > Date.parse(scope.until)) { unsupported++; continue; }
            const existing = unit.aliases.map(id => currentAliases.get(id)).find(Boolean);
            if (existing) {
                const oldPrompts = [existing.record.userPrompt, ...existing.record.followUpPrompts ?? []];
                if (!purgedPrompts.some(prompt => !oldPrompts.some(old => old?.sourceEventId === prompt.sourceEventId && old.text === prompt.text))) {
                    alreadyPresent++; continue;
                }
                promptOnly++;
            }
            if (exact && (incompatibleParent || usedEnds.has(eventIdentity(record.sourceSessionId, unit.item.completionEventId)))) {
                unsupported++; continue;
            }
            const wasDeleted = unit.aliases.some(id => deleted.has(id));
            if (access.newOnly && (wasDeleted || deletedCalls.has(callIdentity(record.sourceSessionId, unit.item.toolCallId)))) {
                excludedDeleted++;
                continue;
            }
            if (unit.aliases.some(id => selectedAliases.has(id))) throw new BoardError("Source records have ambiguous duplicate identities. Nothing was recollected.", 409);
            unit.aliases.forEach(id => selectedAliases.add(id));
            if (wasDeleted) reauthorized++;
            if (unit.family === "toolCalls") toolCalls++; else graphRecords++;
            next[unit.family].push({ ...(existing?.item ?? unit.item), recollection: { previouslyDeleted: wasDeleted, promptOnly: Boolean(existing) } });
            for (const prompt of purgedPrompts) {
                const id = eventIdentity(record.sourceSessionId, prompt.sourceEventId);
                restoredPrompts.add(id);
                promptAuthorizations[id] = [...new Set([...(promptAuthorizations[id] ?? []), ...unit.aliases])].sort();
            }
        }
        if (next.toolCalls.length || next.graphActivities.length) selected.push(next);
        if (usageReviews.has(record.scenarioId) && next.toolCalls.length === record.toolCalls.length
            && next.toolCalls.every(c => !c.recollection.previouslyDeleted && !c.recollection.promptOnly)) {
            usageProofs[recoveredUsageMember(state.pseudonymKey, record)] = usageReviews.get(record.scenarioId);
        }
    }
    const records = toolCalls + graphRecords;
    if (records > limits.records) throw new BoardError("This recollection exceeds the 20,000-record bound. Choose fewer chats or a shorter period.", 413);
    const identities = [...selectedAliases].sort();
    const deletion = state.deletion ? { ...state.deletion, promptAuthorizations,
        identities: state.deletion.identities.filter(id => !selectedAliases.has(id)) } : undefined;
    const cleaned = filterDeletedRecords(selected, deletion);
    let exactMembers;
    if (exact) {
        if (!/^[a-f0-9]{64}$/.test(state.pseudonymKey ?? "")) throw new BoardError("Verified-record receipt identity is unavailable.", 409);
        exactMembers = cleaned.flatMap(recordUnits).map(unit => {
            if (unit.family !== "toolCalls" || unit.local || unit.aliases.length !== 2) throw ambiguousRead();
            const c = unit.item;
            return { memberId: exactMemberId(state.pseudonymKey, unit.record.sourceSessionId, c),
                tool: c.tool, startedAt: c.startedAt, outcome: c.reportedOutcome };
        });
        if (exactMembers.length !== records || new Set(exactMembers.map(m => m.memberId)).size !== records) throw ambiguousRead();
        if (records > 32) throw new BoardError("At most 32 individually verified calls can be reviewed at once. No selection was prepared.", 413);
    }
    if (records + corrections.length > limits.records) throw new BoardError("Choose a smaller recovery selection.", 413);
    if (corrections.length > 32) throw new BoardError("Review at most 32 saved-call corrections at once. Choose fewer chats or a shorter period.", 413);
    return { records: cleaned, identities, promptAuthorizations, availability, stamps, corrections, dependencies, selectedSourceProof: proof, historyChecks,
        ...(Object.keys(usageProofs).length ? { usageProofs } : {}), ...(answerMarks.length ? { answerMarks } : {}),
        ...(exact ? { exactMembers, omittedRegions: exactResult.omittedRegions, witness: exactResult.witness } : {}),
        ...(continuedRead ? { continuedRead } : {}),
        assertCheckpoints: () => checkpointChecks.forEach(check => check()), counts: {
        records: records + corrections.length, reauthorized, newRecords: records - reauthorized - promptOnly, promptOnly, restoredPrompts: restoredPrompts.size,
        toolCalls, graphRecords, alreadyPresent: Math.max(0, alreadyPresent - corrections.length), unsupported, savedReports: state.exports.length,
        ...(exact ? { proposed: records, added: 0, excluded: exactResult.excluded + alreadyPresent + excludedDeleted + unsupported,
            unknown: exactMembers.filter(m => m.outcome === "unknown").length } : {}),
        ...(scope.correctExisting ? { verifiedCompletions: corrections.filter(c => c.kind === "completion").length,
            verifiedMetadata: corrections.filter(c => c.kind === "metadata").length,
            verifiedStops: corrections.filter(c => c.kind === "stopped").length, unresolved, checkpointConflicts } : {}),
        ...(access.newOnly ? { excludedDeleted, suppressedSourceStarts: suppressedStarts.size } : {}) },
        discovery: { ...discovery, checkedAt: scope.window.until, roster: discovery.roster.map(source => ({ ...source, checkedAt: scope.window.until })) } };
}

export function createRecollectionController(session, { now = Date.now, onCommitted, coordinateRecorder = work => work(), beforeSave, exactRecords = false, readSlot = {} } = {}) {
    const previews = new Map();
    const collector = () => {
        const value = collectorFor(session);
        if (!value) throw new BoardError("Collection runtime is unavailable. Nothing was recollected.", 503);
        return value;
    };
    const coordinate = work => coordinateRecorder(() => collector().exclusiveActivity(work));
    const steps = historyReadSteps(readSlot, now, id => previews.delete(id)), discardRead = steps.discard;
    const invalidRead = () => refused("RECOLLECTION_PREVIEW_EXPIRED", "This reading step is no longer available. Preview again.");
    function checkWindow(at, config) {
        if (!Number.isFinite(at) || at < now() - config.windowDays * 86400000) {
            throw refused("RECOLLECTION_EFFECTS_CHANGED", "The selection is no longer inside the approved window. Preview again.");
        }
    }
    function nextStep(owner, input, phase) {
        validate(input, ["operationId", "continuation", "mode"]);
        if (!uuid.test(input.operationId) || !uuid.test(input.continuation) || input.mode !== steps.active?.scope.mode) {
            throw new BoardError("This step is unavailable to this panel. It was not repeated.", 409);
        }
        return steps.take(owner, input, phase);
    }
    function holdPage(entry, phase, part) {
        if (entry.expires <= now()) throw invalidRead();
        return { ...steps.hold(entry, phase, part), ...(entry.scope.mode === exactMode ? { mode: exactMode, coverage: exactCoverage } : {}) };
    }
    function guardedStep(access, entry) {
        if (!entry) return access;
        const check = () => {
            access.check();
            if (steps.active !== entry || entry.expires <= now()) throw invalidRead();
            checkWindow(entry.preview?.oldestUnitAt ?? Date.parse(entry.scope.until), access.config);
        };
        check();
        if (entry.generation !== access.generation || entry.configHash !== fingerprint(access.config)) throw selectionChanged();
        return { ...access, check, verify: async () => { check(); await access.verify(); check(); } };
    }
    const readable = state => { if (state.deletion?.pending) throw new BoardError("Finish the existing sealed deletion cleanup before recollecting.", 409); };
    async function publishPage(access, scope, revision, part, entry, phase) {
        await recheckSelectedMetadata(access, scope, part);
        return exclusiveBoard(session, current => {
            readable(current); access.check();
            if (current.revision !== revision) throw refused("RECOLLECTION_BASIS_CHANGED", "Saved activity changed. Preview again.");
            checkSelectedSources(access.config, part);
            part.assertCheckpoints?.();
            return holdPage(entry, phase, part);
        }, { readOnly: true });
    }
    const publicReceipt = ({ ownerHash, receiptHash, usageProofs, ...value }) => value;
    const allowed = (entry, owner, token) => entry.ownerHash === deletionHash(owner)
        || typeof token === "string" && /^[a-f0-9]{64}$/.test(token) && entry.receiptHash === deletionHash(token);
    function prune(owner) {
        for (const [id, entry] of previews) if (entry.owner === owner || entry.expires < now()) previews.delete(id);
    }
    return {
        async sources(owner, ticket) {
            return coordinate(async () => {
            const access = await collector().openRecollectionScope(owner, ticket, "sources");
            const { config } = access;
            // The Copilot app saves its chats while it runs, so this list can overlap a write. Read it again from scratch a few
            // times, as collection does, and refuse it only if the writes keep overlapping. Nothing is written either way.
            for (let attempt = 0; ; attempt++) {
            await access.verify();
            const app = await discoverSources(config), discovery = await withCliSources(app, config);
            const sources = await Promise.all(discovery.roster.filter(row => row.eligible).map(async row => {
                access.check();
                let available = true;
                try { available = (await stat(sourceHost(config).historyFile(row.sessionId))).isFile(); }
                catch (error) { if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error; available = false; }
                return { sourceSessionId: row.sessionId, name: safeName(row.name), available, ...(row.origin ? { sourceOrigin: row.origin } : {}) };
            }));
            await access.verify();
            // CLI discovery and the file checks take seconds, and the app writes its database far more often than its chat
            // list changes. A write in between only matters if the app's eligible chats changed: read them again and compare.
            const eligible = value => JSON.stringify(value.roster.filter(row => row.eligible).map(row => row.sessionId).sort());
            const unchanged = sourceMetadataStamp(sourceHost(config)) === app.metadataStamp
                || eligible(await discoverSources(config)) === eligible(app);
            if (!unchanged) {
                if (attempt < SOURCE_CHANGE_RETRY_MS.length) { await wait(SOURCE_CHANGE_RETRY_MS[attempt]); continue; }
                throw Object.assign(new BoardError("The Copilot app kept saving changes to its chats while WIRE read the list, even after WIRE read it again.", 409),
                    { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "source-list" });
            }
            return { sources, ...(access.newOnly ? { newOnly: true, correctionsAvailable: typeof access.correctionContext === "function",
                ...(exactRecords === true ? { exactRecordsAvailable: true } : {}) } : {}), windowDays: config.windowDays, since: new Date(now() - config.windowDays * 86400000).toISOString(),
                until: new Date(now()).toISOString(), excludedSources: discovery.roster.length - sources.length,
                skippedSources: discovery.counts.skippedByLimit, boundary, limits };
            }
            });
        },
        async preview(owner, input, ticket) {
            return coordinate(async () => {
                const resuming = Object.hasOwn(input ?? {}, "continuation");
                const entry = resuming ? nextStep(owner, input, "reading") : null;
                if (!resuming) discardRead(owner);
                try {
                    const access = guardedStep(await collector().openRecollectionScope(owner, ticket, "preview"), entry);
                    const { config } = access;
                    if (!entry && access.newOnly && input?.restorePrompts !== false) throw new BoardError("History recovery preserves deleted prompts.", 422);
                    const state = await loadBoardState(session, { readOnly: true });
                    readable(state);
                    if (entry && state.revision !== entry.revision) throw refused("RECOLLECTION_BASIS_CHANGED", "Saved activity changed. Preview again.");
                    const scope = entry?.scope ?? scopeFor(input, config, now(), access.newOnly && exactRecords === true);
                    if (scope.correctExisting && !access.newOnly) throw new BoardError("Correcting saved calls requires guarded recovery.", 403);
                    const target = await scan(access, scope, state, entry?.carry);
                    await access.verify();
                    if (target.more) {
                        if (!entry) prune(owner);
                        return await publishPage(access, scope, state.revision, target, entry ?? { owner, scope, revision: state.revision, generation: access.generation,
                            configHash: fingerprint(config), operationId: randomUUID(), expires: Date.parse(scope.window.until) + 120000 },
                        "reading");
                    }
                    await recheckSelectedMetadata(access, scope, target);
                    const published = await exclusiveBoard(session, current => {
                        readable(current);
                        access.check();
                        if (current.revision !== state.revision) throw new BoardError("Saved activity changed. Preview again.", 409);
                        checkSelectedSources(config, target);
                        target.assertCheckpoints();
                        prune(owner);
                        if (previews.size >= 128) throw new BoardError("Too many active recollection previews. Close unused panels.", 429);
                        const exact = scope.mode === exactMode;
                        const operationId = entry?.operationId ?? randomUUID(), receiptToken = randomBytes(32).toString("hex"),
                            expires = entry?.expires ?? (exact ? Date.parse(scope.window.until) : now()) + 120000;
                        if (expires <= now()) throw invalidRead();
                        // The fixed scope can start on the rolling boundary. Qualify the actual
                        // proposed units, not the age of an otherwise empty part of that day.
                        const oldestUnitAt = entry || exact ? target.records.flatMap(recordUnits).reduce((at, unit) =>
                            Math.min(at, Date.parse(unit.at), exact ? Date.parse(unit.record.userPrompt?.sourceTimestamp) : at),
                        Date.parse(scope.until)) : null;
                        if (entry || exact) checkWindow(oldestUnitAt, config);
                        if (entry) discardRead(owner, operationId);
                        previews.set(operationId, { owner, scope, expires, generation: access.generation, revision: state.revision, configHash: fingerprint(config),
                            continued: !!entry, continuedStamp: entry || exact ? target.stamps[0][1] : null, oldestUnitAt,
                            selectedSourceProof: target.selectedSourceProof, targetHash: reviewedEffects(target), receiptHash: deletionHash(receiptToken),
                            // Preview only reads. What it found is recorded for the cards on Confirm, never on Cancel.
                            ...(scope.correctExisting && target.historyChecks.length ? { historyChecks: target.historyChecks } : {}) });
                        return { operationId, receiptToken, scope, expiresAt: new Date(expires).toISOString(),
                            ...(entry ? { continued: true, progress: target.continuedRead } : {}),
                            counts: target.counts, availability: target.availability, boundary,
                            ...(exact ? { mode: exactMode, coverage: exactCoverage, exactMembers: target.exactMembers, omittedRegions: target.omittedRegions } : {}),
                            ...(scope.correctExisting ? { correctable: target.corrections.map(({ scenarioId, toolCallId, kind, next }) =>
                                ({ scenarioId, toolCallId, kind, tool: next.tool, startedAt: next.startedAt,
                                    ...(cliCorrection(scope) && kind === "completion" ? { completedAt: next.completedAt, durationMs: next.durationMs,
                                        returnedTextBytes: next.returnedTextBytes } : {}),
                                    ...(kind === "stopped" && next.stoppedEvidence?.reason ? { stopReason: next.stoppedEvidence.reason } : {}),
                                    fromOutcome: kind === "completion" || kind === "stopped" ? "unknown" : next.reportedOutcome, toOutcome: next.reportedOutcome })),
                                stillMissing: target.historyChecks.map(({ sourceSessionId, toolCallId, outcome, tooLarge, unreadable, fields, reasons, rejection }) =>
                                    ({ sourceSessionId, toolCallId, outcome, tooLarge, unreadable, ...(fields ? { fields } : {}),
                                        ...(reasons ? { reasons } : {}), ...(rejection ? { rejection } : {}) })) } : {}) };
                    }, { readOnly: true });
                    return published;
                } catch (error) { if (entry) discardRead(owner, entry.operationId); throw error; }
            });
        },
        async confirm(owner, input, ticket) {
            const resuming = Object.hasOwn(input ?? {}, "continuation");
            validate(input, resuming ? ["operationId", "continuation", "mode"] : ["operationId", "confirmed", "mode"]);
            if (!uuid.test(input.operationId) || !resuming && input.confirmed !== true) throw new BoardError("Explicit recollection confirmation is required.", 422);
            return coordinate(async () => {
                const observed = await loadBoardState(session, { readOnly: true });
                readable(observed);
                const prior = observed.recollection?.operations?.[input.operationId];
                if (prior) {
                    if (!allowed(prior, owner)) throw new BoardError("Recollection belongs to another panel.", 403);
                    if (prior.mode !== input.mode) throw new BoardError("This operation already has a receipt for a different recovery mode. Check its original result.", 409);
                    return publicReceipt(prior);
                }
                const entry = resuming ? nextStep(owner, input, "verifying") : null;
                const preview = entry?.preview ?? previews.get(input.operationId);
                if (!preview || preview.owner !== owner) throw new BoardError("Recollection preview is unavailable. Preview and confirm again; nothing was replayed.", 409);
                if (preview.scope.mode !== input.mode || input.mode === exactMode && exactRecords !== true) throw selectionChanged();
                previews.delete(input.operationId);
                try {
                    const access = guardedStep(await collector().openRecollectionScope(owner, ticket, "confirm"), entry), { config } = access;
                    if (preview.expires <= now()) throw refused("RECOLLECTION_PREVIEW_EXPIRED", "The preview expired. Preview again.");
                    if (preview.generation !== access.generation || observed.revision !== preview.revision || fingerprint(config) !== preview.configHash) throw refused("RECOLLECTION_BASIS_CHANGED", "Evidence, source approval or preview changed. Preview again.");
                    if (preview.continued || preview.scope.mode === exactMode) {
                        checkWindow(preview.oldestUnitAt, config);
                        if (sourceFileStamp(await stat(sourceHost(config).historyFile(preview.scope.sourceSessionIds[0]))) !== preview.continuedStamp) throw selectionChanged();
                    }
                    const target = await scan(access, preview.scope, observed, entry?.carry);
                    await access.verify();
                    if (target.more) {
                        if (!preview.continued || target.more.proof !== preview.selectedSourceProof) throw selectionChanged();
                        return await publishPage(access, preview.scope, preview.revision, target, entry ?? { owner, scope: preview.scope,
                            expires: preview.expires, operationId: input.operationId, generation: preview.generation, configHash: preview.configHash, preview }, "verifying");
                    }
                    await recheckSelectedMetadata(access, preview.scope, target);
                    if (target.selectedSourceProof !== preview.selectedSourceProof) throw selectionChanged();
                    const currentSince = now() - config.windowDays * 86400000;
                    if (reviewedEffects(target) !== preview.targetHash || target.records.flatMap(recordUnits).some(unit => Date.parse(unit.at) < currentSince)) {
                        throw refused("RECOLLECTION_EFFECTS_CHANGED", "Selected source history or the approved window changed. Preview again.");
                    }
                    // So the card can say what this check found instead of offering it again. WIRE's own bookkeeping,
                    // not saved activity; if it can't be written, the card keeps its offer.
                    const recordFindings = async () => !preview.historyChecks?.length ? 0
                        : saveHistoryChecks(resolveDataDir(session), preview.historyChecks).then(() => preview.historyChecks.length, () => 0);
                    if (!target.counts.records) {
                        if (!preview.historyChecks?.length) throw new BoardError("No available new or deleted request records match. Nothing recollected.", 422);
                        return { operationId: input.operationId, phase: "complete", counts: target.counts, findingsRecorded: await recordFindings() };
                    }
                    const committed = await access.admit(() => exclusiveBoard(session, async (state, save) => {
                        readable(state);
                        access.check();
                        if (state.revision !== preview.revision) throw refused("RECOLLECTION_BASIS_CHANGED", "Saved activity changed. Preview again.");
                        const at = new Date(now()).toISOString();
                        const selected = new Set(target.identities);
                        if (state.deletion && !access.newOnly) state.deletion = { ...state.deletion, epoch: activityDeletionVersion(state) + 1,
                            identities: state.deletion.identities.filter(id => !selected.has(id)), promptAuthorizations: target.promptAuthorizations };
                        const records = target.records.map(record => ({ ...record,
                            toolCalls: record.toolCalls.map(item => ({ ...item, recollection: { ...item.recollection, operationId: input.operationId, at,
                                ...(target.exactMembers ? { memberId: exactMemberId(state.pseudonymKey, record.sourceSessionId, item) } : {}) } })),
                            graphActivities: record.graphActivities.map(item => ({ ...item, recollection: { ...item.recollection, operationId: input.operationId, at } })),
                    }));
                    let merged = access.newOnly ? addMissingRecords(state.evidence ?? [], records) : mergedRecords(state.evidence ?? [], records).map(record => {
                        const incoming = records.find(row => row.scenarioId === record.scenarioId);
                        if (!incoming || !preview.scope.restorePrompts) return record;
                        const canRestore = prompt => {
                            if (!prompt?.sourceEventId || typeof prompt.text !== "string") return false;
                            const id = eventIdentity(record.sourceSessionId, prompt.sourceEventId);
                            return deletionMarkers(state.deletion?.events).has(id) && target.promptAuthorizations[id]?.some(alias => selected.has(alias));
                        };
                        const followUpPrompts = [...record.followUpPrompts ?? []];
                        for (const prompt of incoming.followUpPrompts ?? []) if (canRestore(prompt)) {
                            const index = followUpPrompts.findIndex(prior => prior.sourceEventId === prompt.sourceEventId);
                            if (index < 0) followUpPrompts.push(prompt); else followUpPrompts[index] = prompt;
                        }
                        return { ...record, ...(canRestore(incoming.userPrompt) ? { userPrompt: incoming.userPrompt } : {}), followUpPrompts };
                    });
                    if (target.corrections.length) {
                        const byRecord = new Map();
                        for (const change of target.corrections) {
                            if (!byRecord.has(change.scenarioId)) byRecord.set(change.scenarioId, new Map());
                            byRecord.get(change.scenarioId).set(change.toolCallId, change);
                        }
                        let applied = 0;
                        merged = merged.map(record => !byRecord.has(record.scenarioId) ? record : { ...record,
                            toolCalls: record.toolCalls.map(call => {
                                const change = byRecord.get(record.scenarioId).get(call.toolCallId);
                                if (!change) return call;
                                if (fingerprint(call) !== change.before) throw new BoardError("Selected saved call changed. Preview again.", 409);
                                applied++;
                                return change.next;
                            }) });
                        if (applied !== target.corrections.length) throw new BoardError("Correction membership changed. Preview again.", 409);
                    }
                    // A count that changed since this read keeps whatever it now has.
                    for (const mark of target.answerMarks ?? []) merged = merged.map(record => record.scenarioId === mark.scenarioId
                        && fingerprint(record.usageCalls) === mark.before ? { ...record, usageCalls: mark.usageCalls } : record);
                    if (target.exactMembers) {
                        const expected = new Set(target.exactMembers.map(m => m.memberId));
                        for (const record of merged) for (const call of record.toolCalls ?? []) {
                            if (call.recollection?.operationId !== input.operationId) continue;
                            if (!expected.delete(call.recollection.memberId)) throw ambiguousRead();
                        }
                        if (expected.size) throw refused("RECOLLECTION_EFFECTS_CHANGED", "Verified call membership changed. Nothing was saved.");
                    }
                    const rows = Object.fromEntries((state.importCoverage?.roster ?? []).map(row => [row.sessionId, {
                        scanned: row.scanned, cursor: row.cursor, error: row.error, diagnostics: row.diagnostics,
                    }]));
                    const selectedOnly = target.exactMembers || target.discovery.selectedCli;
                    const importCoverage = selectedOnly ? state.importCoverage
                        : collectionCoverage(target.discovery, rows, merged, preview.scope.window.since, preview.scope.window.until, state.importCoverage);
                    if (!selectedOnly) importCoverage.dynamic = { ...state.importCoverage?.dynamic, ...importCoverage.dynamic };
                    const assertCurrent = () => {
                        access.check();
                        target.assertCheckpoints();
                        if (preview.expires <= now()) throw refused("RECOLLECTION_PREVIEW_EXPIRED", "The preview expired. Preview again.");
                        if (preview.scope.mode === exactMode) checkWindow(preview.oldestUnitAt, config);
                        if (target.corrections.some(c => Date.parse(c.next.startedAt) < (preview.scope.correctSince
                            ? Date.parse(preview.scope.correctSince) : now() - config.windowDays * 86400000))
                            || target.records.some(record => recordUnits(record).some(unit => Date.parse(unit.at) < now() - config.windowDays * 86400000))) {
                            throw new BoardError("The source, window or preview changed. Nothing recollected. Preview again.", 409);
                        }
                        checkSelectedSources(config, target);
                    };
                    const preparePublication = async failure => {
                        if (failure && failure.code !== "RECOLLECTION_METADATA_CHANGED") throw failure;
                        // Inside writer admission do not reacquire its lease. The final synchronous guard
                        // still checks the exact source files, checkpoints and freshly validated metadata.
                        access.check();
                        await recheckSelectedMetadata(access, preview.scope, target, access.check);
                    };
                    await beforeSave?.();
                    await preparePublication();
                    assertCurrent();
                    access.dispatched();
                    await stageEvidenceSnapshot(session, state, { records: merged, importCoverage });
                    const operation = { operationId: input.operationId, ownerHash: deletionHash(owner), receiptHash: preview.receiptHash,
                        phase: "complete", completedAt: at, counts: target.exactMembers ? { ...target.counts, added: target.exactMembers.length } : target.counts,
                        ...(target.exactMembers ? { mode: exactMode, coverage: exactCoverage, omittedRegions: target.omittedRegions,
                            memberIds: target.exactMembers.map(m => m.memberId) } : {}),
                        ...(target.usageProofs ? { usageProofs: target.usageProofs } : {}),
                        ...(target.corrections.length ? { correctionProof: fingerprint([target.corrections, target.dependencies]) } : {}) };
                    state.recollection = { schemaVersion: 1, operations: { ...state.recollection?.operations, [input.operationId]: operation } };
                    state.revision++;
                    await save(state, assertCurrent, preparePublication);
                    onCommitted?.(state);
                    return publicReceipt(operation);
                    }));
                    if (entry) discardRead(owner, input.operationId);
                    return preview.historyChecks?.length ? { ...committed, findingsRecorded: await recordFindings() } : committed;
                } catch (error) {
                    if (entry) discardRead(owner, input.operationId);
                    if (preview.scope.mode === exactMode && error instanceof BoardError && [409, 413, 422].includes(error.status) && !error.code) {
                        error.code = "RECOLLECTION_NOT_QUALIFIED";
                    }
                    throw error;
                }
            });
        },
        async status(owner, input) {
            validate(input, ["operationId", "receiptToken"]);
            if (!uuid.test(input.operationId)) throw new BoardError("Invalid recollection receipt.", 422);
            return coordinate(() => exclusiveBoard(session, state => {
                const entry = state.recollection?.operations?.[input.operationId];
                const activeRead = steps.active;
                if (!entry && activeRead?.phase === "verifying" && activeRead.operationId === input.operationId && activeRead.expires > now()) {
                    if (activeRead.owner !== owner && !(typeof input.receiptToken === "string" && /^[a-f0-9]{64}$/.test(input.receiptToken)
                        && deletionHash(input.receiptToken) === activeRead.preview.receiptHash)) throw new BoardError("Recollection receipt is not authorized for this panel.", 403);
                    return { operationId: input.operationId, phase: "verification-incomplete" };
                }
                if (!entry) return { operationId: input.operationId, phase: "not-started" };
                if (!allowed(entry, owner, input.receiptToken)) throw new BoardError("Recollection receipt is not authorized for this panel.", 403);
                return publicReceipt(entry);
            }, { readOnly: true }));
        },
        cancel(owner, input) {
            validate(input, ["operationId"]);
            const entry = previews.get(input.operationId);
            if (entry?.owner === owner) previews.delete(input.operationId);
            discardRead(owner, input.operationId);
            return { cancelled: true };
        },
        release(owner) {
            discardRead(owner);
            for (const [id, entry] of previews) if (owner === undefined || entry.owner === owner) previews.delete(id);
        },
    };
}
