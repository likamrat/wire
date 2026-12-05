import { createHash } from "node:crypto";
import { TAIL_LIMITS } from "./collector-io.mjs";
import { qualifiedHooks } from "./completion-recovery.mjs";
import { checkpointPromptEvidence } from "./exact-checkpoint-evidence.mjs";
import { retainEvent } from "./collector.mjs";
import { callIdentity, deletionMarkers, eventIdentity, filterDeletedRecords, recordUnits } from "./deletion-identities.mjs";
import { isWorkIqTool } from "./graph-history.mjs";
import { completionResult } from "./graph-history-io.mjs";
import { extractScenarios, managedErrorServers, qualifiedResultPaths } from "./history.mjs";
import { findCredentialFindings } from "./privacy-text.mjs";
import { promptAuthorship, promptRecord } from "./prompt-authorship.mjs";
import { BoardError } from "./store.mjs";

// Per selected source. Do not truncate an index or discard an older collision on overflow.
const limits = Object.freeze({ parts: 1024, entries: 20000, candidates: 1024, retainedBytes: 4 * 1024 ** 2,
    memberBytes: 16384, nodes: 4096, depth: 24, requests: 32, indexKeys: 65536,
    checkpointBytes: 2 * 1024 ** 2, markers: 100000, contextKeys: 4096, originHops: 32 });
const P = "user.message", A = "assistant.message", S = "tool.execution_start", E = "tool.execution_complete";
const TURN_START = "assistant.turn_start", TURN_END = "assistant.turn_end";
const MODE_CHANGE = "session.mode_changed", PERMISSIONS = "session.permissions_changed", MODE_NOTICE = "session.mode_notice_delivered";
const EXTERNAL_OPEN = "external_tool.requested", EXTERNAL_CLOSE = "external_tool.completed";
const CANVAS_OPEN = "session.canvas.recorded", CANVAS_CLOSE = "session.canvas.removed";
const sessionModes = new Set(["interactive", "plan", "autopilot"]);
const permissionModes = new Set(["manual", "assisted", "allow-all"]);
const permissionTransition = ["previousAllowAllPermissions", "allowAllPermissions", "previousAllowAllPermissionMode", "allowAllPermissionMode"];
const promptHooks = ["sessionStart", "userPromptSubmitted", "userPromptTransformed"];
const taskPromptFields = ["parentAgentTaskId", "interactionId", "supportedNativeDocumentMimeTypes", "responsesReasoning"];
const reasoningEfforts = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const rootKeys = ["id", "type", "timestamp", "parentId", "agentId", "data", "checkpoint", "ephemeral"];
const dataKeys = {
    "session.start": ["sessionId", "version", "startTime", "producer", "copilotVersion", "alreadyInUse", "context",
        "contextTier", "githubMcpToolConfig", "reasoningEffort", "remoteSteerable", "selectedModel"],
    [P]: ["messageId", "turnId", "content", "source", "isAutopilotContinuation", "transformedContent", "delivery", "agentMode", ...taskPromptFields],
    [A]: ["messageId", "originatingMessageId", "turnId", "parentToolCallId", "toolRequests", "content", "model", "phase", "apiCallId"],
    [S]: ["toolCallId", "toolName", "mcpToolName", "mcpServerName", "mcpConfigServerName", "arguments",
        "turnId", "parentToolCallId", "mcpTransport", "model"],
    [E]: ["toolCallId", "success", "turnId", "parentToolCallId", "model", "error", "result"],
    [TURN_START]: ["turnId"], [TURN_END]: ["turnId"],
    [MODE_CHANGE]: ["previousMode", "newMode"],
    [PERMISSIONS]: ["previousMode", "mode", ...permissionTransition],
    [MODE_NOTICE]: ["mode", "instructionUpdatePersisted"],
    "session.info": ["infoType", "message", "tip", "url"], "session.warning": ["warningType", "message"],
    "session.usage_checkpoint": ["totalNanoAiu"], "system.message": ["role", "content", "interactionId", "metadata"],
    [EXTERNAL_OPEN]: ["sessionId", "requestId", "toolCallId", "toolName", "arguments"], [EXTERNAL_CLOSE]: ["requestId"],
    [CANVAS_OPEN]: ["extensionId", "canvasId", "instanceId", "title"], [CANVAS_CLOSE]: ["extensionId", "canvasId", "instanceId"],
    "hook.start": ["hookInvocationId", "hookType", "input"],
    "hook.end": ["hookInvocationId", "hookType", "success", "output"],
};
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, names) => object(value) && Object.keys(value).every(key => names.includes(key));
const id = value => typeof value === "string" && value.length <= 512 && /^[A-Za-z0-9_.:-]+$/.test(value);
const sha = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const instant = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const hash = text => createHash("sha256").update(text).digest("hex");
const refuse = why => { throw Object.assign(new BoardError(`Cannot verify individual calls: ${why}.`, 422),
    { code: "EXACT_EVIDENCE_UNVERIFIED" }); };
const bound = () => { throw Object.assign(new BoardError("This source exceeds the individual-call proof limit.", 413),
    { code: "EXACT_EVIDENCE_LIMIT" }); };
const credential = text => findCredentialFindings(text).length !== 0;

// Check depth before stringify/parser helpers. For checkpoint comparisons use the on-disk JSON
// preimage (object order and JS-only undefined properties aren't retained facts).
function jsonPreimage(value, { sorted = false, visitString, maxChars = TAIL_LIMITS.maxLineBytes } = {}) {
    let nodes = 0, chars = 0;
    function walk(v, depth) {
        if (++nodes > limits.nodes || depth > limits.depth) bound();
        if (typeof v === "number" && !Number.isFinite(v)) refuse("nonfinite JSON value");
        if (typeof v === "string") {
            if ((chars += v.length) > maxChars) bound();
            visitString?.(v);
        }
        if (Array.isArray(v)) {
            if (v.length > limits.nodes) bound();
            return v.map(child => walk(child, depth + 1));
        }
        if (object(v)) {
            const names = Object.keys(v);
            if (names.length > limits.nodes) bound();
            if (sorted) names.sort();
            return Object.fromEntries(names.map(k => {
                if ((chars += k.length) > maxChars) bound();
                return [k, walk(v[k], depth + 1)];
            }));
        }
        return v;
    }
    return JSON.stringify(walk(value, 0));
}

