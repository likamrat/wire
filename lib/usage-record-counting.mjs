import { discoverCliRoster, isManagedCliWorkIq, rawSessionId, recordOrigin, sessionOrigin } from "./cli-sources.mjs";
import { stat } from "node:fs/promises";
import { statSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BoardError, exclusiveBoard, loadBoardState, stageEvidenceSnapshot, preparePublicationCheck } from "./store.mjs";
import { collectorFor, retainEvent } from "./collector.mjs";
import { RECOLLECTION_LIMITS as limits } from "./recollection.mjs";
import { discoverSources } from "./source-discovery.mjs";
import { sourceHost } from "./source-host.mjs";
import { hasUnfinishedLastEntry, readCompletionLookbehind, readTail, sourceFileStamp, TAIL_LIMITS } from "./collector-io.mjs";
import { extractScenarios, managedErrorServers, promptAnchors, qualifiedResultPaths } from "./history.mjs";
import { deletionHash, filterDeletedEvents, filterDeletedRecords } from "./deletion-identities.mjs";
import { continuesRun, historyGap } from "./prompt-linkage.mjs";
import { textFindings } from "./privacy.mjs";
import { modelRequestKey, retainToolTokens, retainUsageReceipt, retainedUsage, retainedInteractionId, usageMatcherEvents, recoveredUsageMember, recoveredUsageSource, recoveredUsageStamp, sameUsageAlias, usageCharges } from "./usage-receipts.mjs";
import { promptAuthorship } from "./prompt-authorship.mjs";
import { localCliOwnership, readSourceMetadata, sourceMetadataStamp } from "./source-reader.mjs";
import { safeDeletionFile } from "./deletion-storage.mjs";
import { completionAncestry, isIncompleteWorkIqCall } from "./completion-recovery.mjs";
import { historyReadSteps } from "./history-read-steps.mjs";
import { readUsageIndex, usageIndexFile, indexedUsage, certifiedIndexReceipts, rebindsCertifiedReceipt } from "./copilot-usage-index.mjs";
import { qualifyUsageOwners, recordedUsage } from "./interaction-usage.mjs";
import { recordedResponseTiming } from "./response-timing.mjs";
import { observeCliParent, linkedCliEnd } from "./cli-call-chain.mjs";

// Share the preview/confirm/receipt lifecycle, not acquisition permissions. Settings counts
// from the separately approved accounting file; the reader checks one approved chat log.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = value => deletionHash(JSON.stringify(value));
const credential = value => textFindings(typeof value === "string" ? value : JSON.stringify(value)).some(f => f.mandatory);
const completenessChecks = new Set(["large-entry-count", "large-entry-scope", "large-result-unlinked", "record-limit", "fence-truncated",
    "deleted-entry", "large-entry", "malformed-line", "line-over-chunk", "dropped-bytes", "gap-entry", "reformatted-entry", "large-entry-mismatch",
    "selected-call-scope", "selected-call-order", "credential", "context-limit", "fence-or-prompt", "exhausted", "file-changed"]);
const refused = (code, message) => Object.assign(new BoardError(`Nothing was saved. ${message}`, 409), { code });
const changed = message => refused("USAGE_COUNT_CHANGED", message);
const PREVIEW_MS = 120000;
// Reasons ordinary collection already names, plus the bounds of this operation.
const indexReasons = { "index-unavailable": "no-records", "index-prompt-unbound": "prompt-not-matched", "index-boundary": "calls-outside-rounds",
    "index-incomplete": "calls-outside-rounds", "index-missing-requests": "index-missing-requests", "index-call-before-prompt": "index-call-before-prompt",
    "index-no-calls": "no-calls", "index-turn-open": "exchange-open", "index-invalid-row": "records-unreadable" };

function validate(input, allowed) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) {
        throw new BoardError("Invalid token-count arguments.", 422);
    }
}

function confirmsToolMeter(saved, original) {
    if (!original || saved.total === null) return isDeepStrictEqual(saved, original);
    // A total-only saved reading need not have recorded the original's input/output breakdown.
    return isDeepStrictEqual(saved, { ...original, input: saved.input === null ? null : original.input,
        output: saved.output === null ? null : original.output });
}

function sameCountTarget(first, copy) {
    return sameUsageAlias(first, copy) && first.workloadKind === copy.workloadKind
        && Boolean(first.sample) === Boolean(copy.sample) && Boolean(first.isLegacy) === Boolean(copy.isLegacy)
        && Boolean(first.synthetic) === Boolean(copy.synthetic) && isDeepStrictEqual(first.responseTiming, copy.responseTiming);
}

// Collection keeps a verified failure too large to read as failed, with only that completion's identity and time.
// Its type-only line is that same completion, not a missing prompt, reply or model receipt.
function sizeExcludedFailure(call, end) {
    return call.reportedOutcome === "failed" && call.toolSucceeded === false && call.completionEventId === end.id
        && call.completedAt === end.timestamp && Array.isArray(call.apiResults) && call.apiResults.length === 0
        && call.failureEvidence?.messageStatus === "size-excluded" && call.failureEvidence.diagnostic?.status === "size-excluded";
}

function matchesHookCompletion(e, call) {
    return e.type === "tool.execution_complete" && call && e.parentId && e.parentId !== call.startEventId
        && e.id === call.completionEventId && e.timestamp === call.completedAt && e.data.success === true && call.toolSucceeded === true
        && !e.agentId && !e.data.parentToolCallId && !e.checkpoint && !e.ephemeral && (e.data.turnId ?? null) === call.turnId;
}

function traceCheckedHooks(recovery, sourceId, deletion, strict, traced, onlyOffset) {
    const { entries, byId, parents } = completionAncestry(recovery.original, recovery.projected);
    for (const end of entries) {
        const e = end.event, call = strict.selectedCalls.get(e.data?.toolCallId);
        if (onlyOffset !== undefined && end.offset !== onlyOffset) continue;
        if (!matchesHookCompletion(e, call) || byId.get(e.id).length !== 1) continue;
        const starts = byId.get(call.startEventId), start = starts?.[0];
        if (starts?.length !== 1 || !start.original || start.event.type !== "tool.execution_start" || start.event.timestamp !== call.startedAt
            || start.event.agentId || start.event.data.toolCallId !== call.toolCallId || !isDeepStrictEqual(start.event.data.arguments, call.requestArgs)) continue;
        const chain = parents(start, end, sourceId);
        if (chain?.length !== 7 || chain[0].type !== "hook.end" || chain.at(-1) !== start.event || !chain.every(h => strict.inWindow(h.timestamp)
            && !h.agentId && !h.checkpoint && !h.ephemeral && filterDeletedEvents([h], sourceId, deletion)[0] === h && !credential(h))) continue;
        traced.set(digest(e.id), null);
        for (const h of chain) if (h.type === "hook.start") traced.set(digest(h.id), digest(h.data.hookInvocationId));
    }
}

