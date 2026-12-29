import { AsyncLocalStorage } from "node:async_hooks";

// A failed call can have no error text of its own while one of its returned entries has one. WIRE's words for the missing text are then
// false. Each place WIRE writes them for such a call gets a mark instead, with exactly the same length, spaces and punctuation, so the
// answer is grouped, sized and cut as it would have been. Once it's final, each mark becomes the entry's error or a pointer to it.
const ENTRY_ERRORS = Symbol("what a failed call's returned entries recorded");
// How WIRE's own summary of a call says it, after this opening.
const NO_CODE = "No error code was recorded. ";
const SUMMARY = ["The source sent an error message, but WIRE didn’t keep its text.", "The source sent no message either; it only marked the call as failed.", "WIRE has no error message for this call."];
// True of the call, but left out beside its entry's quoted error.
const CALL_ONLY = "the call's own error text wasn't saved";
const DENIALS = [...SUMMARY, "the error text wasn't saved", "the error text isn't available", "WIRE has no reason", "no message recorded", CALL_ONLY];
const DEL = "\x7f", CODE = "qxzvjk", DIGITS = 8, KEPT = 100000;
// A mark keeps the words' first letter (a sentence may capitalize it) and writes its number in the others, between two DELs.
const each = (text, write) => { const last = text.match(/[A-Za-z]/g).length - 1; let at = -1;
    return text.replace(/[^A-Za-z]/g, write.other ?? (sign => sign)).replace(/[A-Za-z]/g, letter => ++at === 0 ? write.first(letter) : at === 1 || at === last ? DEL : write.digit(at - 2)); };
const MARK = new RegExp(DENIALS.map(text => each(text, { first: () => "[A-Za-z]", digit: () => `[${CODE}]`, other: sign => `\\${sign}` })).join("|"), "g");
const codeOf = mark => mark.slice(1).replace(new RegExp(`[^${CODE}]`, "g"), "").slice(0, DIGITS);
const marks = new Map();
let made = 0;

/** What a request line says without an effort. Shorter words take its room until the answer is final, so it's sized and cut as with these. */
export const NO_EFFORT = "effort unavailable for this request";
/** The edits that take words out of recorded text: a line without its emphasis, bullet and links, and an error's support ID. */
export const unlinked = text => String(text).replace(/\*\*/g, "").replace(/^[-•]\s*/, "").replace(/\s*\[[^\]]*\]\([^)]*\)/g, "").trim();
export const ONE_ID = /\s*Work IQ request ID for support: [0-9a-f-]{36}\./i;
// One answer being laid out: each wording's stand-in, and what it read, in order. Two answers at once never see each other's.
const ANSWER = new AsyncLocalStorage(), LETTERS = "bcdfghjkvwxz";
const strings = value => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.entries(value).flatMap(([key, item]) => [key, ...strings(item)]) : [];
// Whether text this answer read, as it is or after those edits, holds either long run of letters of one of these stand-ins.
const inSource = ({ texts }, standIns) => { for (const [source, known] of texts) if (known === null) texts.set(source, strings(source).flatMap(text => [text, text.replace(ONE_ID, "")])
    .flatMap(text => [text, unlinked(text)]).map(text => text.toLowerCase().replace(/[^a-z]/g, "")).join(" "));
    return standIns.flatMap(standIn => [standIn.split(" ")[1], standIn.split(" ").at(-1)]).some(run => [...texts.values()].some(text => text.includes(run))); };
