import { promptAuthorship } from "./prompt-authorship.mjs";

export const tokenKinds = ["freshInput", "cacheRead", "cacheWrite", "output"];
const count = n => Number.isSafeInteger(n) && n >= 0;
const sum = (values, read) => values.reduce((n, value) => n + read(value), 0);
const columns = fn => Object.fromEntries(tokenKinds.map(kind => [kind, fn(kind)]));
export function recordedUsage(calls, before = null) {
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
    // Copilot meters whole model requests. Only the request that produced the final answer measures the answer.
    const answers = calls.flatMap((c, i) => c.answer === true ? [i] : []);
    const answer = answers.length === 1 ? { step: answers[0], output: steps[answers[0]].tokens.output } : null;
    return { steps, tokens, total, answer, prompt: promptInput(steps, before) };
}

// The prompt's input is what its exchange brought into the conversation, each token once. Every model call sends the
// whole conversation again, so a call's new part is how much larger its input is than the call before it, whatever the
// cache did: setup or conversation sent again after a cache miss was in the earlier call too. The first call is compared
// with the last call before the prompt. A chat's first prompt has no call before it: everything its first call sent,
// Copilot's setup included, enters the conversation there, once. A call smaller than the call before it adds nothing:
// Copilot condensed the conversation or sent a separate request, and the records don't say which. When WIRE has no
// record of the call before, the first call's new part is what it didn't re-read from Copilot's cache, but only when it
// re-read nearly all of it; otherwise Copilot sent its setup and the conversation again and the prompt's own part can't
// be separated. A later call also carries this exchange's previous output, counted once in Output; it is taken out when
// it fits within that call's growth. Sub-agents keep their own conversations, so only the main chat is measured: what a
// sub-agent returns enters it as a tool result, and its writing is in Output.
const REREAD_SHARE = 0.95, CACHE_BLOCK = 1024;
const callInput = s => s.total - s.tokens.output;
const byTime = steps => steps.map((s, i) => [s, i]).sort(([a, i], [b, j]) => Date.parse(a.at) - Date.parse(b.at) || i - j).map(([s]) => s);
// As in the call before a prompt, a charge with no input closed its round without sending the conversation, so it isn't
// compared. Tools its round started return into the next call, so they stay with the call before it.
function sentCalls(steps) {
    const all = byTime(steps.filter(s => !s.subagent));
    if (!all.some(s => callInput(s) > 0)) return all;
    const main = [];
    for (const s of all) {
        if (callInput(s) > 0) main.push(s);
        else if (s.starts && main.length) main[main.length - 1] = { ...main.at(-1), starts: [...main.at(-1).starts ?? [], ...s.starts] };
    }
    return main;
}
function promptInput(steps, before) {
    const main = sentCalls(steps);
    if (!main.length) return null;
    const head = main[0].tokens, headInput = callInput(main[0]), cached = [head.freshInput, head.cacheRead, head.cacheWrite].every(count);
    let first = null, basis = null, smallerAt = null;
    const growth = [], condensed = [], recorded = count(before?.input) && before.input > 0;
    if (before?.chatStart === true && before.input === 0) { first = headInput; basis = "chat-start"; }
    else if (recorded && headInput >= before.input) { first = headInput - before.input; basis = "previous-call"; }
    else if (recorded) { first = 0; basis = "condensed"; smallerAt = 0; condensed.push({ from: before.input, to: headInput, after: before.at ?? null, at: main[0].at ?? null }); }
    else if (cached && head.cacheRead >= REREAD_SHARE * headInput) {
        first = head.freshInput + head.cacheWrite; basis = "cache";
    }
    for (let k = 1; k < main.length; k++) {
        const g = callInput(main[k]) - callInput(main[k - 1]);
        if (g < 0) { smallerAt ??= growth.length; condensed.push({ from: callInput(main[k - 1]), to: callInput(main[k]), after: main[k - 1].at ?? null, at: main[k].at ?? null }); continue; }
        const previous = main[k - 1].tokens.output, own = previous <= g ? previous : 0;
        growth.push({ ...(main[k - 1].starts ? { starts: main[k - 1].starts } : {}), tokens: g - own, own });
    }
    const work = sum(growth, g => g.tokens);
    return { input: first === null ? null : first + work, first, basis, work, own: sum(growth, g => g.own), growth, condensed,
        // If a smaller call was a separate request, growth counted after it can repeat conversation already counted.
        ...(condensed.length ? { afterSmaller: sum(growth.slice(smallerAt), g => g.tokens) } : {}),
        // What the first call sent again without its cache although it was already in the conversation: setup and earlier turns.
        // Providers cache in blocks, so a remainder within one block isn't a re-send.
        resent: first === null ? headInput : basis !== "condensed" && cached && head.freshInput + head.cacheWrite - first > CACHE_BLOCK ? head.freshInput + head.cacheWrite - first : 0,
        reread: steps.every(s => count(s.tokens.cacheRead)) ? sum(steps, s => s.tokens.cacheRead) : null,
        ...(first === null ? before?.unmetered === true ? { reason: "call-before-unmetered", lastCountedAt: before.at } : { reason: "no-call-before" } : {}) };
}

