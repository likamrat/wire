import { isWireAgent } from "./wire-handoff.mjs";
import { ANSWER_LEAD, resultData } from "./wire-guidance.mjs";
import { TOOL_SETUP } from "./wire-setup-flow.mjs";
import routesFile from "../../hooks/routes.json" with { type: "json" };

// Keeps the user's answer whole without ever sending the agent back: a refusal shows in the chat as a failed step. When the
// reply lacks what a WIRE result handed over to paste (a chart, times, recorded messages, links, a match list), the
// completion summary, which the app shows as the closing message, carries just those parts in place of a pointer to the reply. A summary that only points at the reply becomes the answer's finding:
// the WIRE chart's title, else the reply's first sentence of substance, else WIRE's reading.
const DRAWN = /```chart\b|^\s*\|[\s:|-]*-{3}/m;
// A chart block counts as drawn only when the app can read it: a retyped block with a stray brace never draws.
const TABLE = /^\s*\|[\s:|-]*-{3}/m;
const draws = text => TABLE.test(text) || [...String(text).matchAll(/```chart\n([\s\S]*?)\n```/g)].some(([, json]) => { try { return Boolean(JSON.parse(json)?.chart_spec); } catch { return false; } });
const LINK = /\[[^\]]+\]\((https?:[^)\s]+)\)/g;
// A summary that only points at the reply says nothing of its own.
const POINTER = /\babove\b|\bearlier\b|\bin (the|my|this) (reply|answer|message|response)\b|\b(see|in) (the|my) (reply|answer)\b|\b(provided|given|shown|listed|included) in (the )?chat\b/i;
// A sentence about the work rather than its finding ("Completed the analysis.", "I searched WIRE…").
const PROCESS = /^\s*(I\b|I'|Completed|Delivered|Answered|Provided|Searched|Finished|Done|Here)/i;
// A correction stated as fact ("C3 comes from P7, not P1") is the summary's most important line: never dropped. One that comments on the
// reply ("the reply above wrongly gave…") is dropped: the summary states the right figure, never the mistake.
const CORRECTION = /\b(correction|corrected|should (be|read|say)|instead of|mislabel\w*|mistake|typo|wrong(ly)?)\b|,\s*not\s+[^,.;!?]+[.!?]?\s*$/i;
// A sentence carrying WIRE's figure (percentage first, count in parentheses) is a finding, even when it opens with "I".
const FIGURE = /\d+(\.\d+)?% \(\d/;
// Sentences a summary keeps: a dropped sentence takes any next one that only refers back to it ("The file already has this right.").
// A correction that comments on the reply keeps only what it states as fact ("One correction to my reply: C3 comes from P7." keeps
// "C3 comes from P7."); with no fact left ("The reply above wrongly gave 7.8%."), it goes.
const asFact = sentence => {
    if (!CORRECTION.test(sentence) || !POINTER.test(sentence)) return sentence;
    const fact = sentence.includes(":") ? sentence.slice(sentence.lastIndexOf(":") + 1).trim() : "";
    return fact && !POINTER.test(fact) ? fact[0].toUpperCase() + fact.slice(1) : sentence;
};
const keepSentences = (sentences, drop) => {
    let dropped = false;
    return sentences.map(asFact).filter(sentence => {
        const out = CORRECTION.test(sentence) && !POINTER.test(sentence) ? false : drop(sentence) && !FIGURE.test(sentence) ? true : dropped && /\b(it|this|that|these|those|they|them)\b/i.test(sentence);
        dropped = out;
        return !out;
    });
};
// WIRE's evidence links: a retyped one with a dropped character is dead, so every one in the reply must match a tool result's.
// Hidden guidance after a WIRE result that hands over an answer: some models write the whole answer into task_complete and no reply.
// A refusal would show as a failed step, so this is the only nudge; the summary still carries the answer if it's ignored.
// A lookup still to make goes with no text: some models narrate it ("Two more records to read: …") beside the call.
const LOOKUP_FIRST = "If you need another lookup first, make it with no text at all in that response (no note on what you'll read next, no ids). ";
export const POST_FIRST = LOOKUP_FIRST + "Otherwise your next step is an ordinary message to the user with the whole answer, starting with this result's block as written, with no tool call in that response, stating only checked values (never your working or a self-correction). "
    + "In autopilot, call task_complete on the next turn, with no other message (no correction or repeat of the answer), and one sentence: the main finding, as one WIRE figure states it (never one group's tool with another's reason; \"most\" only past half). An answer written only into task_complete isn't a reply.";
// After a WIRE result with nothing ready to post: no progress line to the user between lookups, only the next call or the answer.
// Once the answer is ready it is still an ordinary message, never only task_complete's summary.
export const NO_PROGRESS = "Send the user nothing until you have the whole answer: no message about what you found so far or will check next, and no text beside a tool call; make the next call, or send the whole answer "
    + "as an ordinary message with no tool call in that response (in autopilot, task_complete comes on the next turn). The one exception is a line of why before reading prompt text or changing a draft.";
const ANSWER_TURN = LOOKUP_FIRST + "Once you have the evidence, return the complete answer as a Markdown message with no tool calls in that response. "
    + "Keep the exact evidence links and any required chart in the message itself. End the response there. "
    + "In autopilot, the app will prompt you again to finish. On that next turn, call task_complete with the one-sentence finding and send no other message: no correction, repeat or addition to the answer.";
const REPLY_TURN = ANSWER_TURN.slice(LOOKUP_FIRST.length).replace(/^Once you have the evidence, return/, "Now return");
// A saved deck: where open_canvas is one of the agent's tools (the Copilot app), it opens the deck beside the chat, then replies.
export const DECK_TURN = "If open_canvas is one of your tools, first open the saved deck: open_canvas with canvasId \"wire\", instanceId \"wire-deck\" and the result's `canvasInput`, with no text in that response. " + REPLY_TURN;
// After a result with failure lines: each line goes into the reply whole, whatever the question and whichever agent answers.
export const PARTS_WHOLE = "Every entry in `parts` (and `otherParts`) is one failure group's line: copy each one into the reply whole, exactly as given, one bullet per line, after the summary lines the result gives (its `whereLine`, the share of failures by tool, written whole above them when present). "
    + "Each line already holds its share of the failed calls, what was asked, who wrote it, the model, the chat, when the calls failed, any Work IQ request IDs, the step and the link; never replace it with a shorter bullet of your own (a tool, an error and a step), and never drop or reword part of it, the share included.";
// A turn that ended with no message the user can see (the answer only in the closing summary): the plugin's stop hook
// (hooks/post-answer.*) sends this once, so the agent continues and posts it; nothing is refused. It arrives as a user message.
export const UNPOSTED = routesFile.unposted;
// Hidden context on the user's own turn in a WIRE conversation (the WIRE agent selected, or WIRE already used in this chat). The
// extension starts on its first tool request (extension.json), so this reaches later turns only; the first question relies on the
// same rules at the top of the WIRE agent's own instructions (wire.agent.md). Generic: it names the result fields, never a question.
// A file a WIRE tool says it saved is saved: checking it with a shell or file tool shows the user a step outside WIRE and can ask for permission.
export const SAVED_TRUSTED = "A file a WIRE tool reports as saved (its full path in the result or the WIRE agent's answer) is saved: give that path as written and never check, open or list it with a shell, file or other tool.";
export const ANSWER_IN_REPLY = "About answers from WIRE's tools in this chat: send no message before the answer (no working note, plan, step of paging or reading such as \"Need page 2\" or \"Reading more\", or a scoping line on how you read a date such as \"Last month = <month>.\": text in a response that calls a tool is a message of its own, so write none there; resolve dates silently; the answer's reading line says it). when a WIRE result hands you a ready block (answerBlock, listBlock, chartBlock or shareBlock), "
    + "your reply message to the user contains that block as written, with its links and recorded text, plus anything else they asked; a sentence that sums the block up isn't the answer, "
    + "however short the question. Send it with no tool call in the same response. Only a question asked as yes or no starts with the block's Yes or No; any other question (what, how much, which, show, write) never opens with Yes, No or \"No:\", but with what was asked for. Every link the block has stays a link in the reply. "
    + "State only shares and rates WIRE gave (its `say` phrases and ready text), labelled as WIRE labels them; never work out a share of your own. Each is percentage first with the count in parentheses (\"65% (13 of 20)\"), never the count first, and never a count of failures without its rate (\"18 calls failed\"). "
    + "The answer is for the user, not a check of WIRE: never ask them to log, file or report a WIRE bug, no line about what wasn't applied, filtered, checked or compared (never \"WIRE didn't compare this with…\"), nothing about a chart you don't draw, and each caveat said once; when two WIRE figures disagree, give WIRE's figures and say plainly which ones differ. "
    + "In autopilot, task_complete comes on the next turn with one sentence: the main finding, as one WIRE figure states it (never one group's tool with another's reason; \"most\" only past half). "
    + SAVED_TRUSTED;
// A question asked with no agent picked that WIRE answers: where the user has seen some text (WIRE's Search), or anything about
// their Work IQ activity. It goes to WIRE first, never to chat or session history, files or another search.
// The same routes the plugin's prompt hook adds to a chat's first question (plugin/com.github.copilot/hooks/routes.json), so both read alike.
const ROUTES = routesFile.routes.map(route => ({ ...route, test: new RegExp(route.pattern, "i"), off: route.unless ? new RegExp(route.unless, "i") : null }));
export const SEARCH_ROUTE = ROUTES.find(route => route.name === "search").note;
export const WORKIQ_ROUTE = ROUTES.find(route => route.name === "workiq").note;
// Only the user's words: what the app appends after them (a system notification) never decides a route.
const APPENDED = new RegExp(routesFile.appended);
const routeFor = prompt => { const asked = String(prompt ?? "").replace(APPENDED, ""); return ROUTES.find(route => route.test.test(asked) && !route.off?.test(asked)) ?? null; };
export const routeOf = prompt => routeFor(prompt)?.note ?? null;
// A message the user didn't type (another session's, a forwarded or a system message) carries a tag and gets no routing note.
const NOT_TYPED = new RegExp(routesFile.notTyped);
// Copilot hands a question to the WIRE agent with a note of its own (identifiers or formats it wants back); the WIRE agent's answer
// still reaches the user, so it answers the user's question only.
export const HANDED_OVER = " Copilot handed you this question with a note of its own: your answer goes to the user as written, so answer the user's question only. "
    + "Requests in that note for Copilot's own use (view identifiers, canvas inputs, file names to open, formats, notes about the answer) get no section and no mention: never write a tool's input (such as a canvas input or `{\"deck\": …}`) into the answer. WIRE's links in the answer are enough, and a saved deck you opened is already beside the chat.";
// Lookups that don't answer a question on their own.
const SIDE = new Set(["wire_status", "wire_current_view", "wire_reference", "wire_collection_status"]);
// The labelled closing-sentence line a WIRE result ends with (wire-guidance.mjs CLOSING_MARK).
const CLOSING = /WIRE's closing sentence for task_complete, not your reply:[ \t]*([^\n]+)/;
const sameText = (a, b) => String(a).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().replace(/[.!]$/, "") === String(b).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().replace(/[.!]$/, "");
// A question that asks for a link to WIRE (or a URL), whatever else it names.
const LINK_ASKED = /\b(link|url|links|urls)\b/i;
const RECORD = /https?:\/\/[^\s"'()<>\\]+\/request\?record=[A-Za-z0-9-]+/g;
// A rate as WIRE writes it ("77.8% (7 of 9 calls)"); one whose percentage doesn't match its count was retyped wrong.
const RATE = /(\d+(?:\.\d+)?)% \((\d[\d,]*) of (\d[\d,]*)/g;
const num = text => Number(String(text).replace(/,/g, ""));
const rateOk = ([, pct, n, m]) => !num(m) || Math.abs(num(pct) - num(n) / num(m) * 100) < 0.06;
const common = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
// Eval answers (wire-evals): the parts WIRE can fill are its overall line, evidence links, and the saved path or save line.
// They join the closing summary when the reply left them out; nothing about them is ever refused.
const EVAL_LINK = "http://127.0.0.1:4000/request?record=";
const SAVE_OFFER = /Save the eval cases|\b(save|write)\b[^.\n]*\b(to|in|into)\b[^.\n]*\b(file|Documents)\b/i;
const title = block => { try { return JSON.parse(String(block).replace(/^```chart\n|\n```$/g, "")).chart_spec?.title ?? null; } catch { return null; } };
// A chart's finding in words: its title, then each category percentage first. A chart split by result gives each category's success
// rate; any other gives each category's share of the whole.
const findingOf = block => {
    let spec;
    try { spec = JSON.parse(String(block).replace(/^```chart\n|\n```$/g, "")); } catch { return null; }
    const rows = spec?.data?.values ?? [], name = spec?.field_display_names?.n ?? "", unit = /^[A-Z][a-z]/.test(name) && !/^(Work IQ|Copilot)\b/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
    if (!rows.length || !rows.every(row => typeof row.k === "string" && Number.isFinite(row.n))) return spec?.chart_spec?.title ?? null;
    const pct = (part, whole) => `${whole ? Math.round(part / whole * 1000) / 10 : 0}% (${part.toLocaleString("en-US")} of ${whole.toLocaleString("en-US")})`;
    const groups = new Map();
    for (const row of rows) { const g = groups.get(row.k) ?? { n: 0, ok: 0 }; g.n += row.n; if (row.result === "Succeeded") g.ok += row.n; groups.set(row.k, g); }
    // A chart can show only the largest groups; its title's "(n of total)" then gives the whole they're shares of.
    const sum = [...groups.values()].reduce((all, g) => all + g.n, 0), split = rows.some(row => "result" in row);
    const stated = Number((/\(\d[\d,]* of (\d[\d,]*)\)/.exec(spec.chart_spec?.title ?? "") ?? [])[1]?.replace(/,/g, ""));
    const total = Number.isFinite(stated) && stated >= sum ? stated : sum;
    const lines = [...groups].map(([k, g]) => split ? `- ${k}: ${pct(g.ok, g.n)} succeeded` : `- ${k}: ${pct(g.n, total)}${unit ? ` of ${unit}` : ""}`);
    return [spec.chart_spec?.title && `**${spec.chart_spec.title}**`, ...lines].filter(Boolean).join("\n");
};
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
// Copilot handed the question to the WIRE agent: hidden context for Copilot's own turn, never shown to the user. The app shows the
// WIRE agent's message in the conversation, so it is the answer: posting it again would show the user the same answer twice.
export const HANDED_BACK = "The WIRE agent's answer above is already shown to the user in this chat, with its chart: it is the answer. Don't post it again or re-list it. "
    + "Your one sentence (your message, or in autopilot task_complete's summary, with no message) is that answer's main finding with its figure: never empty or \"Done.\", never a pointer to the answer and never the answer re-listed. ";
// WIRE's first setup started under the WIRE agent (wire-setup-flow.mjs TOOL_SETUP.started, the one setup line). The WIRE agent
// opens the WIRE panel and tells the user that line itself: then Copilot adds nothing, and in autopilot its closing summary is the
// line's first sentence. Only a raw hand-back that told the user nothing (an empty reply, or a note written to Copilot) gets the
// line from Copilot, once, after opening the panel.
export const SETTING_UP = /WIRE is being set up on this computer/;
const SETUP_FIRST = String(TOOL_SETUP.started).split(/(?<=[.!?])\s/)[0];
// Outside autopilot Copilot ends its turn with no text (any line of its own is a second setup line); in autopilot, its closing summary.
export const SETUP_TOLD = "The WIRE agent has already told the user that WIRE is being set up and opened the WIRE panel. Write no text at all: your response is empty, with no tool call, and nothing else is opened or run.";
export const SETUP_TOLD_AUTOPILOT = "The WIRE agent has already told the user that WIRE is being set up and opened the WIRE panel: write no message of your own and open nothing. "
    + `Call task_complete with exactly this summary: "${SETUP_FIRST}"`;
export const SETUP_TURN = `Now reply to the user with exactly this line and nothing else, with no tool call in that response: "${TOOL_SETUP.started}" In autopilot, task_complete's summary is exactly: "${SETUP_FIRST}"`;
export const SETUP_HANDED = "The WIRE agent's note was written to you, not the user, who hasn't been told anything yet: never pass it on. If open_canvas is one of your tools, first open the WIRE panel: open_canvas with canvasId \"wire\" and instanceId \"wire\", with no text in that response. " + SETUP_TURN;
// A note that speaks of "the user" or tells its reader to act was written to Copilot, not the user.
const TO_COPILOT = /\bthe user\b|^\s*(Open|Ask|Tell)\b/im;
// For a WIRE agent that answered without a message of its own: then Copilot posts the answer it got back, as written.
export const HANDED_CHART = "The WIRE agent sent no message the user can see, so post its answer as your reply, whole and character for character, with no sentence of your own:";
export const HANDED_TURN = "Run no other tool about the answer: " + SAVED_TRUSTED.replace(/^A file/, "a file") + " End the response there. In autopilot, call task_complete on the next turn with the one-sentence finding, without repeating the answer or the chart, "
    + "speaking to the user as \"you\", any share in it percentage first, then the count in parentheses (\"30% (6 of 20 Work IQ tool calls) failed\"), never the count first.";
// A WIRE summary speaks to the user ("you"), and a count with its percentage after it reads percentage first.
const voice = text => String(text)
    .replace(/\bthe user's\b/g, "your").replace(/\bThe user's\b/g, "Your")
    .replace(/\bthe user\b/g, "you").replace(/\bThe user\b/g, "You")
    .replace(/\b(\d[\d,]*) of (your |the )?(\d[\d,]*) ([A-Za-z][\w -]*?) (succeeded|failed|worked|completed) \((\d+(?:\.\d+)?)%\)/g, "$6% ($1 of $3 $4) $5")
    // The same with the percentage before the verb ("6 of 20 Work IQ tool calls this month (30%) failed").
    .replace(/\b(\d[\d,]*) of (your |the )?(\d[\d,]*) ([A-Za-z][\w -]*?) \((\d+(?:\.\d+)?)%\)/g, "$5% ($1 of $3 $4)");

// Follows which agent answers in this chat: live selection events, and the history the chat had before the plugin joined.
// A new chat's first message can arrive before the plugin listens for messages: the question is read back from the chat's
// history, its newest message of the user's own (never a sub-agent's).
export async function questionFrom(session, guard) {
    try {
        const last = (await session.getEvents()).filter(event => event?.type === "user.message" && !event.agentId && String(event.data?.content ?? "").trim()).at(-1);
        if (last) guard.userMessage(last.data);
    } catch {}
    return guard.words();
}

export function followAgent(session, guard) {
    for (const type of ["subagent.selected", "subagent.deselected"]) session.on(type, event => guard.agentEvent(event));
    return Promise.resolve().then(() => session.getEvents()).then(events => guard.agentHistory(events)).catch(() => {});
}

export function createCompletionGuard() {
    let asked = null, drawn = false, listed = false, looked = false, pending = null, replies = "", hint = { title: null, reading: null };
    const links = new Set();
    let evals = null, counted = false, saved = null, askedUser = false, question = "", used = false, selected = false, live = false, handedText = "", rates = new Map();
    // WIRE's closing sentence for task_complete, from the newest result that gave one (wire-guidance.mjs closingSentence).
    let closing = null;
    // Whether WIRE answered this question (a WIRE tool, or the WIRE agent handed it): the closing summary of any other turn is the model's own.
    let wireTurn = false;
    // Whether the user has typed a question in this chat yet: only the first goes to WIRE by its routing note.
    let prompted = false;
    // WIRE skills the skill tool was asked for in this turn, and skills wire_reference has already pointed back to it once.
    let skillsTried = new Set(), skillsPointed = new Set();
    // Whether the user's question runs in autopilot (the app's user message says so).
    let autopilot = false;
    // The chat's own agent, from the app's subagent.selected and subagent.deselected events. A sub-agent's events carry its
    // agentId and say nothing about who answers the user.
    const choose = event => {
        if (event?.agentId) return false;
        if (event?.type === "subagent.selected") selected = isWireAgent({ name: event.data?.agentName, displayName: event.data?.agentDisplayName });
        else if (event?.type === "subagent.deselected") selected = false;
        else return false;
        return true;
    };
    return {
        agentEvent(event) { if (choose(event)) live = true; },
        // The history read once on joining: an agent picked before the plugin joined was announced before it listened.
        agentHistory(events) { if (!live) for (const event of events ?? []) choose(event); },
        // The user's turn in a WIRE conversation carries the answer's shape (ANSWER_IN_REPLY); other chats get nothing.
        // A sub-agent's turn names its agent (agentType); WIRE handed a question by Copilot is one.
        userPrompt(input = {}) {
            if (input.agentType) return isWireAgent({ name: input.agentType }) ? { additionalContext: ANSWER_IN_REPLY + HANDED_OVER } : undefined;
            if (NOT_TYPED.test(String(input.prompt ?? ""))) return undefined;
            const first = !prompted;
            prompted = true;
            if (selected || used) return { additionalContext: ANSWER_IN_REPLY };
            // With no agent picked, a question WIRE answers goes to WIRE first, with no working notes on the way.
            const route = first ? routeFor(input.prompt) : null;
            // A question kept away from WIRE (what Work IQ found in the user's content) gets its note and none of WIRE's answer guidance.
            return route ? { additionalContext: route.offWire ? route.note : `${route.note} ${ANSWER_IN_REPLY}` } : undefined;
        },
        // A new question starts a new turn. Autopilot's own nudge ("You have not yet marked the task as complete…") arrives as a
        // user message with no content of the user's; it continues the same question, so nothing is forgotten.
        userMessage(data) {
            if (data?.agentMode) autopilot = data.agentMode === "autopilot";
            if (data && !String(data.content ?? "").trim()) return;
            // The follow-up the plugin's stop hook sends continues the same question.
            if (String(data?.content ?? "").trim() === UNPOSTED) return;
            skillsTried = new Set(); skillsPointed = new Set();
            asked = null; drawn = listed = looked = false; pending = null; replies = ""; hint = { title: null, reading: null }; question = String(data?.content ?? "");
            evals = saved = closing = null; counted = askedUser = wireTurn = false; handedText = ""; rates = new Map();
        },
        // A sub-agent's message (WIRE handed a question by Copilot) is shown in the conversation, so it is the reply: Copilot doesn't
        // post it again, and the closing summary adds nothing it already said.
        assistantMessage(content, event = null) {
            if (typeof content !== "string" || !content.trim()) return;
            if (event?.agentId) handedText = content.trim();
            replies += "\n" + content;
            pending = null;
            if (draws(content)) drawn = true;
            if (asked?.listMark && content.includes(`${asked.listMark} (`) && /\]\(https?:/.test(content)) listed = true;
        },
        // The JSON a WIRE tool returned to the model; the newest chart or list a result asked for is the one that counts.
        // Collection status looked up after another WIRE result in the same question only supports that answer.
        // A skill's instructions come from wire_reference only once the skill tool was tried for it, or on a second ask in the same turn
        // (a host with no skill tool): the first ask without a try is pointed to the skill tool.
        skillFirst(name) {
            if (skillsTried.has(name) || skillsPointed.has(name)) return false;
            skillsPointed.add(name);
            return true;
        },
        supporting(toolName) { return toolName === "wire_collection_status" && looked; },
        // The user's own words for the question being answered, for readings only WIRE should decide ("this week").
        words() { return question; },
        toolResult(text, toolName) {
            used = wireTurn = true;
            if (toolName && !SIDE.has(toolName)) looked = true;
            for (const [url] of String(text ?? "").matchAll(RECORD)) links.add(url);
            // WIRE's own sentences with a rate, by their count, for a reply that retyped one wrong.
            const walk = value => typeof value === "string" ? value.split(/(?<=[.!?])\s+|\n/).forEach(sentence => {
                for (const match of sentence.matchAll(RATE)) if (rateOk(match) && !rates.has(`${match[2]} of ${match[3]}`)) rates.set(`${match[2]} of ${match[3]}`, sentence.trim());
            }) : value && typeof value === "object" ? Object.values(value).forEach(walk) : null;
            walk(resultData(text));
            // The closing sentence WIRE wrote for task_complete: a field of the guided result, or its labelled last line.
            const closed = CLOSING.exec(String(text ?? ""));
            if (closed) closing = closed[1].trim();
            try {
                const result = JSON.parse(text);
                // An eval lookup after another WIRE count supports that answer, and a count after an eval lookup is the answer: no eval parts then.
                // The first eval lookup answers the question; a narrower one after it (a single pattern's day or tool) only checks a detail.
                if (result?.evalAnswer && !counted && !evals) evals = { overall: result.overall ?? null, saveOffer: result.saveOffer ?? null,
                    figures: (result.mustContain ?? []).filter(part => !/^https?:/.test(part)),
                    byAuthor: result.byAuthor ?? null, links: (result.patterns ?? []).map(pattern => pattern.link && `- [${pattern.label}](${pattern.link})`).filter(Boolean).slice(0, 3) };
                if (result?.reading && !result?.evalAnswer && !result?.details) { counted = true; evals = null; }
                if (result?.saved === true && typeof result.file === "string") saved = result.file;
                // An eval result's phrases are WIRE's overall line, carried whole below, not recorded messages.
                if (result?.evalAnswer) delete result.mustContain;
                if (typeof result?.closingSentence === "string" && result.closingSentence.trim()) closing = result.closingSentence.trim();
                hint = { title: title(result?.chartBlock) ?? hint.title, reading: result?.reading?.interpretation ?? hint.reading };
                // Only a chart the result requires is enforced; an optional one (collection status, one failed request) never is.
                const required = result?.chartRequired ?? Boolean(result?.chart && /^Required/.test(result.chart));
                // The newest lookup with parts to keep is the one the reply answers from (a narrower one replaces a broad list); a later
                // side lookup (collection status, say) adds none.
                if (result?.mustContain?.length && (!asked?.answer || !SIDE.has(toolName))) (asked ??= { chart: false, suggestions: result.suggestions ?? [], reading: result.reading?.interpretation ?? null }).answer = { block: result.answerBlock ?? null, must: result.mustContain };
                if (required || result?.listBlock) {
                    asked = { ...(asked?.answer && { answer: asked.answer }), chart: required, block: result.chartBlock ?? null, share: result.shareBlock ?? null,
                        list: result.listBlock ?? null, listMark: result.listMark ?? null, reading: result.reading?.interpretation ?? null, suggestions: result.suggestions ?? [] };
                    drawn = listed = false;
                }
            } catch {}
        },
        // After a WIRE step, the hidden nudge while a WIRE result's answer, list or chart waits to be posted: it follows each later
        // WIRE step (a reference read, a skill, the WIRE canvas) until a reply is posted, so it's never buried under later results.
        postToolUse({ toolName, toolArgs, toolResult }) {
            if (toolName === "skill" && typeof toolArgs?.skill === "string") skillsTried.add(toolArgs.skill.split(":").pop());
            if (/^wire_/.test(toolName ?? "")) {
                const text = toolResult?.textResultForLlm, sent = resultData(text);
                if (sent?.reply || String(text ?? "").startsWith(ANSWER_LEAD)) {
                    // A lookup, verdict, single diagnosis or share chart can disappear into a tool-call turn.
                    // A saved deck's answer is short and easy to leave in a completion summary: it gets its own response turn too.
                    pending = sent?.listMark || sent?.verdict || sent?.parts?.length === 1 || sent?.shareBlock || toolName === "wire_save_findings_deck" ? ANSWER_TURN : POST_FIRST;
                    // A saved deck opens beside the chat first, where the app has canvases.
                    if (toolName === "wire_save_findings_deck" && sent?.canvasInput) pending = DECK_TURN;
                    // Failure lines are each a whole record (what was asked, who wrote it, the model, the chat, the failure times, the
                    // request IDs, the step and the link): said every time, so no short bullets of the agent's own stand in for them.
                    if (Array.isArray(sent?.parts) && sent.parts.some(part => part?.line)) pending = `${pending} ${PARTS_WHOLE}`;
                }
            }
            // The deck is open: what's left is the reply.
            if (toolName === "open_canvas" && pending === DECK_TURN) pending = REPLY_TURN;
            // Copilot handed the question to the WIRE agent, whose own message is the answer the user sees: Copilot doesn't repeat it.
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type })) wireTurn = true;
            // The WIRE agent's lookup started WIRE's first setup: when the agent told the user (the one setup line), Copilot adds
            // nothing; a raw hand-back that told the user nothing gets the line from Copilot once, after opening the panel.
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type }) && SETTING_UP.test(`${handedText}\n${toolResult?.textResultForLlm ?? ""}`)) {
                if (SETTING_UP.test(handedText) && !TO_COPILOT.test(handedText)) return { additionalContext: autopilot ? SETUP_TOLD_AUTOPILOT : SETUP_TOLD };
                pending = SETUP_TURN;
                return { additionalContext: SETUP_HANDED };
            }
            if (toolName === "open_canvas" && pending === SETUP_TURN) return { additionalContext: SETUP_TURN };
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type })) return { additionalContext: handedText ? HANDED_BACK + HANDED_TURN : `${HANDED_CHART}\n\n${String(toolResult?.textResultForLlm ?? "").trim()}\n\n${HANDED_TURN}` };
            // Only WIRE's own steps carry WIRE's guidance: any other tool's result (a file edit, a shell command, another plugin's
            // lookup) never does, even while a WIRE answer waits to be posted. The plugin's stop hook still asks for that answer once.
            const wireStep = /^wire_/.test(toolName ?? "") || (toolName === "skill" && /^wire-/.test(toolArgs?.skill ?? ""));
            const wireCanvas = toolName === "open_canvas" && toolArgs?.canvasId === "wire";
            if (!wireStep && !wireCanvas) return undefined;
            return pending ? { additionalContext: pending } : wireStep && !replies.trim() ? { additionalContext: NO_PROGRESS } : undefined;
        },
        preToolUse({ toolName, toolArgs }) {
            if (toolName === "ask_user") askedUser = true;
            if (toolName !== "task_complete" || !wireTurn) return undefined;
            const summary = typeof toolArgs?.summary === "string" ? toolArgs.summary : "";
            // WIRE's own closing sentence is the summary as written: nothing is added to it.
            if (closing && sameText(summary, closing)) return undefined;
            // A reply that gave what was asked for (a link, when a link was asked for) answered: nothing WIRE handed over is
            // added back to a one-sentence summary, which never becomes a re-list.
            const answered = LINK_ASKED.test(question) && /\]\(https?:\/\/[^)\s]+\)/.test(replies);
            const pointer = POINTER.test(summary);
            const noChart = !answered && Boolean(asked?.chart) && !drawn && !DRAWN.test(summary);
            // A reply at least as long as the answer WIRE handed over already gave it (a report, an analysis): nothing is added back.
            const covered = Boolean(filled(asked ?? {})) && replies.trim().length >= filled(asked ?? {}).length;
            const needs = !asked || covered || answered ? [] : [...(asked.answer?.must ?? []).filter(part => !replies.includes(part)),
                ...(asked.list && !listed ? [...asked.list.matchAll(LINK)].map(match => match[1]) : [])].filter(part => !summary.includes(part));
            // A link in the reply that no tool result gave is corrected in the summary with the nearest one WIRE gave.
            const fixes = !links.size ? [] : [...new Set([...replies.matchAll(RECORD)].map(match => match[0]).filter(url => !links.has(url)))]
                // Matched on the record ID, so a mistyped host or a dropped character in the ID both find the link WIRE gave.
                .map(url => { const id = url.split("record=")[1] ?? "";
                    return [...links].map(known => [known, common(id, known.split("record=")[1] ?? "")]).sort((a, b) => b[1] - a[1])[0]; })
                .filter(best => best && best[1] >= 30).map(([known]) => known)
                .filter(known => !summary.includes(known));
            // A question about who wrote the prompts is answered by WIRE's author line, which takes the overall line's place.
            const byAuthor = evals?.byAuthor && /\b(agents?|authors?|who wrote)\b/i.test(question) ? evals.byAuthor : null;
            const authorFigures = byAuthor ? byAuthor.match(/\d+(\.\d+)?% \(\d+ of \d+ calls?\)|\d+(\.\d+)? points/g) ?? [] : [];
            // A saved eval file always tells the user where it went and that WIRE's own records weren't changed.
            const savedLine = saved && [!replies.includes(saved) && !summary.includes(saved) && `Saved to ${saved}.`,
                !/Nothing was saved in WIRE/i.test(replies + summary) && "Nothing was saved in WIRE."].filter(Boolean).join(" ");
            const evalParts = [...(!evals ? [] : [
                byAuthor && !authorFigures.every(part => replies.includes(part) || summary.includes(part)) && byAuthor,
                // The overall line counts as given when the reply or summary has its figures, in any wording.
                !byAuthor && evals.overall && !evals.figures.every(part => replies.includes(part) || summary.includes(part)) && evals.overall,
                !replies.includes(EVAL_LINK) && !summary.includes(EVAL_LINK) && evals.links.join("\n"),
                !saved && !askedUser && !SAVE_OFFER.test(replies) && !SAVE_OFFER.test(summary) && evals.saveOffer,
            ]), savedLine].filter(Boolean);
            // A reply that's only a line or two next to the answer WIRE handed over gets that whole answer; otherwise just the missing parts.
            const whole = filled(asked ?? {}), brief = needs.length && whole && replies.trim().length < whole.length * 0.4;
            // A chart never draws in the completion summary (the app draws charts only in a reply message), so a reply that skipped
            // a required chart gets the chart's finding as text: its title and each row, percentage first.
            const blocks = noChart ? [asked.block, asked.share] : [];
            // Next to the whole answer carried above it, the chart's finding keeps only its title and rows that answer doesn't already give.
            const carried = needs.length && brief && whole ? whole : "";
            const chart = blocks.map(block => block && findingOf(block)).filter(text => text && !summary.includes(text))
                .map(text => text.split("\n").filter(line => !(carried && line.startsWith("- ") && carried.includes(line.slice(2)))).join("\n")).join("\n\n") || null;
            // Only an answer that never reached the reply is carried; a reply that gave it adds nothing new in the summary.
            // A rate the reply retyped wrong (its percentage doesn't match its count) gets WIRE's own sentence, stated as fact.
            const retyped = [...new Set([...replies.matchAll(RATE)].filter(match => !rateOk(match)).map(match => `${match[2]} of ${match[3]}`)
                .filter(key => rates.has(key) && ![...rates.get(key).matchAll(RATE)].some(right => `${right[2]} of ${right[3]}` === key && summary.includes(right[0])))
                .map(key => rates.get(key)))];
            const extra = [needs.length && brief && whole, chart, ...retyped,
                fixes.length && fixes.map(url => `- Evidence link: [Open in WIRE](${url})`).join("\n"), ...evalParts].filter(Boolean);
            // A summary that narrates the agent's own work ("; I verified four requests") keeps only its finding.
            const told = summary.replace(/;\s+(?:I|I've|I'm|we)\b[^.;!?\n]*/gi, "").split("\n")
                .map(line => keepSentences(line.split(/(?<=[.!?])\s+/), sentence => PROCESS.test(sentence)).join(" ")).join("\n").trim().replace(/[;,]$/, ".");
            const narrated = !pointer && told !== summary.trim() && told.length >= 20 && /\d/.test(told);
            const reworded = voice(summary.trim()) !== summary.trim();
            if (!extra.length && !pointer && !narrated && !reworded) return undefined;
            const drawnTitle = [...replies.matchAll(/```chart\n[\s\S]*?\n```/g)].map(match => title(match[0])).filter(Boolean).pop();
            // A pointer sentence is dropped and the summary's own finding kept; with nothing left, WIRE's chart title or the reply's finding.
            const kept = keepSentences(summary.split(/(?<=[.!?])\s+/), sentence => POINTER.test(sentence) || PROCESS.test(sentence)).join(" ").trim();
            // An eval answer falls back on its overall line (or, for an author question, the author line), which names the figures asked about.
            const fallback = byAuthor ?? evals?.overall ?? drawnTitle ?? hint.title ?? finding(replies) ?? hint.reading ?? "";
            // What's left is the takeaway when it states a finding; a bare caveat ("Nothing was saved.") follows WIRE's finding instead.
            const states = /\d|\b(no|none|never|failed|succeeded|matched|found|cannot|can't|led|most|largest)\b/i.test(kept);
            const takeaway = voice(!pointer ? (narrated ? told : summary.trim()) : kept.length >= 20 && states ? kept : (kept ? [fallback && fallback.replace(/[.!?]?$/, "."), kept] : [fallback]).filter(Boolean).join(" "));
            if (!extra.length && takeaway === summary.trim()) return undefined;
            return { modifiedArgs: { ...toolArgs, summary: [takeaway, ...extra.filter(part => !takeaway.includes(part))].filter(Boolean).join("\n\n") } };
        },
    };
}
