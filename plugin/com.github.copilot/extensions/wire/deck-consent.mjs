// Whether a findings deck may be saved now. A deck covers every Work IQ service and is a file on the user's computer, so it is
// written only on a positive grant read from the user's own current message in this chat (the completion guard's turn, as
// wire_update reads it):
// - a direct request to create a findings deck that names no particular service, tool or operation; or
// - a light or dark copy asked for in the user's next direct turn after a deck saved in this chat: once, and the same deck (its
//   period and options), never a new scope; a question, a decline or a refusal in between leaves nothing to copy, and a theme
//   that deck was already saved in points to that file rather than writing it again.
// Anything else saves nothing and says so: no message read, a read error, another session's or a forwarded message (a relay says
// who sent it, not that the user allowed this save here), a question about a deck, a bare yes, a decline, or a narrower or
// unclear scope. Copilot's own permission prompt still applies on top.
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

const params = ({ period, days, from, to, nextSteps } = {}) => Object.fromEntries(Object.entries({ period, days, from, to, nextSteps }).filter(([, value]) => value !== undefined));

// One per chat. `save({ input, said, turn, write })`: `said` reads the user's current message, `turn` is its number, `write` saves.
export function createDeckConsent() {
    let last = null, attemptedTurn = null;
    const attempted = new Set();
    return {
        async save({ input = {}, said, turn, write }) {
            let words = "", at = null;
            try { words = String(await said() ?? ""); at = turn(); } catch { words = ""; }
            const refuse = reason => { last = null; return refusal(reason); };
            if (!words.trim() || !Number.isInteger(at)) return refuse(ASK);
            if (NOT_TYPED.test(words)) return refuse(RELAYED);
            const asked = words.replace(APPENDED, "").trim();
            if (SERVICE.test(asked)) return refuse(NARROWED);
            // A copy is its own grant: the next direct turn after a deck was saved, asked for once; another call in that turn finds it spent.
            const copy = last && last.turn === at - 1 && COPY.test(asked) && COPY_ONLY.test(asked) && COPY_ASKED.test(asked)
                && !QUESTION.test(asked) && !COPY_DECLINED.test(asked) && !PERIOD.test(asked)
                && !(CREATE.test(asked) && /\b(?:new|another|different)\b/i.test(asked));
            const create = !QUESTION.test(asked) && CREATE.test(asked) && !DECLINED.test(asked);
            if (!copy && !create) return refuse(COPY.test(asked) && COPY_ONLY.test(asked) ? COPY_ASK : ASK);
            const themes = ["light", "dark"].filter(name => new RegExp(`\\b${name}\\b`, "i").test(asked));
            if (themes.length && COPY_DECLINED.test(asked)) return refuse(ASK);
            const theme = themes.length === 1 ? themes[0] : themes.length === 2 ? input.theme ?? "light" : undefined;
            // A copy in a theme this deck was already saved in would only duplicate that file: point to it instead.
            const existing = copy ? last.saved?.[theme ?? "light"] : null;
            if (existing) return refuse(`No new deck saved: the ${theme ?? "light"} copy of this deck is already saved, at ${existing}. Open that file instead. To save another deck, ask for a new one.`);
            // Reserve before the write: a lost receipt must not create another file in this turn.
            if (attemptedTurn !== at) { attempted.clear(); attemptedTurn = at; }
            if (attempted.has(theme ?? "light")) return refuse("No new deck saved: this theme was already requested in this turn. Check the first save before trying again.");
            attempted.add(theme ?? "light");
            const same = copy || last?.turn === at;
            const scope = same ? last.params : params(input);
            const result = await write({ ...scope, ...(theme && { theme }) });
            // A relative period can move between turns. Bind copies to the dates on the saved file.
            const { from, to } = result?.period ?? {};
            last = result?.saved === true ? { turn: at, params: from && to ? params({ from, to, nextSteps: scope.nextSteps }) : scope,
                saved: { ...(same ? last?.saved : {}), [result.theme ?? theme ?? "light"]: result.file } } : null;
            return result;
        },
    };
}

function refusal(reason) {
    return { saved: false, reason, answerBlock: reason, mustContain: [reason],
        answer: "Required: post `answerBlock` as written, as your whole reply. Nothing was written, so don't open the WIRE panel or say a deck was saved." };
}