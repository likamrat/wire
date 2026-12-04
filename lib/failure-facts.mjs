// Countable facts about each failed Work IQ call, from retained records only.
// The card, the calls reader and the WIRE agent read the same facts; none of them infer a cause.
import { buildActivityAnalytics } from "./activity-analytics.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";

const results = createRecordedResults({ screen: true });
const SHOWN_MESSAGE = new Set(["recorded", "redacted"]);

function recordedReason(call) {
    const evidence = call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
    const diagnostic = evidence?.diagnostic?.version === 1 ? evidence.diagnostic : null;
    const result = call?.resultEvidence?.version === 1 ? call.resultEvidence : null;
    const text = [diagnostic?.message, result?.diagnostic?.message].filter(value => typeof value === "string").join("\n");
    const status = [diagnostic?.statusCode, result?.statusConflict ? null : result?.statusCode].find(Number.isInteger) ?? null;
    const codes = [...new Set([evidence?.code, diagnostic?.code].filter(code => code != null && code !== "failure").map(String))];
    return {
        status, codes,
        mcpError: /\bMCP error (-?\d+)\b/i.exec(text)?.[1] ?? null,
        signal: evidence?.messageSignal ?? null,
        message: diagnostic && SHOWN_MESSAGE.has(diagnostic.status) ? diagnostic.message : null,
        messageStatus: diagnostic?.status ?? evidence?.messageStatus ?? null,
    };
}

// Same tool and same kind of failure; an unrecognized error only matches its own recorded reason.
function recurrenceKey(row, kind, reason) {
    return JSON.stringify([row.tool, kind === "unknown"
        ? [reason.status, reason.codes, reason.signal, reason.message] : kind]);
}

function span(values) {
    const sorted = values.filter(value => typeof value === "string").sort();
    return { firstAt: sorted[0] ?? null, lastAt: sorted.at(-1) ?? null };
}

export function buildFailureFacts(records) {
    const rows = buildActivityAnalytics(records, { layer: "tool", filters: { scope: "all", includeMetadata: true } }).rows;
    const calls = new Map();
    for (const record of records) for (const call of record.toolCalls ?? []) {
        if (call?.toolCallId) calls.set(`${record.scenarioId}\n${call.toolCallId}`, call);
    }
    const members = row => row.scenarioIds?.length ? row.scenarioIds : [row.scenarioId];
    const byInteraction = new Map(), recurrence = new Map(), toolCalls = new Map(), failed = [];
    for (const row of rows) {
        toolCalls.set(row.tool, (toolCalls.get(row.tool) ?? 0) + 1);
        for (const id of members(row)) {
            if (!byInteraction.has(id)) byInteraction.set(id, []);
            byInteraction.get(id).push(row);
        }
        if (row.outcome !== "failure") continue;
        const call = calls.get(`${row.scenarioId}\n${row.toolCallId}`);
        const reason = recordedReason(call), guide = call ? results.failureGuide(call) : null;
        const recorded = reason.status != null || reason.codes.length || reason.signal || reason.message || reason.mcpError;
        const kind = guide?.kind ?? (recorded ? "unknown" : "not-recorded"), key = recurrenceKey(row, kind, reason);
        const fact = { row, call, reason, kind, key, limit: call ? results.failureGuide({ ...call, durationMs: null })?.meaning ?? null : null };
        failed.push(fact);
        if (!recurrence.has(key)) recurrence.set(key, { failed: 0, interactions: new Set(), times: [] });
        const entry = recurrence.get(key);
        entry.failed++; members(row).forEach(id => entry.interactions.add(id)); entry.times.push(row.startedAt);
    }
    const retained = span(rows.map(row => row.startedAt));
    const facts = new Map();
    for (const fact of failed) for (const id of members(fact.row)) {
        if (!facts.has(id)) {
            const own = byInteraction.get(id), count = key => own.filter(row => row.outcome === key).length;
            facts.set(id, {
                version: 1, unit: "Work IQ tool calls", retainedFrom: retained.firstAt, retainedTo: retained.lastAt,
                calls: { total: own.length, completed: count("success"), failed: count("failure"), noResult: count("unknown"),
                    other: own.length - count("success") - count("failure") - count("unknown") },
                failures: new Map(),
            });
        }
        const own = facts.get(id), { row, reason, kind, key, limit } = fact;
        const group = JSON.stringify([key, row.endpoint?.path ?? null, reason.message, reason.status, reason.codes]);
        if (!own.failures.has(group)) {
            const sameTool = byInteraction.get(id).filter(other => other.tool === row.tool);
            const seen = recurrence.get(key);
            own.failures.set(group, {
                toolCallIds: [], tool: row.tool ?? null, operation: row.endpoint?.path ?? null, service: row.workload ?? null, kind,
                ...reason, durationsMs: [], limit,
                sameToolHere: { calls: sameTool.length, completed: sameTool.filter(other => other.outcome === "success").length },
                recurrence: { failed: seen.failed, interactions: seen.interactions.size, ...span(seen.times),
                    toolCalls: toolCalls.get(row.tool) ?? 0 },
            });
        }
        const entry = own.failures.get(group);
        entry.toolCallIds.push(row.toolCallId);
        if (Number.isFinite(row.durationMs)) entry.durationsMs.push(row.durationMs);
    }
    return new Map([...facts].map(([id, value]) => [id, { ...value, failures: [...value.failures.values()] }]));
}

// The card's own sentences for these facts, in the reader's time zone: the WIRE agent repeats
// exactly what the card's Problem block says instead of rewording the numbers.
export function shownFailureFacts(facts, { timeZone, locale } = {}) {
    const day = value => new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric" }).format(new Date(value));
    return {
        completion: results.runCompletion(facts),
        failures: facts.failures.map(entry => ({ toolCallIds: entry.toolCallIds, sentences: results.failureFacts(facts, entry.toolCallIds, { day }) ?? [] })),
    };
}
