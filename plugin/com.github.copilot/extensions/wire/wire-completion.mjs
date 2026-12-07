// Keeps a completion summary from standing in for a missing answer. While a WIRE result this turn asked for a
// chart and no reply since has drawn one (or a table, where charts can't render), task_complete is sent back with
// the ready chart block and reading line to write. Up to three times per question; after that the agent may finish,
// but its summary can't claim a chart. A reply that talks about itself or "the user" is sent back the same way.
// An answer WIRE fills completely (times and link, a match list) gets one refusal that opens with it to post; one the agent
// still has to finish (a next step) gets the usual three. If the reply then still lacks its times, recorded messages or
// links, the summary carries them: kept when it already holds them, otherwise replaced by WIRE's filled answer.
const DRAWN = /```chart\b|^\s*\|[\s:|-]*-{3}/m;
const CLAIMS = /\b(chart|donut|graph|plot)s?\b/i;
// Talking about the reply instead of answering: describing it, promising a chart later, or saying one is attached.
// "The user" counts only as talk about the reply's reader; WIRE's own wording ("the user wrote again") and quoted or fenced
// text are left alone.
const NARRATION = /\b((so|tell|show|give) the user|narration|rewrite|rewrote|my reply|the reply above|is attached|I'm (charting|drawing|adding)|I'll (chart|draw|add) (a|the|that))\b/i;
const LIMIT = 3;

const LINK = /\[[^\]]+\]\((https?:[^)\s]+)\)/g;
// The answer filled from the result, with nothing left to write: the match list under its reading, or the answer block with
// any <…> line dropped (a line that also carries a link keeps the link).
const filled = asked => {
    if (asked?.list && !asked.chart) return [asked.reading, asked.list].filter(Boolean).join("\n\n");
    const block = asked?.answer?.block;
    return block ? block.split("\n").map(line => !line.includes("<") ? line : line.match(LINK) ? `- ${line.match(LINK).join(" · ")}` : null)
        .filter(line => line !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim() : null;
};

const prose = text => String(text ?? "").replace(/```[\s\S]*?(```|$)/g, " ").replace(/"[^"\n]*"|“[^”\n]*”/g, " ");

export function createCompletionGuard({ limit = LIMIT } = {}) {
    let asked = null, drawn = false, listed = false, recoloured = false, refusals = 0, lastReply = "", replies = "";
    return {
        // A new question starts a new turn. Autopilot's own nudge ("You have not yet marked the task as complete…") arrives as a
        // user message with no content of the user's; it continues the same question, so nothing is forgotten.
        userMessage(data) {
            if (data && !String(data.content ?? "").trim()) return; asked = null; drawn = listed = recoloured = false; refusals = 0; lastReply = replies = ""; },
        assistantMessage(content) {
            if (typeof content !== "string" || !content.trim()) return;
            lastReply = content;
            replies += "\n" + content;
            // A chart counts once it keeps the block's outcome colours; a recoloured copy is sent back like a missing one.
            if (DRAWN.test(content)) {
                const kept = !asked?.colors?.length || !/"colors"\s*:/.test(content) || asked.colors.every(([name, hex]) => new RegExp(`"${name}"\\s*:\\s*"${hex}"`, "i").test(content));
                if (kept) drawn = true; else recoloured = true;
            }
            if (asked?.listMark && content.includes(`${asked.listMark} (`) && /\]\(https?:/.test(content)) listed = true;
        },
        // The JSON a WIRE tool returned to the model; the newest chart a result asked for is the one to draw.
        toolResult(text) {
            try {
                const result = JSON.parse(text);
                // Only a chart the result requires is enforced; an optional one (collection status, one failed request) never is.
                const required = result?.chartRequired ?? Boolean(result?.chart && /^Required/.test(result.chart));
                if (result?.mustContain?.length) (asked ??= { chart: false, colors: [], suggestions: result.suggestions ?? [], reading: result.reading?.interpretation ?? null }).answer = { block: result.answerBlock ?? null, must: result.mustContain };
                if (required || result?.listBlock) {
                    asked = { ...(asked?.answer && { answer: asked.answer }), chart: required, block: result.chartBlock ?? null, colors: Object.entries(JSON.parse(result.chartBlock?.replace(/^```chart\n|\n```$/g, "") || "{}").semantic_types?.result?.colors ?? {}).filter(([name]) => (result.chartBlock ?? "").includes(`"result":"${name}"`)), share: result.shareBlock ?? null, list: result.listBlock ?? null, listMark: result.listMark ?? null,
                        reading: result.reading?.interpretation ?? null, suggestions: result.suggestions ?? [] };
                    drawn = listed = false;
                }
            } catch {}
        },
        preToolUse({ toolName, toolArgs }) {
            if (toolName !== "task_complete") return undefined;
            const summary = typeof toolArgs?.summary === "string" ? toolArgs.summary : JSON.stringify(toolArgs ?? "");
            const noChart = Boolean(asked?.chart) && !drawn, noList = Boolean(asked?.list) && !listed;
            const lacking = (asked?.answer?.must ?? []).filter(part => !replies.includes(part));
            // An answer written only into the completion summary: no reply this turn, but a summary with the substance.
            const summaryOnly = !replies.trim() && summary.replace(/\s+/g, " ").length > 120;
            const missing = noChart || noList || lacking.length > 0 || summaryOnly, narrating = NARRATION.test(prose(lastReply));
            if (!missing && !narrating) return undefined;
            const textOnly = !noChart && (noList || lacking.length > 0), ready = textOnly ? filled(asked) : null;
            const max = ready && !asked.answer?.block?.includes("<") ? 1 : limit;
            if (textOnly && refusals >= max) {
                const needs = [...lacking, ...(noList ? [...asked.list.matchAll(LINK)].map(match => match[1]) : [])];
                if (needs.every(part => summary.includes(part))) return undefined;
                if (ready) return { modifiedArgs: { ...toolArgs, summary: ready } };
            }
            if (summaryOnly && refusals >= limit) return undefined;
            if (refusals >= limit) {
                // Out of retries: finish, but never with a claim the reply doesn't back.
                return noChart && CLAIMS.test(summary) ? { modifiedArgs: { ...toolArgs, summary: "Answered in the reply above, without a chart." } } : undefined;
            }
            refusals++;
            const parts = [`Not yet (${refusals} of ${max}): `];
            if (summaryOnly && !noChart && !noList && !lacking.length) {
                parts.push("you wrote the answer only into the completion summary. Write it as your reply to the user, with any chart, list or data the WIRE results gave, then complete with a one-line pointer. ");
            } else if (max === 1) {
                parts.push(`post exactly this as your reply, unchanged, before anything else you add:\n\n${ready}\n\n`);
            } else if (lacking.length && !noChart && !noList) {
                parts.push(`your reply leaves out what the answer needs (${lacking.map(part => `"${part}"`).join(", ")}). ${asked.answer.block ? `Write the whole answer as one reply to the user from this skeleton, filling each <…> and keeping every recorded message and link:\n${asked.answer.block}\n` : "Write the whole answer as one reply to the user, with each failure group's recorded message word for word, what it means, a next step and its link. "}`);
            } else if (missing) {
                parts.push(`your reply has no ${[noChart && "chart block", noList && "match list"].filter(Boolean).join(" and no ")}${noChart && CLAIMS.test(summary) ? ", but this summary says it does" : ""}. Write the whole answer again as one reply to the user, in this order: `);
                parts.push(asked.reading ? `first line, the reading: "${asked.reading}"; ` : "first line, how you read the question; ");
                parts.push("2–4 highlights with percentages first; ");
                if (noList) parts.push(`then this match list exactly:\n${asked.list}\n`);
                if (noChart) parts.push(asked.block ? `then this chart block exactly:\n${asked.block}\n${asked.share ? `(If the question was each one's share of the whole, paste this donut instead:\n${asked.share}\n)\n` : ""}`
                    : "then the chart exactly as the WIRE result's `chart` asks; ");
                if (lacking.length) parts.push(`keep each failure's recorded message and link (${lacking.map(part => `"${part}"`).join(", ")}); `);
                parts.push("then what WIRE can't show");
                parts.push(asked.suggestions.length ? `, and these prompts to paste: ${asked.suggestions.map(prompt => `"${prompt}"`).join(", ")}. ` : ". ");
            }
            if (noChart && recoloured) parts.push("Paste the chart block unchanged: your copy changed its outcome colours. ");
            if (narrating) parts.push("Speak to the user directly as \"you\": never describe your reply, a rewrite or \"the user\", and never promise or mention a chart that isn't in the reply. ");
            parts.push("Then call task_complete with a one-line pointer to that reply that claims nothing it doesn't contain. Never mention this check, task_complete or finishing to the user.");
            return { permissionDecision: "deny", permissionDecisionReason: parts.join("") };
        },
    };
}
