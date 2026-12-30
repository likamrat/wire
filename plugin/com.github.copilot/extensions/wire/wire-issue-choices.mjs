// What the person left out of the issues in this chat, and what they named or asked about in one, read from the chat's own record on
// every call. WIRE keeps no copy.
import { resultData } from "./wire-guidance.mjs";

export const FIELDS = {
    times: "times", requestIds: "request IDs", errorCodes: "error codes and HTTP statuses",
    operation: "operations and services", setup: "setup details", errorText: "quoted errors",
};
// What an issue can lead with, by the topics the person asked about.
export const TOPICS = { failure: ["failure"], entries: ["entries"], paging: ["again", "next", "unsure", "changed"] };
const fieldOf = name => Object.keys(FIELDS).find(field => field.toLowerCase() === name.toLowerCase());

// A name or ID as WIRE can use it: blank, or not text, is none.
const said = value => typeof value === "string" ? value.trim() : "";
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isTexts = value => value === undefined || Array.isArray(value) && value.every(item => typeof item === "string");
const once = (list = []) => [...new Set(list.map(item => item.trim()).filter(Boolean))];
// One call's choices in one form, so any two copies of them can be compared: each text once, what's left out under its field's own name,
// and in order only the topics, where it decides what leads. Null when WIRE can't read them, which is never "nothing".
function choicesOf(args, about = args?.about) {
    const lists = [args?.leaveOut, args?.include?.calls, about];
    if (!isObject(args) || args.include !== undefined && !isObject(args.include) || !lists.every(isTexts)) return null;
    const [leaveOut, calls, topics] = lists.map(list => once(list));
    return { leaveOut: once(leaveOut.map(item => fieldOf(item) ?? item)).sort(), calls: calls.sort(), topics: topics.filter(topic => Object.hasOwn(TOPICS, topic)) };
}

// Every event back to the chat's first, or null when WIRE can't be sure it has them all. Each names the one before it, so a gap shows.
async function wholeRecord(read) {
    const events = [], cursors = new Set(), seen = new Set(), started = new Set(), finished = new Set();
    for (let cursor, more = true; more;) {
        const page = await read({ view: "history", includeEphemeral: false, max: 1000, ...(cursor && { cursor }) });
        if (page.cursorStatus !== "ok" || typeof page.hasMore !== "boolean" || page.hasMore && (!page.cursor || cursors.has(page.cursor))) return null;
        cursors.add(page.cursor);
        for (const event of page.events) {
            const { id, parentId, type, data } = event, call = data?.toolCallId;
            if (events.length ? !seen.has(parentId) : type !== "session.start" || parentId !== null) return null;
            // A chat handed over from elsewhere began there.
            if (!said(id) || seen.has(id) || type === "session.handoff") return null;
            // Each start says its tool, or it could be one of WIRE's. Each call starts once, and finishes at most once after that.
            const starts = type === "tool.execution_start", ends = type === "tool.execution_complete";
            if (starts && (!said(call) || !said(data.toolName) || started.has(call)) || ends && (!started.has(call) || finished.has(call))) return null;
            if (starts) started.add(call);
            if (ends) finished.add(call);
            seen.add(id);
            events.push(event);
        }
        [cursor, more] = [page.cursor, page.hasMore];
    }
    return events;
}

/** The person's choices for the issue about one request (`id`), or null when WIRE can't be sure of them all. `input` is what this call was
 * given. */
export async function issueChoices({ read, callId, input, id, resolve }) {
    const events = await wholeRecord(read).catch(() => null);
    if (!events) return null;
    const allOf = type => events.filter(event => event.type === type).map(event => event.data);
    const isWire = name => said(name) === "wire_get_interaction", starts = allOf("tool.execution_start");
    const reads = new Map(starts.filter(data => isWire(data.toolName)).map(data => [data.toolCallId, { args: data.arguments, choices: choicesOf(data.arguments) }]));
    // What this call was given, and Copilot's own request for any call unless it holds only an ID, say the same as the call's start, or
    // neither is trusted.
    const requests = allOf("assistant.message").flatMap(data => data?.toolRequests ?? []), told = requests.filter(request => request?.arguments !== undefined && reads.has(request.toolCallId));
    const copies = [[callId, choicesOf(input, input?.asked)], ...told.map(request => [request.toolCallId, choicesOf(request.arguments)])];
    const differs = ([call, copy]) => JSON.stringify(copy) !== JSON.stringify(reads.get(call)?.choices);
    if ([...reads.values()].some(({ choices }) => !choices) || copies.some(differs)) return null;
    // Nor is either when only one of them names WIRE's tool for the same call.
    const tools = new Map(starts.map(data => [data.toolCallId, data.toolName]));
    if (requests.some(request => said(request?.name) && tools.has(request.toolCallId) && isWire(request.name) !== isWire(tools.get(request.toolCallId)))) return null;

    const answers = new Map(allOf("tool.execution_complete").map(data => [data.toolCallId, data.result?.content]));
    const out = new Set(), words = new Set(), named = new Set(), topics = new Set();
    for (const [call, { args: { interactionId, record, previousOf }, choices }] of reads) {
        // What's left out belongs to the chat: it counts whatever request a call was about, and also when the call failed.
        for (const item of choices.leaveOut) (fieldOf(item) ? out : words).add(item);
        if (!choices.calls.length && !choices.topics.length) continue;
        // A name or a topic belongs to one request: the one the call was given and its answer names. When those differ, WIRE can't place
        // it. A relative pick is only ever the one its answer names, never looked up again.
        const target = previousOf ? null : interactionId ?? resolve(record), answered = resultData(answers.get(call))?.interactionId;
        if (call !== callId && target && answered && target !== answered && [target, answered].includes(id)) return null;
        if (call !== callId && (answered ?? target) !== id) continue;
        for (const name of choices.calls) named.add(name);
        for (const topic of choices.topics) topics.add(topic);
    }
    // WIRE can't be sure what's left out isn't inside a quoted error.
    return { out, words: [...words], quotes: !out.size && !words.size, named, topics };
}
