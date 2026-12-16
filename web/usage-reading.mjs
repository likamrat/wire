export function createUsageReading({ firstUsageDays, tokenKinds, usageSummary, usageQuestions, usageThresholds, usageTools, modelName, addedSources }) {
const number = new Intl.NumberFormat().format;
const names = { freshInput: "Not cached", cacheRead: "Re-read from cache", cacheWrite: "Written to cache" };
// Label-then-value pairs share the card's fact rhythm; no glyph separates them.
function tokenPair(el, input, output, { labels = ["Input", "Output"], className = "", inputNote = "", separator = "" } = {}) {
    const line = el("span", ("token-pair " + className + (separator ? " token-pair-joined" : "")).trim());
    for (const [i, [label, value]] of [[labels[0], input], [labels[1], output]].entries()) {
        const unit = el("span", "token-pair-unit"), known = typeof value === "number";
        unit.append(el("span", "token-pair-label", label), " ", el("span", known ? "token-pair-value" : "token-pair-value token-pair-missing", known ? number(value) : value));
        if (!i && inputNote) unit.append(" ", el("span", "token-pair-note", inputNote));
        line.append(...(i ? [separator ? ` ${separator} ` : " ", unit] : [unit]));
    }
    return line;
}
function questionControls(doc, prefix, change, { filters = false } = {}) {
    const host = doc.createElement("div"), controls = new Map();
    host.className = "usage-question-controls";
    function select(key, title, choices) {
        const group = doc.createElement("div"), label = doc.createElement("label"), field = doc.createElement("select");
        group.className = "report-form-field";
        label.textContent = title; field.id = `${prefix}Usage${key}`; label.htmlFor = field.id;
        for (const [value,text] of choices) field.add(new Option(text, value));
        field.addEventListener("change", () => change(key, key === "threshold" ? Number(field.value) : field.value));
        group.append(label,field); host.append(group); controls.set(key,{group,field});
    }
    select("question", "Usage question", Object.entries(usageQuestions));
    select("threshold", "High usage means", usageThresholds.map(n => [n, `At least ${number(n)} tokens`]));
    if (filters) {
        select("author", "Prompt author", [["","All authors"],["user","Human"],["agent","Agent"]]);
        select("tool", "Interaction used", [["","All Work IQ tools"], ...usageTools.map(k => [k,k.replace(/^workiq-/,"")])]);
    }
    function sync(options = {}, disabled = false, fixedScope = false) {
        for (const [key,{field,group}] of controls) {
            field.value = String(options[key] ?? ({question:"all",threshold:30000})[key] ?? "");
            group.hidden = key === "threshold" && options.question !== "tool" || ["author","tool"].includes(key) && (!options.question || options.question === "all")
                || fixedScope && ["author","tool"].includes(key);
            field.disabled = disabled || group.hidden;
        }
    }
    sync(); return { host, sync };
}
function textSize(bytes) {
    if (bytes === 0) return "0 bytes";
    const estimate = Math.round(bytes / 4);
    const tokens = estimate === 0 ? "<1 token" : `~${number(estimate)} ${estimate === 1 ? "token" : "tokens"}`;
    return `${number(bytes)} ${bytes === 1 ? "byte" : "bytes"} (${tokens})`;
}
// What the call put in the chat. When Copilot sent the full result to a file instead, `fileNote` says so with Copilot's own
// original size; that size is the file's, so it never stands in for the chat's text or its token estimate.
function returnedText(call, fileNote = null) {
    const measured = Number.isSafeInteger(call.returnedTextBytes) && call.returnedTextBytes >= 0 ? textSize(call.returnedTextBytes) : null;
    if (!fileNote) return measured ?? "Size unavailable";
    return `${measured ? `${measured} in the chat` : "Not measured in the chat"}; ${fileNote}`;
}
function toolTokenFields(call, fileNote = null) {
    const u = call.toolTokens, request = call.requestingModelCharge;
    const split = u && [u.input === null ? "input not recorded" : `${number(u.input)} input`,
        u.output === null ? "output not recorded" : `${number(u.output)} output`].join(", ");
    const usage = call.toolTokenConflict ? "The tool reported conflicting counts for this call."
        : !u ? request ? "No verified count for this call." : "No verified count for this call. Model counts cover the model request."
        : u.total === null ? split : `${number(u.total)} tokens (${split})`;
    const model = request && `${number(request.total)} ${request.total === 1 ? "token" : "tokens"} (${request.linkedCalls > 1
        ? `shared by ${number(request.linkedCalls)} Work IQ calls; counted once` : "included in the interaction total"})`;
    return [["Tool operation tokens",usage], ...(request ? [["Requesting model call", model]] : []), ["Returned text", returnedText(call, fileNote)]];
}
// With no saved reason, say what the record itself shows and which possibilities that leaves open.
function unrecordedReason(scenario, formatTime) {
    if (!scenario?.userPrompt?.sourceEventId) return "This saved record doesn't keep its prompt's original chat entry, so WIRE can't match Copilot's per-request token records to it.";
    if (!scenario.toolCalls?.length) return "WIRE counts model tokens only for prompts that started a Work IQ call, and this one didn't.";
    const saved = Number.isFinite(Date.parse(scenario.capturedAt)) ? ` on ${formatTime(scenario.capturedAt)}` : "";
    return `WIRE saved this interaction${saved} with no model token records and no reason. Either WIRE read it before it counted tokens, or the chat log had no per-request token records for it, as in older Copilot versions.`;
}
function usageReading(el, host, scenario, formatTime, callLabel, resolveName = modelName, problem = null, helpLink = null, explain = null, fileNote = () => null) {
    // The reader passes the shared problem-message shape; other callers get the same parts as plain text.
    const limit = (parts, tone = "neutral") => problem ? problem({ ...parts, tone })
        : el("p", "usage-context", [parts.what, parts.why, parts.next].filter(Boolean).join(" "));
    const u = scenario?.usage;
    const tools = scenario.toolCalls ?? [], sized = tools.filter(c => c.usageContextLinked && Number.isSafeInteger(c.returnedTextBytes) && c.returnedTextBytes >= 0);
    if (!u) {
        const reasons = {
            "interaction-link-or-boundary":"The prompt and final response could not be linked.",
            "no-end-after-tool-request":"The log shows the tool request, but not where the interaction ended.",
            "tool-request-after-start":"The model request was recorded after the Work IQ call started.",
            "tool-request-turn":"The model request and the Work IQ call were recorded in different turns.",
            "outside-read-window":"The saved history does not cover the full exchange.",
            "history-gap":"Part of this exchange's saved history could not be read.",
            "incomplete-or-nested":"A history gap or nested agent work prevents a complete count.",
            "conflicting-link":"More than one request may own these calls.",
            "follow-up-link-unverified":"A later prompt in this chat doesn't record whether it continued this request, so WIRE can't verify which request owns these calls.",
            "unverified-model-call":"A model call could not be identified.",
            "invalid-receipt":"A model receipt has invalid counts or conflicting source details.",
            "conflicting-receipt":"The model token records disagree for this request.",
            "shared-model-charge":"Different prompts in this chat claim the same model charge. WIRE can't verify which interaction owns it.",
            "partial-receipts":"Some model calls have no token counts.",
            "recovered-receipts-changed":"The recorded model calls no longer match the count verified when these Work IQ calls were recovered.",
            "chat-log-exchange-changed":"New activity no longer matches the count verified from this chat log.",
            "receipt-source-conflict":"A later token record for the same model request names a different chat.",
            "no-linked-receipt":"No token counts matched this prompt's model calls.",
            "index-unreadable":"Copilot's token records couldn't be read. WIRE tries again on the next collection.",
            "unfinished-chat-entry":"The chat log ends partway through an entry. WIRE can't verify the total from Copilot's token file yet.",
            "index-prompt-changed":"Copilot's token records no longer match this prompt.",
            "index-calls-changed":"Copilot's token records no longer match the model calls previously counted for this interaction.",
            "index-missing-requests":"Copilot's token file has fewer recorded model calls than the chat log for one round.",
            "index-call-before-prompt":"Copilot's token file dates a model call before this prompt.",
            "not-counted-since-read":"WIRE saved this interaction without a token count.",
        };
        const progress = scenario?.usageProgress, clock = progress && formatTime(progress.at);
        if (progress?.state === "writing" || progress?.state === "seen") host.append(el("p", "", progress.state === "writing"
            ? `WIRE saw Copilot writing this response at ${clock}, when it last checked. WIRE checks its token count after the response ends.`
            : `WIRE last saw Copilot writing this response at ${clock} and hasn't seen it end. There's no token count to show yet.`));
        else {
            // Calls a sub-agent made can only be counted from the app's per-call records; the log's own rules refuse nested work.
            const delegated = scenario?.promptAssociationEvidence?.method === "delegated-task"
                && ["conflicting-link", "incomplete-or-nested", "history-gap", "interaction-link-or-boundary"].includes(scenario.usageGap);
            const message = limit({ what: "WIRE has no verified token count for this prompt.",
                why: delegated ? "Copilot made these Work IQ calls inside a sub-agent. WIRE counts a sub-agent's tokens only from the Copilot app's per-call token records, and those couldn't be matched to this prompt's model calls."
                    : reasons[scenario?.usageGap] ?? unrecordedReason(scenario, formatTime), next: "Nothing in WIRE can add a count for this prompt now." }, "unknown");
            if (problem) message.dataset.usageGap = scenario?.usageGap ?? "";
            host.append(message);
        }
    } else {
        const n = u.steps.length, requests = `${number(n)} model ${n === 1 ? "request" : "requests"}`, k = scenario.usageSubagentCalls;
        const p = u.prompt, src = scenario.usageSources ?? addedSources?.(u, tools), out = u.tokens.output, tokens = v => `${number(v)} ${v === 1 ? "token" : "tokens"}`;
        const lead = el("div", "usage-explained");
        const explanation = el("div", "usage-counting");
        const amount = (tag, cls, label, value) => {
            const row = el(tag, cls);
            row.append(el("span", "", label), " ", el("span", "token-pair-value", number(value)));
            return row;
        };
        if (p?.input != null && src) {
            lead.append(amount("p", "usage-lead usage-total", "Input added", p.input));
            const parts = el("ul", "usage-sources");
            for (const [label, value] of [...(p.basis === "condensed" ? [] : [[p.basis === "chat-start" ? "Copilot setup, prompt and attached context"
                : "Prompt and attached context", src.message]]), ...src.tools.map(t => [`${t.tool} results`, t.tokens]),
                ...(src.other ? [["Other tools and context", src.other]] : [])]) {
                parts.append(amount("li", "", label, value));
            }
            lead.append(parts);
            explanation.append(el("h3", "reader-group-title", "How WIRE counted input"), el("p", "", ({
                "chat-start": "This prompt started the chat, so its input includes Copilot’s setup.",
                condensed: "The first request was smaller than the one before this prompt. WIRE counted growth after that first request.",
                cache: "WIRE counted what Copilot didn’t already have cached.",
            })[p.basis] ?? "WIRE measured growth since the last model request before this prompt."));
        } else {
            // The label stays short; why it's unavailable is one hover or focus away, and the amounts stay visible.
            const why = !p ? "Only sub-agents' model calls were recorded for this prompt, so WIRE can't tell what the prompt itself brought in."
                : p.reason === "call-before-unmetered"
                ? `WIRE measures a prompt's input from the model request just before it. That request has no token count, for example because it was cut off when the chat stopped, so WIRE can't tell this prompt's part from what that request added.${p.lastCountedAt ? ` The last counted request was at ${formatTime(p.lastCountedAt)}.` : ""}`
                : "WIRE measures a prompt's input from the model call just before it, and it has no record of that call. So it can't tell this prompt's part from Copilot's setup and the earlier conversation.";
            const line = el("p", "usage-lead usage-input-unavailable", "Input unavailable");
            if (explain) line.append(explain("input unavailable", why)); else line.append(". " + why);
            lead.append(line);
            explanation.append(el("p", "", !p ? `Sub-agents' model calls took in ${tokens(u.total - out)}.`
                : `Copilot couldn't reuse its cache, so its first call sent its setup and the conversation in full: ${tokens(p.resent)}.${p.work ? ` While Copilot worked, ${tokens(p.work)} more came in.` : ""}`));
        }
        if (p) {
            const notCounted = [];
            if (p.input != null && p.resent) notCounted.push(`Copilot couldn't reuse its cache, so its first call sent its setup and the conversation again: ${tokens(p.resent)}. They were already in the conversation, so they aren't counted.`);
            if (p.condensed.length) {
                // Each shrink on its own: joining the first one's start to the last one's end can read as growth. A shrink Copilot's
                // own recorded history trim explains is named as that trim; only the others leave open a separate request.
                const list = items => { const steps = items.slice(0, 3).map(c => `${number(c.from)} to ${number(c.to)}`);
                    if (items.length > 3) steps.push(`${number(items.length - 3)} more`);
                    return new Intl.ListFormat("en", { type: "conjunction" }).format(steps); };
                const trimmed = p.condensed.filter(c => c.trim), open = p.condensed.filter(c => !c.trim);
                if (trimmed.length) {
                    const one = trimmed.length === 1, how = c => c.trim.kind === "truncation" ? "truncated" : "summarized";
                    notCounted.push(`${one ? "One request was" : `${number(trimmed.length)} requests were`} smaller than the one before ${one ? "it" : "each"} (${list(trimmed)} tokens) because Copilot ${
                        one ? `${how(trimmed[0])} the chat history between them` : "trimmed the chat history before each"}. ${one ? "It adds" : "They add"} nothing.`);
                }
                if (open.length) {
                    const one = open.length === 1;
                    notCounted.push(`${one ? `${trimmed.length ? "Another" : "One"} request was` : `${number(open.length)} ${trimmed.length ? "other " : ""}requests were`} smaller than the one before ${one ? "it" : "each"} (${
                        list(open)} tokens): Copilot condensed the conversation or sent ${one ? "a separate request" : "separate requests"}, and the records don't say which. ${
                        one ? "It adds" : "They add"} nothing.${p.afterSmaller ? ` If ${one ? "it was" : "they were"} separate, some of what's counted after ${one ? "it" : "them"} was already in the conversation.` : ""}`);
                }
            }
            if (p.own) notCounted.push(`Copilot's own replies, read again by its later calls: ${tokens(p.own)}. They're counted once, in Output.`);
            if (p.reread !== null) notCounted.push(n === 1 ? `Copilot also re-read ${tokens(p.reread)} it had already processed. Those aren't counted.`
                : `Each of its ${number(n)} model calls also re-read the conversation: ${tokens(p.reread)} in all. Those aren't counted.`);
            for (const text of notCounted) explanation.append(el("p", "", text));
            // Work IQ results whose growth WIRE couldn't link to their call stay inside the other amounts; absent isn't zero.
            if (p.input != null && src && tools.length && !src.tools.length) explanation.append(el("p", "", "WIRE couldn't link any of this growth to a Work IQ result, so results aren't shown separately. That doesn't mean the tools returned nothing."));
        }
        lead.append(amount("p", "usage-output usage-total", "Output", out));
        if (u.answer) {
            const parts = el("ul", "usage-sources usage-output-parts");
            parts.append(amount("li", "", "Final answer", u.answer.output), amount("li", "", "Working steps", out - u.answer.output));
            lead.append(parts);
        } else if (scenario.usageUnfinished) lead.append(el("p", "", "This exchange stopped before a final answer."));
        else lead.append(el("p", "usage-context", "WIRE can't separate final-answer tokens from working steps."));
        lead.append(explanation);
        const guide = helpLink?.("How to read token numbers");
        if (guide) lead.append(guide);
        host.append(lead);
        const details = el("details", "usage-details"), summary = el("summary", "", "Details by token type and model request");
        details.append(summary); host.append(details); host = details;
        renderModelCounts(el, host, u, scenario.usageBasis === "copilot-usage-index"
            ? `Across ${requests}${k ? `, including ${number(k)} by ${k === 1 ? "a sub-agent" : "sub-agents"}` : ""}, counted from the Copilot app's own usage records.`
            : `Across ${requests} recorded in this chat's log.`, scenario.usageUnfinished);
    }
    host.classList.add("usage-reading");
    if (tools.length && (sized.length !== 1 || tools.length !== 1)) {
        // A call Copilot sent to a file put only a short text in the chat; its full size isn't in the chat's figure.
        const filed = tools.filter(c => fileNote(c)).length, sizedFiled = sized.some(c => fileNote(c));
        const files = filed ? ` ${tools.length === 1 ? "Its full result" : filed === 1 ? "One call's full result" : `${number(filed)} calls' full results`} went to a file instead of the chat.` : "";
        host.append(el("p", "usage-context", (sized.length ? `${sizedFiled ? "Work IQ calls put" : "Work IQ returned"} ${textSize(sized.reduce((n,c) => n + c.returnedTextBytes,0))} of text${sizedFiled ? " in the chat" : ""}.${sized.length < tools.length ? ` Measured for ${sized.length} of ${tools.length} calls.` : ""}`
            : tools.some(c=>Number.isSafeInteger(c.returnedTextBytes) && c.returnedTextBytes >= 0) ? "Returned-text sizes are available in Call details, but could not be linked to this prompt."
            : "No returned-text size was saved for this interaction.") + files));
    }
    if (!u && !sized.length) return;
    const steps = [...(u?.steps ?? []).map((s, i) => ({ at: s.at, label: s.model, model: true, answer: u.answer?.step === i, detail: tokenPair(el, s.total - s.tokens.output, s.tokens.output) })),
        ...sized.map(c => ({ at: c.completedAt, label: `${callLabel(c)} · ${c.tool}`, detail: el("span", "", fileNote(c)
            ? `${textSize(c.returnedTextBytes)} of returned text in the chat; ${fileNote(c)}` : `${textSize(c.returnedTextBytes)} of returned text`) }))];
    const timeline = el("ol", "usage-timeline");
    for (const step of steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const row = el("li"), label = step.model ? modelLabel(el, "strong", step.label, resolveName) : el("strong", "", step.label), detail = step.detail;
        const mark = step.answer ? el("span", "usage-answer-mark", " (final answer)") : null;
        if (mark) row.dataset.answerRequest = "";
        const clock = el("time", "muted", formatTime(step.at)); clock.dateTime = step.at;
        row.append(label, ...(mark ? [mark] : []), detail, clock); timeline.append(row);
    }
    host.append(el("h3", "", u && sized.length ? "Model receipts and tool completions" : u ? "Model receipts" : "Tool completions"), timeline);
}
function renderModelCounts(el, host, u, scope, unfinished = false) {
    const input = u.total - u.tokens.output;
    const headline = el("p", "usage-headline");
    headline.append(tokenPair(el, input, u.tokens.output, { labels: ["Input tokens", "Output tokens"] }));
    host.append(headline, el("p", "usage-scope", scope));
    const table = el("table", "usage-table"), head = table.createTHead().insertRow();
    for (const label of ["Token type", "Tokens"]) head.append(el("th", "", label));
    const body = table.createTBody();
    const row = (label, value, cls) => {
        const tr = body.insertRow(); tr.className = cls;
        tr.append(el("th", "", label), el("td", "", value === null ? "Not recorded" : typeof value === "string" ? value : number(value)));
    };
    row("Input", input, "usage-group");
    for (const key of ["freshInput", "cacheWrite", "cacheRead"]) row(names[key], u.tokens[key], "usage-part");
    row("Output", u.tokens.output, "usage-group");
    // The answer is one request's output; a stopped exchange has none, and an unlinked one isn't shown as a guess.
    if (u.answer) row("Of which the final answer", u.answer.output, "usage-part usage-answer");
    else if (unfinished) row("Of which the final answer", "None, it stopped before answering", "usage-part usage-answer");
    host.append(table);
}
function modelLabel(el, tag, id, resolveName) {
    const name = resolveName ? resolveName(id) : { label:id }, node = el(tag, "model-name", name.label);
    node.dataset.recordedModel = id; node.dataset.modelName = name.label;
    return node;
}
function modelShareReading(el, host, s, nativeCount, linkForModel, resolveName = modelName) {
    if (!s.models.length) {
        host.append(el("p","percentage-empty",s.eligible+nativeCount ? "No model token counts available." : "No matching interactions."));
        return;
    }
    const list = el("ul", "percentage-legend percentage-tool-list");
    const compareShares = s.models.length > 1 && s.total > 0;
    for (const row of s.models) {
        const block = el("li", "percentage-legend-row usage-model");
        const value = el("span", "percentage-value");
        if (compareShares) value.append(el("strong", "", `${Math.round(row.total*100/s.total)}%`), " ", el("span", "", `(${number(row.total)} tokens)`));
        else value.textContent = `${number(row.total)} tokens`;
        const label = linkForModel?.(row.model) ?? el("span");
        label.classList.add("percentage-label");
        const name = modelLabel(el, "span", row.model, resolveName);
        label.replaceChildren(...name.childNodes); label.dataset.recordedModel = row.model; label.dataset.modelName = name.dataset.modelName;
        if (linkForModel) {
            label.dataset.viewKey = `percentage:metered-model:${row.model}`;
            label.setAttribute("aria-label", `${name.dataset.modelName}${name.dataset.modelName === row.model ? "" : ` (${row.model})`}: ${value.textContent}. View ${number(row.interactions)} metered ${row.interactions === 1 ? "interaction" : "interactions"}.`);
        }
        block.append(label, value);
        if (compareShares) {
            const track = el("div", "percentage-bar-track"), fill = el("span", "percentage-bar");
            fill.style.width = `${100 * row.total / s.total}%`; track.setAttribute("aria-hidden", "true"); track.append(fill); block.append(track);
        }
        list.append(block);
    }
    list.setAttribute("aria-label",`Model token counts from ${number(s.metered)} of ${number(s.eligible+nativeCount)} matching interactions`);
    host.append(list);
}
function usageCalendar(scenarios,rows,identity,dayOf) {
    const records = new Map(scenarios.map(s => [s.scenarioId,s]));
    const origins = new Map([...records].map(([id,s]) => [id,identity(s)]));
    const dated = rows.filter(r => origins.has(r.scenarioId) && r.startedAt)
        .map(r => ({originId:origins.get(r.scenarioId),date:dayOf(r.startedAt)}));
    const first = firstUsageDays(dated), active = Map.groupBy(dated,r => r.date);
    let range = null;
    for (const {date} of dated) {
        if (!range) range = {from:date,to:date};
        else if (date < range.from) range.from = date;
        else if (date > range.to) range.to = date;
    }
    const usage = new Map([...records.values()].map(s => [origins.get(s.scenarioId),s.usage]));
    const days = new Map();
    for (const [origin,u] of usage) {
        const date = first.get(origin) ?? null;
        const d = days.get(date) ?? {date,total:0,metered:0,eligible:0};
        d.eligible++;
        if (u) { d.total+=u.total; d.metered++; }
        days.set(date,d);
    }
    for (const [date,rows] of active) {
        const d = days.get(date) ?? {date,total:0,metered:0,eligible:0};
        const members = new Set(rows.map(r=>r.originId));
        d.active = members.size;
        d.activeMetered = [...members].filter(id => usage.get(id)).length;
        days.set(date,d);
    }
    return {range,days:[...days.values()].sort((a,b) => (b.date ?? "").localeCompare(a.date ?? ""))};
}
return { usageReading, tokenPair, toolTokenFields, modelShareReading, usageCalendar, usageSummary, questionControls };
}
