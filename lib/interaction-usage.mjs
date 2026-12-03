import { promptAuthorship } from "./prompt-authorship.mjs";

export const tokenKinds = ["freshInput", "cacheRead", "cacheWrite", "output"];
const count = n => Number.isSafeInteger(n) && n >= 0;
const sum = (values, read) => values.reduce((n, value) => n + read(value), 0);
const columns = fn => Object.fromEntries(tokenKinds.map(kind => [kind, fn(kind)]));
export function recordedUsage(calls) {
    if (!calls?.length) return null;
    const steps = calls.map(({ model, at, tokens, linkedToolStarts, subagent }) => {
        const complete = tokenKinds.every(k => count(tokens?.[k]));
        if (!complete && !(count(tokens?.input) && count(tokens.output) && tokens.freshInput === null
            && [tokens.cacheRead,tokens.cacheWrite].every(n => n === null || count(n))
            && (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0) <= tokens.input)) throw new TypeError("Invalid recorded token counts.");
        const input = complete ? tokens.freshInput + tokens.cacheRead + tokens.cacheWrite : tokens.input, total = input + tokens.output;
        if (!count(total)) throw new RangeError("Token total exceeds exact integer precision.");
        return { model, at, tokens, total, ...(linkedToolStarts?.length ? { starts: linkedToolStarts } : {}), ...(subagent ? { subagent: true } : {}) };
    });
    const tokens = columns(k => steps.every(s => s.tokens[k] !== null) ? sum(steps, s => s.tokens[k]) : null), total = sum(steps, s => s.total);
    if (!count(total)) throw new RangeError("Interaction token total exceeds exact integer precision.");
    // Copilot meters whole model requests. Only the request that produced the final answer measures the answer;
    // no recorded field measures the prompt's own tokens, since every request re-reads the conversation.
    const answers = calls.flatMap((c, i) => c.answer === true ? [i] : []);
    const answer = answers.length === 1 ? { step: answers[0], output: steps[answers[0]].tokens.output } : null;
    return { steps, tokens, total, answer, fresh: freshSplit(steps) };
}

// Where the added input came from, using recorded amounts only. The first request carries the message and Copilot's
// setup. Each later request re-sends the previous request's output, which is recorded exactly; when that output fits
// within the request's added amount it is counted as Copilot's earlier output. The rest of a request after a Work IQ
// call's starting request is that call's result; anything else is other tools and context WIRE doesn't record.
export function addedSources(usage, toolCalls = []) {
    if (!usage?.fresh) return null;
    const order = usage.steps.map((_, i) => i).sort((a, b) => Date.parse(usage.steps[a].at) - Date.parse(usage.steps[b].at) || a - b);
    const added = i => usage.steps[i].tokens.freshInput + usage.steps[i].tokens.cacheWrite;
    const names = new Map(toolCalls.filter(c => c.startEventId && c.tool).map(c => [c.startEventId, c.tool]));
    const results = new Map(), tools = new Map();
    order.forEach((i, k) => {
        const next = order[k + 1], started = [...new Set((usage.steps[i].starts ?? []).map(id => names.get(id)).filter(Boolean))];
        if (next !== undefined && started.length && !results.has(next)) results.set(next, started.join(" and "));
    });
    let earlier = 0, other = 0;
    for (const [k, i] of order.entries()) {
        if (!k) continue;
        const previous = usage.steps[order[k - 1]].tokens.output, own = previous <= added(i) ? previous : 0, rest = added(i) - own;
        earlier += own;
        if (results.has(i)) tools.set(results.get(i), (tools.get(results.get(i)) ?? 0) + rest); else other += rest;
    }
    return { message: added(order[0]), tools: [...tools].map(([tool, tokens]) => ({ tool, tokens })), earlier, other };
}

// New input is what Copilot processed for the first time: not cached plus written to cache. The rest was re-read.
// Each later request in the main chat re-sends the previous request's whole input. The figure becomes an upper bound
// when that input comes back as new: read and written cache together cover less of it (sent again uncached), or the
// cache read shrinks below what was already cached (an expired cache written again). Providers cache in blocks, so a
// shortfall within one block isn't treated as either.
const CACHE_BLOCK = 1024;
function freshSplit(steps) {
    if (!steps.every(s => [s.tokens.freshInput, s.tokens.cacheRead, s.tokens.cacheWrite].every(count))) return null;
    // A sub-agent keeps its own conversation and cache, so only the main chat's requests are compared.
    const ordered = steps.filter(s => !s.subagent).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const input = s => s.tokens.freshInput + s.tokens.cacheRead + s.tokens.cacheWrite;
    const rewritten = ordered.slice(1).some((s, i) => s.tokens.cacheRead + s.tokens.cacheWrite + CACHE_BLOCK < input(ordered[i])
        || s.tokens.cacheRead + CACHE_BLOCK < ordered[i].tokens.cacheRead + ordered[i].tokens.cacheWrite);
    return { input: sum(steps, s => s.tokens.freshInput + s.tokens.cacheWrite), reread: sum(steps, s => s.tokens.cacheRead), upperBound: rewritten };
}

