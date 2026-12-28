import { createRecordedResults } from "../web/recorded-results.mjs";
import { normalizeEndpoint } from "./analytics.mjs";

const { keptWords } = createRecordedResults({ screen: true });

// Work IQ's own descriptions of these say they only look things up. Nothing else about a call shows that asking again is harmless:
// not its status, its kind of failure, its path or its body.
const LOOKUPS = new Set(["fetch", "fetch_blob", "retrieve", "search_paths", "get_schema", "list_agents", "call_function"].map(name => `workiq-${name}`));
// What a plain question to Microsoft 365 Copilot can carry. Anything else, a chosen agent included, could make it act.
const PLAIN_ASK = new Set(["question", "capabilities", "conversationId", "fileUrls", "resources", "sessionId", "timeZone"]);
const ITEM_TOOLS = new Set(["fetch", "update_entity", "delete_entity"].map(name => `workiq-${name}`));

function onlyLooksUp(call) {
    if (LOOKUPS.has(call?.tool)) return true;
    const args = call?.requestArgs;
    return call?.tool === "workiq-ask" && typeof args?.question === "string" && args.question.trim() !== ""
        && Object.entries(args).every(([key, value]) => value == null || PLAIN_ASK.has(key));
}

// The one item a call asked for, by WIRE's own path template: "/me/messages/{id}" is an item, "/me/messages" isn't.
function asksForItem(call) {
    const args = call?.requestArgs ?? {};
    if (call?.tool === "workiq-fetch_blob") return typeof args.path === "string";
    if (!ITEM_TOOLS.has(call?.tool)) return false;
    const targets = call.tool === "workiq-fetch" ? args.entityUrls : [args.entityUrl];
    return Array.isArray(targets) && targets.length === 1 && targets[0] != null
        && /\/\{[^/{}]+\}$/.test(normalizeEndpoint(targets[0]).path ?? "");
}

// A condition on the failure going on, or on another try, within one clause. Anything else, such as "if you need help", isn't one:
// taking it for one would order a retry the message never asked for.
const GOES_ON = /(?:\b(?:if|unless|when|once|after)|^\s*should)\b[^,]*(?:\b(?:again|(?<!(?:to|not|can['’]t) )continu\w*|persist\w*|recur\w*|repeat\w*|retr(?:y|ies|ying)|still(?! (?:need|have|want))|keeps? \w+ing|more than once|(?:next|another) (?:try|attempt|time|request|call|lookup))|(?:\bnot|n['’]t) (?:work|help|resolve|fix))\b/i;

// "Contact support" only as the service's own instruction: `direct`, or `again` when it depends on the failure going on.
function supportAsked(call) {
    const asked = keptWords(call).filter(word => word.text && !word.entry).flatMap(word => word.text.split(/[.!?;\n]/)).flatMap(sentence => {
        const [found, before] = /^(|.*?[,:])\s*(?:please )?contact support\b/i.exec(sentence) ?? [];
        if (found === undefined) return [];
        const after = sentence.slice(found.length);
        // "No need to retry, contact support or sign in" asks for none of them.
        if (/(?:\b(?:no need|not|never)|n['’]t)\b/i.test(before) && /^,?\s*n?or\b/i.test(after)) return [];
        return GOES_ON.test(before) || GOES_ON.test(after) ? "again" : "direct";
    });
    return asked.includes("direct") ? "direct" : asked[0] ?? null;
}

/**
 * What asking again for a call could do, decided once for every screen and answer.
 * `lookup`: the call only reads, so repeating it alone changes nothing. `check`: it may have sent or changed something, or WIRE
 * can't tell. Neither says the whole request is safe to repeat: WIRE sees only the supported Work IQ calls it recorded.
 */
export function callAdvice(call) {
    const lookup = onlyLooksUp(call), support = supportAsked(call);
    return { repeat: lookup ? "lookup" : "check", subject: asksForItem(call) ? "item" : lookup ? "lookup" : "call", ...(support && { support }) };
}
