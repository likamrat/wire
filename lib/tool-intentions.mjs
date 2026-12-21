import { createHash, randomUUID } from "node:crypto";
import { BoardError, exclusiveBoard } from "./store.mjs";
import { callIdentity } from "./deletion-identities.mjs";
import { findCredentialFindings } from "./privacy-text.mjs";
import { INTENTION_LIMITS, defaultToolIntentions, validateToolIntentions } from "./tool-intention-shape.mjs";
import { DELETION_LIMITS } from "./deletion-limits.mjs";

// Copilot's own one-line note of what a tool call is for: the documented `intentionSummary` on a tool request in
// an assistant message. Saving it is on unless the user turned it off in Settings. With no stored choice, the
// collector records the "on" grant, with its start time, before it reads anything, so only descriptions Copilot
// recorded from then on are kept. An explicit off ("revoked") is never turned back on by WIRE. Model reasoning,
// thinking and encrypted content are never read, and nothing is inferred when the field is absent.

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ownerHash = owner => digest(["tool-intention-owner", owner]);
const tokenHash = token => digest(["tool-intention-receipt", token]);
const plain = value => value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

export const INTENTION_ACTIONS = Object.freeze(["set_tool_intention_consent", "get_tool_intention_mutation_status"]);

function active(value, source) {
    return value?.consent.state === "enabled" && source?.available === true;
}

// What the screen and the WIRE agent may read: the setting, and the kept description of each call this read returns.
// With no stored choice the setting reads as on (the default); nothing is kept until the collector records its start.
export function intentionReadModel(state, source, records) {
    const chosen = state.toolIntentions !== undefined, value = state.toolIntentions ?? defaultToolIntentions();
    const on = !chosen || value.consent.state === "enabled", reading = active(value, source);
    const calls = {};
    if (reading) {
        const kept = new Map(value.items.filter(item => item.consentRevision === value.consent.revision).map(item => [item.key, item]));
        for (const record of records) for (const call of record.toolCalls ?? []) {
            const item = record.sourceSessionId && call.toolCallId ? kept.get(callIdentity(record.sourceSessionId, call.toolCallId)) : null;
            if (item) (calls[record.scenarioId] ??= {})[call.toolCallId] = { text: item.text, completeness: item.completeness };
        }
    }
    return {
        schemaVersion: 1,
        consent: { state: chosen ? value.consent.state : "default", revision: value.consent.revision, on,
            active: on && source?.available === true, startedAt: value.consent.state === "enabled" ? value.consent.grantedAt : null,
            inactiveReason: on && source?.available !== true ? "source-unavailable" : null },
        source: { available: source?.available === true, sourceConfigRef: source?.available ? source.sourceConfigRef : null },
        calls,
    };
}