// One entry per canonical interaction (not per tool hit, assistant chunk or model).
export function usageSummary(interactions) {
    const tokenKinds = ["freshInput", "cacheRead", "cacheWrite", "output"];
    const sum = (values, read) => values.reduce((n, value) => n + read(value), 0);
    // Analyze supplies canonical IDs for drilldowns. Aggregate-only consumers retain no member IDs.
    const identified = interactions instanceof Map, entries = identified ? interactions : [...interactions];
    const models = new Map(), metered = [];
    for (const [id, usage] of entries.entries()) {
        if (!usage) continue;
        metered.push(usage);
        const seen = new Set();
        for (const step of usage.steps) {
            const row = models.get(step.model) ?? { model: step.model, interactions: 0, total: 0, input: 0, output: 0 };
            if (!seen.has(step.model)) {
                seen.add(step.model);
                row.interactions++;
                if (identified) (row.interactionIds ??= []).push(id);
            }
            row.total += step.total; row.output += step.tokens.output; row.input += step.total - step.tokens.output;
            models.set(step.model, row);
        }
    }
    const tokens = metered.length ? Object.fromEntries(tokenKinds.map(k => [k, metered.every(u=>u.tokens[k] !== null) ? sum(metered, u=>u.tokens[k]) : null])) : null;
    const total = tokens ? sum(metered, u=>u.total) : null;
    if (total !== null && !Number.isSafeInteger(total)) throw new RangeError("Population token total exceeds exact integer precision.");
    return { eligible: identified ? entries.size : entries.length, metered: metered.length, total, tokens,
        cacheReadShare: tokens?.cacheRead != null && total > tokens.output ? tokens.cacheRead / (total - tokens.output) : null,
        models: [...models.values()].sort((a, b) => b.total - a.total || a.model.localeCompare(b.model)) };
}

export const usageQuestions = {
    all: "All interaction usage",
    author: "Human vs. Agent prompts",
    tool: "Tools in high-usage interactions",
    model: "Model mix and cache reuse",
};
export const usageThresholds = [30000, 60000];
// Assign the whole interaction once, to its first dated matching record in this scope.
export function firstUsageDays(rows) {
    const first = new Map();
    for (const {originId,date} of rows) if (originId && date && (!first.has(originId) || date < first.get(originId))) first.set(originId,date);
    return first;
}
export const usageTools = ["search_paths", "get_schema", "retrieve", "fetch", "ask", "list_agents", "fetch_blob",
    "call_function", "do_action", "create_entity", "update_entity", "delete_entity"].map(name => `workiq-${name}`);

// Check the complete retained population before a date or tool filter can hide a competing owner.
export function qualifyUsageOwners(records) {
    const disputed = new Set();
    const measured = records.filter(r => r.usageCalls?.length && r.sourceSessionId && r.userPrompt?.sourceEventId
        && !r.assessmentMembershipPruned && !r.sample && !r.synthetic && ["copilot-app", "copilot-app-chat"].includes(r.sourceHost));
    for (const chat of Map.groupBy(measured, r => r.sourceSessionId).values()) {
        if (chat.every(r => r.userPrompt.sourceEventId === chat[0].userPrompt.sourceEventId)) continue;
        const claims = new Map();
        for (const r of chat) {
            const owner = promptAuthorship.interactionIdentity(r);
            for (const call of r.usageCalls) for (const field of ["receiptId", "apiCallId"]) {
                if (typeof call[field] !== "string" || !call[field]) continue;
                const key = JSON.stringify([call.source ?? "journal", field, call[field]]), prior = claims.get(key);
                if (prior === undefined) claims.set(key, owner);
                else if (prior !== owner) { disputed.add(prior); disputed.add(owner); }
            }
        }
    }
    return disputed.size ? records.map(r => ["copilot-app", "copilot-app-chat"].includes(r.sourceHost) && disputed.has(promptAuthorship.interactionIdentity(r))
        ? { ...r, usageCalls: null, usageGap: "shared-model-charge" } : r) : records;
}

// A count saved before collection marked the answer can still link it explicitly: the measured final answer's
// own event, owned by this prompt's message, names its model request. Nothing is matched by time, order or amount.
function answerCalls(record) {
    const calls = record.usageCalls, timing = record.responseTiming, evidence = record.originalModelEvidence;
    if (!calls?.length || calls.some(c => c.answer === true) || timing?.status !== "measured" || timing.promptEventId !== record.userPrompt?.sourceEventId
        || evidence?.version !== 1 || evidence.ambiguous || evidence.conflict || evidence.invalid
        || evidence.promptEventId !== record.userPrompt?.sourceEventId) return calls;
    const replies = evidence.responses.filter(r => r.eventId === timing.finalEventId), key = replies.length === 1 ? replies[0].apiCallRef ?? replies[0].apiCallId : null;
    const owners = key ? calls.filter(c => c.apiCallId === key && c.source !== "copilot-usage-index") : [];
    // A request that also started a Work IQ call did more than write the answer.
    return owners.length === 1 && !owners[0].linkedToolStarts?.length ? calls.map(c => c === owners[0] ? { ...c, answer: true } : c) : calls;
}

