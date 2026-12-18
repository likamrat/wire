import { readFileSync } from "node:fs";
import { isWireAgent } from "./wire-handoff.mjs";
import { CHOICE_LABEL } from "./wire-suggest.mjs";
import { ANSWER_LEAD, DATA_MARK, requestedDays, resultData } from "./wire-guidance.mjs";
import { TOOL_SETUP } from "./wire-setup-flow.mjs";
import routesFile from "../../hooks/routes.json" with { type: "json" };
import { appDirections, routeFor } from "../../hooks/route-to-wire.mjs";

// A pointer or sign-off isn't a finding. It still needs posted evidence before replacement.
const POINTER = /\babove\b|\bearlier\b|\bin (the|my|this) (reply|answer|message|response)\b|\b(see|in) (the|my) (reply|answer)\b|\b(provided|given|shown|listed|included) in (the )?chat\b/i;
// A sign-off about the work rather than its finding ("Done.", "Completed the analysis.", "Analysis complete.").
const SIGN_OFF = /^\s*(?:I(?:['’]ve| have)? )?(done|complete[ds]?|finished|delivered|answered|provided|explained|shared|sent|posted|here|all set|ok(ay)?|ready|understood|noted|got it)\b|\b(complete|completed|done|finished|ready|posted)\.?\s*$/i;
// A summary with nothing of its own: empty, only a link, a pointer to the reply, or sign-offs with no figure.
// A summary about a link (the link itself, or words about linking or opening something in WIRE) with no figure beyond dates is the link,
// not the finding: whatever its verb, it gives way to WIRE's closing sentence.
const LINK_TALK = /\]\(|https?:\/\/|\blink(s|ed)?\b|\bin WIRE\b/i;
const DATES = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:\s*[–-]\s*\d{1,2})?(?:, \d{4})?/g;
export const hollow = summary => {
    // The summary's own words: its links (a label and address) say nothing of their own.
    const own = String(summary ?? "").replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/https?:\/\/\S+/g, "").trim();
    if (!own.replace(/[\s*_`>#.,:;!()[\]-]/g, "")) return true;
    if (POINTER.test(own)) return true;
    if (LINK_TALK.test(String(summary ?? "")) && !/\d/.test(own.replace(DATES, ""))) return true;
    return !/\d/.test(own) && own.split(/(?<=[.!?:])\s+/).filter(Boolean).every(sentence => SIGN_OFF.test(sentence));
};
// Hidden guidance after a WIRE result that hands over an answer: some models write the whole answer into task_complete and no reply.
// A refusal would show as a failed step, so this is the only nudge; the plugin's stop hook asks for the reply once if it's ignored.
// A lookup still to make goes with no text: some models narrate it ("Two more records to read: …") beside the call.
const LOOKUP_FIRST = "Continue lookups silently. ";
const FINISH = "End the response there. In autopilot the app prompts you to finish: call task_complete alone next turn with one posted finding, never a sign-off.";
const REPLY_TURN = "Post the full answer once as an ordinary Markdown message with no tool calls. Keep blocks, charts and links intact. " + FINISH;
export const POST_FIRST = LOOKUP_FIRST + REPLY_TURN;
export const NO_PROGRESS = LOOKUP_FIRST + "Explain why before reading full prompts or editing drafts. Otherwise no progress messages. " + REPLY_TURN;
// The WIRE agent opened the WIRE panel and hasn't replied: the panel isn't a reply, and a step the user takes there belongs in it.
export const PANEL_REPLY = LOOKUP_FIRST + "Opening the WIRE panel isn't a reply or an update check. Include any step the user takes in WIRE; mention **Update and restart** only if offered. " + REPLY_TURN;
// A saved deck: where open_canvas is one of the agent's tools (the Copilot app), it opens the deck beside the chat, then replies.
export const DECK_TURN = "If open_canvas is one of your tools, first open the saved deck: open_canvas with canvasId \"wire\", instanceId \"wire-deck\" and the result's `canvasInput`, with no text in that response. " + REPLY_TURN;
// Keep the menu and questions together as one copy-ready ordinary reply, including on hand-back.
export const PROMPTS_REPLY = "Post the following complete answer once as an ordinary reply with no tool call. Keep the menu, recommendation with its limits when present, and all questions as written. No introduction, recap or action. End after the last question.";

// A qualification or withdrawal anywhere in the outer reply invalidates the recommendation.
function postedChoice({ answerBlock, recommendation }, reply) {
    if (!recommendation) return;
    const plain = text => text.trim().replaceAll("**", "").replace(/\s+/g, " ").replace(/; /g, ". ").toLowerCase();
    const shown = plain(reply);
    if (["", `${CHOICE_LABEL} `, "- ", "• "].some(prefix => plain(prefix + answerBlock) === shown)) return recommendation;
}

function promptsReply({ answerBlock, promptsBlock, capabilitiesBlock, recommendation }) {
    if (recommendation) return `Post this answer once as an ordinary reply with no tool call. Start with the decision, keep its limits and examples, and stop there.\n\n${answerBlock}`;
    return capabilitiesBlock ? `${PROMPTS_REPLY}\n\n${answerBlock}`
        : `Reply once with what you can do, then the following text as written, last. No tool call, recap or claim about how the questions were chosen.\n\n${answerBlock ?? promptsBlock}`;
}

// A suggestion lookup can inform a definition without making the answer a menu.
function usesSuggestions({ primaryMenu, capabilitiesBlock, prompts }, text) {
    if (primaryMenu || !text.trim()) return true;
    const lines = new Set(text.trim().split(/\r?\n/));
    return prompts.some(prompt => text.includes(prompt))
        || capabilitiesBlock?.split("\n").some(line => line && lines.has(line));
}

function suggestionSummary(suggestions, replies) {
    if (!replies.trim()) return "I haven't shown the suggested questions yet.";
    if (!suggestions.prompts.every(prompt => replies.includes(prompt))) return "I can't confirm that all the suggested questions were shown.";
    return postedChoice(suggestions, replies) ?? suggestions.countLine;
}
// After a result with failure lines: each line goes into the reply whole, whatever the question and whichever agent answers.
export const PARTS_WHOLE = "Post `whereLine` whole when supplied, then every `parts` and `otherParts` bullet verbatim with its indented evidence, call times, share, request IDs, step and link. Don't merge groups or treat a call boundary as the failure instant.";
// A turn that ended with no message the user can see (the answer only in the closing summary): the plugin's stop hook
// (hooks/post-answer.*) sends this once, so the agent continues and posts it; nothing is refused. It arrives as a user message.
export const UNPOSTED = routesFile.unposted;
// Hidden context on the user's own turn in a WIRE conversation (the WIRE agent selected, or WIRE already used in this chat). The
// extension starts on its first tool request (extension.json), so this reaches later turns only; the first question relies on the
// same rules at the top of the WIRE agent's own instructions (wire.agent.md). Generic: it names the result fields, never a question.
// A file a WIRE tool says it saved is saved: checking it with a shell or file tool shows the user a step outside WIRE and can ask for permission.
export const SAVED_TRUSTED = "Give the full saved path from WIRE's receipt as written. Never verify it using another tool.";
// The answer rules the WIRE agent and a chat answering with WIRE's tools share, from one page (wire_reference `answer-rules`): the
// WIRE agent's instructions point to it, and every delivery of ANSWER_IN_REPLY carries it.
export const SHARED_RULES = readFileSync(new URL("../../../skills/wire-visualize/references/answer-rules.md", import.meta.url), "utf8")
    .replaceAll("\r\n", "\n").replace(/^# [^\n]*\n+/, "").trim();
const DIRECT_REPLY = "About answers from WIRE's tools in this chat: resolve dates and page silently. Explain why before reading full prompts or editing drafts. "
    + REPLY_TURN + " " + SAVED_TRUSTED;
export const ANSWER_IN_REPLY = DIRECT_REPLY + "\n\n" + SHARED_RULES;
// A question asked with no agent picked that WIRE answers: where the user has seen some text (WIRE's Search), or anything about
// their Work IQ activity. It goes to WIRE first, never to chat or session history, files or another search.
// The same routes the plugin's prompt hook adds to a chat's first question (plugin/com.github.copilot/hooks/routes.json), so both read alike.
export const SEARCH_ROUTE = routesFile.routes.find(route => route.name === "search").note;
export const WORKIQ_ROUTE = routesFile.routes.find(route => route.name === "workiq").note;
export const routeOf = prompt => appDirections(prompt) ? null : routeFor(prompt)?.note ?? null;
// A message the user didn't type (another session's, a forwarded or a system message) carries a tag and gets no routing note.
const NOT_TYPED = new RegExp(routesFile.notTyped);
// The time stamp the app puts ahead of every delivered turn, and the envelopes that mark a turn another session sent. App reminders
// and notifications are appended to typed turns too, so only a relay envelope at the start marks one.
const LEADING_STAMP = /^\s*<current_datetime>[^<]*<\/current_datetime>\s*/;
export const RELAY = new RegExp(routesFile.relayed);
const SAVE_DECISION = "Only if asked about an uncertain WIRE report Save: advice only, no access or write. Do not save again: say that once, then the checks in order. Check save status checks the original receipt; Saved library can locate the copy. Pending or missing receipt plus empty library still means unknown: files may exist. Recheck status. Only an explicit Save not sent with no report saved allows a new preview. Otherwise omit this guidance.";
// Copilot's handoff note is separate from the user's question.
export const HANDED_OVER = " Answer only the user's question. Omit Copilot's private handoff requests, view identifiers and canvas inputs.";
// Lookups that don't answer a question on their own.
const SIDE = new Set(["wire_status", "wire_current_view", "wire_reference", "wire_collection_status"]);
// A model can supply a default splitMeasure for "now weekly". Missing measure words alone don't make a new question a follow-up.
const MEASURE_WORDS = /\b(?:rates?|percent(?:age)?s?|how often|proportion|shares?|fail\w*|errors?|problems?|success\w*|succeed\w*|reliab\w*|activity|traffic|volume|calls|counts?|how many)\b/i;
const REFERENCE = /\b(?:it|that|them|same (?:thing|dates|period|breakdown)|(?:show|split|group|plot|break) (?:this|those))\b/i;
const GROUPING_ONLY = /^(?:(?:and|now|show|please|split|group)[ ,]+)*(?:(?:daily|weekly|monthly|day by day|week by week|month by month)[ ,]*)?(?:by |per |split by |group by |[.?!]?$)/i;

function sameWindow(input, prior) {
    if (!input.from && !input.to) return !input.days || input.days === prior.days;
    if (input.from === prior.from && input.to === prior.to) return true;
    if (input.from !== prior.baselineFrom) return false;
    return input.to === prior.baselineTo || input.to === prior.to && Date.parse(prior.from) - Date.parse(prior.baselineTo) === 86400000;
}

function regrouping(question) {
    return question.trim() && !MEASURE_WORDS.test(question) && (REFERENCE.test(question) || GROUPING_ONLY.test(question.trim()));
}

function measureOf(tool, input) {
    if (input.sourceCoverage) return "calls";
    if (tool === "wire_compare" || tool === "wire_compare_periods") return input.failureRateAsked ? "failureRate" : "successRate";
    if (tool !== "wire_trends") return null;
    if (input.splitBy !== "outcome") return input.splitMeasure ?? null;
    if (input.countsAsked) return input.failedAsked ? "failures" : "calls";
    return input.failedAsked ? "failureRate" : "successRate";
}
// The labelled closing-sentence line a WIRE result ends with (wire-guidance.mjs CLOSING_MARK).
const CLOSING = /WIRE's closing sentence for task_complete, not your reply:[ \t]*([^\n]+)/;
const withoutBlankLines = text => text.replace(/(?:\r?\n[ \t]*){2,}/g, "\n");
// Ignore Markdown emphasis, not labels, figures, dates or qualifications.
const plainBlock = text => withoutBlankLines(text.trim().replace(/\*\*([^*\n]+)\*\*/g, "$1")).replaceAll("\r\n", "\n");
// A whole block can be followed by its supplied chart and notes, not a correction or another answer.
function postedBlock(message, block, extras) {
    if (!block || !`${message}\n`.startsWith(`${block}\n`)) return false;
    let rest = message.slice(block.length).trim();
    for (const extra of extras) {
        if (!rest) break;
        if (typeof extra !== "string" || !extra) continue;
        const part = plainBlock(extra);
        if (`${rest}\n`.startsWith(`${part}\n`)) rest = rest.slice(part.length).trim();
    }
    return !rest;
}
// A shorter post can support the opening without supporting the other groups in WIRE's closing.
function measuredOpening(block) {
    const line = plainBlock(block).split("\n", 1)[0];
    const sentence = line.split(/(?<=\.)\s/, 1)[0];
    if (!line.match(DATES) || !/^[\p{L}\d].*% \([\d,]+ of [\d,]+(?: Work IQ tool calls?)?\).*\.$/u.test(sentence)) return null;
    return { line, sentence };
}
// Compare the producer's entire start/end clause, not two numbers anywhere in a reply.
function postedInterval(text, { interval, url, closing }) {
    if (!interval || !url || !text.includes(`](${url})`)) return null;
    const first = text.trim().split("\n", 1)[0].replace(/\*\*([^*\n]+)\*\*/g, "$1")
        .replace(/\bseconds?\b/g, "s").replace(/\byour prompt\b/g, "the prompt");
    if (first.startsWith(closing)) return closing;
    return first.startsWith(`${interval};`) || first.startsWith(`${interval}.`) ? `${interval}.` : null;
}
// A hand-back may put the unit inside or just outside the counts. Match only an overall failed-call
// sentence in the opening, never a chart, quoted error, subgroup, or a count derived by subtraction.
function failureHeadline(text) {
    const first = text.trim().split("\n", 1)[0];
    const rates = [...first.matchAll(/(?:^|[.,]\s+)(?:\*\*)?(\d+(?:\.\d+)?% \(\d+ of \d+)(?: Work IQ tool calls\)|\) of (?:your |the )?Work IQ tool calls) failed\.(?=\*{2}| |$)/g)];
    if (rates.length !== 1) return null;
    const lead = first.slice(0, rates[0].index);
    if (lead && !/^(?:Overall|(?:In|Over|During|For) (?:the )?(?:last|past|previous) \w+ (?:days?|weeks?|months?|years?))$/i.test(lead)
        && !/^[^>"`]+: \d+(?:\.\d+)?% \(\d+ of \d+\) of failures(?: each)?$/.test(lead)) return null;
    return `${rates[0][1]} Work IQ tool calls) failed`;
}
// A nested message doesn't establish that the parent chat displayed the answer or drew its chart.
export const HANDED_BACK = "Post the WIRE agent's full answer once as your ordinary reply, including every chart block and link, in this same chat. "
    + "Use no tool in that response. Never send it to another session or substitute a completion summary. ";
// Only a raw setup hand-back needs the parent to open the panel. Both paths need the same ordinary reply.
export const SETTING_UP = /WIRE is being set up on this computer/;
const SETUP_FIRST = String(TOOL_SETUP.started).split(/(?<=[.!?])\s/)[0];
export const SETUP_TURN = `Now reply to the user with exactly this line and nothing else, with no tool call in that response: "${TOOL_SETUP.started}" In autopilot, task_complete's summary is exactly: "${SETUP_FIRST}"`;
export const SETUP_HANDED = "The WIRE agent's note was written to you, not the user, who hasn't been told anything yet: never pass it on. If open_canvas is one of your tools, first open the WIRE panel: open_canvas with canvasId \"wire\" and instanceId \"wire\", with no text in that response. " + SETUP_TURN;
// A note that speaks of "the user" or tells its reader to act was written to Copilot, not the user.
const TO_COPILOT = /\bthe user\b|^\s*(Open|Ask|Tell)\b/im;
export const HANDED_CHART = "Post the WIRE agent's answer in this chat as an ordinary reply, whole and character for character, with no sentence of your own:";
export const HANDED_TURN = SAVED_TRUSTED + " " + FINISH
    + " For follow-up advice, reply directly here with each failure's action, retry conditions and evidence links. If needed ask the WIRE agent in this same chat, never another session. "
    + "Give support the operation, times, error and Work IQ request IDs, not local links. An ID is a reference, not a guarantee. Give the call start or end, not an exact error time. A past rate doesn't predict recurrence. Advice isn't a cause. A transport status alone doesn't identify the responding component.";

// Describe what must survive the hand-back without copying the private answer into hook context.
function deliveryNote(answer) {
    const links = answer.match(/\]\(https?:\/\/[^)\s]+\)/g)?.length ?? 0;
    const chart = /^```chart\s*$/m.test(answer);
    const search = /^WIRE Search found /m.test(answer);
    if (!links && !search && !chart) return "";
    return " " + [chart && "Keep the fenced chart in the ordinary reply, not just its headline.",
        links && `Keep ${links} link${links === 1 ? "" : "s"} beside the corresponding evidence.`,
        search && "Keep every match line, including sender, quotation and saved report names, not just the total."].filter(Boolean).join(" ");
}


// A request read says what the question asks about that request (`about`), and the read for "and the one before that?" says the
// same, so the follow-up is read for effort, IDs, the Work IQ plugin or an experiment without repeating those words. It becomes
// the flags WIRE's evidence and its answer both read; nothing is kept between reads.
const ABOUT = { effort: "effortAsked", ids: "idsAsked", workIqPlugin: "workIqAsked", experiment: "experimentAsked", tokens: "tokensAsked",
    ending: "endingAsked", timing: "timingAsked", elapsed: "elapsedAsked", entries: "entriesAsked", reasoning: "reasoningAsked",
    failure: "failureAsked", paging: "pageAsked", run: "runAsked", chatErrors: "chatErrorsAsked", textSize: "textSizeAsked", requestContext: "requestContextAsked",
    resultMetadata: "resultMetadataAsked", completion: "completionAsked", replyAvailability: "replyAvailabilityAsked", modelDetails: "modelDetailsAsked",
    usageDetails: "usageDetailsAsked", unkept: "unkeptAsked", copilotFailure: "copilotFailureAsked", pageMarker: "pageMarkerAsked" };
export function askedAbout(toolName, input) {
    if (toolName !== "wire_get_interaction" || !input || !("about" in input)) return input;
    const { about, ...rest } = input;
    const flags = (Array.isArray(about) ? about : []).filter(item => Object.hasOwn(ABOUT, item)).map(item => [ABOUT[item], true]);
    // The topics as given stay with the input, unlisted, so the read decides from them rather than the wording.
    return Object.defineProperty({ ...rest, ...Object.fromEntries(flags) }, "asked", { value: Array.isArray(about) ? about : [], enumerable: false });
}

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

const APP_HELP = "Answer the app navigation question directly, without WIRE or a history search.";
function outsideWire(prompt) {
    if (appDirections(prompt)) return APP_HELP;
    const route = routeFor(prompt);
    return route?.offWire ? route.note : null;
}

// A cold extension can miss the prompt hook. Check the outer user's task before dispatch, even with preapproval.
export async function dispatchWireTool(session, guard, name, dispatch) {
    const words = guard.words() || await questionFrom(session, guard);
    const next = outsideWire(words);
    if (next) return { resultType: "success", textResultForLlm: JSON.stringify({ responseType: "offWire", next }) };
    if (name === "wire_search" && !words.trim()) return { resultType: "success", textResultForLlm: JSON.stringify({
        responseType: "clarification", next: "No search was run. Answer app instructions directly. For a records search, ask what text to find."
    }) };
    return dispatch(words);
}

export function followAgent(session, guard) {
    for (const type of ["subagent.selected", "subagent.deselected"]) session.on(type, event => guard.agentEvent(event));
    return Promise.resolve().then(() => session.getEvents()).then(events => guard.agentHistory(events)).catch(() => {});
}

export function createCompletionGuard() {
    let looked = false, pending = null, replies = "", question = "", used = false, selected = false, live = false, handedText = "";
    // The user's turn as the app delivered it to the model: a message another session sent (a coordinator's follow-up, a relayed
    // quote) arrives with its own words in `content` and a host envelope (<cross_session_message>, <forwarded_user_message…>) in
    // `transformedContent`, after the app's leading time stamp. Such a turn is never the user's own grant of a write.
    let relayed = null;
    // The current result's closing and the evidence the outer reply must contain.
    let closing = null, proof = null, readyBlock = null, selectedFailure = null, handedRate = null, windowProof = null, opening = null;
    let latestPost = "", extras = [];
    let suggestions = null;
    // A report follow-up may use the previous reference without calling another tool.
    let saveAdvice = false;
    let evalOffer = null, afterEvalOffer = false;
    let compared = null;
    // Both periods can be read separately in one follow-up. The first read must not erase the prior comparison.
    let measured = null, priorMeasure = null;
    const unopened = new Set();
    // Whether WIRE answered this question (a WIRE tool, or the WIRE agent handed it): the closing summary of any other turn is the model's own.
    let wireTurn = false;
    // Whether the user has typed a question in this chat yet: only the first goes to WIRE by its routing note.
    let prompted = false;
    // A turn whose prompt didn't carry WIRE's answer guidance: a later question in a no-agent chat that used WIRE, a first question
    // no route matched, another session's turn, or one the extension joined after its prompt (the extension starts on its first
    // tool request, after a chat's first prompt). The guidance is owed to the turn's first WIRE step, if any, before the answer.
    // `rulesOwed`: the WIRE agent picked for the chat has its own instructions, which point to WIRE's shared answer rules: a turn of
    // its whose prompt didn't carry them (the extension joined after it, another session's turn) gets them at its first WIRE step.
    let owed = false, rulesOwed = false, heard = false;
    // WIRE skills the skill tool was asked for in this turn, and skills wire_reference has already pointed back to it once.
    let skillsTried = new Set(), skillsPointed = new Set();
    // The user's turns, counted, and each recent turn's ask_user answers: an update runs only on the user's own reply to its offer.
    let turn = 0;
    const answerLog = new Map();
    // This turn's ask_user questions with their answers, so a yes is read against the question it answered.
    let confirmed = [];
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
            // The WIRE agent handed a question: its instructions point to WIRE's shared answer rules, which this guidance carries.
            if (input.agentType) {
                if (!isWireAgent({ name: input.agentType })) return undefined;
                const next = outsideWire(question || input.prompt);
                if (next) return { additionalContext: next };
                owed = rulesOwed = false;
                return { additionalContext: ANSWER_IN_REPLY + HANDED_OVER };
            }
            owed = rulesOwed = false;
            heard = true;
            const prompt = String(input.prompt ?? "");
            if (prompt.trim() === UNPOSTED && suggestions && !replies.trim())
                return { additionalContext: promptsReply(suggestions) };
            const advice = selected && saveAdvice && prompt.trim() && prompt.trim() !== UNPOSTED
                && !input.isAutopilotContinuation && !prompt.startsWith("You have not yet marked the task as complete");
            // Another session's turn gets no routing note; WIRE's answer guidance waits for its first WIRE step.
            if (NOT_TYPED.test(prompt)) {
                if (RELAY.test(prompt)) { if (selected) rulesOwed = true; else owed = true; }
                return advice && RELAY.test(prompt) ? { additionalContext: SAVE_DECISION } : undefined;
            }
            const first = !prompted;
            prompted = true;
            if (appDirections(prompt)) return selected ? { additionalContext: APP_HELP } : undefined;
            const route = (first || selected) && routeFor(prompt);
            if (route?.offWire && (selected || !used)) return { additionalContext: route.note };
            if (selected) return { additionalContext: advice ? `${ANSWER_IN_REPLY}\n${SAVE_DECISION}` : ANSWER_IN_REPLY };
            // With no agent picked, a later question in a chat that used WIRE may have nothing to do with it: WIRE's answer guidance
            // waits for the turn's first WIRE step (postToolUse), so a turn WIRE takes no part in gets none.
            if (used) { owed = true; return undefined; }
            // With no agent picked, a question WIRE answers goes to WIRE first, with no working notes on the way.
            // A question no route matched may still be answered with WIRE's tools: the guidance waits for that first WIRE step.
            if (!route) { owed = true; return undefined; }
            return { additionalContext: `${route.note} ${ANSWER_IN_REPLY}` };
        },
        // A new question starts a new turn. Autopilot's own nudge ("You have not yet marked the task as complete…") arrives as a
        // user message with no content of the user's; it continues the same question, so nothing is forgotten.
        userMessage(data) {
            if (data && !String(data.content ?? "").trim()) return;
            // The follow-up the plugin's stop hook sends continues the same question.
            if (String(data?.content ?? "").trim() === UNPOSTED) return;
            // A turn no prompt hook saw (the extension joined after its prompt) owes WIRE's answer guidance to its first WIRE step.
            if (!heard) { if (selected) rulesOwed = true; else owed = true; }
            heard = false;
            skillsTried = new Set(); skillsPointed = new Set();
            turn++;
            priorMeasure = measured;
            measured = null;
            // The prompt hook precedes this event. Only an actual new turn retires the previous advice.
            saveAdvice = false;
            afterEvalOffer = Boolean(selected && wireTurn && evalOffer && replies.includes(evalOffer));
            evalOffer = null;
            answerLog.delete(turn - 2);
            confirmed = [];
            latestPost = ""; extras = [];
            looked = wireTurn = false; pending = closing = proof = readyBlock = suggestions = selectedFailure = handedRate = windowProof = opening = null; replies = ""; question = String(data?.content ?? ""); handedText = "";
            unopened.clear();
            const delivered = String(data?.transformedContent ?? "").replace(LEADING_STAMP, "");
            relayed = NOT_TYPED.test(question) ? question : RELAY.test(delivered) ? delivered : null;
        },
        assistantMessage(content, event = null) {
            if (typeof content !== "string" || !content.trim()) return;
            if (event?.agentId) { handedText = content.trim(); return; }
            if (event?.data?.toolRequests?.length) return;
            latestPost = content;
            if (windowProof) windowProof.posted = postedInterval(content, windowProof);
            replies += "\n" + content;
            pending = null;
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
        // The failure read selects the request. Its settings lookup still describes that failure, not the whole day.
        withFailureContext(toolName, input) {
            if (toolName !== "wire_get_interaction" || !selectedFailure || !(input.workIqAsked || input.unkeptAsked || input.failureOffsetAsked) || input.previousOf) return input;
            if (selectedFailure.interactionId === input.interactionId)
                return { ...input, selectedFailureId: selectedFailure.toolCallId, failureMentioned: true };
            // Only the ordinary card read can resolve a bookmark, including one retained from before sign-in.
            return input.record && !input.interactionId ? { ...input, bookmarkedFailure: selectedFailure } : input;
        },
        // Check the final normalized scope, never the dates the model supplied before calendar resolution.
        withSourceCoverage(toolName, input) {
            if (compared?.turn !== turn - 1 || !["wire_query", "wire_compare"].includes(toolName)) return input;
            const prior = compared.scope;
            // The model says so with asked: ["coverage"]; only without any asked list are the words read for it.
            const declared = Array.isArray(input.asked) ? input.asked.includes("coverage") : null;
            if (declared === false) return input;
            if (declared === null && (!/\b(?:histories|sources|origins|surfaces|(?:these|those|both|the two) groups)\s+(?:together\s+)?(?:account for|cover|include|add up to|represent)\b.*\b(?:all|every|everything|total|whole)\b/i.test(question)
                || /\b(?:fail\w*|success\w*|rates?|errors?|requests?|interactions?|chats?)\b/i.test(question))) return input;
            const whole = side => side && !Object.keys(side.filters ?? {}).length;
            const union = side => side && Object.keys(side.filters ?? {}).length === 1 && Array.isArray(side.filters.origins)
                && side.filters.origins.length === prior.origins.length && prior.origins.every(key => side.filters.origins.includes(key));
            const check = toolName === "wire_query"
                ? whole(input) && (!input.layer || input.layer === "tool") && !input.bucket && !input.breakdownOnly && !input.dimension
                    && !input.copilotAsked && !input.linkOnly && !input.about && !input.scopedDeck
                : !input.movement && ((whole(input.a) && union(input.b)) || (whole(input.b) && union(input.a)));
            if (!check) return input;
            const { from, to, days } = toolName === "wire_compare" ? input.a : input;
            if (toolName === "wire_compare" && (from !== input.b.from || to !== input.b.to || days !== input.b.days)) return input;
            // Carry only the compared histories. Both routes resolve the current window on WIRE's clock.
            const windows = requestedDays(question);
            if (!windows.length && (from !== prior.from || to !== prior.to)) return input;
            const period = windows.length > 1 ? null : windows.length ? { days: windows[0] } : { from, to };
            return { ...input, sourceCoverage: { origins: prior.origins, timeZone: prior.timeZone, period } };
        },
        withPriorMeasure(toolName, input) {
            if (SIDE.has(toolName) || !/^wire_/.test(toolName ?? "")) return input;
            if (toolName === "wire_trends" && priorMeasure?.measure && sameWindow(input, priorMeasure)) {
                const measure = priorMeasure.measure;
                if (input.from && priorMeasure.baselineFrom && priorMeasure.baselineFrom.slice(0, 4) !== priorMeasure.to?.slice(0, 4))
                    input = { ...input, comparisonYears: true };
                if (regrouping(question)) {
                    // A named bucket can need the outcome route even when the measure was already declared.
                    if (!input.splitBy && input.bucket && !input.measures && !input.usageBy && measure.endsWith("Rate"))
                        input = { ...input, splitBy: "outcome" };
                    const declared = Array.isArray(input.asked) && (input.splitMeasure || input.asked.includes("counts") || input.asked.includes("failures"));
                    if (input.splitBy && !declared) input = { ...input, ...(input.splitBy !== "outcome" && { splitMeasure: measure }),
                        countsAsked: measure === "calls" || input.splitBy === "outcome" && measure === "failures",
                        failedAsked: measure === "failures" || measure === "failureRate" };
                }
            }
            const period = input.sourceCoverage?.period ?? input.later ?? input.b ?? input;
            measured = { days: period.days, from: period.from, to: period.to, baselineFrom: input.baseline?.from, baselineTo: input.baseline?.to,
                measure: measureOf(toolName, input) };
            return input;
        },
        // The words a write's consent is read from: a relayed turn keeps its envelope, so no consent check can take it for the user's own.
        own() { return relayed ?? question; },
        // The user's turn now, and a turn's ask_user answers as Copilot reported them ("User responded: …").
        turn() { return turn; },
        answers(at = turn) { return [...(answerLog.get(at) ?? [])]; },
        // The current turn's ask_user questions (the tool's own arguments, as the app passed them) and the answers they got.
        confirmations() { return confirmed.map(item => ({ ...item })); },
        toolResult(text, toolName) {
            // General help is a single lookup. A topic skill or earlier result can use the same tool for context.
            const firstLookup = !wireTurn && !skillsTried.size;
            used = wireTurn = true;
            afterEvalOffer = false;
            if (toolName === "wire_find_failures") selectedFailure = null;
            if (toolName && !SIDE.has(toolName)) {
                looked = true;
                suggestions = null;
                handedRate = windowProof = opening = null;
                if (toolName !== "wire_find_failures") closing = proof = readyBlock = null;
            }
            // The closing sentence WIRE wrote for task_complete: a field of the guided result, or its labelled last line.
            const closed = CLOSING.exec(String(text ?? ""));
            if (closed) closing = closed[1].trim();
            try {
                const result = JSON.parse(text);
                if (toolName === "wire_suggest_prompts" && result.promptsBlock && Array.isArray(result.prompts) && result.prompts.length) {
                    suggestions = { ...result, primaryMenu: firstLookup && !result.recommendation };
                    closing = null;
                    return;
                }
                if (toolName === "wire_eval_patterns" && result.saveOffer) evalOffer = result.saveOffer;
                if (toolName === "wire_save_eval_cases") evalOffer = null;
                if (toolName === "wire_find_failures" && result.totals?.failed === 1 && result.failures?.length === 1) {
                    const { interactionId, toolCallId } = result.failures[0];
                    if (interactionId && toolCallId) selectedFailure = { interactionId, toolCallId };
                }
                if (toolName === "wire_reference" && result?.name === "save-and-consent" && result.text) saveAdvice = true;
                if (toolName === "wire_compare" && result?.a && result.b) {
                    const { a, b } = result, { from, to, timeZone } = a.period ?? {};
                    const sourcesOnly = side => Object.keys(side.filters ?? {}).length === 1 && Array.isArray(side.filters.origins) && side.filters.origins.length;
                    compared = from && to && from === b.period?.from && to === b.period.to && timeZone === b.period.timeZone && sourcesOnly(a) && sourcesOnly(b)
                        ? { turn, scope: { from, to, timeZone, origins: [...new Set([...a.filters.origins, ...b.filters.origins])] } } : null;
                }
                if (toolName === "wire_find_failures" && !(result.pages?.page > 1)) closing = proof = readyBlock = null;
                if (typeof result?.closingSentence === "string" && result.closingSentence.trim()) {
                    closing = result.closingSentence.trim();
                    latestPost = "";
                    extras = [result.chartBlock, result.shareBlock, result.wireLink, result.unreadChats, result.nextBlock, result.updateNote];
                    readyBlock = result.answerBlock ?? result.listBlock ?? null;
                    if (readyBlock && ["wire_query", "wire_trends"].includes(toolName)) opening = measuredOpening(readyBlock);
                    if (result.standout && ["wire_compare", "wire_compare_periods"].includes(toolName)
                        && closing.startsWith("Too little data to judge:") && readyBlock?.startsWith(result.standout))
                        opening = { line: plainBlock(readyBlock).split("\n", 1)[0], sentence: closing };
                    windowProof = toolName === "wire_get_interaction" && result.failureInterval && closing.startsWith(`${result.failureInterval};`)
                        ? { interval: result.failureInterval, url: result.evidenceUrl, closing } : null;
                    // Both the denominator and the complete breakdown must actually be in the reply. A group's
                    // share cannot be reassigned to a day, another cause or a different tool in the closing.
                    const rate = result.say?.phrases?.failed;
                    const settings = toolName === "wire_get_interaction" && result.workIq?.finding;
                    const sdk = settings && result.workIq.sdk;
                    const settingsProof = sdk && closing === `${settings.replace(/\.$/, "")}; ${sdk}`;
                    const identifiers = toolName === "wire_get_interaction" && result.idLines && closing.startsWith("Copilot session ID:");
                    const deckPrefix = `Your findings deck for ${result.period?.label}: `;
                    const deckFinding = toolName === "wire_save_findings_deck" && result.saved && result.period?.label && closing.startsWith(deckPrefix)
                        && closing.slice(deckPrefix.length).replace(/\.$/, "");
                    proof = toolName === "wire_find_failures" && rate && result.whereLine && !result.askedLines && closing.includes(rate)
                        ? [rate, result.whereLine]
                        : deckFinding && result.answerBlock?.includes(deckFinding) ? [result.period.label, deckFinding]
                        : toolName === "wire_search" && result.found ? [result.found]
                        : settingsProof ? [settings, sdk]
                        : identifiers ? [result.requestContext && result.opening, result.idLines].filter(Boolean)
                        : toolName === "wire_update" && result.updated === false && result.to && result.answer && !result.answer.includes("\n") ? [result.answer]
                        : toolName === "wire_query" && result.askedLine && result.reading?.interpretation && closing.endsWith(result.askedLine)
                            ? [result.askedLine, result.reading.interpretation]
                        : result.finding && closing === result.finding ? [result.finding]
                        : result.opening && closing === result.opening ? [result.opening] : null;
                }
            } catch {}
        },
        // After a WIRE step, the hidden nudge while a WIRE result's answer, list or chart waits to be posted: it follows each later
        // WIRE step (a reference read, a skill, the WIRE canvas) until a reply is posted, so it's never buried under later results.
        postToolUse({ toolName, toolArgs, toolResult }) {
            if (toolName === "ask_user") answerLog.set(turn, [...(answerLog.get(turn) ?? []), String(toolResult?.textResultForLlm ?? "")]);
            if (toolName === "ask_user") confirmed.push({ question: JSON.stringify(toolArgs ?? null), answer: String(toolResult?.textResultForLlm ?? "") });
            if (toolName === "skill" && typeof toolArgs?.skill === "string") skillsTried.add(toolArgs.skill.split(":").pop());
            const wireTool = /^wire_/.test(toolName ?? "");
            const text = toolResult?.textResultForLlm, sent = wireTool && resultData(text);
            if (sent?.responseType === "offWire" || outsideWire(question)) return undefined;
            if (wireTool) {
                if (toolName === "wire_find_failures" && sent?.pages?.next) pending = sent.continueWith;
                else if (toolName === "wire_get_interaction" && sent?.requestContext && Object.hasOwn(sent.requestContext, "chatDay"))
                    pending = "For a direct question about this card, give its sender, prompt time and explicitly requested IDs as labeled, without another lookup. "
                        + "Only if asked for activity in the same chat on the request day, this is an intermediate lookup. "
                        + (sent.requestContext.chatDay ? "Use requestContext.chatDay unchanged in wire_query before replying, including its filters. Set asked to the measure requested."
                            : "That scope isn't verified. Say so; don't query another chat or day.")
                        + " Never post filter keys or unrequested identifiers.";
                else if (toolName === "wire_query" && sent?.linkReply)
                    pending = "Reply now with `linkReply` intact, including the clickable Markdown link. Do not open a panel or announce an opening. Include any unreadChats and updateNote. End the message without a tool call; a closing summary cannot deliver the link.";
                else if (toolName === "wire_suggest_prompts" && (sent?.answerBlock || sent?.promptsBlock))
                    pending = promptsReply(suggestions ?? sent);
                else if (toolName === "wire_update" && sent?.reply && sent.answer && !sent.question) pending = sent.reply;
                else if (sent?.reply || String(text ?? "").startsWith(ANSWER_LEAD)) {
                    pending = POST_FIRST;
                    if (String(text).startsWith(ANSWER_LEAD) && sent?.chartRequired)
                        pending += deliveryNote(text.split(DATA_MARK)[0]);
                    if (sent?.sections) pending += deliveryNote([sent.found, ...sent.sections.flatMap(section => section.lines)].join("\n"));
                    // A saved deck opens beside the chat first, where the app has canvases.
                    if (toolName === "wire_save_findings_deck" && sent?.saved && sent.canvasInput?.deck) {
                        unopened.add(sent.canvasInput.deck);
                        pending = DECK_TURN;
                    }
                    // Failure lines are each a whole record (what was asked, who wrote it, the model, the chat, the call times, the
                    // request IDs, the step and the link): said every time, so no short bullets of the agent's own stand in for them.
                    if (Array.isArray(sent?.parts) && sent.parts.some(part => part?.line)) pending = `${pending} ${PARTS_WHOLE}`;
                }
            }
            if (toolName === "open_canvas" && toolArgs?.canvasId === "wire" && unopened.delete(toolArgs.input?.deck)) {
                // Only request a display for a file not attempted yet. Never repeat a save or retry a refused open.
                pending = unopened.size ? DECK_TURN : REPLY_TURN;
            }
            // A handoff belongs to this turn even if the parent ran no WIRE tools itself.
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type })) { wireTurn = true; owed = false; }
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type }) && SETTING_UP.test(`${handedText}\n${toolResult?.textResultForLlm ?? ""}`)) {
                if (SETTING_UP.test(handedText) && !TO_COPILOT.test(handedText)) return { additionalContext: SETUP_TURN };
                pending = SETUP_TURN;
                return { additionalContext: SETUP_HANDED };
            }
            if (toolName === "open_canvas" && pending === SETUP_TURN) return { additionalContext: SETUP_TURN };
            if (toolName === "task" && isWireAgent({ name: toolArgs?.agent_type })) {
                // The helper may have summarized the menu. The outer chat still needs the original questions.
                const answer = handedText || String(toolResult?.textResultForLlm ?? "").trim();
                if (suggestions && usesSuggestions(suggestions, handedText)) return { additionalContext: promptsReply(suggestions) };
                const rate = failureHeadline(answer);
                // A nested message alone has no agent provenance. Require the tool's own fact or the WIRE task's return.
                const confirmed = closing ? proof?.[0] : failureHeadline(String(toolResult?.textResultForLlm ?? ""));
                handedRate = rate === confirmed ? rate : null;
                if (!closing) {
                    const returned = String(toolResult?.textResultForLlm ?? "");
                    opening = measuredOpening(returned);
                    if (opening) readyBlock = returned;
                }
                const handoff = handedText ? HANDED_BACK + HANDED_TURN : `${HANDED_CHART}\n\n${answer}\n\n${HANDED_TURN}`;
                const failureNote = rate ? " Keep the reported failed share exactly. Never infer error-free calls from the remainder. Keep each error verbatim with the request, author, model, chat, and support details. For advice, keep those facts with the conditions for retrying or escalating; don't infer or rule out a bug." : "";
                return { additionalContext: handoff + deliveryNote(answer) + failureNote };
            }
            // Only WIRE's own steps carry WIRE's guidance: any other tool's result (a file edit, a shell command, another plugin's
            // lookup) never does, even while a WIRE answer waits to be posted. The plugin's stop hook still asks for that answer once.
            const wireStep = wireTool || (toolName === "skill" && /^wire-/.test(toolArgs?.skill ?? ""));
            const wireCanvas = toolName === "open_canvas" && toolArgs?.canvasId === "wire";
            if (!wireStep && !wireCanvas) return undefined;
            if (unopened.size && pending === DECK_TURN && (unopened.size > 1 || wireCanvas))
                return { additionalContext: `If open_canvas is available, show each remaining saved deck once before replying, using canvasId "wire", instanceId "wire-deck" and these inputs in turn: ${[...unopened].map(deck => JSON.stringify({ deck })).join(", ")}. Never save again. Give each full saved path in the reply, not these inputs.` };
            // A later question in a no-agent chat gets WIRE's answer guidance here, at its first WIRE step, once.
            // Only a WIRE step (a WIRE tool or skill) owes it: opening the WIRE panel isn't an answer from WIRE's tools.
            const hasRules = toolName === "wire_reference" && sent?.name === "answer-rules" && sent.text?.includes(SHARED_RULES);
            const direct = wireStep && owed;
            const lead = direct ? (hasRules ? DIRECT_REPLY : ANSWER_IN_REPLY) : wireStep && rulesOwed && !hasRules ? SHARED_RULES : "";
            if (wireStep) owed = rulesOwed = false;
            // The WIRE agent's own answer can be the WIRE panel and a line about it (open a view, update WIRE): no WIRE result asks for
            // that line, so opening the panel with no reply yet says the reply comes next.
            const note = pending ?? (wireStep && !replies.trim() ? NO_PROGRESS : wireCanvas && selected && !replies.trim() ? PANEL_REPLY : null);
            const nudge = direct && note === NO_PROGRESS ? "" : direct && note?.startsWith(POST_FIRST) ? note.slice(POST_FIRST.length).trim() : note;
            const advice = toolName === "wire_reference" && saveAdvice && !pending && SAVE_DECISION;
            const additionalContext = [lead, nudge, advice].filter(Boolean).join("\n\n");
            return additionalContext ? { additionalContext } : undefined;
        },
        // A sign-off is not permission to add a fact from a result the reader never saw.
        preToolUse({ toolName, toolArgs, agentId }) {
            // Echo only an already posted no-save confirmation. Never interpret consent or initiate a save.
            if (toolName !== "task_complete" || agentId) return undefined;
            if (selected && afterEvalOffer && hollow(toolArgs?.summary)
                && /^I (?:did not|didn['’]t) save (?:the|this) eval cases? file\.?$/i.test(replies.trim()))
                return { modifiedArgs: { ...toolArgs, summary: replies.trim() } };
            if (!wireTurn) return undefined;
            if (suggestions && (usesSuggestions(suggestions, replies) || toolArgs?.summary === suggestions.countLine
                || (handedText && usesSuggestions(suggestions, handedText) && hollow(toolArgs?.summary))))
                return { modifiedArgs: { ...toolArgs, summary: suggestionSummary(suggestions, replies) } };
            if (!replies.trim()) return undefined;
            if (windowProof) return windowProof.posted && toolArgs?.summary !== closing
                ? { modifiedArgs: { ...toolArgs, summary: windowProof.posted } } : undefined;
            const proposed = toolArgs?.summary?.trim();
            if (proposed === closing) return undefined;
            const shown = plainBlock(replies), first = shown.split("\n", 1)[0];
            if (proposed && first === proposed && !hollow(proposed) && replies.trim() !== proposed) return undefined;
            const complete = proof?.every(line => replies.includes(line) || (line === closing && first === plainBlock(line))
                || line.includes("\n") && withoutBlankLines(replies).includes(withoutBlankLines(line)));
            if (!complete && handedRate && failureHeadline(replies) === handedRate)
                return { modifiedArgs: { ...toolArgs, summary: `${handedRate}.` } };
            if (complete) return { modifiedArgs: { ...toolArgs, summary: closing } };
            if (proof || !latestPost || !hollow(proposed)) return undefined;
            const ready = readyBlock && plainBlock(readyBlock);
            if (closing && (shown === plainBlock(closing) || postedBlock(plainBlock(latestPost), ready, extras)))
                return { modifiedArgs: { ...toolArgs, summary: closing } };
            if (opening && (shown === opening.line || shown === ready)) return { modifiedArgs: { ...toolArgs, summary: opening.sentence } };
            return undefined;
        },
    };
}
