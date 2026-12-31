// What the WIRE agent should say around a tool result, decided here rather than by the model, so every
// interpretation, alternative and next prompt is one WIRE can actually answer:
// - responseType: value, clarification, rejection (WIRE correctly can't do this) or error (something broke);
// - reading: how WIRE read the request, plus close alternatives (assume, expose, recover);
// - suggestions: one to three prompts the user can paste next, each answerable by a WIRE tool;
// - present: how to lay out the answer (Search matches under their categories, a failure diagnosis's four parts).
// Built only from the request and the result's visible data; never about hidden activity.
import { beforeMark, denial, entriesSaid, errorIn, HIDDEN_NOTE, inQuotes, ONE_ID, oneAnswer, onOneLine, plain, quoted, settled, stillSays, summaryOf, together, unlinked, unsaid } from "./wire-entry-errors.mjs";
import { failureResult } from "./wire-tool-error.mjs";
import { issueAnswer, noIssue } from "./wire-issue.mjs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const SURFACES = { app: "Copilot app", "cli-windows": "Copilot CLI on Windows", "cli-wsl": "Copilot CLI in WSL" };
export const requestedDays = words => Array.from(String(words ?? "").matchAll(/\b(?:last|past|previous)\s+(\d+)\s+days?\b/gi), match => Number(match[1]));
const DECK_SCOPE = "A WIRE findings deck covers every service, so a filtered deck isn't available.";
// A day as an answer names it ("Dec 9"), with its year when the answer needs it ("Dec 9, 2025").
export const dayLabel = (day, year = false) => DAY.test(day ?? "")
    ? `${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${day}T00:00:00Z`))}${year ? `, ${day.slice(0, 4)}` : ""}` : null;
// A period of a year or more repeats month-days ("Dec 9 to Dec 9"), so every day an answer names in it carries its year.
export const yearLong = (from, to) => {
    if (!DAY.test(from ?? "") || !DAY.test(to ?? "")) return false;
    const [y, m, d] = from.split("-").map(Number);
    return new Date(Date.UTC(y + 1, m - 1, d - 1)).toISOString().slice(0, 10) <= to;
};
// Both ends of a span, each with its year when the ends fall in different years, and the year once at the end for a year-long
// span or when `year` asks for it ("Dec 9, 2025 to Dec 9, 2026", "Jan 1 to Dec 31, 2026", "Nov 9 to Nov 23, 2026").
export function spanEnds(from, to, year = false) {
    const apart = from.slice(0, 4) !== to.slice(0, 4);
    return [dayLabel(from, apart), dayLabel(to, year || apart || yearLong(from, to))];
}
export const periodLabel = (from, to, year = false) => from === to ? dayLabel(from, year) : spanEnds(from, to, year).join(" to ");
const label = day => dayLabel(day);
const shift = (day, delta) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + delta); return date.toISOString().slice(0, 10); };
const span = period => period?.from && period?.to ? Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1 : null;
const range = (period, year = false) => period?.from && period?.to ? periodLabel(period.from, period.to, year) : "all recorded activity";
// Read the unfiltered buckets: a quiet open day has no rate point, and
// breakdowns by tool or service have no date axis at all.
const chartRange = (result, year = false) => {
    const end = (result.buckets ?? result.timeSeries?.points)?.at(-1);
    return range(result.period, year) + (result.openDay || end?.label?.endsWith("(so far)") ? " (so far)" : "");
};
// Periods named side by side (a comparison, a period's halves) all carry their years when any two fall in different years,
// so no side reads "Jan 1 to Dec 9" against "Jan 1 to Dec 31, 2025".
const sideRange = (...periods) => {
    const years = new Set(periods.flatMap(period => [period?.from, period?.to]).filter(day => DAY.test(day ?? "")).map(day => day.slice(0, 4))).size > 1;
    return period => period?.from && period?.to ? periodLabel(period.from, period.to, years) : "all recorded activity";
};
const comparisonDates = (a, b) => {
    const dates = sideRange(a.period ?? a, b.period ?? b);
    return side => dates(side.period ?? side) + (side.openDay ? " (so far)" : "");
};
// A day inside a period, named with its year when the period is a year or longer.
const inside = (day, period) => dayLabel(day, yearLong(period?.from, period?.to));
const dayOf = (iso, timeZone) => iso && timeZone ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : null;
// "on Dec 3" for one day, "from Dec 1 to Dec 3" otherwise, so no prompt reads "from Dec 3 to Dec 3".
const when = (from, to) => from === to ? `on ${label(from)}` : `from ${periodLabel(from, to)}`;
// A prompt with a value it didn't have ("on undefined", "on null") is never offered.
const MISSING = /\b(undefined|null|NaN)\b/;
const take = list => list.filter(prompt => prompt && !MISSING.test(prompt)).slice(0, 3);
// The dates a WIRE view opens, read from its own link ("Dec 4 to Dec 10", or both sides of a comparison), so a link's words never name
// another period.
export function viewDates(url, year = false) {
    try {
        const query = new URL(url).searchParams, ends = (from, to) => DAY.test(query.get(from) ?? "") && DAY.test(query.get(to) ?? "") ? [query.get(from), query.get(to)] : null;
        const [a, b, one] = [ends("aFrom", "aTo"), ends("bFrom", "bTo"), ends("from", "to")];
        if (a && b) { const named = sideRange({ from: a[0], to: a[1] }, { from: b[0], to: b[1] }); return `${named({ from: a[0], to: a[1] })} against ${named({ from: b[0], to: b[1] })}`; }
        return one ? periodLabel(one[0], one[1], year) : null;
    } catch { return null; }
}
// A link to every failed call in a view, its words naming the view's dates.
const allFailedLink = (url, what = "All failed calls") => `[${what}${viewDates(url) ? ` from ${viewDates(url)}` : ""} in WIRE](${url})`;

// Why a failed call has no message text, in WIRE's words for it. A message WIRE didn't keep still existed, so "no message
// recorded" is said only when the source supplied none (or an older WIRE doesn't say).
const NOT_KEPT = { "text-excluded": "the error text wasn't saved", "sensitive-excluded": "the error text was excluded for privacy",
    "size-excluded": "the error text exceeded the saving limit", "unsupported-format": "WIRE couldn't read the error text", unqualified: "the error text isn't available" };
export const missingText = status => NOT_KEPT[status] ?? "no message recorded";
// A failed call's kept words and WIRE's advice travel beside its other fields and never reach the agent as data: it gets them
// only as finished text. `MORE`: calls in the group kept other words too.
export const WORDS = Symbol("the words a failed call kept, each with its owner"), ADVICE = Symbol("what asking again could do"), MORE = Symbol("words only some calls kept"), SILENT = Symbol("no error message came with these calls, and WIRE left none out"), ENDING = Symbol("how the one request asked about ended"), UNCOUNTED = Symbol("bytes of WIRE's sentences that aren't counted against an answer's room for failures"), ALL_PAGES = Symbol("the shares by tool, and every failure group, over every page of a list"), SAID_FIRST = Symbol("what a failure's line would say about its whole request, already said with the request's first failure"), REASON_CODES = Symbol("the code or status WIRE's reason names for a failed call, whoever recorded it"), RECORDED = Symbol("a failure's own codes, status and request IDs, for the closing");
const OWNERS = { call: "the call", detail: "a detail of its error", result: "its result", "result-detail": "a detail of its result's error" };
const callWords = item => (item?.[WORDS] ?? []).filter(word => !word.entry);
/** The words every one of these calls kept. A group never shows one call's words as all of theirs. */
export function groupWords(calls) {
    const lists = calls.map(call => callWords(call?.failure).map(word => JSON.stringify(word)));
    const shared = (lists[0] ?? []).filter(word => lists.every(list => list.includes(word)));
    // What their returned entries add: the errors they kept, and that some were left out, for a line that doesn't list the entries.
    const quote = entriesSaid(calls), gaps = [...new Set(calls.flatMap(call => call?.failure?.[WORDS] ?? []).filter(word => word.entry && word.gap).map(word => word.gap))];
    const entries = (quote || gaps.length) && { entry: true, quote, gaps: gaps.map(gap => missingText(gap).replace("the error text", "a returned entry's error text")) };
    const silent = calls.length > 0 && calls.every(({ failure } = {}) => failure && !failure.message && !NOT_KEPT[failure.messageStatus] && !(failure[WORDS] ?? []).some(word => word.text || word.gap));
    return { ...(silent && { [SILENT]: true }), ...((shared.length || entries) && { [WORDS]: [...shared.map(word => JSON.parse(word)), ...(entries ? [entries] : [])] }), ...(lists.some(list => list.length > shared.length) && { [MORE]: true }) };
}
/** One advice for these calls, safe for every one of them whichever comes first. Without WIRE's decision, or without every call (`all`),
 * asking again might repeat something. */
export function groupAdvice(calls, all = true) {
    const [first] = calls, every = read => all && calls.length > 0 && calls.every(read);
    return { repeat: every(call => call?.[ADVICE]?.repeat === "lookup") ? "lookup" : "check",
        subject: every(call => call?.[ADVICE]?.subject === first?.[ADVICE]?.subject) ? first[ADVICE]?.subject ?? "call" : "call",
        ...(calls.some(call => call?.[ADVICE]?.support) && { support: true }), several: !all || calls.length > 1,
        entry: every(call => call?.failureBasis === "returned-entry") };
}
// Why there's nothing to quote from the call itself, when its details or result have words.
const noOwnMessage = item => { const gap = callWords(item).find(word => word.gap && word.owner === "call")?.gap;
    return gap ? missingText(gap).replace("the error text", "the call's own error text") : "the call has no message of its own"; };
// A word's code and status, unless the call's own or this text already gives them.
const factsOf = (word, item, text = "") => [word.code && !text.includes(word.code) && !item.codes?.includes(word.code) && `code ${word.code}`,
    word.status !== null && word.status !== item.httpStatus && !text.includes(String(word.status)) && `HTTP ${word.status}`].filter(Boolean);
/** What a failure recorded, in the service's own words: quoted, each with its owner. Null when WIRE has none, whatever its summary says.
 */
export function saidOf(item, { quote = inQuotes, hidden = "" } = {}) {
    const words = callWords(item), text = words.find(word => word.owner === "call" && word.text)?.text ?? item?.message;
    const own = text ? words.find(word => word.text === text && word.owner === "call") ?? { text, redacted: item.messageStatus === "redacted" } : null, seen = new Set(own && [text]);
    const notes = word => (word.redacted ? hidden : "") + (word.partial ? " (WIRE doesn't have the rest of this error)" : "");
    const others = words.filter(word => word.owner !== "call" && (!word.text || !seen.has(word.text) && seen.add(word.text))).flatMap(word => {
        if (word.gap) return [gapOf(word)];
        const facts = factsOf(word, item, word.text ?? "").join(", ");
        return word.text ? [`${OWNERS[word.owner]} says ${quote(word.text)}${facts && ` (${facts})`}${notes(word)}`] : facts ? [`${OWNERS[word.owner]} has ${facts}`] : [];
    });
    if (!own && !words.some(word => word.text)) return null;
    return [own ? quote(text) + notes(own) : noOwnMessage(item), ...others, item[MORE] && "some of these calls kept more detail in WIRE"].filter(Boolean).join("; ");
}
const gapOf = word => missingText(word.gap).replace("the error text", `${OWNERS[word.owner]}'s error text`);
/** Whose error text WIRE left out, and why, at every level but the returned entries. */
export const leftOutOf = item => callWords(item).filter(word => word.gap).map(gapOf);
/** What a failure's returned entries add: the errors they kept (`quote`), for a line that doesn't list the entries, and any text left out (`gaps`). */
export const entriesOf = item => (item?.[WORDS] ?? []).find(word => word.entry === true) ?? { quote: null, gaps: [] };
// The same, or WIRE's own words for a failure without any, never in quotes, and any error text WIRE left out that they don't mention.
const says = item => { const said = saidOf(item), text = said ?? item.recorded ?? "no message recorded";
    const gaps = [...(said || /marked sensitive|excluded for privacy|saving limit|couldn['’]t read|didn['’]t keep/.test(text) ? [] : callWords(item).filter(word => word.gap && word.owner !== "call").map(gapOf)), ...entriesOf(item).gaps];
    return !gaps.length ? text : /\.$/.test(text) ? `${text} ${sentenceCase(gaps.join("; "))}.` : [text, ...gaps].join("; "); };
// A code or status without any words of the call's own: said in its line, so WIRE's name for the failure never passes for them.
const wordless = item => item[SILENT] && !saidOf(item) && !/no message/i.test(says(item));
const wordsText = item => { const texts = callWords(item).map(word => word.text).filter(Boolean); return texts.length ? texts : item.message ? [item.message] : []; };
// "Recorded: " before what was recorded, unless WIRE's own summary already starts that way.
const labelled = (label, text) => /^Recorded /.test(text) ? text : `${label}: ${text}`;
// WIRE's kind for a failure, said to be WIRE's own name for it, without the status the call recorded: that isn't WIRE's.
const kindName = kind => kind.replace(/ \(HTTP \d{3}\)$/, "");
export const labelOf = kind => /^Error /.test(kind) ? `WIRE: ${kind}` : `WIRE calls this ${kindName(kind)}`;
// One failure's kind, its recorded error and Copilot's own record of it, each with its owner, for every line that says them. Copilot's sentence
// comes last, so a status never reads as Copilot's. The call's own quoted words come right after WIRE's name for them.
const ownWords = (item, text) => !item[ADVICE]?.entry && /^(?:(?:code [^\s",;]+|HTTP \d{3}), )*"/.test(text);
// `added` is told the line with WIRE's kind in it, and what the line says without it, as it's written.
const owned = (item, text, after, label = "Recorded", added = () => {}) => {
    const { kindTitle: kind, copilotFailure: copilot } = item, plainly = labelled(label, text) + after, quotes = kind && label === "Recorded" && ownWords(item, text);
    const said = quotes ? [`WIRE: ${kindName(kind)}; error ${text}${after}`] : [kind && labelOf(kind), plainly].filter(Boolean);
    if (kind) added(said.join(" · "), plainly);
    return [...said, copilot].filter(Boolean).join(" · "); };
// The whole facts WIRE's own words give ("Recorded error code X; HTTP 503; a returned entry with Y, HTTP 404."): the call's own, and any owner's.
// A stored code holds no space, comma or semicolon. The service's words never come here: a quote gives no code or status, however it reads.
const factsIn = text => { const parts = String(text ?? "").replace(/^Recorded /, "").split(/\.(?: |$)/)[0].split("; "), others = parts.findIndex(part => /^(?:a|its) .* with /.test(part));
    const read = list => new Set(list.flatMap(part => part.replace(/^(?:a|its) .*? with /, "").split(", ")).map(fact => fact.replace(/^(?:error )?code /, "")));
    return { own: read(others < 0 ? parts : parts.slice(0, others)), any: read(parts) }; };
// The recorded codes (never Copilot's generic "failure" marker) and HTTP status, before a quoted message whatever it says ("code Busy, HTTP 503, "),
// and before WIRE's own words only when those don't give them. `added` is told what a message with the same letters or digits once kept out.
const codesBefore = (item, recorded, { quoted: quotes = Boolean(saidOf(item)), added = () => {} } = {}) => { const text = String(recorded ?? ""), given = quotes ? null : factsIn(text);
    const own = [...(item.codes ?? []).filter(code => code !== "failure").map(code => [`code ${code}`, String(code)]), ...(item.httpStatus ? [[`HTTP ${item.httpStatus}`, `HTTP ${item.httpStatus}`, String(item.httpStatus)]] : [])].filter(([, fact]) => !given?.own.has(fact));
    // A status only a returned entry recorded is said as that, never as the call's own, and never beside the call's words as if the entry said them.
    const returned = (item.returnedStatuses ?? []).filter(status => status !== item.httpStatus).map(status => [`a returned entry with HTTP ${status}`, `HTTP ${status}`]).filter(([, fact]) => !given?.any.has(fact));
    const write = keep => { const [mine, entries] = [own, returned].map(list => list.filter(keep).map(([said]) => said));
        return mine.length || entries.length ? `${[...mine, ...entries].join(", ")}${!entries.length ? ", " : text.startsWith('"') ? "; the call says " : "; "}` : ""; };
    const said = write(() => true);
    added(said, write(([, fact, letters = fact]) => !text.includes(letters)));
    return said; };
// What a failure's own line gives, by field, for the breakdown above it. A status or MCP error WIRE only read from a message is the message's.
// A detail's or result's code or status counts as given too, unless its words have it only inside a longer one: its line then leaves it out.
const eachCode = code => String(code).split(" · ");
const onlyInside = (text, value) => String(text ?? "").includes(value) && !String(text).match(/[\w-]+(?:\.[\w-]+)*/g)?.includes(value);
const givenIn = group => { const item = { ...group, message: group.message ?? (group.messageRecorded ? group.recorded : null), recorded: group.recorded ?? group.summary }, read = pattern => pattern.exec(wordsText(item).join("\n"))?.[1];
    return new Set([...(item.codes ?? []).map(String), `HTTP ${item.httpStatus ?? read(/\b(?:HTTP|status)\s+([1-5]\d\d)\b/i)}`, `MCP error ${read(/\bMCP error (-?\d+)\b/i)}`, ...(item.returnedStatuses ?? []).map(status => `HTTP ${status}`),
        ...(saidOf(item) ? callWords(item).filter(word => word.owner !== "call").flatMap(word => [!onlyInside(word.text, String(word.code)) && word.code, !onlyInside(word.text, String(word.status)) && `HTTP ${word.status}`]) : factsIn(item.recorded).any)]); };
// A failed call for Work IQ support, on one line: what it asked for, then its own code, status and error, or else its returned entries',
// each with that entry's status and code. With no text, WIRE's note says why, when it knows; a privacy or size note stays beside an entry's.
export const returnedFacts = Symbol("what each returned entry of a failed call recorded about its error");
export function supportError({ operation, httpStatus, failure, [returnedFacts]: entries = [] }) {
    const { messageStatus: status, message, codes = [] } = failure ?? {}, at = httpStatus == null ? "" : `HTTP ${httpStatus}`;
    const own = saidOf({ message: message?.toLowerCase() === "failure" ? null : message, messageStatus: status, codes, httpStatus, [WORDS]: failure?.[WORDS] }, { quote: text => quoted(onOneLine(text)), hidden: HIDDEN_NOTE }), said = entries.filter(entry => entry.text), shown = said.length ? said : entries;
    const note = !said.length ? NOT_KEPT[status] : /^(?:sensitive|size|unsupported)/.test(status) && NOT_KEPT[status].replace("the error text", "the call's own error text");
    return [operation, ...codes.filter(code => code !== "failure"), ...(own ? [`error${at && ` (${at})`}: ${own}`] : [at, note, ...shown.slice(0, ENTRY_CAP).map(({ text, from, notes }) => text
        ? `the returned entry's error${from && ` (${from})`}: ${quoted(text)}` : `a returned entry${from && ` with ${from}`}${notes.size ? ` (${[...notes].map(missingText).join("; ")})` : ""}`),
        shown.length > ENTRY_CAP && `and ${shown.length - ENTRY_CAP} more`])].filter(Boolean).join("; ");
}
// The same, as a sentence for a note next to WIRE's summary of the call; nothing when the source supplied no text.
export const notKeptNote = phrase => phrase && plain(phrase) !== "no message recorded" ? `${phrase[0].toUpperCase()}${phrase.slice(1)}.` : null;
// The same failure with its missing text said to be whose it was: the call's, or its result's when only that was left out. Calls that
// differ in this keep the plain words.
const ownedGap = item => { const gaps = callWords(item).filter(word => word.gap), gap = gaps.find(word => word.owner === "call") ?? gaps[0];
    const whose = gap && gap.owner !== "call" ? `${OWNERS[gap.owner]}'s` : gap || !item[MORE] ? "the call's own" : "the";
    return item.message || !item.noMessage ? item : { ...item, noMessage: item.noMessage.replace("the error text", `${whose} error text`) }; };
// What follows a failure's recorded words: each error text left out that they don't mention, then what its returned entries' errors say.
const leftOutThenQuoted = item => { const text = says(item), { quote } = entriesOf(item);
    const notes = [!item.message && item.noMessage, ...callWords(item).filter(word => word.gap && word.owner !== "call").map(gapOf)].filter((note, i, all) => note && all.indexOf(note) === i && !text.toLowerCase().includes(note.toLowerCase()));
    return [...notes.map(notKeptNote), quote && text === plain(text) && `${sentenceCase(quote)}${/[.!?]"$/.test(quote) ? "" : "."}`].filter(Boolean).join(" "); };
// The note that gives a failure group's returned errors when its summary doesn't.
export const entryNote = Symbol("the note that gives its returned entries' errors"), asBefore = Symbol("no room for that note");
export const entryNoteOf = (group, members) => { const { message, summary, noMessage, [asBefore]: full } = ownedGap(group), text = !full && !message && summary && plain(summary) === summary && errorIn(noMessage, members); return text ? `${sentenceCase(text)}.` : null; };
// What one call's returned entries recorded, each with its own status: an entry's 404 or message is that entry's, never the
// call's, and a kept entry message isn't denied by the call's own missing text.
const ENTRY_CAP = 4;
// An entry's own message, then what its details say, quoted; why there's no text when it kept none.
const entryWords = diagnostic => [diagnostic?.message && inQuotes(diagnostic.message), ...(diagnostic?.details ?? []).filter(detail => detail.message).map(detail => `a detail of it says ${inQuotes(detail.message)}`)].filter(Boolean);
const entrySays = diagnostic => { const words = entryWords(diagnostic); return !words.length ? NOT_KEPT[diagnostic?.status] : words.join("; ")
    + (diagnostic.status === "redacted" ? HIDDEN_NOTE : NOT_KEPT[diagnostic.status] ? " (WIRE doesn't have the rest of this error)" : ""); };
export function returnedEntries(call, single = false) {
    const entries = Array.isArray(call?.returnedEntries) ? call.returnedEntries.filter(Boolean) : [];
    if (!entries.length) return null;
    const one = entry => {
        const diagnostic = entry.diagnostic, code = entry.errorCode ?? diagnostic?.code;
        return [entry.httpStatus == null ? "no HTTP status recorded" : `HTTP ${entry.httpStatus}`, code && `code ${code}`,
            Number.isInteger(diagnostic?.httpStatus) && diagnostic.httpStatus !== entry.httpStatus && `its message says HTTP ${diagnostic.httpStatus}`,
            entrySays(diagnostic)].filter(Boolean).join(", ");
    };
    const listed = entries.slice(0, ENTRY_CAP).map(one), more = entries.length - listed.length;
    // A separate entry line replaces the short status summary. Keep codes and statuses, but no more messages, past the cap.
    const rest = single && more ? [...new Set(entries.slice(ENTRY_CAP).map(({ httpStatus, errorCode, diagnostic }) =>
        one({ httpStatus, errorCode: errorCode ?? diagnostic?.code })))] : [];
    const tail = more ? `; and ${more} more${rest.length ? ` (${rest.join("; ")})` : ""}` : "";
    const text = `It returned ${entries.length === 1 ? "1 entry, with its own status" : `${entries.length} entries, each with its own status`}, not the call's: ${listed.join("; ")}${tail}`;
    return { text: single && /[.!?]"$/.test(text) ? text : `${text}.`,
        messageKept: entries.some(entry => entryWords(entry.diagnostic).length) };
}

// "The last N days" can also mean the previous calendar week or month; offer it when the request was a rolling 7 or 30 days.
function calendarWeek(input, period, ask) {
    if (input.periodNamed || input.unnamedPeriod) return null;
    if (!input.from && !input.to && input.days === 30 && period?.to) {
        const first = `${period.to.slice(0, 8)}01`, last = shift(first, -1), start = `${last.slice(0, 8)}01`;
        return { reading: `the calendar month ${range({ from: start, to: last })}`, prompt: ask({ from: start, to: last }) };
    }
    if (input.from || input.to || (input.days ?? 7) !== 7 || !period?.to) return null;
    const weekday = new Date(`${period.to}T00:00:00Z`).getUTCDay();
    const sunday = shift(period.to, -(weekday === 0 ? 7 : weekday)), monday = shift(sunday, -6);
    return { reading: `the previous calendar week ${range({ from: monday, to: sunday })}`, prompt: ask({ from: monday, to: sunday }) };
}
// Calls by result per bucket, as each bucket's calls and successes (buckets with no calls left out): the success rate over time.
// A trend split per series has a chart row per series and bucket, so its bucket follows the period's length: days up to a month,
// weeks up to half a year, then months. A finer bucket than the period allows is read at the finest that fits, and says so.
const SPLIT_BUCKETS = [["day", 31], ["week", 26], ["month", Infinity]];
const periodDays = period => Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1;
export const splitBuckets = period => SPLIT_BUCKETS.filter(([unit, most]) => Math.ceil(periodDays(period) / { day: 1, week: 7, month: 30 }[unit]) <= most).map(([unit]) => unit);
export function splitBucket(period, asked, { splitBy, countsAsked } = {}) {
    // An explicitly requested outcome rate is one point per active week, not a grid of series.
    if (asked === "week" && splitBy === "outcome" && !countsAsked && periodDays(period) <= 366) return asked;
    const allowed = splitBuckets(period);
    return allowed.includes(asked) ? asked : allowed[0];
}
const bucketName = unit => ({ week: "Week", month: "Month" })[unit] ?? "Day";
// A stacked chart's rows without the zeros between bars: every bucket keeps one row, so the timeline stays whole.
const stackedRows = rows => {
    const busy = new Set(rows.filter(row => row.n).map(row => row.k)), kept = new Set();
    return rows.filter(row => row.n || !busy.has(row.k) && !kept.has(row.k) && kept.add(row.k));
};
const bucketRates = result => result.splitBy !== "outcome" || !result.series?.length ? [] : (result.buckets ?? []).map(bucket => {
    const points = result.series.flatMap(series => series.points.filter(point => point.bucket === bucket.from));
    return { label: bucket.label, calls: points.reduce((s, p) => s + (p.calls ?? 0), 0), succeeded: points.reduce((s, p) => s + (p.succeeded ?? 0), 0), failed: points.reduce((s, p) => s + (p.failed ?? 0), 0) };
}).filter(day => day.calls);
function singleBucketTitle(input, result, day) {
    const when = `on ${day.label}, the only ${result.bucket} with calls`;
    const total = `${day.calls} Work IQ tool call${day.calls === 1 ? "" : "s"}`;
    if (input.countsAsked && !input.failedAsked) return `${total} ${when}`;
    const count = input.failedAsked ? day.failed : day.succeeded;
    return `${pct(count, day.calls)}% (${count} of ${input.countsAsked ? total : day.calls}) ${input.failedAsked ? "failed" : "succeeded"} ${when}`;
}
function compareDailyOutcomes(days, busiest) {
    // Compare the fractions before rounding, including ties with different call volumes.
    const minimum = days.reduce((low, day) => day.succeeded * low.calls < low.succeeded * day.calls ? day : low);
    const lowest = days.filter(day => day.succeeded * minimum.calls === minimum.succeeded * day.calls);
    const both = busiest.filter(day => lowest.includes(day));
    const title = !both.length ? "No day had both the most calls and the lowest success rate"
        : both.length > 1 ? "Multiple days tied for both the most calls and the lowest success rate"
        : `${both[0].label} ${busiest.length > 1 ? "tied for" : "had"} the most calls and ${lowest.length > 1 ? "tied for " : busiest.length > 1 ? "had " : ""}the lowest success rate`;
    const roles = new Map(days.map(day => [day.label, [
        busiest.includes(day) && `most calls${busiest.length > 1 ? " (tie)" : ""}`,
        lowest.includes(day) && `lowest success rate${lowest.length > 1 ? " (tie)" : ""}`,
    ].filter(Boolean).join(" and ")]));
    return { title, roles };
}
// Dates that are a calendar week or month get its name too, so "this month" or "last week" isn't given only as dates. A period the
// user named exactly (`named`: "in November", "the last 30 days") gets no other reading.
const calendarName = (period, named = false) => {
    if (!DAY.test(period?.from ?? "") || !DAY.test(period?.to ?? "")) return "";
    const today = dayOf(new Date().toISOString(), period.timeZone ?? "UTC"), weekday = day => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    const monthEnd = day => shift(`${shift(`${day.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
    const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long" }).format(new Date(`${period.from}T00:00:00Z`));
    // A period running to today says so: today isn't over, and a week so far that began six days ago is also the last 7 days.
    if (period.to === today && period.from !== period.to) return period.from === shift(today, -weekday(today))
        ? ` (this week so far${period.from === shift(today, -6) ? ", the same days as the last 7 days" : ""}; today isn't over yet)` : period.from === `${today.slice(0, 8)}01` ? ` (${month} so far; today isn't over yet)` : "";
    if (weekday(period.from) === 0 && period.to === shift(period.from, 6) && period.to < today && shift(period.to, 7) >= today) return named ? " (last calendar week)" : ` (last calendar week; the other reading is the last 7 days, ${range({ from: shift(today, -6), to: today })})`;
    if (period.from.endsWith("-01") && period.to === monthEnd(period.from) && shift(period.to, 1) === `${today.slice(0, 8)}01`) return named ? ` (${month})` : ` (last calendar month, ${month}; the other reading is the last 30 days, ${range({ from: shift(today, -29), to: today })})`;
    if (period.from.endsWith("-01") && period.to === monthEnd(period.from)) return ` (${month})`;
    return "";
};
// None confirmed isn't none: what WIRE confirmed in the short window, then the calls there it can't answer for.
function unconfirmed(result, w) {
    const calls = zeroOf(inWindow(result, w)).replace(/^no /, ""), read = unreadLimit(w, "WIRE"), file = w.unit !== "failed Work IQ tool calls", { count, of } = w.unknown;
    const kind = `${w.visible ? "visible " : ""}${/\bmatching\b/.test(calls) ? "matching " : ""}call`, seen = w.unreadChats ? " it read" : "";
    const which = of === 1 ? `the only ${kind}${seen}` : `${count} of the ${of} ${kind}s${seen}`;
    const unknown = of > 1 && count === of ? `for ${of === 2 ? "either" : "any"} of the ${of} ${kind}s${seen} whether ${file ? "its result was saved" : "it failed"}`
        : !file ? `whether ${which} failed` : count === 1 ? `whether the result for ${which} was saved` : `whether results for ${which} were saved`;
    return `WIRE confirmed zero ${file ? `${calls} with results saved to a file` : `failures among ${calls}`}${read}; it can't tell ${unknown}`;
}
// A rolling period names the calendar one as its other reading, in the same line.
const rolling = (input, period, result = null) => {
    if (result?.widened) { const w = result.widened, days = span(w.period), short = `the last ${days === 1 ? "day" : `${days ?? 7} days`}, ${range(w.period)},`; return ` (${w.unknown ? `in ${short} ${unconfirmed(result, w)}` : `${short} had ${w.calls ? `only ${w.calls} ${w.calls === 1 ? singular(w.unit) : w.unit}` : `${zeroOf(inWindow(result, w), w.unit)}${unreadLimit(w, "WIRE")}`}`}, so this reads the last 30 days)`; }
    if (input.from || input.to) return calendarName(period, input.periodNamed);
    const other = calendarWeek(input, period, () => "");
    return ` ("last ${input.days ?? 7} days" counts today as one of them${other ? `; the other reading is ${other.reading}` : ""})`;
};
// Readings the model chose itself (for example turning "last week" into dates) are invisible to WIRE, so the rule travels with every reading.
const READING = "Required: the opening line gives the requested finding and this reading together. If you chose between readings of the user's words without asking (\"last week\" as the last 7 days or the previous calendar week; "
    + "\"errors\" as failed calls or interactions with a problem), that reading line names your choice, and one plain sentence names the other reading(s), not only as follow-up prompts. "
    + "End with `nextBlock` as written and no sentence of your own about it; any prompt you add is one WIRE can answer: never again a question WIRE can't (a cost becomes token totals).";
// When WIRE answered the other reading itself (partsReading), its lead is the reading line: one line of the agent's own on top would say it twice.
// Keep gaps with the requested measure, not the default service ranking or a different measure's coverage.
const DIMENSION_LINE = { endings: /How they ended/, endedBy: /Who ended/, changes: /trimmed|switched/, agents: /^- Agents/ };
const amount = share => share?.of && Number.isSafeInteger(share.count) ? `${pct(share.count, share.of)}% (${share.count} of ${share.of})` : "unknown";
function dimensionFinding({ dimension, afterAsked }, { fetchPatterns, runFacts }, { chart = false } = {}) {
    if (dimension === "fetch" && afterAsked) {
        const large = fetchPatterns?.afterLargeResult?.calls, trim = fetchPatterns?.afterHistoryTrim;
        if (!large?.of || large.of !== trim?.calls?.of || !large.text || !trim.calls.text) return null;
        const gap = (trim.trimsPartial?.count ? `, with partial trim records for ${amount(trim.trimsPartial)}` : "")
            + (trim.trimsKept?.count < large.of ? `; trim history kept for ${amount(trim.trimsKept)}` : "")
            + (trim.timingUnknown?.count ? `; for ${amount(trim.timingUnknown)} WIRE can't tell whether a trim came between the calls, because the earlier call's completion time wasn't recorded` : "");
        const unclear = fetchPatterns.afterLargeResult.unclear;
        const pages = unclear && large.count ? ` (${pct(unclear, large.count)}% (${unclear} of ${large.count}) unclear whether next pages)` : "";
        return `Excluding known next pages, ${amount(large)} repeats followed a result too large for chat and saved to a file${pages}; ${amount(trim.calls)} followed a recorded history trim${gap}.`;
    }
    if (dimension === "changes" && runFacts?.trimmed && runFacts.modelSwitched?.of) {
        const { trimmed, modelSwitched, readWhole, notKept } = runFacts;
        const partial = readWhole?.of - readWhole?.count;
        const unresolved = readWhole?.count - trimmed.of;
        const finding = `History trimmed where the outcome was known: ${amount(trimmed)}; models switched in requests read whole: ${amount(modelSwitched)}`;
        if (chart) return finding;
        return finding + (unresolved > 0 ? `; ${unresolved} had an unresolved summary outcome` : "")
            + (partial > 0 ? `, while ${partial} more ${partial === 1 ? "wasn't" : "weren't"} read whole` : "")
            + (notKept?.count ? `; ${notKept.count} had no saved history` : "") + ".";
    }
    return null;
}
function dimensionLines({ dimension, afterAsked }, result) {
    if (dimension === "fetch") {
        if (!result.fetchLines) return null;
        if (afterAsked && result.fetchPatterns?.afterLargeResult?.calls?.of) {
            const unclear = result.fetchPatterns.repeats?.unclear;
            const gap = unclear?.count && unclear.of ? `For ${pct(unclear.count, unclear.of)}% (${unclear.count} of ${unclear.of}) of all repeats, WIRE can't tell whether the call requested the next page. ` : "";
            return `${gap}These events can overlap. WIRE shows the order, not the reason.`;
        }
        const own = result.fetchLines.split("\n").filter(line => line !== `- ${result.fetchPatterns?.meaning}` && !line.startsWith("- After "));
        // Whether calls were repeats answers the question; what the page information could show qualifies it.
        const repeats = own.find(line => line.startsWith("- Calls repeating an operation"));
        return repeats ? [repeats.replace(/[^.]$/, "$&."), ...own.filter(line => line !== repeats)].join("\n") : own.join("\n");
    }
    const lines = String(result.runFactLines ?? "").split("\n").filter(Boolean), want = DIMENSION_LINE[dimension];
    const own = want ? lines.filter(line => want.test(line)) : [];
    if (!own.length) return null;
    if (dimension === "endings" && result.runFacts?.kept?.count) {
        const of = result.runFacts.kept.count;
        own[0] = own[0].replace(/, of those [\d,]+:/, ":").replace(/% \(([\d,]+)\)/g, `% ($1 of ${of})`);
    }
    if (dimension === "agents") {
        const agents = result.runFacts?.agents;
        if (agents?.calls && agents.kept?.count === agents.calls && agents.byAgent?.length === 1 && agents.byAgent[0].label === "Main agent")
            return `The main agent made every recorded call: 100% (${agents.calls} of ${agents.calls}). None came from a sub-agent.`;
    }
    if (!/[.!?]$/.test(own[0])) own[0] += ".";
    if (dimension !== "agents" && result.runFacts?.notKept?.count) own.push(`- Run history wasn't kept for ${result.runFacts.notKept.text} of ${result.runFacts.interactions} requests.`);
    if (dimension === "endings" && own.some(line => /no end recorded/i.test(line))) own.push("- A missing ending doesn't tell us whether the request finished or stopped.");
    return own.join("\n");
}
const EMPTY_READING = "Required: answerBlock opens with what WIRE found for the period, then its reading line: write them as written, in that order, and no reading line of your own.";
const READING_ONCE = "Required: answerBlock opens with the finding and reading together, already naming any other reading: use that line once. ";
const READY_READING = READING_ONCE
    + "If you chose a reading of words it doesn't name (\"lately\" as the last 7 days), add that choice to the end of the reading line, never as a line of its own.";
// A period comparison's line names its own measure, so the reply adds no meaning of "better".
const PERIODS_READING = READING_ONCE + "If you chose dates, a layer or a scope the line doesn't name, append that choice to the reading line, never as a separate line.";
// Attach the scope to the first finding, not below an entire list. Leave chart fences on their own lines.
export function findingFirst(block, reading) {
    if (typeof block !== "string" || !reading || !block.startsWith(`${reading}\n\n`)) return block;
    const rest = block.slice(reading.length + 2);
    if (!rest.trim() || rest.startsWith("```")) return block;
    return rest.replace(/^[^\n]+/, first => first.endsWith(":") ? `${reading} ${first}` : `${first.replace(/^- /, "")} ${reading}`);
}
const WEEK_READING = "Required: `partsReading` (or, without it, `reading.interpretation`) is this answer's reading line, already naming both readings: write it once, as written, first, and no other line about how you read the question. "
    + "The period asked had almost no calls, so the answer is the last 7 days WIRE gives here, in this same reply: never stop at the near-empty period, and never look up collection status for it. "
    + "End with `nextBlock` as written and no sentence of your own about it.";
const DIAGNOSIS = "Required, when explaining why something failed: what WIRE recorded (tool, when, the error word for word); what it means, starting from WIRE's kind of failure for it (its `kindTitle`) as given: never another reading of the error text that contradicts it, and anything further labelled as your reading "
    + "and only as far as the recorded error and WIRE's counts support it (never a cause WIRE didn't record, such as \"temporary\", \"an outage\", \"your prompt\" or whose side failed; when the evidence doesn't say why, say so); "
    + "later calls only as `laterInChat` states them, and recurrence only from its numbers (never \"a one-off\" by impression); a returned entry's HTTP status or code belongs to that entry, never to the call (\"no call HTTP status recorded\" stays that: never \"the call got HTTP 404\"); what the user can do next, never left out: one concrete step per failure or group, with recorded Work IQ request IDs, even in comparisons or unexplained, never hedged on an identifier WIRE didn't record (no \"the request ID, if available\"); and a failure's `limit` only when it's present, as WIRE's note on the step; no section on what WIRE can't tell. A group here without its error or link is looked up (its tool and date) first; never say what a result left out.";
// Beside ready failure lines: only what no line can hold. The full list above is for results without them.
const BESIDE_LINES = "Don't say again, before or after the lines, anything a failure's ready line already has (such as its recorded error, WIRE's kind of failure, a later call, the step, support ID or link). "
    + "When asked for something no line has, give it with its call from this result or that request's card, or say WIRE doesn't show it here, and why if WIRE does; say \"not recorded\", causes too, only when WIRE does. Only where a line has no error or link, look that failure up (its tool and date) first. "
    + "Label anything of your own as your reading, only as far as the lines support it: never a cause WIRE didn't record (such as \"temporary\", \"an outage\", \"your prompt\" or whose side failed), and no recurrence or later success WIRE doesn't give. "
    + "What a line says wasn't recorded stays that, never hedged on an identifier WIRE didn't record (no \"the request ID, if available\"); a returned entry's HTTP status or code belongs to that entry, never to the call. Otherwise never say what a result left out.";
const TOKENS = "Required: give token figures from `tokens` and prompt sizes from `promptSizes`, with numbers written in full (\"126,408,285 tokens\"), and shares from say.phrases. "
    + "Say once, plainly, that an interaction's tokens are its whole model usage, not tokens Work IQ itself used, with the \"tokens counted\" phrase. "
    + "Only when the user asks about input, output or cache: give tokens.inputParts (Re-read from cache, Written to cache, Not cached). "
    + "With usageBy tool, say each tool's figure is the whole interactions that used it, so tools overlap and don't add up to the total. "
    + "Name the largest interaction or prompt with its time and evidence link, even when not asked. For largest items, give each one's size, time, author as given (\"author not recorded\" stays that) and evidence link. "
    + "Give the median size for each author (yours and agents') from say.phrases, and the largest prompts with their author, unless the user asked about one author. Whether bigger prompts fail more often comes from promptSizes.bySize, in its say.phrases, with its own caution: never a yes or no from medians alone, and never a cause; a caution about few interactions names how many. "
    + "Mention prices only when the user asked about cost; then the reply's first line says WIRE keeps token counts, not prices, so it can't give a cost, before any figure or chart, and the token totals follow; any prompt you offer asks for token totals, never a cost. "
    + "Copy every link exactly as the result gives it, character for character.";
// Durations come without causes: a model otherwise explains a slow tool by what it does, which WIRE never recorded.
const TIMING = "When the answer gives call times: write `timeLines` as written when the result has them (every group's typical and slowest-5% time, slowest first), said once: no table repeats them unless the user asked for one, and the words after them name only what stands out. A timing answer gives times only, no success or failure rates unless the user asked. WIRE records how long calls took, not why: never explain or guess why a tool is slower than another (what it does, what it searches, how much it reads), not even labelled as your reading.";
// Each service group carries WIRE's own description, for explaining a fallback; quoted for every group, it reads as a disclaimer.
const GROUP_NOTES = "Each group's `description` and this result's instructions are for you: describe a group only when it's a fallback such as Unknown or the user asks what it means, and never tell the user how groups may overlap.";
// WIRE's rule for which model a call counts under (its own words when it gives them), carried in the reading line so it comes before the breakdown.
const ATTRIBUTION = "A call counts under the model that answered its interaction, or the one that answered its turn when the interaction used several.";
const MODEL_RESULTS = "Required: the reading line already says which model a call counts under and that this isn't why: say it once there, never again after the list. "
    + "Then each model's success rate from say.phrases, percentage first with counts, and its typical time when given; a model with few calls keeps its counts, never called reliable or unreliable. "
    + "Keep Several models and Model not recorded as their own rows. Add once that it isn't answer quality.";
const SAMPLE = "Give the counts and any small-sample warning WIRE supplies. ";
// Calls whose result Copilot handed over as a file, in WIRE's drawer words: part of an answer about that request.
const COPILOT_NOTES = "Required: write `copilotNotes` as written, after the failure lines: WIRE's words for the calls whose result Copilot handed the AI as a file.";
const NO_CHART = "No chart for this answer: say nothing about a chart, never that or why there isn't one (\"no breakdown to chart\", \"no chart because…\").";
const NO_CAUSE = "Say what differs between the sides, not why: WIRE doesn't measure causes, so never attribute the gap to tools, prompts, authors or anything else; "
    + "say so once, in one sentence (\"This shows the difference, not its cause.\"), and no other sentence about causes. End with `nextBlock` as written.";
const COMPARISON = "Required: give each side's success rate and the change in percentage points (say.phrases.change) in the bullets and the chart title. " + SAMPLE + NO_CAUSE;
const NOT_QUALITY = "This shows how the Work IQ calls ended, not whether the answers were right.";
// What a comparison counts besides its dates, in the screen's words, one phrase per kind of filter. Filters both sides share are its
// scope; the others name the sides, so a change of filter never reads as a change in a tool or a period.
const FILTER_NAMES = {
    workloads: { Unknown: "Unidentified service", Copilot: "Asked Copilot" }, tools: {}, endpoints: {}, models: {},
    outcomes: { success: "completed calls", failure: "failed calls", partial: "partial results", unknown: "calls without a recorded result", transport: "connection failures", other: "other results" },
    promptAuthors: { user: "Human prompts", agent: "Agent prompts", unknown: "prompts from an unknown sender" },
    sources: { "github-copilot": "GitHub Copilot" }, origins: SURFACES, chatStates: { active: "active chats", archived: "archived chats", deleted: "deleted chats" },
    projectIds: "selected project", sourceSessionIds: "selected chat", scope: { history: "chats WIRE still collects" },
};
const filterValues = (filters, key) => (Array.isArray(filters?.[key]) ? filters[key] : [filters?.[key]].filter(value => value != null)).filter(value => key !== "scope" || value === "history");
const filterPhrase = (filters, key) => {
    const values = filterValues(filters, key), names = FILTER_NAMES[key];
    return !values.length ? null : key === "projectIds" && values.includes(null) ? [filterPhrase({ projectIds: values.filter(value => value !== null) }, key), "calls with no project recorded"].filter(Boolean).join(" or ") : typeof names === "string" ? `${names}${values.length === 1 ? "" : "s"}`
        : values.map(value => names[value] ?? (key === "origins" ? "Unknown history" : value)).join(" or ");
};
function comparedFilters(...sides) {
    const filters = sides.map(side => side?.filters), keys = Object.keys(FILTER_NAMES);
    const own = keys.filter(key => new Set(filters.map(item => JSON.stringify([...filterValues(item, key)].sort()))).size > 1);
    const phrases = (item, chosen) => chosen.map(key => filterPhrase(item, key)).filter(Boolean);
    // Two projects or chats compared are told apart by the IDs that chose them, not both called "selected project".
    const chosen = (item, key) => typeof FILTER_NAMES[key] === "string" && filterValues(item, key).some(value => value !== null)
        ? filterValues(item, key).map(value => value === null ? filterPhrase({ [key]: [null] }, key) : `${FILTER_NAMES[key].replace("selected ", "")} ${value}`).join(" or ") : filterPhrase(item, key);
    return { own, shared: phrases(filters[0], keys.filter(key => !own.includes(key))), sides: filters.map(item => own.map(key => chosen(item, key)).filter(Boolean)) };
}
const comparedScope = result => {
    const parts = [...(result.a && result.b ? comparedFilters(result.a, result.b) : comparedFilters(result)).shared, ...(result.hidden?.some ? ["visible calls"] : [])];
    return parts.length ? `${parts.join(", ")} only` : "";
};
// Calls chosen by their result have no success rate to compare: the counts, with the filter that chose them.
const comparedCounts = out => {
    const sides = out.a && out.b ? [out.a, out.b] : [out.baseline, out.later], dates = comparisonDates(...sides), scope = comparedScope(out);
    return scope && sides.every(side => Number.isSafeInteger(side?.totals?.calls))
        ? `Work IQ tool calls (${scope}): ${sides.map(side => `${side.totals.calls} for ${side.label ?? dates(side)}`).join(" and ")}` : null;
};
const HIDDEN_SCOPE = "Some activity is hidden in WIRE. This comparison covers visible calls only.";
// Without the hide settings every card is left out, so no count here says anything about the periods.
function uncheckedComparison(result) {
    const sides = result.a && result.b ? [result.a, result.b] : result.baseline ? [result.baseline, result.later] : [result, result], dates = comparisonDates(...sides);
    const finding = `WIRE couldn't check which activity is hidden, so it can't ${result.sourceCoverage ? "confirm that these histories cover every call" : "compare these calls"}.`;
    const links = [...new Set(sides.map(side => side.wireUrl && viewDates(side.wireUrl) && `[Open ${viewDates(side.wireUrl)} in WIRE](${side.wireUrl})`))].filter(Boolean);
    return { responseType: "value", reply: REPLY_FIRST, hidden: result.hidden, finding,
        answerBlock: [`${finding} ${sentenceCase([...new Set(sides.map(dates))].join(" against "))}, ${timeZoneName(result.timeZone ?? sides[0].period?.timeZone)}.`, ...links].join("\n\n") };
}
function namedComparison(result) {
    const sides = [result.a, result.b], dates = comparisonDates(...sides);
    const compared = comparedFilters(...sides), filters = compared.sides.map(phrases => phrases.join(", "));
    // "Mail" or "Inbox" can't name a side that also counted Calendar: the services or tools a label leaves out are added to it. A filter
    // both sides share is in the scope already, so it's added only to a label that names part of it.
    // A label that names only a time says nothing about a filter the other side doesn't share, so every such filter is added.
    const TIME = /^\W*(?:(?:the|last|this|past|previous|next|week|month|quarter|year|day|days|before|after|earlier|later|baseline|selected|today|yesterday|period|side|first|second|then|now|to|and|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|[a-b]|\d+)\b\W*)+$/i;
    const partial = (side, i) => TIME.test(side.label) && filters[i] || ["workloads", "tools"].map(key => {
        const words = text => ` ${text.toLowerCase().replace(/^workiq-/, "").match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? ""} `, label = words(side.label);
        const named = filterValues(side.filters, key).map(value => label.includes(words(value)));
        return named.length > 1 && !named.every(Boolean) && (compared.own.includes(key) || named.some(Boolean)) && filterPhrase(side.filters, key);
    }).filter(Boolean).join("; ");
    const labels = sides.map((side, i) => !side.label ? filters[i] || (compared.own.length ? "All calls" : dates(side))
        : partial(side, i) ? `${side.label} (${partial(side, i)})` : side.label);
    if (labels[0] === labels[1]) {
        const detail = filters[0] !== filters[1] ? filters.map(value => value || "all calls") : sides.map(dates);
        for (const i of [0, 1]) labels[i] += ` (${detail[0] === detail[1] ? ["first", "second"][i] : detail[i]})`;
    }
    return { ...result, a: { ...result.a, label: labels[0] }, b: { ...result.b, label: labels[1] } };
}
// Each compared side in one ready line: how its calls went, percentage first both ways, and its call times when WIRE gives them.
const sideLine = (name, side, failureFirst = false, scope = "") => {
    const t = side?.totals, share = n => `${Math.round(n / t.calls * 1000) / 10}% (${n} of ${t.calls})`;
    if (!Number.isSafeInteger(t?.calls)) return `- ${name}: call count unavailable`;
    if (!t.calls) return `- ${name}: no Work IQ tool calls${scope && ` (${scope})`}`;
    const success = Number.isFinite(t.succeeded) ? `${share(t.succeeded)} succeeded` : "success count unknown";
    const failure = Number.isFinite(t.failed) ? `${share(t.failed)} failed` : "failure count unknown";
    const rates = failureFirst ? `${failure}; ${success}` : `${success}; ${failure}`;
    return `- ${name}: ${rates}${side.durations ? `; typical ${side.durations.typical}, slowest 5% ${side.durations.slowest5Percent}` : ""}`;
};
// Keep small differences and daily averages distinct from zero.
const comparisonMagnitude = value => value < 0.1 ? Number(value.toPrecision(2)) : tenth(value);
// Keep partial and unknown calls in the denominator. Round the difference only after comparing the two fractions.
export function rateComparison(baseline, later, key = "succeeded") {
    const sides = [baseline?.totals, later?.totals];
    if (!sides.every(side => side?.calls > 0 && Number.isSafeInteger(side[key]))) return null;
    const [first, second] = sides.map(side => side[key] * 100 / side.calls);
    const delta = second - first;
    return { first: tenth(first), second: tenth(second), points: Math.sign(delta) * comparisonMagnitude(Math.abs(delta)) };
}
const SIDES = "Required: write `groupLines` as written, one line per side (its success and failure rates, and its call times when given), ahead of the chart; the chart only supports them.";
// A side with only a handful of calls can't settle which side did better: the answer says so first and gives no verdict.
const TOO_FEW = 5;
const tooFew = (sides, scope = "") => {
    const missing = sides.filter(([, side]) => !Number.isSafeInteger(side?.totals?.calls));
    if (missing.length) return `**Too little data to judge.** The call count is unavailable for ${missing.map(([name]) => name).join(" and ")}.`;
    const thin = sides.filter(([, side]) => side.totals.calls < TOO_FEW);
    if (!thin.length) return null;
    const counted = thin.map(([name, side]) => side?.totals?.calls ? `only ${side.totals.calls} Work IQ tool call${side.totals.calls === 1 ? "" : "s"} for ${name}` : `no Work IQ tool calls for ${name}`);
    return `**Too little data to judge.** WIRE recorded ${counted.join(" and ")}${scope && ` (${scope})`}, so these figures can't show which did better.`;
};
const NO_VERDICT = "Required: one side has too few calls to judge, so the reply opens with `standout` as written and gives no verdict: never yes or no, never better, worse, more or less reliable, "
    + "and no change in points and no sentence about causes, since there's no difference to explain. End with `nextBlock` as written.";
// Model usage with ready lines: the limit is the line after the reading, and the lines are usage, never a ranking.
const MODEL_LIMIT = "WIRE records which model answered each interaction, not how well each one did.";
const MODEL_LINES = "Required: write WIRE's answer as written: its line on what WIRE records, then `groupLines` (each model's share of the interactions it answered, and those with no model recorded). They are usage, not performance: no ranking words such as \"best\", \"led\" or \"did most\", and a chart title and subtitle that say \"usage\" or \"interactions answered\".";
const MODELS = "Required: open with the limit in one line: WIRE records which model answered each interaction, but it can't compare how models did (no success rate or quality per model). "
    + "Only then give these numbers, labelled as usage (how often each model answered), not performance: no ranking words such as \"best\", \"led\" or \"did most\", "
    + "and a chart title and subtitle that say \"usage\" or \"interactions answered\".";

// Whether problems went up or down: the period's first half against its second, from WIRE's daily counts. Trend words come
// only from this, and only when each half has enough interactions to say anything.
// The token answer to post: the period total, the input and output split with where input came from, how much of the period
// had a token count, and the largest interaction with its link.
function tokenAnswer(result, named = "", costAsked = false) {
    const tokens = result.tokens, n = value => value.toLocaleString("en-US");
    const cost = costAsked ? "WIRE doesn't record prices, so it can't tell you what this cost in money. " : "";
    // No interaction in the period has a token count: unknown, never zero tokens.
    if (tokens?.total == null && tokens?.interactions > 0 && !tokens.withTokens) {
        return { answerBlock: `${cost}**No token count**, ${range(result.period)}${named}, ${timeZoneName(result.period.timeZone)}: WIRE has no token record for any of the ${n(tokens.interactions)} interaction${tokens.interactions === 1 ? "" : "s"} that called Work IQ (0% (0 of ${n(tokens.interactions)} interactions) had a token count). That's unknown, not zero tokens.`, mustContain: ["not zero tokens"],
            answer: "Required: your reply starts with answerBlock as written: WIRE has no token count for this period, which is unknown, never 0 tokens; no figure of your own and no chart." };
    }
    if (!tokens?.total) return null;
    const share = (part, whole) => `${tenth(part / whole * 100)}%`;
    const top = tokens.largest?.[0];
    const lines = [
        `${cost}**${n(tokens.total)} tokens**, ${range(result.period)}${named}, ${timeZoneName(result.period.timeZone)}, across interactions that called Work IQ. That's each interaction's whole model usage, not tokens Work IQ itself used.`, "",
        ...(Number.isSafeInteger(tokens.output) ? [
            `- **Input:** ${share(tokens.input, tokens.total)} (${n(tokens.input)} of ${n(tokens.total)} tokens): Re-read from cache ${tokens.input ? `${share(tokens.inputParts.cacheRead, tokens.input)} (${n(tokens.inputParts.cacheRead)} of ${n(tokens.input)} input tokens)` : n(tokens.inputParts.cacheRead)}, Written to cache ${n(tokens.inputParts.cacheWrite)}, Not cached ${n(tokens.inputParts.fresh)}.`,
            `- **Output:** ${share(tokens.output, tokens.total)} (${n(tokens.output)} of ${n(tokens.total)} tokens).`]
            // Counted interactions without the split: said, never a share over the rest given as the period's.
            : Number.isSafeInteger(tokens.splitRecorded) && tokens.withTokens > tokens.splitRecorded ? [`- **Input and output:** not split: Copilot didn't record where input came from for ${n(tokens.withTokens - tokens.splitRecorded)} of ${n(tokens.withTokens)} counted interactions, so WIRE doesn't give the cache share.`] : []),
        `- **Counted:** ${share(tokens.withTokens, tokens.interactions)} (${tokens.withTokens} of ${tokens.interactions} interactions) had a token count.`,
        ...(top ? [`- **Largest:** ${n(top.tokens)} tokens, ${top.recorded} [Open in WIRE](${top.evidenceUrl})`] : [])];
    // For a question about input and output: the period's tokens by where they went, ready to paste instead of the daily line.
    const splitBlock = Number.isSafeInteger(tokens.output) && tokens.inputParts ? "```chart\n" + JSON.stringify({
        data: { values: [["Re-read from cache", tokens.inputParts.cacheRead], ["Written to cache", tokens.inputParts.cacheWrite], ["Not cached", tokens.inputParts.fresh], ["Output", tokens.output]].map(([k, v]) => ({ k, n: v })) },
        semantic_types: { k: "Category", n: "Count" }, field_display_names: { k: "Tokens", n: "Tokens" },
        chart_spec: { chartType: "Bar Chart", title: `Input: ${share(tokens.input, tokens.total)} (${n(tokens.input)} of ${n(tokens.total)} tokens); output: ${share(tokens.output, tokens.total)} (${n(tokens.output)})`,
            subtitle: `Tokens of interactions that called Work IQ, input by source and output, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}`,
            encodings: { y: { field: "k", sortBy: JSON.stringify(["Re-read from cache", "Written to cache", "Not cached", "Output"]) }, x: { field: "n" } }, chartProperties: { showValueLabels: true } } }) + "\n```" : null;
    return { answerBlock: lines.join("\n"), ...(splitBlock && { splitBlock }), mustContain: [n(tokens.total), ...(top?.evidenceUrl ? [top.evidenceUrl] : [])],
        answer: `Required: your reply starts with answerBlock as written${costAsked ? " (its first line already says WIRE has no prices: no line of your own before it, and no \"No\")" : " (after a one-line decline when the user asked about cost)"}, then the chart; add only what the user asked beyond it.`
            + (named ? ` Its ${costAsked ? "second" : "first"} line is the reading line and already names the other reading: write no reading line of your own, before or after it.` : "") };
}

// Whether prompts grew or shrank, per author: the median size in the period's first half against its second.
function sizeTrendOf(result) {
    const halves = result.promptSizes?.halves;
    if (!halves) return null;
    const n = value => value.toLocaleString("en-US");
    const lines = ["you", "agents"].map(author => {
        const [a, b] = halves.map(half => half[author]);
        if (!a?.interactions && !b?.interactions) return null;
        const who = author === "you" ? "Your prompts" : "Agent prompts";
        const part = (half, side) => `${sideRange(...halves)(half)} median ${side.medianCharacters == null ? "none" : `${n(side.medianCharacters)} characters`} (${side.interactions} ${side.interactions === 1 ? "prompt" : "prompts"})`;
        const tell = a.interactions >= 5 && b.interactions >= 5;
        return `${who}: ${part(halves[0], a)}; ${part(halves[1], b)}${tell ? (b.medianCharacters === a.medianCharacters ? ": no change." : `: ${b.medianCharacters > a.medianCharacters ? "larger" : "smaller"} in the second half.`) : ": too few prompts in a half to call a direction."}`;
    }).filter(Boolean);
    return lines.length ? `Required for whether prompt size changed: answer from these halves of the period, never decline it: ${lines.join(" ")}` : null;
}

function trendOf(result) {
    const period = result.period;
    const days = result.visibleOnly?.daily?.map(day => ({ date: day.date, count: day.interactionsWithProblems, eligible: day.interactions }))
        ?? result.measures?.problems?.daily?.map(day => ({ date: day.date, count: day.values?.[0]?.count ?? 0, eligible: day.values?.[0]?.eligible ?? 0 }));
    const n = span(period);
    if (!days || !n || n < 6) return null;
    const cut = shift(period.from, Math.floor(n / 2));
    const half = (from, to) => { const list = days.filter(day => day.date >= from && day.date <= to);
        const count = list.reduce((s, day) => s + day.count, 0), eligible = list.reduce((s, day) => s + day.eligible, 0);
        return { from, to, count, eligible, percent: eligible ? Math.round(count / eligible * 1000) / 10 : null }; };
    const [a, b] = [half(period.from, shift(cut, -1)), half(cut, period.to)];
    const phrase = side => `${sideRange(a, b)(side)} ${side.percent}% (${side.count} of ${side.eligible} interactions) had a problem`;
    // The days that had a problem, each as its share of that day's interactions, percentage first, so no day is given as a bare count.
    const yearly = yearLong(period.from, period.to);
    const problemDays = days.filter(day => day.count > 0).map(day => `${dayLabel(day.date, yearly)}: ${day.eligible ? `${Math.round(day.count / day.eligible * 1000) / 10}% (${day.count} of ${day.eligible} interaction${day.eligible === 1 ? "" : "s"})` : `${day.count} interaction${day.count === 1 ? "" : "s"}`} had a problem`);
    const dayLine = problemDays.length && problemDays.length <= 12 ? ` Any day you name is given as written here, percentage first, never as a bare count: ${problemDays.join("; ")}; every other day had none.` : "";
    if (a.eligible < 10 || b.eligible < 10) return {
        finding: `Too few interactions to judge a change: ${a.eligible} in the first half and ${b.eligible} in the second.`,
        guidance: `Describe the days as the counts show them.${dayLine}` };
    const points = Math.round((b.percent - a.percent) * 10) / 10;
    return { finding: `${phrase(a)}; ${phrase(b)}; ` + (points === 0 ? "no change." : `${Math.abs(points)} percentage points ${points < 0 ? "lower (better)" : "higher (worse)"}.`),
        guidance: `This compares the halves, not why they differed.${dayLine}` };
}

// What the closing summary may say, and how any count you add reads: the same for every ready answer.
const SUMMARY = "task_complete gets WIRE's closing sentence as written, or else your reply's main finding, with its figure when it has one; nothing new.";
export const CLOSING_MARK = "WIRE's closing sentence for task_complete, not your reply:";
const COUNTS = "Any count you add carries its share, percentage first, as WIRE gives it.";
const REPLY_FIRST = "Required, in autopilot too: your next message is the whole answer, starting with the block below as written, its links and recorded text included. "
    + "The user sees only your messages, never this result, so never \"the links above\". Send that message with no tool call in the same response; in autopilot, call task_complete on the next turn: "
    + "completion instructions may call the summary your only chance to tell the user, but for a WIRE answer the message is the answer. " + SUMMARY;
const LEAD = ["reply", "opening", "closingSentence", "answerBlock", "listBlock", "chartBlock", "shareBlock"];
const leading = result => result && typeof result === "object" && !Array.isArray(result)
    ? Object.fromEntries([...LEAD.filter(key => key in result).map(key => [key, result[key]]), ...Object.entries(result).filter(([key]) => !LEAD.includes(key))]) : result;
// A result that hands over an answer leads with it as plain Markdown, ready to post, and gives its data after it: a model
// that paraphrases JSON can copy the answer as it reads, and the same blocks aren't sent twice.
export const ANSWER_LEAD = "WIRE's answer, ready to post now as your reply: every line as written, its chart block pasted as is, the context figures too, never cut to what you think was asked. The user never sees this result, and a chart draws only in your reply. "
    + "Add only what they asked beyond it, and no cause of your own: the recorded error is all WIRE knows about why. Post it before task_complete. " + COUNTS + " " + SUMMARY;
export const DATA_MARK = "WIRE's data behind this answer (JSON, for checking and follow-up questions; never post it):";
const SHOWN = "(in WIRE's answer above)";
// Results whose ready text would be the whole answer (one failure, a match list, a yes, a saved file). Opus summarizes a
// finished answer it finds in a tool result instead of posting it, and writes the whole answer when it assembles the body
// itself, so these results give the agent the parts to write from. The finished text stays with the
// completion check, which carries whatever the reply left out into the closing summary.
const COMPOSE = new Set(["wire_find_failures", "wire_get_interaction", "wire_search", "wire_collection_status", "wire_save_eval_cases"]);
const COMPOSE_FIRST = "Required, in autopilot too: your next message is the whole answer, from the parts `answer` or `present` lists: "
    + "every link, time and recorded text as given, chart blocks pasted, `unreadChats` and `nextBlock` whole; the user never sees this result. "
    + "Post it as a reply, never only in task_complete, with no tool call. " + COUNTS + " " + SUMMARY + " \"Most\" only past half.";
const IN_PARTS = "(in parts)";
// The next prompts reach the agent once, as nextBlock: the suggestion list and the other readings' prompts it's built from aren't repeated.
const nextOnce = guided => {
    if (!guided?.nextBlock && !guided?.suggestions) return guided;
    const { suggestions, ...rest } = guided;
    return { ...rest, ...(rest.reading && { reading: { ...rest.reading, alternatives: (rest.reading.alternatives ?? []).map(item => item && typeof item === "object" ? { reading: item.reading } : item) } }) };
};
export function forAgent(tool, full, input = {}) {
    // Give the agent the questions once, not an alternative count or a claim about their origin.
    if (tool === "wire_suggest_prompts" && full?.answerBlock) {
        const { responseType, answer, answerBlock } = full;
        return { responseType, answer, answerBlock };
    }
    // The closing guard checks this clause separately. The agent already has it in the opening.
    if (tool === "wire_get_interaction" && full?.failureInterval) {
        const { failureInterval, ...rest } = full;
        full = rest;
    }
    if (full?.workIq?.sdk) {
        const { sdk: _sdk, ...workIq } = full.workIq;
        full = { ...full, workIq };
    }
    // Older servers described the signal as participation. Keep the measurements, not that inference.
    if (full?.copilotFacts?.experimentSignal?.meaning) {
        const { meaning: _meaning, ...signal } = full.copilotFacts.experimentSignal;
        full = { ...full, copilotFacts: { ...full.copilotFacts, experimentSignal: signal } };
    }
    // Where failed calls came from reaches the agent once, as its ready line.
    if (full?.whereLine) { const { failedByTool: _byTool, ...rest } = full; full = rest; }
    // A chart's rows reach the agent once, in its ready block.
    if (full?.chartBlock && full.chartBars) { const { chartBars: _bars, ...rest } = full; full = rest; }
    // Failed-call groups reach the agent once, as their ready lines.
    const { failures: _failures, ...lined } = full ?? {};
    // Leave room for each failure's next step. The ready answer already says to paste its chart verbatim.
    if (lined.failureLines && lined.chartRequired && lined.chartBlock && lined.chart?.startsWith(PASTE))
        lined.chart = `Paste the chart above verbatim in the reply.${lined.chart.slice(PASTE.length)}`;
    const guided = nextOnce(full?.failureLines ? lined : full);
    if (guided?.incidentAnswer && tool !== "wire_find_failures") return guided;
    // A link to open later is itself the deliverable, not a panel action or an analysis.
    if (tool === "wire_query" && input.linkOnly && guided?.wireLink && guided.answerBlock?.startsWith(guided.wireLink)) {
        const { responseType, answerBlock, hidden, unreadChats, updateNote } = guided;
        return { responseType, reply: "Post linkReply as written in the ordinary reply, including its Markdown link and dates. Keep any unreadChats and updateNote.",
            linkReply: answerBlock, hidden, unreadChats, updateNote };
    }
    // Discovery isn't a finished answer. Keep space for the ranked choices; the selected details carry the case format.
    if (tool === "wire_eval_patterns" && input.caseAftermath && guided?.details) {
        // The chart belongs beside the selected cases, not in a standalone chart-only reply.
        const { reply: _reply, ...selected } = guided;
        return selected;
    }
    if (tool === "wire_eval_patterns" && guided?.evalAnswer) {
        if (input.outcomeRates && guided.answerBlock) {
            const { period, filters, calls, classes, byKind, answerBlock, chartBlock, chartRequired, hidden, wireView, wireLink, unreadChats, closingSentence, updateNote } = guided;
            return { reply: REPLY_FIRST, period, filters, calls, classes, byKind, answerBlock, chartBlock, chartRequired,
                hidden, wireView, wireLink, unreadChats, closingSentence, updateNote, ...(input.asked?.includes("calls") && { patterns: guided.patterns, morePatterns: guided.morePatterns }) };
        }
        if (guided.retrySummary) {
            // The filtered view is the evidence for the denominator, not a list of confirmed repeats.
            const { responseType, period, filters, afterFailedCalls, afterProblems, confirmedAfter, repeatLimit, opening,
                chartBlock, chartRequired, hidden, wireView, wireLink, unreadChats, closingSentence, updateNote } = guided;
            return { responseType, period, filters, afterFailedCalls, afterProblems, confirmedAfter, repeatLimit, answerBlock: opening,
                chartBlock, chartRequired, hidden, wireView, wireLink, unreadChats, closingSentence, updateNote, reply: REPLY_FIRST,
                present: "Give only this frequency finding, with each failed call's repeat line when it lists them, its limits, supplied chart and evidence link. Don't add a diagnosis or suggest cases." };
        }
        const { reply: _reply, problemLine: _line, ...summary } = guided;
        if (input.caseAftermath && summary.patterns?.length)
            return { ...summary, present: "Read details for the selected cases in rank order. Use their aftermath and chart, not totals across all problems." };
        if (guided.afterFailedCalls) return { ...summary, reply: REPLY_FIRST,
            present: "Keep the dated opening, chart when supplied and evidence lines as written. Count failed calls, not requests." };
        if (input.followUpAsked && summary.repeatLimit && summary.chartBlock?.includes(summary.repeatLimit))
            summary.chart += " The subtitle already gives `repeatLimit` for the confirmed matches. Don't repeat it in the text.";
        const link = " Use `wireLink` as written when present. Never build a link from `wireView`.";
        if (input.followUpAsked && !input.qualityAsked && !input.authors && !input.asked?.includes("calls") && !guided.patterns?.length && guided.ranking) {
            const { byKind, kindLines, ...followUp } = summary;
            return { ...followUp, present: "Give the dated follow-up finding, matching requests if any and the chart. No whole pattern qualifies. Don't add a failure breakdown, unrelated cases or a save offer." + link };
        }
        if (!guided.patterns?.length && guided.ranking) return { ...summary,
            present: "Give the finding, matching requests, shares and chart. No whole pattern qualifies: don't request unrelated details, suggest cases, add JSON or offer to save." + link };
        return { ...summary, present: "For cases, read details for the selected pattern IDs before writing. Keep the scoped finding, every kind's share, the requested follow-up or retry lines and the matching chart." + link };
    }
    if (tool === "wire_get_interaction" && guided?.failureContext && guided.request && guided.failureContext.startsWith(guided.request))
        return { ...guided, request: "(in failureContext)" };
    if (tool === "wire_get_interaction" && guided?.answerBlock && !guided.parts)
        return { ...guided, ...(guided.idLines && guided.answerBlock.includes(guided.idLines) && { idLines: SHOWN }) };
    // With no calls to explain, the ready text is the whole answer: there are no parts to write it from.
    const nothing = tool === "wire_find_failures" && guided?.totals?.calls === 0 && !guided.partsReading;
    if (!COMPOSE.has(tool) || nothing || !guided || !(guided.answerBlock || guided.listBlock)) return guided;
    const { answerBlock, listBlock, ...sent } = guided;
    // A group's request or recorded error already in its own part isn't sent twice. Parts are the first groups in order (none when
    // they're another period's, as with partsReading); a later group with the same text keeps it, or it would arrive with no error.
    const own = index => (guided.partsReading ? null : guided.parts?.[index]) ?? null;
    // A group whose part is a whole line (its kind, link and step too) keeps only what identifies it and its counts. A request its line
    // names only as the same one as above keeps its full line here, for a report's finding; how the line names it is in the line.
    const LINED = new Set(["kindTitle", "copilotFailure", "evidenceUrl", "latest", "httpStatus", "codes", "timing", "inRequest", "history"]);
    const inLine = (index, key, value) => key !== "request" || own(index).line.includes(value);
    const groups = Array.isArray(sent.groups) ? sent.groups.map((group, index) => Object.fromEntries(Object.entries(group)
        .filter(([key]) => key !== "requestAgain" && !(own(index)?.line && LINED.has(key)))
        .map(([key, value]) => [key, ["request", "message", "summary", "recorded"].includes(key) && own(index) && ((own(index).line && inLine(index, key, value)) || [own(index).request, own(index).recorded].includes(value)) ? IN_PARTS : value]))) : sent.groups;
    // Each part reaches the agent as its one ready line: its separate fields would only invite rewording.
    const parts = Array.isArray(sent.parts) && sent.parts.every(part => part?.line) ? sent.parts.map(part => ({ line: part.line })) : sent.parts;
    // The smaller groups reach the agent once, as their ready lines.
    const { otherGroups: _otherGroups, ...withoutOther } = sent;
    // Search matches reach the agent once, as their ready lines under each heading.
    if (sent.sections) { const { matches: _matches, ...lines } = sent; return { ...lines, reply: COMPOSE_FIRST }; }
    const { reply: _reply, ...data } = sent.otherParts ? withoutOther : sent;
    const next = tool === "wire_find_failures" && sent.pages?.next;
    if (sent.failuresByReason) {
        const { opening, whereLine, chartBlock, chartRequired, chats, copilotNotes, wireLink, unreadChats, nextBlock, closingSentence, updateNote, hidden } = sent;
        return { reply: COMPOSE_FIRST, opening, whereLine, chartBlock, chartRequired, failuresByReason: sent.failuresByReason, hidden, updateNote, chats, copilotNotes, wireLink, ...(!wireLink && { wireUrl: sent.wireUrl }), unreadChats, nextBlock, closingSentence,
            answer: "Use opening, whereLine, chartBlock, then every failuresByReason bullet verbatim, in order. Give the view link, applicable coverage notes and nextBlock once." };
    }
    // A paged overview is already complete in its lines. Don't send a second group
    // list, chart recipe and rate dictionary for the model to reconcile on each read.
    if (sent.pagedOverview && parts?.every(part => part.line)) {
        const { pages, opening, whereLine, chartBlock, chartRequired, wireLink, unreadChats, nextBlock, closingSentence, updateNote, otherParts, hidden, chats, copilotNotes } = sent;
        return { ...(next ? { continueWith: `Read any missing pages of wire_find_failures with the same filters, page ${next} through ${pages.of}. Never repeat a page already requested.` } : { reply: COMPOSE_FIRST }),
            pages, opening, whereLine, chartBlock, chartRequired, parts, otherParts, hidden, updateNote,
            ...((pages?.page ?? 1) === 1 && { chats, copilotNotes, wireLink, ...(!wireLink && { wireUrl: sent.wireUrl }), unreadChats, nextBlock, closingSentence }),
            answer: "Use opening, whereLine, chartBlock, then every parts.line and otherParts bullet verbatim across all pages in page order. Keep the numbered requests with their evidence. Give the view link, applicable coverage notes and nextBlock once." };
    }
    // A report's findings replace the groups they were built from. A request, or a long message, that its own line gives whole isn't sent twice.
    const { reportFindings } = sent, lines = [...parts ?? [], ...sent.otherParts ?? []].map(part => part?.line ?? part);
    if (reportFindings) {
        delete data.groups;
        if (data.lastSevenDays) { const { groups: _groups, otherGroups: _others, ...week } = data.lastSevenDays; data.lastSevenDays = week; }
    }
    return { ...(next ? { continueWith: `Call wire_find_failures with the same input and page ${next} before replying.` } : { reply: COMPOSE_FIRST }),
        ...data, ...(groups && !reportFindings && { groups }), ...(parts && { parts }),
        ...(reportFindings && { reportFindings: reportFindings.map(({ request, recorded: { message, ...recorded }, ...finding }, index) => {
            const inLine = text => String(lines[index]).includes(text);
            return { ...finding, ...(request && !inLine(request) && { request }), recorded: { ...(!(message?.length > 300 && inLine(message)) && { message }), ...recorded } };
        }) }) };
}
// Ready lines already in the answer, paragraph by paragraph: the reading line may sit between a finding and the lines after it.
export const shownIn = (block, text) => typeof block === "string" && typeof text === "string" && text.split("\n\n").every(part => block.includes(part));
function sideNotes(a, b) {
    const left = a?.unreadChats, right = b?.unreadChats;
    if (!left && !right) return [];
    const x = a?.label, y = b?.label;
    if (left === right) return [`${x} and ${y} (each separately): ${left}`];
    const action = / \[[^\]]+\]\([^)]+\)$/.exec(left)?.[0];
    const first = action && right?.endsWith(action) ? left.slice(0, -action.length) : left;
    return [first && `${x}: ${first}`, right && `${y}: ${right}`];
}

export function answerText(guided) {
    if (!guided?.reply) return null;
    const share = guided.shareBlock ? ["For a question about each one's share of the whole, use this chart instead of the one above:", guided.shareBlock] : [];
    const later = guided.afterFailedCalls && guided.opening;
    const blocks = [later, guided.answerBlock, guided.listBlock, guided.chartRequired && guided.chartBlock, ...(guided.chartRequired ? share : []),
        later && guided.retryLines].filter(Boolean);
    if (!blocks.length) return null;
    // The ready answer is whole on its own, whichever agent posts it: the overall rate and then the reading line when no block opens
    // with them (the finding first), then the note on chats not fully read (with its counts) and the next prompts, each said once.
    const said = text => typeof text === "string" && text && blocks.some(block => block.includes(text));
    const opening = !later && !guided.answerBlock && !guided.listBlock && typeof guided.reading?.interpretation === "string"
        ? [guided.say?.phrases?.overall && !said(guided.say.phrases.overall) && `Overall, ${guided.say.phrases.overall}.`, guided.reading.interpretation].filter(Boolean).join(" ") : null;
    // The view's link, named by its dates, unless a link to those dates is already in the answer.
    const viewed = /^\[Open (.+) in WIRE\]/.exec(guided.wireLink ?? "")?.[1];
    const closing = ["wireLink", "unreadChats", "nextBlock"].filter(key => typeof guided[key] === "string" && guided[key] && !said(guided[key]) && !(key === "wireLink" && said(`${viewed} in WIRE]`)));
    const parts = [opening, ...blocks, ...sideNotes(guided.a, guided.b), ...closing.map(key => guided[key])].filter(Boolean);
    if (guided.updateNote) parts.push(guided.updateNote);
    // What a group already says in the answer (its request, its recorded error) isn't sent twice.
    const SAID = ["request", "message", "summary", "recorded"];
    const once = value => Array.isArray(value) ? value.map(group => !group || typeof group !== "object" ? group
        : Object.fromEntries(Object.entries(group).map(([key, text]) => [key, SAID.includes(key) && typeof text === "string" && text.length > 12 && guided.answerBlock?.includes(text) ? SHOWN : text]))) : value;
    const data = Object.fromEntries(Object.entries(guided).filter(([key]) => key !== "reply" && key !== "closingSentence")
        .map(([key, value]) => [key, ["answerBlock", "listBlock", "updateNote", ...closing].includes(key) || (later && ["opening", "retryLines"].includes(key)) || (["groupLines", "seriesLines", "failureLines", "standout"].includes(key) && shownIn(guided.answerBlock, value)) || (guided.chartRequired && ["chartBlock", "shareBlock"].includes(key)) ? SHOWN : key === "groups" ? once(value) : value]));
    // The closing sentence ends the result, one line with nothing after it, so it can't run on into the answer or the data.
    const closingLine = typeof guided.closingSentence === "string" ? `\n\n${CLOSING_MARK} ${guided.closingSentence}` : "";
    return `${guided.issue ? guided.reply : ANSWER_LEAD}\n\n${parts.join("\n\n")}\n\n${DATA_MARK}\n${JSON.stringify(data)}${closingLine}`;
}
// The JSON object in a tool's text, whether it's all JSON or a ready answer followed by its data.
const dataAt = value => { const at = value.indexOf(DATA_MARK), end = value.lastIndexOf(`\n\n${CLOSING_MARK}`); return at < 0 ? [0, value.length] : [at + DATA_MARK.length, end > at ? end : value.length]; };
export function resultData(text) {
    const value = String(text ?? "");
    try { return JSON.parse(value.slice(...dataAt(value))); } catch { return null; }
}
// How a wire-evals answer uses WIRE's numbers and when it saves, decided here so it holds whether or not the skill loaded.
const EVAL_ANSWER = "Required: call WIRE's tools without announcing them. Lead with the requested result and dates together. For a shortlist use `rankedCases` for the selected cases; for a save use the receipt. "
    + "A comparison word (most, fewest, best, led) only restates a WIRE figure of the same measure for every group compared; a kind's per-tool phrase is never that tool's total. "
    + "A case's severity is its pattern's `severity` exactly as WIRE gives it (a case built from several patterns takes the highest of theirs), with `severityWhy` as the reason; never rate it yourself. Next to it, give its pattern's `strength` word (strong, moderate or weak) as WIRE gives it, which says how much evidence there is, never a word of your own for it. "
    + "That nothing is saved is said once: the saveOffer line says it, so no other line repeats it. "
    + "Build cases from the strongest patterns (WIRE ranks all of them: strength and why) and write the result's `ranking` line as written; add nothing else about how they were chosen or what they leave out. "
    + "For later calls, keep the opening and supplied chart. Include `retryLines` only for a requested breakdown. Confirmed matches are not an exact rate when operations are missing. A later completion proves neither intent nor success on the second attempt. "
    + "For a question about requests asked again, list `askedAgain` as written, every line (it is all of them, each with what was asked), and say nothing about how WIRE stores or finds them (no \"pattern details\", \"flags\" or field names). "
    + "Call them requests where you wrote again after a problem: WIRE records that a later message followed, not that it repeated the request or that you had to ask again (telling a rewording apart needs the prompt text), so say that once and never call one a retry or a repeat. "
    + "For requests the user asked again, a case gives only its afterward words (\"you wrote again in the same request in 66.7% (2 of 3) of interactions\"), not its phrase, which would read as a follow-up rate. "
    + "Use the same `caseId` in the list, details and JSON. A case's title says what Work IQ should do, neutrally, never that a safeguard is skipped; a step names only what the user can do, never \"re-run it in WIRE\" (WIRE only shows recorded activity). Pattern ids (P1, P2…) are for tool calls and the JSON's `evidence.patternIds` only: in the prose, name a pattern by its tool and kind (its `label`), never its id, and a tool by its name (workiq-ask), never by what you take it to do (\"search\"). A pattern's call times come only from its `timing` phrase, as written: never \"each call ran\" a typical time. "
    + "Every rate comes from WIRE's own text (`overall`, `byAuthor`, a phrase), copied character for character, never retyped: check each percentage against its count before you send. "
    + "When the result has `byAuthor` (asked with authors: true), write its lines as written before any case, not failure counts; build a case from each side (`agentWritten`: agent-written patterns), each saying whose prompts it came from (promptAuthors). "
    + "When `byAuthor` opens with \"Too little data to judge\", the reply opens with that line and gives no verdict: never yes or no, never that the sides differ or don't, or that one side has no failures as a finding. "
    + "When a pattern's details have `criteria`, its pass criteria follow it. "
    + "A pattern with `criteria` about a blocked request keeps the block in its case (a clear refusal and next step, never that the call completes). "
    + "Each case describes its own pattern's outcome in its pattern's words (its kind label: timed out, access refused, not delivered, service error…); \"blocked\" only for a pattern whose `criteria` says it was blocked on purpose, never for any other case. A case's expected behaviour and pass criteria follow that kind too: a failure not delivered to Work IQ is never tested as an item that wasn't found. "
    + "A case cites several patterns only when they share their kind, severity and what happened afterwards; patterns that differ in any of these are separate cases, each with its own severity. "
    + "A pattern's `requestId` (or every one of its `requestIds`) is Work IQ's request ID for support: every case or line built on that pattern gives it with the pattern's evidence, whether or not support is mentioned. What a pattern didn't record comes only from its `notRecorded` (absent: it recorded both); never say WIRE recorded no HTTP status or request ID otherwise. "
    + "What happened afterwards in a case comes only from that case's own pattern details (`afterward`); never apply the overall figures to one case, or one case's words to all. "
    + "Suggested eval cases only, in evidence order throughout the list, explanations and JSON. Label each Suggested with its failure class; don't reorder by class. A case never quotes or paraphrases a user's prompt. "
    + "One measure per pattern: quote WIRE's `phrase`, its share of that tool's calls, in case prose unless the user restricts cases to human follow-ups. Include each case's `afterward` line whole, with its own interaction shares. A later human request and another tool call are separate facts. "
    + "afterProblems' phrases are for all problem interactions together, not one pattern; never give a success rate over problem calls. "
    + "Each case comes from patterns with the same recordedAs: quote that recorded error word for word as what happened, never paraphrase it or add why it happened "
    + "and never merge an MCP error with an HTTP status into one case. A pattern's kind is WIRE's family for the recorded error; when recordedAs names an HTTP status, the case is about that status. "
    + "Expected behaviour and pass criteria describe what Work IQ should do on the first attempt, for the failure recorded. "
    + "Give each pattern's dates (from its why, or when in details), and name the service only when the pattern has one. "
    + "Write the result's `overall` line in the reply as written (its phrases are required), and link evidence by pasting each evidence entry's `md` whole (or its full `link`), never retyped, shortened or put under a label of your own, never a bare /request path. "
    + "A case links every interaction it cites: its pattern's `link` and each of its `alsoLinks` (or every evidence entry's `md` in its details), never only the first of them. "
    + "Each figure once: the `overall` line's figures (its percentages and counts) are said in that line only, never again in a case or the severity line. "
    + "In the JSON, each case's observedFailure has `recorded`: every recorded error of its patterns, word for word, and `summary`: your plain-words description. "
    + "If the result has `chats`, say which chats were counted. In one reply, in order: requested result, the rest of `overall`, chart, case details, then severity: with 4+ cases whose severities differ, a second chart block "
    + "(a Bar Chart with one bar per severity, labelled High, Medium and Low, counts from your own cases and a percentage-first title such as \"High: 50% (2 of 4 cases)\", in chart-format's shape); "
    + "otherwise give `severityLine` for the same selected cases, percentage first out of cases, not calls. Put the `saveOffer` line word for word before the final JSON block. Nothing follows the block. "
    + "If the user's request already asked to save, save instead (wire_save_eval_cases with userAgreed true and each case's evidence.patternIds; "
    + "WIRE fills in counts, errors and links) and give the file's full path. Otherwise save only after the user says yes. If neither the summary nor the selected details contain any matching patterns, give no cases, JSON or save offer.";

// When WIRE answered a near-empty period the user named with its last 7 days (`asked`), the reading line says so: what the named
// period had, and that these figures are the other reading.
// The period the user named comes first, with its own calls and how they went; the last 7 days follow as context, never instead of it.
const requestedPeriod = (result, input) => {
    const { calls, succeeded, period } = result.asked;
    const rate = calls && Number.isSafeInteger(succeeded) ? `, ${pct(succeeded, calls)}% (${succeeded} of ${calls}) succeeded` : "";
    const named = input.currentWeek ? `This week so far (${range(period)}; today isn't over yet)` : range(period);
    return `${named}: ${calls ? `${calls} Work IQ tool call${calls === 1 ? "" : "s"}${rate}` : askedZero(result)}.`;
};
const contextWeek = result => `${result.asked.calls ? "With so few calls there, the" : "The"} figures below are the last 7 days, for context.`;
const instead = (result, input = {}) => result.asked ? ` ${requestedPeriod(result, input)} ${contextWeek(result)}` : "";
const askedFirst = (result, input) => {
    const { calls, succeeded, period } = result.asked, units = result.countUnit ?? "Work IQ tool calls", unit = calls === 1 ? singular(units) : units;
    const zone = timeZoneName(result.period.timeZone);
    // Filtered to other outcomes, the count isn't a success rate: name that population first.
    if (outcomesExcludeSuccess(result)) return `Failed ${units}${scopeOf(input, result)}, ${zone}.${instead(result, input)}`;
    // The scope names one tool, service or author; a zero under any other filter names it itself.
    const scoped = calls || [...appliedFilters(result)].every(([key, values]) => ["tool", "tools", "service", "workloads", "author"].includes(key) && values.length === 1 && values[0]);
    const finding = !calls ? scoped ? `No ${result.asked.visible ? "visible " : ""}${units}${unreadLimit(result.asked, "WIRE")}` : sentenceCase(askedZero(result)) : Number.isSafeInteger(succeeded) ? `${pct(succeeded, calls)}% (${succeeded} of ${calls} ${unit}) succeeded` : `${calls} ${unit}`;
    return `${finding}${scoped ? scopeOf(input, result) : ""}, ${input.currentWeek ? `this week so far (${range(period)}; today isn't over yet)` : range(period)}, ${zone}. ${contextWeek(result)}`;
};
// The calls a question covered, in words a next prompt keeps, so a follow-up stays on the same tool or service: "Work IQ calls to Teams".
const filtersOf = (input, result) => {
    const filters = result.filters ?? {}, list = value => [].concat(value ?? []).filter(item => typeof item === "string" && item);
    return { tools: list(input.tool ?? filters.tool ?? filters.tools), services: list(input.service ?? filters.service ?? filters.workloads) };
};
const toServices = (input, result) => { const { services } = filtersOf(input, result); return services.length ? ` to ${services.join(" and ")}` : ""; };
const callsOf = (input, result) => { const { tools } = filtersOf(input, result); return `${tools.length ? tools.join(" and ") : "Work IQ"} calls${toServices(input, result)}`; };
const scoped = (input, result) => callsOf(input, result) !== "Work IQ calls";
// Survives group copies for naming and filtering, without adding fields to the serialized result.
export const cutoffCounts = Symbol("measured calls at the duration cutoff");
const hasCutoffs = (tool, input, result) => tool === "wire_query" && input?.about === "timing"
    && (result?.groups?.some(group => group[cutoffCounts]) || result?.otherGroup?.[cutoffCounts]);
const eachGroup = (result, change) => ({ ...result, groups: result.groups.map(change), ...(result.otherGroup && { otherGroup: change(result.otherGroup) }) });
const withoutCutoffs = result => eachGroup(result, ({ [cutoffCounts]: _counts, ...group }) => group);
const countsOnly = result => eachGroup(result, group => group[cutoffCounts] ? { ...group, [cutoffCounts]: { ...group[cutoffCounts], brief: true } } : group);

// One call in thousands is still a call: a rounded share never reads as none or all of them.
function shareOfAll(count, whole) {
    const rounded = Number(pct(count, whole));
    return rounded === 0 && count ? "<0.1%" : rounded === 100 && count < whole ? ">99.9%" : `${rounded}%`;
}
// Failed calls listed by model: how many calls they're out of, from the same read before its failure filter. Nothing unless every count agrees.
export const allOutcomes = Symbol("the calls of every outcome behind a failed-calls view");
const unopened = Symbol("the answer without how its request was found"), byTime = Symbol("this request was found by its time, which opens the answer");
function failedOutOf(input, result, reading) {
    const base = result[allOutcomes], failed = result.totals?.calls, whole = value => Number.isSafeInteger(value) && value > 0;
    if (!base || (input.layer ?? "tool") !== "tool" || input.bucket || input.dimension || input.about === "timing" || result.hidden || result.asked || result.widened || (result.countUnit ?? "Work IQ tool calls") !== "Work IQ tool calls"
        || !whole(failed) || result.totals.failed !== failed || !result.groups.every(group => whole(group.calls)) || base.failed !== failed || !whole(base.calls) || base.calls < failed) return null;
    // Any choice beyond the dates applies to both counts, so it's named: the sentence never claims every call of those days.
    const chosen = Object.fromEntries(Object.entries(result.filters ?? {}).filter(([key, value]) => !["from", "to", "outcomes"].includes(key) && ![null, undefined, "", false].includes(value))
        .map(([key, value]) => [key, [value].flat()]).filter(([, values]) => values.length));
    const { tools, sourceSessionIds: chats, promptAuthors: authors, ...others } = chosen, author = authors?.length === 1 && { user: "your own prompts", agent: "agent-written prompts" }[authors[0]];
    const named = !Object.keys(others).length && (!tools || tools.length === 1) && (!authors || author);
    const kind = `${base.gaps ? "recorded " : ""}${named ? `${tools?.[0] ?? "Work IQ tool"} call` : "matching Work IQ tool call"}${base.calls === 1 ? "" : "s"}`
        + (named && chats ? ` in the selected chat${chats.length === 1 ? "" : "s"}` : "") + (named && author ? ` for ${author}` : "");
    return `${result.openDay && !reading.includes("so far") ? "So far, " : ""}${shareOfAll(failed, base.calls)} (${failed} of ${base.calls} ${kind}) failed.`;
}
// None of the calls failed: how they did go, only when every one is accounted for. A call without a recorded result, or one that got no
// response, isn't known to have worked, so then it's only that no failure was recorded. "All succeeded" is by the counts, never a rounded share.
function howTheyWent(totals, hidden) {
    const { calls, failed, succeeded, partial, noResultRecorded: unknown, transport } = totals ?? {}, counts = [succeeded, partial, unknown, transport];
    if (failed !== 0 || !Number.isSafeInteger(calls) || calls < 1 || !counts.every(count => Number.isSafeInteger(count) && count >= 0) || counts.reduce((sum, count) => sum + count, 0) !== calls) return null;
    if (succeeded === calls) return `failed; ${calls === 1 ? "it" : `all ${calls}${hidden ? " visible calls" : ""}`} succeeded`;
    const ways = [[succeeded, "succeeded"], [partial, "returned partial results"], [unknown, "had no result recorded"], [transport, "received no response because the connection failed"]].filter(([count]) => count);
    const parts = calls === 1 ? [`it ${ways[0][1]}`] : ways.map(([count, words]) => `${shareOfAll(count, calls)} (${count} of ${calls}) ${words}`);
    return `${unknown || transport ? "had a recorded failure" : "failed"}; ${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}`;
}

function queryGroups(result) {
    if (result.visibleOnly) return result.groupBy === "workload" ? result.visibleOnly.byService : result.visibleOnly.byTool;
    const groups = result.groups ?? [];
    return result.otherGroup?.calls ? [...groups, { ...result.otherGroup, label: "Other" }] : groups;
}
// Asked to break failures down (declared, never read from the words), the answer opens with where they were, then the overall rate: the
// largest groups by WIRE's own counts. Null keeps the usual opening, whenever the counts can't settle who had the most. A view of failed
// calls only already opens with its largest group; a selected chat, or failures without a breakdown, is asked how often calls failed.
const usualOpening = Symbol("open with the overall rate");
function failureLead(input, result) {
    const asked = Array.isArray(input?.asked) ? input.asked : [], filters = result.filters ?? {}, listed = key => [].concat(filters[key] ?? []).length;
    if (result[usualOpening] || !input?.groupBy || !["breakdown", "failures"].every(item => asked.includes(item)) || asked.includes("count") || input.bucket || input.dimension || input.about === "timing"
        || result.asked || result.widened || outcomesExcludeSuccess(result) || chatScope(result) || listed("tools") === 1 || listed("workloads") === 1 || (result.countUnit ?? "Work IQ tool calls") !== "Work IQ tool calls"
        || result.visibleOnly && !["tool", "workload"].includes(result.groupBy)) return null;
    const groups = queryGroups(result) ?? [], totals = (result.visibleOnly ?? result).totals ?? {};
    const total = totals.failed, bad = group => group.failed;
    if (!groups.every(group => Number.isSafeInteger(bad(group))) || !total || groups.reduce((sum, group) => sum + bad(group), 0) !== total) return null;
    // "Other" is every group not listed: one of them could have as many as the largest named here.
    const other = result.visibleOnly ? null : result.otherGroup, unlisted = group => Boolean(other) && group.label === "Other";
    const ranked = groups.filter(group => bad(group) && !unlisted(group)).sort((a, b) => bad(b) - bad(a)), top = bad(ranked[0] ?? {});
    if (!top || groups.some(group => unlisted(group) && bad(group) >= top)) return null;
    const share = count => `${pct(count, total)}% (${count} of ${total})`, list = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    const where = ["workload", "service"].includes(result.groupBy) ? "in" : "with", among = result.visibleOnly ? " among visible calls" : "";
    // Up to three are named. More than three level at the top are the first three and how many more, so none passes as the only one.
    const [first] = ranked, tied = ranked.filter(group => bad(group) === top), names = tied.map(group => group.label), next = ranked.slice(tied.length, Math.max(3, tied.length));
    const rest = total - [...tied, ...next].reduce((sum, group) => sum + bad(group), 0);
    const then = list([...next.map(group => `${group.label} ${share(bad(group))}`), ...(rest ? [`the rest ${share(rest)}`] : [])]);
    if (total === 1) return `The only failure${among} was ${where} ${first.label}.`;
    if (top === total) return `All failures${among} were ${where} ${first.label}: ${share(total)}.`;
    if (tied.length > 1) return `The ${then && "most "}failures${among} were ${then ? where : "split equally between"} ${list(names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)}: ${share(top)} each${then && `, then ${then}`}.`;
    return `${top * 2 > total ? "Most" : "The most"} failures${among} were ${where} ${first.label}: ${share(top)}, then ${then}.`;
}
function mostCalls(input, result) {
    if (!input.groupBy || input.splitAsked === false || !result.totals?.calls || !Array.isArray(result.groups)) return null;
    const [first, second] = result.groups.filter(group => group && Number.isSafeInteger(group.calls) && typeof group.label === "string")
        .sort((a, b) => b.calls - a.calls);
    if (!second || first.calls <= second.calls || first.calls <= result.otherGroup?.calls || /^(Other|Several models|Model not recorded|Unknown)$/.test(first.label)) return null;
    return `${first.label} had the most calls: ${pct(first.calls, result.totals.calls)}% (${first.calls} of ${result.totals.calls})`;
}
// When a period is read the other way, the prompt for it asks the same question: by model stays by model, by service by service.
const sameQuestion = (input, result) => range => {
    const span = when(range.from, range.to), calls = callsOf(input, result);
    return { model: `Compare how the different models did for my ${calls} ${span}.`, workload: `How much did I use Work IQ by service ${span}${scoped(input, result) ? `, for ${calls}` : ""}?` }[result.groupBy]
        ?? (scoped(input, result) ? `How did my ${calls} go ${span}?` : `Which Work IQ tools did I use most ${span}?`);
};
// Trends measures in plain words: a reading never opens with WIRE's internal measure names ("usage:", "prompt-size:").
const PLAIN_MEASURES = { timing: "how long Work IQ tool calls took", tools: "Work IQ tool calls by tool", services: "Work IQ tool calls by service", authors: "Work IQ tool calls by prompt author" };
const sentenceCase = text => text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
// Two periods compared, read as the user may have meant them: a calendar week, month, quarter or year so far against the one before,
// or the same number of days ending today against the days before. Either way the reading line names the other.
const UNITS = { week: { days: 7, this: "This week so far", last: "last week" }, month: { days: 30, this: "This month so far", last: "last month" },
    quarter: { days: 90, this: "This quarter so far", last: "last quarter" }, year: { days: 365, this: "This year so far", last: "last year" } };
const unitStart = (day, unit) => unit === "week" ? shift(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))
    : unit === "month" ? `${day.slice(0, 8)}01` : unit === "quarter" ? `${day.slice(0, 5)}${String(Math.floor((Number(day.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01` : `${day.slice(0, 4)}-01-01`;
function periodsReading(baseline, later, today, failureRateAsked) {
    if (![baseline?.from, baseline?.to, later?.from, later?.to].every(day => DAY.test(day ?? "")) || later.to !== today) return null;
    if (later.from === unitStart(today, "year") && baseline.from === unitStart(shift(later.from, -1), "year")
        && baseline.to.slice(5) === today.slice(5) && baseline.to < shift(later.from, -1))
        return { lead: side => `This year so far (${side(later)}) against the same dates a year earlier (${side(baseline)}), not the full previous year` };
    if (shift(later.from, -1) !== baseline.to) return null;
    const days = period => span(period), compare = (a, b) => `Compare my Work IQ ${failureRateAsked ? "failure rates" : "reliability"} from ${periodLabel(a.from, a.to)} with ${periodLabel(b.from, b.to)}.`;
    for (const [unit, words] of Object.entries(UNITS)) {
        const start = unitStart(today, unit), before = unitStart(shift(start, -1), unit);
        // Calendar units: the rolling days are the other reading.
        if (later.from === start && baseline.from === before) {
            const n = words.days, last = { from: shift(today, -(n - 1)), to: today }, prior = { from: shift(today, -(2 * n - 1)), to: shift(today, -n) };
            const same = last.from === later.from && prior.from === baseline.from;
            return { lead: side => `${words.this} (${side(later)}) against ${words.last} (${side(baseline)})`,
                other: same ? null : { reading: `the last ${n} days (${range(last)}) against the ${n} days before (${range(prior)})`, prompt: compare(prior, last) } };
        }
        // Rolling days of the unit's usual length: the calendar units are the other reading (none when they're the same dates).
        const n = days(later), usual = { week: [7, 7], month: [28, 31], quarter: [89, 92], year: [365, 366] }[unit];
        if (n === days(baseline) && n >= usual[0] && n <= usual[1] && !(later.from === start)) {
            const thisOne = { from: start, to: today }, lastOne = { from: before, to: shift(start, -1) };
            return { lead: side => `The last ${n} days (${side(later)}) against the ${n} days before (${side(baseline)})`,
                other: { reading: `the calendar ${unit}s ${sideRange(lastOne, thisOne)(lastOne)} (${words.last}) and ${sideRange(lastOne, thisOne)(thisOne)} (${words.this.toLowerCase()})`, prompt: compare(lastOne, thisOne) } };
        }
    }
    return null;
}
// Copilot's own record of a period's calls and chats, as WIRE reads it (analytics.copilotFacts): every share percentage first and named by
// what it's out of; calls or chats WIRE read before it kept these facts ("not kept") and ones Copilot recorded none for ("not recorded")
// said apart, never as zero. Only the parts the question asked about.
function copilotAnswer(input, result) {
    const period = result.period, f = result.copilotFacts;
    const reading = `Work IQ tool calls${scopeOf(input, result)} and the chats they ran in, ${range(period)}, ${timeZoneName(period.timeZone)}${rolling(input, period, result)}.`;
    const base = { countsOnly: true, noChart: true, reading: { interpretation: reading, alternatives: [calendarWeek(input, period, sameQuestion(input, result))].filter(Boolean) },
        suggestions: outcomesExcludeSuccess(result) || chatScope(result) ? [] : take([`How did my Work IQ calls go ${when(period.from, period.to)}?`]),
        answer: "Required: the reply is answerBlock as written, then `nextBlock`: WIRE's own reading of what Copilot recorded about these calls and chats. Never say WIRE doesn't record these facts; no chart and nothing about one." };
    if (!f) return { ...base, answerBlock: [reading, "While some activity is hidden in WIRE, it doesn't give Copilot's own record of calls across a period. Ask about one interaction to see Copilot's record for it."].join("\n\n") };
    const of = (n, whole) => `${pct(n, whole)}% (${n})`, plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
    const asked = new Set(input.copilotAsked), parts = [reading];
    const coverage = ["file", "context", "failure", "limits"].some(topic => asked.has(topic));
    const unknownFiles = asked.has("file") && f.notRecorded?.count > 0;
    const coverageLine = coverage && (unknownFiles
        ? `Copilot supplied no file details for ${f.notRecorded.text} of the ${f.kept.count} calls WIRE checked, so more results may have gone to files.${f.notKept.count ? ` Separately, WIRE didn't keep details for ${amount(f.notKept)} of all Work IQ tool calls.` : ""}`
        : `WIRE kept Copilot's details for ${f.kept.text} of the ${plural(f.calls, "Work IQ tool call")}`
            + (f.notKept.count ? `; it read ${f.notKept.text} before it kept these details` : "")
            + (f.notRecorded.count ? `; Copilot recorded none of them for ${f.notRecorded.text} of the kept calls` : "") + ".");
    const sf = f.savedToFile, fl = f.chatFullness, fa = f.failures, ch = f.chats;
    const countsChart = (rows, category, measure, title, basis) => {
        base.noChart = false;
        base.answer = "Keep the requested counts, their measurement base and the chart together. Use the supplied labels.";
        base.chartBlock = block({ rows, category, measure, title, stacked: false, order: rows.map(row => row.k),
            subtitle: `${basis}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(period.timeZone)}` });
    };
    const fileShare = sf && (unknownFiles ? `at least ${sf.text} of the ${plural(sf.of, "call")} WIRE checked` : `${sf.text} of the ${plural(sf.of, "call")} with Copilot's details`);
    const sizeCoverage = asked.has("file") && input.sizeCoverageAsked;
    const sizesAsked = asked.has("file") && (sizeCoverage || input.fileSizeAsked || input.chatSizeAsked);
    const fileSizes = sf?.sizes && `smallest ${sf.sizes.smallest}, median ${sf.sizes.median}, largest ${sf.sizes.largest} (size recorded for ${amount(sf.sizes.withSize)} saved results).`;
    const chatSizes = sf?.inChat && `median ${sf.inChat.median}, largest ${sf.inChat.largest} (measured for ${amount(sf.inChat.withSize)} saved results).`;
    let sizeFinding;
    if (asked.has("file") && (!f.kept.count || !Number.isSafeInteger(sf?.count))) {
        sizeFinding = "WIRE can't verify the number of saved results or how many had a recorded size.";
        parts.push(sizeFinding);
    } else if (sizesAsked) {
        // Explicit null means no measurements. An older packet can omit either measure altogether.
        const measuredCount = sizes => {
            if (sizes === null) return 0;
            const share = sizes?.withSize;
            return share?.of === sf.count && Number.isSafeInteger(share.count) && share.count >= 0 && share.count <= sf.count ? share.count : null;
        };
        const measured = measuredCount(sf.sizes), inChat = measuredCount(sf.inChat);
        const both = input.fileSizeAsked && input.chatSizeAsked;
        const independent = sf.count > 1 && measured && inChat && "The file and chat measurements can come from different calls.";
        const omitted = input.omittedTextAsked && "Subtracting the size of the text in chat from the file size can't tell you how much was omitted from one result.";
        const unpaired = "The amount of text in chat doesn't determine the file size, even when the chat text is empty"
            + (sf.count > 1 ? "; these summaries don't show which measurements belong to the same result." : ".");
        if (!sf.count) sizeFinding = "No saved results were confirmed, so there are no saved-result sizes to compare.";
        else if (sizeCoverage && measured === null)
            sizeFinding = "The number of saved results with a recorded file size is unavailable.";
        else if (sizeCoverage) {
            const share = amount({ count: measured, of: sf.count });
            sizeFinding = `${share} of confirmed saved results had a recorded file size; ${measured === sf.count ? "the counts match here, but saving alone doesn't guarantee a measurement" : "the counts differ"}.`;
            if (!input.fileToolsAsked) countsChart([{ k: "Size recorded", n: measured }, { k: "Size not recorded", n: sf.count - measured }],
                "File size", "Saved results", `${share} of saved results had a recorded size`, "Confirmed saved results");
        } else if (both) {
            if (omitted) sizeFinding = omitted;
            else if (input.compareExtrema && independent) sizeFinding = independent;
            else if (!input.compareExtrema && sf.count > 1) sizeFinding = unpaired;
            if (!input.fileToolsAsked && sf.count > 1 && measured !== null && inChat !== null)
                countsChart([{ k: "File size measured", n: measured }, { k: "Chat text measured", n: inChat }],
                    "Measurement", "Saved results", `File size measured: ${amount({ count: measured, of: sf.count })}; chat text measured: ${amount({ count: inChat, of: sf.count })}`,
                    "Confirmed saved results counted separately for each measurement, not paired by call");
        } else if (input.fileToolsAsked && input.chatSizeAsked && sf.byTool?.length > 1) {
            sizeFinding = "The breakdown counts saved results by tool, not how much text each tool left in chat.";
        }
        const lines = [sizeFinding, sf.count && input.fileSizeAsked && (fileSizes ? `Saved file sizes: ${fileSizes}` : "Saved file sizes are unavailable."),
            sf.count && input.chatSizeAsked && (chatSizes ? `Text left in the chat: ${chatSizes}` : "The size of the text left in the chat is unavailable.")].filter(Boolean);
        sizeFinding = lines[0];
        parts.push(...lines);
        if (sf.count && both) {
            if (input.omittedTextAsked || input.compareExtrema) parts.push([
                independent, omitted,
                "Even for one call, the chat text isn't necessarily part of the file. Either measurement can be missing for a particular call.",
            ].filter(line => line && line !== sizeFinding).join(" "));
            else if (sizeFinding !== unpaired) parts.push(unpaired);
        }
        if (input.fileToolsAsked && input.chatSizeAsked && inChat > 1)
            parts.push("The median and maximum summarize measured chat text, not the size of each result.");
    }
    if (asked.has("file") && (!sizesAsked || input.fileToolsAsked) && f.kept.count && sf?.count && sf.byTool?.length > 1 && sf.byTool.every(item => Number.isSafeInteger(item.count))) {
        countsChart(sf.byTool.map(item => ({ k: item.tool, n: item.count })), "Tool", "Results saved to a file",
            `${sentenceCase(fileShare)} had results saved to a file`, "Saved results by tool");
    }
    const yes = input.copilotYesNo && asked.has("file") && !sizeFinding ? (sf.count ? "Yes: " : unknownFiles || f.notKept.count ? "None confirmed: " : "No: ") : "";
    // The limits Copilot recorded: results over the large-result limit go to a file; the context window is how much the chat can hold.
    const lim = f.limits;
    if (asked.has("limits") && f.kept.count) parts.push([lim?.largeResult?.length ? `**Large-result limit:** ${lim.largeResult.join(" or ")} (Copilot puts results over this in a file instead of in the chat).` : "**Large-result limit:** Copilot recorded none for these calls.",
        !input.fileLimitOnly && (lim?.contextWindow?.length ? `**Context window:** ${lim.contextWindow.map(size => String(size).replace(/ tokens$/, "")).join(" or ")} tokens.` : "**Context window:** Copilot recorded none for these calls."),
        !input.fileLimitOnly && lim?.recorded?.of && `Copilot recorded at least one limit for ${amount(lim.recorded)} of the calls with its details.`].filter(Boolean).join("\n"));
    const fileMeaning = sizeFinding || asked.has("limits") && lim?.largeResult?.length ? null : sf?.meaning;
    if (asked.has("file") && f.kept.count && sf?.count && fileMeaning && !yes) parts.push(fileMeaning);
    if (asked.has("file") && f.kept.count && sf && (!sizesAsked || input.fileDetailsAsked)) parts.push(sf.count ? [`${yes}**Saved to a file instead of shown in the chat:** ${fileShare}.`,
        ...(sf.byTool?.length > 1 ? sf.byTool.map(item => `- ${item.tool}: ${pct(item.count, sf.count)}% (${item.count} of ${sf.count})`) : sf.byTool?.length ? [`- All ${sf.byTool[0].tool}`] : []),
        !sizesAsked && (fileSizes ? `Sizes: ${fileSizes}`
            : sf.sizes === null && "File sizes were not recorded."),
        !sizesAsked && (chatSizes ? `${sf.sizes ? "Those sizes are the full results in the files. " : ""}The text those calls left in the chat: ${chatSizes}`
            : sf.inChat === null ? `${sf.sizes ? "Those sizes are the full results in the files; " : ""}WIRE didn't measure the text those calls left in the chat.`
            : sf.sizes && "Those sizes are the full results in the files, not text in the chat."),
        ...(sf.examples?.length ? [sf.examples.length < sf.count ? "Examples of calls with saved results:" : "Calls with saved results:",
            ...sf.examples.map(call => `- ${call.tool}, ${call.started ?? "start time not recorded"} · [Open in WIRE](${call.evidenceUrl})`)] : []),
        yes && fileMeaning].filter(Boolean).join("\n") : `${yes}**Saved to a file instead of shown in the chat:** ${unknownFiles ? `0 confirmed among ${sf.of} calls` : `none, 0% (0) of the ${plural(sf.of, "call")} with Copilot's details`}.`);
    const measured = fl?.measured?.of ? ` (Copilot recorded it for ${amount(fl.measured)} of the calls with its details)` : "";
    if (asked.has("file") && !sizesAsked && !asked.has("context") && f.kept.count && sf?.count && fl?.measured?.count) parts.push(`How full the chat was is a separate reading: median ${fl.median}, highest ${fl.highest} when a call finished`
        + measured + ".");
    if (asked.has("context") && f.kept.count) parts.push(fl.measured.count ? `**How full the chat was when a call finished:** median ${fl.median}, highest ${fl.highest}; over half full for ${fl.overHalf.text} of the ${plural(fl.measured.count, "call")} measured`
        + measured + "."
        : "**How full the chat was:** Copilot recorded it for none of these calls.");
    if (asked.has("failure")) parts.push(!fa.calls ? "**Copilot's failure types:** no Work IQ tool call failed." : !fa.kept.count ? `**Copilot's failure types:** WIRE read all ${plural(fa.calls, "failed call")} before it kept Copilot's details.`
        : [`**Copilot's failure types**, of the ${plural(fa.kept.count, "failed call")} with Copilot's details${fa.kept.count < fa.calls ? ` (WIRE read ${fa.calls - fa.kept.count} more before it kept them)` : ""}:`,
            ...fa.byType.map(type => `- ${type.label}: ${of(type.count, fa.kept.count)}`),
            ...(fa.withCopilotRecord.count < fa.kept.count ? [`- No failure type recorded: ${of(fa.kept.count - fa.withCopilotRecord.count, fa.kept.count)}`] : [])].join("\n"));
    const chatsLine = what => `**${what} at chat start**, of the ${plural(ch.kept.count, "chat")} whose setup WIRE kept${ch.notKept.count ? ` (WIRE read ${plural(ch.notKept.count, "more chat")} before it kept their setup)` : ""}:`;
    if ((asked.has("version") || asked.has("effort")) && !ch.kept.count) parts.push(`WIRE read all ${plural(ch.count, "chat")} before it kept their setup, so it has no Copilot version or effort for them.`);
    else {
        if (asked.has("version")) parts.push([chatsLine("Copilot version"), ...ch.copilotVersions.map(item =>
            `- ${item.label}: ${Number.isInteger(item.count) && item.of ? `${pct(item.count, item.of)}% (${item.count} of ${item.of})` : item.text}`)].join("\n"));
        if (asked.has("effort")) parts.push([chatsLine("Effort setting"), ...ch.effort.map(item => `- ${item.label}: ${item.text}`),
            ...(ch.effortByModel?.length ? ["By model:", ...ch.effortByModel.map(item => `- ${item.model} (${plural(item.interactions, "interaction")}): ${[...item.effort.map(e => `${e.label} ${e.text}`), item.notKept.count ? `setup not kept ${item.notKept.text}` : null].filter(Boolean).join(", ")}`)] : [])].join("\n"));
    }
    if (yes && asked.has("file") && f.kept.count) { const at = parts.findIndex(part => part.startsWith(yes)); if (at > 1) parts.splice(1, 0, ...parts.splice(at, 1)); }
    // Copilot's per-request experiment signal: shares out of the calls WIRE kept Copilot's details for, the calls it read before then named
    // apart. Copilot never records which experiment, and "not marked" never rules one out.
    if (asked.has("experiment")) {
        const ex = f.experimentSignal, kept = f.kept?.count;
        const measured = Number.isSafeInteger(f.calls) && f.calls > 0 && Number.isSafeInteger(kept) && kept >= 0 && f.kept.of === f.calls && f.notKept?.of === f.calls
            && Number.isSafeInteger(f.notKept.count) && f.notKept.count >= 0 && kept + f.notKept.count === f.calls;
        const missing = measured ? `Details not kept: ${amount(f.notKept)} of all Work IQ tool calls` : "Details not kept: unknown";
        if (!ex) parts.push("This WIRE doesn't keep Copilot's experiment signal for Work IQ calls.");
        else if (f.calls === 0) parts.push("No Work IQ tool calls to check for an experiment signal.");
        else if (kept === 0) parts.push(`${missing}. WIRE can't measure the experiment signal without those details.`);
        else {
            const states = [ex.on, ex.offOrNotReported, ex.notAvailable];
            const known = kept > 0 && states.every(item => item?.of === kept && Number.isSafeInteger(item.count) && item.count >= 0)
                && states.reduce((sum, item) => sum + item.count, 0) === kept;
            const title = known ? `${amount(ex.on)} of calls with kept details had a positive experiment signal` : "The experiment signal breakdown is unavailable";
            const contrast = input.signalCoverageAsked && known && measured
                && `${amount({ count: ex.offOrNotReported.count + ex.notAvailable.count, of: kept })} of calls with kept details had no positive experiment signal recorded`;
            if (known && measured && !base.chartBlock) {
                const rows = [{ k: "Signal present", n: ex.on.count }, { k: "Off or not reported", n: ex.offOrNotReported.count },
                    { k: "No signal recorded", n: ex.notAvailable.count }, { k: "Details not kept", n: f.notKept.count }];
                countsChart(rows, "Signal or coverage", "Work IQ tool calls", contrast || title,
                    `Details kept for ${amount(f.kept)} of all Work IQ tool calls; not kept for ${amount(f.notKept)}`);
            }
            parts.push([contrast ? `${contrast}; separately, WIRE didn't keep details for ${amount(f.notKept)} of all Work IQ tool calls.` : `${title}.`,
                contrast && `- Signal present: ${amount(ex.on)}`, known && `- Off or not reported: ${amount(ex.offOrNotReported)}`,
                known && `- No signal recorded: ${amount(ex.notAvailable)}`, !contrast && `- ${missing}`,
                "The signal doesn't prove participation or assignment to an experiment. Copilot doesn't record which experiment. No positive signal doesn't rule one out."].filter(Boolean).join("\n"));
        }
    }
    return { ...base, answerBlock: [...parts, coverageLine].filter(Boolean).join("\n\n"), mustContain: [...parts.join("\n").matchAll(/\d+(?:\.\d+)?% \(\d[\d,]*(?: of \d[\d,]*)?\)/g)].map(match => match[0]).slice(0, 6),
        // The answer's finding for the closing sentence: the first figure after the reading and coverage lines, never coverage itself. A
        // finding that is one item of a list (each Copilot version, each effort setting) is the whole list under its heading, never one item.
        ...((finding => finding && { finding })((() => {
            if (sizeFinding) return sizeFinding;
            const plainLine = line => line.replace(/\*\*/g, "").replace(/^[-•]\s*/, "").trim();
            if (asked.has("file") && sf?.count && sf.meaning) {
                const cause = sf.meaning.split(/(?<=\.)\s/)[0].replace(/\.$/, "");
                return `${unknownFiles ? fileShare : `${sf.text} of ${sf.of} calls with Copilot's details`} had results saved to files: ${cause}`;
            }
            for (const part of parts.slice(1)) {
                const lines = part.split("\n"), at = lines.findIndex(line => /\d+(?:\.\d+)?% \(/.test(line));
                if (at < 0) continue;
                const items = lines.filter(line => /^- /.test(line));
                return /^- /.test(lines[at]) && (items.length > 1 || asked.has("version")) && at > 0 && /:\s*$/.test(lines[0]) ? `${plainLine(lines[0]).replace(/:\s*$/, "")}: ${items.map(line => plainLine(line).replace(/:\s/, " ")).join(", ")}` : plainLine(lines[at]);
            }
            return null;
        })())) };
}
// Whether a breakdown group is the model the question names ("when Claude Opus 5.6 was answering").
const plainWords = text => String(text ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
const namedModel = (input, group) => Boolean(input?.modelWords && group?.label && plainWords(input.modelWords).includes(plainWords(group.label)));
// How a request ran, from WIRE's run reading: given only when asked, in WIRE's words, never a cause of the agent's own.
// The one thing WIRE can say to a question about the model's reasoning: what it records instead.
const REASONING_LINE = "WIRE records what Copilot did in this request (the skills it loaded and the Work IQ calls it made, in order), not the model's reasoning or why it chose to call Work IQ.";
const RUN_FACTS = "When the user asks how this request ended, who stopped or ended it, whether Copilot trimmed (compacted) the chat history, whether the model was switched, whether Copilot hit an error or warning, whether a sub-agent failed or was cancelled, which skill Copilot loaded, or which agent made a call: "
    + "give the matching lines of `runLines` as written (only a completed main-chat trim lists later calls; keep failed and unresolved attempts and sub-agent changes distinct; an error's IDs belong to that error, never to a Work IQ call), and each call's `agent` and `endedBy` as written. "
    + "A skill counts as loaded only when `runLines` lists it: one loaded for this request is said apart from one loaded earlier in the chat, and never tied to a particular call. A load doesn't prove use. Give each matching line once, without a paraphrase before it. "
    + "A skill that's installed but not listed wasn't recorded as loaded, and instructions read another way, such as a WIRE guide fetched when a skill couldn't load, aren't a load. "
    + "For a call's relationship to an earlier fetch, use `fetchPattern.plain.repeat` and `sequence`. Without a repeat reading, say WIRE can't tell. Its own `nextPage` describes what could follow, never what it followed. "
    + "Who ended it is only what Copilot recorded (you, Copilot, the model service, an MCP server, the Work IQ server or the network); \"Not recorded\" and \"Not kept\" are said as such, never as none or a guess. "
    + "An ending marked as WIRE's reading of the order of events is said that way, with no cause.";
// The heading over each source's Work IQ plugin in a collection status answer about it.
const WORKIQ_HEAD = "**Work IQ plugin by source, as WIRE's collection checks recorded it:**";
// A request's ID list with its failed calls first, beside the usual one: used when IDs were asked for and it fits as well.
export const supportList = Symbol("the ID list with failed calls first");
export function requestIds(text) {
    const lines = text.split("\n").map(line => line.replace(/^- /, "").trim());
    // Only failed calls come before the session ID, so their IDs for support lead here too, or that none was recorded.
    const session = lines.findIndex(line => line.startsWith("Copilot session ID:"));
    const support = lines.slice(0, Math.max(session, 0)).filter(line => /; Work IQ request ID for support: \S+$/.test(line))
        .map(line => `${line.slice(0, line.indexOf(": "))}: failed, ${line.slice(line.lastIndexOf("; ") + 2)}`);
    if (session > 0) return [...(support.length ? support : ["No Work IQ request ID was recorded for the failed calls"]), lines[session]].join("; ");
    const withId = lines.filter(line => /Work IQ request ID [0-9a-f-]{8,}/i.test(line)).map(line => `${line.slice(0, line.indexOf(": "))}: ${/Work IQ request ID [0-9a-f-]+/i.exec(line)[0]}`);
    return [lines[0], ...withId].filter(Boolean).join("; ");
}

const NO_NOTE = "Copilot's note: none in WIRE";
function callSequence(calls, { entriesAsked: includeEntries, usualWords }) {
    const outcomes = { success: "completed", failure: "failed", partial: "partly completed", transport: "Tool connection failed", unknown: "no result recorded" };
    const noted = !usualWords && calls.some(call => call.copilotIntention);
    return [...calls].sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? ""))).map(call => {
        const status = call.httpStatus == null ? "no call HTTP status recorded" : `call HTTP ${call.httpStatus}`;
        const title = [call.tool, call.operation, call.outcome === "failure" ? callTiming(call) : call.started ?? "start time unknown", outcomes[call.outcome] ?? "outcome unknown", status, call.duration,
            call.copilotIntention ? `Copilot's note: "${call.copilotIntention}"` : noted && NO_NOTE].filter(Boolean).join(" · ");
        if (!includeEntries) return `- ${title}`;
        const entries = (call.returnedEntries ?? []).map(entry => {
            const diagnostic = entry.diagnostic;
            const facts = [entry.service, entry.operation, entry.operationSource && `(${entry.operationSource})`,
                entry.httpStatus == null ? "no entry HTTP status recorded" : `HTTP ${entry.httpStatus}`, entry.errorCode,
                diagnostic?.code && `diagnostic code ${diagnostic.code}`, diagnostic?.httpStatus && `diagnostic HTTP ${diagnostic.httpStatus}`,
                entrySays(diagnostic)].filter(Boolean);
            return `  - Returned entry: ${facts.join(" · ")}`;
        });
        return [`- ${title}`, ...entries].join("\n");
    }).join("\n");
}

function endingLines(lines) {
    return lines?.split(/\n(?=- )/).filter(line => /^- (How it (ended|ran)|Who ended it|Copilot chat errors|Copilot warnings|Sub-agents that didn't finish):/.test(line)).join("\n");
}
const endingWithCalls = result => { const lines = endingLines(result.runLines); return lines && [lines, callsEndedLine(result.calls)].filter(Boolean).join("\n"); };
// How a request ended accounts for its Work IQ calls too: none failed is said, never left for the reader to assume.
function callsEndedLine(calls) {
    if (!Array.isArray(calls)) return null;
    if (!calls.length) return "- Work IQ tool calls in this request: none recorded";
    const share = n => `${pct(n, calls.length)}% (${n} of ${calls.length})`;
    const count = outcome => calls.filter(call => call?.outcome === outcome).length;
    const other = { partial: "partly completed", transport: "received no response because the connection failed", unknown: "with no result recorded" };
    const rest = calls.length - count("success") - count("failure") - Object.keys(other).reduce((n, key) => n + count(key), 0);
    return `- Work IQ tool calls in this request: ${[`${share(count("success"))} completed`, count("failure") ? `${share(count("failure"))} failed` : "none failed",
        ...Object.entries(other).filter(([key]) => count(key)).map(([key, words]) => `${share(count(key))} ${words}`), rest && `${share(rest)} with another outcome`].filter(Boolean).join("; ")}`;
}

export function repeatReading(item) {
    const { match, success } = item;
    const timing = ({ run, tied, ended }, started, afterPeriod) => [
        run && `run ${run}`, tied ? `starts tied at ${started}` : `started ${started}`,
        ended ? `${tied ? "all " : ""}ended ${ended}` : "finish unknown", afterPeriod && "after the period asked about",
    ].filter(Boolean).join(", ");
    const label = match.tied ? "First confirmed matches" : item.firstRepeat === "unknown" ? "First confirmed match" : "First match";
    const outcome = item.firstRepeat === "unknown" ? "first outcome unknown" : item.firstRepeat;
    const first = `${label}: ${timing(match, item.repeatedAt, item.afterPeriod)} (${item.after} between starts); ${outcome}.`;
    if (success?.sameStart) {
        if (!match.tied) return `${first} This match completed.`;
        // The finish of the ones that completed, unless every match that started then shares the one already given.
        if (success.tied) return `${first} Multiple matches at that time completed${match.ended ? "" : success.ended ? `, all ended ${success.ended}` : " (finish unknown)"}.`;
        return `${first} ${success.run ? `Run ${success.run}` : "One match"} at that time completed (${success.ended ? `ended ${success.ended}` : "finish unknown"}).`;
    }
    if (success) {
        const qualifier = success.orderUnknown ? "confirmed " : "";
        const which = success.tied ? `Earliest ${qualifier}matches` : `First ${qualifier}match`;
        return `${first} ${which} that completed: ${timing(success, success.started, success.afterPeriod)}.`;
    }
    if (item.firstRepeat === "completed") return first;
    return `${first} ${item.laterCompleted === false ? "No later repeat completed." : "Later completion unknown."}`;
}

// Each failed call, when it was first tried again (later call to the same tool and operation in its chat) and how that went.
function repeatLines({ each, eachMore }) {
    if (!each?.length) return null;
    const lines = each.map(item => `- ${[item.tool, item.operation].filter(Boolean).join(" ")}${item.run ? ` (run ${item.run})` : ""}, ${item.timing}: `
        + (item.tried === "yes" ? repeatReading(item)
            : item.tried === "no" ? "not tried again in that chat." : "WIRE can't tell whether it was tried again.")
        + (item.evidenceUrl ? ` [Open in WIRE](${item.evidenceUrl})` : ""));
    return ["**Each failed call:**", ...lines, ...(eachMore ? [`- ${eachMore} more failed call${eachMore === 1 ? "" : "s"}: ask about one tool or day to list them.`] : [])].join("\n");
}

function failedCallReading(counts, scope) {
    const { failed, repeated, completed, matchUnknown, completionUnknown, firstCompleted, firstFailed } = counts;
    const share = (n, of = failed, unit = "") => `${pct(n, of)}% (${n} of ${of}${unit})`;
    const known = firstCompleted + firstFailed;
    if (matchUnknown === failed) {
        const unknown = "WIRE couldn't tell whether any failed call had a later match.";
        const detail = "The chat, operation or timing needed to match calls is missing or unclear.";
        return { finding: `${scope}: ${unknown}`, detail, opening: `${unknown} ${scope}.\n\n${detail}` };
    }
    const match = `${matchUnknown ? "at least " : ""}${share(repeated, failed, failed === 1 ? " failed call" : " failed calls")}`;
    const done = `${completionUnknown ? "at least " : ""}${share(completed)}`;
    const lead = `${match} had a later match for the same tool and operation in that chat${counts.readThrough ? `, in the period or after it through ${label(counts.readThrough)}` : ""}`;
    const eventual = completionUnknown && !completed ? "no later completion was confirmed" : `for ${done} a later match completed`;
    const first = known ? `the first later match completed in ${share(firstCompleted, known)} of the matches with a known first outcome`
        : repeated ? "the first later match's outcome is unknown" : null;
    const gaps = [matchUnknown && `later match for ${share(matchUnknown)}`, completionUnknown && `later completion for ${share(completionUnknown)}`,
        repeated > known && `first outcome for ${share(repeated - known, repeated)} of the confirmed matches`].filter(Boolean);
    const detail = [
        [known && `- **First matching call:** ${share(firstCompleted, known)} completed among those with a known outcome.`,
            // "Tried again" reaches past a past period: say how many first repeats came after it, and through when WIRE read.
            counts.afterPeriod && `- **After the period:** ${share(counts.afterPeriod, repeated)} of the matched calls had their first match after it${counts.readThrough ? `, read through ${label(counts.readThrough)}` : ""}.`].filter(Boolean).join("\n"),
        gaps.length && `**Unknown:** ${gaps.join("; ")}.`,
        repeated && "A repeat isn't necessarily the next thing that happened, or deliberate. Completion doesn't prove the requested item succeeded.",
    ].filter(Boolean).join("\n\n");
    return { finding: `${scope}: ${[lead, eventual, first].filter(Boolean).join("; ")}.`, detail, opening: `${sentenceCase(lead)}; ${eventual}. ${scope}.\n\n${detail}` };
}

// A call in a focused lookup still needs its own evidence, not a second diagnosis of the whole request.
export function selectedFailureFor(input, interactionId, calls) {
    const id = interactionId && input.bookmarkedFailure?.interactionId === interactionId ? input.bookmarkedFailure.toolCallId : input.selectedFailureId;
    if (!id) return null;
    const matches = calls.filter(call => call.toolCallId === id);
    return { id, call: matches.length === 1 && matches[0].outcome === "failure" ? matches[0] : null };
}
function callContext(result, failed, shownIds) {
    const lines = failed.map(call => {
        const fact = result.failureFacts?.failures?.find(entry => entry.toolCallIds?.includes(call.toolCallId));
        const message = call.failure?.message ?? fact?.message;
        const item = { message, [ADVICE]: groupAdvice([call]), ...call.failure, ...groupWords([call]), kindTitle: call.failureTitle, copilotFailure: call.copilotFacts?.plain?.copilotFailure, httpStatus: call.httpStatus ?? fact?.status, codes: call.failure?.codes ?? fact?.codes,
            requestId: call.failure?.requestId ?? (fact?.toolCallIds?.length === 1 ? fact.requestId : null),
            recorded: message ?? call.failure?.summary ?? denial(missingText(call.failure?.messageStatus ?? fact?.messageStatus), [call]), kind: fact?.kind };
        const value = says(item);
        const start = !call.ended && call.started && shownIds && shownIds.includes(`- ${call.tool}, ${call.started}: `) ? null : callTiming(call);
        return `- ${[call.tool, call.operation, start].filter(Boolean).join(" · ")}: ${owned(item, codesBefore(item, value) + value, (wordless(item) ? " (no error message recorded)" : "") + (item.httpStatus == null ? " (no call HTTP status recorded)" : "")
            + (!item.requestId && !GUID.test(value) ? " (no Work IQ request ID recorded)" : ""))} · ${repeatRiskAndIds(item)}`;
    });
    return [result.request, ...lines, result.evidenceUrl && `[Open in WIRE](${result.evidenceUrl})`].filter(Boolean).join("\n");
}
function experimentFinding(result) {
    if (!result.experimentLines) return null;
    if (!result.experimentLines.includes("\n")) return result.experimentLines.replace(/^- /, "").replace(/\. /g, "; ");
    const positive = result.calls?.some(call => call.copilotFacts?.experimentSignal === "on");
    return `Copilot's experiment signals vary across calls${positive ? " and at least one was positive" : ""}; the record doesn't identify a specific experiment.`;
}
const RESULT_FACTS = "Use responseTiming only for elapsed time from the prompt to the final response. Never add call times or infer a missing interval. "
    + "returnedTextBytes measures text the call put in chat. When savedToFile is true, originalBytes measures the separate full result. Give bytes, never a token estimate. "
    + "Keep returnedEntries under their own parent tool and start time. Give each entry's service, operation, HTTP status and durationMs separately. A single call target is inherited, not a returned path. "
    + "Keep each entry's errorCode and permitted diagnostic with that entry. Quote the recorded message as given or name its exclusion. If reported and diagnostic codes or statuses disagree, label both without choosing one. "
    + "A tool can complete with an error entry or fail with successful entries. Never copy times, services or statuses between them. Null means unavailable, zero is measured. An empty list means no entries were recorded. Explicitly note any omitted entries.";
function cardDetails(input) {
    return [
        (input.elapsedAsked || input.textSizeAsked || input.entriesAsked) && RESULT_FACTS,
        input.requestContextAsked && `Use requestContext for the prompt; its author says who sent it, as written.${input.usualWords ? "" : " If asked which chat, give its chat once, as written."}` + " Partial sizes are lower bounds. Only promptRecordedAt dates the prompt. Keep the card clock and call link separate.",
        input.requestContextAsked && input.idsAsked && "For a same-chat, same-day follow-up, pass requestContext.chatDay unchanged to wire_query, with the requested measure. If absent or null, say the scope can't be verified; never substitute a Copilot session ID, card date or broader search. Don't print filter keys.",
        input.completionAsked && "Separate the call's end, recorded completion event, reported outcome and execution success from how the request ended. A missing reference doesn't prove the call never finished.",
        input.replyAvailabilityAsked && "Use replyAvailability. An elapsed time doesn't prove a saved reply or its timestamp.",
        (input.entriesAsked || input.resultMetadataAsked) && "Give supplied and retained counts separately. Keep conflicting statuses and exclusions. Requested targets or sources don't prove which services ran or identify entries by position. directlyObserved refers only to direct HTTP observation.",
        input.modelDetailsAsked && "Use linkedModel and effortUsed for each call, and effortCounts for measured model calls. Keep partial counts partial. Never infer a link from the response model.",
        input.usageDetailsAsked && "Gross input includes cache reads. Keep model steps separate from added input and toolTokens. Count a shared requestingModelCharge once, never as tool usage. Don't estimate missing amounts.",
    ].filter(Boolean).join(" ");
}
function elapsedLine(timing) {
    if (timing?.status === "measured") return `Prompt to final response: ${timing.durationMs.toLocaleString("en-US")} ms.`;
    return timing?.status === "error" ? "WIRE couldn't verify the time from prompt to final response." : "Time from prompt to final response: unavailable.";
}
const unkeptLine = input => input.unkeptClock === "only" ? "WIRE can't verify whether the computer's clock was accurate."
    : input.unkeptClock === "also" ? "WIRE didn't record those settings or verify the computer's clock."
    : "WIRE didn't record those settings.";
const FAILURE_CLOCK = "The exact failure time was not recorded separately; label a recorded timestamp as the call start or end.";
function failureTiming(input, result) {
    const calls = result.calls ?? [];
    const selected = selectedFailureFor(input, result.interactionId, calls);
    const failures = selected ? [selected.call].filter(Boolean) : calls.filter(call => call.outcome === "failure");
    if (failures.length !== 1) return null;
    const [call] = failures, offsets = call.promptOffsets;
    const interval = !offsets ? "WIRE can't verify how far into the request the failed call ran"
        : offsets.endMs === null ? `The failed call started ${offsets.startMs / 1000} s after the prompt; the end is unavailable`
        : `The failed call started ${offsets.startMs / 1000} s and ended ${offsets.endMs / 1000} s after the prompt`;
    const opening = `${interval}; the exact failure instant was not recorded.`;
    const entries = returnedEntries(call);
    const failureContext = [`${timeZoneName(result.timeZone)}:${offsets ? ` prompt recorded ${offsets.prompt}` : ""}`,
        callContext(result, failures), entries?.messageKept && entries.text].filter(Boolean).join("\n");
    return { opening, finding: opening, failureContext, ...(offsets?.endMs != null && { failureInterval: interval }),
        ...(input.idsAsked && { idLines: result.idLines }),
        ...(input.chatErrorsAsked && { chatErrors: result.idLines?.split("\n").filter(line => /^- Copilot chat errors?\b/.test(line)).join("\n") }),
        ...(input.runAsked && { runLines: result.runLines, runEnding: result.runEnding }),
        ...(input.workIqAsked && { workIq: result.workIq }),
        ...(input.unkeptAsked && { unkept: unkeptLine(input) }),
        ...(input.experimentAsked && { experimentLines: result.experimentLines }),
        ...(input.reasoningAsked && { reasoningLine: REASONING_LINE, callLines: callSequence(failures, input) }),
        reply: "Give opening then failureContext in full, with the link. Include every requested detail and label identifiers as given. For support use the recorded call boundaries, time zone and Work IQ request ID, not the local link.",
        present: ["Only the supplied offsets measure time from the linked prompt. A card label can omit seconds. Never infer an absent boundary from duration or the final reply. Keep returned entry status separate from the call's status.",
            cardDetails(input), input.workIqAsked && WORKIQ_SETTINGS].filter(Boolean).join(" ") };
}
function movementAnswer(input, result) {
    const { a, b, groupBy, groupChange: change } = result;
    const dates = comparisonDates(a, b), counted = comparedScope(result), within = counted && ` (${counted})`;
    const unit = { tool: "tool", workload: "service", endpoint: "operation" }[groupBy ?? input.groupBy ?? "tool"];
    const single = change?.status === "complete" && change.compared === 1;
    const scope = `${timeZoneName(a.period.timeZone)}.${single ? "" : ` Only ${unit}s with calls in both periods can be compared.`}`;
    const reading = `${dates(a)} against ${dates(b)}, ${scope}`;
    const down = input.movement === "largestDecline";
    const match = change?.[input.movement];
    const none = change?.status !== "complete" ? `The full breakdown isn't available, so WIRE can't rank the changes${within}.`
        : !change.compared ? `No ${unit} had calls in both periods${within}.` : single ? `Only one ${unit} was comparable${within}; its success rate did not change.`
        : `No comparable ${unit}'s success rate ${down ? "declined" : "rose"}${within}.`;
    const other = change?.[down ? "largestRise" : "largestDecline"];
    const rank = change?.status === "complete" ? match ?? (change.compared === 1 ? other : null) : null;
    const groups = rank?.groups ?? [];
    const tie = rank?.tied > 1 ? `${rank.tied} ${unit}s tied${rank.moreTied ? `; ${rank.moreTied} more not shown` : ""}.` : null;
    const samples = groups.flatMap(g => [a, b].flatMap((side, i) => {
        const { calls } = i ? g.b : g.a;
        return calls < TOO_FEW ? [`${groups.length > 1 ? `${g.label}, ` : ""}${dates(side)}: ${calls} call${calls === 1 ? "" : "s"}`] : [];
    }));
    const warning = samples.length ? `too few calls to judge reliability (${samples.join("; ")})` : "";
    const one = single && groups[0];
    const rate = side => `${side.successPercent}% (${side.succeeded} of ${side.calls})`;
    const gap = one && `${rank.points < 0 ? "down" : "up"} ${Math.abs(rank.points)} percentage points${match ? "" : down ? " instead of declining" : " instead of rising"}`;
    const measured = one ? `Only one ${unit} was comparable: ${one.label}'s success rate was ${gap}, from ${rate(one.a)} to ${rate(one.b)}${b.openDay ? " so far" : ""}`
        : groups.length ? [tie, ...groups.map(g => g.line)].filter(Boolean).join(" ") : none;
    const finding = [groups.length ? `${measured.replace(/\.$/, "")}${within}` : measured, warning].filter(Boolean).join("; ");
    const links = [a, b].map(side => side.wireUrl && viewDates(side.wireUrl) && `[Open ${viewDates(side.wireUrl)} in WIRE](${side.wireUrl})`).filter(Boolean);
    const title = one ? `Only comparable ${unit}: ${one.label}, ${gap} from ${rate(one.a)} to ${rate(one.b)}`
        : match ? `${rank.tied > 1 ? `${rank.tied} ${unit}s tied` : groups[0].label}: ${Math.abs(rank.points)} percentage points ${down ? "lower" : "higher"}` : none;
    const subtitle = [counted && `${sentenceCase(counted)}.`, reading, warning && sentenceCase(warning)].filter(Boolean).join(" ");
    const chart = one ? rateBlock([dates(a), dates(b)], [one.a.successPercent, one.b.successPercent], title, subtitle)
        : groups.length ? groupedBlock(groups.flatMap(g => [a, b].map((side, i) => ({ k: g.label, series: dates(side), n: (i ? g.b : g.a).successPercent }))),
            "Percentage", "Success rate (%)", "Period", title, subtitle, sentenceCase(unit)) : null;
    return { finding, answerBlock: [`${finding.replace(/\.$/, "")}. ${one || !groups.length || a.openDay || b.openDay ? reading : scope}`, result.hidden?.some && HIDDEN_SCOPE, ...links].filter(Boolean).join("\n\n"), chartBlock: chart, noChart: !chart,
        answer: "Give the observed change and both rates as written, not a judgement about reliability or a comparison of overall totals." };
}
// The Work IQ plugin lines are Copilot's settings read at WIRE's checks: reading them never probes the configured server.
const WORKIQ_SETTINGS = "These lines are Copilot's Work IQ settings as WIRE read them at its checks; reading them doesn't contact or test the configured server. Never say from them that it is or was reachable, connected, up or working, or which server handled a call. Matching readings don't rule out a change between checks. For a past call's outcome use its interaction card, not Collection status. A call that failed on Copilot's side, was blocked or didn't finish doesn't show the Work IQ service was reached.";
const COMPARE_SETTINGS = "Compare the request's call-start settings only with the latest recorded check for the same source in `workIqLines`. "
    + "Lead and close with the observed difference, or say the readings match without ruling out changes between checks. If either reading is missing, say what is unknown. "
    + "Keep both evidence links and check times. Don't use another source or the chat's starting effort as evidence about this request. " + WORKIQ_SETTINGS;
function sourceState(source) {
    if (!source) return "status not reported";
    if (source.approved === false) {
        const found = source.detected;
        if (found === undefined) return "not approved";
        const detection = found === null ? "detection pending" : found.available === true ? "detected"
            : found.reason === "wsl-not-running" ? "WSL isn't running"
            : found.reason === "wsl-unavailable" ? "couldn't check WSL"
            : found.available === false ? "not found" : "detection unknown";
        return `${detection}, not approved`;
    }
    if (source.approved !== true) return "approval not reported";
    if (source.paused || source.state === "paused") return "approved, paused";
    switch (source.state) {
        case "available": return "approved and available";
        case "pending": return "approved, check pending";
        case "not-running": return "approved, WSL isn't running";
        case "unavailable": return "approved, folder unavailable";
        case "app-list-incomplete": return "approved, waiting for the app's chat list";
        default: return "approved, availability unknown";
    }
}
// A pending chat can also be readable, so those counts can't establish a full read.
function fullyReadChats(coverage) {
    const { eligible, readable, limited, unavailable, pending } = coverage ?? {};
    if (pending !== 0 || ![eligible, readable, limited, unavailable].every(n => Number.isSafeInteger(n) && n >= 0)
        || readable + unavailable !== eligible || limited > readable) return null;
    return readable - limited;
}

const guides = {
    wire_find_failures(input, result) {
        const period = result.period;
        // A short period with almost no calls: WIRE's last 7 days are the other reading of the user's words. Answered in full
        // (it had failures), it isn't offered again as a prompt, and the next prompts follow those 7 days, not the near-empty period.
        const week = result.lastSevenDays, answered = week?.groups?.length ? week : null;
        const asked = answered ?? period;
        // A tool or service the question named stays in every prompt that follows it.
        const calls = callsOf(input, result), wide = scoped(input, result);
        const failures = `What failed in ${wide ? `my ${calls}` : "Work IQ"} ${when(period.from, period.to)}?`;
        const alternatives = [
            asked.from !== asked.to && { reading: "interactions with any problem, counted per day", prompt: wide ? `How did problems in my ${calls} trend ${when(asked.from, asked.to)}?` : `How did my Work IQ problems trend ${when(asked.from, asked.to)}?` },
            // Never a prompt whose answer WIRE already gave as none.
            (answered || result.totals?.noResultRecorded !== 0) && { reading: "calls that have no recorded result", prompt: `Which ${calls} had no recorded result ${when(asked.from, asked.to)}?` },
            calendarWeek(input, period, week => `What failed in ${wide ? `my ${calls}` : "Work IQ"} ${when(week.from, week.to)}?`),
        ].filter(Boolean);
        const top = (answered ?? result).groups?.[0];
        const n = span(asked);
        const prior = n && { from: shift(asked.from, -n), to: shift(asked.from, -1) };
        const dates = sideRange(prior, asked);
        const compare = n && `Compare ${wide ? `the reliability of my ${calls}` : "my Work IQ reliability"} ${n === 1 ? "on" : "from"} ${dates(prior)} with ${dates(asked)}.`;
        const weekPrompt = week && !answered && `What failed in ${wide ? `my ${calls}` : "Work IQ"} ${when(week.from, week.to)}?`;
        if (weekPrompt) alternatives.unshift({ reading: `the last 7 days, including today (${range(week)})`, prompt: weekPrompt });
        // `partsReading` already gives this period's count when the last 7 days answer in full.
        const had = answered || !Number.isSafeInteger(result.totals?.calls) ? "" : `This period had ${result.totals.calls ? `${result.totals.calls} Work IQ tool call${result.totals.calls === 1 ? "" : "s"}` : readZero(result)}, so `;
        const weekLine = !week?.calls ? "" : ` ${had}WIRE's last 7 days (${range(week)}) are the other reading of the user's words, `
            + (week.groups?.length ? "answered in full: open with `partsReading` as written, once, as the only reading line, then every part as its `line`, as for any failure answer."
                : `from \`lastSevenDays\`: ${week.failedPhrase}, with its prompt.`);
        // Nothing failed: the answer is that, in one ready line (with the last 7 days when they're the other reading), and none of a
        // failure answer's sections, so no line is left to fill with what WIRE didn't record.
        const calls0 = result.totals?.calls ?? 0;
        const datesRead = rolling(input, period, result);
        const open = result.openDay && !datesRead.includes("so far") ? " (so far)" : "";
        const scope = `Failed Work IQ tool calls${scopeOf(input, result)}, ${range(period)}, ${timeZoneName(period.timeZone)}${open}${datesRead}.`;
        const went = input.reportAsked || input.valueAsked || input.unkeptAsked || outcomesExcludeSuccess(result) ? null : howTheyWent(result.totals, Boolean(result.hidden));
        const noneLine = calls0 && result.totals?.failed === 0 && !answered ? `0% (0 of ${calls0} ${result.hidden ? "visible " : ""}Work IQ tool call${calls0 === 1 ? "" : "s"}) ${went ?? "failed"}${scopeOf(input, result)}, ${range(period)}, ${timeZoneName(period.timeZone)}${open}${datesRead}.`
            + (week?.calls ? ` The last 7 days (${range(week)}): ${week.failed === 0 ? `none failed either, 0% (0 of ${week.calls} Work IQ tool call${week.calls === 1 ? "" : "s"})` : week.failedPhrase ?? "failure count unavailable"}.` : "") : null;
        if (noneLine) return {
            noneLine,
            present: "Start with `noneLine` as written. It includes the dates and scope. Keep the view link, unreadChats and nextBlock when supplied, without a second reading line, diagnosis or report.",
            reading: { interpretation: noneLine, alternatives: alternatives.filter(item => item.prompt !== weekPrompt) },
            readingRule: "The finding and scope are already together in noneLine. State it once.",
            suggestions: take([compare,
                `Which Work IQ tools did I use most ${when(asked.from, asked.to)}, and how well did each work?`]).filter(prompt => prompt !== failures),
        };
        // A report's findings also need their meaning and advice written out.
        const readyLines = !result.reportFindings && Boolean(result.groups?.length || result.otherGroups?.length || week?.groups?.length);
        return {
            // A counted 0 (never a missing count), here and in the last 7 days: nothing to explain, so no directions for explaining it.
            present: result.totals?.calls !== 0 || week?.calls ? `A failure with a code or message is never "unrecognized". ${readyLines ? BESIDE_LINES : DIAGNOSIS}${!result.failures ? "" : readyLines ? " Also, never say which groups have more detail or how details were chosen." : " Give every group the same sections; never say which groups have more detail or how details were chosen."} ${readyLines ? "If" : "Give every failure group its date or date range (its \`when\`), and if"} the result has \`chats\`, say which chats were counted. ${result.copilotNotes ? `${COPILOT_NOTES} ` : ""}${result.otherGroups ? "The smaller groups come as `otherParts`: each one's line written whole, under a short heading, with the same parts as the others; never an unnamed \"Other\"." : ""}${weekLine}` : null,
            reading: { interpretation: scope + (input.errorsAsked || input.overviewAsked && !week ? " The other reading is interactions with any problem." : ""), alternatives },
            suggestions: take([
                weekPrompt,
                // A one-day answer already explains that day's failures in full, so asking why one of them failed that day repeats the question.
                top && asked.from !== asked.to && `Why did ${top.tool} fail ${inside(dayOf(top.latest, period.timeZone), asked) ? `on ${inside(dayOf(top.latest, period.timeZone), asked)}` : when(asked.from, asked.to)}?`,
                compare,
                !top && `Which Work IQ tools did I use most ${when(asked.from, asked.to)}, and how well did each work?`,
            ]).filter(prompt => prompt !== failures),
        };
    },

    wire_query(input, result) {
        if (input.linkOnly && viewDates(result.wireUrl) && !result.asked) {
            const reading = `Work IQ activity${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}${rolling(input, result.period, result)}.`;
            return { countsOnly: true, noChart: true, answerBlock: `[Open ${viewDates(result.wireUrl)} in WIRE](${result.wireUrl}) ${reading}`,
                answer: "Give just this view link and its date reading." };
        }
        if (input.dimension && (result.totals?.calls || result.visibleOnly?.totals?.calls)) {
            const lines = dimensionLines(input, result);
            const reading = `Work IQ activity${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}${rolling(input, result.period, result)}.`;
            const missing = result.fetchPatternsWithheld || result.runFactsWithheld
                ? "WIRE can't show these details while activity is hidden." : "WIRE has no recorded details for this measure.";
            const finding = lines && dimensionFinding(input, result);
            const detail = finding && input.dimension === "changes" ? null : lines;
            return { countsOnly: true, noChart: !lines, reading: { interpretation: reading }, finding, answerBlock: [reading, finding, detail, !lines && missing].filter(Boolean).join("\n\n"),
                answer: "Give the requested measure and its limits as written. Missing or partial history never rules an event out." };
        }
        if (input.copilotAsked?.length && (result.copilotFacts || result.copilotFactsWithheld)) {
            const answer = copilotAnswer(input, result);
            if (!input.copilotAsked.includes("version") || result.filters?.outcomes?.length !== 1 || result.filters.outcomes[0] !== "failure") return answer;
            const total = result.totals?.calls;
            const model = result.groupBy === "model" && total && result.groups?.length && result.groups.reduce((sum, group) => sum + group.calls, 0) === total
                ? result.groups.map(group => `${group.label}: ${pct(group.calls, total)}% (${group.calls} of ${total}) of failed calls`).join("; ") : null;
            const why = failureLines(result.failures);
            const versions = result.copilotFacts?.chats?.copilotVersions ?? [];
            const version = versions.length ? `Copilot at chat start: ${versions.map(item => item.label).join(", ")}.` : "No chat version available.";
            const link = versions.length > 1 && !why?.includes("Copilot at chat start:") ? "These are totals by version, not a mapping from each failed call to its chat version." : null;
            // The day's failure rate is context for the shares, so it's in the answer but never in its closing.
            const rate = model && input.copilotAsked.length === 1 && failedOutOf(input, result, answer.reading.interpretation);
            const block = [model ? `${model}. ${rate ? `${rate} ` : ""}${version} ${answer.answerBlock}` : answer.answerBlock, link, why].filter(Boolean).join("\n\n");
            return { ...answer, answerBlock: block, ...(model && { finding: [model, answer.finding].filter(Boolean).join("; ") }) };
        }
        const period = result.period;
        // A model the question names comes first, so the answer leads with the one asked about.
        const named = group => namedModel(input, group);
        const groups = queryGroups(result).toSorted((a, b) => named(b) - named(a));
        const failing = groups.filter(group => group.failed > 0 && group.label !== "Other").sort((a, b) => b.failed - a.failed)[0];
        const top = groups[0];
        // A timing question gets times only: no failure list and no success rates it didn't ask for.
        const timing = input.about === "timing";
        // Calls per period asked for (not how they went): each period's calls lead, with no breakdown or failure list nobody asked for.
        const counting = Boolean(input.countsAsked && input.bucket) && !timing && !outcomesExcludeSuccess(result) && (result.timeSeries?.points?.length ?? 0) > 1;
        // A question about one recorded dimension (paging, endings, trims, agents) gets that dimension's lines, never a failure report it didn't ask for.
        const why = timing || counting || input.dimension || (input.breakdownOnly && !input.failedAsked) ? null : failureLines(result.failures);
        // One line per group the chart shows, its share of the calls and how they went, so the text answers the breakdown itself.
        const whole = result.visibleOnly?.totals?.calls ?? result.totals?.calls ?? 0;
        // With failures, each group's share of them too, so a "by model" or "by tool" failure report opens with its summary.
        const allFailed = result.visibleOnly?.totals?.failed ?? result.totals?.failed ?? 0;
        // Failed calls only: each group's share of the failures once, then how often its own calls failed, when WIRE gave its calls.
        const failuresOnly = outcomesExcludeSuccess(result);
        const other = result.visibleOnly ? null : result.otherGroup;
        const groupLabel = group => other && group.label === "Other" ? "Other (every group not listed)" : group.label;
        const groupLines = failuresOnly ? (groups.length > 1 && whole ? groups.map(group => `- ${groupLabel(group)}: ${Math.round(group.calls / whole * 1000) / 10}% (${group.calls} of ${whole}) of the failed calls`
            + (group.allCalls ? `; ${Math.round(group.calls / group.allCalls * 1000) / 10}% (${group.calls} of ${group.allCalls}) of its calls failed` : "")).join("\n") : null)
            // Its share of the calls and how they went in one clause, so a line copied for "how much" keeps the success rate too.
            : groups.length > 1 && whole ? groups.map(group => `- ${groupLabel(group)}: ${Math.round(group.calls / whole * 1000) / 10}% (${group.calls} of ${whole} Work IQ tool calls) of all calls, `
            + `${group.calls ? `of which ${Math.round((group.succeeded ?? 0) / group.calls * 1000) / 10}% (${group.succeeded ?? 0} of ${group.calls}) succeeded` : "none counted"}`
            + (allFailed && (group.failed || input.failedAsked && group.calls && group.failed === 0)
                ? `; ${pct(group.failed, allFailed)}% (${group.failed} of ${allFailed}) of the failed calls` : "")).join("\n") : null;
        // The group whose calls went worst, named in words when it's below the whole: the line a reader would otherwise have to find in the chart.
        const okAll = result.visibleOnly?.totals?.succeeded ?? result.totals?.succeeded ?? 0, rate = g => g.calls ? (g.succeeded ?? 0) / g.calls : 1;
        // Only over every group: with the rest held in Other, the worst among those shown may not be the worst.
        const complete = groups.every(group => group.succeeded + group.failed === group.calls);
        const worst = groupLines && allFailed && !failuresOnly && !other && complete ? [...groups].filter(g => g.failed > 0).sort((a, b) => rate(a) - rate(b))[0] : null;
        // It joins the overall sentence in the ready answer, which every reply copies.
        const standout = worst && rate(worst) < okAll / whole ? `${worst.label}${worst.calls < TOO_FEW ? "" : " went worst"}: ${Math.round(rate(worst) * 1000) / 10}% (${worst.succeeded ?? 0} of ${worst.calls}) succeeded.${worst.calls < TOO_FEW ? " Too few calls to judge reliability." : ""}` : null;
        // Every group's call times in words, slowest first, for a question about how long calls take: the chart isn't the only place they are.
        const timed = groups.filter(group => group.typical).sort((p, q) => (q.medianMs ?? 0) - (p.medianMs ?? 0));
        const timeLines = [...timed.map(group => {
            const coverage = group.timedCalls < group.calls ? `${amount({ count: group.timedCalls, of: group.calls })} timed`
                : `${group.calls} call${group.calls === 1 ? "" : "s"}`;
            const counts = group[cutoffCounts];
            const measured = count => amount({ count, of: group.timedCalls });
            // No timed call ran longer, so this cutoff is the longest one measured. Otherwise the slower count says some did.
            const longest = counts?.slower === 0 && !counts.brief ? ", the longest measured" : "";
            const base = counts ? `${coverage}; cutoff ${group.p95Ms / 1000} s${longest}: ${measured(counts.faster)} faster, ${measured(counts.equal)} equal, ${measured(counts.slower)} slower` : coverage;
            return `- ${group.label}: typical ${group.typical}, slowest 5% ${group.slowest5Percent} (${base})`;
        }), ...groups.filter(group => group.calls && group.timedCalls === 0).map(group => `- ${group.label}: no durations recorded.`)].join("\n") || null;
        // How failures changed over time: each bucket's failure rate in words, percentage first, so no month or week is given as a bare
        // count of failed calls. A run of buckets with no calls is one line.
        const points = result.timeSeries?.points ?? [], yearly = yearLong(period?.from, period?.to);
        // Failed calls only: each period's failures against all its calls, when WIRE gave them (allCalls).
        const rated = !failuresOnly || points.every(point => !point.calls || Number.isSafeInteger(point.allCalls));
        const bucketCalls = point => failuresOnly ? point.allCalls ?? point.calls : point.calls, badOf = point => failuresOnly ? point.calls : point.failed ?? 0;
        const runs = [];
        for (const point of points) {
            const last = runs.at(-1);
            if (!bucketCalls(point) && last && !bucketCalls(last) && DAY.test(last.from ?? "") && DAY.test(point.to ?? "")) { last.to = point.to; last.merged = true; } else runs.push({ ...point });
        }
        const bucketLines = !timing && rated && allFailed && points.length > 1 ? `**By ${result.timeSeries.bucket ?? "day"}:**\n` + runs.map(run => bucketCalls(run)
            ? `- ${run.label ?? run.from}: ${pct(badOf(run), bucketCalls(run))}% (${badOf(run)} of ${bucketCalls(run)} Work IQ tool call${bucketCalls(run) === 1 ? "" : "s"}) failed`
            : `- ${run.merged ? periodLabel(run.from, run.to, yearly) : run.label ?? run.from}: no Work IQ tool calls`).join("\n") : null;
        const presented = [result.groupBy === "model" ? (failuresOnly ? "Required: the reading line already says which model a call counts under and that this shows where failures fell, not why: say it once there." : MODEL_RESULTS) : null, groups.some(group => group.typical) && TIMING, result.groupBy === "workload" && GROUP_NOTES,
            groupLines && !timing && !input.dimension && failuresOnly && "Failed calls only: give each group's share, never a success rate.",
            why && "Keep every failure line whole, including its recorded error, step and link.",
            result.fetchLines && "When the question is about paging, fetching the same data again, a large result or a trimmed chat history before a repeat: answer with `fetchLines` as written, under a short heading. They give order, never a cause: \"can't tell\" is never a loop, and a marker WIRE couldn't read is never \"no next page\".",
            result.runFactLines && "When the question is about how requests ended, who ended them, history trims, model switches or which agents made the calls: answer with `runFactLines` as written, under a short heading; \"not kept\" is never none.",
            (result.fetchPatternsWithheld || result.runFactsWithheld) && "While any card is hidden, WIRE doesn't give its period reading of paging and repeated fetches, or of how requests ended: if asked, say so plainly, with no figures of your own."].filter(Boolean);
        const split = groupLines && [bucketLines && `**By ${{ workload: "service", endpoint: "operation", model: "model", service: "service category" }[result.groupBy] ?? "tool"}:**`, groupLines].filter(Boolean).join("\n");
        const countLines = counting ? periodCounts(points.map(point => ({ ...point, label: point.label ?? point.from })), result.timeSeries.bucket ?? "day", yearly,
            point => `${point.calls} Work IQ tool call${point.calls === 1 ? "" : "s"}, ${pct(point.succeeded ?? 0, point.calls)}% (${point.succeeded ?? 0} of ${point.calls}) succeeded`) : null;
        const lines = counting ? countLines : (input.bucket ? [bucketLines, split] : [split, bucketLines]).filter(Boolean).join("\n\n") || null;
        if (counting) return {
            // The data behind the answer keeps only what it counts: the breakdown and failure list it leaves out stay out of the result too.
            countsOnly: true,
            present: `Required: write the ready answer's lines as written: the busiest ${result.timeSeries.bucket ?? "day"}, the ${result.timeSeries.bucket ?? "day"}s without calls, then every ${result.timeSeries.bucket ?? "day"} the chart shows, partial and empty ones included, each with its calls; no breakdown or failure list the user didn't ask for.`,
            groupLines: countLines,
            reading: { interpretation: `Work IQ tool calls per ${result.timeSeries.bucket ?? "day"}${result.timeSeries.bucket === "week" ? " (weeks start Monday)" : ""}${scopeOf(input, result)}, ${range(period)}, ${timeZoneName(period.timeZone)}${result.asked ? "" : rolling(input, period, result)}.`,
                alternatives: [calendarWeek(input, period, sameQuestion(input, result))].filter(Boolean) },
            suggestions: take([failing && `What failed in Work IQ ${when(period.from, period.to)}?`]),
        };
        const asked = result.groupBy === "model" && groups.find(named);
        const soleTool = !timing && !why && result.groupBy === "tool" && result.filters?.workloads?.length && !result.filters.tools?.length
            && groups.length === 1 && whole && top.calls === whole && top.label;
        const leader = !timing && !failuresOnly && !input.bucket && (!input.failedAsked || input.breakdownOnly && !chatScope(result)) && result.groupBy === "tool" && mostCalls(input, result);
        const slowest = timing && timed.length > 1 && timed[0].medianMs > timed[1].medianMs && !other?.calls
            ? `${timed[0].label} had the longest typical time at ${timed[0].typical}.` : null;
        // In place of the overall rate only: an answer that already opens with a finding (the tool used most, the model asked about) keeps it.
        const lead = failureLead(input, result);
        const askedLine = slowest || (asked?.calls ? `When ${asked.label} answered: ${pct(asked.succeeded ?? 0, asked.calls)}% (${asked.succeeded ?? 0} of ${asked.calls} Work IQ tool call${asked.calls === 1 ? "" : "s"}) succeeded.` : leader ? `${leader}.` : null);
        return {
            ...(askedLine && { askedLine }), ...(!askedLine && lead && { failureLead: lead }),
            ...((presented.length || bucketLines) && { present: [...presented, bucketLines && "Required: how failures changed over time is said only from the ready answer's per-period lines, each failure rate percentage first with its count in parentheses; never a bare count such as \"18 calls failed\"."].filter(Boolean).join(" ") }),
            ...(timeLines && { timeLines }),
            ...(why && { failureLines: why }), ...(timing ? timeLines && { groupLines: timeLines + (timed.length
                ? `\nThe slowest 5% figure is the 95th percentile, a threshold, not the measured share of slower calls.${timed.some(group => (group.timedCalls ?? group.calls) === 1) ? " With one timed call, both times equal its duration." : ""}` : "") } : { ...(lines && { groupLines: lines }), ...(standout && { standout }) }),
            reading: { interpretation: result.asked ? `${askedFirst(result, input)} Last 7 days, ${range(period)}:`
                : `${outcomesExcludeSuccess(result) ? "Failed " : ""}${result.countUnit ?? "Work IQ tool calls"}${result.groupBy === "model" ? " by the response model that answered them" : ""}${scopeOf(input, result)}, ${range(period)}, ${timeZoneName(period.timeZone)}${rolling(input, period, result)}.`
                    + (soleTool ? ` Tool: ${soleTool}.` : "")
                    + (result.groupBy === "model" ? ` ${typeof result.attribution === "string" && result.attribution.trim() ? result.attribution.trim() : ATTRIBUTION} This shows ${failuresOnly ? "where failures fell" : "how calls went under each model"}, not why.` : ""),
                alternatives: chatScope(result) ? [] : [calendarWeek(input, period, sameQuestion(input, result))].filter(Boolean) },
            suggestions: chatScope(result) ? [] : take([
                top && result.groupBy === "model" && `Which models answered my ${callsOf(input, result)} ${when(period.from, period.to)}?`,
                failing && (result.groupBy ?? "tool") === "tool" && `What failed in ${failing.label}${toServices(input, result) ? ` calls${toServices(input, result)}` : ""} ${when(period.from, period.to)}?`,
                top && result.groupBy !== "model" && period.from !== period.to && (scoped(input, result) ? `How did my ${callsOf(input, result)} change day by day ${when(period.from, period.to)}?`
                    : `How did my Work IQ activity change day by day ${when(period.from, period.to)}?`),
            ]),
        };
    },

    wire_trends(input, result) {
        const period = result.period;
        if (result.series) {
            if (result.splitBy !== "outcome" && input.splitMeasure === null)
                return { noChart: true, answerBlock: `Which measure should I show for ${range(period)}: calls, failures, success rate or failure rate?` };
            if (result.splitBy !== "outcome" && ["successRate", "failureRate"].includes(input.splitMeasure) && result.series.length) {
                const success = input.splitMeasure === "successRate", key = success ? "succeeded" : "failed";
                const label = success ? "Success rate" : "Failure rate";
                const rows = [], lines = [];
                for (const bucket of result.buckets) {
                    const labels = result.series.map(series => {
                        const point = series.points.find(item => item.bucket === bucket.from);
                        if (!point?.calls) return `${series.label}: no calls`;
                        if (!Number.isSafeInteger(point[key])) return `${series.label}: rate unknown`;
                        const n = pct(point[key], point.calls);
                        rows.push({ k: bucket.label, series: series.label, n });
                        return `${series.label}: ${n}% (${point[key]} of ${point.calls})`;
                    });
                    lines.push(`- ${bucket.label}: ${labels.join("; ")}`);
                }
                const title = `${label} by ${result.splitBy} per ${result.bucket}`;
                const subtitle = `Percentage of each group's own calls, ${chartRange(result)}, ${timeZoneName(period.timeZone)}; periods without a rate omitted`;
                return { answerBlock: `${title}, ${chartRange(result)}, ${timeZoneName(period.timeZone)}.\n${lines.join("\n")}`,
                    ...(rows.length ? { chartBlock: groupedBlock(rows, "Percentage", `${label} (%)`, result.splitBy, title, subtitle) } : { noChart: true }) };
            }
            const busiest = result.series.find(series => series.label !== "Other");
            const failing = [...result.series].filter(series => series.label !== "Other")
                .sort((x, y) => y.points.reduce((s, p) => s + p.failed, 0) - x.points.reduce((s, p) => s + p.failed, 0))[0];
            const failed = failing?.points.reduce((s, p) => s + p.failed, 0) ?? 0;
            // One line per series the chart shows, from the same phrases, so the text never names only the largest.
            const total = list => list.reduce((s, p) => s + (p.failed ?? 0), 0), calls = list => list.reduce((s, p) => s + (p.calls ?? 0), 0);
            if (result.splitBy !== "outcome" && input.countsAsked && !input.failedAsked && result.series.length && result.buckets?.length) {
                const all = result.series.reduce((sum, series) => sum + series.calls, 0);
                const share = (n, of) => `${pct(n, of)}% (${n} of ${of})`;
                const periods = result.buckets.map(bucket => {
                    const points = result.series.map(series => [series.label, series.points.find(point => point.bucket === bucket.from)?.calls ?? 0]);
                    const n = points.reduce((sum, [, count]) => sum + count, 0);
                    return { label: bucket.label, count: n, row: `- ${bucket.label}: ${n ? points.map(([label, count]) => `${label} ${share(count, n)}`).join("; ") : "no calls"}` };
                });
                const peak = periods.reduce((best, current) => current.count > best.count ? current : best);
                const finding = all ? `${peak.label} accounted for ${share(peak.count, all)} of the period's calls` : "No calls recorded";
                const reading = `Work IQ calls by ${result.splitBy}, per ${result.bucket}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(period.timeZone)}${rolling(input, period, result)}.`
                    + (result.bucketAsked ? ` This period is too long to show by ${result.bucketAsked}.` : "") + instead(result);
                return { finding, answerBlock: `${finding}. ${reading}\n\n${periods.map(item => item.row).join("\n")}`,
                    answer: "Use the same dates and all sources. Compare totals with earlier reads; if they changed, name both totals rather than combining them." };
            }
            // A success rate over time names its lowest buckets in words, percentage first: the dips a reader would otherwise read off the line.
            const rated = bucketRates(result), low = [...rated].sort((a, b) => a.succeeded / a.calls - b.succeeded / b.calls || b.calls - a.calls).slice(0, 3)
                .filter(day => day.succeeded < day.calls);
            const allCalls = rated.reduce((s, d) => s + d.calls, 0), allOk = rated.reduce((s, d) => s + d.succeeded, 0), allBad = rated.reduce((s, d) => s + d.failed, 0);
            // The overall rate leads, in words: the chart's title isn't the only place it's said. Failures asked about lead with the failed share.
            const changed = input.changeAsked && input.failedAsked && rated.length > 1 ? [rated[0], rated.at(-1)].map(day =>
                `${day.label}: ${pct(day.failed, day.calls)}% (${day.failed} of ${day.calls}) failed`).join("; ") : null;
            const listRates = input.failedAsked && result.bucket === "week"
                || (result.bucket !== "day" || input.failedAsked) && rated.length <= 12 && rated.some(day => day.failed);
            const lowest = rated.length > 1 ? [changed && `${changed}.${volumeNote(rated)}`, input.failedAsked ? `Overall, ${pct(allBad, allCalls)}% (${allBad} of ${allCalls} Work IQ tool calls) failed.` : `Overall, ${Math.round(allOk / allCalls * 1000) / 10}% (${allOk} of ${allCalls} Work IQ tool calls) succeeded.`,
                ...(low.length && !input.failedAsked ? [`- Lowest ${result.bucket}s: ${low.map(day => `${day.label}: ${Math.round(day.succeeded / day.calls * 1000) / 10}% (${day.succeeded} of ${day.calls}) succeeded`).join("; ")}`] : []),
                ...(listRates ? [`**Failed calls by ${result.bucket}:**\n${rated.map(day => `- ${day.label}: ${pct(day.failed, day.calls)}% (${day.failed} of ${day.calls} Work IQ tool call${day.calls === 1 ? "" : "s"}) failed`).join("\n")}`]
                    : input.failedAsked && rated.some(day => day.failed) ? [`- Highest ${result.bucket}s: ${[...rated].filter(day => day.failed).sort((a, b) => b.failed / b.calls - a.failed / a.calls || b.calls - a.calls).slice(0, 3).map(day => `${day.label}: ${pct(day.failed, day.calls)}% (${day.failed} of ${day.calls}) failed`).join("; ")}`] : [])].filter(Boolean).join("\n\n") : null;
            // Calls asked for: the total and the busiest period lead (the finding), then every period with its calls and how many succeeded,
            // partial and empty ones included.
            const most = Math.max(0, ...rated.map(day => day.calls)), busiestBuckets = rated.filter(day => day.calls === most);
            const comparison = input.compareVolumeSuccess && result.bucket === "day" && rated.length > 1
                ? compareDailyOutcomes(rated, busiestBuckets) : null;
            const busiestText = !most || busiestBuckets.length > 3 ? "" : busiestBuckets.length === 1 ? `; the busiest ${result.bucket} was ${busiestBuckets[0].label}, with ${pct(most, allCalls)}% (${most} of ${allCalls}) of them`
                : `; the busiest ${result.bucket}s, tied, were ${busiestBuckets.map(day => day.label).join(" and ")}, each with ${pct(most, allCalls)}% (${most} of ${allCalls}) of them`;
            const countedLead = !allCalls ? null : input.failedAsked ? `Overall, ${pct(allBad, allCalls)}% (${allBad} of ${allCalls} Work IQ tool calls) failed.`
                : `Overall, ${allCalls} Work IQ tool call${allCalls === 1 ? "" : "s"}${busiestText}.`;
            const only = rated.length === 1 && (result.buckets.length > 1 || input.countsAsked)
                ? input.countsAsked
                    ? `${singleBucketTitle(input, result, rated[0])} from ${range(period, input.comparisonYears)}; ${pct(allOk, allCalls)}% (${allOk} of ${allCalls}) succeeded.`
                    : `${range(period, input.comparisonYears)}: ${rated[0].label} was the only ${result.bucket} with calls, so there's no other ${result.bucket} to compare: ${pct(allOk, allCalls)}% (${allOk} of ${allCalls}) succeeded; ${pct(allBad, allCalls)}% (${allBad} of ${allCalls}) failed.` : null;
            // Quiet stretches have no rate, unlike an active bucket with zero failures.
            const quiet = [];
            const showQuiet = only || result.bucket !== "day" && rated.length > 1;
            for (const bucket of showQuiet ? result.buckets : []) {
                const calls = result.series.reduce((s, series) => s + (series.points.find(point => point.bucket === bucket.from)?.calls ?? 0), 0), last = quiet.at(-1);
                if (calls) { if (last) last.closed = true; continue; }
                if (last && !last.closed) last.to = bucket.to ?? bucket.from; else quiet.push({ from: bucket.from, to: bucket.to ?? bucket.from, label: bucket.label });
            }
            const emptyRuns = quiet.length ? `No Work IQ tool calls: ${quiet.map(run => run.to === (result.buckets.find(bucket => bucket.from === run.from)?.to ?? run.from) ? run.label : periodLabel(run.from, run.to, result.bucket === "month" || yearLong(period.from, period.to))).join("; ")}.` : null;
            const countLead = comparison ? `${comparison.title}.` : only ?? countedLead;
            const counted = result.splitBy === "outcome" && (input.countsAsked || comparison) ? [countLead, (result.buckets ?? []).map(bucket => {
                const all = result.series.reduce((s, series) => s + (series.points.find(point => point.bucket === bucket.from)?.calls ?? 0), 0);
                const ok = result.series.reduce((s, series) => s + (series.points.find(point => point.bucket === bucket.from)?.succeeded ?? 0), 0);
                const bad = result.series.reduce((s, series) => s + (series.points.find(point => point.bucket === bucket.from)?.failed ?? 0), 0);
                if (!all) return `- ${bucket.label}: no Work IQ tool calls`;
                const role = comparison?.roles.get(bucket.label);
                const volume = role ? `${role}: ${pct(all, allCalls)}% (${all} of ${allCalls}) of the period's calls; ` : "";
                const success = `${pct(ok, all)}% (${ok} of ${all}) succeeded`;
                const outcome = input.failedAsked ? `${pct(bad, all)}% (${bad} of ${all}) failed${comparison ? `; ${success}` : ""}` : success;
                return `- ${bucket.label}: ${all} Work IQ tool call${all === 1 ? "" : "s"}, ${volume}${outcome}`;
            }).join("\n")].filter(Boolean).join("\n\n") : null;
            const seriesLines = counted ?? (result.splitBy === "outcome" ? [only ?? lowest, emptyRuns].filter(Boolean).join("\n\n") || null : result.series.map(series => {
                const n = total(series.points), of = series.calls ?? calls(series.points);
                return `- ${series.label}: ${of ? `${Math.round(n / of * 1000) / 10}% (${n} of ${of} Work IQ tool call${of === 1 ? "" : "s"}) failed` : "no Work IQ tool calls"}`;
            }).join("\n"));
            // Each bucket in words too (its failure rate and which series failed), so the weeks aren't only in the chart. A run of buckets
            // without calls is one line.
            const runs = [];
            for (const bucket of result.splitBy === "outcome" ? [] : result.buckets ?? []) {
                const points = result.series.map(series => ({ label: series.label, point: series.points.find(point => point.bucket === bucket.from) })).filter(item => item.point);
                const last = runs.at(-1);
                if (!points.length && last && !last.points.length) { last.to = bucket.to; last.merged = true; } else runs.push({ ...bucket, points });
            }
            const bucketLines = result.splitBy === "outcome" ? null : runs.map(bucket => {
                const points = bucket.points;
                const all = points.reduce((s, item) => s + item.point.calls, 0), bad = points.reduce((s, item) => s + item.point.failed, 0);
                // Which series failed that week, each with its own failure rate that week, percentage first: never a bare count.
                const which = points.filter(item => item.point.failed).sort((p, q) => q.point.failed - p.point.failed).map(item => `${item.label} ${pct(item.point.failed, item.point.calls)}% (${item.point.failed} of ${item.point.calls})`);
                const name = bucket.merged ? periodLabel(bucket.from, bucket.to, yearLong(period.from, period.to)) : bucket.label;
                return `- ${name}: ${all ? `${pct(bad, all)}% (${bad} of ${all} Work IQ tool call${all === 1 ? "" : "s"}) failed${which.length ? `: ${which.join(", ")}` : ""}` : "no Work IQ tool calls"}`;
            }).join("\n");
            // Split by tool (or service, model) over time: the whole period's failed share and the period that failed most lead, so the
            // answer (and its closing) gives the finding over time, never only one series' rate.
            const totals = runs.map(bucket => ({ label: bucket.merged ? null : bucket.label, all: bucket.points.reduce((s, item) => s + item.point.calls, 0), bad: bucket.points.reduce((s, item) => s + item.point.failed, 0) }));
            const wholeCalls = totals.reduce((s, item) => s + item.all, 0), wholeBad = totals.reduce((s, item) => s + item.bad, 0);
            const peak = [...totals].filter(item => item.label && item.bad).sort((a, b) => b.bad / b.all - a.bad / a.all || b.all - a.all)[0];
            const overTime = result.splitBy !== "outcome" && wholeCalls && wholeBad && totals.filter(item => item.all).length > 1
                ? `Overall, ${pct(wholeBad, wholeCalls)}% (${wholeBad} of ${wholeCalls} Work IQ tool calls) failed${peak ? `; the highest ${result.bucket} was ${peak.label}: ${pct(peak.bad, peak.all)}% (${peak.bad} of ${peak.all}) failed` : ""}.` : null;
            return {
                ...(only && { finding: only }),
                ...(comparison && { finding: `${comparison.title}.`, chartBlock: chartBlocks.wire_trends(input, result, comparison.title) }),
                ...(seriesLines && { seriesLines: [overTime, seriesLines, bucketLines && `**By ${result.bucket}:**\n${bucketLines}`].filter(Boolean).join("\n\n"),
                    present: only ? "Give seriesLines as written. No other active period has a rate to compare. The bars show call counts, not rates."
                        : comparison ? "Keep the comparison and all daily rows, including tied dates. Volume is a share of the period's calls; success is a share of that day's calls."
                        : counted ? `Required: write \`seriesLines\` as written: the total and busiest ${result.bucket} first, then every ${result.bucket} the chart shows, partial and empty ones included, each with its calls.` : result.splitBy === "outcome" ? `Required: write \`seriesLines\` as written (the overall rate, then ${input.failedAsked ? "each period's failed share" : "the lowest periods"} with their counts, percentage first) beside the chart.`
                        : `Required: the text covers every series and every ${result.bucket} the chart shows, not only the largest: write \`seriesLines\` as written (the whole period's failed share and the ${result.bucket} that failed most first when given, then each one's failure rate, percentage first, then each ${result.bucket}'s), and never mention filters that weren't applied.` }),
                // The reading describes the chart drawn: for calls by result, that's the success rate per bucket, one line.
                reading: { interpretation: (result.splitBy === "outcome" && rated.length > 1 && !input.countsAsked
                    ? `${input.failedAsked ? "Failure" : "Success"} rate of Work IQ tool calls per ${result.bucket}${result.bucket === "week" ? " (weeks start Monday)" : ""}${scopeOf(input, result)}, ${range(period, input.comparisonYears)}, ${timeZoneName(period.timeZone)}${result.asked ? "" : rolling({ ...input, days: input.days ?? 30 }, period, result)}, as one line; ${result.bucket}s without calls are left out${comparison ? " of the chart" : ""}.`
                    : `Work IQ tool calls by ${result.splitBy}, per ${result.bucket}${result.bucket === "week" ? " (weeks start Monday)" : ""}${result.splitBy === "outcome" && result.bucket === "day" ? scopeOf(input, result) : ""}${only ? "" : `, ${range(period, input.comparisonYears)}`}, ${timeZoneName(period.timeZone)}${result.asked ? "" : rolling({ ...input, days: input.days ?? 30 }, period, result)}.`)
                    + (result.bucketAsked ? ` Shown per ${result.bucket}: per ${result.bucketAsked}, this period is too long for one answer.` : "")
                    + instead(result),
                    // An empty period has no other reading worth asking for: per day or per week, it's still empty.
                    alternatives: !result.series?.length ? [] : [calendarWeek({ ...input, days: input.days ?? 30 }, period, range => `Show my Work IQ failures by ${result.splitBy} per ${result.bucket} ${when(range.from, range.to)}.`),
                        ...(period.from === period.to ? [] : splitBuckets(period).filter(other => other !== result.bucket)).map(other => ({ reading: `per ${other}`, prompt: `Show my Work IQ calls by ${result.splitBy} per ${other} ${when(period.from, period.to)}.` }))].filter(Boolean) },
                suggestions: take([
                    result.splitBy === "outcome" && allBad > 0 && `What failed in ${callsOf(input, result)} ${when(period.from, period.to)}?`,
                    failed > 0 && result.splitBy === "tool" && `What failed in ${failing.label} ${when(period.from, period.to)}?`,
                    busiest && result.series.length > 1 && result.splitBy === "tool" && `Compare ${busiest.label} with ${result.series.find(series => series !== busiest && series.label !== "Other")?.label} ${when(period.from, period.to)}.`,
                    result.splitBy !== "outcome" && `Show my Work IQ calls by outcome per ${result.bucket} ${when(period.from, period.to)}.`,
                ]).filter(prompt => !/undefined/.test(prompt)),
            };
        }
        const problemDays = result.visibleOnly?.daily?.map(day => ({ date: day.date, count: day.failedCalls }))
            ?? (result.measures?.problems?.daily ?? []).map(day => ({ date: day.date, count: day.values?.[0]?.count ?? 0 }));
        const worst = [...problemDays].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
        const units = { problems: "interactions with a problem", rhythm: "Work IQ tool calls per day", models: "interactions answered by each model (usage, not performance)", "prompt-size": "prompt sizes in characters",
            usage: result.usageBy === "tool" ? "tokens of interactions of 30,000 tokens or more, by the Work IQ tools they used (tools overlap)" : `tokens used by interactions that called Work IQ${result.usageBy ? `, by ${result.usageBy === "author" ? "prompt author" : result.usageBy}` : ""}` };
        const chosen = Object.keys(result.measures ?? {});
        const partial = Object.values(result.measures ?? {}).some(measure => measure.daily?.at(-1)?.complete === false);
        const direction = trendOf(result), sizeTrend = sizeTrendOf(result);
        // A period that is a calendar week or month names it, and the other reading when the user's words had one ("last month").
        const named = result.asked ? "" : rolling(input, period, result);
        const tokens = chosen.includes("usage") && !result.usageBy ? tokenAnswer(result, named, Boolean(input.costAsked)) : null;
        // Grouped token totals and the largest prompts in words, so neither is only in the chart.
        const nf = value => value.toLocaleString("en-US");
        const grouped = result.usageBy ? (result.measures?.usage?.overall ?? []).filter(value => Number.isSafeInteger(value.total)).sort((p, q) => q.total - p.total) : [];
        const usageLines = grouped.length ? grouped.map(value => `- ${value.label}: ${result.usageBy !== "tool" && result.tokens?.total ? `${tenth(value.total / result.tokens.total * 100)}% (${nf(value.total)} of ${nf(result.tokens.total)} tokens)` : `${nf(value.total)} tokens`}`).join("\n") : null;
        const largest = chosen.includes("prompt-size") ? result.promptSizes?.largest ?? [] : [];
        const authors = new Set(largest.map(item => item.author));
        const whose = authors.size === 1 ? { you: "Your largest prompts", "an agent": "Largest prompts, all written by agents" }[[...authors][0]] ?? "Largest prompts (author not recorded)" : "Largest prompts, yours and agents'";
        const largestLines = largest.length ? [`**${whose}:**`, ...largest.map(item => `- ${nf(item.characters)} characters · ${item.author === "author not recorded" ? "author not recorded" : `written by ${item.author}`} · ${item.recorded ?? "time not recorded"}`
            + ` · ${item.hadFailedCall ? "had a failed call" : "no failed call"}${item.evidenceUrl ? ` · [Open in WIRE](${item.evidenceUrl})` : ""}`)].join("\n") : null;
        const modelRows = chosen.includes("models") ? (result.measures?.models?.overall ?? []).filter(value => value.count > 0 && value.eligible > 0).sort((p, q) => q.count - p.count) : [];
        const missingModel = modelRows[0]?.missing ?? 0, eligible = modelRows[0]?.eligible ?? 0;
        const modelLines = modelRows.length ? [...modelRows.map(value => `- ${value.label}: ${pct(value.count, value.eligible)}% (${value.count} of ${value.eligible} interactions)`),
            ...(missingModel ? [`- Model not recorded: ${pct(missingModel, eligible)}% (${missingModel} of ${eligible} interactions)`] : [])].join("\n") : null;
        const sizes = result.promptSizes;
        const excluded = sizes?.of && [sizes.automatic && `${pct(sizes.automatic, sizes.of)}% (${sizes.automatic} of ${sizes.of}) were automatic continuations with no new message`,
            sizes.unmeasured && `${pct(sizes.unmeasured, sizes.of)}% (${sizes.unmeasured} of ${sizes.of}) had prompt sizes that were not measured in full`].filter(Boolean).join("; ");
        if (chosen.length === 1 && chosen[0] === "prompt-size" && sizes?.measured === 0 && excluded)
            return { noChart: true, answerBlock: `Prompt sizes are unknown for ${range(period)}, ${timeZoneName(period.timeZone)}${named}. ${excluded}.`,
                answer: "No complete measurement is available. Don't rank prompts, infer a median or compare failures by size." };
        const bands = sizes?.bySize;
        const bandShare = band => `${pct(band.withFailedCall, band.interactions)}% (${band.withFailedCall} of ${band.interactions})`;
        const comparison = chosen.length === 1 && chosen[0] === "prompt-size" && input.failedAsked && bands?.larger?.interactions && bands.smaller?.interactions
            ? `A call failed in ${bandShare(bands.larger)} of requests above the median prompt size and ${bandShare(bands.smaller)} at or below it.` : null;
        const measured = comparison && sizes.of && `${pct(sizes.measured, sizes.of)}% (${sizes.measured} of ${sizes.of} interactions) had a measured prompt size. The comparison doesn't establish a cause.`;
        const lines = [comparison, measured, usageLines, largestLines, excluded && `${excluded}.`, modelLines].filter(Boolean).join("\n\n") || null;
        // Calls per day in words: the busiest day, the stretches with none, then every day (a run of days without calls as one line).
        const rhythm = rhythmDays(result);
        // The reading names the filter once for every line under it, except an author filter these visible-only counts couldn't apply.
        const scope = scopeOf(input, result.visibleOnly?.authorFilterApplied === false ? { ...result, filters: { ...result.filters, author: undefined } } : result);
        const dayLines = rhythm && periodCounts(rhythm.days.map(day => ({ ...day, from: day.date, to: day.date })), "day", rhythm.yearly,
            day => `${day.calls} Work IQ tool call${day.calls === 1 ? "" : "s"}`);
        return {
            ...(tokens ?? {}), ...(tokens && named && { readingRule: "Required: answerBlock's first line is this answer's reading line, already naming both readings: write it once, as written, and no other line about how you read the question. End with `nextBlock` as written and no sentence of your own about it." }),
            ...(lines && !tokens && { groupLines: lines, ...(comparison && { finding: comparison }) }),
            ...(chosen.includes("models") && { present: modelLines ? MODEL_LINES : MODELS, ...(modelLines && !tokens && { standout: MODEL_LIMIT }) }),
            ...(!chosen.includes("models") && (result.tokens || result.promptSizes) && { present: TOKENS + (sizeTrend ? ` ${sizeTrend}` : "")
                + (usageLines ? ` Required: write \`groupLines\` as written: every ${result.usageBy === "author" ? "prompt author" : result.usageBy} the chart shows, with its tokens${result.usageBy === "tool" ? "" : " and share, percentage first"}.` : "")
                + (largestLines ? " Required: for the largest prompts, write their lines in `groupLines` as written, under their heading, which says whose prompts they are: never \"your\" prompts when an agent wrote them." : "") }),
            ...(direction && chosen.every(key => ["rhythm", "problems"].includes(key)) && { groupLines: direction.finding }),
            ...(!chosen.includes("models") && !result.tokens && !result.promptSizes && (direction || chosen.includes("timing") || chosen.includes("problems")) && { present: [chosen.includes("timing") && TIMING, direction?.guidance,
                chosen.includes("problems") && "Required: a day's failed calls are named only with WIRE's phrase as written (say.phrases \"most failed calls\"), never as a count such as \"5 failed calls\" or \"5 in total\"."].filter(Boolean).join(" ") }),
            ...(dayLines && { groupLines: dayLines, present: "Required: write `groupLines` as written: the busiest day, the days without calls and every day, with dates as given, never as numbers such as 2026-11-27; the chart only supports it." }),
            reading: { interpretation: `${chosen.length ? sentenceCase(chosen.map(measure => units[measure] ?? PLAIN_MEASURES[measure] ?? measure).join("; ")) : "Calls, failed calls and interactions per day"}${scope}, ${range(period)}${named}, ${timeZoneName(period.timeZone)}.${instead(result)}${partial ? " The last day isn't complete yet." : ""}`,
                alternatives: chosen.includes("problems") ? [{ reading: "failed calls rather than interactions", prompt: `What failed in Work IQ ${when(period.from, period.to)}?` }] : [] },
            // Next prompts that follow from this question only, never one this result already answers (the prompt-size measure
            // already gives the largest prompts, so its next step is the period's tokens).
            suggestions: take([
                chosen.includes("problems") && worst?.count > 0 && `What failed in Work IQ on ${inside(worst.date, period)}?`,
                dayLines && `Which Work IQ tools did I use most ${when(period.from, period.to)}?`,
                chosen.includes("usage") && !result.usageBy && `Which models used the most tokens in my Work IQ requests ${when(period.from, period.to)}?`,
                chosen.includes("prompt-size") && !chosen.includes("usage") && `How many tokens did my Work IQ requests use ${when(period.from, period.to)}?`,
            ]),
        };
    },

    wire_compare_periods(input, result) {
        const { baseline, later } = result;
        const lengths = [span(baseline), span(later)];
        const side = sideRange(baseline, later), at = period => `${period.from === period.to ? "on" : "from"} ${side(period)}`;
        // Two rolling weeks ending today ("this week against last week") can also be read as calendar weeks, and the other way round:
        // whichever WIRE was given, the reading line names it first and the other one beside it.
        const today = later.openDay ?? (DAY.test(later?.to ?? "") ? dayOf(new Date().toISOString(), result.timeZone ?? "UTC") : null);
        const reading = !result.asked && today ? periodsReading(baseline, later, today, input.failureRateAsked) : null;
        const weeks = reading?.other ?? null;
        const rateAsked = input.successRateAsked || input.failureRateAsked;
        const open = baseline.openDay ?? later.openDay;
        const periods = result.asked ? `The last 7 days (${side(later)}) against the 7 days before (${side(baseline)})` : reading?.lead(side) ?? `${side(baseline)} against ${side(later)}`;
        const lead = open && !periods.includes("so far") ? `${periods}; ${dayLabel(open)} isn't complete yet` : periods;
        // A sharp change in how many calls each side had (half or less, or twice or more) is said in words, not left to the counts:
        // a rate over 7 calls reads differently from one over 72. Unequal periods compare calls per day.
        const [before, after] = [baseline?.totals?.calls ?? 0, later?.totals?.calls ?? 0];
        const perDay = lengths[0] !== lengths[1] && lengths.every(Boolean);
        const [x, y] = perDay ? [before / lengths[0], after / lengths[1]] : [before, after];
        const volume = before && after && (y <= x / 2 || y >= x * 2)
            ? `Call volume ${y < x ? "dropped" : "rose"} ` + (perDay ? `from ${comparisonMagnitude(x)} to ${comparisonMagnitude(y)} calls a day.`
                : `${tenth(Math.abs(after - before) / before * 100)}% (from ${before} to ${after} calls).`) : null;
        const scope = comparedScope(result), filtered = comparedFilters(result).shared.length ? `, ${comparedScope({ filters: result.filters })}` : "";
        const thin = tooFew([[side(baseline), baseline], [side(later), later]], scope);
        // The answer to "did it go better?" rides in the reading line, so the reply's first line is both: never a verdict line above it.
        const rates = rateComparison(baseline, later);
        const smaller = Math.min(before, after);
        // The measure is named, and a count that moved the other way is said, so "better" never reads as "more calls succeeded".
        // Only a count of tool calls can say how many calls succeeded: another layer counts result entries.
        const moreSucceeded = (input.layer ?? result.layer ?? "tool") === "tool" ? Math.sign((later?.totals?.succeeded ?? 0) - (baseline?.totals?.succeeded ?? 0)) : 0;
        const verdict = input.failureRateAsked || thin || !rates ? "" : rates.points === 0 ? "; the success rate was the same in both"
            : volume && !perDay ? `; with ${smaller} calls in the ${before < after ? "earlier" : "later"} period, each success is worth ${tenth(100 / smaller) || "less than 0.1"} percentage points. The gap alone can't establish a change in reliability`
            : `; the success rate was ${rates.points > 0 ? "higher" : "lower"} ${at(later)}${moreSucceeded && moreSucceeded === -Math.sign(rates.points) ? `, though ${moreSucceeded > 0 ? "more" : "fewer"} calls succeeded` : ""}`;
        // This week so far had almost no calls, so WIRE compared the last 7 days with the 7 days before: said once, in the reading line.
        // An earlier period that overlapped the later one was moved to the days just before it: said once, in the reading line.
        const moved = result.overlap?.asked ? ` ${side(result.overlap.asked)} shares days with ${side(later)}, so the earlier period is the ${lengths[0]} days just before it.` : "";
        const asked = result.asked ? ` This week so far (${range(result.asked.period)}) had ${result.asked.calls ? `only ${result.asked.calls} Work IQ tool call${result.asked.calls === 1 ? "" : "s"}` : "no Work IQ tool calls"}${scope && ` (${scope})`}, too few to compare.` : "";
        return {
            present: `${thin ? "Keep the sample warning. A measured difference between periods is not a reliability verdict or a cause." : input.failureRateAsked ? "Compare failed calls as a share of all calls. Keep the supplied change when measured." : COMPARISON} ${SIDES}${volume ? " Required: write `standout` as written with the side lines: the change in call volume is part of the answer." : ""}`,
            groupLines: [baseline, later].map(item => `${sideLine(side(item), item, input.failureRateAsked, scope)}${item.wireUrl && viewDates(item.wireUrl) ? ` · [Open ${side(item)} in WIRE](${item.wireUrl})` : ""}`).join("\n"),
            ...((thin || volume) && { standout: [thin, volume].filter(Boolean).join(" ") }),
            leadWithChange: !thin && (input.failureRateAsked || Boolean(volume)),
            reading: { interpretation: `${lead}${filtered}, ${timeZoneName(result.timeZone)}${weeks ? `; the other reading is ${weeks.reading}` : ""}${verdict}.${moved}${asked}${lengths[0] !== lengths[1] && !thin ? ` The periods differ in length (${lengths[0]} and ${lengths[1]} days), so compare rates, not counts.` : ""}${result.hidden?.some ? ` ${HIDDEN_SCOPE}` : ""}`, alternatives: weeks && !rateAsked ? [weeks] : [] },
            suggestions: take([
                rateAsked && weeks?.prompt,
                later?.totals?.failed > 0 && `What failed in Work IQ ${at(later)}?`,
                `How did my Work IQ activity change day by day ${when(baseline.from, later.to)}?`,
            ]),
        };
    },

    wire_compare(input, result) {
        // Ranked by tool only when the dates are all that changed; otherwise each side is named by its own filter.
        if (input.movement && !comparedFilters(result.a, result.b).own.length && (result.a.period.from !== result.b.period.from || result.a.period.to !== result.b.period.to)) return movementAnswer(input, result);
        const { a, b } = result;
        const scope = comparedScope(result), filtered = comparedFilters(a, b).shared.length ? `, ${comparedScope({ a, b })}` : "";
        const worse = (b.totals?.successPercent ?? 100) < (a.totals?.successPercent ?? 100) ? b : a;
        const tool = worse.filters?.tools?.[0];
        const sides = [[a.label, a], [b.label, b]];
        const thin = tooFew(sides, scope);
        const dates = comparisonDates(a, b);
        const dated = side => side.label.includes(dates(side)) ? side.label : `${side.label} (${dates(side)})`;
        const measurable = [a, b].every(side => side.totals?.calls > 0 && Number.isFinite(side.totals.succeeded));
        const counts = !measurable && sides.every(([, side]) => Number.isSafeInteger(side.totals?.calls))
            && sides.some(([, side]) => side.totals.calls > 0);
        return {
            noChart: !measurable && !counts,
            ...(counts && { chartBlock: block({ rows: sides.map(([k, side]) => ({ k, n: side.totals.calls })), category: "Group",
                measure: "Work IQ tool calls", order: sides.map(([k]) => k), stacked: false, title: (scope || comparedFilters(a, b).own.length) && sides.some(([, side]) => !side.totals.calls) ? `No Work IQ tool calls${scope && ` (${scope})`} for ${sides.filter(([, side]) => !side.totals.calls).map(([name]) => name).join(" or ")} to compare` : "Not enough data to compare success rates",
                subtitle: `Work IQ tool calls${scope && `, ${scope}`}, ${dates(a)}${dates(a) !== dates(b) ? ` and ${dates(b)}` : ""}, ${timeZoneName(a.period.timeZone)}` }) }),
            present: !measurable ? "No difference or verdict is available. Give only the recorded counts and any measured rate, with both links." : `${thin ? a.filters?.promptAuthors?.length && b.filters?.promptAuthors?.length
                ? "Lead with the sample limit. Give the observed percentage-point difference, not a verdict about the authors." : NO_VERDICT : COMPARISON} ${SIDES}`,
            groupLines: sides.map(([label, side]) => `${sideLine(label, side, false, scope)}${typeof side.wireUrl === "string" && viewDates(side.wireUrl) ? ` · [Open ${label}, ${viewDates(side.wireUrl)} in WIRE](${side.wireUrl})` : ""}`).join("\n"),
            ...(thin && { standout: thin }),
            reading: { interpretation: (!thin && measurable && dates(a) === dates(b)
                ? `Work IQ tool calls${filtered}, ${dates(a)}, ${timeZoneName(a.period.timeZone)}.`
                : `${dated(a)} against ${dated(b)}, counted in Work IQ tool calls${filtered}, ${timeZoneName(a.period.timeZone)}.`)
                + (result.hidden?.some ? ` ${HIDDEN_SCOPE}` : ""),
                alternatives: [] },
            suggestions: sides.some(([, side]) => side.filters?.promptAuthors?.length) ? [] : take([
                worse.totals?.failed > 0 && `What failed in ${tool ?? "Work IQ"} ${when(worse.period.from, worse.period.to)}?`,
                (a.period.from !== a.period.to || b.period.from !== b.period.to || a.period.from !== b.period.from) && `How did my Work IQ problems trend ${when(a.period.from < b.period.from ? a.period.from : b.period.from, a.period.to > b.period.to ? a.period.to : b.period.to)}?`,
            ]),
        };
    },

    wire_get_interaction(input, result) {
        const day = DAY.test(result.recordedAt?.slice(0, 10) ?? "") ? dayOf(result.recordedAt, result.timeZone) : null;
        const tools = [...new Set((result.calls ?? []).map(call => call.tool).filter(Boolean))];
        const selected = selectedFailureFor(input, result.interactionId, result.calls ?? []);
        const failed = selected ? (selected.call ? [selected.call] : []) : (result.calls ?? []).filter(call => call.outcome === "failure");
        const details = cardDetails(input);
        const focused = !input.failureAsked && [input.workIqAsked, input.idsAsked, input.effortAsked, input.experimentAsked, input.timingAsked, details,
            input.endingAsked, input.pageAsked, input.reasoningAsked, input.runAsked, input.unkeptAsked, input.copilotFailureAsked, input.chatErrorsAsked].some(Boolean);
        const ending = input.endingAsked && endingWithCalls(result);
        const context = focused && failed.length && ((!input.chatErrorsAsked && (input.failureMentioned || selected)) || input.copilotFailureAsked || input.pageAsked || input.reasoningAsked || ending);
        const chatErrors = input.chatErrorsAsked && result.idLines?.split("\n").filter(line => /^- Copilot chat errors?\b/.test(line)).join("\n");
        const ids = input.idsAsked && result.idLines;
        const clock = result.recorded && `${result.recorded}${result.timeZone ? `, ${timeZoneName(result.timeZone)}` : ""}`;
        const prompt = ids && input.requestContextAsked && result.requestContext;
        const card = prompt ? `Prompt: ${prompt.author} · ${prompt.promptRecordedAt && clock ? `asked ${clock}` : "prompt time not recorded"}`
            : clock && `Card: ${clock}`;
        const failureContext = context && callContext(result, failed, input.workIqAsked && selected && !chatErrors && ids);
        const onlySettings = !Object.keys(input).some(key => key.endsWith("Asked") && input[key] && key !== "unkeptAsked" && key !== "workIqAsked");
        if (onlySettings && input.workIqAsked && input.compareRequestSettings && !input.unkeptAsked)
            return { focused: true, ...(failureContext && { failureContext }), present: COMPARE_SETTINGS };
        const unkept = unkeptLine(input);
        const settings = failureContext && [input.workIqAsked && result.workIq?.line, input.unkeptAsked && unkept].filter(Boolean).join("\n");
        if (settings && onlySettings && !(input.unkeptAsked && input.workIqAsked)) {
            const start = failed.length === 1 && failed[0].started;
            const subject = start ? `${failed[0].tool ?? "The failed call"} started ${start}` : card;
            const prefix = subject && !(input.workIqAsked && selected) ? `${subject}: ` : "";
            const finding = prefix + (input.unkeptAsked ? settings : result.workIq.finding ?? settings.split("\n")[0]);
            return { focused, opening: finding, finding, failureContext, answerBlock: `${prefix}${settings}\n\n${failureContext}`,
                present: "Give the settings and the failed request together. A call start is not its failure time. Current settings cannot establish past values." };
        }
        const promptFirst = prompt && !ending && !chatErrors;
        const opening = input.failureClock && input.failureBoundaries && failed.length && !input.elapsedAsked ? FAILURE_CLOCK
            : ending ? ending.split("\n")[0].replace(/^- /, "") : chatErrors || (promptFirst ? card : ids ? requestIds(ids)
            : input.effortAsked && result.effortLines ? [result.effortLines.split("\n")[0].replace(/^- /, ""), card].filter(Boolean).join(" · ")
            : input.experimentAsked ? experimentFinding(result)
            : input.copilotFailureAsked && failed.length === 1 ? failed[0].copilotFacts?.plain?.copilotFailure
            : input.reasoningAsked ? [REASONING_LINE, result.callIntentions && !result.calls?.some(call => call.copilotIntention) && "WIRE has no call description available for this request."].filter(Boolean).join(" ")
            : input.workIqAsked && !input.unkeptAsked ? result.workIq?.finding ?? result.workIq?.line : null);
        // Asked for the model's reasoning: a short ready answer, the limit first, then what Copilot did in order and where to see it.
        const skills = input.reasoningAsked && result.runLines?.split("\n").filter(line => /^- Skills /.test(line)).join("\n");
        const reasoningBlock = input.reasoningAsked && !ending && !chatErrors && !ids && [opening,
            result.calls?.length && `**What Copilot did, in order:**\n${callSequence(result.calls, input)}`, skills,
            settings, failureContext || [result.request && `**Request:** ${result.request}`, result.evidenceUrl && `[Open in WIRE](${result.evidenceUrl})`].filter(Boolean).join(" · ")]
            .filter(Boolean).join("\n\n");
        return {
            focused,
            ...(opening && { opening }),
            ...(failureContext && { failureContext }),
            ...(input.reasoningAsked && result.calls?.length && { callLines: callSequence(result.calls, input) }),
            ...(reasoningBlock && { answerBlock: reasoningBlock }),
            ...(focused && (ending || chatErrors || ids) && { answerBlock: [promptFirst && card, ending || chatErrors || ids,
                ending && ids && ids.split("\n").filter(line => !line.startsWith("- Copilot chat error")).join("\n"), !promptFirst && card, settings,
                failureContext || (result.evidenceUrl && `[Open in WIRE](${result.evidenceUrl})`)].filter(Boolean).join("\n\n") }),
            present: [opening && "Start with `opening` as written; don't repeat it in an introduction or in the details.",
                result.tokenLines && "Give `tokenLines` as written for this request, not period usage or per-call estimates.",
                details,
                input.timingAsked && !input.elapsedAsked && "Use each call's own durationMs for tool timing, never the prompt-to-response interval.",
                input.failureBoundaries && "For a comparison, label the baseline: promptOffsets.startMs is time from the linked prompt to call start, not time spent running or proof of a delay's cause. Null means unverified. Neither boundary establishes the exact failure time. A tool's history doesn't predict whether this failure will recur.",
                context ? "Use `failureContext` whole once, including the request and its evidence. Chat errors describe the run, not individual Work IQ calls." : focused ? "Answer only the requested fact with its evidence link. Do not add a failure diagnosis, unrelated identifiers, comparisons or troubleshooting." : failed.length && (result.failureFacts?.failures?.length ? BESIDE_LINES : DIAGNOSIS),
                // Copilot's file notes belong to a general question about the request, never to one about its plugin, IDs, effort, experiment or timing.
                result.copilotNotes && (focused || input.failureAsked
                    ? "`copilotNotes` (results Copilot handed over as a file) aren't part of this answer: leave them out." : COPILOT_NOTES),
                !input.unkeptAsked && result.workIq?.line && "Required: give `workIq.line` as written once, including all calls and coverage gaps. Its first sentence is the opening, not a separate preface. Settings belong to this source at each call's start, not the prompt time. In both reply and closing, say configured, not used: the check doesn't identify the plugin that ran. " + WORKIQ_SETTINGS,
                chatErrors ? "Start with the chat errors for this request. Keep their codes and IDs separate from Work IQ failures. Do not repeat unrelated IDs." : result.idLines && (input.idsAsked && !input.requestContextAsked ? "Required: the question asks for request or session IDs, so give `idLines` as written, each ID with its label: the Copilot session ID, each Work IQ call's model request ID and its Work IQ request ID, and each Copilot chat error's Copilot service request ID and provider call ID (those belong to that error, never to a Work IQ call). Never give a tool call, turn or event ID as a request ID, and never fill in an ID a line says WIRE doesn't have."
                    : "`idLines` holds this request's identifiers. When the question is about which chat, request or model call something belongs to (a call, an error), or about support, tracing or IDs, give the matching lines as written; otherwise omit `idLines`. Never give a tool call, turn or event ID as a request ID, and never fill in an ID a line says WIRE doesn't have."),
                input.copilotFailureAsked && "Give each matching failed call's `copilotFacts.plain.copilotFailure` as recorded, separate from the Work IQ error. Do not substitute the overall completion rate.",
                result.experimentLines && "Required: give `experimentLines` as written. A shared reading is already in the opening; don't repeat it. A signal establishes neither participation nor assignment for a request or person. No experiment or variant is identified; \"not reported\" doesn't rule one out.",
                result.effortLines && !input.modelDetailsAsked && "Required: the question is about the model or effort a prompt used, so open the reply with `effortLines` as written: its first line is what that prompt itself ran at (\"That prompt used … at High effort\"), and any line after it is a change later in that same prompt. Answer about that prompt only: never lead with or add the chat's starting setting (`setup`), counts of model or tool calls, private reasoning or call descriptions, and never fill a gap a line names from the chat's start, a later call or the model name. Asked about one call's effort, give that call's `effortUsed` as written.",
                result.previousOf && `This is the visible Work IQ request just before the one read earlier, looked for ${result.previousOf.scope === "same chat" ? "in that request's own chat only" : `across all chats${result.previousOf.sameChat === true ? " (it is in the same chat)" : result.previousOf.sameChat === false ? " (it is in a different chat)" : " (WIRE didn't record whether it is the same chat)"}`}: say so in a few words with its time, then answer the same question about it.`,
                reasoningBlock ? "Post `answerBlock` as written and stop: it already has the reasoning limit, the calls in order, the skills and the request with its link. Add no other detail, no reading of intent and no second summary."
                        + (input.requestContextAsked && !input.usualWords ? " Only if asked which chat, add requestContext.chat." : "")
                    : input.reasoningAsked && "Lead with the reasoning limit and any recorded call purpose. Use the relevant steps from `callLines` and skills from `runLines`. Include entry details only if asked, never as the call's status. A missing time cannot establish order. Don't infer intent.",
                RUN_FACTS].filter(Boolean).join(" "),
            ...(input.reasoningAsked && { reasoningLine: REASONING_LINE }),
            suggestions: focused ? [] : take([
                failed.length && day && `What else failed in Work IQ on ${label(day)}?`,
                tools[0] && day && `How did my ${tools[0]} calls go from ${label(shift(day, -6))} to ${label(day)}?`,
            ]),
        };
    },

    wire_collection_status(input, result) {
        const status = result.status ?? {};
        const last = status.lastNewDataAt?.slice(0, 10);
        const check = status.lastCheck, coverage = check?.coverage, failure = status.lastFailure;
        const n = value => Number.isFinite(value) ? value.toLocaleString("en-US") : null;
        // The answer to post: a plain verdict with both times first, then one line on unread chats with where to look. Its times must stay.
        const times = result.times ?? {}, clock = text => /\d{1,2}:\d{2}\s?[AP]M/.exec(text ?? "")?.[0];
        const seen = times.lastChecked || times.lastNewActivity
            ? `it last checked on ${times.lastChecked ?? "a time WIRE didn't record"} and last found new Work IQ activity on ${times.lastNewActivity ?? "a date WIRE didn't record"}`
            : "no check or new activity time is recorded";
        // A chat still being written stops checks for a while; WIRE reads it again on its own, so collection carries on.
        const retrying = failure?.retrying === true && !failure.nextCompletedAt;
        // Only a question asked as yes or no gets Yes or No first; any other (set up WIRE, when did it last check) opens with what WIRE found.
        const scheduleQuestion = input.yesNo && !input.coverageAsked && !input.setupAsked;
        const no = scheduleQuestion ? "No. " : "", onSchedule = scheduleQuestion ? "Yes. Collecting on schedule" : "WIRE is running and collecting on schedule";
        const sources = Object.values(status.sources ?? {});
        const approved = sources.filter(source => source?.approved);
        const disconnected = status.state === "disconnected" || sources.length && sources.every(source => source?.approved === false);
        const paused = approved.length && approved.every(source => source.paused || source.state === "paused");
        const error = (status.state === "error" || status.error || failure?.code && !failure.nextCompletedAt) && !retrying;
        const halted = status.state === "stopped" ? `${no}Collection is stopped in WIRE, so new activity isn't being picked up; ${seen}.`
            : disconnected ? `${no}WIRE is running, but no Copilot history source is connected yet, so it isn't collecting; ${seen}.`
            : paused ? `${no}All approved history sources are paused; ${seen}.`
            : status.state === "paused" ? `Collecting only when you choose Refresh in WIRE; ${seen}.`
            : error ? `${no}${failure?.code ? plainFailure(failure) : "WIRE reports a collection error."} ${sentenceCase(seen)}.`
            : status.state === "collecting" ? `WIRE is checking for new activity now; ${seen}.`
            : status.connected === false ? `WIRE has no confirmed connection to Copilot history right now; ${seen}.` : null;
        const verdict = halted ?? (retrying
            ? `${onSchedule}; a chat was changing while WIRE read it, so WIRE reads it again at its next check; ${seen}.`
            : `${onSchedule}; ${seen}.`);
        const link = `[Collection status](${result.wireUrl ?? ""})`;
        // The first line carries the verdict and its link, so a reply that keeps only one line still keeps both.
        const setup = input.setupAsked && (status.state === "stopped" ? "WIRE is installed, but collection of Work IQ calls is stopped."
            : disconnected ? "WIRE is installed, but no Copilot history source is connected to collect Work IQ calls."
            : paused ? "WIRE is installed, but all approved sources for Work IQ calls are paused."
            : status.state === "paused" ? "WIRE is installed and checks for Work IQ calls only when you choose Refresh."
            : error ? "WIRE is installed, but it reported a collection error while checking for Work IQ calls."
            : status.state === "collecting" ? "WIRE is installed and is checking Copilot history for Work IQ calls now."
            : status.connected === false ? "WIRE is installed, but a connection to Copilot history isn't confirmed."
            : status.state === "collecting-on-interval" ? "WIRE is installed and checks for Work IQ calls in connected Copilot histories on schedule."
            : "WIRE is installed, but its collection state is unavailable.");
        const share = (value, total) => Number.isSafeInteger(value) && value >= 0 && Number.isSafeInteger(total) && total > 0 && value <= total
            ? `${pct(value, total)}% (${n(value)} of ${n(total)})` : null;
        const current = input.coverageAsked && input.bySource && input.origins?.length
            && `Current sources: ${input.origins.map(origin => {
                const source = status.sources?.[origin];
                // Discovery counts are today's inventory, never a breakdown of a saved check.
                const portion = share(source?.chats, result.savedChats);
                const listed = input.sourceCounts && source?.approved && source.state === "available" && !source.paused
                    && Number.isSafeInteger(source.chats) && source.chats >= 0;
                const chats = !listed ? "" : portion ? `, ${portion} of today's saved chats` : `, ${n(source.chats)} chats listed`;
                return `${SURFACES[origin]}: ${sourceState(source)}${chats}`;
            }).join("; ")}.`;
        const reading = setup ? [setup, error && failure?.code && plainFailure(failure),
            retrying && "A chat was changing while WIRE read it.", `${sentenceCase(seen)}.`].filter(Boolean).join(" ")
            : current ? `${current} ${verdict}` : verdict;
        const lead = `${reading} ${link}`;
        // WIRE's own gap line when it serves one (null: nothing to say); else the plugin's count from the last check.
        const unread = "historyGap" in status ? status.historyGap ? `${status.historyGap} ${link} shows which and why.` : null
            : check?.outcome === "partial" && coverage
            ? `${n(coverage.unavailable ?? 0)} of your ${n(coverage.eligible)} saved chats couldn't be read and ${n(coverage.limited ?? 0)} were only partly read; ${link} shows which and why.`
            : null;
        const exclusions = Object.entries(coverage?.excluded ?? {}).filter(([, count]) => Number.isInteger(count) && count > 0)
            .map(([reason, count]) => `${n(count)} ${reason.replaceAll("-", " ")}`).join(", ");
        const checked = check?.sourcesChecked, eligible = check?.eligibleSources;
        const checkedShare = share(checked, eligible);
        const checkedChats = eligible === 0 ? "The saved check had no eligible chats."
            : checkedShare ? `WIRE checked ${checkedShare} of eligible chats.` : null;
        const sourceLimit = input.coverageAsked && (input.bySource || status.sources) && (current && Object.hasOwn(status, "lastCheck") && !check
            ? "There is no saved check to establish which sources were read."
            : "Source availability and combined chat counts don't establish which sources were read.");
        const checkDetails = input.coverageAsked && [
            times.windowStart && times.windowEnd && `Window checked: ${times.windowStart} to ${times.windowEnd}.`,
            times.lastSavedCheck && `Saved check: ${times.lastSavedCheck}.`,
            checkedChats,
            check?.outcome === "partial" && "That check was partial.",
            sourceLimit,
            exclusions && `Excluded from that check: ${exclusions}.`,
            failure?.nextCompletedAt && `Earlier failure${times.lastFailure ? ` on ${times.lastFailure}` : ""}: ${plainFailure(failure).replace(/^Its last recorded failure: /, "")} A later check completed; that doesn't establish full coverage.`,
        ].filter(Boolean).join(" ");
        const answerBlock = [lead, checkDetails, unread?.replace(link, "Collection status")].filter(Boolean).join("\n\n");
        // Asked about the Work IQ plugin: each source's plugin, version and address as WIRE's checks recorded them lead the answer.
        const workIqFirst = Boolean(input.workIqAsked && result.workIqLines);
        const mustContain = [/^(Yes|No)\b/.exec(verdict)?.[1], clock(times.lastChecked), clock(times.lastNewActivity), result.wireUrl].filter(Boolean);
        const counted = Boolean(unread) && /\d/.test(unread);
        // Collection status looked up to support another question's answer: no verdict to lead with, at most one line.
        if (workIqFirst) {
            // Either read can finish first. Neither snapshot is the comparison.
            if (input.compareRequestSettings && !input.sdkAsked) return { noChart: true, present: COMPARE_SETTINGS };
            const lines = result.workIqLines.split("\n").filter(line => input.sdkAsked || !line.startsWith("- Work IQ SDK:")).join("\n");
            const versions = lines.split("\n").map(line => line.replace(/^- /, "").split(". Seen at WIRE's checks")[0]);
            const servers = versions.map(line => /^([^:]+): [^;]*?, MCP server \S+ at (\S+)(?: over \w+)?, (on|turned off) in Copilot's MCP settings\.?$/.exec(line));
            const shared = servers.length > 1 && servers.every(item => item && item[2] === servers[0][2]);
            const enabled = shared && servers.filter(item => item[3] === "on").map(item => item[1]);
            const pluginOn = versions.every(line => line.includes("(plugin on)"));
            const opening = input.versionOnly ? versions.join("; ") : shared
                ? `${pluginOn ? `The plugin is on in ${servers.length === 2 ? "both" : "all"} sources; the` : "The"} MCP server at ${servers[0][2]} is ${!enabled.length ? "disabled in all" : enabled.length === servers.length ? "enabled in all" : `enabled only in ${enabled.join(" and ")}`}.` : null;
            return { answerBlock: `${WORKIQ_HEAD}\n${lines}`, ...(opening && { opening }),
                answer: `${opening ? "Start with `opening`. " : ""}Give only the requested settings from \`workIqLines\` for each source, not collection status or chat coverage. Include the SDK line only when asked about the SDK. ${WORKIQ_SETTINGS}` };
        }
        if (input.supporting) return {
            present: "This is a supporting check for the question you're already answering, not its answer. Don't say whether WIRE is up to date, don't open with it, and don't quote its times "
                + `unless the answer depends on how current the data is (an empty or very recent period); then one clause, after the answer: "WIRE last looked for new activity on ${times.lastChecked ?? "a time WIRE didn't record"}". `
                + "Leave chat coverage out: the store-wide counts here aren't scoped to the period you're answering; that period's own result says when its chats weren't fully read.",
            suggestions: [],
        };
        const compareChats = input.coverageAsked && input.compareChatTotals;
        if (!setup && input.coverageAsked && input.fullReadAsked && !compareChats && !input.bySource) {
            const full = share(fullyReadChats(coverage), coverage?.eligible);
            const saved = times.lastSavedCheck ? `The saved check on ${times.lastSavedCheck}` : "The saved check (date unavailable)";
            const opening = !check ? "There is no saved check for the number of chats read in full."
                : coverage?.eligible === 0 ? `${saved} had no eligible chats.`
                : full ? `${saved} shows ${full} of eligible chats were read in full.`
                : `${saved}: WIRE can't verify how many chats were read in full.`;
            const latest = times.lastChecked && times.lastChecked !== times.lastSavedCheck && `WIRE last checked for activity on ${times.lastChecked}.`;
            const interpretation = [opening, latest].filter(Boolean).join(" ");
            return { opening, answerBlock: `${interpretation} ${link}`, mustContain: [opening, result.wireUrl].filter(Boolean),
                reading: { interpretation, alternatives: [] }, answer: "Give the saved check's reading and Collection status link once. Don't substitute current chat counts." };
        }
        if (!setup && (compareChats || current && (input.sourceReadAsked || input.availabilityAsked))) {
            const missing = Object.hasOwn(status, "lastCheck") && !check;
            const opening = compareChats ? `${input.proofAsked ? "No, the" : "The"} difference between the two totals doesn't tell you how many chats WIRE missed.`
                : input.availabilityAsked ? current : input.sourceGap
                ? `${input.proofAsked ? "No, availability" : "Availability"} alone can't identify which source had unread or partly read chats.`
                : missing
                ? `${input.proofAsked ? "No, there" : "There"} is no saved check to show which histories WIRE read.`
                : `${input.proofAsked ? "No, the" : "The"} ${checkedShare ? "combined chat count" : "check"} doesn't show which histories WIRE read.`;
            const partial = [["limited", "only partly read"], ["unavailable", "unreadable"]].flatMap(([key, label]) => {
                const value = coverage?.[key], portion = share(value, coverage?.eligible);
                return value && portion ? [`${portion} ${value === 1 ? "was" : "were"} ${label}`] : [];
            });
            const latest = times.lastChecked && times.lastChecked !== times.lastSavedCheck && `WIRE last checked for activity on ${times.lastChecked}.`;
            const savedLine = check ? `The counts come from the saved check${times.lastSavedCheck ? ` on ${times.lastSavedCheck}` : ""} (manual refresh). ` + [
                checkedShare ? `WIRE checked ${checkedShare} of the chats that met its rules then.` : checkedChats ?? "The number of chats checked isn't recorded.",
                check.outcome === "partial" && `Checking a chat doesn't mean reading it in full. The result was partial${partial.length ? `: ${partial.join("; ")}` : ""}.`,
                input.exclusionsAsked && exclusions && `Excluded from that check: ${exclusions}.`,
            ].filter(Boolean).join(" ") : compareChats && (missing ? "There is no saved check to compare." : "The saved check isn't available.");
            const retained = check && input.origins?.every(origin => status.sources?.[origin]?.interactions > 0)
                && `WIRE has activity from ${input.origins.length === 1 ? "this source" : "each of these sources"}, but not necessarily from that check.`;
            const attempt = !failure?.nextCompletedAt && typeof status.error === "string" && status.error
                && `Failed attempt${times.lastFailure ? ` on ${times.lastFailure}` : ""}${failure?.code ? ` (${failure.code})` : ""}: ${status.error}`;
            const gap = (compareChats || input.sourceReadAsked) && status.historyGap && `**Current list:** ${unread}`;
            const inventory = compareChats && !gap && (Number.isSafeInteger(result.savedChats)
                ? `Current list: ${n(result.savedChats)} saved chats.` : "The current saved chat count isn't available.");
            let interpretation = opening;
            if (compareChats || input.sourceReadAsked && !input.sourceGap) {
                const basis = compareChats && check && "Today's list can include a different set of chats.";
                const sourcesNow = compareChats ? input.sourceCounts && current : [current, retained].filter(Boolean).join(" ");
                interpretation = [[opening, basis].filter(Boolean).join(" "), [latest, savedLine].filter(Boolean).join(" "),
                    attempt, inventory, sourcesNow].filter(Boolean).join("\n\n");
            } else if (input.sourceGap) {
                interpretation = [opening, gap && "WIRE reports gaps for all saved chats together, not by source.", input.sourceCounts && current].filter(Boolean).join(" ");
            }
            return { opening, answerBlock: `${interpretation}\n${gap || link}`, mustContain: [opening, result.wireUrl].filter(Boolean),
                noChart: true, reading: { interpretation, alternatives: [] }, readingRule: "The reading already starts with the answer. Give it once.",
                ...(gap && { coverageLine: gap, coverage: "The saved check and the current saved chats are separate counts. Never infer which sources were read." }),
                answer: `Post reading.interpretation as written, then ${gap ? "coverageLine with its link" : "the [Collection status](wireUrl) link"} once.`,
                present: "Use closingSentence only for task_complete. Keep any failed attempt and its recorded error verbatim. Don't infer which chats changed or which histories were skipped. Current counts aren't counts read at the saved check." };
        }
        return {
            answerBlock, mustContain, ...((setup || current) && { opening: setup || current }),
            // The same counted line, for an answer that only uses collection status as a caveat (a report, an empty result).
            ...(counted && { coverageLine: unread, coverage: "Required whenever you mention chats WIRE couldn't read, in any answer or report: quote coverageLine as written, with its counts and link; never \"some chats\"." }), verdict: /^(Yes|No)\b/.exec(verdict)?.[1] ?? null,
            // coverageLine carries the Collection status link itself, so the link is given once: in it when present, else after the verdict.
            answer: `Required: write the reply yourself: open with \`reading.interpretation\` as written (${scheduleQuestion ? "it starts with the verdict, Yes or No, and gives both times" : "it says what WIRE found and gives both times; add no Yes or No before it"}), then `
                + (counted ? "coverageLine as written, which holds the [Collection status](wireUrl) link; give that link only there, once" : "the [Collection status](wireUrl) link")
                + "; add only what the user asked beyond it, and no closing caveat.",
            reading: { interpretation: [reading, checkDetails].filter(Boolean).join(" "), alternatives: [] },
            present: "Required: answer the question first with that reading; give times as the result's `times`, in WIRE's time zone as WIRE's screens name it, never UTC or ISO timestamps. "
                + "Say what went wrong in plain words; leave error codes, stage names and field names out unless the user asks for them. One line about unread chats with the Collection status link is the only caveat.",
            suggestions: [],
        };
    },

    wire_search(input, result) {
        // Each line is one interaction's matches of the same text, so a heading counts matches (WIRE's own count), never lines, and
        // names interactions only for matches that belong to one (a saved report or a setting is no interaction).
        const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "es"}`;
        const sum = list => list.reduce((total, match) => total + (match.count ?? 1), 0);
        const inInteractions = list => { const own = list.filter(match => match.interactionId);
            return { matches: sum(own), interactions: new Set(own.map(match => match.interactionId)).size }; };
        const tally = list => {
            const matches = sum(list), own = inInteractions(list);
            return own.matches === matches && own.interactions !== matches ? `${plural(matches, "match")} in ${own.interactions} interaction${own.interactions === 1 ? "" : "s"}` : plural(matches, "match");
        };
        const byCategory = new Map();
        for (const match of result.matches ?? []) byCategory.set(match.category ?? "Other matches", [...(byCategory.get(match.category ?? "Other matches") ?? []), match]);
        if (!byCategory.size) return {};
        const shown = result.matches ?? [], listed = sum(shown), own = inInteractions(shown);
        // WIRE's own total leads; the listed matches say how many are in interactions and how many elsewhere.
        const total = Number.isSafeInteger(result.total) && result.total >= listed ? result.total : listed;
        const where = own.matches && own.matches < listed ? `${own.matches} in ${own.interactions} interaction${own.interactions === 1 ? "" : "s"} and ${listed - own.matches} elsewhere`
            : own.matches === listed && own.interactions !== listed ? `in ${own.interactions} interaction${own.interactions === 1 ? "" : "s"}` : "";
        const found = `WIRE Search found ${plural(total, "match")} for "${result.query ?? input.query ?? ""}"`
            + (listed < total ? `; the first ${listed} are listed below${where ? `, ${where}` : ""}.` : where ? `, ${where}.` : ".");
        // The match list ready to paste: a heading per category with its count, one line per match with its time and link. A title that
        // is the quoted text itself isn't written twice.
        const same = (a, b) => String(a ?? "").replace(/\s+/gu, " ").replace(/…$/u, "").trim() === String(b ?? "").replace(/\s+/gu, " ").replace(/…$/u, "").trim();
        const line = match => `- ${[match.provenance, !(match.quote && same(match.title, match.quote)) && match.title,
            match.recorded && (match.provenance ? `Interaction: ${match.recorded}` : match.recorded),
            match.field && !(match.field === "source" && match.provenance) && `in the ${match.field}`,
            match.count > 1 && `matched ${match.count} times in this interaction`, match.quote && `"${match.quote}"`].filter(Boolean).join(" · ")}`
            + (match.evidenceUrl ?? match.wireUrl ? ` · [Open in WIRE](${match.evidenceUrl ?? match.wireUrl})` : "");
        const listBlock = [found, ...[...byCategory].map(([category, list]) => `**${category} (${tally(list)})**\n${list.map(line).join("\n")}`)].join("\n\n")
            + (result.unsearched ? `\n\n${result.unsearched}` : "");
        // Each match reaches the agent as its one ready line, under its heading: separate fields (a time, a quote) only invite retyping.
        const sections = [...byCategory].map(([category, list]) => ({ heading: `**${category} (${tally(list)})**`, lines: list.map(line) }));
        return { listBlock, listMark: [...byCategory.keys()][0], found, sections, present: "Required: write the reply yourself: open with `found` as written (matches, not calls or requests: one interaction can match more than once), then every entry in `sections`, in order, before you complete: "
            + "its `heading` as written, then each of its `lines` written whole, exactly as given, one per match: its time, where the text appears, its quote (keep \"…\" even inside a long word) and its link are WIRE's own, never retyped, reworded, shortened or left out. "
            + "Only a prompt or follow-up marked 'you sent' shows the person sent those words. A Copilot reply, a source label or an agent's text does not. Don't generalize from a partial list. "
            + (result.unsearched ? "Then `unsearched` as written." : "") };
    },

    wire_eval_patterns(input, result) {
        const period = result.period;
        const population = input.kind === "failed" ? "a failed call" : "a problem";
        const scope = input.kind === "failed" ? "Failed Work IQ calls" : input.kind === "empty-or-missing" ? "Empty or missing Work IQ results"
            : input.kind === "completed-empty" ? "Empty Work IQ read results" : input.kind === "no-result" ? "Work IQ calls without a recorded result" : null;
        const empty = result.classes?.["completed-empty"], missing = result.classes?.["no-result"];
        const readResults = empty && missing && result.calls && `Empty reads: ${pct(empty.calls, result.calls)}% (${empty.calls} of ${result.calls} calls); no recorded result: ${pct(missing.calls, result.calls)}% (${missing.calls} of ${result.calls} calls).`;
        if (result.details) {
            const scopeLine = result.rankedCases && result.problemLine && !input.followUpAsked && !input.retryAsked && !input.qualityAsked
                && `${chartRange(result)}, ${timeZoneName(period.timeZone)}: ${result.problemLine}`;
            const outcomes = input.caseAftermath && result.details.length && caseOutcomeChart(result);
            const resolution = input.caseResolutionAsked && "A later matching call that completed in the same chat doesn't prove the original request was resolved; without a confirmed completion, resolution is still unknown.";
            return { ...(scopeLine && { finding: resolution || outcomes?.finding || scopeLine,
                opening: [resolution, outcomes?.finding, `By evidence strength: ${result.rankedCases}.`, scopeLine].filter(Boolean).join(" ") }),
                ...(outcomes && { chartBlock: outcomes.chartBlock }),
                present: `${EVAL_ANSWER} Keep the details in evidence order. Use each case's own \`patternIds\` for its JSON. Give the request once at its first link unless already named in the follow-up list. For \`sameRequestAs\`, name that case and time beside the link, not a bare link. Shared requests don't share error details or pattern IDs. Request excerpts stay in chat, never in JSON or saved cases.`
                    + (outcomes ? " Zero means not confirmed, including in tables. It doesn't prove you didn't write again or a call never completed. For distinct confirmed requests within a case, count `both` only once. Missing evidence doesn't prove disjoint groups. Don't assume overlap or add counts across cases." : "") };
        }
        if (input.outcomeRates && result.calls && result.classes) {
            const labels = { failed: "Failed calls", "completed-empty": "Empty reads", "no-result": "No recorded result", incomplete: "Partial results or connection failures" };
            const keys = input.kind === "empty-or-missing" ? ["completed-empty", "no-result"]
                : input.kind ? [input.kind] : input.rateClasses ?? Object.keys(labels);
            const rows = keys.map(key => {
                const kind = result.byKind?.find(entry => entry.kind === key);
                const count = result.classes[key]?.calls ?? kind?.calls;
                return { k: labels[key] ?? kind?.label, count, n: pct(count, result.calls) };
            });
            if (rows.every(row => row.k && Number.isSafeInteger(row.count))) {
                const finding = rows.map(row => `${row.k}: ${row.n}% (${row.count} of ${result.calls} ${result.calls === 1 ? "call" : "calls"})`).join("; ") + ".";
                const dates = `${chartRange(result)}, ${timeZoneName(period.timeZone)}${scopeOf(input, result)}`;
                return { finding, answerBlock: `${finding} ${dates}${rolling({ ...input, days: input.days ?? 30 }, period, result)}.`,
                    chartBlock: block({ rows: rows.map(({ k, n }) => ({ k, n })), category: "Outcome", measure: "Share of calls (%)",
                        type: "Percentage", horizontal: true, stacked: false, order: rows.map(row => row.k), title: finding, subtitle: `Share of all Work IQ calls checked, ${dates}` }),
                    reading: { interpretation: dates }, suggestions: [] };
            }
        }
        if (!result.overall && input.kind) return {
            ...(input.kind === "empty-or-missing" && readResults && { finding: readResults }),
            answerBlock: `${!result.calls ? emptyFinding(input, result).slice(0, -1) : `${input.kind === "empty-or-missing" && readResults ? readResults : `${scope ?? `Work IQ calls matching ${input.kind}`}: 0% (0 of ${result.calls} calls).`} ${range(period)}`}, ${timeZoneName(period.timeZone)}${rolling({ ...input, days: input.days ?? 30 }, period, result)}.`,
            present: "For a follow-up about those calls, suggest no cases or save. Only change the filters when the user asks.", noChart: true, suggestions: [],
        };
        if (!result.overall) return {
            reading: { interpretation: `Work IQ tool calls with a problem, ${range(period)}, ${timeZoneName(period.timeZone)}.`, alternatives: [] },
            suggestions: [`Which of my failed Work IQ interactions from the last 30 days would make good Work IQ eval cases?`],
            present: `Required: write as your reply (not only in the completion summary), in one or two sentences, that ${result.calls ? `WIRE recorded ${result.calls} Work IQ tool call${result.calls === 1 ? "" : "s"} ${when(period.from, period.to)} and none had a problem` : emptyFinding(input, result).slice(0, -1)}, `
                + "so there is nothing to build an eval case from, and offer the suggestion. Nothing else: no collection check, no general caveats, no cases, JSON, chart or save offer.",
        };
        const top = result.patterns?.find(pattern => pattern.recorded);
        // Every kind of problem the chart shows, in words too, each with its share percentage first: the text never names only some.
        const kinds = (result.byKind ?? []).filter(entry => entry?.label && entry.phrase);
        const kindLines = kinds.length > 1 ? kinds.map(entry => `- ${entry.label}: ${entry.phrase}`).join("\n") : null;
        const after = { ...result.afterProblems, ...result.confirmedAfter };
        if (result.afterFailedCalls) {
            const scope = `${chartRange(result)}, ${timeZoneName(period.timeZone)}${scopeOf(input, result)}${rolling({ ...input, days: input.days ?? 30 }, period, result)}`;
            const { finding, detail, opening } = failedCallReading(result.afterFailedCalls, scope);
            // Asked when it was tried again: each failed call's own repeat time and outcome, right after the finding and before its
            // uncertainty. A how-often or whether question keeps the short finding.
            const each = input.repeatTimes === true && repeatLines(result.afterFailedCalls);
            const lead = opening.split("\n\n")[0];
            return { finding, opening: each ? [lead, each, opening.slice(lead.length).trim()].filter(Boolean).join("\n\n") : opening, reading: { interpretation: detail, alternatives: [] },
                suggestions: [] };
        }
        const share = (label, count) => `${label}: ${pct(count, result.calls)}% (${count} of ${result.calls} calls).`;
        const partial = kinds.find(entry => entry.kind === "partial")?.calls ?? 0;
        const transport = kinds.find(entry => entry.kind === "transport")?.calls ?? 0;
        const incomplete = result.classes?.incomplete?.calls;
        const followUp = input.followUpAsked && after.followUpInRequest && `You wrote again in ${after.followUpInRequest} with ${population}, counting only follow-ups in the same request; WIRE can't tell whether you repeated or reworded the question in a separate request.`;
        const finding = input.qualityAsked ? "WIRE can't judge whether an answer was right."
            : input.kind === "empty-or-missing" && readResults ? readResults
            : followUp ? followUp
            : input.retryAsked && result.confirmedAfter
            ? `WIRE confirmed another call to the same tool and operation in ${after.sameCallLater} with ${population} and a later completion in ${after.sameCallCompletedLater}. ${result.repeatLimit} This shows order, not intent or whether the second attempt worked.`
            : input.retryAsked && result.repeatLimit ? result.repeatLimit
            : input.retryAsked && after?.sameCallLater && after.sameCallCompletedLater
            ? `The same tool and operation were called again in ${after.sameCallLater} with ${population} and a later call completed in ${after.sameCallCompletedLater}; this shows order, not a confirmed retry.`
            : null;
        if (result.retrySummary && finding) {
            const dates = `${chartRange(result)}, ${timeZoneName(period.timeZone)}${scopeOf(input, result)}`;
            return { finding, opening: `${finding} ${dates}.`, reading: { interpretation: dates, alternatives: [] }, suggestions: [] };
        }
        return {
            ...(finding && { finding }),
            ...(input.qualityAsked && { opening: [finding, `${chartRange(result)}, ${timeZoneName(period.timeZone)}.`,
                !input.kind && readResults,
                !input.kind && result.calls && Number.isInteger(incomplete) && (partial + transport === incomplete
                    ? `${share("Partial results", partial)} ${share("Connection failures without a response", transport)}`
                    : share("Partial results or connection failures", incomplete)),
                !input.kind && result.calls && result.classes?.failed && share("Recorded failures", result.classes.failed.calls),
                "A later message doesn't prove a bad answer."].filter(Boolean).join(" ") }),
            ...(followUp && !input.qualityAsked && { opening: [followUp, `${chartRange(result)}, ${timeZoneName(period.timeZone)}.`,
                after.sameCallCompletedLater && `WIRE confirmed a later completion of the same operation in ${after.sameCallCompletedLater}.`].filter(Boolean).join(" ") }),
            ...(kindLines && { kindLines }),
            reading: { interpretation: `${scope ?? (input.kind && kinds.length ? `Work IQ calls: ${kinds.map(item => item.label).join(", ")}` : "Work IQ tool calls WIRE recorded as failed, with no result, incomplete or with an empty read result, grouped into patterns")}, ${range(period)}, ${timeZoneName(period.timeZone)}${rolling({ ...input, days: input.days ?? 30 }, period, result)}.`,
                // A question already scoped to one kind of problem (timeouts) has no broader reading; one scoped to a tool keeps that tool.
                alternatives: input.kind ? [] : [{ reading: "only the calls Work IQ recorded as failed, with each call's details", prompt: `What failed in ${input.tool ? `my ${input.tool} calls` : "Work IQ"} ${when(period.from, period.to)}?` }] },
            suggestions: take([
                // A pattern names its own dates only sometimes; without them the question covers the period it came from.
                top && `Why did ${top.label.split(" · ")[0]} fail ${top.when ? (top.when.includes(" to ") ? `from ${top.when}` : `on ${top.when}`) : when(period.from, period.to)}?`,
                period.from !== period.to && `How did my Work IQ problems trend ${when(period.from, period.to)}?`,
            ]),
            present: kindLines ? `${EVAL_ANSWER} Required: right after the overall line, write \`kindLines\` as written: every kind of problem the chart shows, each with its share, never only some of them.` : EVAL_ANSWER,
        };
    },

    // A saved eval file: where it went and that WIRE's own records weren't changed, both in the answer to post, never left to the model.
    wire_save_eval_cases(input, result) {
        if (result.saved !== true || typeof result.file !== "string") return {};
        const cases = Number.isInteger(result.cases) ? `${result.cases} suggested eval case${result.cases === 1 ? "" : "s"}` : "The suggested eval cases";
        const answerBlock = [`Saved ${cases}${result.period ? ` for ${range(result.period)}` : ""} to ${result.file}.`, "",
            `${typeof result.opensWith === "string" ? `${result.opensWith} ` : result.charts?.length ? "It opens with charts of the problem kinds and the cases by severity, then the patterns the cases rest on. " : ""}Every case is a suggestion. `
                + "Nothing was saved in WIRE: its own records weren't changed."].join("\n");
        return { answerBlock, opening: answerBlock.split("\n")[0], mustContain: [result.file, "Nothing was saved in WIRE"],
            answer: "Required: write the reply yourself (never check the file with a shell or file tool: it is saved): the full path (`file`), what the file opens with, that every case is a suggestion, and that nothing was saved in WIRE (its own records weren't changed); add only what the user asked beyond it. "
                + "Wherever the reply shows the cases (a list or a json block), each case's patternIds are exactly its `casePatterns` entry, as saved: never pair a case with a pattern by its evidence link, since cases from different patterns can share an interaction." };
    },

    // A findings deck, saved or not: the deck's own ready answer is the reply, posted as a message like every WIRE answer.
    wire_save_findings_deck(input, result) {
        if (typeof result.answerBlock !== "string") return {};
        const answerBlock = input.powerPointAsked && result.saved ? result.answerBlock.replace("as an HTML deck for", "as an HTML deck (not a PowerPoint file) for") : result.answerBlock;
        return { answerBlock, mustContain: result.mustContain ?? [], answer: result.answer };
    },
};

// A recorded collection failure in plain words. Codes stay on WIRE's Collection status page.
function plainFailure(failure) {
    const changed = failure.code === "COLLECTION_SOURCE_CHANGED" || failure.causeCodes?.includes?.("COLLECTION_SOURCE_CHANGED") || failure.cause?.code === "COLLECTION_SOURCE_CHANGED";
    if (changed && failure.retrying === false) return "The Copilot app kept changing its chats for several minutes, so WIRE couldn't read them; WIRE's Collection status page says what to do.";
    return changed ? "Its last recorded failure: a chat's history changed while WIRE was reading it, so that check stopped."
        : "Its last recorded failure: a check stopped with an error, which WIRE's Collection status page shows in full.";
}

// Rejections are WIRE correctly refusing something; errors are something that broke.
const REJECTED = "Say plainly what WIRE can't do and offer the alternatives as prompts for what WIRE can do, never the refused request again. Stop there: don't estimate or rebuild it from other WIRE results (for example days, periods or filters where one value happened to dominate), because those numbers would be your estimate, not WIRE's count.";
const REJECTIONS = {
    outcomes_not_trend: [],
    interaction_hidden: [],
    compare_unsupported_dimension: ["See how each response model's interactions changed over time with WIRE Trends' models measure (wire_trends, measures [\"models\"])",
        "Compare the tools or services those requests used with wire_compare"],
    interaction_not_found: ["Find it by its time with wire_get_interaction and `at`, or by words from it with wire_search"],
    call_not_found: ["Read the whole interaction with wire_get_interaction"],
    draft_exists: ["Add to that draft by its id"],
    draft_not_found: ["List the drafts with wire_report_drafts"],
};

// A rejection with one alternative WIRE can answer as is: say what WIRE can't do, then show that alternative's WIRE numbers.
const FOLLOW = {
    outcomes_not_trend: "Say nothing about this to the user. Call wire_query now with the same period and filters (a service as filters.workloads, a tool as filters.tools) and no groupBy, and answer from its ready answer: each tool's share and success rate, then why calls failed.",
    compare_unsupported_dimension: "Say in one line that WIRE records which model answered but can't compare how models did. Then, in the same reply, call wire_trends with measures [\"models\"] "
        + "for the period asked (default the last 30 days) and show its per-model counts as usage, never as performance, with its chart if it has one. Offer the other alternative as a prompt.",
};
export function rejectionOf(error) {
    return Object.hasOwn(REJECTIONS, error?.code)
        ? { responseType: "rejection", code: error.code, message: error.message, alternatives: REJECTIONS[error.code], next: FOLLOW[error.code] ?? REJECTED }
        : null;
}

// The chat reads a tool result whole only up to about 20 KB; a longer one fails to read and the model splits the question.
// So a result stays under this, by leaving out its bulkiest day-by-day series first (the ready answer and chart are already built),
// then the lists in Copilot's own record of the period (any the question asked about are in the ready answer), for eval patterns
// each kind's per-tool counts and the list for the other follow-up question, then each group's explanation and the figures the answer
// already gives in words, then Copilot's record shortened to its figures' text and then left out with a note. Last, for any tool, the
// data's largest list is halved until the result fits, saying how many it leaves out. Guidance and the ready answer are never cut.
const RESULT_LIMIT = 18000;
const SERIES = new Set(["daily", "points"]);
const SERIES_OMITTED = "Left out so this result fits in one read; the answer above already uses it. Ask for a shorter period for the day-by-day values.";
const COPILOT_LISTS = new Set(["byTool", "byType", "copilotVersions", "effort", "effortByModel"]);
const COPILOT_LISTS_OMITTED = "Its lists (by tool, failure type, Copilot version, effort and model) were left out so this result fits in one read; any the question asked about are in the answer above.";
const GROUP_PROSE = ["description", "nextStep"];
const GROUP_PROSE_OMITTED = "Each group's description and next step were left out so this result fits in one read.";
// Figures the ready answer, say.phrases and timeLines already give in words.
const GROUP_REPEATS = ["medianMs", "p95Ms", "successPercent", "sharePercent"];
const GROUP_ZEROS = ["noResultRecorded", "partial", "transport"];
const COPILOT_OMITTED = "Copilot's own record of these calls and chats (results saved to a file, size limits, how full the chats were, Copilot's failure types, versions and effort) was left out so this result fits in one read. WIRE has it: a question about those facts gets it.";
// Only for eval patterns: each kind's per-tool counts (kindLines carries each kind's share), and the list for the other of its two
// follow-up questions (calls tried again, requests asked again).
const EVAL_TOOLS_OMITTED = "Each kind's per-tool counts were left out so this result fits in one read; ask about one kind of problem for them.";
const EVAL_OTHER_OMITTED = {
    asked: "The requests asked again (askedAgain, its chart) were left out so this result fits in one read; a question about requests asked again gets them.",
    retry: "Each pattern's outcome when its call was tried again (retryLines) was left out so this result fits in one read; a question about calls tried again gets it.",
};
// Last, for any tool: the data's largest list is halved, again until the result fits, never the guidance or the ready answer.
const NEVER_CUT = new Set(["reply", "present", "say", "chart", "answer", "reading", "answerBlock", "listBlock", "chartBlock", "shareBlock", "askedAgainBlock", "parts", "otherParts", "reportFindings", "failuresByReason",
    "nextBlock", "mustContain", "overall", "saveOffer", "ranking", "updateNote", "wireLink", "unreadChats", "evalAnswer", "rule", "tokenLines"]);
const LEFT_OUT = "Lists ending in a leftOut count are only their first part, so this result fits in one read; ask about a shorter period, one tool or one kind of problem for the rest.";
// The line a first cut leaves at the end says how many are gone; a second cut removes it without counting it as one of them.
const MORE_LEFT = /^- \d+ more not listed here\. /;
function halveLargest(copy) {
    let best = null, spare = null;
    const shown = text => [copy.answerBlock, copy.listBlock].some(block => typeof block === "string" && block.includes(text));
    const walk = (holder, depth) => { for (const [key, value] of Object.entries(holder)) {
        if (depth === 0 && key === "opening" && copy.afterFailedCalls?.each) continue;
        if (depth === 0 && NEVER_CUT.has(key) || key.endsWith("Omitted") || key.endsWith("LeftOut") || typeof value === "string" && shown(value)) continue;
        const lines = typeof value === "string" ? value.split("\n").filter(line => line.startsWith("- ")) : null;
        const whole = Array.isArray(value) && value.length > 1 || lines?.length > 3 ? JSON.stringify(value).length : 0;
        // Support IDs give way later than another list as long, but not Copilot's chat errors after them: a failure without a line of its
        // own has its ID only there.
        const support = key === "idLines" && !lines?.some(line => line.startsWith("- Copilot chat error at ")), size = support ? whole / 2 : whole;
        if (size > (best?.size ?? 600)) best = { holder, key, size };
        else if (support && whole > 600) spare = { holder, key, size };
        if (value && typeof value === "object" && depth < 3) walk(value, depth + 1);
    } };
    walk(copy, 0);
    best ??= spare;
    if (!best) return false;
    const { holder, key } = best, value = holder[key], before = holder[`${key}LeftOut`] ?? 0;
    if (Array.isArray(value)) {
        // A call with a problem stays before one that went well, so its failure, agent and who ended it aren't the half left out.
        const keep = Math.ceil(value.length / 2);
        const problem = item => item && typeof item === "object" && typeof item.outcome === "string" && item.outcome !== "success";
        const kept = new Set([...value.keys()].sort((a, b) => problem(value[b]) - problem(value[a]) || a - b).slice(0, keep));
        holder[key] = value.filter((_, at) => kept.has(at));
        holder[`${key}LeftOut`] = before + value.length - keep;
    } else {
        const lines = value.split("\n"), items = lines.map((line, at) => line.startsWith("- ") ? at : -1).filter(at => at >= 0);
        const cut = items[Math.ceil(items.length / 2)], gone = items.length - Math.ceil(items.length / 2) - (before && MORE_LEFT.test(lines[items.at(-1)]) ? 1 : 0);
        holder[key] = `${lines.slice(0, cut).join("\n")}\n- ${before + gone} more not listed here. Ask about a shorter period or one tool for them.`;
        holder[`${key}LeftOut`] = before + gone;
    }
    copy.leftOut = LEFT_OUT;
    return true;
}
const withErrors = text => settled({ textResultForLlm: text }, dataAt(text), Infinity).textResultForLlm;
const uncut = Symbol("measured, not sent"), NOTICE_ROOM = "n".repeat(1024);
/** Whether a page of failures, without per-call details, has room for all its returned errors, with an update notice or without. */
export async function holdsErrors(input, result) {
    return Buffer.byteLength(withErrors((await unsettled("wire_find_failures", { ...input, [uncut]: true }, () => result, { note: NOTICE_ROOM })).textResultForLlm)) <= RESULT_LIMIT;
}
// {"count":8,"of":19,"text":"42.1% (8)"} as "42.1% (8) of 19". A share without a total, or in any other shape, stays as it is.
function shortShares(reading) {
    if (reading && typeof reading === "object") for (const [key, value] of Object.entries(reading)) {
        const share = value && typeof value === "object" && Object.keys(value).join() === "count,of,text" && Number.isInteger(value.of) && value.of > 0
            && Number.isInteger(value.count) && /^\d+(?:\.\d)?% \([\d,]+\)$/.test(value.text) && value.text.endsWith(`(${value.count.toLocaleString("en-US")})`);
        if (share) reading[key] = `${value.text} of ${value.of}`; else shortShares(value);
    }
}
export function fitted(sent, { tool, input = {} } = {}) {
    const text = value => answerText(value) ?? JSON.stringify(value);
    let out = text(sent);
    // Per-call details give way to the errors their failures' lines are still to get, the newest calls last.
    const crowded = value => { const all = withErrors(text(value)); return all !== text(value) && Buffer.byteLength(all) > RESULT_LIMIT; };
    if (tool === "wire_find_failures" && sent?.failures && crowded(sent)) for (let calls = sent.failures, kept = calls.length, less = sent; kept && less === sent;) {
        const shown = calls.slice(0, kept = Math.floor(kept / 2));
        less = { ...sent, failures: shown, failuresLeftOut: calls.length - kept, leftOut: LEFT_OUT, interactions: sent.interactions?.filter(item => shown.some(call => call.interactionId === item.interactionId)) };
        if (crowded(less)) less = sent; else out = text(sent = less);
    }
    if (input[uncut] || Buffer.byteLength(out) <= RESULT_LIMIT || !sent || typeof sent !== "object") return out;
    const copy = structuredClone(sent);
    const fits = () => Buffer.byteLength(out = text(copy)) <= RESULT_LIMIT;
    const groups = () => [...(Array.isArray(copy.groups) ? copy.groups : []), copy.otherGroup].filter(group => group && typeof group === "object");
    const facts = () => copy.copilotFacts && typeof copy.copilotFacts === "object" ? copy.copilotFacts : null;
    const steps = [];
    if (sent.answerBlock && hasCutoffs(tool, input, sent)) {
        // The first bullet can become the opening sentence. Keep every measured line in the answer, not twice in the data.
        for (const key of ["timeLines", "groupLines"]) {
            if (copy[key]?.split("\n").every(line => sent.answerBlock.includes(line.replace(/^- /, "")))) copy[key] = SHOWN;
        }
        if (fits()) return out;
    }
    // What a failure's own line gives word for word, its error and card sentences, is sent once before anything is left out.
    if (tool === "wire_get_interaction" && copy.parts) {
        const lines = copy.parts.map(part => part?.line).join("\n"), given = text => typeof text === "string" && text.length > IN_PARTS.length && lines.includes(text);
        for (const item of [...copy.failureFacts?.failures ?? [], ...(copy.calls ?? []).map(call => call?.failure)]) if (given(item?.message)) item.message = IN_PARTS;
        for (const card of copy.failureFacts?.shown?.failures ?? []) {
            card.sentences = card.sentences?.filter(text => !given(text));
            card.insights = card.insights?.filter(insight => !given(insight?.text));
        }
        if (fits()) return out;
    }
    // The bulkiest day-by-day series first, largest first.
    const found = [];
    const walk = value => { if (value && typeof value === "object") for (const [key, item] of Object.entries(value))
        SERIES.has(key) && Array.isArray(item) && item.length ? found.push({ holder: value, key, size: JSON.stringify(item).length }) : walk(item); };
    walk(copy);
    for (const { holder, key } of found.sort((x, y) => y.size - x.size)) steps.push(() => { holder[key] = null; holder[`${key}Omitted`] = SERIES_OMITTED; return true; });
    steps.push(() => {
        if (!facts()) return false;
        const drop = value => { if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) COPILOT_LISTS.has(key) ? delete value[key] : drop(item); };
        drop(copy.copilotFacts);
        copy.copilotFacts.listsOmitted = COPILOT_LISTS_OMITTED;
        return true;
    });
    if (tool === "wire_eval_patterns") {
        // The complete timed lines are already in the answer. Keep the anchor and run references together rather than halving the
        // list of matches: first on its own, when that makes the answer fit, and otherwise once the ranked patterns are gone.
        const timed = () => {
            const later = copy.afterFailedCalls;
            if (!input.repeatTimes || !later?.each?.length || !(copy.answerBlock ?? copy.opening)?.includes(repeatLines(later))) return false;
            copy.afterFailedCalls = { ...later, details: SHOWN, each: later.each.map(({ timing, run, tried, firstRepeat, laterCompleted, match, success }) => ({
                timing, run, tried, firstRepeat, laterCompleted, matchRun: match?.run,
                completedRun: firstRepeat === "completed" ? match?.run : success?.run,
            })) };
            return true;
        };
        const whole = copy.afterFailedCalls;
        if (timed() && fits()) return out;
        copy.afterFailedCalls = whole;
        if (copy.details?.length && copy.present?.startsWith(EVAL_ANSWER)) steps.push(() => {
            // Keep the selected evidence before repeating the skill's full case-writing rules.
            copy.present = "Use wire-evals and its case format. Keep each caseId with its own pattern IDs, severity, strength, recorded errors, criteria and links. Never quote prompts in cases or save without consent."
                + (copy.details.some(item => item.timing) ? " Copy `timing` whole." : "") + copy.present.slice(EVAL_ANSWER.length);
            return true;
        });
        // A partly timed pattern's phrase is longer than its two times, so the link its ready Markdown link already holds goes first.
        if (copy.details?.some(item => item.timing)) steps.push(() => {
            for (const entry of copy.details.flatMap(item => item.evidence ?? [])) if (entry.link && entry.md?.includes(entry.link)) delete entry.link;
            return true;
        });
        steps.push(() => {
            const kinds = (Array.isArray(copy.byKind) ? copy.byKind : []).filter(kind => kind && Array.isArray(kind.tools));
            if (!kinds.length) return false;
            for (const kind of kinds) delete kind.tools;
            copy.byKindToolsOmitted = EVAL_TOOLS_OMITTED;
            return true;
        });
        steps.push(() => {
            if (input.retryAsked) {
                if (!copy.askedAgain && !copy.askedAgainBlock) return false;
                delete copy.askedAgain; delete copy.askedAgainBlock;
                copy.askedAgainOmitted = EVAL_OTHER_OMITTED.asked;
            } else {
                if (!copy.retryLines) return false;
                delete copy.retryLines;
                copy.retryLinesOmitted = EVAL_OTHER_OMITTED.retry;
            }
            return true;
        });
        if (input.retryAsked && copy.retryLines && copy.patterns?.length) steps.push(() => {
            // The ranked case candidates duplicate the evidence in the requested outcomes. Drop them before cutting a retry list.
            copy.patternsLeftOut = copy.patterns.length;
            delete copy.patterns;
            copy.leftOut = LEFT_OUT;
            return true;
        });
        steps.push(timed);
    }
    steps.push(() => {
        if (!groups().some(group => GROUP_PROSE.some(key => key in group))) return false;
        for (const group of groups()) for (const key of GROUP_PROSE) delete group[key];
        copy.groupNotesOmitted = GROUP_PROSE_OMITTED;
        return true;
    });
    steps.push(() => {
        if (!groups().length) return false;
        for (const group of groups()) {
            for (const key of GROUP_REPEATS) delete group[key];
            for (const key of GROUP_ZEROS) if (group[key] === 0) delete group[key];
            // timeLines gives each group's typical and slowest-5% time.
            if (typeof sent.timeLines === "string" && sent.timeLines.includes(`- ${group.label}: `)) { delete group.typical; delete group.slowest5Percent; }
        }
        return true;
    });
    steps.push(() => {
        if (!facts()) return false;
        const isShare = value => value && typeof value === "object" && Object.keys(value).length === 3 && "count" in value && "of" in value && "text" in value;
        const collapse = value => { for (const [key, item] of Object.entries(value)) isShare(item) ? value[key] = item.text : item && typeof item === "object" && collapse(item); };
        collapse(copy.copilotFacts);
        return true;
    });
    steps.push(() => {
        if (!facts()) return false;
        delete copy.copilotFacts;
        copy.copilotFactsOmitted = COPILOT_OMITTED;
        return true;
    });
    for (const step of steps) if (step() && fits()) return out;
    // Before any list is cut, a call list the answer already holds whole makes room for the chat's name and the missing notes.
    if (!input.usualWords && (input.requestContextAsked || copy.callLines?.includes(NO_NOTE)) && copy.callLines && copy.answerBlock?.includes(copy.callLines)) { copy.callLines = SHOWN; if (fits()) return out; }
    // So do the shares in these two readings, each as one line of text with the same percentage, count and total.
    for (const key of ["fetchPatterns", "runFacts"]) shortShares(copy[key]);
    if (fits()) return out;
    for (let rounds = 0; rounds < 40 && halveLargest(copy); rounds++) if (fits()) return out;
    return out;
}

// An instant as an ISO time with its offset in WIRE's time zone; null for a missing time or an unknown zone.
export function zonedTime(instant, timeZone) {
    const date = new Date(instant ?? NaN);
    if (Number.isNaN(date.getTime()) || typeof timeZone !== "string" || !timeZone) return null;
    let format;
    try {
        format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23",
            hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "longOffset" });
    } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
    }
    const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
    const offset = parts.timeZoneName === "GMT" ? "+00:00" : parts.timeZoneName.replace(/^GMT/, "");
    if (!/^[+-]\d{2}:\d{2}$/.test(offset)) return null;
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}${offset}`;
}

// The header dates this preparation of the findings, not the recorded calls or the eventual chat post.
function engineeringReportHeader(result) {
    if (result?.responseType !== "value" || result.pages?.next || !(result.parts?.length || result.otherParts?.length)) return null;
    const { timeZone } = result.period ?? {}, generatedAt = zonedTime(new Date(), timeZone);
    // A near-empty calendar period is reported as its last seven days, so those are the findings' dates.
    const { from = null, to = null } = result.lastSevenDays?.groups?.length ? result.lastSevenDays : result.period ?? {};
    return generatedAt && { schema: "wire.engineering-report", version: 2, generatedAt,
        source: { product: "WIRE", timeZone, period: { from, to }, basis: result.hidden ? "visible activity only" : "all activity" } };
}

function fitsWhole(tool, input, guided, note) {
    const sent = forAgent(tool, note ? { ...guided, updateNote: note } : guided, input ?? {});
    return Buffer.byteLength(answerText(sent) ?? JSON.stringify(sent)) <= RESULT_LIMIT;
}

export const choicesFit = question => fitsWhole("wire_get_interaction", {}, question, NOTICE_ROOM);
function preparedResult(tool, input, guided, note) {
    // A report still to be read: only what the finished one takes from here, so nothing in it stands as an answer or a closing.
    if (guided?.reportFindingsNext) {
        const { reportFindingsNext: continueWith, responseType, partsReading, period, hidden, chats, unreadChats } = guided;
        [note, guided] = [null, { continueWith, responseType, partsReading, period, hidden, chats, unreadChats }];
    }
    if (note && guided && typeof guided === "object" && !Array.isArray(guided)) guided = { ...guided, updateNote: note };
    if (tool === "wire_find_failures" && input?.reportAsked) {
        const reportHeader = engineeringReportHeader(guided);
        if (reportHeader) guided = { reportHeader, ...guided };
    }
    const sent = forAgent(tool, guided, input ?? {});
    const result = { textResultForLlm: fitted(sent, { tool, input: input ?? {} }), resultType: "success" };
    // The whole guided result for the completion check, which isn't sent to the app. A setting or clock question isn't answered by how many
    // calls failed, so the check is told.
    Object.defineProperty(result, "guided", { value: tool === "wire_find_failures" && input?.unkeptAsked && guided ? { ...guided, unkeptAsked: true } : guided, enumerable: false });
    return result;
}

// One tool call as the model sees it. Failures explain themselves: what happened, WIRE's own reason
// word for word and what the user can do, instead of a generic error.
// `note`: a one-line notice for the user (a newer WIRE agent & skills, say), carried as `updateNote` and closing a ready answer.
// The chat's name and the missing notes give way: the result is built again without them, and given so when they newly take it over the
// limit, change its ready text or cost it anything else it had.
export async function toolResult(tool, input, run, options) {
    // A tool that saves a file writes it as it goes, so its words are the final ones from the start.
    return tool.startsWith("wire_save_") ? laidOut(tool, input, run, options) : oneAnswer(input, () => laidOut(tool, input, run, options));
}
async function laidOut(tool, input, run, options) {
    let facts;
    const result = await built(tool, input, async () => facts = await run(), options), chat = facts?.requestContext;
    if (!facts || !input?.requestContextAsked && !result.guided?.callLines?.includes(NO_NOTE)) return result;
    const usual = await built(tool, { ...input, usualWords: true }, async () => ({ ...facts, ...(chat && { requestContext: { ...chat, chat: undefined } }) }), { note: result.guided?.updateNote });
    const over = ({ textResultForLlm }) => Buffer.byteLength(textResultForLlm) > RESULT_LIMIT;
    const ready = ({ guided: { opening, closingSentence, answerBlock, failureContext, parts } = {} }) => plain(JSON.stringify([opening, closingSentence, answerBlock, failureContext, parts])).replaceAll(` · ${NO_NOTE}`, "");
    const all = ({ textResultForLlm }) => { const text = textResultForLlm.replaceAll(` · ${NO_NOTE}`, ""), [from, end] = dataAt(text), { present: _present, ...data } = resultData(text) ?? {}; return [text.slice(0, from), data, text.slice(end)]; }, was = all(usual), now = all(result);
    if (now[1].callLines === SHOWN) delete was[1].callLines;
    return over(result) && !over(usual) || ready(result) !== ready(usual) || !keeps(was, now) ? usual : result;
}
async function built(tool, input, run, options) {
    const finish = async (read, options) => { const result = await unsettled(tool, input, read, options);
        return settled(result, dataAt(result.textResultForLlm), RESULT_LIMIT, tool === "wire_eval_patterns"); };
    let facts, lists;
    const result = await finish(async () => {
        facts = await run();
        if (facts?.[supportList]) ({ [supportList]: lists, ...facts } = facts);
        return facts;
    }, options);
    if (!lists) return result;
    const rest = ({ textResultForLlm }, ids) => { const text = [ids, ids.split("\n").filter(line => !line.startsWith("- Copilot chat error")).join("\n"), requestIds(ids)]
        .flatMap(words => [JSON.stringify(words).slice(1, -1), words]).reduce((left, words) => left.replaceAll(words, "(IDs)"), textResultForLlm);
    const [from, end] = dataAt(text), { idLines: _ids, ...data } = resultData(text) ?? {}; return [text.slice(0, from), data, text.slice(end)]; };
    // The errors go with the IDs unless this answer already gives them.
    for (const list of input?.failureAsked || result.guided?.failureContext ? lists.slice(-1) : lists) {
        const next = await finish(() => ({ ...facts, idLines: list }), { note: result.guided?.updateNote });
        if (Buffer.byteLength(next.textResultForLlm) <= RESULT_LIMIT && !resultData(next.textResultForLlm)?.idLinesLeftOut && keeps(rest(result, facts.idLines), rest(next, list))) return next;
    }
    return result;
}
// Whether everything in one finished result is in another at the same place. What was cut from the first (`cut`) may be longer there.
function keeps(was, now, cut = false) {
    if (typeof was === "string") return stillSays(cut ? was.replace(/\n- \d+ more not listed here\. [^\n]*$/, "") : was, now, cut);
    if (!was || !now || typeof was !== "object" || typeof now !== "object") return was === now;
    let at = -1;
    return Array.isArray(was) ? Array.isArray(now) && (cut || was.length === now.length) && was.every(item => (at = now.findIndex((other, to) => to > at && keeps(item, other))) >= 0)
        : Object.entries(was).every(([key, value]) => /[lL]eftOut$|Omitted$/.test(key) || keeps(value, now[key], Boolean(was[`${key}LeftOut`])));
}
async function unsettled(tool, input, run, { note = null } = {}) {
    try {
        let facts = await run();
        const prepare = data => {
            const out = guide(tool, input, data), without = data?.failures?.[reasonLines]?.without;
            // The closing stays what it is without the services' names, even when it comes from a failure's own line.
            const closing = closingOf(tool, without ? guide(tool, input, { ...data, failures: { ...data.failures, [reasonLines]: without } }) : out, input ?? {});
            return leading(closing ? { ...out, closingSentence: closing } : out);
        };
        const supplemental = hasCutoffs(tool, input, facts);
        const incomplete = supplemental && queryGroups(facts).some(group => group.typical && !group[cutoffCounts]);
        let guided = prepare(incomplete ? withoutCutoffs(facts) : facts);
        // A notice given as a function is read once the result is in: a check still running then has had the lookup's time to finish.
        // A question waiting for the user's reply carries no other offer that the same reply could accept.
        note = guided?.waiting ? null : typeof note === "function" ? await note() : note;
        // Naming each listed failure's service never costs the result anything it would have carried.
        if (facts?.failures?.[reasonLines]?.without && !fitsWhole(tool, input, guided, note)) {
            facts = { ...facts, failures: { ...facts.failures, [reasonLines]: facts.failures[reasonLines].without } };
            guided = prepare(incomplete ? withoutCutoffs(facts) : facts);
        }
        // Opening with where failures were never costs the result anything it would have carried.
        if (tool === "wire_query" && failureLead(input, facts ?? {}) && !fitsWhole(tool, input, guided, note)) {
            facts = { ...facts, [usualOpening]: true };
            guided = prepare(incomplete ? withoutCutoffs(facts) : facts);
        }
        // Nor does saying how many calls the failed ones are out of.
        if (tool === "wire_query" && facts?.[allOutcomes] && !fitsWhole(tool, input, guided, note)) {
            facts = { ...facts, [allOutcomes]: undefined };
            guided = prepare(facts);
        }
        const result = preparedResult(tool, input, guided, note);
        const over = answer => Buffer.byteLength(answer.textResultForLlm) > RESULT_LIMIT;
        // Failures listed by reason that don't fit beside the rest of a usage answer go back to the form that is cut to fit, when that is shorter.
        if (facts?.failures?.[reasonLines] && over(result)) {
            const { [reasonLines]: _listed, ...failures } = facts.failures;
            const cut = await unsettled(tool, input, () => ({ ...facts, failures }), { note });
            if (Buffer.byteLength(cut.textResultForLlm) < Buffer.byteLength(result.textResultForLlm)) return cut;
        }
        // Reformat the same read, including its closing sentence, only if it doesn't fit: first without naming the longest time, then without the split.
        if (!supplemental || incomplete || !over(result)) return result;
        const brief = preparedResult(tool, input, prepare(countsOnly(facts)), note);
        return over(brief) ? preparedResult(tool, input, prepare(withoutCutoffs(facts)), note) : brief;
    } catch (error) {
        // A rejection is WIRE correctly refusing; it isn't presented as a failed tool call.
        const rejection = rejectionOf(error), why = error?.code === "interaction_hidden" ? "the request is hidden in WIRE"
            : error?.code ? "WIRE couldn't read that request" : "something went wrong in WIRE while preparing it";
        const { issue, answer } = input?.issueAsked || input?.issueJsonAsked ? noIssue(null, why) : {};
        if (rejection) return { textResultForLlm: JSON.stringify({ ...rejection, issue, ...(issue && { answer }) }), resultType: "success" };
        const failure = failureResult(tool, error);
        return issue ? { ...failure, textResultForLlm: JSON.stringify({ ...JSON.parse(failure.textResultForLlm), issue, answer }) } : failure;
    }
}

// The one sentence task_complete closes with: the answer's main finding and its figure, percentage first, in the words of lines
// the reply already has, so a closing summary is never empty, a side fact or a figure the reply doesn't give.
const FIGURE = /\d+(?:\.\d+)?%/g, HAS_FIGURE = /\d+(?:\.\d+)?% \(/;
// Words that only name an ID or say that something failed ("Work IQ request ID for support", "The request failed").
const NAMING = new Set("a an and any as by call client contact copilot correlation error failed failure for give id identifier ids include iq is its number of or please provide quote reference report request support the this to trace tracking use was with work your".split(" "));
const onlyNames = text => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).every(word => NAMING.has(word));
// A message without the call's own request IDs, and without a clause that only introduces one; "…" stands where each was.
const withoutIds = (text, ids) => ids.reduce((left, id) => { const own = new RegExp(id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); for (let found; (found = own.exec(left));) {
    const before = left.slice(0, found.index).replace(/[\s:#=([-]+$/, ""), clause = /[^.,;:!?([]*$/.exec(before)[0], after = left.slice(found.index + found[0].length).replace(/^[\s.,;:!?)\]-]+/, "");
    left = [onlyNames(clause) ? before.slice(0, before.length - clause.length).replace(/[\s,;:([-]+$/, "") : before, "…", after].filter(Boolean).join(" ");
} return left; }, text);
const requestIdsOf = item => [...new Set([...(item.requestIds ?? []), item.requestId].filter(Boolean))];
// A failure's finding for the closing sentence, never its support ID or step: the service's words, quoted, shortened by `cut`, with whose they are;
// or, without any or with nothing but an ID in them, the code and status it recorded.
function closingWords(item, cut) {
    const [first] = wordsText(item), word = callWords(item).find(word => word.text === first);
    if (!first) return (item.recorded ?? item.summary ?? "no message recorded").replace(ONE_ID, "").replace(/\.$/, "").replace(/^(?:Recorded|No) /, start => start.toLowerCase());
    const said = withoutIds(first, requestIdsOf(item)), facts = said !== first && onlyNames(said) && codesBefore(item, "", { quoted: true }).replace(/[,;] $/, "");
    if (facts) return `recorded ${facts}`;
    return !word || word.owner === "call" ? `recorded "${cut(said)}"` : `${noOwnMessage(item)}; ${OWNERS[word.owner]} says "${cut(said)}"`;
}
// WIRE's name for it is in the answer's own line, so a closing gives it only when the call recorded nothing to give.
const closingOn = (kind, item, cut) => { const words = closingWords(item, cut); return kind && !words.startsWith("recorded ") ? `${labelOf(kind)}; ${words}` : words; };
// A question WIRE's result can't answer in one sentence of its own: no closing sentence, and no fallback line in its place.
const NONE = Symbol("no closing sentence");
export function closingOf(tool, out, input = {}) {
    if (!out || typeof out !== "object" || Array.isArray(out) || (out.responseType ?? "value") !== "value") return null;
    if (out[unopened]) return closingOf(tool, out[unopened], input);
    if (out.sourceCoverage || out.incidentAnswer) return out.finding;
    if (out.issue) return out.finding ? `${out.finding}.` : null;
    const p = out.say?.phrases ?? {};
    // A Work IQ SDK question closes on the SDK sentence the answer gives, never on a plugin version that would read as the SDK's.
    const sdk = input.sdkAsked ? out.workIq?.sdk ?? /^- Work IQ SDK: (.+)$/m.exec(out.workIqLines ?? "")?.[1] ?? null : null;
    const when = out.period?.from && out.period?.to ? range(out.period, input.comparisonYears) : null;
    const lead = text => when ? `${when}${chatScope(out)}: ${text}` : text;
    const clean = unlinked;
    // A failures reply opens with the failure rate (its `present` asks for it), so that phrase is in the reply too.
    const shown = [out.answerBlock, out.opening, tool === "wire_find_failures" && p.failed, out.partsReading, out.whereLine, out.groupLines, out.seriesLines, out.standout, out.askedLines, out.noneLine, out.fetchLines, out.runFactLines,
        ...(Array.isArray(out.parts) ? out.parts.map(part => part?.line) : [])].filter(text => typeof text === "string").join("\n");
    const said = text => text && (text.match(FIGURE) ?? []).every(figure => shown.includes(figure));
    // A question about one recorded dimension (fetching again, endings, who ended, trims and switches, agents) closes on that dimension's
    // own line, never the period's overall success rate.
    const asked = (() => {
        if (tool !== "wire_query" || !input.dimension) return null;
        if (out.finding) return out.finding;
        const lines = String((input.dimension === "fetch" ? out.fetchLines : out.runFactLines) ?? "").split("\n").filter(line => HAS_FIGURE.test(line));
        // Fetching again after a large result or a trim: both of those lines, which answer it together.
        if (input.dimension === "fetch" && input.afterAsked) return null;
        const want = { fetch: /repeating an operation|can't tell whether a fetch/i, endings: /\bend/i, endedBy: /\bwho\b|ended by/i, changes: /trim|switch/i, agents: /agent/i }[input.dimension];
        if (input.dimension === "changes") return null;
        const line = lines.find(line => want?.test(line));
        if (input.dimension === "fetch") return line?.replace(". Of those repeats:", "; of those repeats:").replace(". It linked ", "; it linked ");
        if (input.dimension === "endings" || input.dimension === "agents") return dimensionLines(input, out)?.split("\n")[0].split(". None came")[0];
        return line ?? null;
    })();
    // Calls per period: the total and the busiest period, as the answer's own "Busiest" line gives it.
    const busiest = (match => match && Number.isSafeInteger(out.totals?.calls) ? `${out.totals.calls.toLocaleString("en-US")} Work IQ tool calls; the busiest ${match[1]} was ${match[2]}, with ${match[3]}) of them` : null)(
        /^Busiest (\w+): (.+?), (\d+(?:\.\d+)?% \(\d[\d,]* of \d[\d,]*)[^)\n]*\)/m.exec(String(out.groupLines ?? out.answerBlock ?? "")));
    const thin = typeof out.standout === "string" && /Too little data to judge/.test(out.standout) ? clean(out.standout).split(" Call volume ")[0].replace(/^Too little data to judge\.\s*/, "Too little data to judge: ") : null;
    // A deck's finding: its first slide title with a share, or, in a period with no failure, the slide that says every call succeeded.
    const titles = (out.slideTitles ?? []).slice(1).map(title => String(title).replace(/^[^:]{1,40}:\s*/, ""));
    const deck = titles.find(title => HAS_FIGURE.test(title)) ?? titles.find(title => /\b\d[\d,]*\b.*\bsucceeded\b/i.test(title));
    // The main reason only when one leads: reasons tied for the most are named as tied, never one of them as "the" main reason.
    // Where most failures came from: the tool with the most, only when one leads, as its share of the failures.
    const byTool = (out.failedByTool ?? []).filter(item => item.count > 0).sort((a, b) => b.count - a.count), failedAll = byTool.reduce((sum, item) => sum + item.count, 0);
    const reasons = out.whereLine ? reasonsByCount(byTool).map(([title, count]) => ({ text: `${kindName(title)} ${pct(count, failedAll)}% (${count})`, count })) : [];
    const leading = reasons.filter(reason => reason.count === reasons[0].count);
    const most = byTool.length > 1 && byTool[0].count > byTool[1].count ? `${byTool[0].count * 2 > failedAll ? "most" : "the largest share"} from ${byTool[0].tool}: ${tenth(byTool[0].count / failedAll * 100)}% (${byTool[0].count} of ${failedAll}) of failures` : null;
    const main = !reasons.length ? null : leading.length === 1 ? `main reason by WIRE's label: ${leading[0].text}` : `main reasons by WIRE's labels, tied: ${leading.map(reason => reason.text).join(" and ")}`;
    const overall = /^Overall, (.+?)\.?$/m.exec(out.seriesLines ?? "")?.[1];
    // A breakdown (by tool, model or service) closes on the group with the most calls and, when WIRE names one, the weakest group:
    // the ranking it was asked for, never only the period's overall rate.
    const leader = mostCalls(input, out);
    const worst = typeof out.standout === "string" && /\bwent worst\b/.test(out.standout) ? clean(out.standout).replace(/\.$/, "") : null;
    const breakdown = leader && `${leader}${worst ? `; ${worst}` : ""}`;
    // A rate over time adds its lowest period; a question about how it changed closes on its first and last period, as WIRE lists them.
    const lowest = /^- Lowest \w+: ([^;\n]+)/m.exec(out.seriesLines ?? "")?.[1]?.trim();
    const perPeriod = /\*\*Failed calls by \w+:\*\*\n((?:- [^\n]+\n?)+)/.exec(out.seriesLines ?? "")?.[1]?.trim().split("\n").map(line => line.replace(/^- /, "").replace(/ Work IQ tool calls?\)/, ")")) ?? [];
    const changed = input.changeAsked && perPeriod.length > 1 ? `Failure rates: ${[perPeriod[0], perPeriod.at(-1)].map(line =>
        line.replace(/^(.+): (.+) failed$/, "$2 in $1")).join(" versus ")}` : null;
    // A token or cost answer closes on the period's token total (WIRE keeps no prices), never on how input was cached.
    const tokenTotal = Number.isSafeInteger(out.tokens?.total) && out.tokens.total > 0
        ? `${input.costAsked ? "WIRE keeps token counts, not prices; " : ""}${when ? `${when}: ` : ""}${out.tokens.total.toLocaleString("en-US")} tokens across interactions that called Work IQ` : null;
    // Each source's plugin and MCP server setting in a few words, so a question about every place gets every place.
    const sources = typeof out.workIqLines === "string" ? out.workIqLines.split("\n").filter(line => /^- /.test(line) && !/^- Work IQ SDK:/.test(line)).map(line => clean(line)
        .replace(/\. Seen at WIRE's checks .*$/, "").replace(/Work IQ plugin \S+ version (\S+) \(plugin (on|off)\)/, (_, version, state) => `plugin ${version}${state === "off" ? " (off)" : ""}`)
        .replace(/MCP server \S+ at (\S+) over \w+, (on|turned off) in Copilot's MCP settings/, (_, address, state) => `MCP server ${state === "on" ? "on" : "off"} at ${address}`)) : [];
    // A failures answer about one recorded value (a request ID, a code, a time) closes on that value; about one failure, on what WIRE
    // recorded for it: never on the day's failure rate, which answers a different question.
    const valueLine = typeof out.askedLines === "string" ? clean(out.askedLines.split("\n")[0]) : null;
    const onlyPart = Array.isArray(out.parts) && out.parts.length === 1 && !out.otherParts && !out[movedOn] && out.parts[0]?.head ? out.parts[0] : null;
    // A long recorded error is cut at its last whole sentence (or clause) that fits, never mid-label (a label left without its value),
    // and the cut is marked.
    const quoted = text => { if (text.length <= 140) return text; const head = text.slice(0, 141), stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "));
        return stop >= 40 ? `${text.slice(0, stop + 1).replace(/;$/, "")} …` : `${text.slice(0, 140).replace(/\s+\S*$/, "").replace(/[\s:;,]+$/, "")}…`; };
    const oneFailure = onlyPart && (input.failureScope !== "period" || input.errorsAsked && !input.reportAsked) && `${onlyPart.head}: ${closingOn(onlyPart.kindTitle, { ...onlyPart, ...onlyPart[RECORDED] }, quoted)}`;
    // A request read asked why it failed closes on what WIRE recorded for its failed calls, each kind once; asked about paging, on each
    // call's own page and repeat sentences; asked for IDs, on those `requestIds` picks from the list.
    const requestCalls = Array.isArray(out.calls) ? out.calls.filter(call => call && typeof call === "object") : [];
    const failedCalls = requestCalls.filter(call => call.outcome === "failure");
    const failedKind = call => closingOn(call.failureTitle, { ...call.failure, ...groupWords([call]), httpStatus: call.httpStatus }, quoted);
    // Failures that record the same but for a request ID the closing leaves out: one finding when they're all like that, still listed apart beside another.
    const apart = call => { const [first] = wordsText({ ...call.failure, ...groupWords([call]) }), id = call.failure?.requestId ?? ""; return !first || first.toLowerCase().includes(id.toLowerCase()) ? id : ""; };
    const whyFailed = (() => {
        if (!failedCalls.length) return null;
        if (failedCalls.length === 1 && failedCalls[0].failureBasis === "returned-entry" && out.finding) return out.finding;
        const alike = new Set(failedCalls.map(call => plain(failedKind(call)))).size === 1;
        const kinds = [...new Map(failedCalls.map(call => [`${plain(failedKind(call))}\n${alike ? "" : apart(call)}`, call])).values()];
        const names = [...new Set(failedCalls.map(call => call.tool).filter(Boolean))];
        return kinds.length === 1 && failedCalls.length > 1 ? `${names.join(" and ")} failed in this request: ${together(failedCalls.map(failedKind))}`
            : kinds.slice(0, 3).map(call => `${[call.tool, call.started && `started ${call.started}`].filter(Boolean).join(", ")}: ${failedKind(call)}`).join("; ");
    })();
    const pageLines = (() => {
        const key = input.pageMarkerAsked ? "nextPage" : "repeat";
        const paged = requestCalls.filter(call => call.fetchPattern?.plain?.[key]);
        const fetches = paged.filter(call => /fetch/i.test(call.tool ?? ""));
        return (fetches.length ? fetches : paged).slice(0, 3).map(call => `${[call.tool, call.started].filter(Boolean).join(", ")}: ${call.fetchPattern.plain[key]}`).join("; ") || null;
    })();
    const own = {
        // A question about a setting or the clock: a failure read holds neither, so no closing sentence of WIRE's answers it. A later page
        // of failure groups adds lines to the first page's answer, whose closing sentence stands.
        wire_find_failures: () => (input.unkeptAsked && !valueLine) || (out.pages?.page ?? 1) > 1 ? NONE : out.partsReading ? lead(out.totals.calls ? `${pct(out.totals.failed, out.totals.calls)}% (${out.totals.failed} of ${out.totals.calls} Work IQ tool call${out.totals.calls === 1 ? "" : "s"}) failed` : Number.isSafeInteger(out.totals.calls) ? readZero(out) : "call count unavailable") : valueLine ?? (oneFailure && out.totals?.failed ? oneFailure : null) ?? (out.totals?.failed && p.failed ? lead(`${p.failed}${most ? `; ${most}` : ""}${main ? `; ${main}` : ""}`)
            : out.noneLine && !out.lastSevenDays ? out.noneLine : out.totals?.failed === 0 && p.failed ? lead(p.failed) : out.noneLine ? clean(String(out.noneLine).split(/(?<=\.)\s/)[0]) : null),
        wire_query: () => input.scopedDeck ? DECK_SCOPE : input.linkOnly ? NONE : out.asked ? requestedPeriod(out, input) : input.dimension ? (asked ? chatScope(out) ? lead(clean(asked)) : clean(asked) : NONE) : (typeof out.finding === "string" ? lead(out.finding) : out.askedLine ? lead(clean(out.askedLine)) : null)
            // Calls per day asked for: the total and the busiest day; how many failed: the failed share. Never only the success rate.
            ?? (input.countsAsked && busiest ? lead(busiest) : null) ?? (out.groupBy === "model" && worst && input.breakdownOnly ? lead(worst) : null)
            ?? (input.breakdownOnly && out.groupBy === "tool" && breakdown && !outcomesExcludeSuccess(out) && !(input.failedAsked && chatScope(out)) ? lead(breakdown) : null)
            ?? (input.failedAsked && failedFirst(input, out) ? lead(failedFirst(input, out)) : null)
            ?? (breakdown && !input.failedAsked && input.about !== "timing" && input.splitAsked !== false ? lead(breakdown) : p.overall ? lead(p.overall) : null),
        wire_trends: () => out.splitBy !== "outcome" && (input.splitMeasure === null || input.splitMeasure?.endsWith("Rate")) ? NONE
            : out.finding ?? tokenTotal ?? changed ?? (overall ? lead(`${overall}${lowest && !input.failedAsked ? `; lowest ${lowest}` : ""}`) : null),
        wire_compare: () => out.finding ?? thin ?? p.change ?? comparedCounts(out),
        wire_compare_periods: () => thin ?? out.finding ?? p.change ?? comparedCounts(out),
        wire_eval_patterns: () => out.finding ?? NONE,
        wire_get_interaction: () => out.opening === FAILURE_CLOCK ? FAILURE_CLOCK : input.failureOffsetAsked && out.finding ? out.finding : input.tokensAsked && !input.usageDetailsAsked && out.tokenLines ? out.tokenLines.split("\n")[0] : input.elapsedAsked ? elapsedLine(out.responseTiming)
            : input.compareRequestSettings && input.workIqAsked && !input.sdkAsked ? NONE
            : input.modelDetailsAsked || input.usageDetailsAsked || input.completionAsked ? NONE
            : out.finding && out.failureContext && (input.unkeptAsked || input.workIqAsked) ? out.finding
            : input.unkeptAsked || input.chatErrorsAsked || input.runAsked && !input.failureAsked ? NONE : (out.workIq && (input.pluginAndSdk && sdk && out.workIq.finding
            ? `${out.workIq.finding.replace(/\.$/, "")}; ${sdk}` : sdk ?? out.workIq.finding ?? out.workIq.line)) ?? (typeof out.effortLines === "string" ? out.effortLines.split("\n")[0].replace(/^- /, "") : null)
            ?? (input.copilotFailureAsked ? (failedCalls.length === 1 ? failedCalls[0].copilotFacts?.plain?.copilotFailure ?? NONE : NONE) : null)
            ?? (input.idsAsked && typeof out.idLines === "string" ? requestIds(out.idLines) : null)
            ?? (input.reasoningAsked && typeof out.reasoningLine === "string" ? out.reasoningLine : null)
            ?? (input.failureAsked ? whyFailed : null) ?? (input.pageAsked ? pageLines : null)
            // An experiment question closes on the shared or mixed finding, an ending question on how the request ended. A general question about the
            // request closes on its share of calls that completed; a specific question (timing, effort, IDs, experiment, ending, the Work IQ
            // plugin, why it failed, paging, the model's reasoning) never does, and with no fitting line it has no closing sentence.
            ?? experimentFinding(out)
            ?? (input.endingAsked && typeof out.runEnding === "string" ? out.runEnding : null)
            ?? ([input.timingAsked, cardDetails(input), input.effortAsked, input.idsAsked, input.experimentAsked, input.endingAsked, input.workIqAsked, input.failureAsked, input.pageAsked, input.reasoningAsked].some(Boolean) ? null
                : p["this request"] ? `This request: ${p["this request"]}` : typeof out.runEnding === "string" ? out.runEnding : null),
        wire_save_findings_deck: () => { if (out.waiting) return "No deck saved yet; waiting for your reply";
            const none = /^- (No Work IQ call failed)\b/m.exec(String(out.answerBlock ?? ""))?.[1];
            // A period with no failure: that's its finding, never a headline that gives only a direction and no figure.
            const finding = deck ?? (none ? `${none.toLowerCase().replace(/^no work iq/, "no Work IQ")}, so it has no failure slides` : null) ?? titles.find(Boolean);
            return finding ? `Your findings deck${out.period?.label ? ` for ${out.period.label}` : ""}: ${finding}` : null; },
        wire_update: () => typeof out.closingSentence === "string" ? out.closingSentence
            : out.updated === false && out.to && out.published && out.answer?.includes(`already the newest version (v${out.to})`) ? `No update needed for v${out.to}.`
            : typeof out.answer === "string" && !/^Required/.test(out.answer) ? out.answer.split(/(?<=\.)\s+|\n/)[0] : null,
        // A saved eval-case file closes on what was saved and where.
        wire_save_eval_cases: () => out.saved === true && typeof out.file === "string" && Number.isSafeInteger(out.cases)
            ? `Saved ${out.cases} suggested eval case${out.cases === 1 ? "" : "s"} to ${out.file}; nothing was saved in WIRE` : null,
        // Answers that are mostly links close on what was found, never the links: Search on WIRE's count of matches, and collection
        // status on its verdict with both recorded times (its Yes or No answers the question; the sentence says what it means).
        wire_search: () => typeof out.found === "string" ? out.found.replace(/; the first \d+ are listed below.*$/, ".")
            : out.total === 0 && typeof out.query === "string" && out.query ? `WIRE Search found no matches for "${out.query}"${out.unsearched ? " in the items it could search" : ""}.` : null,
        wire_collection_status: () => String(out.answerBlock ?? "").startsWith(WORKIQ_HEAD) && typeof out.workIqLines === "string"
            ? sdk ?? out.opening ?? (sources.length ? sources.join("; ") : null)
            : (input.setupAsked || input.coverageAsked) && out.opening ? out.opening
            : out.answerBlock && /^(?:WIRE is running and |Yes\. )collecting on schedule/i.test(out.reading?.interpretation)
            ? `Collection is on schedule${out.times?.lastChecked ? `; last check: ${out.times.lastChecked}` : ""}`
            : out.answerBlock && typeof out.reading?.interpretation === "string"
            ? out.reading.interpretation.replace(/^(Yes|No)\.\s+/, "").split(/(?<=\.)\s+(?=[A-Z])/).map((part, index) => (index ? part[0].toLowerCase() + part.slice(1) : part).replace(/\.$/, "")).join("; ") : null,
    }[tool]?.() ?? null;
    // An answer that opens with nothing found closes on that finding, with its selection and dates.
    if (out.period?.from && out.period?.to && ["wire_query", "wire_trends", "wire_find_failures"].includes(tool)) {
        const empty = emptyFinding(input, out);
        if (String(out.answerBlock ?? "").startsWith(empty.slice(0, -1))) return empty;
    }
    // Otherwise the answer's first line with a figure after its reading line.
    const first = () => { const line = String(out.answerBlock ?? "").split("\n").map(text => clean(text.replace(out.reading?.interpretation ?? "", ""))).find(text => HAS_FIGURE.test(text)); return !line ? null : line.includes(":") && when ? `${line.replace(/\.$/, "")}, ${when}` : lead(line.replace(/^Overall, /, "")); };
    // A request read has no general fallback: its figure lines (the share of calls that completed) answer none of its questions. Nor does
    // a failures read: its first line with a figure is one failure group's line, never the answer's finding.
    if (own === NONE) return null;
    const sentence = [own, (own === null || !said(own)) && !["wire_get_interaction", "wire_find_failures"].includes(tool) ? first() : null].find(text => text && said(text));
    const line = sentence?.replace(/\s*\n+\s*/g, " ");
    return line ? (/[.!?…]["”]?$/.test(line) ? line : `${line}.`) : null;
}

// The chart every answer built on this result must include, decided from the result's shape so it reads the
// right way round: time runs oldest to newest left to right, rankings put the largest first, stacks only split
// calls that add up to the bar, and rates sit on a 0–100 scale. Null when one number or one interaction says it all.
const REQUIRED = "Required: include this chart in your reply to the user, the message with your answer, written before you end the turn or call any completion tool "
    + "(a completion summary, a short status line or the WIRE panel never replaces it; if your reply so far has no chart block, write it now), as one fenced block with the language `chart` holding one JSON object "
    + "{ \"data\": { \"values\": [rows] }, \"semantic_types\": { field: type }, \"chart_spec\": { \"chartType\", \"title\", \"subtitle\", \"encodings\" } } "
    + "(no other chart format; details in wire-visualize's chart-format reference). In a chat that can't draw charts, a Markdown table of the same rows instead, never both. "
    + "When the result has `chartBlock` (or `shareBlock` for a share-of-the-whole question), paste it as written: it already follows every rule below. Mention a chart only when that block is in your reply, describe only the chart drawn (bars are bars, a stacked bar adds its parts), and never tell the user which chart rules you followed or what you avoided. The title and subtitle follow percentage first too: \"66.7% (4 of 6) …\", or no counts at all; "
    + "never \"4 of 6 …\", \"one of three …\" or a list of bare counts such as \"workiq-fetch 6, workiq-ask 5\".";
// Outcome colours with a fixed meaning, each at least 3:1 against both the light and the dark chat background.
const OUTCOME_COLORS = { Succeeded: "#1a7f37", Failed: "#cf222e", "No result": "#6e7781", Partial: "#9a6700", Transport: "#8250df" };
const RESULT_COLORS = "color = a \"result\" field: Succeeded (succeeded), then Failed (failed), then each other outcome that isn't 0 (noResultRecorded as No result, partial, transport), so every bar adds up to its calls. "
    + `Declare it in semantic_types as ${JSON.stringify({ result: { semanticType: "Status", sortOrder: Object.keys(OUTCOME_COLORS), colors: OUTCOME_COLORS } })}, so the colours keep their meaning`;
const shareOf = (calls, total) => Math.round(calls / total * 1000) / 10;
const outcomesExcludeSuccess = result => Array.isArray(result.filters?.outcomes) && result.filters.outcomes.length > 0 && !result.filters.outcomes.includes("success");

// What a chart shows the user, decided here so it reads like WIRE: field names and the time zone in plain words,
// category bars in the order the title ranks them, and long labels laid out so they are never cut off.
// WIRE's own rule (timeZoneName in WIRE's lib/time.mjs), repeated here because the plugin can't import WIRE's files:
// the zone's city plus " time" ("Los Angeles time"), UTC as UTC and fixed-offset Etc/ zones by their ID; never an abbreviation.
export function timeZoneName(timeZone) {
    let name;
    try { name = new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone; } catch { return timeZone; }
    return name === "UTC" ? "UTC" : name.startsWith("Etc/") ? name : `${name.split("/").at(-1).replaceAll("_", " ")} time`;
}
function readable(result, { category, measure }) {
    const zone = result.period?.timeZone ?? result.timeZone ?? result.a?.period?.timeZone;
    return `Keep short data fields and show words through field_display_names (a top-level field, beside chart_spec): the category field as "${category}", the value field as "${measure}" `
        + `and the result field as "Result", so no axis or legend reads label, group, calls, failed or result; an encoding's title overrides one channel, null hides it. `
        + (zone && timeZoneName(zone) !== zone ? `Name the time zone as "${timeZoneName(zone)}", as WIRE's screens do: never "${zone}" or an abbreviation. ` : "");
}
// Numbers printed on the bars while there are few enough to read.
const valueLabels = bars => bars <= 10 ? "Set chartProperties.showValueLabels to true. " : "";
const short = text => text.length <= 36 ? text : `${plain(text).slice(0, 36).replace(/\s+\S*$/, "")}…`;
// "tool · reason" bar labels; two groups that would read the same also name their operation, so their bars never merge.
export function failureLabels(groups) {
    const clean = text => String(text ?? "").replace(/^MCP server '[^']*':\s*/, "").replace(/^McpError:\s*/, "");
    const reason = group => group.codes?.length ? group.codes.join(", ") : group.httpStatus ? `HTTP ${group.httpStatus}` : group.mcpError ? `MCP error ${group.mcpError}`
        : (/HTTP \d{3}[A-Za-z ]*|MCP error \d+/.exec(group.message ?? "")?.[0]?.trim() ?? short(elsewhere(group) || clean(group.message) || group.signal || (group.noMessage ?? "no message recorded")));
    const elsewhere = group => { const word = callWords(group).find(word => word.text); return word && word.owner !== "call" && `${OWNERS[word.owner]}: ${word.text}`; };
    const base = groups.map(group => `${group.tool} · ${reason(group)}`);
    return groups.map((group, index) => ({ ...group, label: base.filter(label => plain(label) === plain(base[index])).length > 1 && group.operation ? `${group.tool} ${group.operation} · ${reason(group)}` : base[index] }));
}
// Those labels with their calls, busiest first: groups that still read the same are one bar with all their calls.
export const failureTotals = groups => [...Map.groupBy(failureLabels(groups), ({ label }) => plain(label)).values()]
    .map(own => ({ label: together(own.map(({ label }) => label)), count: own.reduce((sum, { count }) => sum + count, 0) })).sort((p, q) => q.count - p.count);
// Category bars, largest first and Other last; labels longer than a short word go on horizontal bars so they're never cut off.
// The ranking is set on the category encoding, as a JSON-encoded order that flint-chart keeps exactly, so Other stays last.
function ordered(items, value, category) {
    const ranked = [...items].sort((a, b) => (a.label === "Other") - (b.label === "Other") || value(b) - value(a)).map(item => item.label);
    const long = ranked.some(label => String(label).length > 12);
    return `Rank the bars on the category encoding, not by row order: { "field": <the ${category} field>, "sortBy": ${JSON.stringify(JSON.stringify(ranked))} }, which draws ${ranked.join(", ")}: the title's leader first, Other last. `
        + (long ? "Some labels are long, so draw horizontal bars: that category encoding on y (first at the top) and the values on x; keep every label whole. " : "")
        + valueLabels(ranked.length);
}

// A donut's slices, decided here so the model never adds groups up itself: the three largest groups and any other
// group of the five largest with at least 10% of calls keep their own slice; two or more others share one Other slice, last.
function donutSlices(groups, other, total) {
    const ranked = [...groups].sort((a, b) => b.calls - a.calls);
    const chosen = ranked.filter((group, index) => index < 3 || (index < 5 && shareOf(group.calls, total) >= 10));
    // Other only combines two or more groups; a single small one keeps its own slice.
    const kept = ranked.length - chosen.length === 1 && !other ? ranked : chosen;
    const rest = ranked.filter(group => !kept.includes(group));
    const restCalls = rest.reduce((sum, group) => sum + group.calls, 0) + (other?.calls ?? 0);
    const slice = (label, calls) => `${label} ${shareOf(calls, total)}% (${calls})`;
    const slices = kept.map(group => slice(group.label, group.calls));
    if (restCalls) slices.push(`${slice("Other", restCalls)}, holding ${[...rest.map(group => group.label), ...(other ? ["the tools WIRE already grouped as Other"] : [])].join(", ")}`);
    return slices.join("; ");
}
const charts = {
    wire_query(input, result) {
        const groups = result.visibleOnly ? (result.groupBy === "workload" ? result.visibleOnly.byService : result.visibleOnly.byTool) : result.groups ?? [];
        const calls = result.visibleOnly?.totals?.calls ?? result.totals?.calls ?? 0;
        if (!calls) return null;
        if (groups.length > 1 || groups.length && !result.visibleOnly && result.otherGroup?.calls) {
            const exclusive = (result.groupBy ?? "tool") === "tool";
            const other = result.visibleOnly ? null : result.otherGroup;
            const category = { tool: "Tool", workload: "Service", endpoint: "Operation", service: "Service category", model: "Response model" }[result.groupBy ?? "tool"] ?? "Group";
            if (outcomesExcludeSuccess(result)) {
                return `${REQUIRED} Bar Chart: one bar per group, its label as the category and its calls as the value, from zero. These are only the outcomes asked for (${result.filters.outcomes.join(", ")}), so never show or state a success rate for them; `
                    + `to compare with each group's total calls, give that share in the bullets from a count of all outcomes. ${ordered(groups, group => group.calls, category)}${readable(result, { category, measure: "Work IQ tool calls" })}`;
            }
            return `${REQUIRED} Stacked Bar Chart: category axis = each group's label; value axis = Work IQ tool calls from zero; ${RESULT_COLORS}. ${ordered(groups, group => group.calls, category)}${readable(result, { category, measure: "Work IQ tool calls" })}`
                + (exclusive ? `If the user asked for each one's share of the whole, use a donut instead (Pie Chart, size = calls, color = label, innerRadius set) with exactly these slices, largest first and Other last: ${donutSlices(groups, other, calls)}. Name Other's tools in the subtitle or bullets. `
                    : "If the user asked for each one's share of the whole, keep bars: these groups can overlap, so they aren't parts of one whole. ")
                + "If they asked how long calls take, use a Grouped Bar Chart of each group's typical and slowest-5% time in seconds (medianMs and p95Ms divided by 1,000, one decimal; value axis \"Seconds\"), slowest first, and write times as the result's `typical` and `slowest5Percent` (\"11.6 s\", \"1 min 16 s\"), never raw milliseconds. Success rates go in the title or bullets, percentage first.";
        }
        if (result.timeSeries?.points?.length > 1) {
            return `${REQUIRED} Stacked Bar Chart: x = each timeSeries point's label, in the given order (oldest on the left, every point kept, zeros included); y = Work IQ tool calls from zero; ${RESULT_COLORS}. Keep the labels as given; they mark partial periods. ${valueLabels(result.timeSeries.points.length)}${readable(result, { category: "Period", measure: "Work IQ tool calls" })}`;
        }
        return null;
    },
    wire_trends(input, result) {
        if (result.series?.length) {
            const many = result.series.length > 5;
            return `${REQUIRED} ${many ? "Stacked Bar Chart" : "Stacked Bar Chart, or a Line Chart when the user asked how each one moved"}: `
                + "x = buckets[].label in the given order, oldest on the left, one position for every bucket including empty ones (0); "
                + `y = failed for a question about failures, otherwise calls, from zero; color = series label, Other last. `
                + "Keep every series given, including one with 0 in every bucket, so the chart shows which ones had none; say which those are. "
                + `Keep the labels as given; they mark partial ${result.bucket}s. Name the unit (${result.countUnit}) and time zone in the subtitle. ${readable(result, { category: { tool: "Tool", workload: "Service", outcome: "Result" }[result.splitBy] ?? "Series", measure: "Work IQ tool calls" })}`;
        }
        const grouped = result.usageBy && result.measures?.usage?.overall?.filter(value => Number.isSafeInteger(value.total));
        if (grouped?.length > 1) return `${REQUIRED} Bar Chart with horizontal bars: y = each ${result.usageBy === "author" ? "prompt author" : result.usageBy}, largest first (sortBy x descending); x = its \`total\` tokens from zero, value axis "Tokens". `
            + (result.usageBy === "tool" ? "Subtitle: \"Interactions of 30,000 tokens or more; tools overlap, so bars don't add up to the total\". " : "")
            + valueLabels(grouped.length) + readable(result, { category: { model: "Model", author: "Prompt author", tool: "Tool" }[result.usageBy], measure: "Tokens" });
        const daily = result.visibleOnly?.daily ?? Object.values(result.measures ?? {}).find(measure => measure.daily?.length)?.daily;
        if (!daily?.length) return null;
        return `${REQUIRED} Line Chart: x = date, oldest on the left; y = the measure's count from zero, in its own unit (problems counts interactions, rhythm counts calls; usage plots each day's \`total\` tokens, prompt-size each author's \`characters.median\`); the title states what the plotted values show, and a figure the chart doesn't plot (such as the input share of tokens) goes in the text, never the title; `
            + "color = the value's label when a measure has several (for example one line per model). Plot each measure in its own unit, one chart per unit. "
            + "Mark a day whose complete is false as incomplete in the subtitle. Counts and totals (calls, interactions with a problem, tokens) plot every day of the period, a day missing from daily as 0, or as bars; medians and rates (prompt size, success rate) plot only the days listed, never a missing day as 0. " + readable(result, { category: "Date", measure: "Interactions or Work IQ tool calls, as the measure counts" });
    },
    wire_compare_periods(input, result) {
        if (!result.baseline?.totals || !result.later?.totals) return null;
        if (result.baseline.totals.calls && result.later.totals.calls && !rateComparison(result.baseline, result.later, input.failureRateAsked ? "failed" : "succeeded")) return null;
        if (input.failureRateAsked && result.baseline.totals.calls && result.later.totals.calls)
            return `${REQUIRED} Bar Chart of the two periods' failure rates, earlier first, each out of all calls.`;
        if (input.successRateAsked && result.baseline.totals.calls && result.later.totals.calls)
            return `${REQUIRED} Bar Chart of the two periods' success rates on a 0–100 percentage scale, earlier period first. Keep each rate's count and base in the title.`;
        return `${REQUIRED} Stacked Bar Chart: x = the two periods labelled by their dates, the earlier one on the left; y = Work IQ tool calls from zero; ${RESULT_COLORS}. `
            + "State both success rates and the change in percentage points in the title, percentage first. " + valueLabels(2) + readable(result, { category: "Period", measure: "Work IQ tool calls" });
    },
    wire_compare(input, result) {
        if (!result.a?.totals || !result.b?.totals) return null;
        if (input.successRateAsked && result.a.totals.calls && result.b.totals.calls)
            return `${REQUIRED} Bar Chart of the two sides' success rates on a 0–100 percentage scale, side a first. Keep each rate's count and base in the title.`;
        return `${REQUIRED} Stacked Bar Chart: x = each side's label, side a on the left; y = Work IQ tool calls from zero; ${RESULT_COLORS}. `
            + "Give each side's success rate and the difference in percentage points in the title or bullets. When the question is about time, use a Grouped Bar Chart of each side's durationMs median and p95 in seconds (divided by 1,000, one decimal; value axis \"Seconds\") instead, and write times as each side's `durations` (\"11.6 s\"), never raw milliseconds. "
            + valueLabels(2) + readable(result, { category: "Compared", measure: "Work IQ tool calls" });
    },
    // Optional for a status answer; when drawn, it uses WIRE's words, not field names.
    wire_collection_status(input, result) {
        const coverage = result.status?.lastCheck?.coverage;
        if (input.supporting || !coverage?.eligible || !(coverage.unavailable || coverage.limited)) return null;
        const full = fullyReadChats(coverage);
        if (full === null) return null;
        return "A short list is usually enough. If you draw a chart, it follows these rules. " + REQUIRED.replace(/^Required: include this chart/, "Include it")
            + ` Bar Chart: category axis "Chats" with exactly these rows: Read in full ${full}, Partly read ${coverage.limited}, Couldn't be read ${coverage.unavailable}; `
            + 'value axis "Chats" from zero. Keep data fields short and name them through field_display_names ("Coverage", "Chats"). ' + valueLabels(3);
    },
    wire_find_failures(input, result) {
        if (!result.totals?.failed) return null;
        if (result.totals.failed < 2 || (result.groups?.length ?? 0) < 2) {
            return `${REQUIRED} Bar Chart: category axis = result (Succeeded, then Failed, then each other outcome that isn't 0), value axis = Work IQ tool calls from zero; `
                + `${RESULT_COLORS}; color = that result field too. ${valueLabels(2)}${readable(result, { category: "Result", measure: "Work IQ tool calls" })}`;
        }
        return `When the answer covers failures across the period (not one request): ${REQUIRED} Bar Chart: category axis = each group's tool and recorded reason ("tool · reason"); value axis = failed Work IQ tool calls from zero. `
            + ordered(failureTotals(result.groups), group => group.count, "Tool · reason")
            + readable(result, { category: "Tool · reason", measure: "Failed Work IQ tool calls" });
    },
    wire_eval_patterns(input, result) {
        if (result.details || !result.byKind?.length) return null;
        // One kind asked for (for example timeouts): its bars are the tools that had it.
        if (result.byKind.length === 1) {
            const [only] = result.byKind;
            if (only.tools.length < 2) return null;
            const tools = only.tools.map(entry => ({ label: entry.tool, calls: entry.calls }));
            return `${REQUIRED} Bar Chart of the "${only.label}" calls per tool: one row per entry in byKind[0].tools, with the tool as the category and its calls as the value, from zero. `
                + "Title with each tool's phrase as written (its share of that tool's own calls), percentage first; never chart or state a success rate for these calls. "
                + ordered(tools, entry => entry.calls, "Tool")
                + readable(result, { category: "Tool", measure: `Work IQ tool calls that ${only.label.toLowerCase()}` });
        }
        return `${REQUIRED} Bar Chart of problem calls by kind: one bar per byKind entry, its label as the category and its calls as the value, from zero. `
            + "Title with the largest kind's phrase as written, percentage first. These are problem calls only, so never chart or state a success rate for them. "
            + "If the user asked about requests they had to ask again, chart afterProblems instead: one bar per measure with its count of interactions. "
            + ordered(result.byKind, entry => entry.calls, "Kind of problem")
            + readable(result, { category: "Kind of problem", measure: "Work IQ tool calls with this problem" });
    },
};

// A complete `chart` block for the common shapes, built from WIRE's numbers with every chart rule already applied,
// so the agent can paste it as is (and the completion summary can carry it when a reply left it out).
const OUTCOME_ROWS = [["Succeeded", "succeeded"], ["Failed", "failed"], ["No result", "noResultRecorded"], ["Partial", "partial"], ["Transport", "transport"]];
function outcomeRows(key, totals) {
    return OUTCOME_ROWS.filter(([name, field]) => ["Succeeded", "Failed"].includes(name) || totals?.[field] > 0)
        .map(([name, field]) => ({ k: key, result: name, n: totals?.[field] ?? 0 }));
}
// The period whose calls failed most often, by its own failure rate.
const worstPoint = points => [...points].filter(point => point.calls && point.failed).sort((p, q) => q.failed / q.calls - p.failed / p.calls)[0] ?? null;
// The failures chart's bars, by tool and reason: the busiest by name (eight from WIRE's chart bars, seven from the groups, five from a
// brief list), the rest as Other, so the bars add up to every failed call. The answer's shares are for exactly these bars.
function reasonsByCount(byTool) {
    const counts = new Map();
    for (const tool of byTool) for (const reason of tool.reasons ?? []) counts.set(reason.title, (counts.get(reason.title) ?? 0) + reason.count);
    return [...counts].sort((a, b) => b[1] - a[1]);
}
const unfailedBars = result => (result.failedByTool ?? []).filter(item => item.count === 0).map(item => ({ label: `${item.tool} · no failures`, count: 0 }));
function failureBars(page) {
    const result = { ...page, ...page[movedOn] };
    const failed = result.totals?.failed ?? 0;
    const all = [...(result.groups ?? []), ...(result.otherGroups ?? [])].map(group => ({ ...group, message: group.message ?? group.recorded }));
    // The groups in full name the bars; a bar still counts every call that reads the same, in brief groups too.
    const full = (result.groups?.length ?? 0) >= 2 ? result.groups.length : all.length;
    const own = new Set(failureLabels(all).slice(0, full).map(group => plain(group.label)));
    const labelled = result.chartBars ?? failureTotals(all).filter(bar => own.has(plain(bar.label)));
    const named = result.chartBars ? 8 : (result.groups?.length ?? 0) >= 2 ? 7 : 5;
    const shown = labelled.slice(0, labelled.length > named + 1 ? named : named + 1);
    const rest = failed - shown.reduce((sum, group) => sum + group.count, 0);
    // Tools used in this scope that never failed are empty bars, after every failure.
    return [...shown, ...(rest > 0 ? [{ label: "Other", count: rest }] : []), ...unfailedBars(result)];
}
function caseOutcomeChart(result) {
    const rows = result.details.flatMap(item => [
        { k: item.caseId, series: "You wrote again in the same request", n: item.followedUp },
        { k: item.caseId, series: "A later matching call completed", n: item.laterCompleted },
        { k: item.caseId, series: "Both for the same original request", n: item.both },
    ]);
    if (!rows.every(row => Number.isSafeInteger(row.n) && row.n >= 0)) return null;
    const cases = key => result.details.filter(item => item[key] > 0).map(item => item.caseId);
    const both = cases("both"), completed = cases("laterCompleted"), wrote = cases("followedUp");
    let title = both.length > 1 ? `${both.join(", ")}: each case has a request with both outcomes confirmed`
        : both.length ? `${both[0]}: both outcomes confirmed for the same original request`
        : completed.length === 1 && result.details.length > 1 ? `Only ${completed[0]} had a confirmed later matching completion`
        : completed.length ? `Later matching completions confirmed for ${completed.join(", ")}`
        : wrote.length ? `Same-request follow-ups confirmed for ${wrote.join(", ")}; no later matching completion confirmed`
        : "No same-request follow-up or later matching completion was confirmed";
    if (completed.length && !wrote.length) title += "; no same-request follow-up was confirmed";
    const chartBlock = groupedBlock(rows, "Count", "Original requests", "Confirmed activity", title,
        `Original requests per case. Zero means not confirmed. A new request is not a follow-up. Later calls can be elsewhere in that chat. Counts can overlap. ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`, "Case");
    return { chartBlock, finding: `Selected cases: ${title}.` };
}
function groupedBlock(rows, type, measure, group, title, subtitle, category = "Group") {
    const spec = { data: { values: rows }, semantic_types: { k: "Category", series: "Category", n: type },
        field_display_names: { k: category, series: group, n: measure },
        chart_spec: { chartType: "Grouped Bar Chart", title, subtitle, encodings: {
            x: { field: "k", sortBy: JSON.stringify([...new Set(rows.map(row => row.k))]) }, y: { field: "n" }, group: { field: "series" } } } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
function rateBlock(names, rates, title, subtitle, category = "Period", measure = "Success rate (%)") {
    return block({ rows: names.map((k, i) => ({ k, n: rates[i] })), category, measure, order: names,
        type: "Percentage", stacked: false, title, subtitle });
}
function block({ rows, category, measure, title, subtitle, order, horizontal = false, stacked = true, type = "Count" }) {
    const zone = { semanticType: "Status", sortOrder: Object.keys(OUTCOME_COLORS), colors: OUTCOME_COLORS };
    const spec = {
        data: { values: rows },
        semantic_types: { k: "Category", n: type, ...(stacked && { result: zone }) },
        field_display_names: { k: category, n: measure, ...(stacked && { result: "Result" }) },
        chart_spec: { chartType: stacked ? "Stacked Bar Chart" : "Bar Chart", title, subtitle,
            encodings: { [horizontal ? "y" : "x"]: { field: "k", sortBy: JSON.stringify(order) }, [horizontal ? "x" : "y"]: { field: "n" }, ...(stacked && { color: { field: "result" } }) },
            ...(order.length <= 10 && { chartProperties: { showValueLabels: true } }) },
    };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
const pct = (part, whole) => whole ? Math.round(part / whole * 1000) / 10 : 0;
// The filter a chart covers (a tool, a service, an author), for its subtitle: a chart of one tool's calls says so.
const chatScope = result => {
    const count = result.filters?.sourceSessionIds?.length;
    return count ? count === 1 ? ", selected chat only" : ", selected chats only" : "";
};
const scopeOf = (input, result) => {
    const filters = result.filters ?? {}, list = value => [].concat(value ?? []).filter(item => typeof item === "string" && item);
    const tools = list(input.tool ?? filters.tool ?? filters.tools), services = list(input.service ?? filters.service ?? filters.workloads);
    const author = { user: "your own prompts", you: "your own prompts", agent: "agent-written prompts", agents: "agent-written prompts" }[input.author ?? filters.author] ?? null;
    const origins = result.splitBy === "outcome" && result.bucket === "day" ? list(filters.origins).map(key => SURFACES[key] ?? "Unknown history") : [];
    return [...tools, ...services, origins.join(" or "), author].filter(Boolean).map(name => `, ${name} only`).join("") + chatScope(result);
};
// The share of calls per tool as a donut, with the slices the chart rule names (Other only for two or more).
function donutBlock(result) {
    const groups = result.visibleOnly ? result.visibleOnly.byTool : result.groups ?? [];
    const total = result.visibleOnly?.totals?.calls ?? result.totals?.calls ?? 0;
    if ((result.groupBy ?? "tool") !== "tool" || groups.length < 2 || !total || outcomesExcludeSuccess(result)) return null;
    const ranked = [...groups].sort((p, q) => q.calls - p.calls);
    const chosen = ranked.filter((group, index) => index < 3 || (index < 5 && pct(group.calls, total) >= 10));
    const kept = ranked.length - chosen.length === 1 && !result.otherGroup ? ranked : chosen;
    const rest = ranked.filter(group => !kept.includes(group)).reduce((sum, group) => sum + group.calls, 0) + (result.visibleOnly ? 0 : result.otherGroup?.calls ?? 0);
    const rows = [...kept.map(group => ({ k: group.label, n: group.calls })), ...(rest ? [{ k: "Other", n: rest }] : [])];
    const spec = { data: { values: rows }, semantic_types: { k: "Category", n: "Count" }, field_display_names: { k: "Tool", n: "Work IQ tool calls" },
        chart_spec: { chartType: "Pie Chart", title: `${rows[0].k}: ${pct(rows[0].n, total)}% (${rows[0].n} of ${total}) of Work IQ tool calls`,
            subtitle: `Share of Work IQ tool calls by tool${scopeOf({}, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`,
            encodings: { size: { field: "n" }, color: { field: "k", sortBy: JSON.stringify(rows.map(row => row.k)) } }, chartProperties: { innerRadius: 50, showValueLabels: true } } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
// The same split can count all calls or just failed calls. Keep every time bucket in order.
function splitCallsBlock(input, result) {
    const volume = input.countsAsked && !input.failedAsked, measure = volume ? "calls" : "failed";
    const size = series => series.points.reduce((sum, point) => sum + (point[measure] ?? 0), 0);
    const total = result.series.reduce((sum, series) => sum + size(series), 0);
    const measured = point => point.calls > 0 && point[measure] === 0;
    const ranked = result.series.filter(series => size(series) || series.points.some(measured))
        .sort((p, q) => (p.label === "Other") - (q.label === "Other") || size(q) - size(p));
    if (!ranked.length) return null;
    const count = (series, bucket) => series.points.find(point => point.bucket === bucket.from)?.[measure] ?? 0;
    const perBucket = result.buckets.map(bucket => ({ ...bucket, count: ranked.reduce((sum, series) => sum + count(series, bucket), 0) }));
    const peak = [...perBucket].sort((p, q) => q.count - p.count)[0];
    const top = ranked.reduce((best, series) => size(series) > size(best) ? series : best);
    const quiet = [];
    const rows = perBucket.flatMap(bucket => {
        const shown = ranked.filter(series => count(series, bucket) || series.points.some(point => point.bucket === bucket.from && measured(point)));
        if (shown.length) return shown.map(series => ({ k: bucket.label, s: series.label, n: count(series, bucket) }));
        const active = ranked.find(series => series.points.some(point => point.bucket === bucket.from && point.calls > 0));
        if (!active) quiet.push(bucket.label);
        return [{ k: bucket.label, s: (active ?? top).label, n: 0 }];
    });
    const unit = volume ? "Work IQ tool calls" : "Failed Work IQ tool calls";
    const category = { tool: "Tool", service: "Service", operation: "Operation", source: "Source" }[result.splitBy] ?? "Series";
    const spec = { data: { values: rows }, semantic_types: { k: "Category", s: "Category", n: "Count" },
        field_display_names: { k: bucketName(result.bucket), s: category, n: unit },
        chart_spec: { chartType: "Stacked Bar Chart",
            title: total ? `${top.label}: ${pct(size(top), total)}% (${size(top)} of ${total}) of ${volume ? "calls" : "failed calls"}; across all ${result.splitBy}s, ${peak.label}: ${pct(peak.count, total)}% (${peak.count} of ${total})`
                : "No recorded Work IQ calls failed",
            subtitle: `${unit} by ${result.splitBy}, per ${result.bucket}${result.bucket === "week" ? " (weeks start Monday)" : ""}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`
                + (!volume && quiet.length ? `; no calls: ${quiet.join(", ")}` : ""),
            encodings: { x: { field: "k", sortBy: JSON.stringify(perBucket.map(bucket => bucket.label)) }, y: { field: "n" }, color: { field: "s", sortBy: JSON.stringify(ranked.map(series => series.label)) } },
            ...(perBucket.length <= 10 && { chartProperties: { showValueLabels: true } }) } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
// What happened after a problem, each measure as its share of the interactions with one (percentage first, never bare counts), with
// "called again" in its own words: the chart for requests the user had to ask again.
// Tokens per day for a token question (the usage measure alone): every day of the period, a day without interactions as 0, the
// unfinished day marked, its title the period total and the busiest day.
function tokensPerDayBlock(input, result) {
    const measures = Object.keys(result.measures ?? {});
    const daily = result.measures?.usage?.daily, period = result.period;
    if (measures.length !== 1 || measures[0] !== "usage" || !Array.isArray(daily) || !DAY.test(period?.from ?? "") || !DAY.test(period?.to ?? "")) return null;
    const byDay = new Map(daily.map(day => [day.date, day])), yearly = yearLong(period.from, period.to), n = value => value.toLocaleString("en-US");
    const rows = [];
    for (let day = period.from; day <= period.to && rows.length <= 400; day = shift(day, 1)) {
        const entry = byDay.get(day);
        rows.push({ k: `${dayLabel(day, yearly)}${entry?.complete === false ? " (so far)" : ""}`, n: (entry?.values ?? []).reduce((sum, value) => sum + (Number.isSafeInteger(value.total) ? value.total : 0), 0) });
    }
    const total = rows.reduce((sum, row) => sum + row.n, 0);
    if (rows.length < 2 || !total) return null;
    const top = [...rows].sort((a, b) => b.n - a.n)[0];
    const spec = { data: { values: rows }, semantic_types: { k: "Category", n: "Count" }, field_display_names: { k: "Day", n: "Tokens" },
        chart_spec: { chartType: "Line Chart", title: `${n(total)} tokens; most on ${top.k.replace(/ \(so far\)$/, "")} (${n(top.n)})`,
            subtitle: `Tokens per day of interactions that called Work IQ${scopeOf(input, result)}, ${range(period)}, ${timeZoneName(period.timeZone)}${rows.at(-1).k.endsWith("(so far)") ? "; the last day isn't complete" : ""}`,
            encodings: { x: { field: "k", sortBy: JSON.stringify(rows.map(row => row.k)) }, y: { field: "n" } } } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
// Calls per day, week or month in words, the same from Trends or Analyze: the busiest period percentage first, the periods without
// calls (for days, runs of two or more), then every period with `line`'s words, a run of days without calls as one line. Partial periods
// ("so far", "partial") keep their own lines.
function periodCounts(items, bucket, yearly, line) {
    const total = items.reduce((sum, item) => sum + (item.calls ?? 0), 0);
    if (items.length < 2 || !total) return null;
    const partial = item => /\((so far|partial)\)$/.test(item.label ?? ""), runs = [];
    for (const item of items) {
        const last = runs.at(-1);
        if (bucket === "day" && !item.calls && last && !last.calls && !partial(last) && !partial(item)) { last.to = item.to; last.merged = true; } else runs.push({ ...item });
    }
    const named = run => run.merged ? periodLabel(run.from, run.to, yearly) : run.label;
    const top = [...items].sort((a, b) => (b.calls ?? 0) - (a.calls ?? 0))[0];
    const quiet = runs.filter(run => !run.calls && (bucket !== "day" || run.from !== run.to));
    return [`Busiest ${bucket}: ${top.label}, ${pct(top.calls, total)}% (${top.calls} of ${total} Work IQ tool calls).`,
        quiet.length && `No Work IQ tool calls: ${quiet.map(named).join("; ")}.`,
        `**Each ${bucket}:**\n${runs.map(run => `- ${named(run)}: ${run.calls ? line(run) : "no Work IQ tool calls"}`).join("\n")}`].filter(Boolean).join("\n\n");
}
// Calls per day for a result that asked only for the rhythm measure: every day of the period, readable, a day missing from daily as 0.
function rhythmDays(result) {
    const measures = Object.keys(result.measures ?? {}), period = result.period;
    if (measures.length !== 1 || measures[0] !== "rhythm" || !DAY.test(period?.from ?? "") || !DAY.test(period?.to ?? "")) return null;
    const daily = result.visibleOnly?.daily ?? result.measures.rhythm.daily;
    if (!Array.isArray(daily)) return null;
    const byDay = new Map(daily.map(day => [day.date, day])), yearly = yearLong(period.from, period.to), days = [];
    for (let day = period.from; day <= period.to && days.length <= 400; day = shift(day, 1)) {
        const entry = byDay.get(day);
        const calls = Number.isSafeInteger(entry?.calls) ? entry.calls : (entry?.values ?? []).reduce((sum, value) => sum + (Number.isSafeInteger(value.calls) ? value.calls : 0), 0);
        days.push({ date: day, label: `${dayLabel(day, yearly)}${entry?.complete === false ? " (so far)" : ""}`, calls });
    }
    const total = days.reduce((sum, day) => sum + day.calls, 0);
    return days.length > 1 && total ? { days, total, yearly } : null;
}
function rhythmBlock(input, result) {
    const read = rhythmDays(result);
    if (!read) return null;
    const { days, total } = read, top = [...days].sort((a, b) => b.calls - a.calls)[0];
    return block({ rows: days.map(day => ({ k: day.label, n: day.calls })), category: "Day", measure: "Work IQ tool calls", order: days.map(day => day.label), stacked: false,
        title: `${total} Work IQ tool calls; busiest ${top.label}: ${pct(top.calls, total)}% (${top.calls} of ${total})`,
        subtitle: `Work IQ tool calls per day${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}${days.at(-1).label.endsWith("(so far)") ? "; the last day isn't complete" : ""}` });
}
const afterUnit = input => input.kind === "failed" ? "interactions with a failed call" : "interactions with a problem";
function afterBlock(input, result) {
    const after = { ...result.afterProblems, ...result.confirmedAfter }, minutes = /within (\d+) min/.exec(result.definitions?.afterProblems ?? "")?.[1];
    const parsed = Object.fromEntries(Object.entries(after).map(([key, phrase]) => [key, /^(\d+(?:\.\d+)?)% \((\d+) of (\d+)/.exec(String(phrase ?? ""))]).filter(([, match]) => match));
    const names = { followUpInRequest: "You wrote again in the same request", nextRequestSoon: `Your next request came within ${minutes ?? "a few"} minutes`,
        sameCallLater: "The same tool and operation was called again", sameCallCompletedLater: "Called again and completed" };
    const rows = Object.keys(names).filter(key => parsed[key]).map(key => ({ k: names[key], n: Number(parsed[key][1]), count: Number(parsed[key][2]), of: Number(parsed[key][3]) }));
    if (rows.length < 2 || !rows.some(row => row.count)) return null;
    const again = rows.find(row => row.k === names.sameCallLater), wrote = rows.find(row => row.k === names.followUpInRequest);
    if (input.followUpAsked ? !wrote : !again) return null;
    const unit = afterUnit(input);
    const spec = { data: { values: rows.map(({ k, n }) => ({ k, n })) }, semantic_types: { k: "Category", n: "Percentage" },
        field_display_names: { k: "Later activity", n: `Share of ${unit} (%)` },
        chart_spec: { chartType: "Bar Chart",
            title: input.followUpAsked ? `${wrote.k}: ${wrote.n}% (${wrote.count} of ${wrote.of} ${unit})`
                : `${result.confirmedAfter ? "Confirmed later calls" : "Called again"}: ${again.n}% (${again.count} of ${again.of} ${unit})${wrote ? `; you wrote again in the same request in ${wrote.n}% (${wrote.count} of ${wrote.of})` : ""}`,
            subtitle: `Later activity as shares of ${unit}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}${result.repeatLimit && (!input.followUpAsked || input.retryAsked || input.qualityAsked) ? `. ${result.repeatLimit}` : ""}`,
            encodings: { y: { field: "k", sortBy: JSON.stringify(rows.map(row => row.k)) }, x: { field: "n" } }, chartProperties: { showValueLabels: true } } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
// The dimension a period question asked about (`input.dimension`, or calls tried again), charted from WIRE's own shares and counts of it.
// Returns undefined when the question or result has no such dimension (the default chart stands), null when WIRE doesn't have it for
// this period (not kept, hidden, or nothing to compare: no chart), else the ready block. A count asked for is charted as counts, else
// as the share of the denominator the subtitle names; unknown stays its own bar, never folded into zero.
function askedDimension(tool, input, result) {
    if (tool === "wire_trends" && input.countsAsked && !input.failedAsked && result.splitBy && result.splitBy !== "outcome" && result.series?.length && result.buckets?.length)
        return splitCallsBlock(input, result);
    if (tool === "wire_trends" && input.failedAsked && !input.countsAsked && !result.splitBy && result.measures?.["prompt-size"] && Object.keys(result.measures).length === 1) {
        const sizes = result.promptSizes?.bySize;
        if (!sizes?.smaller?.interactions || !sizes.larger?.interactions || !Number.isFinite(sizes.splitAtCharacters)) return null;
        const cut = sizes.splitAtCharacters.toLocaleString("en-US");
        const rows = [sizes.smaller, sizes.larger].map((band, index) => ({
            k: index ? `Over ${cut} characters` : `${cut} characters or fewer`,
            n: pct(band.withFailedCall, band.interactions), band,
        })).sort((a, b) => b.n - a.n);
        return block({ category: "Prompt size", measure: "Interactions with a failed call (%)", type: "Percentage", stacked: false, horizontal: true,
            rows: rows.map(({ k, n }) => ({ k, n })), order: rows.map(row => row.k),
            title: rows.map(({ k, n, band }) => `${k}: ${n}% (${band.withFailedCall} of ${band.interactions})`).join("; "),
            subtitle: `Share of interactions with a failed Work IQ call by prompt size${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}` });
    }
    if (tool === "wire_query" && input.about === "timing") {
        const timed = (result.groups ?? []).filter(g => Number.isFinite(g.medianMs) && Number.isFinite(g.p95Ms)).sort((a, b) => b.medianMs - a.medianMs);
        if (timed.length < 2) return null;
        return groupedBlock(timed.flatMap(g => [{ k: g.label, series: "Typical", n: g.medianMs / 1000 }, { k: g.label, series: "Slowest 5%", n: g.p95Ms / 1000 }]),
            "Amount", "Seconds", "Call time", `${timed[0].label}: typical ${timed[0].typical}, slowest 5% ${timed[0].slowest5Percent}`,
            `Work IQ call times in seconds${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`);
    }
    const bars = ({ rows, of, category, unit, title, subtitle }) => {
        const counted = Boolean(input.countAsked), spec = { data: { values: rows.map(row => ({ k: row.k, n: counted ? row.count : pct(row.count, of) })) },
            semantic_types: { k: "Category", n: counted ? "Count" : "Percentage" }, field_display_names: { k: category, n: counted ? unit : `Share of ${of.toLocaleString("en-US")} ${unit} (%)` },
            chart_spec: { chartType: "Bar Chart", title, subtitle: `${subtitle}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`,
                encodings: { y: { field: "k", sortBy: JSON.stringify(rows.map(row => row.k)) }, x: { field: "n" } }, chartProperties: { showValueLabels: true } } };
        return "```chart\n" + JSON.stringify(spec) + "\n```";
    };
    const of = (n, whole) => `${pct(n, whole)}% (${n} of ${whole})`;
    if (tool === "wire_eval_patterns") {
        if (input.caseAftermath) return null;
        if (input.followUpAsked && !result.details && result.overall) return afterBlock(input, result);
        if (!input.retryAsked || result.details || !result.overall) return undefined;
        if (result.afterFailedCalls) {
            const { failed, repeated, completed, matchUnknown, completionUnknown, missingOperation, readThrough } = result.afterFailedCalls;
            if (matchUnknown === failed || completionUnknown === failed) return null;
            const rows = [{ k: "Confirmed later match", count: repeated }, { k: "Confirmed later completion", count: completed }];
            const unit = failed === 1 ? "failed call" : "failed calls";
            const gaps = [
                missingOperation && `The operation name was missing for ${of(missingOperation, failed)}`,
                matchUnknown > (missingOperation ?? 0) && `Repeat unknown for ${of(matchUnknown, failed)}`,
                completionUnknown && completionUnknown !== missingOperation && `Later completion unknown for ${of(completionUnknown, failed)}`,
            ].filter(Boolean);
            return bars({ rows, of: failed, category: "Later activity", unit,
                title: `Confirmed later match for ${of(repeated, failed)} ${unit}; confirmed later completion for ${of(completed, failed)}`,
                subtitle: `Both bars count shares of all failed calls and can overlap. Later calls in the same chat and period${readThrough ? ` or after it through ${label(readThrough)}` : ""}, same tool and operation`
                    + (gaps.length ? `. ${gaps.join("; ")}` : "") });
        }
        const read = key => /^(\d+(?:\.\d+)?)% \((\d+) of (\d+)/.exec(String((result.confirmedAfter ?? result.afterProblems)?.[key] ?? ""));
        const again = read("sameCallLater"), done = read("sameCallCompletedLater");
        if (!again || !done || !Number(again[2])) return null;
        const whole = Number(again[3]), rows = [{ k: "Same tool and operation called again later", count: Number(again[2]) }, { k: "A later call to it completed", count: Number(done[2]) }];
        const unit = afterUnit(input);
        return bars({ rows, of: whole, category: "After the problem", unit,
            title: `${result.confirmedAfter ? "Confirmed matches only: called" : "Called"} again later in ${of(rows[0].count, whole)} ${unit}; a later call completed in ${of(rows[1].count, whole)}`,
            subtitle: `${input.countAsked ? "Count" : "Percentage"} of ${unit} followed by another call in the same chat; WIRE records the order, not that a later call was a retry${result.repeatLimit ? `. ${result.repeatLimit}` : ""}` });
    }
    if (tool !== "wire_query" || !input.dimension) return undefined;
    if (input.dimension === "fetch") {
        if (!Object.hasOwn(result, "fetchPatterns") && !result.fetchPatternsWithheld) return undefined;
        const s = result.fetchPatterns, repeats = s?.repeats, whole = repeats?.calls?.count ?? 0;
        if (input.afterAsked) {
            const title = dimensionFinding(input, result);
            if (!title) return null;
            return bars({ rows: [{ k: "After a large result", count: s.afterLargeResult.calls.count }, { k: "After a history trim", count: s.afterHistoryTrim.calls.count }],
                of: s.afterLargeResult.calls.of, category: "Earlier event", unit: "repeats excluding known next pages", title,
                subtitle: "Events can overlap; WIRE shows the order, not the reason" });
        }
        if (!s?.nextPage?.kept?.count) return null;
        if (!whole) return null;
        const rows = [...(repeats.differentDetails ? [["Paging indicated", repeats.nextPage], ["Matching request details", repeats.matchingDetails], ["Different request details", repeats.differentDetails]]
            : [["The next page", repeats.nextPage], ["Fetched again", repeats.fetchedAgain]]), ["Can't tell", repeats.unclear]].map(([k, share]) => ({ k, count: share?.count ?? 0 }));
        return bars({ rows, of: whole, category: "What WIRE could tell", unit: "repeated Work IQ tool calls",
            title: rows.map((row, index) => index ? `${row.k.toLowerCase()} ${of(row.count, whole)}` : `${row.k}: ${of(row.count, whole)} of repeated calls`).join("; "),
            subtitle: `Work IQ tool calls repeating an operation asked for earlier in the same request${s.nextPage.notKept?.count ? `; page information not kept for ${s.nextPage.notKept.count} calls` : ""}; WIRE shows the order, not the reason` });
    }
    if (!Object.hasOwn(result, "runFacts") && !result.runFactsWithheld) return undefined;
    const s = result.runFacts, kept = s?.kept?.count ?? 0, notKept = s?.notKept?.count ? `; not kept for ${s.notKept.count} requests` : "";
    if (!kept) return null;
    const listed = (items, whole, category, unit, subtitle) => items?.length && whole && items.every(item => Number.isSafeInteger(item.count)) ? bars({ rows: items.map(item => ({ k: item.label, count: item.count })), of: whole, category, unit,
        title: `${items[0].label}: ${of(items[0].count, whole)} ${unit}`, subtitle }) : null;
    if (input.dimension === "endings") return listed(s.endings, kept, "How it ended", "requests", `How requests that called Work IQ ended, of those WIRE kept how they ran${notKept}`);
    if (input.dimension === "endedBy") return listed(s.endedBy, kept, "Ended by", "requests", `Who ended requests that called Work IQ, as Copilot recorded it${notKept}`);
    if (input.dimension === "agents") return listed(s.agents?.byAgent, s.agents?.kept?.count ?? 0, "Agent", "Work IQ tool calls", "Which agent made each Work IQ tool call, of those with an agent kept");
    const whole = s.trimmed?.of ?? 0;
    if (input.dimension === "changes" && s.trimmed && s.modelSwitched?.of && s.modelSwitched.of !== whole) {
        const rows = [["Chat history trimmed", s.trimmed], ["Model switched mid-chat", s.modelSwitched]]
            .filter(([, share]) => share.of).map(([k, share]) => ({ k, n: input.countAsked ? share.count : pct(share.count, share.of) }));
        return block({ rows, category: "Change in the chat", measure: input.countAsked ? "Requests" : "Share of requests (%)",
            type: input.countAsked ? "Count" : "Percentage", order: rows.map(row => row.k), horizontal: true, stacked: false,
            title: dimensionFinding(input, result, { chart: true }), subtitle: `Requests with a known outcome for each change, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}` });
    }
    if (input.dimension !== "changes" || !whole) return null;
    const rows = [{ k: "Chat history trimmed", count: s.trimmed.count }, { k: "Model switched mid-chat", count: s.modelSwitched?.count ?? 0 }];
    return bars({ rows, of: whole, category: "Change in the chat", unit: "requests",
        title: `Chat history trimmed in ${of(rows[0].count, whole)} requests; model switched in ${of(rows[1].count, whole)}`,
        subtitle: "Requests that called Work IQ and that WIRE read whole" });
}
function volumeNote(periods) {
    const last = periods.at(-1), earlier = Math.min(...periods.slice(0, -1).map(p => p.calls));
    return periods.length > 1 && last.calls * 2 <= earlier
        ? ` ${last.label} had only ${last.calls} calls, compared with at least ${earlier} in each earlier active period.` : "";
}
function successRateBlock(input, result, days, title) {
    const spec = { data: { values: days.map(day => ({ k: day.label, n: pct(day.succeeded, day.calls) })) },
        semantic_types: { k: "Category", n: "Percentage" }, field_display_names: { k: bucketName(result.bucket), n: "Success rate (%)" },
        chart_spec: { chartType: "Line Chart", title,
            subtitle: `Success rate of Work IQ tool calls per ${result.bucket}${scopeOf(input, result)}, ${chartRange(result, input.comparisonYears)}, ${timeZoneName(result.period.timeZone)}; ${result.bucket}s without calls left out`,
            encodings: { x: { field: "k", sortBy: JSON.stringify(days.map(day => day.label)) }, y: { field: "n" } } } };
    return "```chart\n" + JSON.stringify(spec) + "\n```";
}
const chartBlocks = {
    // Calls by result over time: each bucket's success rate as a line, the way a rate over time reads. A bucket with no calls has
    // no rate, so it's left out rather than drawn as 0; a bucket still running keeps its "(so far)" label.
    wire_trends(input, result, comparisonTitle) {
        if (result.splitBy && result.splitBy !== "outcome" && result.series?.length && result.buckets?.length) return splitCallsBlock(input, result);
        if (!result.splitBy && !result.usageBy) return tokensPerDayBlock(input, result) ?? rhythmBlock(input, result);
        if (result.splitBy !== "outcome" || !result.series?.length || !result.buckets?.length) return null;
        // A single active bucket has no rate trend. Show counts, keeping quiet buckets at zero calls.
        const days = bucketRates(result);
        if (input.countsAsked || days.length === 1 && result.buckets.length > 1) {
            const rows = result.buckets.flatMap(bucket => result.series.map(series => ({ k: bucket.label, result: series.label, n: series.points.find(point => point.bucket === bucket.from)?.calls ?? 0 })));
            const totals = result.buckets.map(bucket => ({ label: bucket.label, calls: rows.filter(row => row.k === bucket.label).reduce((sum, row) => sum + row.n, 0) }));
            const busiest = [...totals].sort((p, q) => q.calls - p.calls)[0], all = totals.reduce((sum, bucket) => sum + bucket.calls, 0);
            if (!all) return null;
            // Failed calls counted: titled by the failed calls and the period with the most of them, never by all calls.
            const failedIn = bucket => result.series.reduce((s, series) => s + (series.points.find(point => point.bucket === bucket.from)?.failed ?? 0), 0);
            const failedAll = result.buckets.reduce((s, bucket) => s + failedIn(bucket), 0), most = [...result.buckets].sort((p, q) => failedIn(q) - failedIn(p))[0];
            const title = days.length === 1 ? singleBucketTitle(input, result, days[0])
                : input.failedAsked ? (failedAll ? `${failedAll} failed Work IQ tool call${failedAll === 1 ? "" : "s"} of ${all}; most in ${most.label}: ${pct(failedIn(most), failedAll)}% (${failedIn(most)} of ${failedAll})` : `No failed Work IQ tool calls of ${all}`)
                : `${all} Work IQ tool calls; most in ${busiest.label}: ${pct(busiest.calls, all)}% (${busiest.calls} of ${all})`;
            const spec = { data: { values: stackedRows(rows) }, semantic_types: { k: "Category", n: "Count", result: "Category" },
                field_display_names: { k: bucketName(result.bucket), n: "Work IQ tool calls", result: "Result" },
                chart_spec: { chartType: "Stacked Bar Chart", title: comparisonTitle ?? title,
                    subtitle: `Work IQ tool calls by result, per ${result.bucket}${result.bucket === "week" ? " (weeks start Monday)" : ""}${scopeOf(input, result)}, ${range(result.period, input.comparisonYears)}, ${timeZoneName(result.period.timeZone)}`,
                    encodings: { x: { field: "k", sortBy: JSON.stringify(result.buckets.map(bucket => bucket.label)) }, y: { field: "n" }, color: { field: "result", sortBy: JSON.stringify(result.series.map(series => series.label)) } },
                    ...(result.buckets.length <= 10 && { chartProperties: { showValueLabels: true } }) } };
            return "```chart\n" + JSON.stringify(spec) + "\n```";
        }
        if (days.length < 2) return null;
        const calls = days.reduce((s, d) => s + d.calls, 0), succeeded = days.reduce((s, d) => s + d.succeeded, 0);
        // Failures asked about: each bucket's failure rate, titled by the failed share and the highest bucket, never a success rate.
        if (input.failedAsked) {
            const failed = days.reduce((s, d) => s + d.failed, 0);
            const highest = days.reduce((best, day) => day.failed * best.calls > best.failed * day.calls ? day : best);
            const tied = days.filter(day => day.failed * highest.calls === highest.failed * day.calls);
            const peak = tied.length > 1 ? `rate: ${tied.length} ${result.bucket}s tied at ${pct(highest.failed, highest.calls)}%`
                : `${highest.label}: ${pct(highest.failed, highest.calls)}% (${highest.failed} of ${highest.calls})`;
            const spec = { data: { values: days.map(day => ({ k: day.label, n: pct(day.failed, day.calls) })) },
                semantic_types: { k: "Category", n: "Percentage" }, field_display_names: { k: bucketName(result.bucket), n: "Failure rate (%)" },
                chart_spec: { chartType: "Line Chart", title: `${pct(failed, calls)}% (${failed} of ${calls}) of Work IQ tool calls failed; highest ${peak}`,
                    subtitle: `Failure rate of Work IQ tool calls per ${result.bucket}${scopeOf(input, result)}, ${chartRange(result, input.comparisonYears)}, ${timeZoneName(result.period.timeZone)}; ${result.bucket}s without calls left out.`,
                    encodings: { x: { field: "k", sortBy: JSON.stringify(days.map(day => day.label)) }, y: { field: "n" } } } };
            return "```chart\n" + JSON.stringify(spec) + "\n```";
        }
        const lowest = [...days].sort((a, b) => a.succeeded / a.calls - b.succeeded / b.calls)[0];
        return successRateBlock(input, result, days, comparisonTitle ?? `${pct(succeeded, calls)}% (${succeeded} of ${calls}) of Work IQ tool calls succeeded; lowest ${lowest.label}: ${pct(lowest.succeeded, lowest.calls)}% (${lowest.succeeded} of ${lowest.calls})`);
    },
    wire_compare_periods(input, result) {
        const { baseline, later, timeZone } = result;
        if (![baseline, later].every(side => Number.isSafeInteger(side?.totals?.calls)) || !(baseline.totals.calls || later.totals.calls)) return null;
        const names = [baseline, later].map(comparisonDates(baseline, later)), scope = comparedScope(result) && `, ${comparedScope(result)}`;
        const empty = [baseline, later].findIndex(side => !side.totals.calls);
        const key = input.failureRateAsked ? "failed" : "succeeded";
        const rates = rateComparison(baseline, later, key);
        if (empty < 0 && !rates) return null;
        const { first: x, second: y, points } = rates ?? {};
        const change = Math.min(baseline.totals.calls, later.totals.calls) < TOO_FEW ? ""
            : points === 0 ? ", no change" : `, ${Math.abs(points)} points ${points < 0 ? "lower" : "higher"}`;
        const title = empty >= 0 ? `No Work IQ tool calls${comparedScope(result) && ` (${comparedScope(result)})`} for ${names[empty]} to compare` :
            `${input.failureRateAsked ? "Failure" : "Success"} rate: ${x}% (${baseline.totals[key]} of ${baseline.totals.calls}) earlier, ${y}% (${later.totals[key]} of ${later.totals.calls}) later${change}`;
        if (rates && input.failureRateAsked) return rateBlock(names, [x, y], title, `Failed Work IQ tool calls as a share of all calls${scope}, ${names[0]} and ${names[1]}, ${timeZoneName(timeZone)}`, "Period", "Failure rate (%)");
        if (rates && input.successRateAsked)
            return rateBlock(names, [x, y], title, `Work IQ tool call success rate${scope}, ${names[0]} and ${names[1]}, ${timeZoneName(timeZone)}`);
        return block({ rows: [...outcomeRows(names[0], baseline.totals), ...outcomeRows(names[1], later.totals)], category: "Period", measure: "Work IQ tool calls", order: names,
            title,
            subtitle: `Work IQ tool calls${scope}, ${names[0]} and ${names[1]}, ${timeZoneName(timeZone)}` });
    },
    wire_compare(input, result) {
        const { a, b } = result, scope = comparedScope(result) && `, ${comparedScope(result)}`;
        if (!a?.totals?.calls || !b?.totals?.calls) return null;
        const dates = comparisonDates(a, b);
        const period = dates(a) === dates(b) ? dates(a) : `${dates(a)} against ${dates(b)}`;
        const names = [a.label, b.label], [x, y] = [a, b].map(side => side.totals.successPercent ?? pct(side.totals.succeeded, side.totals.calls));
        const authors = a.filters?.promptAuthors?.length && b.filters?.promptAuthors?.length;
        const title = `${names[0]} ${x}% (${a.totals.succeeded} of ${a.totals.calls}) against ${names[1]} ${y}% (${b.totals.succeeded} of ${b.totals.calls}) succeeded`;
        if (authors || input.successRateAsked)
            return rateBlock(names, [x, y], title, `Work IQ call success rates${scope}, ${period}, ${timeZoneName(a.period.timeZone)}`, authors ? "Prompt author" : "Compared");
        return block({ rows: [...outcomeRows(names[0], a.totals), ...outcomeRows(names[1], b.totals)], category: "Compared", measure: "Work IQ tool calls", order: names,
            horizontal: names.some(name => name.length > 12), title,
            subtitle: `Work IQ tool calls${scope}, ${period}, ${timeZoneName(a.period.timeZone)}` });
    },
    wire_query(input, result) {
        const groups = queryGroups(result);
        const total = result.visibleOnly?.totals?.calls ?? result.totals?.calls ?? 0;
        // No breakdown to chart, or a bucket asked for: calls by result over time, every point kept in order (a chart drawn by hand can
        // drop days). Over time, the chart is the change over time, whatever breakdown came with it.
        const points = result.timeSeries?.points ?? [];
        if ((groups.length < 2 || input.bucket) && total && points.length > 1) {
            const order = points.map(point => point.label ?? point.from);
            const unit = result.timeSeries.bucket === "week" ? "Week" : result.timeSeries.bucket === "month" ? "Month" : "Day";
            // Failed calls only: bars of failed calls per period, titled by the failure rate when WIRE gave each period's calls, never a
            // "Succeeded" segment or a success rate of calls that were all failures.
            if (outcomesExcludeSuccess(result)) {
                const all = points.every(point => !point.calls || Number.isSafeInteger(point.allCalls)) ? points.reduce((sum, point) => sum + (point.allCalls ?? 0), 0) : null;
                const worst = [...points].filter(point => point.calls).sort((p, q) => (all ? q.calls / q.allCalls - p.calls / p.allCalls : q.calls - p.calls))[0];
                return block({ rows: points.map(point => ({ k: point.label ?? point.from, n: point.calls ?? 0 })), category: unit, measure: "Failed Work IQ tool calls", order, stacked: false,
                    title: all ? `${pct(total, all)}% (${total} of ${all}) of Work IQ tool calls failed; highest ${worst.label ?? worst.from}: ${pct(worst.calls, worst.allCalls)}% (${worst.calls} of ${worst.allCalls})`
                        : `${worst.label ?? worst.from}: ${pct(worst.calls, total)}% (${worst.calls} of ${total}) of the failed calls`,
                    subtitle: `Failed Work IQ tool calls per ${result.timeSeries.bucket ?? "day"}${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}` });
            }
            const busiest = [...points].sort((p, q) => (q.calls ?? 0) - (p.calls ?? 0))[0];
            return block({ rows: points.flatMap(point => outcomeRows(point.label ?? point.from, point)), category: unit,
                measure: "Work IQ tool calls", order,
                // Calls per period asked for: titled by the calls and the busiest period, not by how they went.
                title: input.countsAsked && busiest?.calls ? `${total} Work IQ tool calls; most in ${busiest.label ?? busiest.from}: ${pct(busiest.calls, total)}% (${busiest.calls} of ${total})`
                    : input.bucket && result.totals?.failed && worstPoint(points) ? `${pct(result.totals.failed, total)}% (${result.totals.failed} of ${total}) of Work IQ tool calls failed; highest ${worstPoint(points).label ?? worstPoint(points).from}: ${pct(worstPoint(points).failed, worstPoint(points).calls)}% (${worstPoint(points).failed} of ${worstPoint(points).calls})`
                    : `${result.totals?.successPercent ?? pct(result.totals?.succeeded ?? 0, total)}% (${result.totals?.succeeded ?? 0} of ${total}) of Work IQ tool calls succeeded`,
                subtitle: `Work IQ tool calls by result, per ${result.timeSeries.bucket ?? "day"}${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}` });
        }
        if (groups.length < 2 || !total) return null;
        const order = [...groups].sort((p, q) => namedModel(input, q) - namedModel(input, p) || (p.label === "Other") - (q.label === "Other") || q.calls - p.calls).map(group => group.label);
        const leader = groups.find(group => group.label === order[0]);
        const category = { tool: "Tool", workload: "Service", endpoint: "Operation", service: "Service category", model: "Response model" }[result.groupBy ?? "tool"] ?? "Group";
        // Only the outcomes asked for (for example failed calls): plain bars of calls, never a "Succeeded 0" segment or a success rate.
        if (outcomesExcludeSuccess(result)) {
            const what = result.filters.outcomes.length === 1 && result.filters.outcomes[0] === "failure" ? "Failed Work IQ tool calls" : "Work IQ tool calls with these outcomes";
            return block({ rows: groups.map(group => ({ k: group.label, n: group.calls })), category, measure: what, order, stacked: false,
                horizontal: order.some(label => String(label).length > 12),
                title: `${leader.label}: ${pct(leader.calls, total)}% (${leader.calls} of ${total}) of these calls`,
                subtitle: `${what} by ${category.toLowerCase()}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}` });
        }
        if (result.groupBy === "model" && groups.every(group => group.calls && Number.isFinite(group.succeeded)))
            return block({ rows: groups.map(group => ({ k: group.label, n: group.successPercent ?? pct(group.succeeded, group.calls) })), category, measure: "Success rate (%)", order,
                stacked: false, type: "Percentage", horizontal: true,
                title: `${leader.label}: ${leader.successPercent ?? pct(leader.succeeded, leader.calls)}% (${leader.succeeded} of ${leader.calls}) of its Work IQ tool calls succeeded`,
                subtitle: `Work IQ call success rates by response model${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}` });
        return block({ rows: groups.flatMap(group => outcomeRows(group.label, group)), category, measure: "Work IQ tool calls", order,
            horizontal: order.some(label => String(label).length > 12),
            title: failedFirst(input, result) ?? (result.groupBy === "model" ? `${leader.label}: ${leader.successPercent ?? pct(leader.succeeded, leader.calls)}% (${leader.succeeded} of ${leader.calls}) of its Work IQ tool calls succeeded`
                : `${leader.label} led: ${pct(leader.calls, total)}% (${leader.calls} of ${total}) of Work IQ tool calls`),
            subtitle: `${result.visibleOnly ? "Visible " : ""}Work IQ tool calls by ${category.toLowerCase()}${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}` });
    },
    wire_find_failures(input, result) {
        const failed = result.totals?.failed ?? 0;
        if (!failed) return null;
        const subtitle = `Work IQ tool calls${scopeOf(input, result)}, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)} (by call start)`;
        const reasons = input.overviewAsked ? reasonsByCount(result.failedByTool ?? []) : [];
        if (reasons.length > 1 && reasons.reduce((sum, [, n]) => sum + n, 0) === failed) {
            const [top, count] = reasons[0];
            const empty = unfailedBars(result);
            const rows = empty.length
                ? result.failedByTool.flatMap(tool => reasonsByCount([tool]).map(([reason, n]) => ({ k: `${tool.tool} · ${reason}`, n })))
                    .concat(empty.map(({ label }) => ({ k: label, n: 0 })))
                : reasons.map(([k, n]) => ({ k, n }));
            return block({ rows, category: empty.length ? "Tool · reason (including tools with no failures)" : "Reason", measure: "Failed Work IQ tool calls",
                order: rows.map(row => row.k), horizontal: true, stacked: false,
                title: `${empty.length ? "Across tools, " : ""}${top}: ${pct(count, failed)}% (${count} of ${failed}) of failures`, subtitle: `Failed ${subtitle}` });
        }
        if (!result[movedOn] && (failed < 2 || (result.groups?.length ?? 0) + (result.otherGroups?.length ?? 0) < 2) && !unfailedBars(result).length) {
            return block({ rows: outcomeRows("", result.totals).map(({ result: name, n }) => ({ k: name, n, result: name })), category: "Result", measure: "Work IQ tool calls",
                order: outcomeRows("", result.totals).map(row => row.result), stacked: true,
                title: `${result.totals.successPercent ?? pct(result.totals.succeeded, result.totals.calls)}% (${result.totals.succeeded} of ${result.totals.calls}) of Work IQ tool calls succeeded`, subtitle });
        }
        // The groups in full; when a report's details leave fewer than two of them, those WIRE gave in brief too, so the chart is still
        // by tool and reason, never the overall result. The busiest by name (seven, or five from a brief list), the rest as Other.
        const groups = failureBars(result);
        const order = groups.map(group => group.label);
        const top = groups.find(group => group.label === order[0]);
        return block({ rows: groups.map(group => ({ k: group.label, n: group.count })), category: "Tool · reason", measure: "Failed Work IQ tool calls", order, horizontal: true, stacked: false,
            title: `${pct(top.count, failed)}% (${top.count} of ${failed}) of failures: ${top.label}`, subtitle: `Failed ${subtitle}` });
    },
    // Problem calls by kind, or, for one kind, that kind's calls per tool with each tool's own share as the title.
    wire_eval_patterns(input, result) {
        if (result.details || !result.byKind?.length) return null;
        const subtitle = `${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`, scope = scopeOf(input, result);
        if (result.byKind.length === 1) {
            const [only] = result.byKind;
            if (only.tools.length < 2) return null;
            const order = only.tools.map(entry => entry.tool);
            return block({ rows: only.tools.map(entry => ({ k: entry.tool, n: entry.calls })), category: "Tool", measure: `Work IQ tool calls: ${only.label}`, order, stacked: false,
                horizontal: order.some(label => label.length > 12), title: `${only.label}: ${only.tools.map(entry => `${entry.tool} ${entry.phrase}`).join("; ")}`,
                subtitle: `${only.label}, by tool${scope}, ${subtitle}` });
        }
        const order = result.byKind.map(entry => entry.label);
        return block({ rows: result.byKind.map(entry => ({ k: entry.label, n: entry.calls })), category: "Kind of problem", measure: "Work IQ tool calls with this problem", order, stacked: false,
            horizontal: order.some(label => label.length > 12), title: `${result.byKind[0].label}: ${result.byKind[0].phrase}`,
            subtitle: `Work IQ tool calls with a problem, by kind${scope}, ${subtitle}` });
    },
};

// With a ready block, the chart instruction is just "paste it", plus the variants the question may call for.
const PASTE = "Required: paste chartBlock into your reply exactly as written, before you end the turn or call any completion tool; it already follows every chart rule "
    + "(order, colours, names, value labels, a percentage-first title), so copy it character for character, never retyped or rebuilt, in a report too. A completion summary, a status line or the WIRE panel never replaces it, and a chart is mentioned only when it's in your reply: describe only the chart drawn, and never tell the user which chart rules you followed or what you avoided.";
// Results whose chart is optional, or required only for one kind of answer, so the completion check never demands it.
const CHART_OPTIONAL = new Set(["wire_collection_status", "wire_find_failures"]);
const VARIANTS = {
    wire_trends: result => result.splitBy === "outcome" ? result.countsAsked || bucketRates(result).length === 1
        ? " It shows each period's call counts by outcome, including zero calls in quiet periods."
        : ` It shows each period's ${result.failedAsked ? "failure" : "success"} rate. For the number of calls per result instead, draw a Stacked Bar Chart: x = each bucket's label in order, y = calls from zero, color = result, with the series labels as given.`
        : result.series?.length ? ` It shows failed calls. For a question about how many calls (not failures), draw instead a Stacked Bar Chart: x = buckets[].label in the given order, every bucket kept; y = calls from zero; color = series label, Other last; a title that states the finding; the same subtitle with "Work IQ tool calls" for "Failed Work IQ tool calls".` : "",
    wire_find_failures: result => " This applies when the answer covers failures across a period; an answer about one request goes without a chart, and without a word about one (never why a chart isn't drawn)."
        + (result.modelBlock ? " For a question about which model was behind the failures (a report or list \"by model\"), paste modelBlock instead and write `modelLines` as written: the chart and lines follow the question's dimension." : ""),
    wire_query: result => (result.shareBlock ? " For a question about each one's share of the whole, paste shareBlock instead, then write one line per group with its share, from say.phrases (\"<group> share\"), percentage first, largest first, and its success rate after it: the chart doesn't say these in words." : (result.groupBy ?? "tool") !== "tool" ? " These groups can overlap, so never a donut." : "")
        + " For how long calls take, draw instead a Grouped Bar Chart of each group's typical and slowest-5% time in seconds, slowest first, in chart-format's shape, and write times as `typical`/`slowest5Percent`.",
    wire_compare: () => " For how long calls take, draw instead a Grouped Bar Chart of each side's median and p95 in seconds, in chart-format's shape, and write times as each side's `durations`.",
    wire_eval_patterns: result => " These are problem calls only: never chart or state a success rate for them."
        + (result.askedAgainBlock ? " For later activity, paste askedAgainBlock instead, keeping its interaction population as written." : " For a question about requests asked again, chart afterProblems' measures instead."),
};

// By WIRE's failure kind: one concrete next step. An error that mentions contacting support is pointed to instead, and a service error
// quotes Work IQ's request ID for support when WIRE recorded one.
// The only sentences about asking again. A lookup can be repeated alone; anything else may already have happened.
export const REPEAT = { lookup: "Ask Copilot to repeat only this lookup, not the whole request.",
    check: "Before asking again, check whether anything was already sent or changed. If you can't tell, don't repeat the request." };
// For the lookups after the first in one printed list, which says it in full.
const LOOKUP_AGAIN = "Ask Copilot to repeat only this lookup.";
const lookupsSaid = () => { let said = false; return item => { const { repeat, support } = item[ADVICE] ?? {}, again = said;
    return repeat === "lookup" && !support && (said = true) && again; }; };
const SUPPORT_DETAILS = "the tool, operation, time and error";
// What a request's failures may take of a result, beside its own record.
const ONE_REQUEST_ROOM = 6500;
const DELIVERY_LIMIT = "A delivery error alone doesn't identify which component responded or why.";
// An error that mentions contacting support already says when to. The step points to those words, and never turns them into an order.
export function supportStep({ repeat, several }) {
    return [several ? "For each affected call, follow what its recorded error in WIRE says about contacting support. If you contact support, use that call's own reference."
        : `Follow what the error recorded in WIRE says about contacting support. If you contact them, give them ${SUPPORT_DETAILS}.`,
        repeat === "lookup" ? "Asking for the whole request again could repeat anything it sent or changed." : REPEAT.check].join(" ");
}
const entryFinding = (failed, title) => `${failed}; ${title ? `WIRE's name for it (${kindName(title)}) describes a returned entry` : "the returned entry shows an error"}, not a confirmed cause.`;
// The card's access note recommends requesting permission to the target. An entry may refer to a different item.
const entryLimit = item => item.kind === "access" && item.limit ? "The entry alone doesn't show whether the call needed different permissions." : item.limit;
// What helps with this kind of failure goes around the sentence about asking again and never replaces it.
// `shared`: printed once for more than one failure. `again`: an earlier line of the same list has the full lookup sentence.
export function kindStep(item, compact = false, shared = false, again = false) {
    const { repeat, subject, support, entry } = item[ADVICE] ?? groupAdvice([]), lookup = repeat === "lookup";
    if (support) return supportStep({ ...item[ADVICE], several: shared || item[ADVICE].several });
    const kind = entry || item.failureBasis === "returned-entry" ? "entry" : item.kind;
    const before = {
        entry: "Check the affected entry in WIRE.",
        "sign-in": "Sign in to Work IQ again in Copilot.",
        access: subject === "item" ? `${compact ? "Check your access" : "Check that you can open the item yourself"}; if you should have access, report ${SUPPORT_DETAILS}.`
            : `Check your access to ${subject === "lookup" ? "this lookup" : "what this call asked for"}. If you should have access, report ${SUPPORT_DETAILS}.`,
        invalid: `The service didn't accept the request Work IQ sent. Report ${SUPPORT_DETAILS}.`,
        throttled: "Wait a few minutes.",
        unavailable: "Wait a while.",
        "not-found": `Check that ${subject === "item" ? "the item" : "what this call asked for"} still exists.`,
    }[kind];
    const after = kind === "delivery" ? "If it keeps failing, reconnect Work IQ in Copilot."
        : kind === "timeout" ? lookup && "Try later, or with a smaller question." : kind === "invalid" ? lookup && "Rephrase it if needed."
        : (!before || ["unavailable", "not-found"].includes(kind)) && `If it fails again, report ${SUPPORT_DETAILS}.`;
    return [before, !lookup ? REPEAT.check : again ? LOOKUP_AGAIN : REPEAT.lookup, after].filter(Boolean).join(" ");
}
const stepFor = (item, again = false) => kindStep(item, false, false, again) + supportIds(item);
const MAY_HAVE_ACTED = "Something may already have been sent or changed.";
const repeatRiskAndIds = item => (item[ADVICE].repeat === "lookup" ? "Lookup only. The request may include other actions." : MAY_HAVE_ACTED) + supportIds(item);
const briefStep = (item, again) => kindStep(item, true, false, again);
// Every distinct Work IQ request ID the failure's calls recorded (one per call can differ), up to five, then how many more and where
// to see them; one a message already quotes isn't repeated.
// WIRE's summary of a call ends with its own request ID ("Work IQ request ID for support: …."); a group whose calls recorded several
// gives them all once, in its step, so that sentence comes out of the summary (a source's own message is never changed).
const idsOnce = item => [...new Set([...(item.requestIds ?? []), ...(item.requestId ? [item.requestId] : [])])].length > 1 && ONE_ID.test(item.recorded ?? "")
    ? { ...item, recorded: String(item.recorded).replace(ONE_ID, "") } : item;
function supportIds(item) {
    const text = `${item.recorded ?? ""} ${says(item)}`;
    const ids = [...new Set([...(item.requestIds ?? []), ...(item.requestId ? [item.requestId] : [])])];
    // An ID the line's request text already gives, beside its own request (a group from several requests), isn't listed again
    // beside the last of them.
    const unsaid = ids.filter(id => !text.includes(id) && !String(item.request ?? "").includes(id));
    if (!unsaid.length) return "";
    const shown = unsaid.slice(0, 5), more = unsaid.length - shown.length;
    return ids.length === 1 ? ` Work IQ request ID for support: ${shown[0]}.`
        : ` Work IQ request IDs for support (one per call): ${shown.join(", ")}${more ? `, and ${more} more on the cards in WIRE` : ""}.`;
}
// WIRE's card sentence on how often this tool failed this way across the activity it kept ("Of the workiq-retrieve calls WIRE kept
// since Oct 2, 2.5% (3 of 122) failed this way…"), for one failure's line; absent while cards are hidden (WIRE withholds it).
export function historyOf(facts, ids) {
    const own = facts?.shown?.failures?.find(item => ids?.length && ids.every(id => item.toolCallIds?.includes(id)));
    const later = own?.insights?.find(item => item.lead === "Later in this chat");
    return [...(own?.sentences ?? []).filter(sentence => /WIRE kept/.test(sentence)),
        later?.text && `${later.lead} (same tool and operation): ${later.text}`].filter(Boolean).join(" ") || null;
}
// WIRE's card sentences on the rest of that request, led by its share of the request's calls that completed, so a line about one
// request carries every WIRE line about it.
const uncountedOf = (facts, ids) => (facts?.shown?.failures ?? []).find(item => ids?.length && ids.every(id => item.toolCallIds?.includes(id)))?.[UNCOUNTED] ?? 0;
const sameToolOf = (facts, ids) => { const own = (facts?.shown?.failures ?? []).find(item => ids?.length && ids.every(id => item.toolCallIds?.includes(id)));
    return own?.sentences?.filter(sentence => /\bin this request\b/.test(sentence) && !/WIRE kept/.test(sentence)).join(" ") || null; };
export const withCompletion = (facts, said) => { const completion = typeof facts?.shown?.completion === "string" ? facts.shown.completion.trim() : "";
    return [completion && !String(said ?? "").includes(completion) && completion, said].filter(Boolean).join(" ") || null; };
// What WIRE didn't record for a failure, said once in its line (never as null, and never again in its step): an HTTP status or a
// Work IQ request ID that none of its calls recorded, and that its message doesn't carry either.
const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
// `requestIdElsewhere`: the line names one request of several, and another of them recorded an ID.
export const unrecordedOf = (item, added = () => {}) => {
    const text = `${says(item)} ${item.kindTitle ?? ""}`;
    const status = item.returnedStatuses?.length || callWords(item).some(word => word.status !== null) ? "call HTTP status" : !/\b(HTTP|status)\s?\d{3}\b/i.test(text) && "HTTP status";
    const missing = [wordless(item) && "error message", item.httpStatus == null && status, !item.requestIdElsewhere && !item.requestId && !item.requestIds?.length && !GUID.test(text) && !/\bWork IQ request IDs? /.test(item.request ?? "") && "Work IQ request ID"].filter(Boolean);
    const said = names => names.length ? `no ${[names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" or ")} recorded` : null, bracketed = text => text ? ` (${text})` : "";
    if (missing[0] === "error message") added(bracketed(said(missing)), bracketed(said(missing.slice(1))));
    return said(missing);
};

// The shares by tool and reason above a failure list already give this group's share when the group is all of that tool's calls with that
// reason, whichever page the group is on: every page goes into one reply.
const sharesGiven = (byTool, group) => (byTool ?? []).some((item, _i, all) => item.tool === group.tool && (all.length > 1 || item.reasons?.length > 1)
    && item.reasons?.some(reason => reason.title === group.kindTitle && reason.count === (group.count ?? 1)));

// Where failures come from, or their versions, needs each failure named under its reason, not its full record. What was declared as asked
// decides, never the wording. The lines are built once, with the calls at hand, and carried on the result; without them the full record stands.
export const reasonLines = Symbol("failures listed by reason"), movedOn = Symbol("page 1's own groups, before some moved off it for room");
const BY_REASON = { wire_find_failures: ["overview", "errors"], wire_query: ["breakdown", "failures", "version"] };
// WIRE's own words for the one category that isn't a service (lib/service-categories.mjs).
const DISCOVERY = " (finds available API paths, schemas or agents; it does not run the data operation)";
// The services beside listed failures, in the order they're shown: each failure's own, or once for all when they share one. Calls of one
// failure that belong to different services keep theirs beside each call. Discovery is explained at its first mention only.
function serviceLabels(groups, serviceName) {
    const all = new Set(groups.flatMap(group => group.members.map(call => call.service ?? null)));
    const plain = id => String(serviceName(id)).replace(/\s+/g, " ").replace(/[\\`*[\]<]/g, "\\$&");
    // Two categories that read the same can't be told apart by name, so then none is named.
    if (new Set([...all].map(plain)).size < all.size) return null;
    let explained = false, shown = false;
    const full = id => { const note = id === "Discovery" && !explained; explained ||= note; return `${plain(id)}${note ? DISCOVERY : ""}`; };
    return { plain, full, of: group => {
        const own = new Set(group.members.map(call => call.service ?? null));
        if (own.size > 1 || all.size === 1 && shown) return null;
        shown = true;
        return `${all.size === 1 && groups.length > 1 ? "all failures here: " : ""}${full([...own][0])}`;
    }, mixed: group => new Set(group.members.map(call => call.service ?? null)).size > 1 };
}
export function failuresByReason(tool, input, groups, { room, byTool = [], versionOf = null, serviceName = null }) {
    const asked = Array.isArray(input?.asked) ? input.asked : [];
    if (input?.details || !asked.some(item => item !== "errors") || !asked.every(item => BY_REASON[tool].includes(item))) return null;
    // One failure has nothing to share. Calls in one group that differ in what was asked about, or in WIRE's note, need the full record.
    const byVersion = asked.includes("version"), byModel = input.groupBy === "model";
    const only = (group, read) => { const values = new Set(group.members.map(read)); return values.size === 1 ? [...values][0] : undefined; };
    const total = groups.reduce((sum, group) => sum + group.count, 0);
    if (total < 2 || groups.some(group => group.members.some(call => !call.evidenceUrl)
        || group.limits.length > 1 || byVersion && !only(group, versionOf) || byModel && !only(group, call => call.model))) return null;
    const several = read => new Set(groups.map(group => only(group, read))).size > 1;
    // A version question alone needs no request IDs or next steps; asked about the failures too, both stay.
    const withIds = !byVersion || asked.includes("failures");
    const perVersion = byVersion && several(versionOf), perModel = byModel && several(call => call.model);
    const idOf = call => call.failure?.requestId;
    // What WIRE recorded, in one line. That no request ID was recorded is said here only when none of the failures under it has one.
    const reasonOf = (group, noId = false, alone = false) => {
        const listed = tool === "wire_find_failures", given = { ...recordedOf(ownedGap(group)), ...(!listed && { [SILENT]: false }) }, note = (tool === "wire_find_failures" ? entryNoteOf(group, group.members) : null) ?? leftOutThenQuoted(given);
        const item = !group.message && group.requestId ? { ...given, recorded: given.recorded.replace(ONE_ID, "") } : given;
        const missing = unrecordedOf(noId ? item : { ...item, requestId: "said beside its card" });
        const text = `${group.message || group.summary ? codesBefore(item, says(item)) : ""}${says(item)}`, after = `${missing ? ` (${missing})` : ""}${note ? ` ${note}` : ""}`;
        // A usage answer's reasons, asked for a period, keep their words.
        return listed || alone && ownWords(group, text) ? owned(group, text, after) : [group.kindTitle, group.copilotFailure, labelled("Recorded", text) + after].filter(Boolean).join(" · ");
    };
    // Each call keeps its own day and request ID beside its card, so a failure with several calls never leaves them to be matched up.
    // Several calls carry their share unless the list above gives it; an ID the error text already gives for every call isn't repeated.
    const failureOf = (group, named, services) => {
        const mixed = services?.mixed(group);
        const cards = [...Map.groupBy(group.members, call => call.evidenceUrl)], days = new Set(group.members.map(call => call.day)).size > 1;
        const ids = new Set(group.members.map(idOf)), [id] = ids, quoted = ids.size === 1 && id && group.message?.includes(id);
        const factOf = call => [mixed && services.plain(call.service ?? null), days && (call.day ?? "start not recorded"), named && !quoted && (idOf(call) ? `Work IQ request ID ${idOf(call)}` : "no Work IQ request ID recorded")].filter(Boolean).join(", ");
        const beside = cards.map(([, calls]) => [...Map.groupBy(calls, factOf)].map(([given, own], _i, all) => {
            const fact = mixed ? `${services.full(own[0].service ?? null)}${given.slice(services.plain(own[0].service ?? null).length)}` : given;
            const several = own.length > 1 && cards.length + all.length > 2 && `${own.length} calls`;
            return fact && several ? `${fact} (${several})` : fact || several;
        }).filter(Boolean).join(" and "));
        const share = group.count === total || sharesGiven(byTool, group) ? `${group.count} calls` : `${pct(group.count, total)}%, ${group.count} of ${total} failed calls`;
        return [`**${group.tool}${group.operation ? ` ${group.operation}` : ""}${group.when ? `, ${group.when}` : ""}${group.count > 1 ? ` (${share})` : ""}**`, services?.of(group),
            perModel && only(group, call => call.model), perVersion && `Copilot at chat start: ${only(group, versionOf)}`,
            cards.map(([link], i) => `${beside[i] ? `${beside[i]} ` : ""}[Open in WIRE${cards.length > 1 ? ` ${i + 1}` : ""}](${link})`).join(beside.some(Boolean) ? "; " : " ")].filter(Boolean).join(" · ");
    };
    // Reasons with the same next step sit together, and the step (with WIRE's note, when it has one) follows the last of them.
    const stepOf = (group, shared, again) => withIds ? [kindStep(recordedOf(group), false, shared, again), group.limits[0]].filter(Boolean).join(" ") : "", sharedStep = group => stepOf(group, true);
    // One error whose calls need different steps (a timed-out change and a timed-out read) keeps the full record, never the error twice.
    // So do separate failures whose returned errors can't be told apart once merged.
    if (Map.groupBy(groups, group => plain(reasonOf(group))).values().some(own => new Set(own.map(sharedStep)).size > 1 || tool === "wire_find_failures" && own.length > 1 && unsaid(together(own.map(group => reasonOf(group)))))) return null;
    const steps = Map.groupBy(groups, sharedStep);
    const listed = (services, said = lookupsSaid()) => [...steps.values()].flatMap(all => {
        const step = stepOf(all[0], all.length > 1, said(recordedOf(all[0])));
        const reasons = [...Map.groupBy(all, group => plain(reasonOf(group))).values()], others = reasons.length - 1;
        const label = !others ? "What you can do" : `What you can do about this and the ${others === 1 ? "error" : `${others} errors`} above`;
        return reasons.map((own, i) => {
            const named = withIds && own.some(group => group.members.some(idOf)), reason = together(own.map(group => reasonOf(group, withIds && !named, own.length === 1)));
            return [...(own.length === 1 ? [`- ${failureOf(own[0], named, services)} · ${reason}`] : [`- ${reason}`, ...own.map(group => `  - ${failureOf(group, named, services)}`)]),
                i === others && step && `  - ${label}: ${step}`].filter(Boolean).join("\n");
        });
    });
    // More than one result's worth stays with the pages the full record already has.
    const lines = listed(), fits = given => Buffer.byteLength(JSON.stringify(given)) <= room;
    if (!fits(lines) || !serviceName) return fits(lines) ? lines : null;
    // The services are named for every failure or for none, and the lines without them stay at hand for a result that wouldn't fit.
    const services = serviceLabels(groups, serviceName), named = services && listed(services);
    return named && fits(named) ? Object.assign(named, { without: lines }) : lines;
}

// Compact pages send only the finished lines, not a duplicate of each group's data.
export function overviewSizes({ groups, otherGroups = [] }, failed) {
    const answer = failureAnswer({ groups, otherGroups, totals: { failed } }, null, [], true, true);
    return { full: Buffer.byteLength(JSON.stringify(answer.parts.map(({ line }) => ({ line })))),
        brief: new Map(otherGroups.map((group, i) => [group, Buffer.byteLength(JSON.stringify(answer.otherParts[i])) + 1])) };
}

export function callTiming({ started, ended }) {
    if (!started && !ended) return "start and end not recorded";
    return `${started ? `started ${started}` : "start not recorded"}${ended ? `, ended ${ended}` : ""}`;
}
export function callTimings(calls) {
    return [...Map.groupBy(calls, callTiming)].map(([time, group]) => group.length === 1 ? time
        : !group[0].started && !group[0].ended ? `${time} for ${group.length} calls`
        : `${time} (${group.length} calls at the same displayed second; this time alone can't distinguish them)`);
}

// One request carries repeat risk and support IDs; period groups also get a next step.
// `sizing`: any line may come to open a page, so each is measured with the full lookup sentence.
function failureAnswer(result, reading, suggestions, overview = false, sizing = false) {
    // A call with no message text says why when WIRE kept it back, next to WIRE's note.
    const noted = (phrase, limit, note) => [note ?? notKeptNote(phrase), limit].filter(Boolean).join(" ") || null;
    // One request's failures take WIRE's summary of the call and its Work IQ request ID from the call they came from.
    const callOf = entry => (result.calls ?? []).find(call => call?.failure && entry.toolCallIds?.includes(call.toolCallId))?.failure ?? null;
    // Every failure group in full, each with what was asked when WIRE gave it: the largest first, then the rest in order.
    // Each group's share of the period's failed calls, in its own line, so it travels with the group however the reply is written.
    const failedAll = result.totals?.failed ?? 0, groupsAll = result.pages?.groups ?? (result.groups?.length ?? 0) + (result.otherGroups?.length ?? 0);
    const shareOf = (count, group) => !sharesGiven(result.failedByTool ?? result[ALL_PAGES]?.byTool, group) && failedAll > 1 && groupsAll > 1 && count ? `${pct(count, failedAll)}% (${count} of ${failedAll}) of failures` : null;
    const failures = (result.groups ?? []).map(group => ({ head: `${group.tool}${group.operation ? ` ${group.operation}` : ""}${group.when ? `, ${group.when}` : ""}${group.count > 1 ? ` (${group.count} calls)` : ""}`, share: shareOf(group.count ?? 1, group),
        recorded: group.message ?? group.summary ?? group.recorded ?? null, codes: group.codes ?? [], httpStatus: group.httpStatus ?? null, returnedStatuses: group.returnedStatuses ?? [], kindTitle: group.kindTitle ?? null, copilotFailure: group.copilotFailure ?? null, message: group.message, [WORDS]: group[WORDS], [MORE]: group[MORE], [SILENT]: group[SILENT], [ADVICE]: group[ADVICE], meaning: noted(!group.message && group.noMessage, group.limit, result.reportFindings ? null : group[entryNote]), kind: group.kind ?? null, requestId: group.requestId ?? null, requestIds: group.requestIds ?? null, link: group.evidenceUrl ?? null,
        count: group.count ?? 1, timing: group.timing, inRequest: group.inRequest ?? null, history: group.history ?? null, modelSplit: group.modelSplit ?? null,
        request: group.requestAgain ?? group.request ?? result.interactions?.find(entry => group.evidenceUrl && entry.evidenceUrl === group.evidenceUrl)?.request ?? (group.models?.length ? `model ${group.models.join(", ")}` : null) }))
        .concat((result.failureFacts?.failures ?? []).map((entry, index) => {
            const call = callOf(entry), noMessage = entry.message ? null : missingText(entry.messageStatus ?? call?.messageStatus);
            // Every matching call counts: the head says how many and when, from the calls themselves.
            const own = (result.calls ?? []).filter(item => entry.toolCallIds?.includes(item.toolCallId));
            const times = callTimings(own.sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? ""))));
            const count = entry.toolCallIds?.length ?? own.length;
            const showTotal = count > 1 && (times.length !== 1 || own.length !== count);
            const copilot = own.map(item => item.copilotFacts?.plain?.copilotFailure ?? null);
            // One call's entries are said beside it; a group's entries would mix calls, so they stay on each card.
            const single = result.failureFacts.failures.length === 1;
            const entries = own.length === 1 && count === 1 ? returnedEntries(own[0], single) : null;
            const separate = single && Boolean(entries);
            const callText = entries?.messageKept && noMessage ? denial(noMessage.replace(/the error text/, "the call's own error text"), own) : noMessage && own.length === count ? denial(noMessage, own) : noMessage;
            const head = entry.failureBasis === "returned-entry" && result.finding ? [result.finding, ...times.map(sentenceCase)].join(" ")
                : `${entry.tool}${entry.operation ? ` ${entry.operation}` : ""}${times.length ? `, ${times.join(", ")}` : ""}${showTotal ? ` (${count} calls)` : ""}`;
            const recorded = separate ? entry.message ?? call?.message ?? noMessage
                : entry.message ?? (call?.summary && own.length === count ? summaryOf(call.summary, own) : call?.summary) ?? recordedOf({ ...entry, httpStatus: entry.status ?? null, noMessage }).recorded;
            // WIRE's own name for the failure, when its calls share one. A finding about a returned entry already gives it.
            const kinds = new Set(own.map(item => item.failureTitle ?? null)), kindTitle = own.length === count && kinds.size === 1 && !(entry.failureBasis === "returned-entry" && result.finding) ? [...kinds][0] : null;
            const sameTool = sameToolOf(result.failureFacts, entry.toolCallIds);
            // A call the result doesn't carry can't be judged, so the group's advice stays careful.
            return { head, kindTitle, failureBasis: entry.failureBasis, separate, recorded, message: entry.message ?? (separate ? call?.message : null), ...groupWords(own),
                [ADVICE]: groupAdvice(own, own.length === count), mcpError: entry.mcpError ?? call?.mcpError, limit: entry.limit,
                codes: entry.codes ?? (separate ? call?.codes : null) ?? [], httpStatus: entry.status ?? null, returnedStatuses: call?.returnedStatuses ?? [], meaning: noted(callText, entry.limit), copilotFailure: copilot[0] && copilot.every(text => text === copilot[0]) ? copilot[0] : null,
                entries: entries?.text ?? null,
                kind: entry.kind ?? null, requestId: entry.requestId ?? call?.requestId ?? null, requestIds: [...new Set(own.map(item => item.failure?.requestId).filter(Boolean))], link: result.evidenceUrl ?? null, request: index ? null : result.request ?? null,
                // How the whole request went is said with its first failure. The others keep what's said about their own tool.
                count, inRequest: index ? sameTool : withCompletion(result.failureFacts, sameTool), ...(index && { [SAID_FIRST]: withCompletion(result.failureFacts, sameTool) }), history: historyOf(result.failureFacts, entry.toolCallIds), [UNCOUNTED]: uncountedOf(result.failureFacts, entry.toolCallIds) };
        }));
    // Said once, with the first failure, so it's there however many follow.
    if (failures.length && result[ENDING]) failures[0].ending = result[ENDING];
    const rest = result.otherGroups ?? [];
    if (!failures.length && !rest.length) return null;
    // Groups past the first few (WIRE's otherGroups) get the same complete line, then one link to all of them in WIRE: never a count
    // of groups "not shown". A busy period's groups come in pages; a later page is more lines for the same answer.
    const more = rest.length, paged = result.pages ?? null, later = (paged?.page ?? 1) > 1;
    const all = paged?.groups ?? (result.groups?.length ?? 0) + rest.length;
    const compact = overview && all > 7;
    const brief = (group, again) => lineOf({ message: group.message ?? (group.messageRecorded ? group.recorded : null), [WORDS]: group[WORDS], [MORE]: group[MORE], [SILENT]: group[SILENT], [ADVICE]: group[ADVICE], head: `${group.tool}${group.operation ? ` ${group.operation}` : ""}${group.when ? `, ${group.when}` : ""}${group.count > 1 ? ` (${group.count} calls)` : ""}`,
        recorded: group.recorded ?? group.message ?? group.summary ?? null, codes: group.codes ?? [], httpStatus: group.httpStatus ?? null, returnedStatuses: group.returnedStatuses ?? [], kindTitle: group.kindTitle ?? null, copilotFailure: group.copilotFailure ?? null,
        kind: group.kind ?? null, requestId: group.requestId ?? null, requestIds: group.requestIds ?? null, requestIdElsewhere: group.requestIdElsewhere, link: group.evidenceUrl ?? null, count: group.count ?? 1, timing: group.timing, modelSplit: group.modelSplit ?? null,
        request: group.requestAgain ?? group.request ?? (group.models?.length ? `model ${group.models.join(", ")}` : null), share: shareOf(group.count ?? 1, group),
        meaning: result.reportFindings ? null : group[entryNote], inRequest: group.inRequest, history: group.history }, again);
    // One line per failure that holds everything about it (what happened, the error and what wasn't recorded, what was asked and by whom,
    // when it was asked and then the call's recorded boundaries,
    // the model and chat, WIRE's count of failures like it, the step, the link), so an answer that copies the line keeps all of it.
    const lineOf = (given, again, added) => {
        const item = idsOnce(given);
        const source = item.separate ? { codes: item.codes, httpStatus: item.httpStatus } : item;
        const mcp = item.separate && item.mcpError && !item.recorded?.includes(`MCP error ${item.mcpError}`) ? `MCP error ${item.mcpError}, ` : "";
        const words = says(item), recorded = `${mcp}${codesBefore(source, words, { quoted: Boolean(saidOf(item)), added })}${words}`;
        if (compact) {
            const missing = unrecordedOf(item);
            return "- " + [`**${item.head}**`, item.share?.replace(/ of failures$/, ""), owned(item, recorded, missing ? ` (${missing})` : ""), item.entries, /^\d+: /.test(item.request) ? `Request ${item.request}` : item.request, item.timing,
                item.modelSplit, item.meaning, item.inRequest, item.history, briefStep(item, again) + supportIds(item) + (item.link ? ` [Open in WIRE](${item.link})` : "")]
                .filter(Boolean).join(" · ");
        }
        // What failed, its status and recorded reason (with each returned entry's own status) and its link lead; the step, the request with its two times side by side (asked,
        // then started and ended) and the group's share follow on their own lines.
        const note = item.separate && !saidOf(item) ? item.limit : item.meaning;
        const contextWith = inRequest => { const given = [note && `WIRE's note: ${note}`, inRequest, item.history && `WIRE's history: ${item.history}`].filter(Boolean).join(" · "); return given ? `\n  - ${given}` : ""; };
        const context = contextWith(item.inRequest);
        if (item[SAID_FIRST]) added?.(context, contextWith(item[SAID_FIRST]));
        const asked = [item.request && `Request: ${item.request}`, item.timing, item.modelSplit && `Each failure and its model: ${item.modelSplit}`].filter(Boolean);
        const missing = unrecordedOf(item, added);
        return [`- **${item.head}** · ${owned(item, recorded, missing ? ` (${missing})` : "", item.separate ? "Call" : "Recorded", added)}`
            + `${item.entries ? ` · ${item.entries}` : ""}${item.link ? ` [Open in WIRE](${item.link})` : ""}`,
        result.failureFacts ? `  - ${repeatRiskAndIds(item)}` : `  - What you can do: ${stepFor(item, again)}`,
        item.ending && `  - ${item.ending}`,
        `${asked.length ? `  - ${asked.join(" · ")}` : ""}${asked.length ? context : context.slice(1)}`,
        item.share && `  - ${item.share}`].filter(Boolean).join("\n");
    };
    // One request can hold more failures than a result has room for. The rest are counted, never dropped without a word, and any that
    // could repeat something still say so.
    const inOrder = (items, write, said = lookupsSaid()) => items.map(item => write(item, !sizing && said(item)));
    // Saying when a later call finished, whose name a kind is, that no error message was recorded or how sure a count is never leaves a
    // failure out: each line's room is what it takes without them.
    const room = [], measured = (item, again) => {
        let uncounted = item[UNCOUNTED] ?? 0;
        const line = lineOf(item, again, (text, instead = "") => { uncounted += Buffer.byteLength(text) - Buffer.byteLength(instead); });
        room.push(Buffer.byteLength(line) - uncounted);
        return line;
    };
    const lines = inOrder(failures, measured), others = inOrder(rest, brief), unlisted = [];
    if (result.failureFacts) while (lines.length > 4 && room.slice(0, lines.length).reduce((sum, bytes) => sum + bytes, 0) > ONE_REQUEST_ROOM) { lines.pop(); unlisted.unshift(failures[lines.length]); }
    if (unlisted.length) {
        const calls = unlisted.reduce((sum, item) => sum + item.count, 0), more = `${unlisted.length} more reason${unlisted.length === 1 ? "" : "s"}`;
        lines.push([`- **${more} (${calls} failed call${calls === 1 ? "" : "s"}) in this request aren't listed here.** [Open in WIRE](${result.evidenceUrl})`,
            unlisted.some(item => item[ADVICE].repeat === "check") && `  - ${MAY_HAVE_ACTED}`].filter(Boolean).join("\n"));
    }
    const block = (later ? [`**More failure groups (part ${paged.page} of ${paged.of}):**`, ...others, ""] : [reading ? `${reading}` : "<how you read the question>", "",
        ...lines, "",
        ...(more ? ["**The other failure groups:**", ...others, ""] : [])])
        .concat(more && !paged?.next ? [allFailedLink(result.wireUrl, `All ${all} failure groups`), ""] : [],
            !later && suggestions.length ? ["**You could ask next:**", ...suggestions.map(prompt => `- "${prompt}"`)] : []).join("\n").trim();
    const snippet = text => text.length <= 40 ? text : text.slice(0, 40).replace(/\s+\S*$/, "");
    // What was asked is a prompt excerpt an answer (a report, say) may leave out on purpose: never a part the summary adds back.
    // Only the service's own words have to stay: WIRE's summary can be said another way.
    const kept = failures.slice(0, 2).map(item => wordsText(item)[0]), recorded = kept.filter(Boolean);
    // Up to a mark: the finished line keeps nothing of the words after it.
    const changed = new Map(recorded.map(text => [snippet(plain(text)), snippet(beforeMark(text))]));
    const mustContain = failures.slice(0, 2).flatMap((item, index) => [kept[index] ? snippet(plain(kept[index])) : null, item.link,
        /Tool calls completed in this request: \d+(?:\.\d+)?% \(\d+ of \d+\)/.exec(item.inRequest ?? "")?.[0]]).filter(Boolean);
    // The agent writes the answer from these parts (a finished answer in a tool result gets summarized, not posted); the block
    // itself stays with the completion check, which carries whatever the reply left out.
    const parts = failures.slice(0, lines.length - (unlisted.length ? 1 : 0)).map((item, index) => ({ line: lines[index], head: item.head, ...(item.request && { request: item.request }), recorded: item.recorded ?? "no message recorded", message: item.message, [WORDS]: item[WORDS], [SILENT]: item[SILENT], [RECORDED]: { codes: item.codes, httpStatus: item.httpStatus, requestId: item.requestId, requestIds: item.requestIds }, ...(item.kindTitle && { kindTitle: item.kindTitle }),
        ...(!result.failureFacts && { nextStep: stepFor(item) }), ...(item.meaning && { note: item.meaning }), ...(item.link && { link: item.link }) }));
    if (unlisted.length) parts.push({ line: lines.at(-1) });
    return { answerBlock: block, parts, ...(more && { otherParts: others, more: { link: result.wireUrl, groups: all } }), ...(paged && { pages: paged }), pagedOverview: compact, mustContain: [...new Set(mustContain)].map(text => changed.get(text) ?? text) };
}

// Why a count's failed calls failed, one line per group, ready to paste: what WIRE recorded word for word, the next step and the
// evidence link, then one link to all of them in WIRE. An answer that reports failures never gives only their number.
function failureLines(failures) {
    // These answer a question about usage over a period, whose reasons keep their words.
    const all = [...(failures?.groups ?? []).map(group => recordedOf(ownedGap(group))), ...(failures?.otherGroups ?? [])].map(group => ({ ...group, [SILENT]: false }));
    if (!all.length) return null;
    if (failures[reasonLines]) return [...failures[reasonLines], ...(failures.wireUrl ? ["", allFailedLink(failures.wireUrl)] : [])].join("\n");
    const said = lookupsSaid(), line = given => {
        const group = idsOnce(given), note = leftOutThenQuoted(group);
        return `- **${group.tool}${group.operation ? ` ${group.operation}` : ""}${group.when ? `, ${group.when}` : ""}${group.count > 1 ? ` (${group.count} calls)` : ""}${!group.request && group.models?.length ? `, model ${group.models.join(", ")}` : ""}:** `
            + `${group.kindTitle ? `${group.kindTitle}. ` : ""}${group.copilotFailure ? `${group.copilotFailure}. ` : ""}${codesBefore(group, says(group))}${says(group)}${unrecordedOf(group) ? ` (${unrecordedOf(group)})` : ""}${note ? ` ${note}` : ""}${group.modelSplit ? ` Each failure and its model: ${group.modelSplit}.` : ""} ${stepFor(group, said(group))}${group.evidenceUrl ? ` [Open in WIRE](${group.evidenceUrl})` : ""}`
            + ((group.requestAgain ?? group.request) ? ` · Request: ${group.requestAgain ?? group.request}` : "")
            + (group.timing ? ` · ${group.timing}` : "");
    };
    return [...all.map(line), ...(failures.moreGroups ? [`- ${failures.moreGroups} smaller failure group${failures.moreGroups === 1 ? "" : "s"}, with ${failures.moreGroups === 1 ? "its" : "their"} recorded errors: ${allFailedLink(failures.wireUrl)}${failures.moreMayAct ? ` · ${REPEAT.check}` : ""}`] : []),
        ...(failures.wireUrl && !failures.moreGroups ? [allFailedLink(failures.wireUrl)] : [])].join("\n");
}

// The prompts an answer ends with, ready to paste. Its heading says what they are, so the agent writes no lead-in of its own
// that could promise more than the prompts do; another reading of the user's words says which reading it asks for.
const NEXT_HEADING = "**You could ask WIRE next:**";
function nextBlock(reading, suggestions) {
    const other = (reading?.alternatives ?? []).filter(item => item && typeof item === "object" && item.prompt);
    const lines = [...other.map(item => `- "${item.prompt}" (other reading: ${item.reading})`),
        ...suggestions.filter(prompt => !other.some(item => item.prompt === prompt)).map(prompt => `- "${prompt}"`)];
    return lines.length ? [NEXT_HEADING, ...lines].join("\n") : null;
}

function coverageAnswer(result) {
    const { calls, groups, incomplete } = result.sourceCoverage;
    const scope = `${chartRange(result)}, ${timeZoneName(result.period.timeZone)}`;
    const base = { ...result, responseType: "value", reply: REPLY_FIRST, wireLink: `[Open ${range(result.period)} in WIRE](${result.wireUrl})` };
    if (!calls) {
        const finding = incomplete ? `WIRE can't confirm source coverage for ${scope}. It couldn't match the full call list to the recorded total.`
            : `WIRE found no visible Work IQ calls for ${scope}.`;
        return { ...base, finding, answerBlock: finding };
    }
    const matched = groups.filter(group => group.included).reduce((n, group) => n + group.calls, 0);
    const share = n => `${pct(n, calls)}% (${n} of ${calls})`;
    const finding = `WIRE can match ${share(matched)} of the ${result.hidden ? "visible " : ""}Work IQ calls it recorded to the compared histories, ${scope}.`;
    const rows = groups.map(group => ({ k: group.label, n: group.calls }));
    const answerBlock = [finding, result.hidden && "Some activity is hidden. Only visible calls are counted.",
        groups.map(group => `- ${group.label}: ${share(group.calls)}${group.included ? "" : group.label === "Unknown history" ? " could not be assigned" : " outside the compared histories"}`).join("\n")].filter(Boolean).join("\n\n");
    return { ...base, finding, answerBlock, chartRequired: true, chart: PASTE,
        chartBlock: block({ rows, category: "History", measure: "Work IQ tool calls", order: rows.map(row => row.k), horizontal: true, stacked: false,
            title: `${share(matched)} of ${result.hidden ? "visible" : "recorded"} calls match the compared histories`, subtitle: `Work IQ tool calls by history, ${scope}` }) };
}

function incidentAnswer(result, item, input = {}) {
    const operation = [item.tool, item.operation].filter(Boolean).join(" ");
    const said = saidOf(item), text = said ?? (item.entries ? null : item.summary) ?? item.noMessage ?? missingText(item.messageStatus), { quote, gaps } = item.entries ? { gaps: [] } : entriesOf(item);
    // Without a list of the entries below, their errors come here, in place of a pointer to them.
    const added = [...(saidOf(item) || /WIRE (?:left|didn)/.test(text) ? [] : leftOutOf(item)), quote, ...gaps].filter(Boolean);
    const recorded = added.length ? [(quote ? beforeMark(text) : text).trim().replace(/\.$/, ""), ...added].filter(Boolean).join("; ") : text;
    const fromEntry = item.failureBasis === "returned-entry";
    const status = [item.httpStatus && `HTTP ${item.httpStatus}`, item.mcpError && `MCP error ${item.mcpError}`,
        ...(item.codes ?? []).filter(code => code && code !== "failure" && (said || !factsIn(text).own.has(String(code)))).map(code => `code ${code}`)].filter(Boolean).join(", ");
    const failed = `${operation} failed${status ? ` (${status})` : ""}`, named = !fromEntry && item.kindTitle ? labelOf(item.kindTitle) : null;
    const headline = fromEntry ? entryFinding(failed, item.kindTitle) : `${[failed, named].filter(Boolean).join("; ")}.`, finding = fromEntry || !status ? headline : `${failed}.`;
    const limit = fromEntry ? entryLimit(item) : item.limit;
    const when = item.timing ?? item.when ?? `Time not recorded for ${chartRange(result)}`;
    const entries = item.entries ? "Call: " : codesBefore({ returnedStatuses: item.returnedStatuses?.filter(code => code !== item.httpStatus) }, text, { quoted: Boolean(said) });
    const missing = unrecordedOf({ ...item, recorded, message: item.message });
    const note = !added.length && !saidOf(item) && /^Recorded /.test(recorded) && notKeptNote(item.noMessage ?? missingText(item.messageStatus));
    const reason = sentenceCase(entries + recorded) + (missing ? ` (${missing})` : "") + (note ? ` ${note}` : "");
    const later = result.afterFailedCalls;
    const action = kindStep(item);
    const request = [item.request, item.evidenceUrl && `[Open in WIRE](${item.evidenceUrl})`].filter(Boolean).join(" · ");
    // Asked whether it was tried again, that answer leads; the failure it follows comes next, with its reason.
    const lead = item.later ? [`**${item.later}**`, `This counts later calls to the same tool and operation in this chat, ${chartRange(result)}${later.readThrough ? ` and after it through ${label(later.readThrough)}` : ""}`
        + `${later.completed ? "; a completed repeat doesn't show it returned the requested item" : ""}.`].join(" ") : null;
    const answerBlock = [
        lead,
        lead ? `**What failed:** ${operation}${status || named ? ` (${[status, named].filter(Boolean).join("; ")})` : ""}, ${when}, ${timeZoneName(result.period.timeZone)}: ${reason}` : `**${headline}** ${sentenceCase(when)}, ${timeZoneName(result.period.timeZone)}\n\n${reason}`,
        item.entries, item.kind === "delivery" && DELIVERY_LIMIT, item.inRequest, item.history, result[ENDING], item.copilotFailure, result.copilotNotes,
        `**Next step:** ${action}${limit ? ` ${limit}` : ""}`,
        supportIds({ ...item, recorded }).trim(),
        request && `**Request:** ${request}`,
        // Asked for the period's failures, a list of one keeps the period's rate, after the failure it explains.
        !later && input.failureScope === "period" && result.totals?.calls > 1 && `It was the only failed call: ${pct(1, result.totals.calls)}% (1 of ${result.totals.calls} ${result.filters?.tool ? `${result.filters.tool} calls` : "Work IQ tool calls"}) failed, ${chartRange(result)}, ${timeZoneName(result.period.timeZone)}.`,
        result.hidden && "Some activity is hidden. This covers visible calls only.",
    ].filter(Boolean).join("\n\n");
    return { responseType: "value", incidentAnswer: true, answerBlock, finding: item.later ? `${failed} (${when})${named && !status ? `; ${named}` : ""}. ${item.later}` : finding, reply: REPLY_FIRST,
        period: result.period, wireView: result.wireView, hidden: result.hidden, unreadChats: result.unreadChats };
}

// Only the one-call answer needs the card's returned entries, not a list, field lookup or report.
export function singleFailureGroup(input, result) {
    return input?.failureScope === "one" && result.totals?.failed === 1 && !result.pages && !result.lastSevenDays && !result.asked
        && !input?.valueAsked && !input?.reportAsked && !input?.overviewAsked && !input?.unkeptAsked && !input?.details
        && result.groups?.length === 1 && result.groups[0].evidenceUrl ? result.groups[0] : null;
}

// WIRE's sentence on chats not fully read, with the lookup it counts named in it, so beside a history count it can't be read as covering that.
const UNREAD = /^([\d,]+) of the ([\d,]+) (chats?) behind these numbers (?:wasn|weren)['’]t fully read, so (?:these|their) counts may be low/;
const LOOKED_UP = { tool: name => name, tools: name => name, service: name => name, workloads: name => name, outcomes: value => value === "failure" && "Failed calls",
    promptAuthors: who => ({ user: "Your prompts", agent: "Agent prompts" })[who], endpoints: () => "One operation", sourceSessionIds: () => "One chat",
    projectIds: id => id !== null && "One project", chatStates: state => state === "active" && "Active chats", origins: key => SURFACES[key]?.replace("Copilot CLI", "CLI") };
// What a lookup counted, from the filters it read with: a tool, a service or both by name, one other filter in words, and anything else as filtered.
// While activity is hidden, only visible calls are counted. A named tool or service has shorter names too, for a sentence without room.
function lookedUp({ filters, layer, hidden }) {
    const set = Object.entries(filters ?? {}).filter(([key, value]) => !["from", "to"].includes(key) && !(key === "scope" && value === "all") && [value ?? []].flat().length);
    const names = set.map(([key, value]) => { const [only, ...more] = [value].flat(); return !more.length && LOOKED_UP[key]?.(only) || null; });
    const pair = set.every(([key]) => ["tool", "tools", "service", "workloads"].includes(key));
    if ((layer ?? "tool") !== "tool" || names.includes(null) || names.length > 1 && !pair) return [hidden ? "Visible filtered calls" : "Filtered calls"];
    if (!names.length) return [hidden ? "Visible calls" : "All tools"];
    const name = names.join(", ");
    if (!pair) return [!hidden ? name : name === "Failed calls" ? "Visible failed calls" : "Visible filtered calls"];
    const kind = names.length > 1 ? "Filtered calls" : ["tool", "tools"].includes(set[0][0]) ? "One tool" : "One service";
    return hidden ? [`Visible ${name}`, `Visible ${name.replaceAll("workiq-", "")}`, "Visible filtered calls"] : [name, name.replaceAll("workiq-", ""), kind];
}
function namedUnread(result) {
    const { period, unreadChats: note } = result;
    // Never longer than the sentence it replaces, so it can't push anything out of a full answer.
    return !period?.from || !period.to ? note : note.replace(UNREAD, (said, unread, of, chats) => lookedUp(result)
        .map(name => `${name}, ${periodLabel(period.from, period.to)}: ${unread} of ${of} ${chats} not fully read; counts may be low`)
        .find(words => Buffer.byteLength(words) <= Buffer.byteLength(said)) ?? said);
}

export function guide(tool, input, result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) return result;
    if (["wire_find_failures", "wire_query"].includes(tool) && typeof result.unreadChats === "string") result = { ...result, unreadChats: namedUnread(result) };
    const responseType = result.responseType ?? "value";
    // How a request was found by its time opens its facts, its failures' lines or its ready text, and never closes the reply.
    if (result.foundBy) {
        const { foundBy, ...rest } = result, answer = guide(tool, input, { ...rest, [byTime]: true }), { answerBlock, opening, present = "" } = answer;
        return { ...answer, [unopened]: answer, ...(answerBlock && !answer.parts ? { answerBlock: `${foundBy}\n\n${answerBlock}` }
            : { opening: [foundBy, opening].filter(Boolean).join(" "), present: `Start with \`opening\` as written. ${present}` }) };
    }
    if (result.issue) return result;
    if (result.account) return issueAnswer(input, result, answer => fitsWhole(tool, input, { ...answer, closingSentence: `${answer.finding}.` }, NOTICE_ROOM));
    if (responseType === "value" && tool === "wire_eval_patterns" && input?.incidentAsked && result.incident) return incidentAnswer(result, result.incident);
    const group = responseType === "value" && tool === "wire_find_failures" && singleFailureGroup(input, result);
    if (group) {
        // A failure list reaches the agent as parts to write from (a finished answer there gets summarized): this one's whole answer is its one part.
        const answer = incidentAnswer(result, { ...group, limit: group.limit ?? result.kinds?.[group.kind] }, input);
        return { ...answer, parts: [{ line: answer.answerBlock }], answer: "Required: post the one entry in `parts` as its `line`, written whole, as the whole answer." };
    }
    if (responseType === "value" && result.hidden?.unchecked && (result.sourceCoverage || ["wire_compare", "wire_compare_periods"].includes(tool))) return uncheckedComparison(result);
    if (responseType === "value" && result.sourceCoverage) return coverageAnswer(result);
    if (tool === "wire_get_interaction" && input?.failureAsked && result.failureFacts?.failures?.length === 1) {
        const [entry] = result.failureFacts.failures;
        const failed = (result.calls ?? []).filter(call => call.outcome === "failure");
        const call = failed.length === 1 && failed[0];
        if (call?.failureBasis === "returned-entry" && call.toolCallId && entry.toolCallIds?.length === 1 && entry.toolCallIds[0] === call.toolCallId) {
            const finding = entryFinding(`${[call.tool, call.operation].filter(Boolean).join(" ")} failed`, call.failureTitle);
            result = { ...result, finding, failureFacts: { ...result.failureFacts, failures: [{ ...entry, failureBasis: call.failureBasis, limit: entryLimit(entry) }] } };
        }
    }
    const interval = responseType === "value" && tool === "wire_get_interaction" && input?.failureOffsetAsked && failureTiming(input, result);
    if (tool === "wire_compare" && result.a && result.b) {
        // Under different filters a group's change is the filter's as much as its own: no ranking reaches the answer or its data.
        if (result.groupChange && comparedFilters(result.a, result.b).own.length) result = { ...result, groupChange: { status: "unavailable", reason: "The two sides use different filters." } };
        result = namedComparison(result);
    }
    if (interval || tool === "wire_get_interaction" && responseType === "value" && cardDetails(input ?? {})
        && !Object.keys(input).some(key => key.endsWith("Asked") && input[key] && !["elapsedAsked", "timingAsked", "textSizeAsked", "entriesAsked",
            "requestContextAsked", "completionAsked", "replyAvailabilityAsked", "resultMetadataAsked", "modelDetailsAsked", "usageDetailsAsked",
            "effortAsked", "tokensAsked", "endingAsked"].includes(key))) {
        const { interactionId, previousOf, recorded, recordedAt, timeZone, responseTiming, evidenceUrl,
            requestContext, replyAvailability, modelUsage, tokenLines, effortLines, effortCounts } = result;
        return { responseType, interactionId, previousOf, recorded, recordedAt, timeZone, evidenceUrl,
            requestContext, replyAvailability, modelUsage, tokenLines, effortLines, effortCounts,
            ...(input.endingAsked && { runEnding: result.runEnding, runLines: endingWithCalls(result) }),
            ...(input.elapsedAsked && { responseTiming, opening: elapsedLine(responseTiming) }),
            ...((input.entriesAsked || input.textSizeAsked || input.timingAsked || input.completionAsked || input.resultMetadataAsked || input.pageAsked
                || input.modelDetailsAsked || input.usageDetailsAsked) && { calls: (result.calls ?? []).map(call => ({
                tool: call.tool, started: call.started, ...(call.ended && { ended: call.ended }), outcome: call.outcome, durationMs: call.durationMs,
                ...(input.failureBoundaries && { promptOffsets: call.promptOffsets }),
                service: call.service, operation: call.operation, requestedPaths: call.requestedPaths, httpStatus: call.httpStatus,
                ...(input.completionAsked && { completion: call.completion, endedBy: call.endedBy }),
                ...(input.modelDetailsAsked && { linkedModel: call.linkedModel, effortUsed: call.effortUsed,
                    responseModel: call.responseModel, responseModelBasis: call.responseModelBasis }),
                ...(input.usageDetailsAsked && { toolTokens: call.toolTokens, toolTokenConflict: call.toolTokenConflict, requestingModelCharge: call.requestingModelCharge }),
                resultMetadata: call.resultMetadata,
                ...(input.entriesAsked && { returnedEntries: call.returnedEntries }),
                ...(input.textSizeAsked && { returnedTextBytes: call.returnedTextBytes }),
                ...(input.pageAsked && { fetchPattern: call.fetchPattern }),
                ...((input.textSizeAsked || input.entriesAsked || input.timingAsked && !interval) && { copilotFacts: call.copilotFacts }),
            })) }),
            reply: "Give all requested facts in the ordinary reply with the card link. Start with opening when present. Null means unavailable, never zero.", present: cardDetails(input),
            ...interval };
    }
    if (tool === "wire_get_interaction" && result.tokenLines && responseType === "value"
        && !Object.keys(input ?? {}).some(key => key !== "tokensAsked" && key.endsWith("Asked") && input[key])) {
        const { interactionId, previousOf, recorded, timeZone, tokenLines, evidenceUrl } = result;
        return { responseType, interactionId, previousOf, recorded, timeZone, tokenLines, evidenceUrl,
            reply: "Post tokenLines as written in your ordinary reply, with this card's recorded time and evidence link. Keep grouped tool results together. Never substitute period usage, file sizes or a count per call. Only then close with closingSentence."
                + (previousOf ? " Identify it as the preceding visible request in the indicated scope. Use only its figures." : "") };
    }
    // A later part of a busy period's failure groups only adds lines to an answer already being written: no reading, chart or prompts of its own.
    const laterPage = tool === "wire_find_failures" && (result.pages?.page ?? 1) > 1;
    const support = tool === "wire_find_failures" && input?.supportId && !input.reportAsked && !result.pages && !result.lastSevenDays
        ? [...(result.groups ?? []), ...(result.otherGroups ?? [])].filter(asksForId) : [];
    const extra = responseType !== "value" || laterPage ? {} : support.length ? { noChart: true, reading: { interpretation: `Only failures whose messages mention a request ID${scopeOf(input, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}${rolling(input, result.period, result)}.` },
        present: "Give only the requested support identifiers with the matching recorded failures and their links." } : guides[tool]?.(input ?? {}, result) ?? {};
    if (support.length) result = { ...result, groups: support, otherGroups: [], failedByTool: [] };
    // An answer of counts per period carries no breakdown or failure list, so neither is sent behind it.
    if (extra.countsOnly) { const { failures: _failures, groups: _groups, otherGroup: _other, ...counted } = result; result = counted; }
    const suggestions = (extra.suggestions ?? []).filter(Boolean);
    const structured = (tool === "wire_eval_patterns" && result.overall) || (tool === "wire_find_failures" && input?.reportAsked);
    const next = structured ? null : nextBlock(extra.reading, suggestions);
    // A question about one recorded dimension (paging, how requests ended, trims, agents, calls tried again) is charted on it, never the default.
    let asked;
    try { asked = responseType === "value" && !laterPage && !extra.noChart ? extra.chartBlock ?? askedDimension(tool, input ?? {}, result) : undefined; } catch { asked = undefined; }
    const chart = asked !== undefined ? asked : responseType === "value" && !laterPage && !extra.noChart ? charts[tool]?.(input ?? {}, result) ?? null : null;
    const say = responseType === "value" && !laterPage ? rates(result, input ?? {}) : null;
    const groups = responseType === "value" && tool === "wire_find_failures" && Array.isArray(result.groups) ? result.groups.map(recordedOf) : null;
    let chartBlock = null, shareBlock = null;
    try { chartBlock = asked !== undefined ? asked : chart && responseType === "value" ? chartBlocks[tool]?.(input ?? {}, result) ?? null : null; } catch { chartBlock = null; }
    // A token question about input and output gets that split as its chart; any other token question, tokens per day.
    if (tool === "wire_trends" && input?.tokenSplit && extra.splitBlock) chartBlock = extra.splitBlock;
    try { shareBlock = chart && asked === undefined && responseType === "value" && tool === "wire_query" && !input?.failedAsked ? donutBlock(result) : null; } catch { shareBlock = null; }
    // A counts answer that comes with no chart (one pattern, one group, one request): nothing is said about a chart at all.
    const noChart = responseType === "value" && !laterPage && !chart && ["wire_query", "wire_trends", "wire_find_failures", "wire_compare", "wire_compare_periods", "wire_eval_patterns"].includes(tool) ? NO_CHART : null;
    // Failed calls by model, ready, for a question about which model was behind them.
    const models = responseType === "value" && tool === "wire_find_failures" && result.byModel?.length > 1 && result.totals?.failed ? result.byModel : null;
    const modelBlock = models && block({ rows: models.map(m => ({ k: m.label, n: m.count })), category: "Response model", measure: "Failed Work IQ tool calls", order: models.map(m => m.label), stacked: false,
        horizontal: true, title: `${models[0].label}: ${pct(models[0].count, result.totals.failed)}% (${models[0].count} of ${result.totals.failed}) of the failed calls`,
        subtitle: `Failed Work IQ tool calls by response model${scopeOf(input ?? {}, result)}, ${range(result.period)}, ${timeZoneName(result.period.timeZone)}` });
    const modelLines = models && models.map(m => `- ${m.label}: ${pct(m.count, result.totals.failed)}% (${m.count} of ${result.totals.failed}) of the failed calls`).join("\n");
    // What happened after a problem, as shares of the interactions that had one, ready for a question about requests asked or called again.
    const askedAgainBlock = responseType === "value" && tool === "wire_eval_patterns" && !result.details && asked === undefined ? afterBlock(input ?? {}, result) : null;
    if (tool === "wire_eval_patterns" && input?.followUpAsked && !input.qualityAsked && !result.details && extra.opening && result.repeatLimit && (!input.retryAsked || !chartBlock))
        extra.opening += ` ${result.repeatLimit}`;
    // A failures answer opens with the failure rate, percentage first, never a bare count of failed calls.
    if (tool === "wire_find_failures" && say?.phrases && result.totals?.calls && Number.isFinite(result.totals.failed)) say.phrases.failed = `${pct(result.totals.failed, result.totals.calls)}% (${result.totals.failed} of ${result.totals.calls} ${unitOf(result)}) failed`;
    // Each group's share of the whole, ready to quote, when the groups are parts of it (the donut's condition).
    const total = result.totals?.calls;
    if (shareBlock && say?.phrases && total) for (const group of result.groups ?? []) if (Number.isSafeInteger(group.calls))
        say.phrases[`${group.label} share`] = `${pct(group.calls, total)}% (${group.calls} of ${total} ${total === 1 ? singular(result.countUnit ?? "Work IQ tool calls") : result.countUnit ?? "Work IQ tool calls"})`;
    // A short calendar period with almost no calls: the last 7 days are answered in full as the other reading, under a lead that
    // says which reading is which, so neither depends on the agent's own wording. The lead is the answer's whole reading line, in
    // complete sentences, so it reads the same above a list of failures or a report's own summary.
    const week = responseType === "value" && tool === "wire_find_failures" && result.lastSevenDays?.groups?.length ? result.lastSevenDays : null;
    const visible = result.hidden ? "visible " : "";
    const weekFinding = result.totals?.calls ? `${pct(result.totals.failed ?? 0, result.totals.calls)}% (${result.totals.failed ?? 0} of ${result.totals.calls} ${visible}Work IQ tool call${result.totals.calls === 1 ? "" : "s"}) failed` : !Number.isSafeInteger(result.totals?.calls) ? `WIRE couldn't count ${visible}Work IQ tool calls` : `WIRE recorded no ${visible}Work IQ tool calls${unreadLimit(result, "it")}`;
    const weekLead = week && [(extra.reading?.interpretation ?? "Failed Work IQ tool calls.").replace("Failed Work IQ tool calls", () => weekFinding),
        `${Number.isSafeInteger(result.totals?.calls) ? "With so few calls there, here" : "Here"} are the last 7 days (${range(week)}) for context: ${week.failedPhrase}.`].join("\n");
    const askedLines = tool === "wire_find_failures" && !week && !laterPage ? askedOf(input, result) : null;
    const reasons = input?.overviewAsked && !laterPage ? reasonsByCount(result.failedByTool ?? []) : [];
    const topReasons = reasons.filter(([, count]) => count === reasons[0][1]);
    // One failed call's reason is in its own line, which comes right after the count.
    const single = result.totals?.failed === 1;
    const error = groups?.length === 1 && !result.otherGroups?.length && !result.pages && (input?.errorsAsked || input?.failureScope === "one") ? groups[0] : null;
    const finding = single ? null : topReasons.length ? `By WIRE's labels, ${topReasons.map(([title]) => kindName(title)).join(" and ")}: ${pct(topReasons[0][1], result.totals.failed)}% (${topReasons[0][1]} of ${result.totals.failed}) of failures${topReasons.length > 1 ? " each" : ""}.`
        : error ? `${error.tool}: ${error.kindTitle ? labelOf(error.kindTitle) : error.recorded}.` : null;
    const opening = !week && !laterPage && tool === "wire_find_failures" && result.totals?.failed
        ? [askedLines ?? finding, !askedLines && say?.phrases?.failed && `**${say.phrases.failed}.**`, extra.reading?.interpretation,
            !askedLines && [...(groups ?? []), ...(result.otherGroups ?? []), ...(result[movedOn]?.groups ?? []), ...(result[movedOn]?.otherGroups ?? [])].some(group => group.kind === "delivery") && DELIVERY_LIMIT].filter(Boolean).join(" ") : null;
    const failed = week ? failureAnswer({ groups: week.groups.map(recordedOf), otherGroups: week.otherGroups, wireUrl: week.wireUrl }, weekLead, suggestions)
        : responseType === "value" && ((tool === "wire_find_failures" && result.totals?.failed) || (tool === "wire_get_interaction" && !extra.focused && result.failureFacts?.failures?.length))
        ? failureAnswer({ ...result, ...(groups && { groups }) }, opening, suggestions, input?.overviewAsked && !structured && !input.details) : null;
    const shown = chartBlock ? PASTE + (asked !== undefined ? "" : VARIANTS[tool]?.({ ...result, shareBlock, modelBlock, askedAgainBlock, failedAsked: Boolean(input?.failedAsked), countsAsked: Boolean(input?.countsAsked) }) ?? "") : chart;
    // A named day or range where nothing matched is answered as that range, plainly: never replaced by another period.
    const callsIn = result.totals?.calls ?? result.visibleOnly?.totals?.calls ?? (Array.isArray(result.series) ? result.series.reduce((sum, s) => sum + (s.calls ?? (s.points ?? []).reduce((n, point) => n + (point.calls ?? 0), 0)), 0) : null)
        ?? result.visibleOnly?.daily?.reduce((sum, day) => sum + (day.calls ?? 0), 0) ?? null;
    const nothingFound = callsIn === 0 && result.period?.from && result.period?.to ? emptyFinding(input ?? {}, result) : null;
    const quietPeriod = !result.unreadChats && nothingFound?.startsWith("WIRE recorded no Work IQ activity");
    const emptyBlock = responseType === "value" && !laterPage && ["wire_query", "wire_trends", "wire_find_failures"].includes(tool) && callsIn === 0 && !result.asked
        && !result.lastSevenDays?.calls && result.period?.from && result.period?.to
        // The finding leads, with its selection and dates; the reading line follows it.
        ? [quietPeriod ? `${nothingFound.slice(0, -1)}, so there's nothing to count${tool === "wire_find_failures" ? " or explain" : ""} for it.` : nothingFound, extra.reading?.interpretation, next].filter(Boolean).join("\n\n") : null;
    const chartRequired = Boolean(shown) && !CHART_OPTIONAL.has(tool);
    const change = ["wire_compare", "wire_compare_periods"].includes(tool) && say?.phrases?.change && `${say.phrases.shortChange ?? say.phrases.change}.`;
    const leadChange = ((tool === "wire_compare" && !extra.standout) || extra.leadWithChange) && change;
    // A breakdown's own lines (each group's share and success rate, the worst group, why calls failed) are the answer itself: they lead the
    // ready text to post, ahead of the chart, so a model that posts the ready text as written can't leave them in the data behind it.
    const lined = !failed && !extra.answerBlock && (extra.groupLines || extra.seriesLines || extra.failureLines || extra.failureLead || (tool === "wire_query" && result.asked)) ? {
        // A question about one recorded dimension (fetching again, endings, trims and switches, agents) leads with that dimension's lines.
        block: [extra.reading?.interpretation, leadChange, extra.askedLine ?? extra.failureLead, tool === "wire_query" && !extra.countsOnly && say?.phrases?.overall && input?.about !== "timing" ? `Overall, ${failedFirst(input, result) ? `${failedFirst(input, result)}, and ${say.phrases.overall}` : say.phrases.overall}${extra.standout ? `; ${extra.standout}` : "."}` : extra.standout, extra.groupLines ?? extra.seriesLines, !leadChange && change,
            // A comparison of two groups of calls (authors, tools, models) measures how the calls ended, never whether answers were right.
            tool === "wire_compare" && NOT_QUALITY, tool === "wire_query" && extra.countsOnly && input?.countsAsked && say?.phrases?.overall && `Overall, ${say.phrases.overall}.`,
            extra.failureLines && `**Why calls failed:**\n${extra.failureLines}`].filter(Boolean).join("\n\n"),
        must: [...String(extra.groupLines ?? extra.seriesLines ?? "").matchAll(/\d+(?:\.\d+)?% \(\d+ of \d+\) succeeded|\d+(?:\.\d+)?% \(\d+ of \d+ [^)]*\) failed/g)].map(match => match[0]).slice(0, 8) } : null;
    const updateAnswer = tool === "wire_update" && !result.question && typeof result.answer === "string";
    const scopedDeck = tool === "wire_query" && input?.scopedDeck && responseType === "value";
    const handsOver = Boolean(scopedDeck || updateAnswer || extra.focused || chartBlock || extra.listBlock || extra.answerBlock || failed?.answerBlock || lined || emptyBlock);
    // Where failed calls came from: each tool's share of them and its reasons as shares of the same total. Each figure is given once: a reason's
    // share is in the first line when that leads with it, else beside its one tool, or added up across tools when it has several. A code is
    // given here only when the line of a failure whose calls recorded it doesn't, or as the part of a reason's calls that recorded it.
    const byTool = result.failedByTool ?? [], allBad = byTool.reduce((sum, item) => sum + item.count, 0);
    // A tool used in this scope that never failed is an empty row, said as such, never left out.
    const unfailed = item => `${item.tool} 0% (0 of ${allBad}): none of its ${item.calls} call${item.calls === 1 ? "" : "s"} failed`;
    const codesIn = (count, codes, coded) => `${codes.join(", ")}${coded ? ` on ${pct(coded, count)}% (${coded} of ${count}) of these calls` : ""}`;
    const shareOf = (count, codes = [], coded = null) => `${pct(count, allBad)}% (${count}${codes.length ? `; ${codesIn(count, codes, coded)}` : ""})`;
    const every = result[ALL_PAGES]?.groups ?? [...(result.groups ?? []), ...(result.otherGroups ?? [])];
    const missing = (tool, title, code) => { const same = every.filter(group => group.tool === tool), titled = same.filter(group => group.kindTitle === title), own = titled.length ? titled : same, from = own.filter(group => group[REASON_CODES]?.includes(code));
        const lacks = group => { const given = givenIn(group); return eachCode(code).filter(one => !given.has(one)); };
        return from.length ? from.flatMap(lacks) : own.some(group => !lacks(group).length) ? [] : eachCode(code); };
    // With one failure, whose code it is, when its line has only the call's own.
    const whose = one => { const word = every.flatMap(callWords).find(word => word.owner !== "call" && [word.code, `HTTP ${word.status}`].includes(one));
        return `${word ? `${OWNERS[word.owner]}'s ` : every[0]?.[ADVICE]?.entry ? "a returned entry's " : ""}${/^(?:HTTP|MCP error) /.test(one) ? "" : "code "}${one}`; };
    const onlyCodes = ({ tool: name, reasons = [] }) => !single ? [] : reasons.flatMap(({ title, codes = [] }) => codes.flatMap(code => missing(name, title, code))).map(whose);
    const toolsWith = title => byTool.filter(item => item.reasons?.some(reason => reason.title === title)).length;
    const led = new Set(finding && !askedLines ? topReasons.map(([title]) => title) : []), shared = reasonsByCount(byTool).filter(([title]) => toolsWith(title) > 1 && !led.has(title));
    const reasonsOf = ({ tool: name, count, reasons = [] }) => single || !reasons.length ? "" : `: ${reasons.map(({ title, count: own, codes = [], codedCalls }) => {
        const left = codes.filter(code => codedCalls || missing(name, title, code).length), said = own === count || led.has(title) && toolsWith(title) === 1;
        return `${own === count && own > 1 ? "all " : ""}${kindName(title)}${said ? left.length ? ` (${codesIn(own, left, codedCalls)})` : "" : ` ${shareOf(own, left, codedCalls)}`}`;
    }).join(", ")}`;
    const whereLine = !failed || week ? null : byTool.some(item => item.reasons?.length) && (byTool.length > 1 || byTool[0].reasons.length > 1)
        ? [`**Where they failed** (shares of the ${allBad} failed Work IQ tool calls${input.overviewAsked ? ", not each tool's failure rate" : ""}${single ? "" : ", by WIRE's own labels"}):`,
            ...(shared.length ? [`- Main reasons: ${shared.map(([title, count]) => `${kindName(title)} ${shareOf(count)}`).join(", ")}`, "By tool:"] : []),
            ...byTool.map(item => item.count ? `- ${item.tool} ${shareOf(item.count, onlyCodes(item))}${reasonsOf(item)}` : `- ${unfailed(item)}`)].join("\n")
        : byTool.length > 1 ? `By tool: ${byTool.map(item => item.count ? `${item.tool} ${pct(item.count, allBad)}% (${item.count} of ${allBad} failed Work IQ tool calls)` : unfailed(item)).join("; ")}.` : null;
    // A ready answer that already opens with the reading line: the agent writes that line once, never one of its own before it.
    // The WIRE view's link, ready, named by the dates it opens (read from the link itself), so no label says another period.
    const dates = typeof result.wireUrl === "string" ? viewDates(result.wireUrl, input?.comparisonYears) : null;
    const wireLink = !dates ? null : tool === "wire_eval_patterns"
        ? allFailedLink(result.wireUrl, new URL(result.wireUrl).searchParams.get("result") === "failure" ? "View the underlying failed calls" : "View all calls checked")
        : `[Open ${dates} in WIRE](${result.wireUrl})`;
    const opensWithReading = Boolean(extra.reading?.interpretation) && Boolean([extra.answerBlock, emptyBlock, lined?.block].find(Boolean)?.startsWith(extra.reading.interpretation));
    const out = { ...(handsOver && { reply: REPLY_FIRST }), responseType, ...result, ...(wireLink && { wireLink }), ...(groups && { groups }), ...(extra.reading && { reading: { ...extra.reading, rule: extra.readingRule ?? (emptyBlock ? EMPTY_READING : week || result.asked ? WEEK_READING : opensWithReading ? tool === "wire_compare_periods" ? PERIODS_READING : READY_READING : READING) } }), ...(suggestions.length && { suggestions }), ...(next && { nextBlock: next }), ...(extra.present && { present: extra.present }), ...(extra.failureLines && { failureLines: extra.failureLines }), ...(extra.seriesLines && { seriesLines: extra.seriesLines }), ...(extra.groupLines && { groupLines: extra.groupLines }), ...(extra.timeLines && { timeLines: extra.timeLines }), ...(extra.standout && { standout: extra.standout }), ...(extra.noneLine && { noneLine: extra.noneLine }), ...(extra.kindLines && { kindLines: extra.kindLines }), ...(extra.listBlock && { listBlock: extra.listBlock, listMark: extra.listMark, ...(extra.found && { found: extra.found }), ...(extra.sections && { sections: extra.sections }) }),
        ...(say && { say }), ...(shown && { chart: shown, chartRequired }), ...(noChart && !shown && { chart: noChart }), ...(lined && { answerBlock: lined.block, mustContain: lined.must }), ...(chartBlock && { chartBlock }), ...(shareBlock && { shareBlock }), ...(modelBlock && { modelBlock, modelLines }), ...(askedAgainBlock && { askedAgainBlock }),
        ...(emptyBlock && { answerBlock: emptyBlock, mustContain: [emptyBlock.split("\n\n")[1].split(",")[0]],
            answer: "Required: the reply is answerBlock as written, for that selection and period only; never figures from another period, and no chart." }),
        ...(extra.answerBlock && { answerBlock: extra.answerBlock, mustContain: extra.mustContain, answer: extra.answer, ...(extra.finding && { finding: extra.finding }) }),
        ...(extra.coverageLine && { coverageLine: extra.coverageLine, coverage: extra.coverage }), ...(extra.verdict && { verdict: extra.verdict }), ...(extra.reasoningLine && { reasoningLine: extra.reasoningLine, ...(extra.answerBlock && { finding: extra.reasoningLine }) }),
        ...(failed && { answerBlock: failed.answerBlock, parts: failed.parts, ...(opening && { opening }), ...(whereLine && { whereLine }), ...(askedLines && { askedLines }), ...(failed.more && { more: failed.more, otherParts: failed.otherParts }), ...(failed.pages && { pages: failed.pages }), mustContain: failed.mustContain, ...(week && { partsReading: weekLead }),
            answer: (laterPage ? `Required: these are more failure groups (part ${result.pages.page} of ${result.pages.of}) for the failures answer you're writing: add each entry in \`otherParts\`, its line written whole, after the lines you already have, in order. `
                : (week ? "Required when explaining failures: write the reply yourself, opening with `partsReading` as written: it is the whole reading line (how you read the period, what it had, and that the parts are the other reading, the last 7 days), so the reading isn't stated again. "
                : opening ? "Required: start with `opening` as written. " : `Required: ${result[byTime] ? "start with \`opening\` as written, then give" : "lead with"} anything the question asks that no line in \`parts\` gives (such as the request's calls, its chat, a yes or no, or what matters most), however long that is; each failure's own facts stay in its line. ${result[byTime] ? "" : "When the lines answer all of it, open with the first one. "}`) + (whereLine && !single ? "Then `whereLine` as written. " : "") + (opening || week ? "Then each" : "Write each") + " entry in `parts`, in order, as its `line` written whole, one per failure, never merged, shortened, put in your own words or re-tabulated into a table of your own: WIRE's kind of failure is never contradicted. With `otherParts`, every entry under a short heading, its line written whole, the same way. " + (whereLine && single ? `Then \`whereLine\` as written${chartBlock ? ", then `chartBlock`" : ""}. ` : ""))
                + (result.pages?.next ? `Before replying, call wire_find_failures again with the same input and page ${result.pages.next}, and so on until a result has no pages.next, and write every part's lines in this same reply. ` : "Then `more`'s link to all of them when given. Never say groups are left out or only in WIRE. ")
                + (structured ? "Put any offer before the final JSON block; nothing follows it. " : laterPage ? (result.pages?.next ? "" : "Then the first part's `nextBlock` as written. ") : "Then `nextBlock` as written. ")
                + "Add no cause of your own: the recorded error is all WIRE knows about why. No remark on what WIRE didn't compare or return (no \"WIRE didn't compare this period with an earlier one\"). No section that goes over the groups again (what each one means, a table of them) and no glossary of terms or codes: each line already says it." }),
        // An eval-case answer, which the completion check also holds to its JSON and a save offer.
        ...(failed?.pagedOverview && { pagedOverview: true }),
        ...(failed && !week && result[reasonLines] && { failuresByReason: result[reasonLines] }),
        ...(extra.opening && { opening: extra.opening }),
        ...((lined || tool === "wire_eval_patterns" && result.details) && extra.finding && { finding: extra.finding }),
        ...(lined && tool === "wire_compare_periods" && input.failureRateAsked && leadChange && { finding: leadChange }),
        ...(extra.askedLine && (input.about === "timing" || result.groupBy === "model") && { askedLine: extra.askedLine }),
        ...(extra.callLines && { callLines: extra.callLines }),
        ...(extra.failureContext && { failureContext: extra.failureContext }),
        ...(tool === "wire_eval_patterns" && responseType === "value" && !result.details && result.overall && { evalAnswer: true,
            ...(extra.finding && { finding: extra.finding, overall: result.problemLine ?? result.overall }),
            opening: extra.opening ?? `${extra.finding ?? result.overall} ${extra.reading.interpretation}` }) };
    if (structured && out.reading) out.reading.rule = "Use the opening or partsReading once as the scope. Do not add a separate preface. Use only recorded operations and services in reproduction steps. Put any offer before the final JSON.";
    if (updateAnswer) out.reply = "Post `answer` verbatim as an ordinary message now, including any commands, with no tool call. Don't run them. Only then close with `closingSentence`.";
    if (typeof out.answerBlock === "string" && extra.reading?.interpretation && !(tool === "wire_query" && result.asked)) out.answerBlock = findingFirst(out.answerBlock, extra.reading.interpretation);
    if (scopedDeck) {
        const support = out.answerBlock ?? [say?.phrases?.overall && `Overall, ${say.phrases.overall}.`, out.reading?.interpretation].filter(Boolean).join(" ");
        out.answerBlock = [DECK_SCOPE, support].filter(Boolean).join(" ");
    }
    // A question about one recorded dimension (paging, endings, agents) carries only that dimension's evidence: the other readings
    // ran to several KB beside a three-line ready answer, and the reply then summarized the data and dropped the answer's link and shares.
    if (tool === "wire_query" && input?.dimension && typeof out.answerBlock === "string") {
        const keep = input.dimension === "fetch" ? ["fetchPatterns", "fetchLines"] : ["runFacts", "runFactLines"];
        for (const key of ["copilotFacts", "fetchPatterns", "fetchLines", "runFacts", "runFactLines"]) if (!keep.includes(key)) delete out[key];
    }
    // The answer already lists these failures by reason: their full records would only invite saying them again.
    if (tool === "wire_query" && out.failures?.[reasonLines]) delete out.failures;
    return out;
}

// The recorded value the user asked for (a request ID, a code or status, the time a call failed), from every failure group, as
// the lines the answer opens with. For a request ID, the failures whose own message asks for one come first, when there are any.
function asksForId(group) {
    return /request id/i.test(String(group.message ?? group.recorded ?? group.summary ?? ""));
}
function askedOf(input, result) {
    const asked = Array.isArray(input?.valueAsked) ? input.valueAsked : [];
    if (!asked.length) return null;
    const all = [...(result.groups ?? []), ...(result.otherGroups ?? [])];
    const ids = group => [...new Set([...(group.requestIds ?? []), ...(group.requestId ? [group.requestId] : [])])];
    const what = group => [group.tool, group.kindTitle && labelOf(group.kindTitle), group.timing ?? group.when].filter(Boolean).join(", ");
    const lines = [];
    if (asked.includes("requestId")) {
        const withIds = all.filter(group => ids(group).length), named = withIds.filter(asksForId);
        const chosen = named.length ? named : withIds, count = chosen.reduce((sum, group) => sum + ids(group).length, 0);
        if (chosen.length || !result.pages) lines.push(!chosen.length ? `WIRE recorded no Work IQ request ID for these failed calls. For support, use ${SUPPORT_DETAILS}.`
            : chosen.length === 1 ? `**Work IQ request ID${count === 1 ? "" : "s"} WIRE recorded:** ${ids(chosen[0]).join(", ")} (${what(chosen[0])}).`
            : `**Work IQ request IDs WIRE recorded:**\n${chosen.map(group => `- ${what(group)}: ${ids(group).join(", ")}`).join("\n")}`);
    }
    if (asked.includes("code")) {
        const coded = all.map(group => [group, [...(group.codes ?? []).filter(code => code !== "failure").map(code => `code ${code}`), group.httpStatus && `HTTP ${group.httpStatus}`,
            ...callWords(group).filter(word => word.owner !== "call").flatMap(word => { const facts = factsOf(word, group); return facts.length ? [`${OWNERS[word.owner]} has ${facts.join(", ")}`] : []; }),
            ...(group.returnedStatuses ?? []).filter(status => status !== group.httpStatus).map(status => `a returned entry has HTTP ${status}`)].filter(Boolean)]).filter(([, codes]) => codes.length);
        if (coded.length || !result.pages) lines.push(coded.length ? `**Recorded codes:**\n${coded.map(([group, codes]) => `- ${what(group)}: ${codes.join(", ")}`).join("\n")}` : "These failed calls have no error code or HTTP status of their own.");
    }
    if (asked.includes("time")) {
        const times = all.map(group => `- ${[group.tool, group.kindTitle && labelOf(group.kindTitle)].filter(Boolean).join(", ")}: ${group.timing ?? (group.when ? `call starts: ${group.when}` : "start and end not recorded")}`).join("\n");
        if (input.failureClock) lines.unshift(`**${FAILURE_CLOCK}**\n${times}`);
        else lines.push(`**Exact failure time not recorded separately.**\n${times}`);
    }
    return lines.join("\n\n") || null;
}

export const messageStatusOf = group => group.httpStatus == null ? Number(/\bHTTP (\d{3})\b/.exec(group.message ?? "")?.[1]) || null : null;
// What a failure group's recorded error is, in words an answer or a report can quote as is: the message word for
// word, or the code with a plain note that no message was recorded, never a bare null.
function recordedOf(group) {
    const parts = [group.codes?.length && `code ${group.codes.join(", ")}`, group.mcpError && `MCP error ${group.mcpError}`, group.httpStatus && `HTTP ${group.httpStatus}`, group.signal && `signal ${group.signal}`].filter(Boolean);
    // A status found only inside the message text is labelled as read from it, never presented as WIRE's recorded httpStatus.
    const inMessage = messageStatusOf(group);
    return { ...group, recorded: group.message ?? group.summary ?? `${parts.length ? `${parts.join(", ")}; ` : ""}${group.noMessage ?? "no message recorded"}`, ...(inMessage && { statusInMessage: inMessage }) };
}

const tenth = value => Math.round(value * 10) / 10;
// One of a unit: its counted noun goes singular ("1 of 1 Work IQ tool call to Teams"), never the unit's last word, which can be a name.
const singular = unit => /\b(calls|interactions|prompts)\b/.test(unit) ? unit.replace(/\b(call|interaction|prompt)s\b/, "$1") : unit.replace(/s$/, "");
// Success rates written once, percentage first, so the answer quotes them instead of composing "13 of 19 (68.4%)".
// A count of one tool's or one service's calls says so in its unit ("of 6 workiq-ask calls"), so it never reads as all Work IQ calls.
const unitOf = result => {
    const filters = result.filters ?? {}, one = value => [].concat(value ?? []).length === 1 ? [].concat(value)[0] : null;
    const tool = one(filters.tool) ?? one(filters.tools), service = one(filters.service) ?? one(filters.workloads);
    return typeof tool === "string" ? `${tool} calls` : typeof service === "string" ? `Work IQ tool calls to ${service}` : result.countUnit ?? "Work IQ tool calls";
};
// What a zero covers. A selection that matched nothing isn't a period without activity, so the zero names the tool, service, author,
// history or failure asked about; "matching" stands for any other filter, and "visible" for the activity a hidden card leaves out.
// WIRE counts a call to several services under none of them, so a service's zero says "counted under", never "to".
const WIDE_FILTERS = new Set(["from", "to", "kind", "includeMetadata", "includeMissingService"]);
// The filters that narrow a result, each with its values.
const appliedFilters = result => new Map(Object.entries(result.filters ?? {}).map(([key, value]) => [key, value === "" ? [] : [].concat(value ?? [])])
    .filter(([key, values]) => values.length && !WIDE_FILTERS.has(key) && !(key === "scope" && values[0] === "all")));
function zeroOf(result, unit = result.layer && result.layer !== "tool" ? result.countUnit ?? "results" : "Work IQ tool calls") {
    const filters = appliedFilters(result);
    // A filter with one value it can say in words is named, and no longer counts as "matching".
    const named = (keys, words) => {
        const key = keys.find(key => filters.get(key)?.length === 1), text = key && words(filters.get(key)[0]);
        if (text) filters.delete(key);
        return text || "";
    };
    const tool = named(["tool", "tools"], name => /^\S+$/.test(name) && name), service = named(["service", "workloads"], name => ` counted under ${name}`);
    const author = named(["author", "promptAuthors"], who => ({ user: " for your own prompts", agent: " for agent-written prompts" })[who]);
    const origin = named(["origins"], key => SURFACES[key] && ` from ${key === "app" ? "the " : ""}${SURFACES[key]}`);
    const failed = named(["outcomes"], outcome => outcome === "failure" && "failed ");
    const calls = /(?:Work IQ tool )?calls\b/, scope = `${service}${author}${origin}`;
    const noun = calls.test(unit) ? unit.replace(calls, all => `${tool ? `${tool} calls` : all}${scope}`) : `${unit}${tool && ` from ${tool}`}${scope}`;
    return `no ${result.hidden || result.visibleOnly ? "visible " : ""}${filters.size ? "matching " : ""}${noun.startsWith(failed) ? "" : failed}${noun}`;
}
const unreadLimit = (result, who) => result.unreadChats ? ` in the chats ${who} has read` : "";
const readZero = result => `${zeroOf(result)}${unreadLimit(result, "WIRE")}`;
// A short window's own zero: only what limited its read limits it, not the wider period shown for context.
const inWindow = (result, { unreadChats, visible }) => ({ ...result, unreadChats, hidden: visible, visibleOnly: null });
const askedZero = result => readZero(inWindow(result, result.asked));
// The one finding for a period where nothing matched. Unread chats limit it.
function emptyFinding(input, result) {
    const { from, to } = result.period;
    const dates = from === to ? `on ${dayLabel(from, input.comparisonYears)}` : `between ${spanEnds(from, to, input.comparisonYears).join(" and ")}`;
    // Only an unfiltered count of calls speaks for the whole period.
    const whole = !appliedFilters(result).size && (!result.layer || result.layer === "tool");
    const none = whole ? zeroOf(result).replace("Work IQ tool calls", "Work IQ activity") : zeroOf(result);
    return `WIRE recorded ${none} ${dates}${unreadLimit(result, "it")}.`;
}
// A question about how many calls failed gets that share first, in its own words, before the success rate.
function failedFirst(input, result) {
    const totals = (result.visibleOnly ?? result).totals;
    if (!input?.failedAsked || !totals?.calls || !Number.isFinite(totals.failed) || outcomesExcludeSuccess(result)) return null;
    const unit = `${result.visibleOnly ? "visible " : ""}${unitOf(result)}`;
    return `${pct(totals.failed, totals.calls)}% (${totals.failed} of ${totals.calls} ${totals.calls === 1 ? singular(unit) : unit}) failed`;
}
function rates(result, { successRateAsked, failureRateAsked } = {}) {
    // A count limited to outcomes other than success has no success rate to give: "0% succeeded" would say nothing.
    if (outcomesExcludeSuccess(result)) return null;
    const unit = unitOf(result);
    const phrase = totals => {
        if (!totals?.calls || !Number.isFinite(totals.succeeded)) return null;
        const percent = totals.successPercent ?? Math.round(totals.succeeded / totals.calls * 1000) / 10;
        return `${percent}% (${totals.succeeded} of ${totals.calls} ${totals.calls === 1 ? singular(unit) : unit}) succeeded`;
    };
    const sides = [["a", result.a], ["b", result.b], ["baseline", result.baseline], ["later", result.later]]
        .filter(([, side]) => side?.totals).map(([key, side]) => [side.label ?? key, failureRateAsked
            ? failedFirst({ failedAsked: true }, side) : phrase(side.totals)]);
    const lines = [...(result.visibleOnly ? [["overall", phrase(result.visibleOnly.totals)]] : result.totals?.calls && !sides.length ? [["overall", phrase(result.totals)]] : []),
        ...sides, ...(result.visibleOnly ? [] : result.groups ?? []).map(group => [group.label, phrase(group)])].filter(([, text]) => text);
    // Every other count out of a total a result carries, ready to quote, so side sentences stay percentage first too.
    const of = (part, whole, noun, verb) => whole ? `${pct(part, whole)}% (${part} of ${whole} ${whole === 1 ? singular(noun) : noun}) ${verb}` : null;
    for (const side of [result.a, result.b].filter(Boolean)) for (const group of side.topGroups ?? []) lines.push([`${side.label ?? "side"}: ${group.label}`, phrase(group)]);
    const problems = result.measures?.problems?.overall?.[0];
    if (problems?.eligible) lines.push(["problems", of(problems.count, problems.eligible, "interactions", "had a problem")]);
    // The failed calls behind those interactions, as a rate of all calls: never a bare count beside the interactions' rate.
    if (Number.isSafeInteger(problems?.failedCalls) && problems.failedCalls > 0 && result.totals?.calls) lines.push(["failed calls", of(problems.failedCalls, result.totals.calls, "Work IQ tool calls", "failed")]);
    // The day with the most failed calls, as its share of the period's failed calls: the one day an answer names, never as a bare count.
    const failedDays = (result.measures?.problems?.daily ?? []).map(day => ({ date: day.date, failed: day.values?.[0]?.failedCalls ?? 0 })).filter(day => day.failed > 0).sort((p, q) => q.failed - p.failed);
    if (failedDays.length > 1 && problems?.failedCalls && failedDays[0].failed > failedDays[1].failed)
        lines.push(["most failed calls", `${dayLabel(failedDays[0].date)} had the most failed calls: ${of(failedDays[0].failed, problems.failedCalls, "failed Work IQ tool calls", "").trim()}`]);
    if (Array.isArray(result.groups) && result.totals?.failed && result.groups[0]?.tool) {
        // Every bar the failures chart draws gets its share, failures from later parts and Other too, so none is left without one.
        for (const group of failureBars(result)) lines.push([group.label, of(group.count, result.totals.failed, "failed Work IQ tool calls", "")?.trim()]);
    }
    // Tokens and prompt sizes: how much of the period has a count, and each share of the total, percentage first.
    const tokens = result.tokens, n = value => value.toLocaleString("en-US");
    if (tokens?.interactions) lines.push(["tokens counted", of(tokens.withTokens, tokens.interactions, "interactions", "had a token count")]);
    if (tokens?.total && Number.isSafeInteger(tokens.output)) {
        lines.push(["output", `${tokens.outputPercent}% (${n(tokens.output)} of ${n(tokens.total)} tokens) were output`]);
        lines.push(["input", `${tenth(tokens.input / tokens.total * 100)}% (${n(tokens.input)} of ${n(tokens.total)} tokens) were input`]);
    }
    if (tokens?.inputFromCachePercent != null) lines.push(["input from cache", tokens.inputParts && tokens.input ? `${tenth(tokens.inputParts.cacheRead / tokens.input * 100)}% (${tokens.inputParts.cacheRead.toLocaleString("en-US")} of ${tokens.input.toLocaleString("en-US")} input tokens) were read from cache` : `${tokens.inputFromCachePercent}% of input tokens were read from cache`]);
    // Tool groups overlap (one interaction counts under each tool it used), so they get no share of the total.
    for (const value of ["model", "author"].includes(result.usageBy) ? result.measures?.usage?.overall ?? [] : []) if (tokens?.total && Number.isSafeInteger(value.total))
        lines.push([value.label, `${tenth(value.total / tokens.total * 100)}% (${n(value.total)} of ${n(tokens.total)} tokens)`]);
    const sizes = result.promptSizes;
    if (sizes?.of) lines.push(["prompts measured", of(sizes.measured, sizes.of, "interactions", "had a measured prompt size")]);
    // Each author's median from the plugin's own count when it has one (the same as the period's halves); otherwise WIRE's.
    const authored = Object.entries(sizes?.byAuthor ?? {}).filter(([, side]) => Number.isFinite(side.medianCharacters))
        .map(([author, side]) => ({ label: author === "you" ? "Human" : "Agent", median: Math.round(side.medianCharacters), count: side.interactions }));
    for (const value of authored.length ? authored : (result.measures?.["prompt-size"]?.overall ?? []).filter(value => Number.isFinite(value.characters?.median))
        .map(value => ({ label: value.label, median: value.characters.median, count: value.measured ?? value.count })))
        lines.push([`${value.label} prompts`, `median ${n(value.median)} characters, across ${value.count} ${value.count === 1 ? "interaction" : "interactions"}`]);
    for (const [key, side] of Object.entries(sizes?.bySize ?? {})) if (side?.interactions) lines.push([`${key} prompts`, of(side.withFailedCall, side.interactions, `${key} prompts`, "had a failed call")]);
    const request = result.failureFacts?.calls;
    if (request?.total) lines.push(["this request", of(request.completed, request.total, request.total === 1 ? "Work IQ tool call" : "Work IQ tool calls", "completed")]);
    // Outcomes partition calls; the failure rate within the failed-only series isn't a rate for the day.
    for (const series of result.splitBy === "outcome" ? [] : result.series ?? []) {
        const calls = series.points?.reduce((sum, point) => sum + point.calls, 0) ?? 0, failed = series.points?.reduce((sum, point) => sum + point.failed, 0) ?? 0;
        if (calls) lines.push([series.label, `${pct(failed, calls)}% (${failed} of ${calls} ${calls === 1 ? singular(unit) : unit}) failed`]);
    }
    if (!lines.length) return null;
    const pair = result.baseline ? [result.baseline, result.later] : [result.a, result.b];
    const compared = rateComparison(...pair, failureRateAsked ? "failed" : "succeeded");
    // A period comparison can state its observed change even when the sample cannot support a verdict.
    if (compared && (result.baseline || pair.every(side => side.filters?.promptAuthors?.length) || pair.every(side => side.totals.calls >= TOO_FEW))) {
        const { first: x, second: y, points } = compared;
        const [first, second] = pair.map((side, index) => side.label ?? (side.from && side.to ? sideRange(...pair)(side) : ["side a", "side b"][index]));
        const difference = points === 0 ? `no change (${x}% in both)` : `${Math.abs(points)} percentage points ${points > 0 ? "higher" : "lower"} (${y}% against ${x}%)`;
        const measure = failureRateAsked ? "Failure rate" : "Success rate";
        const scope = comparedScope(result);
        lines.push(["change", `${measure}${scope && ` (${scope})`}, ${second} against ${first}: ${difference}`]);
        if ((successRateAsked || failureRateAsked) && result.baseline) lines.push(["shortChange", `${measure} in the later period${scope && ` (${scope})`}: ${difference}`]);
    }
    return { rule: "Required: whenever you mention a rate, in a main figure or a side sentence, use these phrases as written, copied, never retyped, percentage first, then the count in parentheses, in prose, bullets, tables and titles alike. A phrase that ends in its own verb (\"… had a problem\") is a whole clause: it starts its sentence or bullet, never wrapped in a verb of your own. Never lead a line with a count such as \"13 successful calls\" or write \"13 of 19 (68.4%)\".",
        phrases: Object.fromEntries(lines) };
}
