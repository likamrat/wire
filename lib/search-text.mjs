import { setImmediate } from "node:timers/promises";
import { createHash } from "node:crypto";
import { normalizeSearchText } from "./search-normalize.mjs";
export { normalizeSearchText };

export const SEARCH_TYPES = Object.freeze(["interaction", "context", "reply", "action", "tool", "service", "report", "comparison", "view", "setting"]);
export const SEARCH_TEXT_POLICY = Object.freeze({
    version: "literal-field-substring-v2",
    normalization: "NFKC then locale-independent lowercase and Greek sigma folding; trim query ends only",
    fields: Object.freeze(["title", "content", "source.label"]),
    displayed: "a field that misses as stored is matched again as displayed: inline Markdown emphasis and code marker runs (* ~ ` and non-intraword _) next to text are skipped",
    ordering: "whole title, title substring, other fields; canonical ID ties",
    ranges: "original UTF-16 grapheme-aligned; end-exclusive; first matching field",
});
export const SEARCH_MATCH_POLICY_ID = createHash("sha256").update(JSON.stringify(SEARCH_TEXT_POLICY)).digest("hex");
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
const fields = entry => [
    { field: "title", text: entry.title },
    { field: "content", text: entry.content },
    { field: "source", text: entry.source.label },
];

// WIRE shows Markdown prose with its emphasis and code markers rendered away, so
// "**Guardian T1 incident record** evaluator" reads "Guardian T1 incident record evaluator".
// A marker run is skipped only when it touches text; a lone "*" between spaces or the "_"
// inside fetch_blob stays. `offsets` maps each displayed UTF-16 unit to its original index.
const MARKER_RUN = /([*~`])\1*|_+/gu;
function displayedText(text) {
    if (!/[*_~`]/u.test(text)) return null;
    let shown = "", offsets = [], cursor = 0;
    for (const run of text.matchAll(MARKER_RUN)) {
        const before = text[run.index - 1] ?? "", after = text[run.index + run[0].length] ?? "";
        const touches = /\S/u.test(before) || /\S/u.test(after);
        const intraword = run[0][0] === "_" && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after);
        if (!touches || intraword) continue;
        for (let index = cursor; index < run.index; index++) offsets.push(index);
        shown += text.slice(cursor, run.index);
        cursor = run.index + run[0].length;
    }
    if (cursor === 0) return null;
    for (let index = cursor; index < text.length; index++) offsets.push(index);
    shown += text.slice(cursor);
    return { text: shown, normalized: normalizeSearchText(shown), offsets };
}

export function indexSearchText(entry) {
    return { id: entry.id, revision: entry.revision, type: entry.type,
        fields: fields(entry).map(value => {
            const displayed = displayedText(value.text);
            return { ...value, normalized: normalizeSearchText(value.text), ...(displayed && { displayed }) };
        }) };
}

function alignedRange(text, start, end) {
    const segments = graphemes.segment(text), first = segments.containing(start), last = segments.containing(end - 1);
    if (!first || !last) throw new TypeError("Text Search range is outside its original field.");
    return { start: first.index, end: last.index + last.segment.length };
}

async function originalRange(text, normalized, at, length, signal) {
    if (text.normalize("NFKC") === text && normalized.length === text.length) return alignedRange(text, at, at + length);
    // NFKD preserves decomposition lengths across canonical reordering. Its
    // graphemes also join compatibility characters before recomposition.
    function* sourceSpans() {
        let sourceAt = 0, decomposedEnd = 0;
        for (const character of text) {
            decomposedEnd += character.normalize("NFKD").length;
            yield { start: sourceAt, end: sourceAt + character.length, decomposedEnd };
            sourceAt += character.length;
        }
    }
    const spans = sourceSpans();
    let span = spans.next().value, normalizedAt = 0, start, end, steps = 0;
    for (const segment of graphemes.segment(text.normalize("NFKD"))) {
        if (++steps % 2048 === 0) { await setImmediate(); signal.throwIfAborted(); }
        while (span && span.decomposedEnd <= segment.index) span = spans.next().value;
        if (!span) throw new TypeError("Text Search decomposition has no original span.");
        const sourceStart = span.start;
        while (span.decomposedEnd < segment.index + segment.segment.length) {
            span = spans.next().value;
            if (!span) throw new TypeError("Text Search decomposition is incomplete.");
        }
        const next = normalizedAt + normalizeSearchText(segment.segment).length;
        if (next > at && normalizedAt < at + length) { start ??= sourceStart; end = span.end; }
        normalizedAt = next;
        if (normalizedAt >= at + length && start !== undefined) return alignedRange(text, start, end);
    }
    throw new TypeError("Text Search could not map its normalized match.");
}

