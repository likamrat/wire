// Whether a findings deck may be saved now. A deck covers every Work IQ service and is a file on the user's computer, so it is
// written only on a positive grant read from the user's own current message in this chat (the completion guard's turn, as
// wire_update reads it):
// - a direct request to create a findings deck that names no particular service, tool or operation; or
// - a light or dark copy asked for in the user's next direct turn after a deck saved in this chat: once, and the same deck (its
//   period and options), never a new scope; a question, a decline or a refusal in between leaves nothing to copy, and a theme
//   that deck was already saved in points to that file rather than writing it again.
// A request for a figure decks don't hold stops here with WIRE's question. The next direct "Save the standard deck" saves that
// request's own period and options.
// Anything else saves nothing and says so: no message read, a read error, another session's or a forwarded message (a relay says
// who sent it, not that the user allowed this save here), a question about a deck, a bare yes, a decline, or a narrower or
// unclear scope. Copilot's own permission prompt still applies on top.
import { rangeLabel } from "../../../skills/wire-findings-deck/deck/render.mjs";
import routesFile from "../../hooks/routes.json" with { type: "json" };

// A message the user didn't type in this chat opens with one of these tags.
const NOT_TYPED = new RegExp(routesFile.notTyped);
// What the app appends after the user's words (a system notification) is not theirs.
const APPENDED = new RegExp(routesFile.appended);
const NOUN = String.raw`(?:deck|slides?|slide ?show|presentation|power ?point|pptx)`;
const CREATE = new RegExp(String.raw`\b(?:make|create|build|generate|save|give|get|produce|prepare|put together|export|turn)\b[^.?!\n]{0,60}\b${NOUN}\b`, "i");
// A question about a deck ("Where did you save the deck?") asks, it doesn't create; "Can you make…" and "Could I get…" do.
const QUESTION = /^\s*(?:why|where|what|what's|how|when|which|who|whose|did|does|do|is|was|were|has|have|had)\b/i;
const DECLINED = new RegExp(String.raw`\b(?:no|don'?t|do not|never|without|not|stop|cancel)\b[^.?!\n]{0,25}\b${NOUN}\b`, "i");
// A deck always covers every service: naming one ("my Teams calls", "email", "workiq-ask") asks for something narrower.
const SERVICE = /\b(?:Teams|Outlook|e-?mails?|mail|calendars?|meetings?|chats?|OneDrive|SharePoint|files|people|tasks|notes|directory|workiq-[\w-]+)\b/i;
// "Can I get a dark version too?": a copy in the other theme, and nothing else (no new period or scope).
const COPY = /\b(?:dark|light)\b/i;
const COPY_ONLY = /\b(?:version|copy|one|theme|mode|too|also|as well|instead)\b/i;
// The copy is asked for ("Can I get…", "please…", "give me…"), not discussed or declined.
const COPY_ASKED = /\b(?:(?:can|could|would|will)\s+(?:i|you|we)|please|make|give|get|save|create|send|want|need|i'd like)\b/i;
const COPY_DECLINED = /\b(?:no|don'?t|do not|never|not|without|stop|cancel)\b[^.?!\n]{0,25}\b(?:dark|light|version|copy|theme|one)\b/i;
const PERIOD = /\b(?:(?:last|this|past|previous|next)\s+\w+|\d+\s+days?|since|until|today|yesterday|week|month|quarter|year|jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\b/i;

const ASK = "No deck saved: WIRE saves a findings deck only when you ask for one directly in your own message in this chat, for example \"Make me a findings deck for last week.\"";
const RELAYED = "No deck saved: this request came from another session, not from you in this chat. Ask for the findings deck in your own message to save one.";
const NARROWED = "No deck saved: a findings deck always covers every Work IQ service, so it can't be limited to what you named.";
// A filtered analysis can support a deck request, but cannot fulfil it.
export const scopedDeckRequest = words => CREATE.test(words) && SERVICE.test(words) && !QUESTION.test(words) && !DECLINED.test(words);
const COPY_ASK = "No deck saved: a light or dark copy is saved only when you ask for it in your next message after a deck is saved in this chat, for example \"Can I get a dark version too?\"";

// What a deck never holds, looked for where the user says what goes in it: not a figure they left out, a question asked beside it, or
// an error about a sign-in token.
const UNHELD = [[/\b(?:tokens|token (?:use|usage|counts?|costs?|prices?|pricing|totals?|consumption|shares?|charts?)|costs?|prices?|pricing|AI credits?)\b/i, "token counts or costs"],
    [/\bmodels?\b/i, "response models"], [/\bprompt (?:text|wording)\b/i, "prompt text"], [/\brequest IDs?\b/i, "request IDs"]];
const CONTENT = /^\s*(?:(?:please|also|and)\s+)*(?:include|add|use|put|with|break|split|chart|plot|(?:it|the deck) (?:should|must|needs?|has to)|make sure|show(?! me\b)|I (?:also )?(?:want|need)|I'd (?:also )?like)\b/i;
const SIGN_IN = /\b(?:expired|invalid|missing|access|auth\w*|refresh|bearer|sign-in)\s+tokens?\b/gi;
// A figure the user leaves out ("without token costs or models"), never a measurement with a negative in it ("calls with no results").
const leftOut = items => new RegExp(String.raw`\b(?:without|no|not|except|excluding|minus|skip|omit|leave out|(?:don'?t|do not|no need to) (?:include|show|add|need|want|use|put))\s+(?:(?!(?:and|but|with|plus|include|including|add|show)\b)[\w'-]+[\s,]+){0,4}?(?:`
    + [...UNHELD.map(([pattern]) => pattern.source), ...items.map(item => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))].join("|") + String.raw`)(?:(?!\b(?:but|plus|and (?:with|include|add))\b|,\s*(?:with|include|including|add|show)\b)[^;])*`, "gi");
// "Can you include…?" asks for content; "How many tokens did I use?" is a question of its own.
const POLITE = /\b(?:can|could|would|will)\s+(?:you|it|we|the deck)\b(?!.*\b(?:tell|explain|say|show me|give me|let me know|separately)\b)/i;
const ASIDE = /\b(?:and|then|also)\s+(?:also\s+|then\s+)?(?:tell|explain|say|show me|give me|let me know|how|what|which|who|why|when|where)\b.*$/i;
// Something for the reply, asked for beside the deck.
const APART = /\b(?:and|then|also)\s+(?:also\s+|then\s+)?(?:show me|give me|tell me|let me know)\b.*$|\b(?:and|then|also)\b(?:(?!\b(?:and|then|also)\b).)*\bseparately\b.*$/i;
const plainText = value => String(value ?? "").replace(/[\s\p{Cc}]+/gu, " ").replace(/[\]\[()`*|"]|[<>](?!=?\s*\d)/g, "").trim();
// Whether the user wrote these words, whole and with their own punctuation: "1.5" isn't "1–5", nor "approved" part of "unapproved".
const wrote = (text, item) => {
    const said = ` ${plainText(text).toLowerCase()} `, words = item.toLowerCase();
    for (let at = said.indexOf(words); at > 0; at = said.indexOf(words, at + 1)) {
        const before = said.slice(0, at), after = said.slice(at + words.length);
        const inside = /[\p{L}\p{N}]$/u.test(before) || /^[\p{L}\p{N}]/u.test(after) || /^\d/.test(words) && /\d[.,:–-]$/.test(before) || /\d$/.test(words) && /^[.,:–-]\d/.test(after);
        if (!inside) return true;
    }
    return false;
};
function unheld(asked, missing, copy = false) {
    const items = (Array.isArray(missing) ? missing : []).map(plainText).filter(Boolean).slice(0, 5);
    const part = sentence => CREATE.test(sentence) || CONTENT.test(sentence) || POLITE.test(sentence) || copy && COPY.test(sentence);
    const kept = (asked.match(/[^.?!\n]+[.?!]*(?:\d[^.?!\n]*[.?!]*)*/g) ?? []).filter(sentence => part(sentence) || !/\?\s*$/.test(sentence) ).map(sentence => sentence.replace(APART, "").replace(leftOut(items), ""));
    // A figure the agent names counts where the user asked for it, in their words: not one they declined or only asked a separate question about.
    const listed = items.filter(item => (wrote(kept.join("; "), item) || !wrote(asked, item)));
    const quoted = listed.filter(item => item.length <= 80 && wrote(kept.join("; "), item)).slice(0, 5);
    if (quoted.length) return quoted;
    const content = kept.filter(part).map(sentence => sentence.replace(ASIDE, "").replace(SIGN_IN, "")).join("; ");
    const named = UNHELD.filter(([pattern]) => pattern.test(content)).map(([, name]) => name);
    return named.length || !listed.length ? named : ["everything you asked for"];
}
const AGREED = /^\W*(?:yes|yep|yeah|ok(?:ay)?|sure|please do|go ahead|do it)(?:\W+(?:please|thanks|thank you|do it|go ahead|save it|that's fine|sounds good|i (?:still )?(?:do|want (?:it|that))))*\W*$/i;
// The one reply that answers WIRE's question. With no question asked in this chat, it's an ordinary deck request.
const CONFIRM = "Save the standard deck";
const CONFIRMED = /^\W*(?:(?:yes|yep|yeah|ok(?:ay)?|sure|please|just)\W+)*save the standard deck(?:\W+(?:please|thanks|thank you|then|anyway))*\W*$/i;
// A period the user names, not any words after "this" or "next".
const DATED = value => new RegExp(String.raw`\b(?:(?:last|this|past|previous)\s+(?:\d+\s+)?(?:day|week|month|quarter|year)s?|\d+\s+(?:day|week|month)s?|today|yesterday|(?:since|until)\s+\w+day|the (?:start|beginning|end) of|`
    + String.raw`jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|(?:in|for|of|from|to|since|until|last|this)\s+may|may\s+\d+|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{4}-\d{2}-\d{2}|20\d{2}|Q[1-4])\b`, "i").test(value);
const STANDARD = /\bstandard (?:findings )?(?:deck|one|version)\b/i;
const either = names => names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0];
const question = ({ missing, params: { from, to } }) => `No deck saved: a findings deck can't show ${either(missing)}. It shows how your calls went, what failed, and when and where. `
    + `Do you still want the standard deck${from && to ? ` for ${rangeLabel(from, to)}` : ""}? If so, reply:\n\n"${CONFIRM}"`;
const PHRASE = `No deck saved: to save the standard deck, reply:\n\n"${CONFIRM}"`;
const askAgain = ({ from, to, nextSteps }) => `No deck saved: say which period the deck should cover, for example `
    + `"Make me a findings deck ${from && to ? `from ${from} to ${to}` : "for last month"}${nextSteps ? " with recommendations" : ""}."`;

const params = ({ period, days, from, to, nextSteps } = {}) => Object.fromEntries(Object.entries({ period, days, from, to, nextSteps }).filter(([, value]) => value !== undefined));

// One per chat. `save({ input, said, turn, write })`: `said` reads the user's current message, `turn` is its number, `write` saves.
export function createDeckConsent() {
    let last = null, open = null, attemptedTurn = null;
    const attempted = new Set();
    return {
        async save({ input = {}, said, turn, write, dates = value => value }) {
            let words = "", at = null;
            try { words = String(await said() ?? ""); at = turn(); } catch { words = ""; }
            const refuse = (reason, waiting = false) => { last = null; return refusal(reason, waiting); };
            if (!words.trim() || !Number.isInteger(at)) return refuse(ASK);
            if (NOT_TYPED.test(words)) return refuse(RELAYED);
            const asked = words.replace(APPENDED, "").trim();
            if (SERVICE.test(asked)) return refuse(NARROWED);
            // A copy is its own grant: the next direct turn after a deck was saved, asked for once; another call in that turn finds it spent.
            const copy = last && last.turn === at - 1 && COPY.test(asked) && COPY_ONLY.test(asked) && COPY_ASKED.test(asked)
                && !QUESTION.test(asked) && !COPY_DECLINED.test(asked) && !PERIOD.test(asked)
                && !(CREATE.test(asked) && /\b(?:new|another|different)\b/i.test(asked));
            const create = !QUESTION.test(asked) && CREATE.test(asked) && !DECLINED.test(asked);
            // An answered question is over once its turn is: later requests are ordinary ones.
            if (open?.saved < at) open = null;
            if (open?.turn === at) return refuse(open.reply, true);
            const live = open?.turn === at - 1, confirmed = CONFIRMED.test(asked), standard = confirmed && (live || open?.saved === at);
            if (open && confirmed && !standard) return refuse(askAgain(open.params));
            // "Yes", or other words about the standard deck, isn't that reply: WIRE gives the phrase, which then answers this same question.
            if (live && !standard && !DATED(asked) && !QUESTION.test(asked) && !DECLINED.test(asked) && (AGREED.test(asked) && !create || STANDARD.test(asked))) {
                open = { ...open, turn: at, reply: PHRASE };
                return refuse(PHRASE, true);
            }
            if (!copy && !create) return refuse(COPY.test(asked) && COPY_ONLY.test(asked) ? COPY_ASK : ASK);
            const themes = ["light", "dark"].filter(name => new RegExp(`\\b${name}\\b`, "i").test(asked));
            if (themes.length && COPY_DECLINED.test(asked)) return refuse(ASK);
            const wanted = standard ? open.themes : themes;
            // Both themes asked for before the question are both saved, whichever the agent passes.
            const due = standard && attemptedTurn === at ? wanted.filter(name => !attempted.has(name)) : wanted;
            const theme = wanted.length === 1 ? wanted[0] : wanted.length === 2 ? standard && !due.includes(input.theme) ? due[0] ?? wanted[0] : input.theme ?? "light" : undefined;
            // A copy in a theme this deck was already saved in would only duplicate that file: point to it instead.
            const existing = copy ? last.saved?.[theme ?? "light"] : null;
            if (existing) return refuse(`No new deck saved: the ${theme ?? "light"} copy of this deck is already saved, at ${existing}. Open that file instead. To save another deck, ask for a new one.`);
            const missing = standard ? [] : unheld(asked, input.missing, copy);
            if (missing.length) {
                const request = copy ? last.params : params(input), { from, to } = dates(request) ?? {};
                open = { turn: at, missing, themes, params: from && to ? params({ from, to, nextSteps: request.nextSteps }) : request };
                open.reply = question(open);
                return refuse(open.reply, true);
            }
            // Reserve before the write: a lost receipt must not create another file in this turn.
            if (attemptedTurn !== at) { attempted.clear(); attemptedTurn = at; }
            if (attempted.has(theme ?? "light")) return refuse("No new deck saved: this theme was already requested in this turn. Check the first save before trying again.");
            attempted.add(theme ?? "light");
            const same = copy || last?.turn === at;
            const scope = same ? last.params : standard ? open.params : params(input);
            open = standard ? { ...open, saved: at } : null;
            const result = await write({ ...scope, ...(theme && { theme }) });
            // A relative period can move between turns. Bind copies to the dates on the saved file.
            const { from, to } = result?.period ?? {};
            last = result?.saved === true ? { turn: at, params: from && to ? params({ from, to, nextSteps: scope.nextSteps }) : scope,
                saved: { ...(same ? last?.saved : {}), [result.theme ?? theme ?? "light"]: result.file } } : null;
            return result;
        },
    };
}

function refusal(reason, waiting = false) {
    return { saved: false, ...(waiting && { waiting }), reason, answerBlock: reason, mustContain: [reason],
        answer: "Required: post `answerBlock` as written, as your whole reply. Nothing was written, so don't open the WIRE panel or say a deck was saved." };
}