function checkpointIndex(rows, witness) {
    if (!Array.isArray(rows) || rows.length > 2 * TAIL_LIMITS.maxContextEvents) bound();
    const index = new Map();
    let bytes = 0;
    for (const row of rows) {
        // Even a reference/legacy/unknown row can contradict a chain. Look for its aliases
        // before requiring a recognized type or field layout, including nested request IDs.
        const refs = new Set();
        const text = jsonPreimage(row, { sorted: true, visitString: v => { if (id(v)) refs.add(hash(v)); } });
        if ((bytes += Buffer.byteLength(text)) > limits.checkpointBytes) bound();
        const signature = hash(text);
        witness.update(signature);
        for (const ref of refs) {
            const matches = index.get(ref) ?? [];
            if (matches.length <= 4) matches.push(signature);
            index.set(ref, matches);
        }
        if (index.size > limits.indexKeys) bound();
    }
    return index;
}

// Deletion markers are whole-store, not per source: look them up in place rather than bounding their count.
function markerSet(values) {
    if (!Array.isArray(values) || !values.every(sha)) bound();
    return deletionMarkers(values);
}
function logicalName(d) {
    return d.mcpToolName ?? d.toolName?.replace(/^workiq-/, "");
}
function qualifiedName(d, mapped) {
    const logical = logicalName(d);
    if (!isWorkIqTool({ ...d, wireManagedWorkIq: mapped })) return false;
    const server = d.mcpServerName ?? d.mcpConfigServerName;
    if (server && d.mcpConfigServerName && server !== d.mcpConfigServerName) return false;
    return (!server || server === "workiq") && d.toolName === `workiq-${logical}`
        || (server === "workiq" || mapped && server === undefined) && d.toolName === logical
        || mapped && /^cc-[A-Za-z0-9_-]+$/.test(server ?? "") && [logical, `${server}-${logical}`].includes(d.toolName);
}
function rawRefs(e, causalParent) {
    const d = e.data;
    return [e.id, causalParent ? undefined : e.parentId, e.agentId, d.toolCallId, d.parentToolCallId, d.messageId, d.originatingMessageId, d.apiCallId,
        // Starts in the same turn aren't necessarily the same request. A second response
        // claiming the turn, on the other hand, makes this narrow attribution ambiguous.
        ...([P, A].includes(e.type) ? [d.turnId] : []), ...(d.toolRequests ?? []).map(r => r.toolCallId)].filter(id);
}
function ordinaryEnvelope(e) {
    if (!keys(e, rootKeys) || !id(e.id) || !instant(e.timestamp) || !Object.hasOwn(dataKeys, e.type)
        || !keys(e.data, dataKeys[e.type])) return false;
    const d = e.data;
    return (!Object.hasOwn(d, "output") || e.type === "hook.end" && promptHooks.includes(d.hookType))
        && (![S, E].includes(e.type) || id(d.toolCallId)) && (e.type !== S || id(d.toolName))
        && ["agentId", "parentId"].every(k => !Object.hasOwn(e, k) || id(e[k])
            || k === "parentId" && e.type === "session.start" && e.parentId === null)
        && ["messageId", "originatingMessageId", "turnId", "toolCallId", "parentToolCallId", "apiCallId",
            "toolName", "mcpToolName", "mcpServerName", "mcpConfigServerName", "model", "mcpTransport"]
            .every(k => !Object.hasOwn(d, k) || id(d[k]))
        && (!Object.hasOwn(d, "toolRequests") || Array.isArray(d.toolRequests) && d.toolRequests.length <= limits.requests
            && d.toolRequests.every(r => keys(r, ["toolCallId"]) && id(r.toolCallId)));
}

function fieldsMatch(item, digest) {
    return item.originalDigest === digest || item.fieldsDigest === digest;
}
function boundedMetadata(e, item) {
    return item.endOffset - item.offset <= limits.memberBytes && fieldsMatch(item, hash(jsonPreimage(e)));
}

function sensitiveOriginal(e) {
    // JSON quoting can obscure assignments embedded in a string. Screen both
    // original scalars and serialized key/value pairs.
    let sensitive = false;
    const text = jsonPreimage(e, { visitString: v => { sensitive ||= credential(v); } });
    return sensitive || credential(text);
}

// Protocol-v3 StartData, WorkingDirectoryContext and GitHubMcpToolConfig.
// Only the bounded observed subset is supported; none of it establishes a grant.
function sdkStartup(d) {
    const text = s => typeof s === "string" && s.length > 0 && s.length <= 4096 && s.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(s);
    const flags = (o, names) => names.every(k => !Object.hasOwn(o, k) || typeof o[k] === "boolean");
    const c = d.context, tools = d.githubMcpToolConfig;
    return instant(d.startTime) && id(d.producer) && id(d.copilotVersion)
        && flags(d, ["alreadyInUse", "remoteSteerable"])
        && ["reasoningEffort", "selectedModel"].every(k => !Object.hasOwn(d, k) || id(d[k]))
        && (!Object.hasOwn(d, "contextTier") || [null, "default", "long_context"].includes(d.contextTier))
        && (!Object.hasOwn(d, "context") || keys(c, ["cwd", "gitRoot", "repository", "repositoryHost", "branch", "headCommit", "baseCommit", "hostType", "pendingGitContext"])
            && text(c.cwd) && flags(c, ["pendingGitContext"]) && (!Object.hasOwn(c, "hostType") || ["github", "ado"].includes(c.hostType))
            && ["gitRoot", "repository", "repositoryHost", "branch", "headCommit", "baseCommit"].every(k => !Object.hasOwn(c, k) || text(c[k])))
        && (!Object.hasOwn(d, "githubMcpToolConfig") || keys(tools, ["additionalTools", "additionalToolsets", "enableAllTools", "enableInsidersMode"])
            && flags(tools, ["enableAllTools", "enableInsidersMode"]) && ["additionalTools", "additionalToolsets"].every(k =>
                !Object.hasOwn(tools, k) || Array.isArray(tools[k]) && tools[k].length <= 64 && tools[k].every(id)));
}