/** These words, or their stand-in while an answer is laid out: as long as NO_EFFORT, the same all through that answer, and in nothing it read. */
export function inRoomOf(words) {
    const answer = ANSWER.getStore();
    while (answer && !answer.made.has(words)) {
        const standIn = NO_EFFORT.replace(/(?<= )\S+/g, word => word.replace(/./g, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]));
        if (![...answer.made.values()].includes(standIn) && !inSource(answer, [standIn])) answer.made.set(words, standIn);
    }
    return answer?.made.get(words) ?? words;
}
/** A function that reads from outside, its results kept in order for the answer being laid out. Laying it out again gets those, never a new read. */
export const kept = read => (...args) => {
    const answer = ANSWER.getStore();
    if (!answer) return read(...args);
    if (answer.at === answer.reads.length && !answer.again) {
        const value = read(...args), keep = got => { if (got && typeof got === "object") answer.texts.set(got.body ?? got, null); };
        answer.reads.push({ read, value });
        if (value instanceof Promise) value.then(keep, () => {}); else keep(value);
    }
    if (answer.reads[answer.at]?.read !== read) throw new Error("WIRE's kept reads don't match this answer.");
    return answer.reads[answer.at++].value;
};
/** A read whose lines can hold stand-ins. If text read after one was made holds it too, the lines are laid out again from the same reads. */
export const laidOutFrom = read => async function (...args) {
    const answer = ANSWER.getStore(), from = answer?.at;
    let result = await read.apply(this, args);
    while (answer?.made.size && inSource(answer, [...answer.made.values()])) {
        answer.made.clear();
        Object.assign(answer, { at: from, again: true });
        result = await read.apply(this, args);
    }
    if (answer) Object.assign(answer, { checked: true, again: false });
    return result;
};
/** One answer, its checked stand-ins turned into their words in the text and in the completion check's copy. */
export async function oneAnswer(input, write) {
    const answer = { made: new Map(), texts: new Map([[input, null]]), reads: [], at: 0 }, result = await ANSWER.run(answer, write);
    if (!answer.checked || !answer.made.size) return result;
    const pattern = new RegExp([...answer.made.values()].join("|"), "g"), words = new Map([...answer.made].map(([said, standIn]) => [standIn, said]));
    // Only what holds a stand-in is copied; the rest is the same object it was.
    const put = value => {
        if (typeof value === "string") return value.replace(pattern, standIn => words.get(standIn));
        if (!value || typeof value !== "object") return value;
        const changed = Reflect.ownKeys(value).map(key => [key, put(value[key])]).filter(([key, now]) => !Object.is(now, value[key]));
        return !changed.length ? value : Object.assign(Array.isArray(value) ? [...value] : Object.create(Object.getPrototypeOf(value), Object.getOwnPropertyDescriptors(value)), Object.fromEntries(changed));
    };
    return Object.defineProperty({ ...result, textResultForLlm: put(result.textResultForLlm) }, "guided", { value: put(result.guided), enumerable: false });
}

/** Every error a call kept, with whose it is, so words from a detail, the result or an entry are never taken for the call's own.
 * WIRE's screens have the same rule (web/recorded-results.mjs), which the plugin can't load; one test runs both. */
export function keptWords(call) {
    const read = (diagnostic, owner, entry) => {
        if (diagnostic?.version !== 1) return [];
        // Words WIRE left out are never read, only that there were some and whose.
        const gap = { owner, ...(entry && { entry }), text: null, code: null, status: null, gap: diagnostic.status };
        if (diagnostic.status === "sensitive-excluded") return [gap];
        const partial = ["size-excluded", "unsupported-format"].includes(diagnostic.status);
        const words = (value, owner) => {
            const text = typeof value.message === "string" && value.message.trim().toLowerCase() !== "failure" ? value.message.trim() : "";
            const code = value.code != null && value.code !== "failure" ? String(value.code) : null;
            const status = Number.isInteger(value.statusCode) ? value.statusCode : null;
            return text || code || status !== null ? [{ owner, ...(entry && { entry }), text: text || null, code, status,
                ...(diagnostic.status === "redacted" && { redacted: true }), ...(partial && { partial: true }) }] : [];
        };
        const kept = [...words(diagnostic, owner), ...(diagnostic.details ?? []).flatMap(detail => words(detail, owner === "call" ? "detail" : `${owner}-detail`))];
        return partial && !kept.some(word => word.text) ? [...kept, gap] : kept;
    };
    const own = call?.failureEvidence?.version === 1 ? call.failureEvidence.diagnostic : null;
    const result = call?.resultEvidence?.version === 1 ? call.resultEvidence.diagnostic : null;
    return [...read(own, "call"), ...(JSON.stringify(result) === JSON.stringify(own) ? [] : read(result, "result")),
        ...(Array.isArray(call?.apiResults) ? call.apiResults : []).flatMap((entry, index) => read(entry?.errorDiagnostic, "entry", index + 1))];
}

