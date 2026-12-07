// Keeps the user's answer whole without sending the agent back, since every refusal shows in the chat and makes the agent
// write its answer again. When the reply lacks what a WIRE result handed over to paste (times, recorded messages, links, a
// match list), the completion summary, which the app shows as the closing message, carries just those parts in place of a
// pointer to the reply. Only a required chart the reply never drew is sent back, once, with the exact block to paste; if
// it's still missing, the summary carries the chart. A summary that only points at the reply becomes the answer's finding:
// the WIRE chart's title, else the reply's first sentence of substance, else WIRE's reading.
const DRAWN = /```chart\b|^\s*\|[\s:|-]*-{3}/m;
const LINK = /\[[^\]]+\]\((https?:[^)\s]+)\)/g;
// A summary that only points at the reply says nothing of its own.
const POINTER = /\babove\b|\bearlier\b|\bin (the|my|this) (reply|answer|message|response)\b|\b(see|in) (the|my) (reply|answer)\b|\b(provided|given|shown|listed|included) in (the )?chat\b/i;
const LIMIT = 1;
// A sentence about the work rather than its finding ("Completed the analysis.", "I searched WIRE…").
const PROCESS = /^\s*(I\b|I'|Completed|Delivered|Answered|Provided|Searched|Finished|Done|Here)/i;
// WIRE's evidence links: a retyped one with a dropped character is dead, so every one in the reply must match a tool result's.
const RECORD = /https?:\/\/[^\s"'()<>\\]+\/request\?record=[A-Za-z0-9-]+/g;
const common = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
const title = block => { try { return JSON.parse(String(block).replace(/^```chart\n|\n```$/g, "")).chart_spec?.title ?? null; } catch { return null; } };
// The reply's first sentence of substance: not its reading line, a heading, a table, a quote or a fenced block.
const finding = text => {
    const prose = String(text).replace(/```[\s\S]*?(```|$)/g, "\n").split("\n").map(line => line.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, ""))
        .find(line => line && !/^(#|\||>|Reading\b|I read\b|I'm reading\b)/i.test(line) && /\d|\b(no|none|never|failed|succeeded|matched|found)\b/i.test(line));
    return prose ? prose.split(/(?<=[.!?])\s+/)[0].replace(/[:;,]$/, ".") : null;
};

// The answer filled from the result: the match list under its reading, or the answer block without its <…> lines (a line
// that also carries a link keeps the link).
const filled = asked => {
    if (asked?.list) return [asked.reading, asked.list].filter(Boolean).join("\n\n");
    const block = asked?.answer?.block;
    return block ? block.split("\n").map(line => !line.includes("<") ? line : line.match(LINK) ? `- ${line.match(LINK).join(" · ")}` : null)
        .filter(line => line !== null).join("\n") : "";
};
// The lines of that answer that carry a missing part, each under its bold heading; a part no line carries stands alone.
const carrying = (text, needs) => {
    const out = [], placed = new Set();
    let head = null;
    for (const line of text.split("\n")) {
        if (/^\*\*[^*]+\*\*$/.test(line.trim())) { head = line; continue; }
        const parts = needs.filter(part => line.includes(part));
        if (!parts.length) continue;
        if (head) { out.push("", head); head = null; }
        out.push(line);
        parts.forEach(part => placed.add(part));
    }
    for (const part of needs.filter(part => !placed.has(part))) out.push(/^https?:/.test(part) ? `- [Open in WIRE](${part})` : `- Recorded: "${part}…"`);
    return out.join("\n").trim();
};

export function createCompletionGuard({ limit = LIMIT } = {}) {
    let asked = null, drawn = false, listed = false, refusals = 0, replies = "", hint = { title: null, reading: null };
    const links = new Set();
    return {
        // A new question starts a new turn. Autopilot's own nudge ("You have not yet marked the task as complete…") arrives as a
        // user message with no content of the user's; it continues the same question, so nothing is forgotten.
        userMessage(data) {
            if (data && !String(data.content ?? "").trim()) return;
            asked = null; drawn = listed = false; refusals = 0; replies = ""; hint = { title: null, reading: null };
        },
        assistantMessage(content) {
            if (typeof content !== "string" || !content.trim()) return;
            replies += "\n" + content;
            if (DRAWN.test(content)) drawn = true;
            if (asked?.listMark && content.includes(`${asked.listMark} (`) && /\]\(https?:/.test(content)) listed = true;
        },
        // The JSON a WIRE tool returned to the model; the newest chart or list a result asked for is the one that counts.
        toolResult(text) {
            for (const [url] of String(text ?? "").matchAll(RECORD)) links.add(url);
            try {
                const result = JSON.parse(text);
                hint = { title: title(result?.chartBlock) ?? hint.title, reading: result?.reading?.interpretation ?? hint.reading };
                // Only a chart the result requires is enforced; an optional one (collection status, one failed request) never is.
                const required = result?.chartRequired ?? Boolean(result?.chart && /^Required/.test(result.chart));
                // The first result with parts to keep answers the question; a later side lookup (collection status, say) adds none.
                if (result?.mustContain?.length && !asked?.answer) (asked ??= { chart: false, suggestions: result.suggestions ?? [], reading: result.reading?.interpretation ?? null }).answer = { block: result.answerBlock ?? null, must: result.mustContain };
                if (required || result?.listBlock) {
                    asked = { ...(asked?.answer && { answer: asked.answer }), chart: required, block: result.chartBlock ?? null, share: result.shareBlock ?? null,
                        list: result.listBlock ?? null, listMark: result.listMark ?? null, reading: result.reading?.interpretation ?? null, suggestions: result.suggestions ?? [] };
                    drawn = listed = false;
                }
            } catch {}
        },
        preToolUse({ toolName, toolArgs }) {
            if (toolName !== "task_complete") return undefined;
            const summary = typeof toolArgs?.summary === "string" ? toolArgs.summary : "";
            const pointer = POINTER.test(summary);
            const noChart = Boolean(asked?.chart) && !drawn && !DRAWN.test(summary);
            const needs = !asked ? [] : [...(asked.answer?.must ?? []).filter(part => !replies.includes(part)),
                ...(asked.list && !listed ? [...asked.list.matchAll(LINK)].map(match => match[1]) : [])].filter(part => !summary.includes(part));
            if (noChart && refusals < limit) {
                refusals++;
                return { permissionDecision: "deny", permissionDecisionReason: [
                    "Post exactly this as your reply, in this order, then complete:\n\n",
                    asked.reading ? `${asked.reading}\n\n` : "<how you read the question, in one line>\n\n",
                    "<2–4 highlights, percentages first>\n\n",
                    asked.block ? `${asked.block}\n\n${asked.share ? `(If the question was each one's share of the whole, paste this donut instead:\n${asked.share}\n)\n\n` : ""}`
                        : "<the chart exactly as the WIRE result's `chart` asks>\n\n",
                    asked.list && !listed ? `${asked.list}\n\n` : "",
                    asked.suggestions.length ? `\n\n${asked.suggestions.map(prompt => `- "${prompt}"`).join("\n")}` : "",
                    "\n\nThen call task_complete with the answer's one-line takeaway (its main finding), not a pointer to the reply. Never mention this check, task_complete or finishing to the user.",
                ].join("") };
            }
            // A link in the reply that no tool result gave is corrected in the summary with the nearest one WIRE gave.
            const fixes = !links.size ? [] : [...new Set([...replies.matchAll(RECORD)].map(match => match[0]).filter(url => !links.has(url)))]
                // Matched on the record ID, so a mistyped host or a dropped character in the ID both find the link WIRE gave.
                .map(url => { const id = url.split("record=")[1] ?? "";
                    return [...links].map(known => [known, common(id, known.split("record=")[1] ?? "")]).sort((a, b) => b[1] - a[1])[0]; })
                .filter(best => best && best[1] >= 30).map(([known]) => known)
                .filter(known => !summary.includes(known));
            const extra = [noChart && asked.block, needs.length && carrying(filled(asked), needs),
                fixes.length && fixes.map(url => `- Evidence link: [Open in WIRE](${url})`).join("\n")].filter(Boolean);
            if (!extra.length && !pointer) return undefined;
            const drawnTitle = [...replies.matchAll(/```chart\n[\s\S]*?\n```/g)].map(match => title(match[0])).filter(Boolean).pop();
            // A pointer sentence is dropped and the summary's own finding kept; with nothing left, WIRE's chart title or the reply's finding.
            const kept = summary.split(/(?<=[.!?])\s+/).filter(sentence => !POINTER.test(sentence) && !PROCESS.test(sentence)).join(" ").trim();
            const fallback = drawnTitle ?? hint.title ?? finding(replies) ?? hint.reading ?? "";
            // What's left is the takeaway when it states a finding; a bare caveat ("Nothing was saved.") follows WIRE's finding instead.
            const states = /\d|\b(no|none|never|failed|succeeded|matched|found|cannot|can't|led|most|largest)\b/i.test(kept);
            const takeaway = !pointer ? summary.trim() : kept.length >= 20 && states ? kept : (kept ? [fallback && fallback.replace(/[.!?]?$/, "."), kept] : [fallback]).filter(Boolean).join(" ");
            if (!extra.length && !takeaway) return undefined;
            return { modifiedArgs: { ...toolArgs, summary: [takeaway, ...extra].filter(Boolean).join("\n\n") } };
        },
    };
}