import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import path from "node:path";
import { statSync } from "node:fs";
import { findTextFindings } from "./privacy-text.mjs";
import { continuesRun } from "./prompt-linkage.mjs";
import { modelRequestKey } from "./usage-receipts.mjs";

// The Copilot app keeps its own per-model-call accounting beside the approved chat database.
// Older journals never wrote per-call receipts, so this is the only exact source for them.
// It is read only, never copied, and each turn must agree with the chat's own journal first.
export const USAGE_INDEX_NAME = "session-store.db";
export const usageIndexFile = databaseFile => path.join(path.dirname(databaseFile), USAGE_INDEX_NAME);
const count = n => Number.isSafeInteger(n) && n >= 0;
const digest = value => createHash("sha256").update(value).digest("hex");
// The same screened identifier rule as journal receipts: an index value never carries a credential.
const safeModel = value => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,256}$/.test(value) && !findTextFindings(value).some(f => f.mandatory);
const rowKey = (sessionId, id) => digest(`usage-index:${sessionId}:${id}`);
const hasEarlierCharge = (rows, promptTime) => rows.some(r => Date.parse(r.at) < promptTime);
// Store rows are written a few milliseconds after the reply they meter.
const ROUND_SLACK_MS = 50;

// Absent: null. Present but inaccessible, unreadable, of an unknown shape or beyond the per-chat bounds: a coded
// error, so a failed read is never mistaken for "no records" and never retires a total already verified.
const unreadable = (reason, cause) => Object.assign(new Error("Copilot's token records could not be read."), { code: "usage_index_unreadable", reason, cause });
// One chat's turns and calls are read whole or not at all; a chat past these bounds stays unmeasured.
export const USAGE_INDEX_LIMITS = Object.freeze({ turns: 5000, rows: 50000, promptBytes: 16 * 1024 * 1024 });
function present(file) {
    try { if (!statSync(file).isFile()) throw unreadable("not-a-file"); return true; }
    catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return false; throw error.code === "usage_index_unreadable" ? error : unreadable("access", error); }
}
export function readUsageIndex(file, sessionId, { open = name => new DatabaseSync(name, { readOnly: true, timeout: 1000 }), exists = present, limits = USAGE_INDEX_LIMITS } = {}) {
    if (!exists(file)) return null;
    let db;
    try { db = open(file); } catch (error) { throw unreadable("open", error); }
    try {
        const columns = table => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
        const turns = columns("turns"), usage = columns("assistant_usage_events");
        if (!["session_id", "turn_index", "user_message", "assistant_response"].every(c => turns.has(c))
            || !["id", "session_id", "turn_index", "agent_id", "model", "input_tokens", "output_tokens", "cache_read_tokens",
                "cache_write_tokens", "created_at"].every(c => usage.has(c))) throw unreadable("schema");
        // Budget and reads share one snapshot, and the budget is measured in SQLite before any prompt text is materialized.
        db.exec("BEGIN");
        const budget = db.prepare(`SELECT (SELECT COUNT(*) FROM turns WHERE session_id = ?1) AS turns,
            (SELECT COALESCE(SUM(LENGTH(CAST(user_message AS BLOB))), 0) FROM turns WHERE session_id = ?1) AS promptBytes,
            (SELECT COUNT(*) FROM assistant_usage_events WHERE session_id = ?1) AS rows`).get(sessionId);
        if (budget.turns > limits.turns || budget.rows > limits.rows || budget.promptBytes > limits.promptBytes) throw unreadable("bounds");
        const turnRows = db.prepare("SELECT turn_index AS turn, user_message AS text, assistant_response IS NOT NULL AS complete FROM turns WHERE session_id = ? ORDER BY turn_index").all(sessionId);
        const usageRows = db.prepare(`SELECT id, turn_index AS turn, agent_id AS agent, model, input_tokens AS input, output_tokens AS output,
                cache_read_tokens AS cacheRead, cache_write_tokens AS cacheWrite, created_at AS at FROM assistant_usage_events WHERE session_id = ? ORDER BY id`).all(sessionId);
        if (turnRows.length !== budget.turns || usageRows.length !== budget.rows) throw unreadable("bounds");
        return {
            turns: turnRows.map(t => ({ turn: t.turn, text: t.text, complete: t.complete === 1 })),
            rows: usageRows.map(r => ({ ...r })),
            sessionId,
        };
    } catch (error) { throw error.code === "usage_index_unreadable" ? error : unreadable("query", error); }
    finally { try { if (db.isTransaction) db.exec("ROLLBACK"); } finally { db.close(); } }
}