export function usageMembers(records) {
    const groups = new Map();
    for (const record of records) {
        const key = promptAuthorship.interactionIdentity(record), existing = groups.get(key);
        const usage = !record.assessmentMembershipPruned && ["copilot-app", "copilot-app-chat"].includes(record.sourceHost)
            ? recordedUsage(answerCalls(record)) : null;
        const starts = new Set(usage ? record.usageCalls.flatMap(r => r.linkedToolStarts ?? []) : []);
        const actor = promptAuthorship.read(record.userPrompt).actor;
        const calls = new Map((record.toolCalls ?? []).filter(c => c.toolCallId || c.startEventId).map(c => [
            c.toolCallId ?? c.startEventId, { tool: c.tool, bytes: count(c.returnedTextBytes) && (starts.has(c.startEventId)
                || c.promptLink && c.promptLink.promptEventId === record.userPrompt?.sourceEventId) ? c.returnedTextBytes : null },
        ]));
        if (existing) {
            const charges = u => u && JSON.stringify({ ...u, answer: undefined });
            if (usage && existing.usage && charges(existing.usage) !== charges(usage)) existing.conflict = true;
            else if (usage && existing.usage && JSON.stringify(existing.usage.answer) !== JSON.stringify(usage.answer)) existing.usage = { ...existing.usage, answer: null };
            existing.usage ??= usage;
            if (existing.actor !== actor) existing.actor = "unknown";
            for (const [id, call] of calls) {
                const prior = existing.calls.get(id);
                if (!prior) existing.calls.set(id, call);
                else if (prior.tool !== call.tool) existing.calls.set(id,{tool:null,bytes:null,conflict:true});
                else if (!prior.conflict && call.bytes !== null) {
                    if (prior.bytes !== null && prior.bytes !== call.bytes) { prior.bytes = null; prior.conflict = true; }
                    else prior.bytes = call.bytes;
                }
            }
        } else groups.set(key, { key, record, usage, actor, calls });
    }
    return [...groups.values()].map(group => {
        if (group.conflict) for (const call of group.calls.values()) call.bytes = null;
        return { ...group, usage: group.conflict ? null : group.usage,
            bytes: new Map([...group.calls].filter(([, c]) => c.bytes !== null).map(([id, c]) => [id, c.bytes])) };
    });
}

// Restrict analytical membership inside the caller's already-authorized population.
// Repeated tools share one interaction reading; returned bytes remain per tool call.
export function usageQuestionGroups(members, question, threshold = 30000, {
    toolLabel = name => usageTools.includes(name) ? name : null, modelLabel = name => name, author, tool, unreadLabel = "WIRE couldn't read the sender",
} = {}) {
    if (!Object.hasOwn(usageQuestions, question) || !usageThresholds.includes(threshold)) throw new TypeError("Unsupported token usage question.");
    const scoped = members.filter(m => (!author || m.actor === author) && (!tool || [...m.calls.values()].some(c => c.tool === tool)));
    const selected = question === "tool" ? scoped.filter(m => m.usage && m.usage.total >= threshold && [...m.calls.values()].some(c => toolLabel(c.tool))) : scoped;
    const grouped = new Map();
    function add(label, member) {
        if (!grouped.has(label)) grouped.set(label, []);
        grouped.get(label).push(member);
    }
    for (const member of selected) {
        if (question === "author") add(({ user: "Human", agent: "Agent", unknown: unreadLabel })[member.actor], member);
        else if (question === "tool") {
            for (const name of new Set([...member.calls.values()].map(c => toolLabel(c.tool)).filter(Boolean))) add(name, member);
        } else if (question === "model" && member.usage) {
            const models = Map.groupBy(member.usage.steps, s => modelLabel(s.model));
            for (const [label, steps] of models) {
                const tokens = columns(k => steps.every(s => s.tokens[k] !== null) ? sum(steps, s => s.tokens[k]) : null);
                add(label, { ...member, usage: { steps, tokens, total: sum(steps, s => s.total) } });
            }
        } else if (question === "all") add(usageQuestions.all, member);
    }
    const groups = [...grouped].map(([label, items]) => {
        const summary = usageSummary(items.map(m => m.usage));
        const calls = question === "tool" ? items.flatMap(m => [...m.calls.values()].filter(c => toolLabel(c.tool) === label)) : [];
        const sized = calls.filter(c => c.bytes !== null);
        return { label, items, summary, ...(question === "tool" ? { context: {
            calls: calls.length, sized: sized.length, tokens: sized.length ? Math.round(sum(sized, c => c.bytes) / 4) : null,
        } } : {}) };
    }).sort((a, b) => (b.summary.total ?? -1) - (a.summary.total ?? -1) || a.label.localeCompare(b.label));
    return { selected, unranked: scoped.filter(m => !m.usage).length, groups };
}