// When saving starts. With no stored choice and an approved source, saving is on by default; while it's on, a newly
// approved or changed source moves the start forward, so a new source's earlier descriptions are never taken and what's
// already saved stays. The collector asks before it reads, so the start (this moment) is the forward boundary; it is
// written with the cycle's own descriptions, behind the same check, so a cycle that fails or is superseded writes
// nothing and the next one starts later.
function startFor(state, source) {
    if (state.deletion?.pending || source?.available !== true) return null;
    const value = state.toolIntentions;
    if (value === undefined) return "default";
    return value.consent.state === "enabled" && value.consent.sourceConfigRef !== source.sourceConfigRef ? "source" : null;
}
export function captureIntentionsFor(state, source) {
    const start = startFor(state, source);
    if (start) return { consentRevision: start === "default" ? 1 : state.toolIntentions.consent.revision, sourceConfigRef: source.sourceConfigRef,
        start: { kind: start, at: new Date().toISOString(), basisRevision: state.toolIntentions?.consent.revision ?? 0 } };
    return active(state.toolIntentions, source) ? { consentRevision: state.toolIntentions.consent.revision, sourceConfigRef: source.sourceConfigRef } : null;
}
function applyStart(state, expected) {
    const { kind, at, basisRevision } = expected.start;
    if (startFor(state, { available: true, sourceConfigRef: expected.sourceConfigRef }) !== kind
        || (state.toolIntentions?.consent.revision ?? 0) !== basisRevision) return false;
    state.toolIntentions = validateToolIntentions(kind === "default"
        ? { ...defaultToolIntentions(), consent: { revision: 1, state: "enabled", sourceConfigRef: expected.sourceConfigRef, grantedAt: at, revokedAt: null } }
        : { ...state.toolIntentions, consent: { ...state.toolIntentions.consent, sourceConfigRef: expected.sourceConfigRef, grantedAt: at } });
    return true;
}
// Tool requests in assistant messages newly read this cycle. Matching to a kept call happens when they are committed.
export function collectIntentionCandidates(events, incomingIds, sourceSessionId) {
    const candidates = [];
    for (const event of events) {
        if (event?.type !== "assistant.message" || !incomingIds.has(event.id) || !Array.isArray(event.data?.toolRequests)) continue;
        for (const request of event.data.toolRequests) {
            if (typeof request?.toolCallId !== "string" || !request.toolCallId || typeof request.intentionSummary !== "string") continue;
            const text = request.intentionSummary.trim();
            if (text) candidates.push({ sourceSessionId, toolCallId: request.toolCallId, text, recordedAt: event.timestamp });
        }
    }
    return candidates;
}
// Calls whose start this cycle read. A waiting description whose call has started but isn't kept belongs to a tool WIRE
// doesn't keep, so it gives way first when the waiting list is full.
export function startedIntentionCalls(events, sourceSessionId) {
    const started = [];
    for (const event of events) {
        const toolCallId = event?.type === "tool.execution_start" ? event.data?.toolCallId : null;
        if (typeof toolCallId === "string" && toolCallId) started.push(callIdentity(sourceSessionId, toolCallId));
    }
    return started;
}
// The descriptions still waiting for their call, at most `limit`: those whose call has started without being kept go first.
export function waitingIntentions(unmatched, limit) {
    return [...unmatched.filter(item => item.candidate.started), ...unmatched.filter(item => !item.candidate.started)].slice(-limit);
}

function bounded(text) {
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length <= INTENTION_LIMITS.bytesPerItem) return { text, completeness: "full-record" };
    let end = INTENTION_LIMITS.bytesPerItem;
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
    return { text: bytes.subarray(0, end).toString("utf8").trimEnd(), completeness: "bounded-fragment" };
}