// What follows an entry's quoted error. The marks for these notes are this run's own, so no message can hold them.
export const HIDDEN_NOTE = " (identifying details hidden; who hid them isn't recorded)";
const NOTES = { hidden: HIDDEN_NOTE, detail: " (from a detail of the entry's error)", partial: " (WIRE doesn't have the rest of this error)" };
const TAG = `\u0000${Math.random()}:`, tagged = (text, names) => names.length ? `${text}${TAG}${names.join(",")}` : text;
const isLong = message => Buffer.byteLength(message) > 240;
// An error's message and its notes. One of 240 bytes or less still ends at its first NUL.
const parts = error => { const at = error.lastIndexOf(TAG), message = at < 0 ? error : error.slice(0, at);
    const notes = at < 0 ? "" : error.slice(at + TAG.length).split(",").map(name => NOTES[name]).join("");
    if (isLong(message)) return [message, notes];
    const [first, rest = ""] = message.split("\u0000"); return [first, notes || rest]; };
const textOf = error => { const at = error.lastIndexOf(TAG); return at < 0 ? error : error.slice(0, at); };
// The words one returned entry kept, each with its notes.
export const permitted = entry => keptWords({ apiResults: [entry] }).filter(word => word.text)
    .map(word => tagged(word.text, [word.redacted && "hidden", word.owner === "entry-detail" && "detail", word.partial && "partial"].filter(Boolean)));
/** What a failed call's returned entries recorded, to carry on its `failure`. The same message with and without a note is one error, with the note. */
export const entryErrors = call => { const said = [...new Set((call?.apiResults ?? []).flatMap(permitted))]; return said.length
    ? { [ENTRY_ERRORS]: said.filter(error => error !== textOf(error) || !said.some(other => other !== error && textOf(other) === error)) } : {}; };

const IN_ORDER = Symbol("the same, every copy in the entries' order");
/** The same with every copy in the entries' order, for a suggested test case's reasons. */
export const entriesInOrder = call => { const said = (call?.apiResults ?? []).flatMap(permitted); return said.length ? { [IN_ORDER]: said } : {}; };

/** Text with its line breaks and other control characters as spaces, so none of them can end a line or a quote. */
export const onOneLine = text => typeof text === "string" ? text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ") : text;
/** A service's words in quotes. Words with a quotation mark, Markdown or a link go in a code span longer than any backticks they
 * hold: exactly as recorded, with nothing in them that can end the quote and read as WIRE's own line or advice. */