// A projected result can stand in for the selected completion only if its saved
// identity, scope and outcome agree. Never import its body in a model-count check.
function checkedGaps(tail, previous, sourceId, deletion, strict, seen, hooks, traced) {
    const typeOnly = tail.recovery.meteringOnly ?? [], projected = [...tail.recovery.projected, ...typeOnly], gaps = new Map();
    const typeOnlyEvents = new Set(typeOnly.map(entry => entry.event));
    // A large entry that isn't a verified tool result, tool hook or pasted image could hold anything. It stays a gap.
    const unidentified = tail.cursor.oversizedLines - (previous?.oversizedLines ?? 0) - projected.length;
    if (unidentified < 0) return { incomplete: "large-entry-count" };
    if (projected.some(({ event }) => event.type === "hook.start" || event.parentId && strict.selectedCalls.has(event.data.toolCallId))) {
        traceCheckedHooks(tail.recovery, sourceId, deletion, strict, traced);
    }
    for (const [key, invocation] of traced) if (invocation) { hooks.pending.delete(key); hooks.required.add(invocation); }
    // Count the forward pass only. A matching pair in a lookbehind must not hide a rival invocation outside it.
    for (const list of [tail.recovery.original, tail.recovery.projected]) for (const { event } of list) {
        if (!["hook.start", "hook.end"].includes(event.type) || typeof event.data?.hookInvocationId !== "string" || event.data.hookInvocationId.length > 512) continue;
        const key = digest(event.data.hookInvocationId);
        hooks.observed.set(key, (hooks.observed.get(key) ?? 0) + 1);
    }
    if (strict.cliPrompt) for (const { event: e, offset } of tail.recovery.original) {
        const d = e.data;
        if (!d || e.agentId || e.ephemeral || e.checkpoint || d.parentToolCallId || !strict.inWindow(e.timestamp)) continue;
        if (e.type === "user.message" && e.id === strict.cliPrompt.sourceEventId && e.timestamp === strict.cliPrompt.sourceTimestamp
            && d.content === strict.cliPrompt.text) hooks.cliRun = retainedInteractionId(d).wireUsageOrigin;
        observeCliParent(e, offset, hooks.cliParents, id => strict.selectedCalls.get(id), hooks.cliRun, sourceId, deletion);
    }
    for (const { event, offset } of projected) {
        const key = digest(event.id), call = event.type === "tool.execution_complete" && strict.selectedCalls.get(event.data.toolCallId);
        if (event.type === "hook.start" && !traced.has(key)) hooks.pending.add(key);
        if (!["tool.execution_complete", "session.binary_asset", "hook.start"].includes(event.type) || event.agentId || event.data.parentToolCallId
            || !strict.inWindow(event.timestamp)
            || filterDeletedEvents([event], sourceId, deletion)[0] !== event || seen.has(key)) return { incomplete: "large-entry-scope" };
        const cliEnd = call && isIncompleteWorkIqCall(call) && !call.toolTokenReceipt && linkedCliEnd(event, offset, call, hooks.cliParents, hooks.cliRun);
        // The same verified failure that ordinary collection saved as failed; its error and any tool meter stay unread.
        const failedEnd = call && typeOnlyEvents.has(event) && sizeExcludedFailure(call, event)
            && (tail.recovery.failedProjected ?? []).some(entry => entry.offset === offset && entry.event.id === event.id);
        const unrecordedEnd = call && !failedEnd && (typeOnlyEvents.has(event) || cliEnd);
        if (call) {
            if (credential(event) || !tail.events.some(e => e.type === "wire.history_gap" && e.data.offset === offset && e.data.projected === "tool.execution_complete")) return { incomplete: "large-result-unlinked" };
            if (event.parentId && event.parentId !== call.startEventId && !traced.has(key) && !cliEnd)
                return { reason: hooks.pending.size ? "unmatched-tool-hook" : "completion-mismatch" };
            if (Date.parse(call.startedAt) > Date.parse(event.timestamp) || (event.data.turnId ?? null) !== call.turnId)
                return { reason: "completion-mismatch" };
            if (failedEnd) {
                if (call.toolTokenReceipt) return { reason: "completion-mismatch" };
            } else if (unrecordedEnd) {
                if (!isIncompleteWorkIqCall(call) || call.toolTokenReceipt) return { reason: "completion-mismatch" };
            } else {
                const meter = retainToolTokens(event, sourceId);
                if (event.data.success !== true || call.toolSucceeded !== true || call.reportedOutcome !== "succeeded"
                    || call.completionEventId !== event.id || call.completedAt !== event.timestamp
                    || event.data.toolUsage && !meter || call.toolTokenReceipt && !confirmsToolMeter(call.toolTokenReceipt, meter))
                    return { reason: "completion-mismatch" };
            }
        }
        seen.set(key, null); gaps.set(offset, { type: event.type, timestamp: event.timestamp,
            unrecordedEnd: unrecordedEnd ? call.toolCallId : null, completion: call && !unrecordedEnd ? { id: event.id, type: event.type,
            timestamp: event.timestamp, data: { toolCallId: event.data.toolCallId, success: !failedEnd, turnId: event.data.turnId } } : null });
    }
    return { gaps, unidentified };
}

// Each read uses the ordinary collection projection and stays within its own byte budget.
async function readJournal(access, file, source, deletion, budget, strict) {
    const info = await stat(file), before = sourceFileStamp(info);
    if (strict?.expectedStamp && before !== strict.expectedStamp) throw changed("The checked chat log changed. Refresh in Analyze, then check again.");
    if (strict && info.size !== strict.fence.endOffset) return { reason: "chat-needs-refresh" };
    const carry = strict?.carry, ids = new Set(source.managedWorkIqEventIds ?? []);
    const diagnostics = carry?.diagnostics ?? { credentialExclusions: 0 }, retained = carry?.retained ?? [];
    let cursor = carry?.cursor, bytes = 0, firstPromptEventId = carry?.firstPromptEventId, contextBytes = carry?.contextBytes ?? 0;
    const seen = strict && (carry?.seen ?? new Map());
    const cli = strict && !!source.origin;
    const hooks = strict && (carry?.hooks ?? { pending: new Set(), observed: new Map(), required: new Set(), cliParents: new Map() });
    let originalsRead = carry?.originalsRead ?? 0, unidentified = carry?.unidentified ?? false;
    const starts = strict && (carry?.starts ?? new Set()), ends = strict && (carry?.ends ?? new Set());
    function nextPart() {
        if (!strict || !cursor?.backlogBytes || cursor.offset <= (carry?.cursor.offset ?? 0) || (carry?.parts ?? 0) >= 2) {
            return { bytes, stamp: before, exhausted: true };
        }
        const totalBytes = (carry?.totalBytes ?? 0) + bytes;
        return { stamp: before, more: { cursor, retained, diagnostics, seen, hooks, originalsRead, unidentified, starts, ends, firstPromptEventId, contextBytes, parts: (carry?.parts ?? 0) + 1, totalBytes },
            progress: { bytesRead: bytes, totalBytesRead: totalBytes, remainingBytes: cursor.backlogBytes, offset: cursor.offset } };
    }
    do {
        if (strict) await strict.verifyMetadata(access.verify);
        else await access.verify();
        if (bytes >= budget || strict && budget - bytes <= 65536 + 512 + (cursor?.partialBytes ?? 0)) return nextPart();
        if (strict && sourceFileStamp(await stat(file)) !== before) throw changed("The chat changed during the check.");
        const pageBudget = Math.min(TAIL_LIMITS.chunkBytes, budget - bytes);
        const tail = await readTail(file, source.sessionId, cursor, pageBudget, { completionMetadata: true,
            ...(cli ? { cliMetering: { extraBytes: budget - bytes - pageBudget, verify: () => strict.verifyMetadata(access.verify) } } : {}),
            ...(strict ? { startAtBeginning: !cursor, chargeGuards: true, fence: strict.fence } : {}) });
        if (tail.unverifiedCliLine) return { reason: "cli-result-not-verified" };
        if (tail.reset) return { bytes, stamp: before, changed: true };
        bytes += tail.bytesRead;
        if (tail.deferred) return nextPart();
        const traced = strict && new Map();
        if (strict) {
            for (const item of tail.recovery.projected) {
                const e = item.event, call = strict.selectedCalls.get(e.data?.toolCallId);
                if (!matchesHookCompletion(e, call) || !starts.has(call.toolCallId) || !strict.inWindow(e.timestamp)) continue;
                // Do not advance the forward cursor or carry this page's bodies while awaiting another reading step.
                if (budget - bytes < TAIL_LIMITS.chunkBytes) return nextPart();
                await strict.verifyMetadata(access.verify);
                const fresh = await readCompletionLookbehind(file, source.sessionId, item, tail.recovery, budget - bytes);
                bytes += fresh.bytesRead;
                await strict.verifyMetadata(access.verify);
                if (fresh.recovery) traceCheckedHooks(fresh.recovery, source.sessionId, deletion, strict, traced, item.offset);
                if (!traced.has(digest(e.id))) return { reason: "unmatched-tool-hook" };
            }
            originalsRead += tail.recovery.original.length + tail.recovery.projected.length + (tail.recovery.meteringOnly?.length ?? 0);
            if (originalsRead > limits.records) return { incomplete: "record-limit" };
        }
        const checked = strict && checkedGaps(tail, cursor, source.sessionId, deletion, strict, seen, hooks, traced);
        if (checked?.reason || checked?.incomplete) return checked;
        const gaps = checked?.gaps;
        if (checked?.unidentified) unidentified = true;
        if (!firstPromptEventId && !tail.cursor.droppedBytes) firstPromptEventId = tail.events.find(e => e.type === "user.message")?.id;
        const raw = filterDeletedEvents(tail.events, source.sessionId, deletion);
        if (strict) {
            const why = tail.fenceTruncated ? "fence-truncated" : raw.length !== tail.events.length || raw.some((e, i) => e !== tail.events[i]) ? "deleted-entry"
                : !gaps ? "large-entry" : tail.cursor.malformedLines ? "malformed-line" : tail.cursor.skipping ? "line-over-chunk" : tail.cursor.droppedBytes ? "dropped-bytes" : null;
            if (why) return { incomplete: why };
        }
        const repeats = strict && new Set();
        if (strict) for (const { event, originalDigest, fieldsDigest } of tail.recovery.original) {
            const normalized = digest(event);
            if (event.type === "wire.history_gap" || normalized !== originalDigest && normalized !== fieldsDigest) return { incomplete: event.type === "wire.history_gap" ? "gap-entry" : "reformatted-entry" };
            const key = digest(event.id);
            const modelReply = event.type === "assistant.message" && !event.agentId && !event.checkpoint && !event.ephemeral
                && !event.data?.parentToolCallId && modelRequestKey({ apiCallId: event.data?.apiCallId }) !== null;
            const charge = event.type === "session.usage_record";
            if (seen.has(key)) {
                const prior = seen.get(key);
                if (prior?.hash !== originalDigest || !modelReply && !retainUsageReceipt(event)?.data.tokens) {
                    return { reason: charge && prior?.type === event.type && prior.hash !== originalDigest ? "changed-model-receipt" : "repeated-chat-entry" };
                }
                // A second delivery of the charge adds nothing. Leave the model reply
                // in its actual position so it cannot bypass an exchange boundary.
                if (!modelReply) repeats.add(event);
            } else {
                const signature = charge || modelReply ? { hash: originalDigest, type: event.type } : null;
                seen.set(key, signature);
                if (signature) contextBytes += originalDigest.length + event.type.length;
            }
        }
        if (cli) for (const e of raw) if (e.type === "tool.execution_start" && isManagedCliWorkIq(e.data)) ids.add(e.id);
        const context = { managedWorkIqEventIds: ids, cliOrigin: cli, managedErrorServers: managedErrorServers(raw, retained, ids),
            resultPaths: qualifiedResultPaths(raw, retained, ids), usagePayloads: qualifiedResultPaths(raw, retained, ids, true),
            metering: true, sourceSessionId: source.sessionId };
        const startLength = retained.length;
        for (let event of raw) {
            if (seen) {
                let gap;
                if (event.type === "wire.history_gap") {
                    gap = gaps.get(event.data.offset);
                    if (!gap && checked.unidentified && event.data.reason === "oversized-line" && !event.data.projected) { retained.push(event); continue; }
                    if (event.data.reason !== "oversized-line" || !gap || event.data.projected !== gap.type) return { incomplete: "large-entry-mismatch" };
                    if (gap.completion) event = gap.completion;
                }
                if (repeats.has(event)) continue;
                const id = gap?.unrecordedEnd ?? event.data?.toolCallId;
                if (strict.selectedCalls.has(id) && (gap?.unrecordedEnd || ["tool.execution_start", "tool.execution_complete"].includes(event.type))) {
                    if (event.agentId || event.checkpoint || event.ephemeral || event.data.parentToolCallId) return { incomplete: "selected-call-scope" };
                    const start = event.type === "tool.execution_start";
                    if (start ? starts.has(id) : !starts.has(id)) return { incomplete: "selected-call-order" };
                    if (!start && ends.has(id)) return { reason: "repeated-tool-completion" };
                    (start ? starts : ends).add(id);
                }
                // The selected end can be unique without supplying a reportable result or a service charge.
                if (gap && !gap.completion) { retained.push({ ...event, timestamp: gap.timestamp }); continue; }
            }
            const kept = retainEvent(event, diagnostics, { ...context,
                agentCreatedFirstMessage: source.promptCreation?.actor === "agent" && (!firstPromptEventId || event.id === firstPromptEventId) });
            if (!kept) continue;
            if (credential(kept)) {
                if (strict) return { incomplete: "credential" };
                if (kept.type === "user.message") retained.push(historyGap(`wire-gap-${deletionHash(kept.id)}`, "credential-excluded"));
            }
            else retained.push(kept);
        }
        if (strict) {
            for (let i = startLength; i < retained.length; i++) contextBytes += Buffer.byteLength(JSON.stringify(retained[i]));
            if (contextBytes + (seen.size + hooks.observed.size + hooks.pending.size + hooks.required.size) * 64 + hooks.cliParents.size * 256 > limits.bytes
                || retained.length > limits.records) return { incomplete: "context-limit" };
        }
        const previous = cursor?.offset;
        cursor = tail.cursor;
        if (cursor.offset === previous) break;
    } while (cursor.backlogBytes > cursor.partialBytes);
    if (cursor.backlogBytes > cursor.partialBytes) return nextPart();
    if (sourceFileStamp(await stat(file)) !== before) return { bytes, stamp: before, changed: true };
    if (hasUnfinishedLastEntry(cursor)) return { bytes, stamp: before, reason: "unfinished-chat-entry" };
    // A prompt withheld for a credential stays in place as a content-free boundary. Any other withheld entry is missing.
    const withheld = strict ? retained.filter(e => e.type === "user.message" && e.data.wirePromptCapture?.reason === "credential-excluded") : [];
    if (strict && (cursor.backlogBytes || cursor.offset !== strict.fence.endOffset
        || cursor.identity !== strict.fence.identity || cursor.anchor !== strict.fence.anchor || diagnostics.credentialExclusions !== withheld.length
        || diagnostics.unsupportedPromptContents)) return { incomplete: "fence-or-prompt" };
    if (strict && (hooks.pending.size || [...hooks.required].some(id => hooks.observed.get(id) !== 2))) return { reason: "unmatched-tool-hook" };
    return { bytes, stamp: before, events: usageMatcherEvents(retained), unidentified, withheld };
}

