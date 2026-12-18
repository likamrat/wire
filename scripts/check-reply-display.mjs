// Reads a saved Copilot chat event record (events.jsonl) and says, for each question in it, whether the answer reached the chat as
// an ordinary reply exactly once. Read-only and offline: it opens only the files named on the command line.
//
// What the person sees as the reply is the chat's own assistant message with text (an `assistant.message` event with no `agentId`).
// Everything else is not the reply: the WIRE agent's answer inside a task call (events carrying the sub-agent's `agentId`), the
// completion note (`session.task_complete`'s summary) and a message sent to another session (`send_session_message`).
//
//   node scripts/check-reply-display.mjs <events.jsonl> [more.jsonl ...] [--json]
//
// Delivery checks don't grade facts. Compare proposedSummary with summary and review unpostedFigures in context.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const routes = JSON.parse(readFileSync(new URL("../plugin/com.github.copilot/hooks/routes.json", import.meta.url), "utf8"));
const NOT_TYPED = new RegExp(routes.notTyped);
const RELAYED = new RegExp(routes.relayed);
const LEADING_STAMP = /^\s*<current_datetime>[^<]*<\/current_datetime>\s*/;
const WIRE_AGENT = /(^|:)wire$/i;
// The opening of WIRE's shared answer rules (wire-completion.mjs ANSWER_IN_REPLY), however they reached the chat.
const ANSWER_RULES = "About answers from WIRE's tools in this chat";