// An excerpt cut inside a word is widened to that word's edge (at most 32 more characters), or else trimmed back to the
// nearest space outside the match, so it never starts or ends mid-word.
const WORD = /[\p{L}\p{N}\p{M}_'’-]/u;
function wordEdges(text, slice, range) {
    const inside = at => at > 0 && at < text.length && WORD.test(text[at - 1]) && WORD.test(text[at]);
    let { start, end } = slice;
    if (inside(start)) {
        let back = start;
        while (back > 0 && start - back < 32 && WORD.test(text[back - 1])) back--;
        if (back === 0 || !WORD.test(text[back - 1])) start = back;
        else { let ahead = start; while (ahead < range.start && WORD.test(text[ahead])) ahead++; if (ahead < range.start) start = ahead; }
    }
    if (inside(end)) {
        let ahead = end;
        while (ahead < text.length && ahead - end < 32 && WORD.test(text[ahead])) ahead++;
        if (ahead === text.length || !WORD.test(text[ahead])) end = ahead;
        else { let back = end; while (back > range.end && WORD.test(text[back - 1])) back--; if (back > range.end) end = back; }
    }
    return start === slice.start && end === slice.end ? slice : alignedRange(text, start, end);
}

function excerptRange(text, range, needle) {
    let radius = 96;
    while (true) {
        const slice = wordEdges(text, alignedRange(text, Math.max(0, range.start - radius), Math.min(text.length, range.end + radius)), range);
        const excerpt = text.slice(slice.start, slice.end);
        const before = normalizeSearchText(excerpt.slice(0, range.start - slice.start)).length;
        const through = normalizeSearchText(excerpt.slice(0, range.end - slice.start)).length;
        // Contextual case conversion can differ on an isolated marked letter.
        if (normalizeSearchText(excerpt).slice(before, through).includes(needle)) return slice;
        if (slice.start === 0 && slice.end === text.length) throw new TypeError("Text Search match lost its original context.");
        radius *= 2;
    }
}

export async function rankTextSearch(items, query, types, signal) {
    const needle = normalizeSearchText(query.trim()), allowed = new Set(types), hits = [];
    if (!needle) return hits;
    for (const [index, item] of items.entries()) {
        if (index % 32 === 0) { await setImmediate(); signal.throwIfAborted(); }
        if (allowed.size && !allowed.has(item.type)) continue;
        for (const field of item.fields) {
            let at = field.normalized.indexOf(needle), shown = field;
            if (at < 0 && field.displayed) { shown = field.displayed; at = shown.normalized.indexOf(needle); }
            if (at < 0) continue;
            let range = await originalRange(shown.text, shown.normalized, at, needle.length, signal);
            let excerpt = excerptRange(shown.text, range, needle);
            if (shown !== field) {
                // Back from the displayed text to the stored text, whose markers stay inside the range.
                const back = ({ start, end }) => alignedRange(field.text, shown.offsets[start], shown.offsets[end - 1] + 1);
                range = back(range); excerpt = back(excerpt);
            }
            hits.push({ id: item.id, revision: item.revision,
                tier: field.field === "title" ? shown.normalized === needle ? 2 : 1 : 0,
                textMatch: { field: field.field, ...range, excerptStart: excerpt.start }, excerptEnd: excerpt.end });
            break;
        }
    }
    hits.sort((a, b) => b.tier - a.tier || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return hits;
}

export function textSearchHit(entry, selection) {
    const { textMatch, excerptEnd } = selection;
    const field = fields(entry).find(value => value.field === textMatch.field);
    if (!field || textMatch.start < textMatch.excerptStart || textMatch.end > excerptEnd || excerptEnd > field.text.length) {
        throw new TypeError("Text Search excerpt is outside its authorized field.");
    }
    const hit = { ...entry, match: "text", textMatch, excerpt: field.text.slice(textMatch.excerptStart, excerptEnd) };
    // Consumers receive no body. A whole-word title can be shorter than the limit and still be a prefix.
    if (["interaction", "context", "reply"].includes(entry.type)) {
        const text = entry.content.trim();
        hit.titleExtent = !text ? "label" : text.length > entry.title.length ? "prefix" : "full";
        hit.excerptTruncated = excerptEnd < field.text.length;
    }
    return hit;
}
