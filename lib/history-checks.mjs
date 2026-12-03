import path from "node:path";
import { readFile, rm, stat } from "node:fs/promises";
import { atomicJson } from "./collector-io.mjs";
import { callIdentity } from "./deletion-identities.mjs";
import { isIncompleteWorkIqCall } from "./completion-recovery.mjs";

// What the last "Check chats for missing calls" found for a call it couldn't fill. WIRE's own
// bookkeeping, not evidence: call-identity hashes, counts and field names, never a value.
// Raise the reader version whenever a check can read more, so a newer WIRE offers it again.
export const HISTORY_CHECK_READER = 4;
const OUTCOMES = new Set(["not-found", "entry-limit", "unknown-fields", "unmatched", "unreadable", "incomplete"]);
// Why a large entry couldn't be read, and why a result WIRE found couldn't be matched to its call.
export const UNREADABLE_REASONS = new Set(["batch-limit", "chunk-limit", "decoder-limit", "depth-limit", "input-limit", "invalid-identity",
    "invalid-json", "invalid-timestamp", "invalid-utf8", "malformed-entry", "not-jsonl-entry", "other", "outcome-not-projected", "projection-limit",
    "read-budget", "token-limit", "unfinished-entry", "unsupported-fields", "unsupported-hook", "unverified-envelope"]);
export const REJECTION_REASONS = new Set(["after-collected", "ambiguous-or-missing-match", "credential-excluded", "deleted-or-suppressed",
    "history-incomplete", "history-replaced", "history-start-not-read", "invalid-chronology", "no-saved-position", "original-completion",
    "repeated-completion", "saved-copy-differs", "scope-mismatch", "start-mismatch", "target-not-incomplete", "unresolved-parent-chain",
    "unsupported-completion", "unverified-meter-span"]);
export const REJECTION_RULES = new Set(["chain-length", "completion-scope", "hook-call-mismatch", "hook-count", "hook-fields", "hook-identity",
    "hook-input-fields", "hook-input-format", "hook-order", "hook-repeated", "hook-server-mismatch", "hook-session", "parent-fields",
    "parent-large", "parent-not-found", "parent-order", "parent-repeated", "parent-scope", "saved-call-scope", "start-arguments",
    "start-fields", "start-labels", "start-not-mapped", "start-not-read", "start-not-saved", "start-repeated", "start-server", "start-tool"]);
const HOOK_TYPES = new Set(["preToolUse", "preMcpToolCall", "postToolUse"]);
const MAX_CALLS = 2000;
const store = dataDir => path.join(dataDir, "recollection", "history-checks.json");

const count = value => Number.isSafeInteger(value) && value >= 0;
const fieldNames = value => Array.isArray(value) && value.length && value.length <= 8
    && value.every(field => typeof field === "string" && /^(data\.(input\.(toolCalls\.)?)?)?[A-Za-z0-9_]{1,64}$/.test(field));
function validRejection(value) {
    return value && typeof value === "object" && REJECTION_REASONS.has(value.reason)
        && Object.keys(value).every(key => ["reason", "rule", "hookType", "hop", "fields", "type"].includes(key))
        && (value.rule === undefined || REJECTION_RULES.has(value.rule))
        && (value.hookType === undefined || HOOK_TYPES.has(value.hookType))
        && (value.hop === undefined || Number.isSafeInteger(value.hop) && value.hop >= 0 && value.hop <= 64)
        && (value.type === undefined || value.type === "other")
        && (value.fields === undefined || fieldNames(value.fields));
}
function valid(entry) {
    return entry && typeof entry === "object" && OUTCOMES.has(entry.outcome)
        && typeof entry.checkedAt === "string" && Number.isFinite(Date.parse(entry.checkedAt))
        && count(entry.tooLarge) && count(entry.unreadable)
        && (entry.fields === undefined || fieldNames(entry.fields))
        && (entry.reasons === undefined || Array.isArray(entry.reasons) && entry.reasons.length <= 8
            && entry.reasons.every(reason => UNREADABLE_REASONS.has(reason)))
        && (entry.rejection === undefined || entry.outcome === "unmatched" && validRejection(entry.rejection));
}

export async function loadHistoryChecks(dataDir) {
    let value;
    try { value = JSON.parse(await readFile(store(dataDir), "utf8")); }
    catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return new Map(); throw error; }
    if (value?.version !== 1 || value.reader !== HISTORY_CHECK_READER || !value.calls || typeof value.calls !== "object") return new Map();
    return new Map(Object.entries(value.calls).filter(([key, entry]) => /^[a-f0-9]{64}$/.test(key) && valid(entry)));
}

export async function saveHistoryChecks(dataDir, outcomes) {
    if (!outcomes.length) return;
    const calls = await loadHistoryChecks(dataDir);
    for (const { sourceSessionId, toolCallId, ...entry } of outcomes) {
        if (valid(entry)) calls.set(callIdentity(sourceSessionId, toolCallId), entry);
    }
    const kept = [...calls].sort((a, b) => b[1].checkedAt.localeCompare(a[1].checkedAt)).slice(0, MAX_CALLS);
    await atomicJson(store(dataDir), { version: 1, reader: HISTORY_CHECK_READER, calls: Object.fromEntries(kept) });
}

export const historyCheckFor = (checks, sourceSessionId, toolCallId) => checks?.get(callIdentity(sourceSessionId, toolCallId));

// Kept only while its call is still saved, still without a result, in a chat that is still an eligible source.
export async function pruneHistoryChecks(dataDir, records, eligibleSourceIds) {
    try { await stat(store(dataDir)); } catch (error) { if (error.code === "ENOENT") return; throw error; }
    const calls = await loadHistoryChecks(dataDir);
    const keep = new Set(records.filter(record => eligibleSourceIds.has(record.sourceSessionId))
        .flatMap(record => (record.toolCalls ?? []).filter(isIncompleteWorkIqCall).map(call => callIdentity(record.sourceSessionId, call.toolCallId))));
    const kept = [...calls].filter(([key]) => keep.has(key));
    // An unreadable file or one from another reader version loads as empty, so it's removed too.
    if (!kept.length) await rm(store(dataDir), { force: true });
    else if (kept.length !== calls.size) await atomicJson(store(dataDir), { version: 1, reader: HISTORY_CHECK_READER, calls: Object.fromEntries(kept) });
}
