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

// "Contact support" only as the service's own instruction: `direct`, or `again` when the message puts a condition on it.
function supportAsked(call) {
    const messages = keptWords(call).filter(word => word.text && !word.entry).map(word => word.text);
    if (messages.some(text => /(?:^|[.!?:;\n]\s*)(?:please )?contact support\b(?![^.!?\n]*\b(?:if|unless|when|once|after)\b)/i.test(text))) return "direct";
    return messages.some(text => /(?:^|[.,!?:;\n]\s*)(?:please )?contact support\b/i.test(text)) ? "again" : null;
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