// A smaller request that Copilot's own recorded history trim explains: a main-chat trim after the request before it and no later
// than the smaller one. `historyTrims` is the run reading's (only trims that shortened history). Without both times, nothing is placed.
export function withRecordedTrims(usage, historyTrims) {
    const condensed = usage?.prompt?.condensed, time = value => typeof value === "string" ? Date.parse(value) : NaN;
    const trims = historyTrims?.version === 1 && Array.isArray(historyTrims.events) ? historyTrims.events.filter(event => event?.scope === "main"
        && ["compaction", "truncation"].includes(event.kind) && Number.isFinite(time(event.at))) : [];
    if (!condensed?.length || !trims.length) return usage;
    const placed = condensed.map(step => {
        const trim = Number.isFinite(time(step.after)) && Number.isFinite(time(step.at))
            && trims.findLast(event => time(event.at) > time(step.after) && time(event.at) <= time(step.at));
        return trim ? { ...step, trim: { at: trim.at, kind: trim.kind } } : step;
    });
    return { ...usage, prompt: { ...usage.prompt, condensed: placed } };
}

// Where the prompt's input came from: the first call's new part (the message and what Copilot attached to it), then each
// later call's growth, assigned to the Work IQ call whose request immediately preceded it, otherwise to other tools and context.
export function addedSources(usage, toolCalls = []) {
    const p = usage?.prompt;
    if (!p || p.input === null) return null;
    const names = new Map(toolCalls.filter(c => c.startEventId && c.tool).map(c => [c.startEventId, c.tool]));
    const tools = new Map();
    let other = 0;
    for (const g of p.growth) {
        const started = [...new Set((g.starts ?? []).map(id => names.get(id)).filter(Boolean))];
        if (started.length) tools.set(started.join(" and "), (tools.get(started.join(" and ")) ?? 0) + g.tokens); else other += g.tokens;
    }
    return { message: p.first, tools: [...tools].map(([tool, tokens]) => ({ tool, tokens })), other };
}

// The last main-chat model call before a prompt, from the previous saved interaction in the same chat when its prompt is
// the one immediately before this one. Its exchange ended before this prompt, so its last call is the call before it.
export function previousCall(record, records) {
    if (count(record.usageBaseline?.input) || record.usageBaseline?.unmetered === true) return record.usageBaseline;
    const at = Date.parse(record.userPrompt?.sourceTimestamp);
    const earlier = records.filter(r => r !== record && r.sourceSessionId === record.sourceSessionId && r.usageCalls?.length
        && r.followUpPrompts?.[0]?.sourceEventId === record.userPrompt?.sourceEventId);
    const callIn = t => [t?.freshInput, t?.cacheRead, t?.cacheWrite].every(count) ? t.freshInput + t.cacheRead + t.cacheWrite : t?.input;
    const lastCall = calls => (({ effort: _effort, ...call }) => call)(calls.at(-1) ?? {});
    const calls = [...new Set(earlier.map(r => JSON.stringify(byTime(r.usageCalls.filter(c => !c.subagent && callIn(c.tokens) !== 0)).length
        ? lastCall(byTime(r.usageCalls.filter(c => !c.subagent && callIn(c.tokens) !== 0))) : null)))];
    if (calls.length !== 1 || calls[0] === "null") return null;
    const last = JSON.parse(calls[0]), input = callIn(last.tokens);
    return count(input) && Date.parse(last.at) < at ? { input, at: last.at } : null;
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
            ? recordedUsage(answerCalls(record), previousCall(record, records)) : null;
        const starts = new Set(usage ? record.usageCalls.flatMap(r => r.linkedToolStarts ?? []) : []);
        const actor = promptAuthorship.read(record.userPrompt).actor;
        const calls = new Map((record.toolCalls ?? []).filter(c => c.toolCallId || c.startEventId).map(c => [
            c.toolCallId ?? c.startEventId, { tool: c.tool, bytes: count(c.returnedTextBytes) && (starts.has(c.startEventId)
                || c.promptLink && c.promptLink.promptEventId === record.userPrompt?.sourceEventId) ? c.returnedTextBytes : null },
        ]));
        if (existing) {
            // The charges decide agreement; a copy that knows the call before the prompt can't make the copies disagree.
            const charges = u => u && JSON.stringify({ ...u, answer: undefined, prompt: undefined });
            if (usage && existing.usage && charges(existing.usage) !== charges(usage)) existing.conflict = true;
            else if (usage && existing.usage && JSON.stringify(existing.usage.answer) !== JSON.stringify(usage.answer)) existing.usage = { ...existing.usage, answer: null };
            if (usage && existing.usage && !existing.conflict && existing.usage.prompt?.input == null && usage.prompt?.input != null) existing.usage = { ...existing.usage, prompt: usage.prompt };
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
