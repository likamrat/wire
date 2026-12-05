import { lstat, open } from "node:fs/promises";
import { lstatSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { safeDeletionFile } from "./deletion-storage.mjs";
import { readCompletionLookbehind, sourceFileStamp, TAIL_LIMITS, LARGE_LINE_LIMITS, contextFits, hash } from "./collector-io.mjs";
import { validateReferenceCheckpoint, hasCompletionReference, hydrateCheckpointReferences } from "./checkpoint-references.mjs";
import { loadBackfillCheckpoint } from "./collector-backfill-store.mjs";
import { isIncompleteWorkIqCall, recoverSameReadCompletions } from "./completion-recovery.mjs";
import { completeWorkIqCall, stopReason } from "./history.mjs";
import { isHistoryGap } from "./prompt-linkage.mjs";
import { isWorkIqTool } from "./graph-history.mjs";
import { callIdentity, deletionMarkers, filterDeletedRecords, filterDeletedEvents } from "./deletion-identities.mjs";
import { textFindings } from "./privacy.mjs";
import { BoardError } from "./store.mjs";
import { isManagedCliWorkIq, recordOrigin } from "./cli-sources.mjs";
import { retainedInteractionId } from "./usage-receipts.mjs";
import { observeCliParent, linkedCliEnd, cliEndDependencies } from "./cli-call-chain.mjs";

const changed = stage => new BoardError(`The selected recovery checkpoint changed ${stage}. Preview again.`, 409);

// Only correct a canonical record when no checkpoint needs a different postimage.
// Changing a retained completion carrier requires the separate sealed maintenance protocol.
export async function correctionContext(dir, index, sourceId) {
    const row = index.sources?.[sourceId];
    if (!row?.scanned || row.error || !row.cursor || index.completionReferenceMaintenance
        || !/^[a-f0-9]{64}$/.test(index.fingerprint ?? "")) return null;
    const root = path.join(dir, "collector");
    const file = await safeDeletionFile(root, path.join(index.fingerprint, `${sourceId}.json`));
    let info;
    try { info = await lstat(file); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
    if (!info.isFile() || info.nlink !== 1 || info.size > TAIL_LIMITS.maxPendingPromptBytes + TAIL_LIMITS.maxContextBytes + 65536) return null;
    const handle = await open(file, "r");
    let bytes, stamp;
    try {
        const opened = await handle.stat(), openedStamp = sourceFileStamp(opened);
        // Opening an atomically renamed Windows file can refresh cached path ctime.
        // Bind the complete path and handle stamps before reading any bytes.
        stamp = sourceFileStamp(await lstat(file));
        if (!opened.isFile() || opened.nlink !== 1 || ["dev", "ino", "birthtimeMs", "size", "mtimeMs"].some(key => opened[key] !== info[key])
            || openedStamp !== stamp || process.platform !== "win32" && sourceFileStamp(info) !== stamp) throw changed("before reading");
        bytes = Buffer.alloc(info.size);
        const read = await handle.read(bytes, 0, bytes.length, 0);
        if (read.bytesRead !== bytes.length || sourceFileStamp(await handle.stat()) !== openedStamp) throw changed("while reading");
        if (sourceFileStamp(await lstat(file)) !== stamp) throw changed("at its saved path");
    } finally { await handle.close(); }
    const checkpoint = JSON.parse(bytes);
    validateReferenceCheckpoint(checkpoint, { index, sourceSessionId: sourceId });
    if (!same(row.cursor, checkpoint.cursor) || !contextFits(checkpoint.events)) return null;
    const backfill = await loadBackfillCheckpoint(root);
    const prefix = backfill?.checkpoint.backfillSource === sourceId ? backfill.checkpoint.events : [];
    const indexFile = path.join(root, "index.json"), indexStamp = sourceFileStamp(await lstat(indexFile));
    const prefixStamp = backfill && sourceFileStamp(await lstat(backfill.file));
    const assertCurrent = () => {
        if (sourceFileStamp(lstatSync(file)) !== stamp || sourceFileStamp(lstatSync(indexFile)) !== indexStamp
            || backfill && sourceFileStamp(lstatSync(backfill.file)) !== prefixStamp) throw changed("before publication");
    };
    return { events: [...checkpoint.events, ...prefix], cursor: checkpoint.cursor, assertCurrent,
        verifiedEvents(state) {
            assertCurrent();
            return [...hydrateCheckpointReferences(checkpoint, { state, dataDir: dir, index, sourceSessionId: sourceId }), ...prefix];
        },
        selectedBackfill: backfill?.checkpoint.backfill.sources.some(row => row.sessionId === sourceId && ["pending", "reading"].includes(row.phase)) === true,
        proof: [hash(bytes), backfill?.hash ?? null] };
}

export function sourceCorrections({ state, source, scope, context, cliReview, appReview }) {
    const sourceId = source.sessionId, managed = new Set(source.managedWorkIqEventIds ?? []);
    const retained = (state.evidence ?? []).filter(r => r.sourceSessionId === sourceId);
    const calls = new Map(), byStart = new Set(), duplicateStarts = new Set(), existingEnds = new Set();
    for (const record of retained) for (const call of record.toolCalls ?? []) {
        if (call.completionEventId) existingEnds.add(call.completionEventId);
        if (byStart.has(call.startEventId)) duplicateStarts.add(call.startEventId);
        byStart.add(call.startEventId);
        if (calls.has(call.toolCallId)) { calls.set(call.toolCallId, null); continue; }
        calls.set(call.toolCallId, { record, call, starts: 0, ends: 0 });
    }
    for (const [id, t] of calls) if (!t || !id || !t.call.startEventId || duplicateStarts.has(t.call.startEventId)
        || t.record.sample || t.record.synthetic || t.record.isLegacy || t.record.sourceHost !== "copilot-app"
        || t.record.workloadKind !== "recorded-history" || !t.call.startedAt || cliReview && recordOrigin(t.record) !== source.origin
        || t.call.startedAt < scope.since || t.call.startedAt > scope.until
        || !(isIncompleteWorkIqCall(t.call) || t.call.completionEventId
            && (t.call.resultEvidence == null || t.call.toolSucceeded === false && t.call.failureEvidence == null))) calls.delete(id);
    const uncovered = new Set(), gaps = [];
    // One check reads a chat in consecutive bounded reads of the same unchanged file. A call's start,
    // hooks and completion can fall in different reads when large entries sit between them.
    let scan = null;
    const getCall = id => calls.get(id)?.call;
    const cli = cliReview && (cliReview.proof ??= { parents: new Map(), ids: new Set(), duplicates: new Set(),
        invocations: new Map(), runs: new Map(), progress: new Map(), entries: 0 });
    if (cli) for (const [id, t] of calls) Object.assign(t, cli.progress.get(id));
    // An app chat's review continued from an earlier reading step: the same unchanged file, saved state and checkpoint.
    if (appReview?.progress) {
        for (const [id, t] of calls) Object.assign(t, appReview.progress.get(id));
        scan = appReview.scan;
        gaps.push(...appReview.gaps);
    }
    function observeCli(tail) {
        const { original, projected, cliResults = [], meteringOnly = [] } = tail.recovery;
        const entries = [...original, ...projected, ...cliResults, ...meteringOnly].sort((a,b) => a.offset - b.offset);
        cli.entries += entries.length;
        if (cli.entries > 20000) throw new BoardError("This CLI saved-call review exceeds 20,000 entries. Nothing can be confirmed.", 413);
        if (tail.cursor.malformedLines || tail.cursor.skipping || tail.cursor.droppedBytes || tail.fenceTruncated
            || (cli.oversized ?? 0) + projected.length + cliResults.length + meteringOnly.length !== tail.cursor.oversizedLines) cli.uncertain = true;
        cli.oversized = tail.cursor.oversizedLines;
        for (const item of entries) {
            const e = item.event, d = e.data;
            if (item.originalDigest && hash(JSON.stringify(e)) !== (item.fieldsDigest ?? item.originalDigest)) cli.uncertain = true;
            const identity = hash(JSON.stringify(e.id));
            if (cli.ids.has(identity)) cli.duplicates.add(identity);
            cli.ids.add(identity);
            if (!d) continue;
            if (e.type === "session.shutdown" && !e.agentId && !d.parentToolCallId && !e.checkpoint && !e.ephemeral
                || e.type === "session.completion_receipt" && cli.run && d.eventRange?.startEventId === cli.runs.get(cli.run)) cli.run = null;
            if (["hook.start", "hook.end"].includes(e.type) && typeof d.hookInvocationId === "string") {
                const inv = hash(JSON.stringify([d.hookType, d.hookInvocationId])); cli.invocations.set(inv, (cli.invocations.get(inv) ?? 0) + 1);
            }
            if (e.type === "user.message" && !(d.source === "memory" && d.messageId === undefined)) {
                cli.run = null;
                const run = retainedInteractionId(d).wireUsageOrigin;
                if (!run) continue;
                if (!cli.runs.has(run)) cli.runs.set(run, e.id);
                else if (d.delivery !== "steering") cli.runs.set(run, null);
                const root = retained.find(r => r.userPrompt?.sourceEventId === cli.runs.get(run));
                if (root && !e.agentId && !d.parentToolCallId && !e.checkpoint && !e.ephemeral && filterDeletedEvents([e], sourceId, state.deletion)[0] === e
                    && (d.delivery === "steering" || root.userPrompt.sourceTimestamp === e.timestamp && root.userPrompt.text === d.content)) cli.run = run;
            }
            const t = calls.get(d.toolCallId);
            if (e.timestamp >= scope.since && e.timestamp <= scope.until) {
                observeCliParent(e, item.offset, cli.parents, getCall, cli.run, sourceId, state.deletion, true);
            }
            if (!t || !isIncompleteWorkIqCall(t.call) || !["tool.execution_start", "tool.execution_complete"].includes(e.type)) continue;
            if (e.type === "tool.execution_start") {
                t.starts++; t.startOffset = item.offset;
                t.start = !!item.originalDigest && e.id === t.call.startEventId && e.timestamp === t.call.startedAt && !e.agentId
                    && !d.parentToolCallId && !e.checkpoint && !e.ephemeral && isWorkIqTool({ ...d, wireManagedWorkIq: isManagedCliWorkIq(d) })
                    && t.call.tool === `workiq-${d.mcpToolName ?? d.toolName?.replace(/^workiq-/, "")}` && same(d.arguments, t.call.requestArgs)
                    && (d.turnId ?? null) === t.call.turnId && t.call.parentToolCallId == null && cli.run && cli.runs.get(cli.run) === t.record.userPrompt?.sourceEventId
                    && Date.parse(e.timestamp) >= Date.parse(t.record.userPrompt.sourceTimestamp)
                    && filterDeletedEvents([e], sourceId, state.deletion)[0] === e && !textFindings(JSON.stringify(d.arguments ?? {})).some(v => v.mandatory);
                if (t.start) t.run = cli.run;
            } else {
                t.ends++; t.endOffset = item.offset;
                const duration = Date.parse(e.timestamp) - Date.parse(t.call.startedAt);
                if (!cliResults.includes(item) || existingEnds.has(e.id) || !isIncompleteWorkIqCall(t.call) || t.call.toolTokenReceipt || !t.start || !d.turnId || t.call.turnId !== d.turnId
                    || e.timestamp > scope.until || !Number.isSafeInteger(duration) || duration < 0 || !d.success
                    || t.run !== cli.run || !linkedCliEnd(e, item.offset, t.call, cli.parents, t.run)
                    || filterDeletedEvents([e], sourceId, state.deletion)[0] !== e || !Number.isSafeInteger(item.returnedTextBytes)
                    || t.call.returnedTextBytes != null && t.call.returnedTextBytes !== item.returnedTextBytes
                    || !context || item.endOffset > context.cursor.offset || deletionMarkers(state.deletion?.contextCalls).has(callIdentity(sourceId, d.toolCallId))) continue;
                t.path = cliEndDependencies(e, cli.parents);
                if (!t.path) continue;
                t.path.events.push(identity, hash(JSON.stringify(t.record.userPrompt.sourceEventId)));
                t.completion = { completionEventId: e.id, completedAt: e.timestamp, durationMs: duration,
                    reportedOutcome: "succeeded", toolSucceeded: true, returnedTextBytes: item.returnedTextBytes };
                t.kind = "completion";
            }
        }
    }
    const dependencies = (call, next) => {
        for (const e of context.events.filter(event => event.data?.toolCallId === call.toolCallId
            || event.id === call.startEventId || event.id === next.completionEventId)) {
            if (e.type === "tool.execution_start") {
                if (e.id !== call.startEventId || e.timestamp !== call.startedAt || e.data.toolCallId !== call.toolCallId
                    || !same(e.data.arguments, call.requestArgs)) return false;
            } else if (e.type === "tool.execution_complete") {
                if (hasCompletionReference(e) || e.id !== next.completionEventId || e.timestamp !== next.completedAt
                    || e.data.toolCallId !== next.toolCallId) return false;
                const cached = completeWorkIqCall({ startedAt: call.startedAt }, e, undefined, true);
                if (!["toolSucceeded", "apiResults", "resultEvidence", "failureEvidence"].every(k => same(cached[k], next[k]))) return false;
            } else return false;
        }
        return true;
    };
    return {
        async observe(tail, file, budget, access, retainedEnd, lookbehind = {}) {
            if (cli) observeCli(tail);
            let extra = 0;
            // A verified failure too large to read is a completion too; it is kept apart from successes for token readers.
            const projected = [...tail.recovery.projected, ...tail.recovery.failedProjected ?? []];
            if (!cli) {
                const { sourceIdentity, readStart, readEnd, sourceStamp } = tail.recovery;
                if (!scan || scan.through !== readStart || scan.sourceIdentity !== sourceIdentity || scan.sourceStamp !== sourceStamp) {
                    scan = { sourceIdentity, sourceStamp, readStart, original: [], projected: [] };
                }
                scan.original.push(...tail.recovery.original);
                scan.projected.push(...projected);
                scan.through = tail.cursor.offset;
                scan.readEnd = readEnd;
            }
            // Same rule as collection: a gap between a call's start and Copilot's stop breaks the link.
            if (!cli) for (const e of tail.events ?? []) if (isHistoryGap(e)) gaps.push(e.data.offset);
            for (const item of [...tail.recovery.original, ...projected]) {
                const e = item.event, d = e.data;
                if (!cli && e.type === "abort" && e.agentId === undefined && !e.checkpoint && !e.ephemeral
                    && e.timestamp <= scope.until && filterDeletedEvents([e], sourceId, state.deletion).length === 1) {
                    for (const open of calls.values()) if (open.start && open.starts === 1 && !open.ends && !open.stop
                        && !open.call.stoppedEvidence && isIncompleteWorkIqCall(open.call) && open.startOffset < item.offset
                        && Date.parse(open.call.startedAt) <= Date.parse(e.timestamp)) {
                        open.stop = { offset: item.offset, evidence: { version: 1, eventId: e.id, at: e.timestamp,
                            ...(stopReason(d?.reason) ? { reason: d.reason } : {}) } };
                    }
                    continue;
                }
                const t = calls.get(d?.toolCallId);
                if (!t || cli && isIncompleteWorkIqCall(t.call)) continue;
                if (e.type === "tool.execution_start") {
                    t.starts++; t.startOffset = item.offset;
                    t.start = !item.sha256 && filterDeletedEvents([e], sourceId, state.deletion).length === 1
                        && e.id === t.call.startEventId && e.timestamp === t.call.startedAt
                        && isWorkIqTool({ ...d, wireManagedWorkIq: managed.has(e.id) })
                        && t.call.tool === `workiq-${d.mcpToolName ?? d.toolName?.replace(/^workiq-/, "")}`
                        && same(d.arguments, t.call.requestArgs) && (d.turnId ?? null) === t.call.turnId
                        && (d.parentToolCallId ?? null) === t.call.parentToolCallId
                        && !textFindings(JSON.stringify(d.arguments ?? {})).some(v => v.mandatory);
                } else if (e.type === "tool.execution_complete") {
                    t.ends++; t.endOffset = item.offset;
                    // Why this completion couldn't fill the call, for the check's finding. Rules and field names only.
                    const skip = !context ? "no-saved-position" : context.cursor.identity !== tail.cursor.identity ? "history-replaced"
                        : item.endOffset > context.cursor.offset ? "after-collected"
                            : e.timestamp < t.call.startedAt || e.timestamp > scope.until ? "invalid-chronology"
                                : !filterDeletedEvents([e], sourceId, state.deletion).length ? "deleted-or-suppressed" : null;
                    if (skip) { t.rejection = { reason: skip }; continue; }
                    if (!item.sha256 && t.call.completionEventId === e.id && t.call.completedAt === e.timestamp
                        && typeof d.success === "boolean" && d.success === t.call.toolSucceeded
                        && t.call.reportedOutcome === (d.success ? "succeeded" : "failed")) {
                        const compact = retainedEnd(e);
                        if (!compact || textFindings(JSON.stringify(compact)).some(v => v.mandatory)) continue;
                        const facts = completeWorkIqCall({ startedAt: t.call.startedAt }, compact, undefined, true);
                        if (!same(facts.apiResults, t.call.apiResults)
                            || t.call.failureEvidence && !same(t.call.failureEvidence, facts.failureEvidence)
                            || t.call.resultEvidence && !same(t.call.resultEvidence, facts.resultEvidence)) continue;
                        const additions = {};
                        if (t.call.resultEvidence == null && facts.resultEvidence) additions.resultEvidence = facts.resultEvidence;
                        if (t.call.failureEvidence == null && facts.failureEvidence?.diagnostic?.status === "recorded") additions.failureEvidence = facts.failureEvidence;
                        if (Object.keys(additions).length) { t.next = { ...t.call, ...additions }; t.kind = "metadata"; }
                    } else if (item.sha256 && !tail.cursor.droppedBytes && isIncompleteWorkIqCall(t.call)) {
                        const opts = { sourceSessionId: sourceId, since: scope.since, until: scope.until, records: retained,
                            deletion: state.deletion, completionOffsets: new Set([item.offset]), managedStartIds: managed };
                        let match = recoverSameReadCompletions({ sourceIdentity: scan.sourceIdentity, readStart: scan.readStart,
                            readEnd: scan.readEnd, original: scan.original, projected: scan.projected, ...opts });
                        if (match.dispositions[0]?.reason === "ambiguous-or-missing-match"
                            && !scan.original.some(entry => entry.event.type === "tool.execution_start" && entry.event.data.toolCallId === d.toolCallId)
                            && budget - extra >= TAIL_LIMITS.chunkBytes) {
                            await access.verify();
                            const fresh = await readCompletionLookbehind(file, sourceId, item, tail.recovery, budget - extra, undefined,
                                budget - extra <= LARGE_LINE_LIMITS.cycleBytes ? lookbehind : {});
                            extra += fresh.bytesRead;
                            if (fresh.recovery && fresh.recovery.readStart >= tail.cursor.droppedBytes) {
                                const freshProjected = [...fresh.recovery.projected, ...fresh.recovery.failedProjected ?? []];
                                const seen = [...fresh.recovery.original, ...freshProjected];
                                const ids = new Set(seen.map(x => x.event.id));
                                const invocations = new Set(seen.filter(x => ["hook.start", "hook.end"].includes(x.event.type))
                                    .map(x => x.event.data.hookInvocationId));
                                const outside = [...tail.recovery.original, ...projected]
                                    .filter(entry => entry.offset < fresh.recovery.readStart || entry.endOffset > fresh.recovery.readEnd);
                                if (!outside.some(({ event }) => ids.has(event.id)
                                    || ["hook.start", "hook.end"].includes(event.type) && invocations.has(event.data.hookInvocationId)
                                    || ["tool.execution_start", "tool.execution_complete"].includes(event.type) && event.data.toolCallId === d.toolCallId)) {
                                    match = recoverSameReadCompletions({ ...fresh.recovery, projected: freshProjected, ...opts });
                                }
                            }
                        }
                        if (match.dispositions[0]?.status === "recovered") {
                            t.next = match.records.find(r => r.scenarioId === t.record.scenarioId).toolCalls.find(c => c.toolCallId === d.toolCallId);
                            t.kind = "completion";
                        } else if (match.dispositions[0]) {
                            const { reason, detail } = match.dispositions[0];
                            t.rejection = { reason, ...detail };
                        }
                    } else if (isIncompleteWorkIqCall(t.call)) {
                        t.rejection = { reason: item.sha256 ? "history-start-not-read" : "original-completion" };
                    }
                }
            }
            return extra;
        },
        suspend() {
            if (cli) for (const [id, { record, call, next, ...progress }] of calls) cli.progress.set(id, { ...progress,
                ...(next ? { additions: Object.fromEntries(Object.entries(next).filter(([k, v]) => !same(call[k], v))) } : {}) });
            if (appReview) Object.assign(appReview, { scan, gaps: [...gaps],
                progress: new Map([...calls].map(([id, { record, call, ...progress }]) => [id, progress])) });
        },
        finish(cursor) {
            const changes = [];
            let checkpointConflicts = 0;
            for (const t of calls.values()) {
                if (cli && t.completion && !cli.uncertain && cli.runs.get(t.run) === t.record.userPrompt.sourceEventId
                    && t.path.events.every(id => !cli.duplicates.has(id)) && t.path.hooks.every(id => cli.invocations.get(id) === 2)) {
                    t.next = { ...t.call, ...t.completion };
                } else if (cli && !t.next && t.additions) t.next = { ...t.call, ...t.additions };
                // Copilot's stop, with no completion for the call and no gap between its start and the stop.
                if (!cli && !t.next && t.stop && !t.ends && !gaps.some(at => at > t.startOffset && at < t.stop.offset)) {
                    t.next = { ...t.call, stoppedEvidence: t.stop.evidence }; t.kind = "stopped";
                }
                const stopped = t.kind === "stopped";
                if (!cursor || !t.next || !context || !t.start || t.starts !== 1
                    || (stopped ? t.ends !== 0 : t.ends !== 1 || t.startOffset >= t.endOffset)
                    || cursor?.backlogBytes || cursor?.droppedBytes || cursor?.malformedLines
                    || !filterDeletedRecords([t.record], state.deletion)[0]?.toolCalls?.some(c => same(c, t.call))) {
                    uncovered.add(t.call.toolCallId); continue;
                }
                if (!dependencies(t.call, t.next)) { uncovered.add(t.call.toolCallId); checkpointConflicts++; t.rejection = { reason: "saved-copy-differs" }; continue; }
                changes.push({ scenarioId: t.record.scenarioId, toolCallId: t.call.toolCallId, before: hash(JSON.stringify(t.call)),
                    next: t.next, kind: t.kind });
            }
            // Calls still without a result, and whether this check saw a completion it couldn't verify (and the rule it broke).
            // Without WIRE's saved reading position nothing could be verified, so nothing is concluded.
            const rejection = t => t.ends > 1 ? { reason: "repeated-completion" }
                : t.starts !== 1 ? { reason: "start-mismatch", rule: t.starts ? "start-repeated" : "start-not-read" }
                    : t.rejection ?? (!t.start ? { reason: "start-mismatch", rule: "start-not-saved" }
                        : t.startOffset >= t.endOffset ? { reason: "invalid-chronology" } : { reason: "history-incomplete" });
            return { changes, unresolved: uncovered.size, checkpointConflicts,
                unresolvedCalls: !context ? [] : [...uncovered].filter(id => calls.get(id) && isIncompleteWorkIqCall(calls.get(id).call))
                    .map(id => calls.get(id).ends > 0 ? { toolCallId: id, completionSeen: true, rejection: rejection(calls.get(id)) }
                        : { toolCallId: id, completionSeen: false }) };
        },
    };
}