export function inQuotes(text) {
    const line = onOneLine(text);
    if (!/["*`<>&]|\]\(|__|~~|https?:/.test(line)) return `"${line}"`;
    const fence = "`".repeat(Math.max(0, ...[...line.matchAll(/`+/g)].map(([run]) => run.length)) + 1);
    return `"${fence} ${line} ${fence}"`;
}
/** What each returned entry of a failed call recorded about its error, for Work IQ support: its own text, status and code, never another's.
 * Alike ones are given once, where the first was, with any note that details were hidden or that the text wasn't kept. */
export function entryFacts(call) {
    const facts = new Map();
    for (const entry of call?.apiResults ?? []) for (const said of permitted(entry).map(error => tagged(onOneLine(textOf(error)), error.slice(textOf(error).length + TAG.length).split(",").filter(Boolean))).concat(permitted(entry).length ? [] : [undefined])) {
        const error = entry?.errorDiagnostic?.version === 1 ? entry.errorDiagnostic : {}, text = said && textOf(said);
        const at = entry?.statusCode ?? null, status = error.statusCode ?? at, says = `its ${text ? "message" : "error"} says `, note = /excluded|unsupported|unqualified/.test(error.status) && error.status;
        const codes = [...new Set([entry?.errorCode, error.code].filter(code => code != null && code !== "failure").map(String))];
        if (!text && !codes.length && !(at >= 400) && error.statusCode == null && !note) continue;
        const from = [at !== null && `HTTP ${at}`, status !== at && `${text || at !== null ? says : ""}HTTP ${status}`, ...codes.map((code, i) => `${i ? says : ""}code ${code}`)].filter(Boolean).join(", ");
        const key = JSON.stringify([text, from]), fact = facts.get(key) ?? { text: said, from, notes: new Set() };
        if (said && said !== text) fact.text = said;
        if (note) fact.notes.add(note);
        facts.set(key, fact);
    }
    return [...facts.values()];
}

/** WIRE's words that these calls' error text is missing: as they are, or marked when a returned entry of one of them has a permitted error. */
export function denial(text, calls) {
    if (!DENIALS.includes(text) || !calls.some(call => call?.failure?.[ENTRY_ERRORS])) return text;
    const code = Array.from({ length: DIGITS }, (_, at) => CODE[Math.floor(made / CODE.length ** at) % CODE.length]).join("");
    made++;
    marks.set(code, { text, calls });
    if (marks.size > KEPT) marks.delete(marks.keys().next().value);
    return each(text, { first: letter => letter, digit: at => code[at] ?? CODE[0] });
}

/** The text with WIRE's own words back in place of every mark, for a comparison. */
export const plain = text => String(text ?? "").replace(MARK, mark => mark[0] + (marks.get(codeOf(mark))?.text ?? mark).slice(1));
/** The words that these calls' own text is missing with their returned errors marked, in their place or after why it was left out; null with none. */
export const errorIn = (missing, calls) => { const was = plain(missing), text = denial(was, calls), mark = denial("no message recorded", calls);
    return text !== was ? text : mark !== plain(mark) ? [was, mark].filter(Boolean).join(". ") : null; };
/** The text up to its first mark, for a check that the finished line has it. */
export const beforeMark = text => text.split(new RegExp(MARK.source))[0];
/** WIRE's summary of a call or a group of them, its denial marked. */
export function summaryOf(summary, calls) {
    const words = plain(summary), said = SUMMARY.find(text => words.startsWith(NO_CODE + text));
    return said ? NO_CODE + denial(said, calls) + words.slice(NO_CODE.length + said.length) : summary;
}
/** One text for several that WIRE writes alike, its mark covering all their calls. */
export function together(texts) {
    const marked = texts.find(text => text !== plain(text));
    return !marked || texts.length === 1 ? texts[0] : marked.replace(MARK, mark => mark[0] + denial(marks.get(codeOf(mark)).text, texts.flatMap(text => { const found = text.match(MARK); return found ? marks.get(codeOf(found[0])).calls : [{}]; })).slice(1));
}

// The first of these characters, up to this many bytes, ending at a space when one is within 40 bytes. "[redacted]" counts as one character.
const upTo = (characters, room) => { let end = 0;
    for (let left = room - Buffer.byteLength(characters[0]); left >= 0; left -= Buffer.byteLength(characters[end])) end++;
    for (let at = end, near = 40; near >= 0; near -= Buffer.byteLength(characters[--at])) if (characters[at] === " ") return characters.slice(0, at);
    return characters.slice(0, end); };
/** An error in quotes. A long one keeps its start and its end, as what went wrong can be in either, on one line. */
export const quoted = said => { const [message, hidden] = parts(said), line = onOneLine(message);
    if (!isLong(line)) return inQuotes(line) + hidden;
    const characters = line.match(/\[redacted\]|./gsu);
    return `${inQuotes(`${upTo(characters, 100).join("").trim()} … ${upTo(characters.reverse(), 130).reverse().join("").trim()}`)} (shortened; full text in WIRE)${hidden}`; };
// What to say in place of the denial. Several calls share a quote only when every one recorded it; otherwise each error comes with its own
// call's support ID or start, and with neither to tell them apart there's no quote, only the pointer.
function said({ text, calls }) {
    const short = text.length < 24;
    // Lists with a long error are compared as lists: one error can hold another list's text.
    const whole = calls.map(call => { const all = call.failure?.[ENTRY_ERRORS] ?? []; return all.some(error => isLong(parts(error)[0])) ? JSON.stringify(all) : all.join("\n"); }), errors = calls.map(call => (call.failure?.[ENTRY_ERRORS] ?? []).map(quoted).join(", ")), known = whole.filter(Boolean);
    const pointer = short ? "See WIRE entries" : known.length < calls.length ? "Some: see entries" : new Set(known).size > 1 ? "Errors vary; see entries" : "See entries in WIRE";
    if (calls.length === 1) return { pointer, quote: `The returned ${calls[0].failure[ENTRY_ERRORS].length > 1 ? "entries' errors" : "entry's error"}: ${errors[0]}` };
    if (known.length === calls.length && new Set(known).size === 1) return { pointer, quote: `Each call's returned entry has the same error: ${errors[0]}` };
    const alone = read => { const values = calls.map(read); return calls.map((_call, at) => values[at] && values.indexOf(values[at]) === values.lastIndexOf(values[at]) ? values[at] : null); };
    const ids = alone(call => call.failure?.requestId), starts = alone(call => call.started);
    const names = calls.map((_call, at) => ids[at] ? `Work IQ request ID ${ids[at]}` : starts[at] && `started ${starts[at]}`);
    return { pointer, quote: errors.some((error, at) => error && !names[at]) || new Set(errors).size < new Set(whole).size ? null
        : `${known.length < calls.length ? "Some returned" : "Returned"} entries' errors: ${errors.flatMap((error, at) => error ? [`${error} (${names[at]})`] : []).join("; ")}` };
}
/** What these calls' returned entries recorded, for a line that doesn't carry it; null when they kept no words. */
export function entriesSaid(calls) {
    if (!calls.some(call => call?.failure?.[ENTRY_ERRORS])) return null;
    const { quote, pointer } = said({ text: SUMMARY[0], calls }), text = quote ?? pointer;
    return text[0].toLowerCase() + text.slice(1);
}
export const unsaid = text => (text.match(MARK) ?? []).some(mark => marks.has(codeOf(mark)) && !said(marks.get(codeOf(mark))).quote);
const messages = calls => calls.flatMap(call => call.failure?.[ENTRY_ERRORS] ?? []).map(error => parts(error)[0]);
// The text with these calls' quoted entry errors blanked at the same length: what's left of WIRE's line starts and separators is WIRE's own.
// The longest go first, as one error can quote another. An error with neither in it can stay.
const outline = text => [...new Set([...text.matchAll(MARK)].flatMap(([mark]) => messages(marks.get(codeOf(mark))?.calls ?? [])))].filter(error => /\n|, not the call's: /.test(error))
    .sort((a, b) => b.length - a.length).reduce((out, error) => out.replaceAll(`"${error}"`, quote => "_".repeat(quote.length)), text);
// Which of these calls' entry errors the same item already lists as the entries' own, word for word.
const listed = (text, own, at, calls) => { const find = (words, from, none = own.length) => { const found = own.indexOf(words, from); return found < 0 ? none : found; };
    const end = find("\n- ", at), start = find(", not the call's: ", Math.max(0, own.lastIndexOf("\n- ", at))), list = text.slice(start, Math.min(end, find("\n  - ", start)));
    return messages(calls).map(error => list.includes(inQuotes(error))); };
// The finished text with every mark replaced: by the error in WIRE's own line about the failure, by a pointer in any other copy.
const settle = (text, quotes, finding = false) => { const told = new Set(), own = outline(text); return text.replace(new RegExp(`(\\n {2}- WIRE's note: )?(${MARK.source})(\\.?)( · | )?`, "g"), (all, lead = "", mark, stop, next = "", at) => {
    if (!marks.has(codeOf(mark))) return all;
    const slot = marks.get(codeOf(mark)), shown = listed(text, own, at, slot.calls), { quote, pointer } = said(slot);
    if (slot.text === CALL_ONLY) return !shown.some(Boolean) ? plain(all) : next === " · " ? lead && "\n  - " : next && lead;
    if (shown.every(Boolean)) return lead + pointer + (/\.$/.test(mark) ? "." : stop) + next;
    const line = quotes.has(codeOf(mark)) && (finding || !quotes.report && /(?:^|\n)- [^\n]*(?:\n {2}[^\n]*)*$/.test(own.slice(0, at)));
    // Once for each failure listed: a second denial in the same item points.
    const item = `${own.lastIndexOf("\n- ", at)} ${quote}`, again = told.has(item);
    if (line) told.add(item);
    return lead + (line && quote && !again ? quote + (/[.!?]"$/.test(quote) ? "" : stop) : pointer + stop) + next;
}); };
const walk = (value, quotes, finding = false) => typeof value === "string" ? settle(value, quotes, finding) : Array.isArray(value) ? value.map(item => walk(item, quotes))
    : value && typeof value === "object" ? Reflect.ownKeys(value).reduce((copy, key) => {
        const name = typeof key === "string" ? settle(key, new Set()) : key;
        copy[name in copy ? plain(key) : name] = walk(value[key], quotes, quotes.report && (key === "recorded" || finding && key === "message"));
        return copy;
    }, {}) : value;
/** A value for anything but an answer (the deck, a saved file's other fields): pointers only. */
export const pointed = value => walk(value, new Set());
// Each error these calls' entries recorded, once, with how many of the calls recorded it: the most frequent four, then as first seen. The same
// message with and without the note is one error, with the note. Nothing when two would read alike.
function reasons(calls = []) {
    const found = new Map(), of = count => ` (${count} call${count === 1 ? "" : "s"})`, none = calls.filter(call => !call.failure?.[IN_ORDER]).length;
    for (const call of calls) for (const error of call.failure?.[IN_ORDER] ?? []) {
        const message = textOf(error);
        if (!found.has(message)) found.set(message, { quote: quoted(message.replaceAll("\u0000", " ")), note: "", calls: new Set() });
        if (message !== error) found.get(message).note = parts(error)[1];
        found.get(message).calls.add(call);
    }
    const errors = [...found.values()], one = calls.length === 1, same = errors.length === 1 && !none, more = errors.length - 4;
    if (!errors.length || new Set(errors.map(error => error.quote)).size < errors.length) return null;
    const said = errors.sort((a, b) => b.calls.size - a.calls.size).slice(0, 4).map(({ quote, note, calls }) => quote + note + (one || same ? "" : of(calls.size))).join(", ");
    return `${one ? `The returned ${same ? "entry's error" : "entries' errors"}` : same ? "Each call's returned entry has the same error" : "the returned entries' errors"}: ${said}`
        + `${more > 0 ? `, and ${more} more` : ""}${none ? `; no entry error text in WIRE${of(none)}` : ""}`;
}
/** A suggested test case's recorded error, with its calls' entries' errors in place of the mark, or a pointer to them. */
export const reasoned = text => text.replace(MARK, mark => reasons(marks.get(codeOf(mark))?.calls) ?? pointed(mark));
/** The pointer for the first mark in these texts, if any. */
export const pointerIn = (...texts) => { const mark = texts.join("\n").match(MARK)?.[0]; return mark ? pointed(mark) : null; };
/** Whether a finished text still says all another did, where a pointer may have become its quote. `more`: it may go on. */
export function stillSays(was, now, more) {
    const pointer = "See WIRE entries|Some: see entries|Errors vary; see entries|See entries in WIRE", gap = new RegExp(`^(?:${pointer}|(?:The |Each call's |Some )?returned entr)`, "i"); let at = 0;
    return was === now || typeof now === "string" && was.split(new RegExp(`(?:${pointer})\\.?`)).every((part, i) => { const found = now.indexOf(part, at), between = now.slice(at, found);
        at = found + part.length;
        return found >= 0 && (i ? gap.test(between) : !between); }) && (more || at === now.length);
}
/** One tool result with its marks settled, in the text the agent reads and in the copy the completion check reads. Failures get their
 * errors in the order they're listed, while the whole text still fits. Suggested test cases (`cases`) give them only as each pattern's
 * recorded error, all of a pattern's or none. */
export function settled(result, [from, end], limit, cases = false) {
    const { textResultForLlm: text, guided } = result, start = text.indexOf("{", from);
    if (start < 0 || !text.includes(DEL)) return result;
    const data = JSON.parse(text.slice(start, end)), quotes = Object.assign(new Set(), { report: Boolean(data.reportFindings) }); // A report's finding holds the error, not its line.
    const given = new Set(), finish = value => { const out = walk(value, quotes);
        if (given.size) for (const [at, { id, recorded }] of out.details.entries()) if (given.has(id)) recorded.forEach((row, i) => { row.recorded = reasoned(value.details[at].recorded[i].recorded); });
        return out; };
    const write = () => settle(text.slice(0, start), quotes) + JSON.stringify(finish(data)) + settle(text.slice(end), quotes);
    if (cases) for (const { id } of data.details ?? []) { given.add(id); if (Buffer.byteLength(write()) > limit) given.delete(id); }
    else if (Buffer.byteLength(text) <= limit) for (const [mark] of text.matchAll(MARK)) {
        if (quotes.has(codeOf(mark))) continue;
        quotes.add(codeOf(mark));
        if (limit < Infinity && Buffer.byteLength(write()) > limit) quotes.delete(codeOf(mark));
    }
    const out = { ...result, textResultForLlm: write() };
    return guided ? Object.defineProperty(out, "guided", { value: finish(guided), enumerable: false }) : out;
}