// The producer can deliver the root's text again as a steering message without opening an indexed turn.
function indexedPrompts(events) {
    const users = events.filter(e => e.type === "user.message" && !e.agentId);
    if (!users.some(e => e.data.wireDelivery === "steering")) return users;
    const roots = Map.groupBy(users.filter(e => e.data.wireDelivery !== "steering"), e => e.data.wireUsageOrigin);
    const messages = Map.groupBy(users, e => e.data.messageId), ids = Map.groupBy(users, e => e.id);
    const repeats = new Set();
    let root;
    for (const e of events) {
        if (e.type === "wire.history_gap" || e.type === "session.shutdown" || e.type === "session.completion_receipt" && e.data.start === root?.id) root = null;
        if (e.type !== "user.message" || e.agentId) continue;
        if (!root || !continuesRun(e, root)) { root = e; continue; }
        if (typeof e.data.content === "string" && e.data.content === root.data.content && root.data.messageId && roots.get(root.data.wireUsageOrigin)?.length === 1
            && [root, e].every(p => ids.get(p.id)?.length === 1 && messages.get(p.data.messageId)?.length === 1 && !p.data.wirePromptCapture?.conflict)
            && Date.parse(e.timestamp) >= Date.parse(root.timestamp)) repeats.add(e);
    }
    return users.filter(e => !repeats.has(e));
}

