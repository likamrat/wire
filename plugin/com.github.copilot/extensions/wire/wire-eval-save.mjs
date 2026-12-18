// Whether a suggested eval-case file may be written now, and which calls its overview covers. A file on the user's computer is
// written only on proof from the user's own current turn in this chat, never on the model's `userAgreed` alone:
// - their message asks to save the cases (the result's offer tells them to say "Save the eval cases"), or
// - they answered yes, in this turn, to the agent's ask_user question about saving.
// A turn another session sent (it keeps the host's relay envelope), an empty or unreadable turn, a decline or a bare "yes" with no
// question asked saves nothing.
// The file's overview covers the read its cases came from: the chat's eval-pattern reads for the same period that returned every
// pattern the cases cite. One such read (filtered or not) is the scope; several with different filters are ambiguous unless the
// document names one of them in `source.filters`; none means the cases aren't backed by a read in this chat. Either refuses.
import routesFile from "../../hooks/routes.json" with { type: "json" };

const RELAY = new RegExp(routesFile.relayed);
const APPENDED = new RegExp(routesFile.appended);
const SAVE = /\b(?:save|keep|write|store|download|export)\b[^.?!\n]{0,40}\b(?:cases?|them|it|file|markdown|these|that)\b|\bto (?:a )?(?:markdown )?file\b/i;
const DECLINED = /\b(?:no|don['’]?t|do not|never|not|stop|cancel|without)\b[^.?!\n]{0,20}\b(?:save|keep|write|file|store|download|export)\b|^(?:no|nope|not now|not yet|never mind|(?:user |please )?(?:stop|cancel(?:led|ed)?|decline[ds]?))\b/i;
const QUESTION = /^\s*(?:why|where|what|how|when|which|did|does|do|is|was|were|has|have)\b/i;
const CHOSE_YES = /^User responded:\s*(?:yes|save)\b/i;
// The question a yes answered must be about saving these eval cases to a file; when the question can't be read, only an answer that
// itself names saving the cases or the file counts.
const SAVE_QUESTION = /\bsave\b[\s\S]*\b(?:eval|cases?)\b|\b(?:eval|cases?)\b[\s\S]*\bsave\b/i;
const SAVE_ANSWER = /^User responded:[^\n]*\bsave\b[^\n]*\b(?:eval|cases?|file)\b/i;
const yesToSave = ({ question, answer } = {}) => {
    const text = String(answer ?? "").trim(), asked = String(question ?? "");
    return asked && asked !== "null" ? SAVE_QUESTION.test(asked) && CHOSE_YES.test(text) : SAVE_ANSWER.test(text);
};
const aboutSaving = ({ question, answer } = {}) => SAVE_QUESTION.test(String(question ?? "")) || SAVE_ANSWER.test(String(answer ?? ""));
const FILTERS = ["tool", "service", "kind"];

export const filtersOf = value => Object.fromEntries(FILTERS.filter(key => typeof value?.[key] === "string" && value[key]).map(key => [key, value[key]]));
const sameFilters = (a, b) => JSON.stringify(filtersOf(a)) === JSON.stringify(filtersOf(b));

const refusal = (field, expected, next) => ({ saved: false, problems: [{ case: null, field, expected }], next });

export function createEvalSave() {
    const reads = [];
    return {
        // Each eval-pattern read in this chat: its period, its filters and every pattern id it returned (listed or detailed).
        read(input = {}, result = {}) {
            if (!result?.period?.from || !result?.period?.to) return;
            const ids = new Set([...(result.patterns ?? []), ...(result.details ?? [])].map(item => item?.id).filter(Boolean));
            reads.push({ from: result.period.from, to: result.period.to, filters: filtersOf(input), ids,
                followUpAsked: input.followUpAsked || input.qualityAsked });
        },
        // `own`: the user's current turn as WIRE reads write consent (the completion guard's own()); `confirmations`: this turn's
        // ask_user questions with their answers (the guard's confirmations()). The latest answer about saving decides, and a refusal in
        // the user's own words is never reversed by a choice.
        check({ cases, own = "", confirmations = [] } = {}) {
            const words = String(own ?? "");
            if (RELAY.test(words)) return { refusal: refusal("userAgreed", "a direct save request in this chat", "Stop. Say this request came from another session, no file was saved and the user must request the save here.") };
            const asked = words.replace(APPENDED, "").trim();
            const last = [].concat(confirmations ?? []).filter(aboutSaving).at(-1);
            const answer = String(last?.answer ?? "").trim().replace(/^User responded:\s*/i, "");
            if (DECLINED.test(asked) || DECLINED.test(answer))
                return { refusal: refusal("userAgreed", "the user declined or cancelled this save", "Stop. Reply only: I didn't save the eval cases file.") };
            if (!asked) return { refusal: refusal("userAgreed", "the user's own request or confirmation in this chat", "No file was saved. WIRE couldn't read the user's message. Ask with ask_user whether to save these cases.") };
            const said = SAVE.test(asked) && !QUESTION.test(asked);
            if (last ? !yesToSave(last) : !said)
                return { refusal: refusal("userAgreed", "a direct save request or confirmation this turn", "No file was saved. Ask with ask_user whether to save these eval cases to a file. Save only if the user confirms.") };
            const period = cases?.source?.period, cited = new Set((cases?.cases ?? []).flatMap(item => item?.evidence?.patternIds ?? []));
            const backing = reads.filter(read => read.from === period?.from && read.to === period?.to && cited.size && [...cited].every(id => read.ids.has(id)));
            const scopes = backing.reduce((all, read) => all.some(scope => sameFilters(scope, read.filters)) ? all : [...all, read.filters], []);
            const named = cases?.source?.filters ? filtersOf(cases.source.filters) : null;
            if (!scopes.length) return { refusal: refusal("source.period", "the period and pattern ids of a wire_eval_patterns read in this chat", "Nothing was saved: no eval-pattern read in this chat returned these pattern ids for this period. Read them with wire_eval_patterns first, then save the same cases.") };
            if (!named && scopes.length > 1) return { refusal: refusal("source.filters", `which read these cases came from: ${scopes.map(scope => JSON.stringify(scope)).join(" or ")}`, "Nothing was saved: these cases match more than one read in this chat (with different filters). Pass source.filters with the read they came from ({} for the unfiltered one) and save again.") };
            const scope = named ? scopes.find(entry => sameFilters(entry, named)) : scopes[0];
            if (!scope) return { refusal: refusal("source.filters", `one of the filters these cases were read with: ${scopes.map(scope => JSON.stringify(scope)).join(" or ")}`, "Nothing was saved: the filters named don't match a read these cases came from. Name the read's own filters, or none for the unfiltered read.") };
            const followUpAsked = backing.findLast(read => sameFilters(read.filters, scope)).followUpAsked;
            if ((followUpAsked || Object.keys(scope).length) && cases.cases.some(item => !item?.evidence?.patternIds?.length)) {
                return { refusal: refusal("evidence.patternIds", "a pattern from the filtered read for each case", "Nothing was saved: a request can contain calls outside the selected filters. Cite the matching patterns for each case.") };
            }
            return { scope: followUpAsked ? { ...scope, followUpAsked: true } : scope };
        },
    };
}