// Keeps the candidates whose call WIRE keeps, under the same grant that was current when they were read, from the
// same approved source. `expected.assertCurrent` (the collector's acquisition check) runs inside the writer: a source
// withdrawn or replaced, or an account change, after the read commits nothing from it. Returns the candidates whose
// call isn't kept yet, stamped with the source they were read from, so the collector can try them again after a
// later read of that same source only.
export async function commitToolIntentions(session, candidates, expected) {
    const counts = { captured: 0, excluded: 0, unmatched: 0 };
    if (!candidates.length && !expected.start) return { counts, unmatched: [], saved: false };
    return exclusiveBoard(session, async (state, save) => {
        if (state.deletion?.pending) {
            if (!candidates.length) return { counts, unmatched: [], saved: false };
            throw Object.assign(new BoardError("Cleanup is pending.", 503), { code: "deletion-pending" });
        }
        await expected.assertCurrent?.();
        const started = expected.start ? applyStart(state, expected) : false;
        const value = state.toolIntentions;
        if (value?.consent.state !== "enabled" || value.consent.revision !== expected.consentRevision
            || value.consent.sourceConfigRef !== expected.sourceConfigRef) return { counts: { ...counts, excluded: candidates.length }, unmatched: [], saved: false };
        const kept = new Set();
        for (const record of state.evidence ?? []) for (const call of record.toolCalls ?? []) {
            if (record.sourceSessionId && call.toolCallId) kept.add(callIdentity(record.sourceSessionId, call.toolCallId));
        }
        const existing = new Set(value.items.map(item => item.key)), unmatched = [], grantedAt = Date.parse(value.consent.grantedAt);
        for (const candidate of candidates) {
            const key = callIdentity(candidate.sourceSessionId, candidate.toolCallId);
            if (existing.has(key)) continue;
            candidate.sourceConfigRef ??= expected.sourceConfigRef;
            if (!expected.sourceConfigRef || candidate.sourceConfigRef !== expected.sourceConfigRef) { counts.excluded++; continue; }
            // Forward only: a reread of an earlier log (a rewritten file, a one-time requalification, a chat read for the
            // first time) never adds an intention Copilot recorded before this grant, or one without a usable time.
            if (!(Date.parse(candidate.recordedAt) >= grantedAt)) { counts.excluded++; continue; }
            if (!kept.has(key)) {
                if (expected.started?.has(key)) candidate.started = true;
                counts.unmatched++; unmatched.push(candidate); continue;
            }
            if (findCredentialFindings(candidate.text).length || value.items.length >= INTENTION_LIMITS.items) { counts.excluded++; continue; }
            value.items.push({ key, consentRevision: value.consent.revision, ...bounded(candidate.text) });
            existing.add(key); counts.captured++;
        }
        if (counts.captured || started) {
            validateToolIntentions(value);
            if (Buffer.byteLength(JSON.stringify(state)) > DELETION_LIMITS.fileBytes) {
                throw new BoardError("Saved call descriptions would exceed the safe managed-state limit. Nothing was added.", 413);
            }
            state.revision++;
            await save(state, expected.assertCurrent);
        }
        return { counts, unmatched, saved: Boolean(counts.captured || started) };
    });
}

function validateInput(action, input) {
    const keys = action === "set_tool_intention_consent"
        ? ["schemaVersion", "mutationRef", "receiptToken", "enabled", "expectedRevision", "sourceConfigRef", "confirmed"]
        : ["schemaVersion", "mutationRef", "receiptToken"];
    if (!plain(input) || Object.keys(input).some(key => !keys.includes(key)) || input.schemaVersion !== 1
        || typeof input.mutationRef !== "string" || !/^mutation-[a-f0-9]{32}$/.test(input.mutationRef)
        || input.receiptToken !== undefined && (typeof input.receiptToken !== "string" || !/^[a-f0-9]{64}$/.test(input.receiptToken))) {
        throw Object.assign(new BoardError("Invalid call-description setting request. Nothing changed.", 422), { code: "request_rejected" });
    }
    if (action === "set_tool_intention_consent" && (typeof input.enabled !== "boolean" || input.confirmed !== true
        || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
        || !(input.sourceConfigRef === null || typeof input.sourceConfigRef === "string" && /^[a-z]+-[a-f0-9]{32}$/.test(input.sourceConfigRef)))) {
        throw Object.assign(new BoardError("Invalid call-description setting request. Nothing changed.", 422), { code: "request_rejected" });
    }
}