// A chat-log check has no accounting-file grant. It may read exactly the selected chat,
// and only after its saved identity, current profile, roster and consumed cursor agree.
export async function examineInteraction(access, state, scenarioId, now, expected, carry, until = now) {
    const { config } = access, files = sourceHost(config), since = now - config.windowDays * 86400000;
    const result = reason => ({ reason });
    const rows = state.evidence.filter(r => r.scenarioId === scenarioId), r = rows[0], prompt = r?.userPrompt;
    const origin = recordOrigin(r), cli = origin !== "app", entry = config.cliSources?.[origin];
    if (cli ? !entry || entry.paused || access.accountHash : config.appPaused === true) return result("chat-source-unavailable");
    const inWindow = at => Date.parse(at) >= since && Date.parse(at) <= until;
    if (rows.length !== 1 || r.sample || r.isLegacy || r.synthetic || r.assessmentMembershipPruned || r.usageCalls?.length
        || !["copilot-app", "copilot-app-chat"].includes(r.sourceHost) || sessionOrigin(r.sourceSessionId) !== origin
        || r.workloadKind !== "recorded-history" || !uuid.test(rawSessionId(r.sourceSessionId)) || !r.toolCalls?.length
        || r.toolCalls.length > 32 || !prompt?.sourceEventId || !prompt.text || !Number.isFinite(Date.parse(prompt.sourceTimestamp))
        || !r.toolCalls.every(c => c.tool?.startsWith("workiq-") && c.startEventId && (c.completionEventId || isIncompleteWorkIqCall(c)))
        || !isDeepStrictEqual(filterDeletedRecords([r], state.deletion), [r])) return result("interaction-ineligible");
    if (!inWindow(prompt.sourceTimestamp)) return result("prompt-outside-window");
    if (!r.toolCalls.every(c => inWindow(c.startedAt) && (!c.completionEventId || inWindow(c.completedAt)))) return result("interaction-ineligible");
    const siblings = state.evidence.filter(s => s !== r && s.sourceSessionId === r.sourceSessionId);
    const copyIds = new Set([scenarioId]);
    for (const s of siblings) {
        if (s.userPrompt?.sourceEventId === prompt.sourceEventId) {
            if (copyIds.has(s.scenarioId) || !sameCountTarget(r, s)
                || !isDeepStrictEqual(filterDeletedRecords([s], state.deletion), [s])) return result("saved-copies-disagree");
            copyIds.add(s.scenarioId);
        } else if (s.toolCalls?.some(c => r.toolCalls.some(t => c.toolCallId === t.toolCallId || c.startEventId === t.startEventId))) {
            return result("interaction-ambiguous");
        }
    }
    const cliFile = cli && files.historyFile(r.sourceSessionId);
    const cliMeta = cli && path.join(path.dirname(cliFile), "workspace.yaml");
    const localCli = cli && !files.windowsDatabase, selectedId = rawSessionId(r.sourceSessionId);
    const ownershipStamp = ({ profile, sourceIdentity }) => digest([sourceIdentity, profile.state, profile.account?.host,
        profile.account?.id, profile.account?.login, profile.appClaimsSelected]);
    const metadataStamp = () => {
        const stamp = localCli ? ownershipStamp(localCliOwnership(files, selectedId)) : sourceMetadataStamp(files);
        const workspace = cli && statSync(cliMeta, { throwIfNoEntry: false });
        return cli ? digest([stamp, workspace ? sourceFileStamp(workspace) : null]) : stamp;
    };
    async function readBinding(verify) {
        await verify(); files.assertCurrent();
        const named = localCli && localCliOwnership(files, selectedId);
        const discovery = named ? { selectedId, sourceIdentity: named.sourceIdentity, appClaimsSelected: named.profile.appClaimsSelected }
            : await discoverSources(config, { includeIdentity: true });
        await verify();
        const profile = named ? named.profile : await readSourceMetadata(files, { profileOnly: true });
        await verify();
        if (!named && (discovery.metadataStamp !== profile.metadataStamp || sourceMetadataStamp(files) !== profile.metadataStamp)) {
            throw changed("Copilot changed while WIRE was identifying the chat. Check again.");
        }
        if (profile.state !== "available" || !profile.account?.id || !discovery.sourceIdentity || !named && discovery.sourceIdentity !== profile.sourceIdentity) return null;
        const selected = cli ? await discoverCliRoster(origin, entry, discovery, { appSessionRoot: config.sessionRoot, selectedId: rawSessionId(r.sourceSessionId) }) : discovery;
        const mapped = selected.roster.filter(s => s.eligible && s.sessionId === r.sourceSessionId), source = mapped[0];
        if (mapped.length !== 1 || source.appId !== r.sourceAppId || source.projectId !== r.projectId) return null;
        await verify();
        const stamp = cli ? digest([named ? ownershipStamp(named) : profile.metadataStamp, selected.workspaceStamp]) : profile.metadataStamp;
        if (metadataStamp() !== stamp) throw changed("The selected chat mapping changed during verification.");
        if (access.accountHash && digest([profile.sourceIdentity, profile.account.host, profile.account.id, profile.account.login.toLowerCase()]) !== access.accountHash) return null;
        const { checkedAt, ...membership } = source;
        return { source, identity: discovery.sourceIdentity, stamp,
            binding: digest([discovery.sourceIdentity, profile.account.host, profile.account.id, profile.account.login, discovery.adapter, discovery.schemaVersion, membership,
                ...(cli ? [origin, entry.sessionRoot, entry.approvedAt, selected.workspaceStamp] : [])]) };
    }
    const initial = await readBinding(access.verify);
    if (!initial) return result(cli ? "cli-source-not-matched" : "chat-account-unavailable");
    const { source, binding: sourceBinding } = initial;
    const prior = expected ?? carry?.binding;
    if (prior && sourceBinding !== prior.sourceBinding) throw changed("The checked Copilot account or chat mapping changed.");
    let metadata = initial.stamp;
    const check = () => {
        access.check(); files.assertCurrent();
        if (metadataStamp() !== metadata) throw refused("USAGE_COUNT_METADATA_CHANGED", "Copilot's chat list changed during verification.");
    };
    const verifyMetadata = async verify => {
        await verify();
        if (cli || metadataStamp() !== metadata) {
            const current = await readBinding(verify);
            if (current?.binding !== sourceBinding) throw changed("The checked Copilot account or chat mapping changed.");
            metadata = current.stamp;
        }
        check();
    };
    const context = await access.correctionContext(r.sourceSessionId);
    if (!context?.cursor) return result("saved-reading-unavailable");
    const { cursor } = context;
    if (context.selectedBackfill || cursor.backlogBytes || cursor.partialBytes || cursor.offset !== cursor.logBytes) {
        return result(!context.selectedBackfill && cursor.offset + cursor.partialBytes === cursor.logBytes && hasUnfinishedLastEntry(cursor)
            ? "unfinished-chat-entry" : "chat-not-fully-read");
    }
    // WIRE read this log to its end, but one check never rereads more than the per-file limit.
    if (context.cursor.offset > TAIL_LIMITS.initialFileBytes) return result("chat-log-too-large");
    if (prior && !isDeepStrictEqual(prior.checkpoint, context.proof)) throw changed("The saved chat history changed.");
    await verifyMetadata(access.verify);
    const file = cli ? await safeDeletionFile(path.dirname(path.dirname(cliFile)), path.join(rawSessionId(r.sourceSessionId), "events.jsonl"))
        : await safeDeletionFile(files.historyRoot(), path.join(source.sessionId, "events.jsonl"));
    let journal;
    try { journal = await readJournal(access, file, source, state.deletion, limits.bytes, {
        verifyMetadata, inWindow, cliPrompt: cli && prompt, expectedStamp: prior?.stamp, carry: carry?.read, selectedCalls: new Map(r.toolCalls.map(c => [c.toolCallId, c])),
        fence: { identity: context.cursor.identity, endOffset: context.cursor.offset, anchor: context.cursor.anchor } }); }
    catch (error) {
        if (["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) return result("chat-unavailable");
        if (error.code === "BACKFILL_GENERATION_CHANGED" || error.code === "HISTORY_SOURCE_CHANGED") throw changed("The chat file changed. Refresh its saved history before checking again.");
        throw error;
    }
    if (journal.changed) throw changed("The chat changed during the check.");
    if (journal.reason) return result(journal.reason);
    if (journal.incomplete || journal.exhausted || context.cursor.offset !== (await stat(file)).size) {
        // Names only which completeness check stopped this check, from a fixed list.
        const check = journal.incomplete ?? (journal.exhausted ? "exhausted" : "file-changed");
        return { reason: "chat-not-ready", check: completenessChecks.has(check) ? check : "other" };
    }
    await verifyMetadata(access.verify); context.assertCurrent();
    const sourceFence = { sourceBinding, checkpoint: context.proof, stamp: journal.stamp };
    const assertCurrent = () => {
        check(); context.assertCurrent();
        if (sourceFileStamp(statSync(file)) !== journal.stamp) throw changed("The checked chat log changed.");
    };
    const preparePublication = async failure => {
        if (failure && failure.code !== "USAGE_COUNT_METADATA_CHANGED") throw failure;
        // Writer admission already holds the acquisition lease; never reenter it here.
        await verifyMetadata(access.check);
    };
    if (journal.more) return { more: { binding: sourceFence, read: journal.more }, progress: journal.progress, assertCurrent, preparePublication };
    const events = journal.events, originals = extractScenarios(events, source, new Date(since).toISOString(), new Date(until).toISOString(),
        { retainedEvents: true, existingPromptAnchors: promptAnchors(state.evidence, source.sessionId) }).scenarios;
    const matches = originals.filter(s => copyIds.has(s.scenarioId)), actual = matches.length === 1 ? matches[0] : null;
    const identities = s => s.toolCalls.map(c => [c.tool, c.toolCallId, c.startEventId, c.startedAt, c.turnId, c.parentToolCallId,
        c.requestArgs, c.completionEventId, c.completedAt, c.reportedOutcome]);
    if (!actual || actual.userPrompt?.sourceEventId !== prompt.sourceEventId || actual.userPrompt.sourceTimestamp !== prompt.sourceTimestamp
        || actual.userPrompt.text !== prompt.text || !isDeepStrictEqual(identities(actual), identities(r))) return result("interaction-ambiguous");
    // A withheld prompt that could belong to this exchange (steering, an unknown run, this run, or any run when this
    // prompt's own run isn't recorded) leaves it incomplete.
    const run = events.find(e => e.id === prompt.sourceEventId)?.data?.wireUsageOrigin;
    if (journal.withheld.some(e => !run || !["idle", "queued"].includes(e.data.wireDelivery) || !e.data.wireUsageOrigin || e.data.wireUsageOrigin === run)) {
        return { reason: "chat-not-ready", check: "credential" };
    }
    let reason;
    const calls = retainedUsage(events, actual, false, value => { reason = value; return null; }, { withinReview: inWindow });
    // When the log can't establish this prompt's total, an app chat can still be counted from the same chat's rows in
    // Copilot's own token file, qualified as ordinary collection and Count tokens do, while that separate approval is current.
    if (!calls && !cli && !access.accountHash
        && config.usageRecords === true && typeof access.usageRecordsCurrent === "function" && await access.usageRecordsCurrent()) {
        const boundary = indexBoundary(files);
        let index, code;
        try { index = readUsageIndex(usageIndexFile(files.databaseFile()), source.sessionId); }
        catch (error) {
            if (error.code !== "usage_index_unreadable") throw error;
            return result(error.reason === "bounds" ? "too-large" : "records-unreadable");
        }
        const indexed = index && indexedUsage(events, actual, index, value => { code = value; return null; });
        if (!indexed) return result(index ? indexReasons[code] ?? "records-unreadable" : "no-records");
        if (indexed.length > 512 || !indexed.every(c => inWindow(c.at))
            || siblings.some(s => s.usageCalls?.some(c => indexed.some(t => t.apiCallId === c.apiCallId || t.receiptId === c.receiptId)))
            || rebindsCertifiedReceipt(certifiedIndexReceipts(state.evidence, r.sourceSessionId), r, indexed)) {
            return result("interaction-not-verified");
        }
        await verifyMetadata(access.verify);
        const proof = recoveredUsageStamp(state.pseudonymKey, recoveredUsageSource(initial.identity, config, source, context.cursor), r, indexed);
        const usage = recordedUsage(indexed);
        return { calls: indexed, proof, binding: { ...sourceFence, proof, following: null }, isolated: false, record: r, total: usage.total,
            steps: usage.steps.map(({ model, at, total }) => ({ model, at, total })),
            assertCurrent: () => {
                assertCurrent();
                if (indexBoundary(files) !== boundary) throw changed("Copilot's token records changed while saving. Check again.");
            },
            preparePublication: async failure => {
                await preparePublication(failure);
                if (!await access.usageRecordsCurrent()) throw refused("USAGE_COUNT_UNAVAILABLE", "Reading Copilot's token records is off, paused or needs a new approval.");
            } };
    }
    // A count from the log's own token records needs every entry identified.
    if (journal.unidentified) return result("unidentified-chat-entry");
    if (!calls?.length || calls.length > 512 || !calls.every(c => inWindow(c.at))
        || siblings.some(s => s.usageCalls?.some(c => calls.some(t => t.apiCallId === c.apiCallId || t.receiptId === c.receiptId))))
        return result(["no-linked-receipt", "partial-receipts", "no-end-after-tool-request", "tool-request-after-start", "tool-request-turn", "follow-up-link-unverified"].includes(reason) ? reason : "interaction-not-verified");
    if (actual.toolCalls.some(c => !c.completionEventId && !calls.some(t => t.linkedToolStarts?.includes(c.startEventId)))) {
        return result("interaction-ambiguous");
    }
    const callsByRequest = new Map(calls.map(c => [c.apiCallId, c])), runs = new Set(calls.map(c => c.origin).filter(Boolean));
    const checkpoint = usageMatcherEvents(context.events);
    let savedReason;
    const saved = retainedUsage(checkpoint, r, false, reason => { savedReason = reason; return null; }, { reviewedRequests: callsByRequest });
    for (const e of events) if (e.type === "user.message" && e.id !== prompt.sourceEventId && e.data.wireDelivery !== "steering") runs.delete(e.data.wireUsageOrigin);
    const originalsById = new Map(events.filter(e => e.type === "session.usage_record").map(e => [e.id, e]));
    // Missing receipts are recoverable. A contradictory receipt is not a missing one,
    // even if both views agree about the next prompt or the end of the chat.
    if (saved?.some(c => !callsByRequest.has(c.apiCallId)) || checkpoint.some(e => (callsByRequest.has(originalsById.get(e.id)?.data.apiCallId)
        || e.type === "session.usage_record" && (callsByRequest.has(e.data.apiCallId) || runs.has(e.data.origin)))
        && !isDeepStrictEqual(e, originalsById.get(e.id)))) return result("saved-receipt-disagreement");
    const callsByReply = new Map();
    for (const e of events) if (e.type === "assistant.message") {
        const call = callsByRequest.get(modelRequestKey(e.data.wireOriginalModel));
        if (call) callsByReply.set(e.id, call);
    }
    const replyConflict = (id, metadata) => {
        const call = callsByReply.get(id);
        if (!call) return;
        const kept = modelRequestKey(metadata);
        if (kept !== null && kept !== call.apiCallId) return "saved-request-disagreement";
        if (metadata?.modelStatus === "recorded" && metadata.model !== call.model) return "saved-model-disagreement";
    };
    for (const e of checkpoint) if (callsByReply.has(e.id)) {
        const conflict = e.type === "assistant.message" ? replyConflict(e.id, e.data.wireOriginalModel) : "saved-request-disagreement";
        if (conflict) return result(conflict);
    }
    const model = r.originalModelEvidence;
    if (model?.version === 1 && model.sourceSessionId === r.sourceSessionId && model.promptEventId === prompt.sourceEventId && Array.isArray(model.responses)) {
        for (const reply of model.responses) {
            const conflict = replyConflict(reply?.eventId, reply);
            if (conflict) return result(conflict);
        }
    }
    if (savedReason === "unmatched-saved-request") return result(savedReason);
    // Both views must identify where later work stopped belonging to the checked
    // exchange if the older checkpoint is too sparse to reproduce the original count.
    const latest = list => list.findLast(e => e.type === "user.message" && e.data.wireDelivery !== "steering");
    const root = events.find(e => e.id === prompt.sourceEventId), last = latest(events), kept = latest(checkpoint);
    const laterBoundary = (next, stored) => next && next.id !== prompt.sourceEventId && !next.agentId && !next.data.wireUsageExcluded && !next.data.parentToolCallId
        && ["idle", "queued"].includes(next.data.wireDelivery) && !next.data.wirePromptCapture?.conflict
        && !["credential-excluded", "unsupported-content"].includes(next.data.wirePromptCapture?.reason)
        && (next.data.wireUsageOrigin && next.data.wireUsageOrigin !== root?.data.wireUsageOrigin
            || next.data.messageId && next.data.messageId !== root?.data.messageId)
        && stored?.id === next.id && stored.timestamp === next.timestamp && stored.data.content === next.data.content
        && Date.parse(next.timestamp) > Date.parse(prompt.sourceTimestamp) && events.indexOf(next) > events.indexOf(root)
        && r.toolCalls.every(c => Date.parse(c.completedAt ?? c.startedAt) <= Date.parse(next.timestamp));
    let later = laterBoundary(last, kept) ? last : null;
    if (!later && root && last !== root && ["no-linked-receipt", "partial-receipts"].includes(savedReason)) {
        // Missing charges are the only gap here. An unrelated later prompt need not repeat the delivery label.
        const nextAfter = (list, owner) => list.slice(list.indexOf(owner) + 1).find(e => e.type === "user.message" && !continuesRun(e, owner));
        const savedRoot = checkpoint.find(e => e.id === root.id);
        if (isDeepStrictEqual(savedRoot, root)) {
            const next = nextAfter(events, root), stored = nextAfter(checkpoint, savedRoot);
            if (laterBoundary(next, stored) && isDeepStrictEqual(next, stored)) later = next;
        }
    }
    const endOfWork = list => list.findLastIndex(e => e.type !== "session.usage_record");
    const stopAt = endOfWork(events), keptAt = endOfWork(checkpoint), stop = events[stopAt], retainedStop = checkpoint[keptAt];
    const trailing = events.slice(stopAt + 1), trailingIds = new Set(trailing.map(e => e.id));
    // A matching receipt suffix can arrive after closure. It must meter requests
    // already observed before the close, not merely claim the same run.
    const matchedTail = () => {
        if (!isDeepStrictEqual(trailing, checkpoint.slice(keptAt + 1))) return false;
        if (!trailing.length) return true;
        const responses = new Set(events.slice(events.indexOf(root) + 1, stopAt).filter(e => e.type === "assistant.message"
            && !e.agentId && !e.data.parentToolCallId && !e.data.wireUsageExcluded).map(e => modelRequestKey(e.data.wireOriginalModel)));
        const counted = new Set(calls.map(c => c.receiptId));
        return trailing.every(e => counted.has(e.id) && responses.has(e.data.apiCallId));
    };
    const sameTail = !later && last?.id === prompt.sourceEventId && stop && !stop.agentId && !stop.data.wireUsageExcluded && !stop.data.parentToolCallId
        && ["session.shutdown", "session.completion_receipt", "assistant.turn_end"].includes(stop.type)
        && retainedStop?.type === stop.type && retainedStop.id === stop.id && retainedStop.timestamp === stop.timestamp
        && !retainedStop.agentId && !retainedStop.data.wireUsageExcluded && !retainedStop.data.parentToolCallId
        && matchedTail() && calls.every(c => Date.parse(c.at) <= Date.parse(stop.timestamp) || trailingIds.has(c.receiptId))
        && r.toolCalls.every(c => Date.parse(c.completedAt ?? c.startedAt) <= Date.parse(stop.timestamp));
    const shutdown = sameTail && stop.type === "session.shutdown";
    const checkpointMatches = isDeepStrictEqual(usageCharges(saved), usageCharges(calls));
    let completed = false;
    const samePrompt = kept && root && kept.id === root.id && kept.timestamp === root.timestamp && kept.data.content === root.data.content
        && kept.data.wireUsageOrigin === root.data.wireUsageOrigin && !kept.data.wireUsageExcluded && !kept.data.wirePromptCapture?.conflict;
    if (sameTail && stop.type === "session.completion_receipt" && stop.data.start === root?.id
        && isDeepStrictEqual(stop.data, retainedStop.data) && samePrompt) {
        const end = events.find(e => e.id === stop.data.end), savedEnds = checkpoint.filter(e => e.id === stop.data.end);
        completed = end?.type === "assistant.turn_end" && !end.agentId && !end.data.wireUsageExcluded && !end.data.parentToolCallId
            && savedEnds.length === 1 && checkpoint.indexOf(kept) < checkpoint.indexOf(savedEnds[0]) && isDeepStrictEqual(end, savedEnds[0])
            && Date.parse(end.timestamp) >= Date.parse(root.timestamp) && Date.parse(end.timestamp) <= Date.parse(stop.timestamp);
    } else if (!checkpointMatches && sameTail && stop.type === "assistant.turn_end" && samePrompt && root.data.messageId && root.data.messageId === kept.data.messageId
        && isDeepStrictEqual(stop, retainedStop)) {
        const timing = actual.responseTiming;
        if (timing?.status === "measured" && timing.association === "explicit-message-link" && timing.completionEventId === stop.id
            && isDeepStrictEqual(timing, recordedResponseTiming(context.events, prompt))
            && (r.responseTiming?.status !== "measured" || isDeepStrictEqual(timing, r.responseTiming))) {
            const final = events.find(e => e.id === timing.finalEventId), keptFinal = checkpoint.find(e => e.id === timing.finalEventId);
            const api = callsByReply.get(timing.finalEventId)?.apiCallId;
            completed = !!api && final?.type === "assistant.message" && keptFinal?.type === "assistant.message" && !final.data.wireUsageExcluded && !keptFinal.data.wireUsageExcluded
                && final.data.wireUsageOrigin === keptFinal.data.wireUsageOrigin && modelRequestKey(keptFinal.data.wireOriginalModel) === api;
        }
    }
    // Timing quite properly refuses a duration across an old result gap. For CLI
    // counts, verify the gap identities and the metered final answer itself instead.
    if (!completed && cli && !checkpointMatches && savedReason === "history-gap" && sameTail && samePrompt
        && root.data.wireUsageOrigin && stop.type === "assistant.turn_end" && isDeepStrictEqual(stop, retainedStop)) {
        const fresh = events.slice(events.indexOf(root) + 1, stopAt), old = checkpoint.slice(checkpoint.indexOf(kept) + 1, keptAt);
        const checked = new Map(fresh.filter(e => e.type === "wire.history_gap" && e.data.projected === "tool.execution_complete").map(e => [e.id, e.data.offset]));
        const oldGaps = old.filter(e => e.type === "wire.history_gap");
        const final = list => {
            const i = list.findLastIndex(e => e.type === "assistant.message"), e = list[i];
            if (!e || e.agentId || e.data.parentToolCallId || e.data.wireUsageExcluded || !e.data.finalAnswer || e.data.hasToolRequests !== false
                || !stop.data.turnId || e.data.turnId !== stop.data.turnId || e.data.wireUsageOrigin !== root.data.wireUsageOrigin
                || Date.parse(e.timestamp) < Date.parse(root.timestamp) || Date.parse(e.timestamp) > Date.parse(stop.timestamp)
                || !list.slice(i + 1).every(row => row.type === "session.usage_record" && callsByRequest.has(row.data.apiCallId))) return null;
            return e;
        };
        const a = final(fresh), b = final(old), api = a && callsByReply.get(a.id)?.apiCallId;
        completed = !!api && b?.id === a.id && b.timestamp === a.timestamp && b.data.originatingMessageId === a.data.originatingMessageId
            && modelRequestKey(b.data.wireOriginalModel) === api && oldGaps.length > 0
            && oldGaps.every(e => e.data.reason === "oversized-line" && checked.get(e.id) === e.data.offset)
            && (r.responseTiming?.status !== "measured" || r.responseTiming.finalEventId === a.id && r.responseTiming.completionEventId === stop.id);
        if (completed) {
            const gaps = new Set(oldGaps), clarified = checkpoint.map(e => gaps.has(e)
                ? { ...e, data: { ...e.data, projected: "tool.execution_complete" } } : e);
            let why;
            const confirmed = retainedUsage(clarified, r, false, code => { why = code; return null; }, { reviewedRequests: callsByRequest });
            completed = confirmed ? isDeepStrictEqual(usageCharges(confirmed), usageCharges(calls)) : ["no-linked-receipt", "partial-receipts"].includes(why);
        }
    }
    if (!checkpointMatches && !later && !shutdown && !completed) return result("checkpoint-not-stable");
    if (access.accountHash) return { calls, total: recordedUsage(calls).total, assertCurrent, preparePublication };
    const proof = recoveredUsageStamp(state.pseudonymKey, recoveredUsageSource(initial.identity, config, source, context.cursor), r, calls);
    const binding = { ...sourceFence, proof, following: shutdown || completed ? stop.id : (later ?? last)?.id ?? null };
    const usage = recordedUsage(calls);
    return { calls, proof, binding, assertCurrent, preparePublication, isolated: Boolean(later || shutdown || completed),
        shutdown: Boolean(shutdown), completed, record: r, total: usage.total,
        steps: usage.steps.map(({ model, at, total }) => ({ model, at, total })) };
}

// One chat: its journal, then only its own index rows, then the qualification ordinary collection uses.
async function examineChat(access, files, source, members, deletion, budget) {
    const outcome = (reason, extra = {}) => ({ ...extra, results: new Map(members.map(r => [r.scenarioId, { reason }])) });
    const file = files.historyFile(source.sessionId);
    let journal;
    try {
        // A chat that can't be read whole within what is left of this check is refused before reading,
        // so it doesn't use up the reading the remaining chats need.
        if (Math.min((await stat(file)).size, TAIL_LIMITS.initialFileBytes) > budget) return outcome("too-large", { bytes: 0, stamp: null });
        journal = await readJournal(access, file, source, deletion, budget);
    }
    catch (error) {
        access.check();
        if (["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code) || error instanceof BoardError && error.status === 422) {
            return outcome("chat-unavailable", { bytes: 0, stamp: null });
        }
        throw error;
    }
    if (journal.exhausted) return outcome("too-large", journal);
    if (journal.changed) return outcome("chat-changed", journal);
    if (journal.reason) return outcome(journal.reason, journal);
    // Journal receipts take precedence even when the separate accounting file is missing.
    const results = new Map(), pending = [];
    for (const record of members) {
        if (retainedUsage(journal.events, record, false)) results.set(record.scenarioId, { reason: "journal-receipts" });
        else pending.push(record);
    }
    await access.grantCurrent();
    if (!pending.length) return { bytes: journal.bytes, stamp: journal.stamp, results };
    let index, indexReason;
    try { index = readUsageIndex(usageIndexFile(files.databaseFile()), source.sessionId); }
    catch (error) {
        if (error.code !== "usage_index_unreadable") throw error;
        indexReason = error.reason === "bounds" ? "too-large" : "records-unreadable";
    }
    for (const record of pending) {
        if (!index) { results.set(record.scenarioId, { reason: indexReason ?? "no-records" }); continue; }
        let reason = null;
        const calls = indexedUsage(journal.events, record, index, code => { reason = indexReasons[code] ?? "records-unreadable"; return null; });
        results.set(record.scenarioId, calls ? { calls, total: recordedUsage(calls).total } : { reason });
    }
    return { bytes: journal.bytes, stamp: journal.stamp, rowDigest: index ? digest(index) : null, results };
}

// Approved local chats in the approved window with retained interactions that have tool calls and no total.
function population(state, discovery, config, now) {
    const roster = new Map(discovery.roster.filter(row => row.eligible).map(row => [row.sessionId, row]));
    const since = now - config.windowDays * 86400000;
    const records = qualifyUsageOwners((state.evidence ?? []).filter(r => roster.has(r.sourceSessionId) && r.userPrompt?.sourceEventId));
    const chats = new Map();
    for (const copies of Map.groupBy(records, promptAuthorship.interactionIdentity).values()) {
        if (copies.some(r => r.usageCalls?.length)) continue;
        const eligible = copies.filter(r => r.toolCalls?.length && !r.assessmentMembershipPruned && typeof r.userPrompt.text === "string"
            && Date.parse(r.userPrompt.sourceTimestamp) >= since && isDeepStrictEqual(filterDeletedRecords([r], state.deletion), [r]));
        if (!eligible.length) continue;
        const [first] = eligible, id = first.sourceSessionId;
        if (!chats.has(id)) chats.set(id, { source: roster.get(id), groups: [], records: 0, disputed: 0, sharedCharges: 0, latest: "" });
        const chat = chats.get(id);
        chat.records += eligible.length;
        for (const r of eligible) if (r.userPrompt.sourceTimestamp > chat.latest) chat.latest = r.userPrompt.sourceTimestamp;
        if (copies.some(r => r.usageGap === "shared-model-charge")) chat.sharedCharges++;
        else if (copies.length !== eligible.length || copies.slice(1).some(r => !sameCountTarget(first, r))) chat.disputed++;
        else chat.groups.push(copies);
    }
    return [...chats.values()].sort((a, b) => b.latest.localeCompare(a.latest) || a.source.sessionId.localeCompare(b.source.sessionId));
}



// Copilot's records change by a committed write to the main file or to its write-ahead log. Stats only; nothing is opened.
function indexBoundary(files) {
    const file = usageIndexFile(files.databaseFile()), stamp = name => {
        try { return sourceFileStamp(statSync(name)); }
        catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; }
    };
    return JSON.stringify([stamp(file), stamp(file + "-wal")]);
}

export function createUsageRecordCountController(session, { now = Date.now, onCommitted, coordinateRecorder = work => work(), readSlot = {} } = {}) {
    const previews = new Map(), inFlight = new Map();
    const steps = historyReadSteps(readSlot, now, id => previews.delete(id));
    const collector = () => {
        const value = collectorFor(session);
        if (!value) throw new BoardError("Collection runtime is unavailable. Nothing was counted.", 503);
        return value;
    };
    const coordinate = work => coordinateRecorder(() => collector().exclusiveActivity(work));
    async function openScope(owner, ticket, purpose, chatLog = false) {
        const access = await collector().openRecollectionScope(owner, ticket, purpose);
        if (chatLog) {
            if (!ticket || !access.newOnly || access.config.enabled !== true || typeof access.correctionContext !== "function") {
                throw refused("USAGE_COUNT_UNAVAILABLE", "Checking a chat log needs an active, approved Copilot connection.");
            }
            return access;
        }
        const unavailable = () => {
            const message = "Reading Copilot's token records is off, paused or needs a new approval.";
            return purpose === "confirm" ? refused("USAGE_COUNT_UNAVAILABLE", message) : Object.assign(new BoardError(message, 409), { code: "USAGE_COUNT_UNAVAILABLE" });
        };
        // Never under Pause, and only while the token-record approval still names this file and Copilot account.
        if (access.config.enabled !== true || access.config.appPaused === true || access.config.usageRecords !== true || typeof access.usageRecordsCurrent !== "function") throw unavailable();
        access.grantCurrent = async () => { if (!await access.usageRecordsCurrent()) throw unavailable(); access.check(); };
        await access.grantCurrent();
        return access;
    }
    const readable = state => { if (state.deletion?.pending) throw new BoardError("Finish the existing sealed deletion cleanup first.", 409); };
    const publicReceipt = ({ ownerHash, receiptHash, journalMember, journalProof, journalShutdown, journalCompleted, ...value }) => value;
    const allowed = (entry, owner, token) => entry.ownerHash === deletionHash(owner)
        || typeof token === "string" && /^[a-f0-9]{64}$/.test(token) && entry.receiptHash === deletionHash(token);
    function prune(owner, chatLog) {
        for (const [id, entry] of previews) if (entry.owner === owner && Boolean(entry.scenarioId) === chatLog || entry.expires <= now()) previews.delete(id);
    }
    const expired = () => refused("USAGE_COUNT_EXPIRED", "This reading step is no longer available. Check the chat again.");
    function withStep(owner, input, phase, run) {
        return coordinate(async () => {
            const entry = Object.hasOwn(input, "continuation") ? steps.take(owner, input, phase) : null;
            if (!entry && input.source === "chat-log" && phase === "reading") steps.discard(owner);
            try { return await run(entry); }
            catch (error) { if (entry) steps.discard(owner, entry.operationId); throw error; }
        });
    }
    function guard(access, entry, revision, flight) {
        if (!entry && !flight) return access;
        if (entry && (entry.generation !== access.generation || entry.configHash !== digest(access.config) || entry.revision !== revision)) {
            throw changed("Saved activity or the approved source changed between reading steps.");
        }
        const check = () => {
            access.check();
            if (flight?.cancelled || entry && (entry !== steps.active || entry.expires <= now())) throw expired();
        };
        check();
        return { ...access, check, verify: async () => { check(); await access.verify(); check(); } };
    }
    async function hold(access, entry, phase, part) {
        return exclusiveBoard(session, async current => {
            readable(current); access.check();
            if (entry.expires <= now()) throw expired();
            if (current.revision !== entry.revision) throw changed("Saved activity changed between reading steps.");
            await preparePublicationCheck(part.assertCurrent, part.preparePublication);
            return { ...steps.hold(entry, phase, part), source: "chat-log" };
        }, { readOnly: true });
    }
    return {
        async preview(owner, input = {}, ticket) {
            const chatLog = input?.source === "chat-log", resuming = chatLog && Object.hasOwn(input, "continuation");
            validate(input, resuming ? ["source", "operationId", "continuation"] : chatLog ? ["source", "scenarioId"] : ["origins"]);
            // Only the app's token file can be approved; a CLI's is never read, so a CLI choice is refused, not ignored.
            if (input.origins !== undefined && (!Array.isArray(input.origins) || input.origins.length !== 1 || input.origins[0] !== "app")) {
                throw Object.assign(new BoardError("Only GitHub Copilot app chats can be counted. A CLI's token file isn't read; its chats use their own token records.", 422),
                    { code: "USAGE_COUNT_SOURCE_UNSUPPORTED" });
            }
            if (chatLog && !resuming && (typeof input.scenarioId !== "string" || !input.scenarioId || input.scenarioId.length > 512)) throw new BoardError("Choose one saved interaction.", 422);
            return withStep(owner, input, "reading", async entry => {
                const scope = await openScope(owner, ticket, "preview", chatLog), { config } = scope, files = sourceHost(config);
                const state = await loadBoardState(session, { readOnly: true });
                const access = guard(scope, entry, state.revision), scenarioId = entry?.scenarioId ?? input.scenarioId, until = entry?.until ?? now();
                readable(state);
                await access.verify();
                const journal = chatLog ? await examineInteraction(access, state, scenarioId, now(), undefined, entry?.carry, until) : null;
                if (journal?.more) return hold(access, entry ?? { owner, scenarioId, until, revision: state.revision, generation: access.generation,
                    configHash: digest(config), operationId: randomUUID(), expires: until + PREVIEW_MS }, "reading", journal);
                const chats = chatLog ? [] : population(state, await discoverSources(config), config, now());
                const candidates = chats.reduce((n, chat) => n + chat.records, 0);
                if (candidates > limits.records) throw new BoardError(`More than ${limits.records.toLocaleString("en-US")} saved records need checking. Nothing was read.`, 413);
                const examined = [], refusals = new Map(), members = [];
                const include = (copies, value) => members.push({ scenarioIds: copies.map(r => r.scenarioId),
                    sourceSessionId: copies[0].sourceSessionId, calls: digest(value.calls), total: value.total });
                const refuse = (reason, n = 1) => refusals.set(reason, (refusals.get(reason) ?? 0) + n);
                if (journal?.reason) refuse(journal.reason);
                else if (chatLog) include([journal.record], journal);
                let bytes = 0, chatsRead = 0;
                for (const chat of chats) {
                    if (chat.sharedCharges) refuse("shared-model-charge", chat.sharedCharges);
                    if (chat.disputed) refuse("saved-copies-disagree", chat.disputed);
                    if (!chat.groups.length) continue;
                    if (chatsRead >= limits.sources) { refuse("over-limit", chat.groups.length); continue; }
                    if (bytes >= limits.bytes) { refuse("too-large", chat.groups.length); continue; }
                    chatsRead++;
                    const result = await examineChat(access, files, chat.source, chat.groups.map(([r]) => r), state.deletion, limits.bytes - bytes);
                    bytes += result.bytes;
                    examined.push({ sessionId: chat.source.sessionId, stamp: result.stamp, rowDigest: result.rowDigest ?? null });
                    const certified = certifiedIndexReceipts(state.evidence ?? [], chat.source.sessionId);
                    for (const copies of chat.groups) {
                        const value = result.results.get(copies[0].scenarioId);
                        if (value.calls && copies.some(r => rebindsCertifiedReceipt(certified, r, value.calls))) refuse("interaction-not-verified");
                        else if (value.calls) include(copies, value);
                        else refuse(value.reason);
                    }
                }
                await access.verify();
                return exclusiveBoard(session, async current => {
                    readable(current); access.check();
                    if (journal?.assertCurrent) await preparePublicationCheck(journal.assertCurrent, journal.preparePublication);
                    if (current.revision !== state.revision) throw new BoardError("Saved activity changed while checking. Check again.", 409);
                    prune(owner, chatLog);
                    if (previews.size >= 128) throw new BoardError("Too many open token-count previews. Close unused panels.", 429);
                    const operationId = entry?.operationId ?? randomUUID(), receiptToken = randomBytes(32).toString("hex"), expires = (chatLog ? until : now()) + PREVIEW_MS;
                    if (expires <= now()) throw expired();
                    if (entry) steps.discard(owner, entry.operationId);
                    const counts = { interactions: members.length, chats: new Set(members.map(m => m.sourceSessionId)).size,
                        tokens: members.reduce((n, m) => n + m.total, 0), refused: [...refusals.values()].reduce((n, v) => n + v, 0) };
                    if (!chatLog) {
                        const cliWithoutTotals = (state.evidence ?? []).filter(record => recordOrigin(record) !== "app"
                            && record.toolCalls?.length && !record.usageCalls?.length).length;
                        if (cliWithoutTotals) counts.cliWithoutTotals = cliWithoutTotals;
                    }
                    if (members.length) previews.set(operationId, { owner, expires, generation: access.generation, revision: state.revision,
                        configHash: digest(config), grant: digest(config.usageRecordsGrant ?? null),
                        ...(chatLog ? { scenarioId, until, continued: !!entry, journalBinding: journal.binding } : {}),
                        chats: examined.filter(c => members.some(m => m.sourceSessionId === c.sessionId)), members, counts,
                        receiptHash: deletionHash(receiptToken) });
                    return { ...(members.length ? { operationId, receiptToken, expiresAt: new Date(expires).toISOString() } : {}), counts,
                        ...(chatLog ? { source: "chat-log", modelCalls: journal.calls?.length ?? 0, steps: journal.steps ?? [], ...(journal.check ? { check: journal.check } : {}) } : {}),
                        refusals: [...refusals].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
                        limits: { chats: limits.sources, bytes: limits.bytes, fileBytes: TAIL_LIMITS.initialFileBytes, records: limits.records } };
                }, { readOnly: true });
            });
        },
        async confirm(owner, input, ticket) {
            const chatLog = input?.source === "chat-log", resuming = chatLog && Object.hasOwn(input, "continuation");
            validate(input, resuming ? ["source", "operationId", "continuation"] : chatLog ? ["operationId", "confirmed", "source"] : ["operationId", "confirmed"]);
            if (!uuid.test(input.operationId ?? "") || !resuming && input.confirmed !== true) throw new BoardError("Explicit confirmation is required.", 422);
            // From acceptance until it settles, a confirm is in flight: Check result must not report "nothing was saved" meanwhile.
            const accepted = previews.get(input.operationId) ?? (resuming && steps.active?.operationId === input.operationId ? steps.active.preview : null);
            const flight = accepted?.owner === owner && !inFlight.has(input.operationId) ? { owner, receiptHash: accepted.receiptHash } : null;
            if (flight) inFlight.set(input.operationId, flight);
            return withStep(owner, input, "verifying", async entry => {
                const observed = await loadBoardState(session, { readOnly: true });
                readable(observed);
                const prior = observed.usageRecordCounts?.operations?.[input.operationId];
                if (prior) {
                    if (!allowed(prior, owner)) throw new BoardError("This token count belongs to another panel.", 403);
                    if ((prior.source === "chat-log") !== chatLog) throw changed("The confirmation doesn't match the kind of check.");
                    return publicReceipt(prior);
                }
                const preview = entry?.preview ?? previews.get(input.operationId);
                if (!preview || preview.owner !== owner) throw refused("USAGE_COUNT_EXPIRED", "This preview is no longer available. Check again.");
                if (Boolean(preview.scenarioId) !== chatLog) throw changed("The confirmation doesn't match the kind of check.");
                previews.delete(input.operationId);
                if (preview.expires <= now()) throw refused("USAGE_COUNT_EXPIRED", "The preview expired. Check again.");
                const access = guard(await openScope(owner, ticket, "confirm", chatLog), entry, observed.revision, chatLog ? flight : null);
                const { config } = access, files = sourceHost(config);
                if (access.generation !== preview.generation || digest(config) !== preview.configHash || digest(config.usageRecordsGrant ?? null) !== preview.grant) {
                    throw changed("The source or token-record approval changed. Check again.");
                }
                if (observed.revision !== preview.revision) throw changed("Saved activity changed. Check again.");
                const since = now() - config.windowDays * 86400000;
                const byId = new Map((observed.evidence ?? []).map(r => [r.scenarioId, r]));
                const journal = chatLog ? await examineInteraction(access, observed, preview.scenarioId, now(), preview.journalBinding, entry?.carry, preview.until) : null;
                if (journal?.more) {
                    if (!preview.continued) throw changed("The checked log no longer fits the reviewed reading steps.");
                    return hold(access, entry ?? { ...preview, preview, operationId: input.operationId }, "verifying", journal);
                }
                if (chatLog && (!journal.calls || !isDeepStrictEqual(journal.binding, preview.journalBinding) || digest(journal.calls) !== preview.members[0].calls)) {
                    throw changed("The chat, its saved interaction or its token counts changed. Check this chat again.");
                }
                const roster = chatLog ? null : new Map((await discoverSources(config)).roster.filter(row => row.eligible).map(row => [row.sessionId, row]));
                // A change elsewhere in Copilot's records doesn't refuse the reread by itself: the previewed chats' rows are reread
                // (each after its own approval check) and must still match. The file boundary taken before that reread then has to
                // hold until publication. It covers the write-ahead log too, so a committed update that leaves the main file untouched
                // still refuses, and the publication guard only stats files: it never opens or reads Copilot's records.
                const boundary = chatLog ? null : indexBoundary(files);
                let bytes = 0;
                for (const chat of preview.chats) {
                    const members = preview.members.filter(m => m.sourceSessionId === chat.sessionId);
                    const groups = members.map(m => m.scenarioIds.map(id => byId.get(id)));
                    if (!roster.has(chat.sessionId) || groups.some(copies => copies.some(r => !r || r.sourceSessionId !== chat.sessionId
                        || r.usageCalls?.length || !(Date.parse(r.userPrompt?.sourceTimestamp) >= since))
                        || copies.slice(1).some(r => !sameCountTarget(copies[0], r)))) {
                        throw changed("A previewed chat or interaction is no longer eligible. Check again.");
                    }
                    const result = await examineChat(access, files, roster.get(chat.sessionId), groups.map(([r]) => r), observed.deletion, limits.bytes - bytes);
                    bytes += result.bytes;
                    if (result.stamp !== chat.stamp) throw changed("A previewed chat's history changed. Check again.");
                    if (result.rowDigest !== chat.rowDigest) throw changed("Copilot's token records for a previewed chat changed. Check again.");
                    for (const member of members) {
                        const value = result.results.get(member.scenarioIds[0]);
                        if (!value.calls || digest(value.calls) !== member.calls) {
                            throw changed("A previewed total no longer matches. Check again.");
                        }
                        chat.calls ??= new Map();
                        for (const id of member.scenarioIds) chat.calls.set(id, value.calls);
                    }
                }
                await access.verify();
                const assertCurrent = () => {
                    access.check();
                    if (preview.expires <= now()) throw refused("USAGE_COUNT_EXPIRED", "The preview expired. Check again.");
                    if (chatLog) {
                        if (Date.parse(journal.record.userPrompt.sourceTimestamp) < now() - config.windowDays * 86400000) throw changed("The interaction left the approved date window.");
                        journal.assertCurrent(); return;
                    }
                    if (indexBoundary(files) !== boundary) throw changed("Copilot's token records changed while saving. Check again.");
                    for (const chat of preview.chats) {
                        let stamp = null;
                        try { stamp = sourceFileStamp(statSync(files.historyFile(chat.sessionId))); } catch { stamp = null; }
                        if (stamp !== chat.stamp) throw changed("A previewed chat's history changed. Check again.");
                    }
                };
                const calls = chatLog ? new Map([[preview.scenarioId, journal.calls]]) : new Map(preview.chats.flatMap(chat => [...chat.calls]));
                // Like a collection pass that read token records, the write commits only while the same account holds the approval.
                const grantCurrent = access.grantCurrent;
                const committed = await access.admit(() => exclusiveBoard(session, async (state, save) => {
                    readable(state);
                    if (state.revision !== preview.revision) throw changed("Saved activity changed. Check again.");
                    if (chatLog) await preparePublicationCheck(assertCurrent, journal.preparePublication);
                    else { await grantCurrent(); assertCurrent(); }
                    let written = 0;
                    const records = state.evidence.map(record => {
                        if (!calls.has(record.scenarioId)) return record;
                        if (record.usageCalls?.length) throw changed("A previewed interaction already has a total. Check again.");
                        written++;
                        return { ...record, usageCalls: calls.get(record.scenarioId), usageGap: null };
                    });
                    if (written !== calls.size) throw changed("Previewed interactions changed. Check again.");
                    access.dispatched();
                    await stageEvidenceSnapshot(session, state, { records, importCoverage: state.importCoverage });
                    const operation = { operationId: input.operationId, ownerHash: deletionHash(owner), receiptHash: preview.receiptHash,
                        ...(chatLog ? { source: "chat-log", modelCalls: journal.calls.length, ...(journal.isolated ? {
                            journalMember: recoveredUsageMember(state.pseudonymKey, journal.record), journalProof: journal.proof,
                            ...(journal.shutdown ? { journalShutdown: true } : journal.completed ? { journalCompleted: true } : {}) } : {}) } : {}),
                        phase: "complete", completedAt: new Date(now()).toISOString(), counts: preview.counts };
                    state.usageRecordCounts = { schemaVersion: 1, operations: { ...state.usageRecordCounts?.operations, [input.operationId]: operation } };
                    state.revision++;
                    await save(state, assertCurrent, chatLog ? journal.preparePublication : async failure => { if (failure) throw failure; await grantCurrent(); });
                    onCommitted?.(state);
                    return publicReceipt(operation);
                }));
                if (entry) steps.discard(owner, entry.operationId);
                return committed;
            }).finally(() => { if (flight && inFlight.get(input.operationId) === flight) inFlight.delete(input.operationId); });
        },
        async status(owner, input) {
            validate(input, ["operationId", "receiptToken"]);
            if (!uuid.test(input.operationId ?? "")) throw new BoardError("Invalid token-count receipt.", 422);
            return exclusiveBoard(session, state => {
                const entry = state.usageRecordCounts?.operations?.[input.operationId], accepted = previews.get(input.operationId);
                // The original operation can still commit while its confirm is in flight, or while its preview is valid and a
                // delayed confirm may yet arrive. Either way the answer is not final.
                const verifying = steps.active?.phase === "verifying" && steps.active.operationId === input.operationId
                    && steps.active.expires > now() ? steps.active.preview : null;
                const open = inFlight.get(input.operationId) ?? verifying ?? (accepted && accepted.expires > now() ? accepted : null);
                if (!entry && open) {
                    if (open.owner !== owner && !(typeof input.receiptToken === "string" && /^[a-f0-9]{64}$/.test(input.receiptToken)
                        && deletionHash(input.receiptToken) === open.receiptHash)) throw new BoardError("This token-count receipt is not authorized for this panel.", 403);
                    return { operationId: input.operationId, phase: "verification-incomplete" };
                }
                if (!entry) return { operationId: input.operationId, phase: "not-started" };
                if (!allowed(entry, owner, input.receiptToken)) throw new BoardError("This token-count receipt is not authorized for this panel.", 403);
                return publicReceipt(entry);
            }, { readOnly: true });
        },
        cancel(owner, input) {
            validate(input, ["operationId"]);
            if (previews.get(input.operationId)?.owner === owner) previews.delete(input.operationId);
            steps.discard(owner, input.operationId);
            const flight = inFlight.get(input.operationId);
            if (flight?.owner === owner) flight.cancelled = true;
            return { cancelled: true };
        },
        release(owner) {
            steps.discard(owner);
            for (const flight of inFlight.values()) if (owner === undefined || flight.owner === owner) flight.cancelled = true;
            for (const [id, entry] of previews) if (owner === undefined || entry.owner === owner) previews.delete(id);
        },
    };
}