// Returns the indexed model calls for one retained prompt, or null with a named reason.
export function indexedUsage(events, record, index, unavailable = () => null) {
    if (!index?.turns.length || index.sessionId !== record.sourceSessionId) return unavailable("index-unavailable");
    const users = indexedPrompts(events);
    const ui = users.findIndex(e => e.id === record.userPrompt?.sourceEventId && e.timestamp === record.userPrompt.sourceTimestamp);
    const prompt = users[ui], text = prompt?.data.content;
    if (!prompt || typeof text !== "string" || text !== record.userPrompt.text || prompt.data.wireUsageExcluded) return unavailable("index-prompt-unbound");
    // A turn is identified by its exact prompt text and occurrence; any difference in counts is ambiguous.
    const sameText = users.filter(e => e.data.content === text), turns = index.turns.filter(t => t.text === text);
    if (sameText.length !== turns.length) return unavailable("index-prompt-unbound");
    const turn = turns[sameText.indexOf(prompt)];
    if (!count(turn.turn) || index.turns.filter(t => t.turn === turn.turn).length !== 1) return unavailable("index-prompt-unbound");
    // The exchange runs to the journal prompt that owns the next indexed turn. The app can open a turn for a
    // steering message delivered into this run; that turn's rows stay with this exchange, as the journal's do.
    const owned = [turn];
    let end = Infinity, independentLater = false;
    for (const next of index.turns.filter(t => t.turn > turn.turn)) {
        const candidates = users.filter(e => e.data.content === next.text);
        const owner = candidates[index.turns.filter(t => t.text === next.text && t.turn < next.turn).length];
        if (!owner || events.indexOf(owner) < events.indexOf(prompt)) return unavailable("index-boundary");
        if (continuesRun(owner, prompt) && index.turns.filter(t => t.turn === next.turn).length === 1) { owned.push(next); continue; }
        end = Date.parse(owner.timestamp); independentLater = true;
        break;
    }
    // The app's last turn may never be marked answered. Its calls count once the journal shows the
    // next independent prompt; a later call in the same turn retires the stored total.
    const unfinished = !owned.at(-1).complete;
    if (unfinished && !independentLater) {
        const next = events.find(e => events.indexOf(e) > events.indexOf(prompt) && !e.agentId
            && (e.type === "user.message" && e.data.wireDelivery !== "steering" || e.type === "session.shutdown"));
        if (!next) return unavailable("index-turn-open");
        end = Date.parse(next.timestamp);
    }
    const at = Date.parse(prompt.timestamp), rounds = [];
    let open = null;
    for (const e of events) {
        if (e.agentId || e.data?.parentToolCallId || e.data?.wireUsageExcluded) continue;
        if (e.type === "assistant.turn_start") open = { start: Date.parse(e.timestamp), turnId: e.data.turnId, reply: null, requests: new Set(), measured: 0 };
        else if (e.type === "assistant.message" && open) {
            open.reply ??= Date.parse(e.timestamp);
            if (e.data.turnId === open.turnId) {
                const request = modelRequestKey(e.data.wireOriginalModel);
                if (request) open.requests.add(request);
            }
        }
        else if (e.type === "assistant.turn_end" && open) { rounds.push({ ...open, end: Date.parse(e.timestamp) }); open = null; }
    }
    // A round can open just before its prompt is logged; place it by its first reply.
    const place = r => r.reply ?? r.end, mine = rounds.filter(r => place(r) >= at && place(r) < end);
    if (open && (open.reply ?? open.start) < end) return unavailable("index-turn-open");
    const ownedTurns = new Set(owned.map(t => t.turn));
    const rows = index.rows.filter(r => ownedTurns.has(r.turn)), main = rows.filter(r => !r.agent);
    if (hasEarlierCharge(rows, at)) return unavailable("index-call-before-prompt");
    if (!main.length || !mine.length) return unavailable("index-no-calls");
    for (const r of main) {
        const time = Date.parse(r.at), matches = mine.filter(round => time >= round.start && time <= round.end + ROUND_SLACK_MS);
        if (matches.length !== 1) return unavailable("index-incomplete");
        matches[0].measured++;
    }
    if (mine.some(round => !round.measured)) return unavailable("index-incomplete");
    // Older rows have no model request ID. Distinct journal IDs still establish a minimum for their own round.
    if (mine.some(round => round.measured < round.requests.size)) return unavailable("index-missing-requests");
    const calls = [];
    for (const r of rows) {
        const call = indexedCall(index.sessionId, r, unfinished);
        if (!call) return unavailable("index-invalid-row");
        calls.push(call);
    }
    return calls.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function indexedCall(sessionId, r, unfinished) {
    const read = r.cacheRead, write = r.cacheWrite;
    if (!safeModel(r.model) || !count(r.input) || !count(r.output) || !Number.isFinite(Date.parse(r.at))
        || [read, write].some(n => n !== null && !count(n)) || (read ?? 0) + (write ?? 0) > r.input) return null;
    const key = rowKey(sessionId, r.id);
    // indexTurn is the app's own turn for this row when WIRE certified it; a row later filed under another turn is a different claim.
    return { receiptId: `wire-usage-index-${key}`, apiCallId: `!${key}`, origin: null, at: new Date(Date.parse(r.at)).toISOString(), model: r.model,
        tokens: read === null || write === null ? { input: r.input, freshInput: null, cacheRead: read, cacheWrite: write, output: r.output }
            : { freshInput: r.input - read - write, cacheRead: read, cacheWrite: write, output: r.output },
        source: "copilot-usage-index", ...(r.agent ? { subagent: true } : {}), ...(unfinished ? { unfinished: true } : {}), ...(count(r.turn) ? { indexTurn: r.turn } : {}) };
}

// The receipts an original was counted with: its indexed calls, or the bindings kept after such a total was withdrawn.
// A call saved before WIRE kept the app turn still binds its original; it binds no turn, and none is inferred.
export function recordIndexBindings(record) {
    return [...(record.indexBindings ?? []),
        ...(record.usageCalls ?? []).filter(c => c.source === "copilot-usage-index").map(c => ({ receiptId: c.receiptId, indexTurn: c.indexTurn }))];
}

// Index receipts the retained population already counted: the original (prompt event) and, when known, the app turn.
export function certifiedIndexReceipts(records, sessionId) {
    const certified = new Map();
    for (const r of records) if (r.sourceSessionId === sessionId) for (const b of recordIndexBindings(r)) {
        certified.set(b.receiptId, { owner: r.userPrompt?.sourceEventId ?? r.scenarioId, indexTurn: b.indexTurn });
    }
    return certified;
}

// A fresh projection never moves a counted receipt to another original or certified turn, and never drops one this original was counted with.
export function rebindsCertifiedReceipt(certified, record, calls) {
    const owner = record.userPrompt?.sourceEventId ?? record.scenarioId;
    const sameTurn = (bound, turn) => bound === undefined || bound === turn;
    return calls.some(c => { const prior = certified.get(c.receiptId); return prior && (prior.owner !== owner || !sameTurn(prior.indexTurn, c.indexTurn)); })
        || recordIndexBindings(record).some(b => !calls.some(n => n.receiptId === b.receiptId && sameTurn(b.indexTurn, n.indexTurn)));
}

// A retained total needs both the same turn owner and the same measured calls, even after the journal rounds age out.
export function indexedTurnChange(index, record) {
    const calls = record.usageCalls;
    const rows = new Map(index.rows.map(r => [`wire-usage-index-${rowKey(index.sessionId, r.id)}`, r]));
    const turns = new Set(calls.map(c => rows.get(c.receiptId)?.turn));
    if (turns.has(undefined)) return "index-calls-changed";
    // A total spans its root turn and any turns the app opened for steering messages delivered into the same run.
    const turn = Math.min(...turns), last = Math.max(...turns), current = index.rows.filter(r => r.turn >= turn && r.turn <= last);
    const owners = index.turns.filter(t => t.turn === turn), closing = index.turns.filter(t => t.turn === last);
    if (index.sessionId !== record.sourceSessionId || owners.length !== 1 || closing.length !== 1 || typeof record.userPrompt?.text !== "string"
        || owners[0].text !== record.userPrompt.text) return "index-prompt-changed";
    if (hasEarlierCharge(current, Date.parse(record.userPrompt.sourceTimestamp))) return "index-call-before-prompt";
    // The same row IDs are not enough: a corrected amount, model, time or turn in place also makes the total stale.
    // Calls saved before the turn was kept are compared without it; nothing is inferred for them.
    const same = calls.every(c => { const r = rows.get(c.receiptId), now = r && indexedCall(index.sessionId, r, c.unfinished === true);
        if (now && !Object.hasOwn(c, "indexTurn")) delete now.indexTurn;
        return now && JSON.stringify(now) === JSON.stringify(c); });
    return same && current.length === calls.length && (closing[0].complete === true || calls.every(c => c.unfinished)) ? null : "index-calls-changed";
}

// The app's last main-chat call before this prompt's first indexed turn: the prompt's input is measured from it.
export function indexedPreviousCall(index, calls, promptTime) {
    const turns = calls.map(c => c.indexTurn).filter(count);
    if (!index?.rows || turns.length !== calls.length) return null;
    const first = Math.min(...turns), at = Date.parse(promptTime);
    const before = index.rows.filter(r => !r.agent && r.turn < first && count(r.input) && r.input > 0 && Date.parse(r.at) < at)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id).at(-1);
    return before ? { input: before.input, at: new Date(Date.parse(before.at)).toISOString() } : null;
}
