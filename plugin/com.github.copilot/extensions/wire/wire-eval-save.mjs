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
const DECLINED = /\b(?:no|don'?t|do not|never|not|stop|cancel|without)\b[^.?!\n]{0,20}\b(?:save|keep|write|file)\b|^\s*no\b/i;
const QUESTION = /^\s*(?:why|where|what|how|when|which|did|does|do|is|was|were|has|have)\b/i;
const CHOSE_YES = /^User responded:\s*(?:yes|save)\b/i;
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
            reads.push({ from: result.period.from, to: result.period.to, filters: filtersOf(input), ids });
        },
        // `own`: the user's current turn as WIRE reads write consent (the completion guard's own()); `answers`: this turn's ask_user results.
        check({ cases, own = "", answers = [] } = {}) {
            const words = String(own ?? "");
            if (!words.trim()) return { refusal: refusal("userAgreed", "the user's own request or yes in this chat, which WIRE couldn't read", "Nothing was saved: WIRE couldn't read the user's own message in this chat, so it has no proof they asked for this file. Ask them with ask_user whether to save it.") };
            if (RELAY.test(words)) return { refusal: refusal("userAgreed", "the user's own yes, typed in this chat", "Nothing was saved: this message came from another session, not from the user in this chat. Say so in one line, and save only after the user's own yes here.") };
            const asked = words.replace(APPENDED, "").trim();
            const said = SAVE.test(asked) && !DECLINED.test(asked) && !QUESTION.test(asked);
            const chose = [].concat(answers ?? []).some(text => CHOSE_YES.test(String(text ?? "").trim()));
            if (!said && !chose) return { refusal: refusal("userAgreed", "the user's own request to save, or their yes to ask_user, in this turn", "Nothing was saved: the user hasn't asked for this file in this turn. Ask them with ask_user whether to save it, and save only on their yes.") };
            const period = cases?.source?.period, cited = new Set((cases?.cases ?? []).flatMap(item => item?.evidence?.patternIds ?? []));
            const backing = reads.filter(read => read.from === period?.from && read.to === period?.to && cited.size && [...cited].every(id => read.ids.has(id)));
            const scopes = backing.reduce((all, read) => all.some(scope => sameFilters(scope, read.filters)) ? all : [...all, read.filters], []);
            const named = cases?.source?.filters ? filtersOf(cases.source.filters) : null;
            if (!scopes.length) return { refusal: refusal("source.period", "the period and pattern ids of a wire_eval_patterns read in this chat", "Nothing was saved: no eval-pattern read in this chat returned these pattern ids for this period. Read them with wire_eval_patterns first, then save the same cases.") };
            if (named) {
                const match = scopes.find(scope => sameFilters(scope, named));
                return match ? { scope: match } : { refusal: refusal("source.filters", `one of the filters these cases were read with: ${scopes.map(scope => JSON.stringify(scope)).join(" or ")}`, "Nothing was saved: the filters named don't match a read these cases came from. Name the read's own filters, or none for the unfiltered read.") };
            }
            if (scopes.length > 1) return { refusal: refusal("source.filters", `which read these cases came from: ${scopes.map(scope => JSON.stringify(scope)).join(" or ")}`, "Nothing was saved: these cases match more than one read in this chat (with different filters). Pass source.filters with the read they came from ({} for the unfiltered one) and save again.") };
            return { scope: scopes[0] };
        },
    };
}
