export function createUsageReading({ firstUsageDays, tokenKinds, usageSummary, usageQuestions, usageThresholds, usageTools, modelName }) {
const number = new Intl.NumberFormat().format;
const names = { freshInput: "Not cached", cacheRead: "Read from cache", cacheWrite: "Written to cache" };
// Label-then-value pairs share the card's fact rhythm; no glyph separates them.
function tokenPair(el, input, output, { labels = ["Input", "Output"], className = "" } = {}) {
    const line = el("span", ("token-pair " + className).trim());
    for (const [i, [label, value]] of [[labels[0], input], [labels[1], output]].entries()) {
        const unit = el("span", "token-pair-unit"), known = typeof value === "number";
        unit.append(el("span", "token-pair-label", label), " ", el("span", known ? "token-pair-value" : "token-pair-value token-pair-missing", known ? number(value) : value));
        line.append(...(i ? [" ", unit] : [unit]));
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
        select("author", "Prompt author", [["","All authors"],["user","Human"],["agent","Agent"],["unknown","Sender unclear"]]);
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
// Copilot meters whole model requests. No recorded count measures the prompt alone, and only
// the request that wrote the final answer measures the answer. Card and reader share this reading.
function promptAnswer(scenario) {
    const u = scenario.usage, n = u.steps.length, index = scenario.usageBasis === "copilot-usage-index";
    return {
        requests: `${number(n)} model ${n === 1 ? "request" : "requests"}`,
        // Card lines name the measure and, when it's missing, why in a few words.
        cardPrompt: "Copilot doesn't report these",
        cardAnswer: u.answer ? u.answer.output : scenario.usageUnfinished ? "none, the exchange stopped before an answer"
            : index ? "Copilot's usage file doesn't say which request wrote it" : "the saved history doesn't show which request wrote it",
        answerShort: u.answer ? "the output of the model request that wrote the final answer." : scenario.usageUnfinished ? "none, because the exchange stopped before a final answer."
            : "not identified, so there's no answer count.",
        // Each limitation keeps what happened, why and what the person can do apart (docs/design.md#problem-messages).
        promptLimit: { what: "Copilot doesn't report how many tokens this prompt used by itself.",
            why: "It counts tokens per model request, and each request re-reads the conversation so far, instructions and tool results.",
            next: "No setting or check can add a prompt count. Prompt size on the card shows how long the prompt is." },
        answerLimit: u.answer ? null : scenario.usageUnfinished
            ? { what: "This exchange stopped before a final answer, so there's no answer to count.", why: null,
                next: "Nothing in WIRE can add one. The totals below cover every model request it made." }
            : index ? { what: "WIRE can't tell which model request wrote this answer, so there's no answer count.",
                why: "Copilot's usage file lists each model request's tokens but not which request wrote the answer.",
                next: "Nothing in WIRE can add it. The request totals below are complete." }
            : { what: "WIRE can't tell which model request wrote this answer, so there's no answer count.",
                why: "The saved chat history doesn't link the final answer to one model request.",
                next: "WIRE identifies it only if the chat history it reads links the final answer to its request. The request totals below are complete." },
        answerNote: u.answer ? "Answer tokens are the output of the one model request that wrote the final answer." : null,
    };
}function cardTokens(el, t) {
    const lines = el("span", "usage-measures");
    for (const [label, value] of [["Prompt tokens", t.cardPrompt], ["Answer tokens", t.cardAnswer]]) {
        const line = el("span", "token-pair-unit usage-measure"), known = typeof value === "number";
        line.append(el("span", "token-pair-label", label + ":"), " ", el("span", known ? "token-pair-value" : "usage-measure-limit", known ? number(value) : value));
        lines.append(line, " ");
    }
    return lines;
}function textSize(bytes) {
    if (bytes === 0) return "0 bytes";
    const estimate = Math.round(bytes / 4);
    const tokens = estimate === 0 ? "<1 token" : `~${number(estimate)} ${estimate === 1 ? "token" : "tokens"}`;
    return `${number(bytes)} ${bytes === 1 ? "byte" : "bytes"} (${tokens})`;
}
function toolTokenFields(call) {
    const u = call.toolTokens, request = call.requestingModelCharge;
    const split = u && [u.input === null ? "input not recorded" : `${number(u.input)} input`,
        u.output === null ? "output not recorded" : `${number(u.output)} output`].join(", ");
    const usage = call.toolTokenConflict ? "The tool reported conflicting counts for this call."
        : !u ? request ? "No verified count for this call." : "No verified count for this call. Model counts cover the model request."
        : u.total === null ? split : `${number(u.total)} tokens (${split})`;
    const model = request && `${number(request.total)} ${request.total === 1 ? "token" : "tokens"} (${request.linkedCalls > 1
        ? `shared by ${number(request.linkedCalls)} Work IQ calls; counted once` : "included in the interaction total"})`;
    return [["Tool operation tokens",usage], ...(request ? [["Requesting model call", model]] : []), ["Returned text", Number.isSafeInteger(call.returnedTextBytes) && call.returnedTextBytes >= 0
        ? textSize(call.returnedTextBytes) : "Size unavailable"]];
}
// With no saved reason, say what the record itself shows and which possibilities that leaves open.
function unrecordedReason(scenario, formatTime) {
    if (!scenario?.userPrompt?.sourceEventId) return "This saved record doesn't keep its prompt's original chat entry, so WIRE can't match Copilot's per-request token records to it.";
    if (!scenario.toolCalls?.length) return "WIRE counts model tokens only for prompts that started a Work IQ call, and this one didn't.";
    const saved = Number.isFinite(Date.parse(scenario.capturedAt)) ? ` on ${formatTime(scenario.capturedAt)}` : "";
    return `WIRE saved this interaction${saved} with no model token records and no reason. Either WIRE read it before it counted tokens, or the chat log had no per-request token records for it, as in older Copilot versions.`;
}
function usageReading(el, host, scenario, formatTime, callLabel, resolveName = modelName, problem = null) {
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
            "not-counted-since-read":"WIRE hasn't counted tokens for this interaction since it read this chat. The chat hasn't changed since, so collection reads it again on its own only after WIRE's counting improves, and only if the chat log is 64 MiB or smaller.",
        };
        const progress = scenario?.usageProgress, clock = progress && formatTime(progress.at);
        if (progress?.state === "writing" || progress?.state === "seen") host.append(el("p", "", progress.state === "writing"
            ? `WIRE saw Copilot writing this response at ${clock}, when it last checked. WIRE checks its token count after the response ends.`
            : `WIRE last saw Copilot writing this response at ${clock} and hasn't seen it end. There's no token count to show yet.`));
        else {
            // The reader replaces "next" with a scoped check when one is offered for this prompt.
            const message = limit({ what: "WIRE has no verified token count for this prompt.",
                why: reasons[scenario?.usageGap] ?? unrecordedReason(scenario, formatTime), next: "Nothing in WIRE can add a count for this prompt now." }, "unknown");
            if (problem) message.dataset.usageGap = scenario?.usageGap ?? "";
            host.append(message);
        }
    } else {
        const k = scenario.usageSubagentCalls, t = promptAnswer(scenario);
        const primary = el("p", "usage-prompt-answer");
        primary.append(cardTokens(el, t));
        host.append(primary, limit(t.promptLimit), ...(t.answerLimit ? [limit(t.answerLimit)] : [el("p", "usage-context", t.answerNote)]),
            el("h3", "usage-processing-heading", "All model requests for this prompt"));
        renderModelCounts(el, host, u, scenario.usageBasis === "copilot-usage-index"
            ? `Across ${t.requests}${k ? `, including ${number(k)} by ${k === 1 ? "a sub-agent" : "sub-agents"}` : ""}, counted from the Copilot app's own usage records.`
            : `Across ${t.requests} recorded in this chat's log.`);
        host.append(el("p", "usage-context", "Each request's input includes everything it re-read, so these totals measure the work behind the response, not the prompt or the answer."));
    }
    host.classList.add("usage-reading");
    if (tools.length && (sized.length !== 1 || tools.length !== 1)) {
        host.append(el("p", "usage-context", sized.length ? `Work IQ returned ${textSize(sized.reduce((n,c) => n + c.returnedTextBytes,0))} of text.${sized.length < tools.length ? ` Measured for ${sized.length} of ${tools.length} calls.` : ""}`
            : tools.some(c=>Number.isSafeInteger(c.returnedTextBytes) && c.returnedTextBytes >= 0) ? "Returned-text sizes are available in Call details, but could not be linked to this prompt."
            : "No returned-text size was saved for this interaction."));
    }
    if (!u && !sized.length) return;
    const steps = [...(u?.steps ?? []).map((s, i) => ({ at: s.at, label: s.model, model: true, answer: u.answer?.step === i, detail: tokenPair(el, s.total - s.tokens.output, s.tokens.output) })),
        ...sized.map(c => ({ at: c.completedAt, label: `${callLabel(c)} · ${c.tool}`, detail: el("span", "", `${textSize(c.returnedTextBytes)} of returned text`) }))];
    const timeline = el("ol", "usage-timeline");
    for (const step of steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const row = el("li"), label = step.model ? modelLabel(el, "strong", step.label, resolveName) : el("strong", "", step.label), detail = step.detail;
        const mark = step.answer ? el("span", "usage-answer-mark", " · Final answer") : null;
        if (mark) row.dataset.answerRequest = "";
        const clock = el("time", "muted", formatTime(step.at)); clock.dateTime = step.at;
        row.append(label, ...(mark ? [mark] : []), detail, clock); timeline.append(row);
    }
    host.append(el("h3", "", u && sized.length ? "Model receipts and tool completions" : u ? "Model receipts" : "Tool completions"), timeline);
}
function renderModelCounts(el, host, u, scope) {
    const input = u.total - u.tokens.output;
    const headline = el("p", "usage-headline");
    headline.append(tokenPair(el, input, u.tokens.output, { labels: ["Input tokens", "Output tokens"] }));
    host.append(headline, el("p", "usage-scope", scope));
    const table = el("table", "usage-table"), head = table.createTHead().insertRow();
    for (const label of ["Token type", "Tokens"]) head.append(el("th", "", label));
    const body = table.createTBody();
    const row = (label, value, cls) => {
        const tr = body.insertRow(); tr.className = cls;
        tr.append(el("th", "", label), el("td", "", value === null ? "Not recorded" : number(value)));
    };
    row("Input", input, "usage-group");
    for (const key of tokenKinds.filter(k => k !== "output")) row(names[key], u.tokens[key], "usage-part");
    row("Output", u.tokens.output, "usage-group");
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
    const records = new Map(scenarios.filter(s => s.recordKind !== "native-conversation").map(s => [s.scenarioId,s]));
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
return { usageReading, tokenPair, cardTokens, promptAnswer, toolTokenFields, modelShareReading, usageCalendar, usageSummary, questionControls };
}