// Two replies show the same answer when one's opening (its first 160 characters, whitespace and emphasis ignored) opens the other.
const opening = text => String(text).replace(/[*_`>#]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
const repeats = (a, b) => { const x = opening(a), y = opening(b); return x.length >= 40 && y.length >= 40 && (x.startsWith(y) || y.startsWith(x)); };

export const VERDICTS = {
    once: "shown once as an ordinary reply",
    late: "only shown after completion or recovery",
    coPosted: "text sent alongside a tool call",
    incomplete: "shown once, without the WIRE result's ready text",
    repeated: "shown more than once",
    side: "sent only to another session",
    nested: "only inside the WIRE agent's task result",
    summary: "only in the completion note",
    none: "no reply",
};

// Ready text a WIRE result hands over to be posted as written. A saved result can carry the guidance the app added after its JSON.
const READY = ["promptsBlock", "linkReply", "listBlock", "answerBlock", "shareBlock"];
const flat = text => String(text).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
// A number absent from the reply needs review. Presence alone can't verify the unit, base or claim.
const figures = text => String(text ?? "").replace(/https?:\/\/[^\s)"]+/g, "").match(/\d+(?:,\d{3})*(?:\.\d+)?%?/g) ?? [];
function readyText(content) {
    const text = String(content ?? "").trim();
    if (!text.startsWith("{")) return [];
    for (let end = text.length; end > 0; end = text.lastIndexOf("\n\n", end - 1)) {
        try {
            const result = JSON.parse(text.slice(0, end));
            return READY.filter(key => typeof result?.[key] === "string" && result[key].trim()).map(key => ({ key, text: result[key] }));
        } catch {}
    }
    return [];
}
// Posted: every link of the ready text and every bullet (or its first line, when it has neither) is in the chat's replies.
const posted = (ready, replies) => {
    const shown = flat(replies.map(reply => reply.text).join("\n"));
    const links = [...ready.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(match => match[1]);
    const lines = ready.split("\n").filter(line => /^\s*- /.test(line)).map(line => flat(line).slice(0, 120));
    const parts = links.length || lines.length ? [...links, ...lines] : [flat(ready.split("\n")[0]).slice(0, 120)];
    return parts.every(part => shown.includes(part) || replies.some(reply => reply.text.includes(part)));
};

export function displayTurns(text) {
    const turns = [];
    let turn = null, wireChat = false, selected = false, continuation = null, prompted = false;
    const tools = new Map(), agents = new Set();
    for (const line of String(text).split("\n")) {
        if (!line.trim()) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        const data = event?.data ?? {}, main = !event?.agentId;
        if (main && (event.type === "subagent.selected" || event.type === "subagent.deselected"))
            selected = event.type === "subagent.selected" && WIRE_AGENT.test(String(data.agentName ?? ""));
        // The stop hook's follow-up is the reason its own block gave, whichever plugin version wrote it.
        if (main && event.type === "hook.end" && data.hookType === "agentStop" && data.output?.decision === "block") continuation = String(data.output.reason ?? "").trim();
        // A prompt hook's context belongs to the user message that follows it.
        if (main && event.type === "hook.end" && data.hookType === "userPromptSubmitted") prompted = String(data.output?.additionalContext ?? "").includes(ANSWER_RULES);
        if (event.type === "user.message" && main) {
            const content = String(data.content ?? "").trim();
            const resumed = content && (content === continuation || content === routes.unposted);
            // Autopilot's own nudge, the stop hook's follow-up and system messages continue the question being answered.
            if (content && !data.isAutopilotContinuation && !resumed && !NOT_TYPED.test(content)) {
                turn = { question: content, relayed: RELAYED.test(String(data.transformedContent ?? "").replace(LEADING_STAMP, "")),
                    replies: [], nested: 0, side: [], ready: [], proposedSummary: null, summary: null, wire: false, selectedWire: selected, handed: false, direct: false, guided: prompted,
                    resultFigures: new Set(), continued: 0, subagentStopsBlocked: 0 };
                turns.push(turn);
            } else if (turn) {
                if (resumed) turn.continued++;
                if (prompted && !turn.replies.length) turn.guided = true;
            }
            prompted = false;
            continue;
        }
        if (!turn) continue;
        if (event.type === "assistant.message") {
            const requests = data.toolRequests ?? [];
            const finish = requests.find(request => request.name === "task_complete");
            if (main && finish) turn.proposedSummary = finish.arguments?.summary ?? null;
            if (!String(data.content ?? "").trim()) continue;
            if (main) turn.replies.push({ id: event.id, text: String(data.content), coPosted: requests.length > 0,
                late: turn.continued > 0 || turn.summary !== null });
            else turn.nested++;
        } else if (event.type === "tool.execution_start") {
            const name = String(data.toolName ?? ""), args = data.arguments ?? {};
            if (main && name === "task_complete") turn.proposedSummary ??= args.summary ?? null;
            tools.set(data.toolCallId, name);
            if (/^wire_/.test(name) || (name === "task" && WIRE_AGENT.test(String(args.agent_type ?? "")))) turn.wire = true;
            if (main && name === "send_session_message") turn.side.push(String(args.session_id ?? ""));
            // Handed to the WIRE agent (a task, or a follow-up to the one this chat started), or answered with WIRE's own tools or skills.
            if (main && name === "task" && WIRE_AGENT.test(String(args.agent_type ?? ""))) { turn.handed = true; if (args.name) agents.add(String(args.name)); }
            if (main && name === "write_agent" && agents.has(String(args.agent_id ?? ""))) turn.handed = turn.wire = true;
            if (main && (/^wire_/.test(name) || (name === "skill" && /^wire-/.test(String(args.skill ?? ""))))) turn.direct = true;
        } else if (event.type === "tool.execution_complete" && /^wire_/.test(tools.get(data.toolCallId) ?? "")) {
            for (const ready of readyText(data.result?.content)) turn.ready.push({ tool: tools.get(data.toolCallId), ...ready });
            for (const figure of figures(data.result?.content)) turn.resultFigures.add(figure);
            if (main && !turn.replies.length && String(data.result?.content ?? "").includes(ANSWER_RULES)) turn.guided = true;
        } else if (event.type === "session.task_complete" && main) {
            turn.summary = String(data.summary ?? "") || turn.summary;
        } else if (event.type === "hook.end" && data.hookType === "agentStop" && !main && data.output?.decision === "block") {
            turn.subagentStopsBlocked++;
        } else if (event.type === "hook.end" && main && !turn.replies.length && data.hookType !== "userPromptSubmitted" && String(data.output?.additionalContext ?? "").includes(ANSWER_RULES)) {
            turn.guided = true;
        }
    }
    for (const item of turns) {
        wireChat ||= item.wire || item.selectedWire;
        item.wireChat = wireChat;
        item.path = item.selectedWire ? "selected" : item.handed ? "handoff" : item.direct ? "direct" : "none";
        const shown = item.replies;
        const ordinary = shown.filter(reply => !reply.coPosted);
        const original = ordinary.filter(reply => !reply.late);
        const postedFigures = new Set(original.flatMap(reply => figures(reply.text)));
        item.unpostedFigures = [...new Set(figures(item.summary).filter(figure => !postedFigures.has(figure)))];
        item.onlyInResult = item.unpostedFigures.filter(figure => item.resultFigures.has(figure));
        delete item.resultFigures;
        item.missing = original.length ? item.ready.filter(ready => !posted(ready.text, original)).map(ready => `${ready.tool} ${ready.key}`) : [];
        item.verdict = shown.length
            ? shown.some((reply, i) => shown.slice(i + 1).some(other => repeats(reply.text, other.text))) ? "repeated"
                : !ordinary.length ? "coPosted" : !original.length ? "late"
                : item.missing.length ? "incomplete" : "once"
            : item.side.length ? "side" : item.nested ? "nested" : item.summary ? "summary" : "none";
        item.passes = !item.wireChat || item.verdict === "once";
    }
    return turns;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2), json = args.includes("--json"), files = args.filter(arg => arg !== "--json");
    if (!files.length) {
        console.error("Name one or more saved events.jsonl files.");
        process.exit(2);
    }
    let failed = false;
    const report = files.map(file => {
        const turns = displayTurns(readFileSync(file, "utf8"));
        failed ||= turns.some(item => !item.passes);
        return { file, turns: turns.map(({ replies, ready, ...item }) => ({ ...item, replies: replies.map(reply => reply.id) })) };
    });
    if (json) console.log(JSON.stringify(report, null, 1));
    else for (const { file, turns } of report) {
        console.log(file);
        for (const item of turns) {
            const where = [item.relayed && "relayed", item.wire ? "WIRE" : item.wireChat ? "WIRE chat" : "not WIRE", item.path !== "none" && `${item.path}${item.path === "direct" ? item.guided ? ", answer rules before reply" : ", no answer rules before reply" : ""}`,
                item.subagentStopsBlocked && `sub-agent stop blocked ×${item.subagentStopsBlocked}`, item.missing.length && `missing ${item.missing.join(", ")}`].filter(Boolean).join(", ");
            console.log(`  ${item.passes ? "ok  " : "MISS"} ${VERDICTS[item.verdict]} (${item.replies.length} visible, ${item.nested} nested, ${item.side.length} sent elsewhere; ${where}): ${item.question.slice(0, 80)}`);
            if (item.unpostedFigures.length) console.log(`    Review: figures in the closing not found in the ordinary reply: ${item.unpostedFigures.join(", ")}`);
            if (item.onlyInResult.length) console.log(`    Also seen in a tool result; check scope and units: ${item.onlyInResult.join(", ")}`);
        }
    }
    process.exitCode = failed ? 1 : 0;
}