// Turning the setting off or back on. Turning it off removes every kept description through the same sealed cleanup as
// saved replies, including WIRE's recovery copies, before the receipt says it's complete. Turning it back on starts a
// new forward boundary.
export async function executeIntentionAction(session, owner, action, input, { source, commitIntentionRevocation } = {}) {
    if (!INTENTION_ACTIONS.includes(action)) throw new BoardError("Unsupported call-description action.", 404);
    validateInput(action, input);
    if (action === "get_tool_intention_mutation_status") return exclusiveBoard(session, state => {
        const mutation = state.toolIntentions?.mutations?.[input.mutationRef];
        if (!mutation) return { schemaVersion: 1, mutationRef: input.mutationRef, phase: "not-started" };
        if (mutation.ownerHash !== ownerHash(owner) && !(input.receiptToken && mutation.receiptTokenHash === tokenHash(input.receiptToken))) {
            throw new BoardError("This setting change belongs to another panel.", 403);
        }
        const receipt = structuredClone(mutation.receipt);
        // A cleanup that finished after a restart is complete even before its receipt was updated.
        if (receipt.phase === "pending" && state.deletion?.operations?.[receipt.operationId]?.phase === "complete") receipt.phase = "complete";
        delete receipt.operationId;
        return receipt;
    }, { readOnly: true });
    return exclusiveBoard(session, async (state, save) => {
        if (state.deletion?.pending) throw Object.assign(new BoardError("An earlier cleanup is still finishing. Nothing changed; try again shortly.", 503), { code: "request_rejected" });
        const current = state.toolIntentions ? validateToolIntentions(state.toolIntentions) : defaultToolIntentions();
        const inputHash = digest([action, { ...input, receiptToken: undefined }]), prior = current.mutations[input.mutationRef];
        if (prior) {
            if (prior.ownerHash !== ownerHash(owner)) throw new BoardError("This setting change belongs to another panel.", 403);
            if (prior.inputHash !== inputHash) throw new BoardError("This change ID was already used for another change. Nothing changed.", 409);
            const { operationId: _hidden, ...receipt } = prior.receipt;
            return structuredClone(receipt);
        }
        const now = source?.(state);
        if (input.expectedRevision !== current.consent.revision) {
            throw Object.assign(new BoardError("This setting changed in another view. Nothing changed; read the current setting.", 409), { code: "request_rejected" });
        }
        if (input.enabled && (!now?.available || input.sourceConfigRef !== now.sourceConfigRef)) {
            throw Object.assign(new BoardError("The approved Copilot source changed. Nothing changed; read the current setting.", 409), { code: "request_rejected" });
        }
        // With no stored choice ("off" here) the setting is on by default, so only an explicit off can be turned on again.
        if (input.enabled && current.consent.state !== "revoked") {
            throw Object.assign(new BoardError("Saving call descriptions is already on. Nothing changed.", 409), { code: "request_rejected" });
        }
        if (!input.enabled && current.consent.state === "revoked") {
            throw Object.assign(new BoardError("Saving call descriptions is already off. Nothing changed.", 409), { code: "request_rejected" });
        }
        const at = new Date().toISOString(), previous = current.consent;
        const consent = { revision: previous.revision + 1, state: input.enabled ? "enabled" : "revoked",
            sourceConfigRef: input.enabled ? now.sourceConfigRef : null,
            grantedAt: input.enabled ? at : previous.grantedAt, revokedAt: input.enabled ? null : at };
        const next = { ...current, consent, mutations: { ...current.mutations } };
        const receipt = { schemaVersion: 1, mutationRef: input.mutationRef, phase: "complete", consent };
        const ids = Object.keys(next.mutations);
        for (const id of ids.slice(0, Math.max(0, ids.length - INTENTION_LIMITS.mutations + 1))) delete next.mutations[id];
        next.mutations[input.mutationRef] = { ownerHash: ownerHash(owner), inputHash, receipt,
            ...(input.receiptToken ? { receiptTokenHash: tokenHash(input.receiptToken) } : {}) };
        validateToolIntentions(next);
        state.toolIntentions = next;
        if (previous.state === "enabled") {
            if (typeof commitIntentionRevocation !== "function") throw new BoardError("Call-description cleanup is not attached. Nothing changed.", 503);
            receipt.phase = "pending";
            receipt.operationId = randomUUID();
            await commitIntentionRevocation(state, save, { owner, operationId: receipt.operationId, revokedRevision: previous.revision });
        } else {
            state.revision++;
            await save(state);
        }
        const { operationId: _hidden, ...result } = state.toolIntentions.mutations[input.mutationRef].receipt;
        return structuredClone(result);
    });
}