function matchesNext(window, e, selected, managed, causalParent) {
    const [p, a, s] = window, d = e.data;
    switch (e.type) {
    case P: return true;
    case A: return window.length === 1 && e.parentId === (p.journal?.last ?? p.event.id) && d.originatingMessageId === p.message
        && (!p.journal || e.timestamp >= p.journal.at && (!p.journal.turn || p.journal.turn === d.turnId))
        && id(d.messageId) && id(d.turnId) && (p.anchored || !p.turn || p.turn === d.turnId) && d.toolRequests?.length === 1;
    case S: return window.length === 2 && selected && e.parentId === a.event.id && d.toolCallId === a.request
        && d.turnId === a.turn && (!a.needsMappedStart || managed.has(e.id))
        && qualifiedName(d, managed.has(e.id)) && object(d.arguments);
    case E: return window.length === 3 && e.parentId === (causalParent ?? s.event.id) && d.toolCallId === a.request
        && d.turnId === a.turn && (!Object.hasOwn(d, "success") || typeof d.success === "boolean");
    default: return false;
    }
}

// A synchronous, one-source, one-pass verifier. Caller owns selected-source mapping,
// physical file/EOF and checkpoint fences, access, cancellation, aliases and publication.
export function createExactEvidence(source, scope, { deletion, checkpointEvents, existingRecords = [] } = {}) {
    const { sessionId } = source;
    const { since, until } = scope;
    if (!id(sessionId) || source.eligible !== true || !instant(since) || !instant(until) || since > until) {
        refuse("unsupported selected source or interval");
    }
    const ids = source.managedWorkIqEventIds ?? [];
    if (!Array.isArray(ids) || ids.length > limits.markers || !ids.every(id)) bound();
    const managed = new Set(ids);
    const agentCreated = source.promptCreation?.actor === "agent";
    const parserSource = Object.fromEntries(["sessionId", "appId", "appUrl", "project", "projectId", "name", "checkedAt", "adapter"]
        .map(k => [k, source[k]]));
    if (Object.values(parserSource).some(v => v != null && (typeof v !== "string" || v.length > 4096))
        || credential(JSON.stringify(parserSource))) refuse("unsupported source metadata");
    const deletedEvents = markerSet(deletion?.events ?? []), deletedCalls = markerSet(deletion?.contextCalls ?? []);
    const deletedUnits = markerSet(deletion?.identities ?? []);
    const witness = createHash("sha256").update(JSON.stringify(["wire-exact-v1", sessionId, since, until]));
    for (const eventId of ids) witness.update(JSON.stringify(eventId));
    const checkpoint = checkpointIndex(checkpointEvents, witness);
    const promptEvidence = checkpointPromptEvidence(checkpointEvents, checkpoint, { id, hash, jsonPreimage, maxCurrentCalls: limits.entries });
    // A source-local, exact prompt preimage is corroboration, not authority
    // to recover a missing or changed prompt. Never carry its stored text.
    const parents = new Map();
    for (const prior of existingRecords) {
        if (prior.sourceSessionId === sessionId) promptEvidence.noteCurrent(prior);
        const key = prior.userPrompt?.sourceEventId;
        if (prior.sourceSessionId !== sessionId || !id(key)) continue;
        const usable = prior.workloadKind === "recorded-history" && !prior.isLegacy && !prior.assessmentMembershipPruned
            && !prior.userPrompt.capture?.conflict && prior.scenarioId === `history-${sessionId}-${key}`
            && typeof prior.userPrompt.text === "string" && prior.userPrompt.text.length <= limits.memberBytes
            && Buffer.byteLength(JSON.stringify(prior.userPrompt)) <= limits.memberBytes;
        parents.set(key, !parents.has(key) && usable ? hash(jsonPreimage(prior.userPrompt, { sorted: true })) : null);
        if (parents.size > limits.indexKeys) bound();
    }

    const uses = new Map(), turns = new Map(), names = new Set(), externalNames = new Set(), hooks = [], proposals = [];
    const contextRefs = new Map(), parentTaskRefs = new Set();
    let openTurn, lastModeNotice, openHook, lastJournalCompletion, lifecycle, setup, lastTaskPrompt;
    let window = [], firstPrompt, boot, bootEnd, sourceIdentity, stamp, size, offset = 0, parts = 0, entries = 0, projected = 0;
    let starts = 0, resultBytes = 0, terminal = false;
    let requireDistinctOriginals = false, distinctOriginals = true;
    const used = key => uses.get(key) ?? 0;
    const count = key => {
        uses.set(key, used(key) + 1);
        if (uses.size + contextRefs.size > limits.indexKeys) bound();
    };
    function permittedContextId(value) {
        return value !== sessionId && value !== boot && !managed.has(value) && !credential(value)
            && !deletedEvents.has(eventIdentity(sessionId, value)) && !deletedCalls.has(callIdentity(sessionId, value));
    }
    function contextKey(value) {
        if (!permittedContextId(value)) refuse("context has a reserved, sensitive or suppressed identity");
        return hash(value);
    }
    function claimContext(key, signatures) {
        if (contextRefs.has(key)) refuse("context identities are not unique");
        contextRefs.set(key, signatures);
        if (contextRefs.size > limits.contextKeys || uses.size + contextRefs.size > limits.indexKeys) bound();
    }
    // parentId is journal order; originatingMessageId identifies the initiating user.
    // Only keep the screened prompt while a bounded sequence of fully classified
    // originals explicitly points back to it. Never retain intervening notice text.
    function advanceOrigin(e, item, turn = false) {
        const p = window.length === 1 && window[0];
        if (!p || e.parentId !== (p.journal?.last ?? p.event.id)) return false;
        if (e.agentId || e.timestamp < (p.journal?.at ?? p.event.timestamp) || e.timestamp > until
            || (p.journal?.hops ?? 0) >= limits.originHops || !item.originalDigest) refuse("unqualified originating-message journal");
        const j = p.journal ??= { hops: 0 };
        if (!j.hops) {
            const parent = hash(p.event.id);
            count(parent); p.refs.push(parent);
        }
        const sig = turn ? timingSignature(e) : null;
        claimContext(contextKey(e.id), sig ? [sig] : []);
        if (turn) {
            if (j.turn || !id(e.data.turnId) || !p.anchored && p.turn && p.turn !== e.data.turnId) refuse("competing originating turn");
            j.turn = e.data.turnId;
            j.signature = sig;
            const turnKey = contextKey(j.turn);
            count(turnKey); p.refs.push(turnKey);
        }
        j.last = e.id; j.at = e.timestamp; j.hops++;
        requireDistinctOriginals = true;
        return true;
    }
    const timingSignature = e => hash(jsonPreimage(retainEvent(e, {}), { sorted: true }));
    // A linked timing marker contributes its retained preimage, never an inferred
    // parent or a missing turn ID. All other admitted timing markers are disjoint.
    function boundary(e, item) {
        if (e.agentId || !id(e.data.turnId) || !boundedMetadata(e, item)) {
            refuse("unsupported turn boundary");
        }
        if (e.type === TURN_START && advanceOrigin(e, item, true)) return;
        const close = lastJournalCompletion;
        if (e.type === TURN_END && close?.endOffset === item.offset && e.parentId === close.id && e.data.turnId === close.turn
            && e.timestamp >= close.at && e.timestamp <= until) {
            const sig = timingSignature(e);
            claimContext(contextKey(e.id), [sig]);
            for (const ref of [hash(close.id), hash(close.turn)]) { count(ref); close.proposal.refs.push(ref); }
            close.proposal.signatures.push(sig);
            lastJournalCompletion = null;
            return;
        }
        if (e.parentId) refuse("unqualified journal parent for a turn boundary");
        const key = contextKey(e.data.turnId), signature = hash(jsonPreimage(e, { sorted: true }));
        claimContext(contextKey(e.id), [signature]);
        if (e.type === TURN_END && openTurn?.endOffset === item.offset && openTurn.key === key) {
            if (e.timestamp < openTurn.timestamp) refuse("reversed turn boundaries");
            contextRefs.get(key).push(signature);
        } else claimContext(key, [signature]);
        openTurn = e.type === TURN_START ? { key, timestamp: e.timestamp, endOffset: item.endOffset } : null;
        window = [];
    }
    // Closed SDK notice schemas. No display text, counter or setting supplies an identity or grant.
    function noticeBoundary(e, item) {
        const d = e.data;
        if (e.type === "system.message" && (Object.hasOwn(d, "interactionId") || Object.hasOwn(d, "metadata"))) {
            // SystemMessageData.interactionId identifies the run receiving model input,
            // not the initiating message. Only the direct original pair can share this ID.
            const m = d.metadata;
            if (lastTaskPrompt?.end !== item.offset || e.parentId !== lastTaskPrompt.id || e.agentId
                || e.timestamp < lastTaskPrompt.at || d.interactionId !== lastTaskPrompt.interaction) {
                refuse("the system instruction is not linked to the same prompt and receiving interaction");
            }
            if (!["system", "developer"].includes(d.role) || typeof d.content !== "string" || !d.content.length || !d.content.isWellFormed()
                || !keys(m, ["promptVersion", "variables"]) || Object.hasOwn(m, "variables") && !object(m.variables)
                || Object.hasOwn(m, "promptVersion") && (typeof m.promptVersion !== "string" || !m.promptVersion.isWellFormed())) {
                refuse("the system instruction has an unsupported role or template layout");
            }
            if (Buffer.byteLength(jsonPreimage({ ...e, data: { ...d, content: "" } })) > limits.memberBytes) {
                refuse("the system instruction's template fields exceed the individual-record limit");
            }
            if (!item.originalDigest || !fieldsMatch(item, hash(jsonPreimage(e)))) refuse("the complete original system instruction could not be verified");
            if (sensitiveOriginal(e)) refuse("the system instruction was excluded by the privacy check");
            if (!advanceOrigin(e, item)) {
                // Out-of-scope or otherwise ineligible original: classify the notice,
                // but do not keep its text or use it to create a new origin.
                claimContext(contextKey(e.id), []);
                window = [];
            }
            return;
        }
        const text = s => typeof s === "string" && s.length > 0 && s.length <= 8192 && s.isWellFormed();
        let valid, taskId;
        switch (e.type) {
        case MODE_CHANGE: valid = sessionModes.has(d.previousMode) && sessionModes.has(d.newMode); break;
        case PERMISSIONS:
            if (keys(d, ["mode", "previousMode"])) {
                valid = permissionModes.has(d.mode) && (!Object.hasOwn(d, "previousMode") || permissionModes.has(d.previousMode));
            } else {
                const agrees = (flag, mode) => typeof flag === "boolean" && mode === (flag ? "on" : "off");
                valid = keys(d, permissionTransition) && agrees(d.previousAllowAllPermissions, d.previousAllowAllPermissionMode)
                    && agrees(d.allowAllPermissions, d.allowAllPermissionMode);
            }
            break;
        case MODE_NOTICE: valid = sessionModes.has(d.mode) && (!Object.hasOwn(d, "instructionUpdatePersisted") || typeof d.instructionUpdatePersisted === "boolean"); break;
        case "session.info":
            valid = id(d.infoType) && text(d.message) && (!Object.hasOwn(d, "tip") || text(d.tip));
            if (Object.hasOwn(d, "url")) {
                taskId = typeof d.url === "string" && /^https:\/\/github\.com\/copilot\/tasks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(d.url)?.[1];
                valid &&= d.infoType === "remote" && !!taskId && !Object.hasOwn(d, "tip");
            }
            break;
        case "session.warning": valid = id(d.warningType) && text(d.message); break;
        case "session.usage_checkpoint": valid = Number.isSafeInteger(d.totalNanoAiu) && d.totalNanoAiu >= 0; break;
        case "system.message": valid = ["system", "developer"].includes(d.role) && text(d.content); break;
        }
        const prior = lastModeNotice;
        if (!valid || e.agentId || item.endOffset - item.offset > limits.memberBytes
            || !fieldsMatch(item, hash(jsonPreimage(e))) || sensitiveOriginal(e)) refuse("unsupported session notice");
        if (taskId) {
            // A remote task reference is not a prompt link. Never follow the URL.
            claimContext(contextKey(taskId), []);
        } else if (advanceOrigin(e, item)) return;
        if (e.parentId && e.parentId !== boot && !(prior?.endOffset === item.offset && prior.key === hash(e.parentId)
                && prior.timestamp <= e.timestamp)) refuse("unqualified journal parent for a session notice");
        const key = contextKey(e.id);
        // The collector does not retain these events: a checkpoint claiming their IDs
        // would contradict their proposed role as disjoint session metadata.
        claimContext(key, []);
        lastModeNotice = { key, endOffset: item.endOffset, timestamp: e.timestamp };
        window = [];
    }
    // External tools and canvas surfaces have their own identities. Only classify
    // a closed pair; neither event completes a Work IQ call or bridges an origin.
    function lifecycleBoundary(e, item) {
        const d = e.data, external = e.type === EXTERNAL_OPEN || e.type === EXTERNAL_CLOSE;
        const open = e.type === EXTERNAL_OPEN || e.type === CANVAS_OPEN;
        const values = external ? [d.requestId] : [d.extensionId, d.canvasId, d.instanceId];
        if (e.agentId || item.endOffset - item.offset > limits.memberBytes || !fieldsMatch(item, hash(jsonPreimage(e)))
            || sensitiveOriginal(e) || !values.every(id)) refuse("unsupported external or canvas record");
        const keysForPair = values.map(contextKey);
        if (open) {
            if (lifecycle || e.parentId && e.parentId !== boot || external && (d.sessionId !== sessionId || !id(d.toolCallId)
                || !id(d.toolName) || Object.hasOwn(d, "arguments") && !keys(d.arguments, []))
                || !external && Object.hasOwn(d, "title") && (typeof d.title !== "string" || d.title.length > 512 || !d.title.isWellFormed())) {
                refuse("unsupported external or canvas opener");
            }
            if (external && (isWorkIqTool({ ...d, wireManagedWorkIq: true }) || /^workiq[-.]/i.test(d.toolName))) {
                refuse("external request is not independently disjoint from Work IQ");
            }
            const eventKey = contextKey(e.id);
            for (const k of [eventKey, ...keysForPair, ...(external ? [contextKey(d.toolCallId)] : [])]) claimContext(k, []);
            if (external) externalNames.add(hash(d.toolName));
            lifecycle = { external, keysForPair, eventKey, at: e.timestamp, end: item.endOffset };
        } else {
            if (lifecycle?.external !== external || lifecycle.end !== item.offset || e.timestamp < lifecycle.at
                || !id(e.parentId) || contextKey(e.parentId) !== lifecycle.eventKey
                || !keysForPair.every((v, i) => v === lifecycle.keysForPair[i])) refuse("unmatched external or canvas close");
            claimContext(contextKey(e.id), []);
            requireDistinctOriginals = true;
            lifecycle = null;
        }
        window = [];
    }
    function hook(e, projected, item) {
        const d = e.data, input = d.input;
        if (!boot || e.parentId !== boot || e.agentId || d.hookType !== "postToolUse" || !id(d.hookInvocationId)
            || !keys(input, ["sessionId", "toolCallId", "toolName", "toolArgs", ...(!projected ? ["toolResult"] : [])])
            || input.sessionId !== sessionId || !id(input.toolCallId) || !id(input.toolName) || !keys(input.toolArgs, [])) {
            refuse("an omitted or unsupported hook cannot be classified");
        }
        const refs = [e.id, d.hookInvocationId, input.toolCallId].map(hash);
        if (new Set(refs).size !== refs.length) refuse("ambiguous hook identities");
        for (const key of refs) count(key);
        hooks.push({ refs, name: hash(input.toolName) });
        openHook = !projected && !Object.hasOwn(input, "toolResult") && permittedContextId(input.toolCallId)
            && !credential(input.toolName) && boundedMetadata(e, item)
            ? { refs, timestamp: e.timestamp, endOffset: item.endOffset } : null;
        window = [];
    }
    function closeHook(e, item) {
        const d = e.data;
        if (openHook?.endOffset !== item.offset || e.agentId || !id(e.parentId) || !id(d.hookInvocationId)
            || d.hookType !== "postToolUse" || typeof d.success !== "boolean" || e.timestamp < openHook.timestamp
            || !boundedMetadata(e, item) || contextKey(e.parentId) !== openHook.refs[0]
            || contextKey(d.hookInvocationId) !== openHook.refs[1] || openHook.refs.some(key => checkpoint.has(key))) {
            refuse("the hook end is not uniquely linked to a disjoint original hook");
        }
        claimContext(contextKey(e.id), []);
        openHook = null;
        window = [];
    }
    // These hook copies never supply a prompt. Only their complete original
    // sequence followed by the matching actual user.message can close it.
    function firstPromptHook(e, item) {
        if (!setup) {
            if (firstPrompt || e.type !== "hook.start" || e.data.hookType !== promptHooks[0]
                || !id(e.parentId) || !(e.parentId === boot && item.offset === bootEnd) && !(lastModeNotice?.endOffset === item.offset
                    && hash(e.parentId) === lastModeNotice.key && lastModeNotice.timestamp <= e.timestamp)) refuse("unbound prompt initialization");
            setup = { step: 0, last: e.parentId, at: e.timestamp, firstAt: e.timestamp };
        }
        const d = e.data, begin = setup.step % 2 === 0, kind = promptHooks[Math.floor(setup.step / 2)];
        if (setup.step >= 6 || e.agentId || e.type !== (begin ? "hook.start" : "hook.end") || d.hookType !== kind
            || e.parentId !== setup.last || e.timestamp < setup.at || !id(d.hookInvocationId)
            || !boundedMetadata(e, item) || sensitiveOriginal(e)) refuse("unsupported prompt initialization hook");
        claimContext(contextKey(e.id), []);
        if (begin) {
            const i = d.input, fields = kind === "sessionStart" ? ["source", "initialPrompt"] :
                kind === "userPromptSubmitted" ? ["prompt"] : ["prompt", "transformedPrompt"];
            if (!keys(i, ["sessionId", "timestamp", "cwd", ...fields]) || i.sessionId !== sessionId
                || !Number.isSafeInteger(i.timestamp) || i.timestamp < 0 || typeof i.cwd !== "string" || !i.cwd
                || typeof (i.initialPrompt ?? i.prompt) !== "string") refuse("unsupported prompt initialization input");
            const original = hash(i.initialPrompt ?? i.prompt);
            if (setup.step === 0) {
                if (i.source !== "new") refuse("unsupported prompt initialization source");
                setup.original = original; setup.cwd = hash(i.cwd);
            } else if (setup.original !== original || setup.cwd !== hash(i.cwd)) refuse("prompt initialization copies disagree");
            if (kind === "userPromptTransformed") {
                if (typeof i.transformedPrompt !== "string") refuse("missing transformed prompt copy");
                setup.transformed = hash(i.transformedPrompt);
            }
            setup.invocation = contextKey(d.hookInvocationId);
            claimContext(setup.invocation, []);
        } else if (contextKey(d.hookInvocationId) !== setup.invocation || d.success !== true || !keys(d.output, [])) {
            refuse("unverified prompt initialization result");
        }
        setup.step++; setup.last = e.id; setup.at = e.timestamp;
        requireDistinctOriginals = true; window = [];
    }
    function member(e, item, selected, refs, causalParent, followsNotice) {
        const d = e.data, [p, a, s] = window;
        if (e.type === P) window = [];
        const prior = e.type === P && parents.get(e.id);
        // A known but unqualified parent cannot take the new-prompt path.
        if (prior === null) return;
        const largeRequest = e.type === A && p && !p.anchored && item.endOffset - item.offset > limits.memberBytes
            && typeof d.content === "string" && Buffer.byteLength(JSON.stringify({ ...e, data: { ...d, content: "" } })) <= limits.memberBytes;
        const projectedMember = !!prior || e.type === A && p?.anchored || largeRequest;
        if (e.timestamp < since || e.timestamp > until || !projectedMember && item.endOffset - item.offset > limits.memberBytes
            || !matchesNext(window, e, selected, managed, causalParent) || e.agentId || d.parentToolCallId
            || e.type === P && (!id(d.messageId) || e.parentId && e.parentId !== boot && !followsNotice
                || typeof d.content !== "string" || !d.content.trim() || !prior && firstPrompt === e.id && agentCreated)
            || window.length && window.at(-1).event.timestamp > e.timestamp
            || deletedEvents.has(eventIdentity(sessionId, e.id)) || id(d.toolCallId) && deletedCalls.has(callIdentity(sessionId, d.toolCallId))) {
            window = []; return;
        }
        if (sensitiveOriginal(e) || e.type === P && (!prior || promptAuthorship.fromEvent(e, {
            agentCreatedFirstMessage: firstPrompt === e.id && agentCreated,
        }).actor === "user") && Object.hasOwn(d, "transformedContent")
            && promptAuthorship.fromEvent({ ...e, data: { ...d, source: undefined } }).basis !== "host-direct-input") {
            window = []; return;
        }
        if (e.type === E) {
            const { structured } = completionResult(d.result);
            const rows = structured?.results ?? structured?.responses;
            if (Array.isArray(rows) && rows.some(r => r && Object.hasOwn(r, "wireErrorDiagnostic"))) {
                window = []; return; // A raw result cannot supply WIRE's retained diagnostic projection.
            }
        }
        const retained = retainEvent(e, { credentialExclusions: 0 }, { managedWorkIqEventIds: managed,
            resultPaths: e.type === E ? qualifiedResultPaths([e], [s.event], managed) : undefined,
            agentCreatedFirstMessage: e.type === P && firstPrompt === e.id && agentCreated,
            managedErrorServers: e.type === E ? managedErrorServers([e], [s.event], managed) : undefined });
        if (!retained || credential(JSON.stringify(retained)) || e.type === P && (prior
            ? hash(jsonPreimage(promptRecord(retained), { sorted: true })) !== prior : retained.data.wirePromptAuthorship.actor !== "user")) {
            window = []; return;
        }
        const signature = hash(jsonPreimage(retained, { sorted: true }));
        // Only retention-approved parser inputs survive a part. Never keep raw input,
        // transformed prompt, reply/fallback text, result body, or an unfinished line.
        if (e.type === A) delete retained.data.content;
        if (projectedMember && (!item.originalDigest || !fieldsMatch(item, hash(jsonPreimage(e)))
            || Buffer.byteLength(JSON.stringify(retained)) > limits.memberBytes)) { window = []; return; }
        if (e.type === S) retained.data.arguments = structuredClone(retained.data.arguments);
        window.push({ event: retained, signature, refs, message: d.messageId, turn: d.turnId, apiCall: d.apiCallId,
            request: d.toolRequests?.[0]?.toolCallId, anchored: !!prior, needsMappedStart: !!largeRequest });
        if (e.type !== E) return;
        const chain = window; window = [];
        const identities = [boot, p.event.id, a.event.id, s.event.id, e.id, p.message, a.message, a.turn, a.request, a.apiCall].filter(id);
        if (new Set(identities).size !== identities.length) return;
        const { scenarios } = extractScenarios(chain.map(x => x.event), parserSource, since, until, { partialWindow: true, retainedEvents: true });
        const record = scenarios[0], call = record?.toolCalls[0];
        if (scenarios.length !== 1 || record.toolCalls.length !== 1 || record.promptAssociationEvidence.method !== "explicit-message"
            || record.userPrompt.sourceEventId !== p.event.id || call.toolCallId !== a.request
            || call.startEventId !== s.event.id || call.completionEventId !== e.id) return;
        if (recordUnits(record).some(u => u.aliases.some(alias => deletedUnits.has(alias)))) return;
        if ((resultBytes += Buffer.byteLength(JSON.stringify(record))) > limits.retainedBytes) bound();
        const bootKey = hash(boot);
        const proposal = { record, refs: chain.flatMap(x => x.refs).filter(key => key !== bootKey),
            signatures: chain.map(x => x.signature) };
        if (p.journal?.turn) {
            proposal.signatures.push(p.journal.signature);
            proposal.turnKey = hash(p.journal.turn);
            proposal.turnUses = p.turn === a.turn ? 4 : 3; // Only P may record an earlier origin turn.
            lastJournalCompletion = { id: e.id, at: e.timestamp, endOffset: item.endOffset, turn: a.turn, proposal };
        }
        proposals.push(proposal);
    }
    function observe(item, projectedEntry, part) {
        const e = item.event;
        if (!ordinaryEnvelope(e)) {
            // Only report record names from WIRE's own contract, never an unknown source name, key or value.
            if (typeof e?.type !== "string" || !Object.hasOwn(dataKeys, e.type)) refuse("the journal contains an unsupported record type");
            refuse(`the ${e.type} record has an unsupported layout or identity`);
        }
        const span = item.endOffset - item.offset;
        const text = projectedEntry ? item.sha256 : hash(jsonPreimage(e));
        if (e.type === P && taskPromptFields.some(key => Object.hasOwn(e.data, key))) {
            const { parentAgentTaskId, interactionId, supportedNativeDocumentMimeTypes, responsesReasoning } = e.data;
            if (!boot || projectedEntry || !boundedMetadata(e, item) || sensitiveOriginal(e)
                || !uuid(parentAgentTaskId) || !uuid(interactionId) || parentAgentTaskId === interactionId
                || !Array.isArray(supportedNativeDocumentMimeTypes) || supportedNativeDocumentMimeTypes.length
                || !keys(responsesReasoning, ["model", "initialEffort", "effort"]) || !id(responsesReasoning.model)
                || !reasoningEfforts.has(responsesReasoning.initialEffort) || !reasoningEfforts.has(responsesReasoning.effort)) {
                refuse("unsupported task-linked prompt");
            }
            // A task may recur as a task, never as the initiating message or call.
            // An interaction reference is exclusive; an unclassified second use must not confer ownership.
            const task = contextKey(parentAgentTaskId);
            if (!parentTaskRefs.has(task)) {
                claimContext(task, []);
                parentTaskRefs.add(task);
            }
            claimContext(contextKey(interactionId), []);
            requireDistinctOriginals = true;
            lastTaskPrompt = !e.agentId && !deletedEvents.has(eventIdentity(sessionId, e.id))
                ? { id: e.id, at: e.timestamp, interaction: interactionId, end: item.endOffset } : null;
        }
        if (Object.hasOwn(e, "checkpoint") || Object.hasOwn(e, "ephemeral")) {
            if (projectedEntry || !fieldsMatch(item, text)
                || ["checkpoint", "ephemeral"].some(field => Object.hasOwn(e, field) && e[field] !== false)) {
                refuse("an entry is not an unambiguous durable original");
            }
        }
        if (!projectedEntry && !fieldsMatch(item, text)) distinctOriginals = false;
        promptEvidence.observe(e, parents.get(e.id), () => {
            if (projectedEntry || !item.originalDigest || !boundedMetadata(e, item) || e.agentId || !id(e.data.messageId)
                || deletedEvents.has(eventIdentity(sessionId, e.id)) || sensitiveOriginal(e)) return null;
            return retainEvent(e, { credentialExclusions: 0 }, { agentCreatedFirstMessage: agentCreated && !firstPrompt });
        });
        witness.update(JSON.stringify([item.offset, item.endOffset, projectedEntry ? text : item.originalDigest]));
        if (projectedEntry && e.type !== "hook.start") refuse("an oversized event is not a disjoint hook");
        if (!boot) {
            if (item.offset || e.type !== "session.start" || e.data.sessionId !== sessionId || e.data.version !== 1
                || e.parentId || e.agentId) refuse("unverified startup");
            boot = e.id; bootEnd = item.endOffset;
            if (Object.hasOwn(e, "parentId") || Object.keys(e.data).length > 2) {
                if (span > limits.memberBytes || !fieldsMatch(item, text) || sensitiveOriginal(e)
                    || deletedEvents.has(eventIdentity(sessionId, e.id))
                    || Object.keys(e.data).length > 2 && !sdkStartup(e.data)) refuse("unsupported SDK startup header");
                const { sessionId: _session, version: _version, startTime: _time, ...metadata } = e.data;
                const refs = new Set();
                jsonPreimage(metadata, { visitString: v => { if (id(v)) refs.add(contextKey(v)); } });
                for (const key of refs) claimContext(key, []);
            }
        } else if (e.type === "session.start" || e.id === boot) refuse("ambiguous startup");
        let followsSetup = false, setupInScope = false;
        if (setup?.step === 6) {
            if (e.type !== P || e.agentId || e.parentId !== setup.last || e.timestamp < setup.at
                || typeof e.data.content !== "string" || hash(e.data.content) !== setup.original
                || typeof e.data.transformedContent !== "string" || hash(e.data.transformedContent) !== setup.transformed
                || !boundedMetadata(e, item) || sensitiveOriginal(e)) refuse("prompt does not match its initialization");
            followsSetup = true; setupInScope = setup.firstAt >= since && e.timestamp <= until; setup = null;
        } else if (setup || ["hook.start", "hook.end"].includes(e.type) && promptHooks.includes(e.data.hookType)) {
            if (projectedEntry || lifecycle || part.hooks.length) refuse("unqualified prompt initialization");
            firstPromptHook(e, item); return;
        }
        let causalParent;
        if (part.hooks.length || e.type === "hook.start" && window.length === 3 && e.parentId === window[2].event.id) {
            const prior = part.hooks.at(-1) ?? part.start;
            if (!part.start || !managed.has(part.start.id) || projectedEntry || e.agentId || e.timestamp < prior.timestamp || e.timestamp > until
                || e.parentId !== prior.id) refuse("incomplete or conflicting causal hook chain");
            if (part.hooks.length < 6) {
                const at = e.data.input?.timestamp;
                if (!["hook.start", "hook.end"].includes(e.type) || span > limits.memberBytes
                    || at !== undefined && (!Number.isSafeInteger(at) || at < Date.parse(since) || at > Date.parse(until))) {
                    refuse("expected a bounded original causal hook");
                }
                if (sensitiveOriginal(e)) refuse("sensitive causal hook");
                part.hooks.push(e);
                return;
            }
            causalParent = prior.id;
            if (e.type !== E || e.data.parentToolCallId || !matchesNext(window, e, false, managed, causalParent)
                || !qualifiedHooks(part.hooks, part.start, sessionId, managed)) refuse("unsupported causal hook chain");
            // These are exclusive internal identities, not additional parser inputs.
            // Exempt only the already verified completion-to-last-hook edge from
            // their EOF disjointness check. The collector does not checkpoint hooks.
            for (const h of part.hooks) {
                claimContext(contextKey(h.id), []);
                if (h.type === "hook.start") claimContext(contextKey(h.data.hookInvocationId), []);
            }
            requireDistinctOriginals = true;
            part.hooks.length = 0;
        }
        part.start = null;
        if (lifecycle && e.type !== (lifecycle.external ? EXTERNAL_CLOSE : CANVAS_CLOSE)) refuse("interrupted external or canvas pair");
        if ([EXTERNAL_OPEN, EXTERNAL_CLOSE, CANVAS_OPEN, CANVAS_CLOSE].includes(e.type)) { lifecycleBoundary(e, item); return; }
        if ([MODE_CHANGE, PERMISSIONS, MODE_NOTICE, "session.info", "session.warning", "session.usage_checkpoint", "system.message"].includes(e.type)) {
            noticeBoundary(e, item); return;
        }
        if (e.type === TURN_START || e.type === TURN_END) { boundary(e, item); return; }
        if (e.type === "hook.start") { hook(e, projectedEntry, item); return; }
        if (e.type === "hook.end") { closeHook(e, item); return; }
        const origin = e.type === A && window.length === 1 && window[0].journal;
        if (origin && !matchesNext(window, e, false, managed)) refuse("journal parent, initiating message or turn disagrees");
        // The notice identity is already fenced by claimContext(), including at EOF.
        // Exempt only this verified chronological edge, never the request's logical origin.
        const followsNotice = e.type === P && lastModeNotice?.endOffset === item.offset && id(e.parentId)
            && hash(e.parentId) === lastModeNotice.key && lastModeNotice.timestamp >= since && lastModeNotice.timestamp <= e.timestamp;
        const refs = rawRefs(e, causalParent || origin || followsNotice || followsSetup).map(hash);
        for (const key of refs) count(key);
        if (id(e.data.turnId)) {
            const k = hash(e.data.turnId);
            turns.set(k, (turns.get(k) ?? 0) + 1);
        }
        if (e.type === P) firstPrompt ??= e.id;
        // The recognizable-but-unmapped cc shape contributes only to exclusions. A
        // generic method name on some other service isn't even a Work IQ candidate.
        const opaque = /^cc-[A-Za-z0-9_-]+$/.test(e.data.mcpServerName ?? e.data.mcpConfigServerName ?? "");
        const recognizable = e.type === S && isWorkIqTool({ ...e.data, wireManagedWorkIq: opaque || managed.has(e.id) });
        const selected = recognizable && e.timestamp >= since && e.timestamp <= until;
        if (e.type === S) {
            for (const n of [e.data.toolName, logicalName(e.data), recognizable && `workiq-${logicalName(e.data)}`].filter(id)) names.add(hash(n));
        }
        if (selected && ++starts > limits.candidates) bound();
        if (e.type !== "session.start") member(e, item, selected, refs, causalParent, followsNotice || setupInScope);
        if (e.type === S && window.length === 3) part.start = e;
    }
    function consume(tail) {
        if (terminal) refuse("the scan is closed");
        terminal = true;
        const c = tail?.cursor, r = tail?.recovery;
        if (++parts > limits.parts) bound();
        if (!r || !c || tail.reset || c.rotations !== 0 || c.droppedBytes !== 0 || c.skipping || c.malformedLines !== 0
            || tail.fenceTruncated || tail.fenceAnchor !== undefined || r.readStart !== offset
            || ![c.offset, c.logBytes, c.partialBytes, r.readEnd].every(Number.isSafeInteger) || c.partialBytes < 0
            || c.offset < offset || r.readEnd !== c.offset + c.partialBytes || r.readEnd > c.logBytes
            || r.readEnd - offset > TAIL_LIMITS.chunkBytes || c.backlogBytes !== c.logBytes - c.offset
            || typeof r.sourceIdentity !== "string" || !r.sourceIdentity || r.sourceIdentity !== c.identity
            || typeof r.sourceStamp !== "string" || !r.sourceStamp || sourceIdentity !== undefined
                && (r.sourceIdentity !== sourceIdentity || r.sourceStamp !== stamp || c.logBytes !== size)
            || !Array.isArray(r.original) || !Array.isArray(r.projected)) refuse("incomplete or changed source coverage");
        if (c.logBytes > TAIL_LIMITS.initialFileBytes || (entries += r.original.length + r.projected.length) > limits.entries) bound();
        if (sourceIdentity === undefined) {
            witness.update(JSON.stringify([r.sourceIdentity, r.sourceStamp, c.logBytes]));
        }
        sourceIdentity = r.sourceIdentity; stamp = r.sourceStamp; size = c.logBytes;
        // Each stream is in file order. Its union must tile the COMMITTED span, not readEnd:
        // readTail retries [cursor.offset, readEnd) from source on its next call.
        // Raw hook inputs (including toolResult) and the original start belong
        // to this call only. Never carry them into a continuation or checkpoint.
        const part = { start: null, hooks: [] };
        let i = 0, j = 0;
        while (i < r.original.length || j < r.projected.length) {
            const next = r.projected[j], isProjection = next && (!r.original[i] || next.offset < r.original[i].offset);
            const item = isProjection ? r.projected[j++] : r.original[i++];
            if (item.offset !== offset || !Number.isSafeInteger(item.endOffset) || item.endOffset <= offset
                || item.endOffset > c.offset || isProjection && !sha(item.sha256)) refuse("an unclassified byte region was encountered");
            observe(item, Boolean(isProjection), part);
            offset = item.endOffset;
        }
        projected += r.projected.length;
        if (part.hooks.length) refuse("a causal hook chain crosses a read boundary");
        if (offset !== c.offset || c.oversizedLines !== projected) refuse("not all committed bytes were classified");
        terminal = false;
    }
    function finish() {
        if (terminal || !boot || offset !== size) refuse("the complete source was not visited");
        terminal = true;
        if (lifecycle) refuse("unclosed external or canvas pair");
        if (setup) refuse("incomplete prompt initialization");
        for (const name of externalNames) if (names.has(name)) refuse("an external request shares an observed tool name");
        if (!distinctOriginals && (proposals.length > 0 || requireDistinctOriginals)) refuse("an original could conceal a conflicting identity");
        // Check once at EOF: a later, unmapped or out-of-interval event can still
        // claim either alias. A matching checkpoint is corroboration, never a mate.
        for (const [key, signatures] of contextRefs) {
            const matches = checkpoint.get(key) ?? [];
            if (used(key) || turns.has(key) || names.has(key) || new Set(matches).size !== matches.length
                || matches.some(sig => !signatures.includes(sig))) refuse("context is not independently disjoint");
        }
        if (hooks.some(h => h.refs.some(key => used(key) !== 1 || turns.has(key)) || names.has(h.name))) {
            refuse("a hook may refer to another observed invocation");
        }
        const records = [];
        for (const { refs, signatures, record, turnKey, turnUses } of proposals) {
            if (turnKey && turns.get(turnKey) !== turnUses) continue;
            const expected = new Map();
            for (const key of refs) expected.set(key, (expected.get(key) ?? 0) + 1);
            if ([...expected].some(([key, n]) => used(key) !== n)) continue;
            const callKey = hash(record.toolCalls[0].toolCallId);
            if ([...expected.keys()].some(key => {
                const matches = checkpoint.get(key) ?? [];
                return matches.length > 4 || new Set(matches).size !== matches.length || matches.some(sig => !signatures.includes(sig)
                    && !(key === callKey && promptEvidence.permits(callKey, sig)));
            })) continue;
            records.push(record);
        }
        // All event tombstones (including replacement prompts), context-call and unit aliases
        // were screened before admission. Do not consult restore authorizations in new-only mode.
        const cleaned = filterDeletedRecords(records, { events: deletedEvents, identities: deletedUnits });
        window = []; proposals.length = 0;
        witness.update(JSON.stringify([starts, projected, cleaned.map(r => [r.scenarioId, r.toolCalls[0].startEventId])]));
        return { records: cleaned, excluded: starts - cleaned.length, omittedRegions: projected, witness: witness.digest("hex") };
    }
    return { consume, finish };
}
