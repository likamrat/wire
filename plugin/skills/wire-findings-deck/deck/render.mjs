// Renders a findings deck (collect.mjs) as one self-contained HTML file in WIRE's report style: Asta Sans,
// WIRE's report-facing light tokens (web/tokens.mjs), Lucide icons and the Magenta Human Path lockup. Slides are
// 1600 x 900 SVG. A slide whose evidence is empty is left out rather than filled with something to say.
// Before changing geometry, render invented findings at 1600 x 900 in light and dark and check them as
// .github/skills/wire-ux-finish (Documentation visuals) says: boxes on one slide share their drawn edges and one inner
// text inset, measured from the visible border, never from an icon's padded canvas; side-by-side boxes share a bottom
// edge and their rows a baseline; no backdrop behind a box. wrap() measures text with the font's own widths: check that a long
// path or label in the narrowest column stays on one line when it fits, unshrunk and unclipped.
import { readFile } from "node:fs/promises";
import { laterOf } from "./collect.mjs";
import { timeZoneName } from "../../../com.github.copilot/extensions/wire/wire-guidance.mjs";

const ASSETS = new URL("./assets/", import.meta.url);
const W = 1600, H = 900, L = 88, R = W - 88;
// WIRE's report-facing light tokens (web/tokens.mjs `light`), never its screen tokens.
export const REPORT_TOKENS = Object.freeze({ page: "#f4f5f9", paper: "#ffffff", canvas: "#eceef5", ink: "#222635", muted: "#515767",
    rule: "#cdd2df", success: "#086d7c", failure: "#a14d16" });
// The lockup's own magenta (assets/wire-brand.json light palette): only the WIRE mark and the cover's rule use it.
export const BRAND = Object.freeze({ low: "#8f2966", high: "#c6398d" });
// Every icon is WIRE magenta, one shade per theme (the lockup's light low and dark high shades, assets/wire-brand.json).
export const ICON_INK = Object.freeze({ light: "#8f2966", dark: "#d97cb4" });
// The deck's whole palette. Text and icons are always ink (titles) or muted ink (detail), and panels keep one neutral edge;
// teal and the failure colour appear only in data marks (bars) for calls that succeeded or failed. Tests check all of it.
export const PALETTE = Object.freeze([...new Set([...Object.values(REPORT_TOKENS), ...Object.values(BRAND)])]);
// Bumped whenever the slides' layout changes, so two decks with the same version and period look the same.
export const DECK_LAYOUT = 10;
// WIRE's service icons (web/icon-roles.mjs serviceIconSources), by service category.
export const SERVICE_ICONS = Object.freeze({ Mail: "mail", Calendar: "calendar", Files: "folder", Teams: "users-round", People: "user-round",
    Tasks: "list-todo", Notes: "notebook", Directory: "network", Search: "search", Discovery: "book-open", Copilot: "message-circle",
    "Multiple workloads": "grid-2x2", "Platform metadata": "code-xml", Unknown: "circle-question-mark" });
const KIND_ICONS = { timeout: "clock", access: "shield-alert", delivery: "unplug", service: "octagon-alert", invalid: "circle-x", unknown: "circle-alert" };
// Dark: the neutrals of WIRE's dark document diagrams (scripts/build-doc-diagrams.mjs, palettes.dark) and the outcome
// colours of WIRE's dark report tokens (web/tokens.mjs `dark`).
export const DARK_TOKENS = Object.freeze({ page: "#111215", paper: "#16171b", canvas: "#24262c", ink: "#f2f3f5", muted: "#a2a7b2",
    rule: "#3b3c40", success: "#48bfd2", failure: "#f2a262" });
export const THEMES = Object.freeze({ light: REPORT_TOKENS, dark: DARK_TOKENS });
export const DARK_PALETTE = Object.freeze([...new Set([...Object.values(DARK_TOKENS), ...Object.values(BRAND), "#d97cb4"])]);
// The theme being drawn; renderDeck sets it before drawing, so every slide of a deck uses one theme.
let c = REPORT_TOKENS, theme = "light";
// Icon sizes by role, and the one gap between an icon and its text.
const ICON = { lead: 24, list: 20 }, GAP = 16;
const after = (x, size = ICON.lead) => x + size + GAP;

// Who a "good" or "weak" service is, stated on the slide so the reader knows the rule.
export const RULES = Object.freeze({ goodCalls: 10, goodPercent: 90, weakCalls: 5, weakPercent: 80, burstDays: 3 });

const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayLabel = day => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const rangeLabel = (from, to) => from === to ? `${dayLabel(from)}, ${from.slice(0, 4)}` : from.slice(0, 4) === to.slice(0, 4)
    ? `${dayLabel(from)} to ${dayLabel(to)}, ${to.slice(0, 4)}` : `${dayLabel(from)}, ${from.slice(0, 4)} to ${dayLabel(to)}, ${to.slice(0, 4)}`;
const listOf = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const opLabel = item => item.operation ? `${item.tool} ${item.operation}` : item.tool;
// The code, HTTP status or MCP error WIRE recorded for a failure, all that it kept, joined; null when it kept none.
// Each value keeps its label with a no-break space ("HTTP 404, code itemNotFound"). A status only a returned entry recorded
// is said as that ("returned entry HTTP 404"), never as the call's own. A group that carries WIRE's own fields (`message`)
// takes its status and codes from them alone; only an older record, a line of text, has them read from that text.
function labelOf(group, text) {
    const nb = value => value.replace(/ /g, "\u00a0"), structured = "message" in group;
    const codes = group.codes?.length ? group.codes : structured ? [] : [/error code ([A-Z]\w*|[a-z]+[A-Z]\w*)/.exec(text)?.[1]].filter(Boolean);
    const status = group.httpStatus ?? (structured ? null : /HTTP (\d{3})/.exec(text)?.[1]), mcp = /MCP error (-?\d+)/.exec(text)?.[1];
    const returned = (group.returnedStatuses ?? []).filter(value => String(value) !== String(status));
    const parts = [mcp && `MCP error ${mcp}`, status && `HTTP ${status}`, codes.length && `code ${codes.join(", ")}`,
        returned.length && `returned entry HTTP ${returned.join(", ")}`].filter(Boolean);
    return parts.length ? parts.map(nb).join(", ") : null;
}
// The error text WIRE recorded, whole, without the MCP server's internal ID or a support request ID; null when WIRE kept
// no text (a note about the record, or a code listed without its message). WIRE's own `message` field says which it is;
// an older record has only its line of text to go by.
export function messageOf(group) {
    const own = "message" in group;
    const text = cleanRecorded(group.elsewhere ?? (own ? group.message : group.recorded));
    // Only an older line of text is read by its wording: a real error can read like one of WIRE's notes.
    if (!text || !own && !group.quoted && !group.elsewhere && (NOTE.test(text) || /^(code [^;]*;|Recorded )/i.test(text) || missingOf(group))) return null;
    // Line breaks read as spaces on a slide.
    return text.replace(/\s+/g, " ");
}
// The shortest form of what WIRE recorded for a failure: its code, HTTP status or MCP error, else its error text.
// Null when WIRE kept neither text nor code: that's a note about the record (noteOf), not an error to show as one.
// Slides that summarize use this; The bad shows each recorded message whole (errorsOf).
export function reasonOf(group) {
    if (group.errorRef) return `${group.errorRef} on The bad · ${group.tool}`;
    const text = cleanRecorded(group.recorded);
    if (group.codes?.length || group.httpStatus || group.returnedStatuses?.length) return labelOf(group, messageOf(group) ?? "");
    const recordedAs = group.recordedAs?.replace(/^signal /, "");
    if (recordedAs && !/message only/i.test(recordedAs) && !NOTE.test(recordedAs)) return recordedAs;
    const message = messageOf(group);
    if ("message" in group || group.quoted ? !message : !text || NOTE.test(text)) return null;
    return labelOf(group, message ?? text) ?? shortMessage(message ?? text);
}
// A recorded message longer than a summary slide holds keeps its first sentences whole, up to about two lines, and points
// to The bad, which shows it in full; nothing is cut mid-word.
const MESSAGE_ROOM = 140;
// The opening of a long message, up to about two lines: its first sentences whole, or a first sentence too long on its
// own up to the list or value it quotes, or else to a word. Null when the message is short enough to show as it is.
function leadOf(text) {
    if (text.length <= MESSAGE_ROOM + 20) return null;
    const sentences = text.split(/(?<=[.;])\s+/);
    let kept = "";
    for (const sentence of sentences) { if (`${kept} ${sentence}`.trim().length > MESSAGE_ROOM) break; kept = `${kept} ${sentence}`; }
    if (!kept.trim()) { const head = text.slice(0, MESSAGE_ROOM), quote = head.search(/\s['"`(\[{]/); kept = quote > 20 ? head.slice(0, quote) : head.replace(/\s+\S*$/, ""); }
    return kept.trim();
}
export function shortMessage(text) {
    const lead = leadOf(text);
    return lead ? `${lead.replace(/[;:,]$/, "")} (in full on The bad)` : text;
}
// Resolve collisions over the whole deck, before splitting errors by date.
// A shortened message alone cannot identify which full text to read.
function referenceErrors(groups) {
    const byLead = new Map(), refs = new Map();
    for (const group of groups) {
        const lead = reasonOf(group);
        if (!lead?.endsWith("(in full on The bad)")) continue;
        if (!byLead.has(lead)) byLead.set(lead, new Set());
        byLead.get(lead).add(messageOf(group));
    }
    for (const messages of byLead.values()) if (messages.size > 1)
        for (const message of messages) refs.set(message, `Error ${refs.size + 1}`);
    return groups.map(group => {
        const errorRef = byLead.get(reasonOf(group))?.size > 1 && refs.get(messageOf(group));
        return errorRef ? { ...group, errorRef } : group;
    });
}
// What WIRE says when it left an error's text out, as a slide says it.
const LEFT_OUT = [[/wasn['’]t saved/i, "Error text wasn’t saved"], [/excluded for privacy/i, "Error text excluded for privacy"], [/exceeded the saving limit/i, "Error text exceeded the saving limit"], [/couldn['’]t read the error/i, "WIRE couldn’t read the error text"]];
const leftOut = text => LEFT_OUT.find(([pattern]) => pattern.test(text))?.[1] ?? null;
const NOTE = /^(WIRE couldn['’]t read the error text|the error text (wasn['’]t saved|was excluded for privacy|exceeded the saving limit)|no message recorded|no message of its own|no error text( or code)? recorded)\.?$/i;
export const noteOf = group => {
    if (group.entryNote) return group.entryNote;
    const text = `${group.noMessage ?? ""} ${cleanRecorded(group.recorded)} ${group.recordedAs ?? ""}`;
    return leftOut(text) ?? "No error text or code recorded";
};
// What a record with a code or status says about its missing text, or null when WIRE kept the text.
export const missingOf = group => {
    if (group.message || group.elsewhere || group.quoted) return null;
    const text = `${group.noMessage ?? ""} ${cleanRecorded(group.recorded)} ${group.recordedAs ?? ""}`;
    return /wasn['’]t saved/i.test(text) && group.entryNote || leftOut(text);
};
// A problem pattern drawn as a finding: WIRE's pattern names the error; when it kept only a note, the failure group of
// the same calls (same tool, operation, kind, dates and count) gives the code or status it recorded.
const patternError = (f, item) => {
    if (item.mixedErrors) return { reason: "Multiple recorded errors" };
    const matches = f.failureGroups.filter(g => g.tool === item.tool && (g.operation ?? null) === (item.operation ?? null) && g.kind === item.kind && g.when === item.when && g.count === item.calls);
    const group = matches.length === 1 ? matches[0] : null;
    const reason = reasonOf(item) ?? (group ? reasonOf(group) : null);
    if (reason?.endsWith("(in full on The bad)")) {
        const exact = matches.find(g => messageOf(g) === messageOf(item));
        if (!exact) return { reason: reason.replace(" (in full on The bad)", " (excerpt)") };
        if (exact.errorRef) return { reason: reasonOf(exact) };
    }
    return { reason, note: noteOf(item), aside: reason ? missingOf(item) ?? (group ? missingOf(group) : null) : null };
};
// Failure groups by the error WIRE recorded, largest first, each with every tool or operation that got it, and how
// many of its calls kept no error text. With `messages`, groups that recorded different text stay apart, each with its
// text whole (`message`), shown under its code or status, or as its title when WIRE recorded no code or status.

export function errorsOf(groups, { messages = false } = {}) {
    const byText = new Map();
    for (const group of groups) {
        const message = messages ? messageOf(group) : null, label = messages ? labelOf(group, message ?? "") : null;
        // A message with no code or status is the title itself; a long one leads with its opening and continues beneath, whole.
        const status = !label && message?.length > MESSAGE_ROOM && /\bHTTP \d{3}\b/i.exec(message)?.[0];
        const lead = messages && message && !label && !status ? leadOf(message) ?? message : null;
        const detail = status && /\breason:\s*([^.;]{1,70})(?:[.;]|$)/i.exec(message)?.[1];
        const title = status ? `Message mentions ${status}${detail ? ` · ${detail}` : ""}` : lead ?? reasonOf(group);
        const reason = messages && group.errorRef ? `${group.errorRef}: ${title}` : title;
        const rest = lead ? message.slice(lead.length).trim() || null : message;
        const key = `${group.kind}\u0000${reason ?? `note:${noteOf(group)}`}\u0000${message ?? ""}`;
        const entry = byText.get(key) ?? { reason, message: rest, note: reason ? null : noteOf(group), places: [], tools: [], calls: 0, kind: group.kind, missing: new Map() };
        if (!entry.places.includes(opLabel(group))) entry.places.push(opLabel(group));
        if (!entry.tools.includes(group.tool)) entry.tools.push(group.tool);
        entry.calls += group.count;
        if (reason && missingOf(group)) entry.missing.set(missingOf(group), (entry.missing.get(missingOf(group)) ?? 0) + group.count);
        byText.set(key, entry);
    }
    // Each reason a text is missing, with its own calls when it isn't all of them.
    for (const entry of byText.values()) entry.aside = [...entry.missing].map(([note, calls], n) => `${n ? note.replace(/^E/, "e") : note}${calls === entry.calls ? "" : ` for ${calls} of ${plural(entry.calls, "call")}`}`).join("; ") || null;
    return [...byText.values()].sort((a, z) => z.calls - a.calls);
}
// One finding ready to draw: the recorded error as its title and where it happened beneath it. A record WIRE kept no
// error text or code for is titled by where it happened, with the note beneath, so it never reads as an error itself.
// One that kept a code or status but not its text has that said as a note (aside) under where it happened.
const findingOf = ({ reason, message, note, where, extra, right, short, aside }) => reason
    ? { title: reason, right, detail: message ?? null, sub: [extra, where].filter(Boolean).join(" · "), short, aside }
    : { title: where, right, sub: [extra, note].filter(Boolean).join(" · "), short: note, note: true };
// WIRE's recorded error without the MCP server's internal ID or a support request ID, which mean nothing on a slide.
export const cleanRecorded = text => String(text ?? "").replace(/^MCP server '[^']*':\s*/, "").replace(/\s*Work IQ request ID for support: [^\s.]+\.?/g, "").trim();

// A code and its value ("code Forbidden", "HTTP 404") are joined by a no-break space, so a line never splits them.
// Greedy wrap by measured glyph widths: a line holds as many words as fit, so a label that fits stays on one line.
// Text is never cut: a word too long for a line breaks before a slash, or else across lines.
// Asta Sans advance widths, in thousandths of an em, at the deck's two text weights, for " " to "~" and then
// · – — … (no-break space) ’ “ ” ×, measured from the bundled font in a browser. Kerning only tightens a line, so the
// sum never runs short of the drawn width. Any other character counts as wide.
const GLYPHS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + "\u00b7\u2013\u2014\u2026\u00a0\u2019\u201c\u201d\u00d7";
const ADVANCE = {
    400: [246,254,404,709,611,847,640,229,381,381,472,565,276,423,268,343,604,488,564,606,615,597,602,531,600,601,276,288,568,509,608,506,904,650,627,679,688,569,555,701,703,421,524,619,520,853,707,719,608,719,634,593,591,697,661,944,618,634,561,424,343,423,600,444,470,545,592,541,592,552,341,592,569,239,247,541,238,861,569,569,596,595,365,498,323,570,514,787,518,522,488,413,291,426,637,500,629,740,1000,246,229,404,404,596],
    650: [246,271,458,687,617,875,655,249,390,390,472,586,297,455,285,367,611,488,573,615,622,606,612,543,614,609,283,300,590,528,630,516,899,684,646,690,701,584,566,707,720,434,536,644,527,873,715,729,620,729,651,608,602,713,678,965,653,665,577,424,367,423,600,458,476,559,611,554,611,565,368,612,585,258,258,570,260,871,585,584,616,615,384,506,332,585,544,796,549,557,510,416,320,425,668,500,642,753,1000,246,249,458,458,601],
};
const advance = (ch, weight) => ADVANCE[weight][GLYPHS.indexOf(ch)] ?? (ch.codePointAt(0) >= 0x2e80 ? 1000 : 700);
export const textWidth = (value, px, weight = 400) => [...String(value)].reduce((sum, ch) => sum + advance(ch, weight), 0) * px / 1000;
function wrap(value, width, px, weight = 400) {
    const fits = text => textWidth(text, px, weight) <= width, lines = [];
    // A word wider than the line: before each slash, then as many characters as fit.
    const chunks = part => {
        const out = [];
        let piece = "";
        for (const ch of part) { if (piece && !fits(piece + ch)) { out.push(piece); piece = ""; } piece += ch; }
        return piece ? [...out, piece] : out;
    };
    const pieces = word => fits(word) ? [word] : word.split(/(?=\/)/).flatMap(part => fits(part) ? [part] : chunks(part));
    let line = "";
    for (const word of String(value).split(/[ \t\n]+/).filter(Boolean)) {
        const parts = pieces(word);
        parts.forEach((part, n) => {
            const next = line ? `${line}${n ? "" : " "}${part}` : part;
            if (fits(next)) { line = next; return; }
            if (line) lines.push(line);
            line = part;
        });
    }
    if (line) lines.push(line);
    return lines;
}
export async function loadAssets() {
    const [font, logo, logoDark, icons] = await Promise.all([readFile(new URL("asta-sans-latin-variable.woff2", ASSETS)),
        readFile(new URL("wire-logo.svg", ASSETS), "utf8"), readFile(new URL("wire-logo-dark.svg", ASSETS), "utf8"), readFile(new URL("icons.json", ASSETS), "utf8")]);
    return { font: font.toString("base64"), logo, logoDark, glyphs: JSON.parse(icons).glyphs };
}

// Each bounded text style's size and weight, as STYLE sets them: a line given a right edge (`max`) is drawn whole, a little smaller
// when its measured width would run past that edge (down to 70% of its size), never clipped by the slide.
const FIT = { title0: [68, 650], hero: [54, 650], lede: [25, 400], big: [84, 650], point: [24, 400], name: [22, 400], detail: [20, 400], small: [18, 400], tiny: [15.5, 400] };
const plainText = value => String(value).replace(/<\/?tspan\b[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
export function fittedSize(value, cls, x, max, anchor = "start") {
    const [px, base] = FIT[String(cls).split(" ")[0]] ?? [];
    if (!px || max == null || anchor !== "start") return null;
    const weight = /\bstrong\b/.test(cls) ? 650 : base, room = max - x, wide = textWidth(plainText(value), px, weight);
    return wide <= room ? null : Math.max(px * 0.7, Math.floor(px * room / wide * 10) / 10);
}
function kit(assets, id) {
    const t = (x, y, value, cls, { anchor = "start", color = c.ink, max } = {}) => {
        const size = fittedSize(value, cls, x, max, anchor);
        // A headline still too long at its smallest size takes two lines at that size, above the content that starts at 236 (the
        // lede's caps at 224): the bound a headline is drawn whole within. Longer than two lines is left at one line, never cut.
        if (cls === "hero" && size && max != null && textWidth(plainText(value), size, 650) > max - x) {
            let two = size, lines = wrap(plainText(value), max - x, two, 650);
            while (lines.length > 2 && two > 28) { two = Math.max(28, Math.round((two - 0.5) * 10) / 10); lines = wrap(plainText(value), max - x, two, 650); }
            if (lines.length === 2) return `<text x="${x}" y="${y - 28}" class="${cls}" fill="${color}" data-max="${max}" style="font-size:${two}px">`
                + lines.map((line, n) => `<tspan x="${x}"${n ? ` dy="${Math.round(two * 1.16)}"` : ""}>${esc(line)}</tspan>`).join("") + "</text>";
        }
        return `<text x="${x}" y="${y}" class="${cls}" fill="${color}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${max ? ` data-max="${max}"` : ""}${size ? ` style="font-size:${size}px"` : ""}>${value}</text>`;
    };
    const icon = (name, x, y, size = 24) => {
        const color = ICON_INK[theme];
        const glyph = assets.glyphs[name] ?? assets.glyphs["circle-alert"];
        const inner = glyph.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
        return `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</g>`;
    };
    const logo = (x, y, height, key) => {
        const inner = (theme === "dark" ? assets.logoDark : assets.logo).replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")
            .replace(/<title[^>]*>.*?<\/title>|<desc[^>]*>.*?<\/desc>|<style>.*?<\/style>/gs, "")
            .replace(/id="([^"]+)"/g, `id="${id}-${key}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}-${key}-$1)`);
        return `<svg x="${x}" y="${y}" width="${height * 402 / 82}" height="${height}" viewBox="0 0 402 82" aria-hidden="true">${inner}</svg>`;
    };
    const caps = (x, y, value, options = {}) => t(x, y, esc(String(value).toUpperCase()), "caps", { color: c.muted, ...options });
    return {
        t, icon, logo, caps,
        // One rule for every icon: it leads a line of text, centred on that line's cap height, or it marks a row, centred in it.
        lead: (name, x, baseline, px, size = ICON.lead, color) => icon(name, x, baseline - 0.35 * px - size / 2, size, color),
        centred: (name, x, top, height, size = ICON.lead, color) => icon(name, x, top + (height - size) / 2, size, color),
        panel: (x, y, w, h, edge = c.rule) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${c.paper}" stroke="${edge}" stroke-width="1.25"/>`,
        well: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${c.page}"/>`,
        bar: (x, y, w, h, ok, fail) => {
            const total = ok + fail, okW = total ? w * ok / total : 0;
            return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${c.canvas}"/>`
                + (ok ? `<rect x="${x}" y="${y}" width="${okW}" height="${h}" rx="${h / 2}" fill="${c.success}"/>` : "")
                + (fail ? `<rect x="${x + okW}" y="${y}" width="${w - okW}" height="${h}" rx="${h / 2}" fill="${c.failure}"/>` : "");
        },
        header: kicker => [logo(L, 60, 30, "head"), `<rect x="${L + 147 + 22}" y="62" width="1.5" height="26" fill="${c.rule}"/>`,
            caps(L + 147 + 46, 81, kicker, { color: c.ink })].join(""),
        svg: (label, body) => `<svg class="slide" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`
            + `<rect width="${W}" height="${H}" fill="${c.page}"/>${body.join("\n")}</svg>`,
    };
}

function cover(f, k) {
    const lh = 96, lw = lh * 402 / 82, b = [];
    b.push(k.logo((W - lw) / 2, 236, lh, "cover"));
    b.push(k.t(W / 2, 438, "My Work IQ findings", "title0", { anchor: "middle" }));
    b.push(`<rect x="${W / 2 - 28}" y="476" width="56" height="2" rx="1" fill="${BRAND.high}"/>`);
    const dates = [f.periodWords, rangeLabel(f.period.from, f.period.to), f.period.timeZone && timeZoneName(f.period.timeZone)].filter(Boolean);
    b.push(k.t(W / 2, 548, esc(dates.join(" · ")), "lede", { anchor: "middle", color: c.muted }));
    if (f.visibleOnly) b.push(k.caps(W / 2, 804, "Visible activity only", { anchor: "middle" }));
    return k.svg("My Work IQ findings", b);
}

function glance(f, k) {
    const b = [k.header("At a glance")];
    const change = f.change;
    const frequency = change <= -1 ? "less often than" : change >= 1 ? "more often than" : "about as often as";
    const hero = change == null ? `${f.totals.successPercent}% (${f.totals.succeeded} of ${f.totals.calls}) of Work IQ calls succeeded`
        : `Work IQ calls succeeded ${frequency} before (${f.totals.successPercent}% vs ${f.baseline.successPercent}%)`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    b.push(k.t(L, 242, esc(`${f.totals.calls.toLocaleString("en-US")} Work IQ tool calls${f.interactions ? ` in ${f.interactions.toLocaleString("en-US")} interactions` : ""}.${f.totals.failed ? "" : " None failed."}${f.baselineEmpty ? " No recorded calls in the preceding period to compare with." : ""}`), "lede", { color: c.muted, max: R }));
    const cards = [{ glyph: "circle-check", label: "Succeeded", stat: `${f.totals.successPercent}%`,
        lines: [`(${f.totals.succeeded} of ${f.totals.calls} Work IQ tool calls)`],
        // The baseline drops its year only when it shares one with the period; across a new year both keep theirs.
        note: f.baseline && change != null ? `${change === 0 ? "Same as" : change < 0 ? "Down from" : "Up from"} ${f.baseline.successPercent}% (${f.baseline.succeeded} of ${f.baseline.calls}) in ${new Set([f.baseline.from, f.baseline.to, f.period.from, f.period.to].map(day => day.slice(0, 4))).size === 1 ? rangeLabel(f.baseline.from, f.baseline.to).replace(/, \d{4}$/, "") : rangeLabel(f.baseline.from, f.baseline.to)}` : null }];
    if (f.problems) cards.push({ glyph: "triangle-alert", label: "Interactions with a problem", stat: f.problems.phrase.split(" ")[0],
        lines: [f.problems.phrase.slice(f.problems.phrase.indexOf("("))] });
    const follow = f.after?.followUp, later = f.after?.completedLater;
    if (follow) cards.push({ glyph: "user-round", label: "You wrote again", stat: follow.split(" ")[0],
        lines: [follow.slice(follow.indexOf("(")).replace(/\)$/, " with a problem)")],
        note: later ? `A later call to the same operation completed in ${later.split(" (")[0]} (${later.split(" (")[1].replace(/ interactions\)$/, ")")}` : null });
    const gap = 28, w = (R - L - gap * (cards.length - 1)) / cards.length, y = 286, h = 420, p = 36;
    cards.forEach((card, index) => {
        const x = L + index * (w + gap);
        b.push(k.panel(x, y, w, h, card.edge), k.lead(card.glyph, x + p, y + 54, 14.5), k.caps(after(x + p), y + 54, card.label, { color: c.ink, max: x + w - 20 }));
        b.push(k.t(x + p, y + 180, esc(card.stat), "big", { max: x + w - 20 }));
        let line = y + 236;
        for (const text of card.lines) for (const part of wrap(text, w - 2 * p, 22)) { b.push(k.t(x + p, line, esc(part), "name", { max: x + w - 20 })); line += 30; }
        if (card.note) { line += 14; for (const part of wrap(card.note, w - 2 * p, 18)) { b.push(k.t(x + p, line, esc(part), "small", { color: c.muted, max: x + w - 20 })); line += 26; } }
    });
    if (f.unreadChats) {
        // The collection link belongs to this computer, not to the portable deck.
        const note = f.unreadChats.replace(/; \[Collection status\]\(.*$/, ".").replace(/ \[[^\]]+\]\(.*$/, "");
        const lines = note.split(/(?<=\.)\s+/).flatMap(sentence => wrap(sentence, R - L, 22));
        lines.forEach((line, i) => b.push(k.t(L, y + h + 52 + i * 32, esc(line), "name", { max: R })));
    }
    return k.svg(`At a glance: ${hero}`, b);
}

function good(f, k) {
    const held = f.services.filter(s => !["Multiple workloads", "Unknown"].includes(s.category) && s.calls >= RULES.goodCalls && s.successPercent >= RULES.goodPercent)
        .sort((a, z) => z.successPercent - a.successPercent || z.calls - a.calls).slice(0, 6);
    if (!held.length) return null;
    const b = [k.header("The good")];
    const hero = held.length === 1 ? `${held[0].label} held up` : `${plural(held.length, "service")} held up`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    const top = 250, rh = 82, h = 76 + held.length * rh;
    b.push(k.panel(L, top, R - L, h));
    b.push(k.caps(L + 400, top + 44, "Succeeded and failed calls"), k.caps(R - 330, top + 44, "Succeeded", { anchor: "end" }), k.caps(R - 40, top + 44, "Typical time", { anchor: "end" }));
    held.forEach((s, i) => {
        const y = top + 66 + i * rh;
        if (i) b.push(`<rect x="${L + 32}" y="${y - 4}" width="${R - L - 64}" height="1" fill="${c.rule}"/>`);
        b.push(k.lead(SERVICE_ICONS[s.category] ?? "circle-question-mark", L + 32, y + 46, 22), k.t(after(L + 32), y + 46, esc(s.label), "name", { max: L + 380 }));
        b.push(k.bar(L + 400, y + 32, 420, 14, s.succeeded, s.failed));
        b.push(k.t(R - 330, y + 46, `<tspan class="strong">${s.successPercent}%</tspan> <tspan fill="${c.muted}">(${s.succeeded} of ${s.calls})</tspan>`, "name", { anchor: "end" }));
        b.push(k.t(R - 40, y + 46, esc(s.typical ?? "—"), "name", { anchor: "end" }));
    });
    return k.svg(`The good: ${hero}`, b);
}

// One finding as lines of text: what WIRE recorded, whole and wrapped, with a value at the right (a count or dates),
// then, quieter, where it happened. The same entry is used on every slide. Returns the height it used.
const rightRoom = (w, right) => w - textWidth(right ?? "", 18) - 16;
const entryHeight = (w, { title, right, detail, sub, aside }) => wrap(title, rightRoom(w, right), 18, 650).length * 23 + (detail ? (Array.isArray(detail) ? detail : wrap(detail, w, 15.5)).length * 20 : 0)
    + (sub ? wrap(sub, w, 15.5).length * 20 : 0) + (aside ? wrap(aside, w, 15.5).length * 20 : 0);
function errorEntry(k, x, y, w, { title, right, detail, sub, note, aside }) {
    const lines = wrap(title, rightRoom(w, right), 18, 650);
    lines.forEach((line, n) => k.out.push(k.t(x, y + n * 23, esc(line), "small strong", { color: c.ink, max: x + rightRoom(w, right) })));
    if (right) k.out.push(k.t(x + w, y, esc(right), "small", { anchor: "end", color: c.muted }));
    // The recorded message whole, in ink, under its code or status; then, quieter, where it happened and any note.
    let at = y + lines.length * 23;
    for (const line of detail ? (Array.isArray(detail) ? detail : wrap(detail, w, 15.5)) : []) { k.out.push(k.t(x, at, esc(line), "tiny", { color: c.ink, max: x + w })); at += 20; }
    for (const line of sub ? wrap(sub, w, 15.5) : []) { k.out.push(k.t(x, at, esc(line), note ? "tiny note" : "tiny", { color: c.muted, max: x + w })); at += 20; }
    for (const line of aside ? wrap(aside, w, 15.5) : []) { k.out.push(k.t(x, at, esc(line), "tiny note", { color: c.muted, max: x + w })); at += 20; }
    return at - y;
}
// A list of findings drawn in full: two-line entries when they fit, else one wrapped line each (what was recorded and
// the tool). Nothing is cut; listFits says whether a list fits its space, so a slide can make room before drawing.
// A record with no error text keeps its place as the title and its note as a note, even on one line.
const compactOf = entry => entry.note ? { title: entry.title, right: entry.right, sub: entry.short, note: true } : { title: `${entry.title} · ${entry.short}`, right: entry.right, detail: entry.detail, sub: entry.aside, note: true };
const listHeight = (w, entries, compact) => entries.reduce((sum, entry) => sum + (compact ? entryHeight(w, compactOf(entry)) + 6 : entryHeight(w, entry) + 16), 0) - (compact ? 6 : 16);
const listFits = (w, entries, space) => listHeight(w, entries, false) <= space || listHeight(w, entries, true) <= space;
function errorList(k, x, y, w, bottom, entries) {
    const compact = listHeight(w, entries, false) > bottom - y;
    for (const entry of entries) y += compact ? errorEntry(k, x, y, w, compactOf(entry)) + 6 : errorEntry(k, x, y, w, entry) + 16;
}
const ENTRY = 51;
// Use wider cards when they prevent a split, and fill a short last row across the slide. Each recorded message is shown whole: a
// kind whose errors need more than one full-height card continues in the next card, and a message longer than a whole
// card continues there too. Returns one slide per page.
function bad(f, kitFor) {
    if (!f.kinds.length || !f.totals?.failed) return [];
    const pct = f.failedPhrase.split(" ")[0];
    const count = f.failedPhrase.slice(f.failedPhrase.indexOf("("), f.failedPhrase.indexOf(" Work IQ"));
    const hero = f.kinds.length === 1 ? `${pct} ${count}) of calls failed, all one way` : `${pct} ${count}) of calls failed in ${f.kinds.length} ways`;
    const gap = 24, top = 236, bottom = 852, p = 30;
    const heightFor = rows => (bottom - top - gap * (rows - 1)) / rows;
    const entriesOf = kind => errorsOf(f.failureGroups.filter(group => group.kind === kind.kind), { messages: true })
        .map(entry => findingOf({ reason: entry.reason, message: entry.message, note: entry.note, aside: entry.aside, where: entry.places.join(", "), right: plural(entry.calls, "call"), short: entry.tools.join(", ") }));
    // Cards at a width: each kind's entries in cards that hold them in full at full height.
    const cardsAt = cols => {
        const inner = (R - L - gap * (cols - 1)) / cols - 2 * p, space = heightFor(1) - 128;
        const split = entry => {
            if (entryHeight(inner, entry) <= space) return [entry];
            const lines = Array.isArray(entry.detail) ? entry.detail : wrap(entry.detail ?? "", inner, 15.5);
            const per = Math.max(1, Math.floor((space - entryHeight(inner, { ...entry, detail: null })) / 20)), parts = [];
            for (let at = 0; at < lines.length; at += per) parts.push({ ...entry, detail: lines.slice(at, at + per), ...(at && { title: `${entry.title} (continued)`, right: null }) });
            return parts.length ? parts : [entry];
        };
        const cards = [];
        for (const kind of f.kinds) {
            let chunk = [], continued = false;
            for (const entry of entriesOf(kind).flatMap(split)) {
                if (chunk.length && listHeight(inner, [...chunk, entry], false) > space) { cards.push({ kind, entries: chunk, continued }); chunk = []; continued = true; }
                chunk.push(entry);
            }
            cards.push({ kind, entries: chunk, continued });
        }
        return cards;
    };
    let cols = Math.min(3, f.kinds.length), cards = cardsAt(cols);
    if (cols === 3 && cards.some(card => card.continued)) {
        const wider = cardsAt(2);
        if (wider.length < cards.length) { cols = 2; cards = wider; }
    }
    const width = n => (R - L - gap * (n - 1)) / n;
    // Use a second row only when all its entries fit. Cards on one slide always share one size.
    const fitsTwoRows = group => group.every(card => listFits(width(cols) - 2 * p, card.entries, heightFor(2) - 128));
    const pages = [];
    for (let at = 0; at < cards.length; ) {
        const batch = cards.slice(at, at + 2 * cols);
        const take = batch.length > cols && fitsTwoRows(batch) ? batch.length : Math.min(cols, batch.length);
        pages.push(cards.slice(at, at + take)); at += take;
    }
    return pages.map((group, page) => {
        const rows = Math.ceil(group.length / cols), h = heightFor(rows), w = width(Math.min(group.length, cols));
        const k = kitFor(page);
        const b = k.out = [k.header(page ? "The bad, continued" : "The bad")];
        b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
        group.forEach(({ kind, entries, continued }, i) => {
            const x = L + (i % cols) * (w + gap), y = top + Math.floor(i / cols) * (h + gap);
            b.push(k.panel(x, y, w, h), k.lead(KIND_ICONS[kind.kind] ?? "circle-alert", x + p, y + 50, 22));
            b.push(k.t(after(x + p), y + 50, esc(continued ? `${kind.label}, continued` : kind.label), "name strong", { max: continued ? x + w - p : x + w - 110 }));
            if (!continued) b.push(k.t(x + w - p, y + 50, esc(plural(kind.calls, "call")), "name", { anchor: "end", color: c.muted }));
            b.push(`<rect x="${x + p}" y="${y + 74}" width="${w - 2 * p}" height="1" fill="${c.rule}"/>`);
            errorList(k, x + p, y + 110, w - 2 * p, y + h - 18, entries);
        });
        return k.svg(`${page ? "The bad, continued" : "The bad"}: ${hero}`, b);
    });
}// The period's failed calls in buckets a chart can show: days up to about six weeks, Monday weeks up to about half a year,
// calendar months beyond. Each bucket keeps the indexes of the days it covers.
const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function bucketsOf(days) {
    const unit = days.length <= 45 ? "day" : days.length <= 200 ? "week" : "month";
    const keyOf = date => unit === "day" ? date : unit === "month" ? date.slice(0, 7)
        : shiftDay(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
    const buckets = [];
    days.forEach((day, index) => {
        const key = keyOf(day.date), last = buckets.at(-1);
        if (last?.key === key) { last.to = index; last.failedCalls += day.failedCalls; }
        else buckets.push({ key, from: index, to: index, failedCalls: day.failedCalls });
    });
    const years = new Set(days.map(day => day.date.slice(0, 4))).size > 1;
    for (const bucket of buckets) {
        const first = days[bucket.from].date, last = days[bucket.to].date;
        bucket.label = unit === "day" ? dayLabel(first) : unit === "month" ? `${FULL_MONTHS[Number(first.slice(5, 7)) - 1]}${years ? ` ${first.slice(0, 4)}` : ""}`
            : first === last ? dayLabel(first) : `${dayLabel(first)}–${first.slice(5, 7) === last.slice(5, 7) ? Number(last.slice(8, 10)) : dayLabel(last)}`;
        bucket.axis = unit === "month" ? bucket.label.slice(0, 3) + (years ? ` ${first.slice(0, 4)}` : "") : dayLabel(first);
    }
    return { unit, buckets };
}
const shiftDay = (day, by) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86400000).toISOString().slice(0, 10);

// The failed calls over the period, whenever they fall in more than one day, week or month. When a few periods hold at
// more than half of them, those are named as where most failures came; otherwise the busiest ones are.
export function burstsOf(f) {
    const failed = f.totals?.failed ?? 0;
    if (!failed || f.dailyComplete === false) return null;
    const { unit, buckets } = bucketsOf(f.days);
    const busy = buckets.filter(bucket => bucket.failedCalls);
    if (busy.length < 2) return null;
    const most = unit === "month" ? 2 : RULES.burstDays;
    const byCalls = [...busy].sort((a, z) => z.failedCalls - a.failedCalls || a.from - z.from);
    const peaks = byCalls.filter(bucket => bucket.failedCalls >= 2).slice(0, most);
    const sumOf = list => list.reduce((total, bucket) => total + bucket.failedCalls, 0);
    const clustered = peaks.length > 0 && peaks.length < busy.length && sumOf(peaks) * 2 > failed;
    const named = (clustered ? peaks : byCalls.slice(0, most)).sort((a, z) => a.from - z.from);
    return { unit, buckets, clustered, days: named, calls: sumOf(named), of: failed, spread: busy.length };
}
// The day indexes a failure group's "when" covers ("Nov 9", "Nov 9–Nov 23", "Nov 9–Nov 23, 2026" or "Dec 9, 2025–Dec 9, 2026").
const spanOf = (f, group) => {
    const [first, last = first] = String(group.when ?? "").split("–");
    // A first day without its year shares the last day's.
    const year = /, (\d{4})$/.exec(last)?.[1], start = year && !/, \d{4}$/.test(first) ? `${first}, ${year}` : first;
    const named = (day, text) => text === dayLabel(day.date) || text === `${dayLabel(day.date)}, ${day.date.slice(0, 4)}`;
    return [f.days.findIndex(day => named(day, start)), f.days.findIndex(day => named(day, last))];
};

function when(f, kitFor) {
    const bursts = burstsOf(f);
    if (!bursts) return [];
    const k = kitFor(0);
    const { unit } = bursts, n = bursts.days.length;
    const b = k.out = [k.header("When it went wrong")];
    const on = unit === "day" ? "on" : "in";
    const hero = !bursts.clustered ? `Failures came on and off across ${plural(bursts.spread, unit)}`
        : n === 1 ? `Most failures came ${on} ${unit === "week" ? `the week of ${bursts.days[0].label}` : bursts.days[0].label}`
        : `Most failures came ${on} ${plural(n, unit)}`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    const share = `${Math.round(bursts.calls / bursts.of * 1000) / 10}% (${bursts.calls} of ${bursts.of} failed calls)`;
    b.push(k.t(L, 242, esc(`${share} were ${on} ${bursts.clustered ? "" : `the busiest ${plural(n, unit).replace(/^\d+ /, n === 1 ? "" : `${n} `)}, `}${listOf(bursts.days.map(bucket => bucket.label))}.`.replace("  ", " ")), "lede", { color: c.muted, max: R }));
    // Failed calls per bucket, every bucket of the period, on a zero baseline with each bar's value above it.
    // Each card below names every error of its day, week or month in full: two-line entries when they fit, else one
    // wrapped row per kind of failure. When even that needs more room than the chart leaves, the cards continue on the
    // next slide at full height.
    const gap = 24, cardW = (R - L - gap * (n - 1)) / n, p = 28, inner = cardW - 2 * p;
    const kindOf = kind => f.kindLabels?.[kind] ?? f.kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    const cards = bursts.days.map(bucket => {
        const inside = group => { const [from, to] = spanOf(f, group); return from >= bucket.from && to <= bucket.to && from >= 0; };
        const overlaps = group => { const [from, to] = spanOf(f, group); return from >= 0 && to >= 0 && from <= bucket.to && to >= bucket.from; };
        const own = errorsOf(f.failureGroups.filter(inside)), ongoing = f.failureGroups.filter(group => !inside(group) && overlaps(group));
        const entries = [...own.map(entry => findingOf({ reason: entry.reason, note: entry.note, aside: entry.aside, extra: kindOf(entry.kind), where: entry.tools.join(", "), right: plural(entry.calls, "call") })),
            ...ongoing.map(group => ({ ...findingOf({ reason: reasonOf(group), note: noteOf(group), aside: missingOf(group), extra: kindOf(group.kind), where: opLabel(group), right: group.when }), ongoing: true }))];
        const full = 92 + entries.reduce((sum, entry) => sum + entryHeight(inner, entry) + 8, 0) + (ongoing.length ? 30 : 0) + 10;
        const byKind = new Map();
        for (const entry of own) {
            const row = byKind.get(entry.kind) ?? { label: kindOf(entry.kind), calls: 0, reasons: [] };
            const said = entry.reason ?? `${entry.places.join(", ")} (${entry.note.toLowerCase()})`;
            row.calls += entry.calls; if (!row.reasons.includes(said)) row.reasons.push(said);
            byKind.set(entry.kind, row);
        }
        const rows = [...byKind.values()].sort((a, z) => z.calls - a.calls).map(row => ({ ...row, lines: wrap(`${row.label} · ${plural(row.calls, "call")}: ${row.reasons.join(" · ")}`, inner, 15.5, 650) }));
        const longLines = ongoing.length ? wrap(ongoing.map(group => reasonOf(group) ? `${reasonOf(group)} (${group.when})` : `${opLabel(group)} (${noteOf(group).toLowerCase()}, ${group.when})`).join(" · "), inner, 15.5) : [];
        const compact = 88 + rows.reduce((sum, row) => sum + row.lines.length * 20 + 8, 0) + (longLines.length ? 32 + longLines.length * 20 : 0) + 18;
        return { bucket, entries, ongoing, rows, longLines, full, compact };
    });
    const underChart = ch => 852 - (266 + ch + 120 + 22);
    const mode = cards.every(card => card.full <= underChart(64)) ? "full" : cards.every(card => card.compact <= underChart(64)) ? "compact" : "continued";
    const needed = Math.max(...cards.map(card => mode === "full" ? card.full : card.compact));
    const ch = mode === "continued" ? 160 : Math.max(64, Math.min(120, 852 - 266 - 142 - needed));    const series = bursts.buckets, panelTop = 266, plotTop = panelTop + 64;
    const x0 = L + 48, x1 = R - 48, most = Math.max(...series.map(bucket => bucket.failedCalls), 1);
    const step = (x1 - x0) / series.length, bw = Math.max(4, Math.min(28, step * 0.6));
    b.push(k.panel(L, panelTop, R - L, ch + 120), k.caps(L + 28, panelTop + 36, `Failed calls per ${unit}`));
    // The period runs to today on WIRE's clock: the bucket holding today isn't over, so its bar is drawn open and said so.
    const open = f.openDay ? series.findIndex(bucket => f.days[bucket.from]?.date <= f.openDay && f.openDay <= f.days[bucket.to]?.date) : -1;
    if (open >= 0) b.push(k.t(R - 28, panelTop + 36, esc(`${series[open].label} isn\u2019t over yet: ${unit === "day" ? "so far today" : "counted so far"}`), "small", { anchor: "end", color: c.muted }));
    b.push(`<rect x="${x0}" y="${plotTop + ch}" width="${x1 - x0}" height="1.25" fill="${c.rule}"/>`);
    series.forEach((bucket, i) => {
        const x = x0 + i * step + (step - bw) / 2, hgt = Math.max(6, bucket.failedCalls / most * (ch - 30));
        if (bucket.failedCalls) b.push(i === open
            ? `<rect x="${x + 0.75}" y="${plotTop + ch - hgt + 0.75}" width="${bw - 1.5}" height="${hgt - 1.5}" rx="3" fill="${c.paper}" stroke="${c.failure}" stroke-width="1.5" stroke-dasharray="4 3"/>`
            : `<rect x="${x}" y="${plotTop + ch - hgt}" width="${bw}" height="${hgt}" rx="3" fill="${c.failure}"/>`,
            k.t(x + bw / 2, plotTop + ch - hgt - 10, String(bucket.failedCalls), "small strong", { anchor: "middle" }));
    });
    // Axis labels at a regular interval on one row: weekly for days, then every second, third... bucket, as the width allows.
    let every = Math.max(1, Math.ceil(96 / step));
    if (unit === "day" && every > 1 && every <= 7) every = 7;
    for (let i = 0; i < series.length; i += every) {
        const x = x0 + i * step + step / 2;
        b.push(`<rect x="${x - 0.5}" y="${plotTop + ch}" width="1" height="6" fill="${c.rule}"/>`,
            k.t(x, plotTop + ch + 30, esc(series[i].axis), "small", { anchor: "middle", color: c.muted }));
    }    // What WIRE recorded in each of those periods: each error, then what was still going on from earlier or later ones.
    const drawCards = (k, b, cardsTop) => {
        const hc = 852 - cardsTop, compact = mode === "compact" || (mode === "continued" && cards.some(card => card.full > hc));
        cards.forEach(({ bucket, entries, ongoing, rows, longLines }, i) => {
            const x = L + i * (cardW + gap);
            b.push(k.panel(x, cardsTop, cardW, hc), k.lead("calendar-days", x + p, cardsTop + 44, 22));
            b.push(k.t(after(x + p), cardsTop + 44, `<tspan class="strong">${esc(bucket.label)}</tspan>`, "name", { max: x + cardW - 120 }));
            b.push(k.t(x + cardW - p, cardsTop + 44, esc(plural(bucket.failedCalls, "failed call")), "name", { anchor: "end", color: c.muted }));
            b.push(`<rect x="${x + p}" y="${cardsTop + 66}" width="${inner}" height="1" fill="${c.rule}"/>`);
            let y = cardsTop + 92, marked = false;
            if (!compact) for (const entry of entries) {
                if (entry.ongoing && !marked) { b.push(k.caps(x + p, y + 2, "Also ongoing")); y += 30; marked = true; }
                y += errorEntry(k, x + p, y, inner, entry) + 8;
            }
            else {
                y -= 4;
                for (const row of rows) {
                    row.lines.forEach((line, m) => b.push(k.t(x + p, y + m * 20, m ? esc(line) : `<tspan class="strong" fill="${c.ink}">${esc(line.slice(0, row.label.length))}</tspan>${esc(line.slice(row.label.length))}`, "tiny", { color: c.muted, max: x + cardW - p })));
                    y += row.lines.length * 20 + 8;
                }
                if (ongoing.length) {
                    y += 8;
                    b.push(k.caps(x + p, y, "Also ongoing")); y += 24;
                    longLines.forEach((line, m) => b.push(k.t(x + p, y + m * 20, esc(line), "tiny", { color: c.muted, max: x + cardW - p })));
                }
            }
        });
    };
    if (mode !== "continued") { drawCards(k, b, 266 + ch + 120 + 22); return [k.svg(`When it went wrong: ${hero}`, b)]; }
    const k2 = kitFor(1), b2 = k2.out = [k2.header("When it went wrong, continued")];
    b2.push(k2.t(L, 190, esc(hero), "hero", { max: R }));
    drawCards(k2, b2, 236);
    return [k.svg(`When it went wrong: ${hero}`, b), k2.svg(`When it went wrong, continued: ${hero}`, b2)];    return k.svg(`When it went wrong: ${hero}`, b);
}

// What WIRE recorded after a problem with no later completed call, in its words: the tool and operation weren't called again,
// or were and no later call completed. Never a retry or its intent, which WIRE doesn't record.
const afterLabel = item => laterOf(item)?.later === "none" ? "never\u00a0called\u00a0again" : laterOf(item)?.later === "unknown" ? "no later call completed"
    : `called again${laterOf(item)?.share ? ` ${laterOf(item).share}` : ""}, none\u00a0completed`;
const noLaterHero = items => {
    const none = items.filter(item => laterOf(item).later === "none").length, failed = items.filter(item => laterOf(item).later === "failed").length;
    const count = `No later call completed for ${plural(items.length, "problem")}`;
    if (none + failed < items.length) return count;
    const one = items.length === 1;
    return !failed ? `${count}: ${one ? "it wasn't" : "none was"} called again` : !none ? `${count}, though ${one ? "it was" : "each was"} called again`
        : `${count}: ${none} never called again, ${failed} called again`;
};
function ugly(f, k) {
    const weak = f.services.filter(s => !["Multiple workloads", "Unknown"].includes(s.category) && s.calls >= RULES.weakCalls && s.successPercent < RULES.weakPercent)
        .sort((a, z) => a.successPercent - z.successPercent || z.calls - a.calls).slice(0, 3);
    const stuck = f.patterns.filter(item => laterOf(item));
    if (!weak.length) return null;
    const b = k.out = [k.header("The ugly")];
    const hero = `${listOf(weak.map(s => s.label))} ${weak.length === 1 ? "was" : "were"} the weakest`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    const kindLabel = kind => f.kindLabels?.[kind] ?? f.kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    // Up to four never-recovered problems sit under the cards in equal columns, the box as tall as its longest entry;
    // more get their own slide.
    const boxed = stuck.length && stuck.length <= 4 && weak.length;
    const cols = Math.min(4, stuck.length || 1), cw = (R - L - 56 - 28 * (cols - 1)) / cols;
    const stuckEntry = item => findingOf({ ...patternError(f, item), where: `${opLabel(item)} · ${afterLabel(item)}`, right: item.when });
    const bh = boxed ? 88 + Math.max(...stuck.map(item => entryHeight(cw, stuckEntry(item)))) + 24 : 0;
    const top = 240, gap = 28, hc = boxed ? 852 - top - 24 - bh : 852 - top;
    const w = (R - L - gap * (weak.length - 1)) / Math.max(1, weak.length), p = 28;
    weak.forEach((s, i) => {
        const x = L + i * (w + gap);
        b.push(k.panel(x, top, w, hc), k.lead(SERVICE_ICONS[s.category] ?? "circle-question-mark", x + p, top + 50, 14.5));
        b.push(k.caps(after(x + p), top + 50, s.label, { color: c.ink, max: x + w - 16 }));
        b.push(k.t(x + p, top + 146, `${s.successPercent}%`, "big"));
        b.push(k.t(x + p, top + 190, esc(`(${s.succeeded} of ${s.calls} calls) succeeded`), "point", { max: x + w - 16 }));
        b.push(`<rect x="${x + p}" y="${top + 212}" width="${w - 2 * p}" height="1" fill="${c.rule}"/>`);
        // Each problem as one entry: what WIRE recorded and how many calls, then its kind and where; one that never
        // recovered says so.
        const own = f.patterns.filter(item => item.service === s.label).sort((a, z) => z.calls - a.calls);
        errorList(k, x + p, top + 246, w - 2 * p, top + hc - 18, own.map(item => findingOf({ ...patternError(f, item),
            extra: kindLabel(item.kind), where: `${opLabel(item)}${stuck.includes(item) ? ` · ${afterLabel(item)}` : ""}`, right: plural(item.calls, "call"), short: `${opLabel(item)}${stuck.includes(item) ? ` · ${afterLabel(item)}` : ""}` })));
    });
    if (boxed) {
        const y = top + hc + 24;
        b.push(k.panel(L, y, R - L, bh), k.lead("rotate-ccw", L + 28, y + 44, 22));
        b.push(k.t(after(L + 28), y + 44, esc(noLaterHero(stuck)), "name strong", { max: R - 28 }));
        stuck.forEach((item, n) => errorEntry(k, L + 28 + n * (cw + 28), y + 88, cw, stuckEntry(item)));
    }
    return k.svg(`The ugly: ${hero}`, b);
}

// Problems no later call completed for, when there are more than four or no weak service to sit beside: their own slides,
// one entry each in a grid of up to three columns, every box as tall as the longest entry needs.
function unrecovered(f, kitFor) {
    const stuck = f.patterns.filter(item => laterOf(item));
    const weak = f.services.some(s => !["Multiple workloads", "Unknown"].includes(s.category) && s.calls >= RULES.weakCalls && s.successPercent < RULES.weakPercent);
    if (!stuck.length || (stuck.length <= 4 && weak)) return [];
    const hero = noLaterHero(stuck);
    const kindLabel = kind => f.kindLabels?.[kind] ?? f.kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    const cols = 3, gap = 24, top = 236, w = (R - L - gap * 2) / cols;
    const entries = stuck.map(item => findingOf({ ...patternError(f, item), extra: kindLabel(item.kind), where: `${opLabel(item)} · ${afterLabel(item)}`, right: item.when }));
    // Rows of three, each as tall as its longest entry; rows fill a slide and continue on the next.
    const rowsOf = [];
    for (let at = 0; at < entries.length; at += cols) {
        const row = entries.slice(at, at + cols);
        rowsOf.push({ row, h: Math.max(84, 48 + Math.max(...row.map(entry => entryHeight(w - 52, entry)))) });
    }
    const pages = [[]];
    let used = 0;
    for (const row of rowsOf) {
        if (pages.at(-1).length && used + row.h > 852 - top) { pages.push([]); used = 0; }
        pages.at(-1).push(row); used += row.h + gap;
    }
    return pages.map((rows, page) => {
        const k = kitFor(page), b = k.out = [k.header(page ? "Afterwards, continued" : "Afterwards")];
        b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
        let y = top;
        for (const { row, h } of rows) {
            row.forEach((entry, n) => {
                const x = L + n * (w + gap);
                b.push(k.panel(x, y, w, h));
                errorEntry(k, x + 26, y + 30, w - 52, entry);
            });
            y += h + gap;
        }
        return k.svg(`${page ? "Afterwards, continued" : "Afterwards"}: ${hero}`, b);
    });
}
// What the user can do: WIRE's own step for each kind of failure, once per step, most failed calls first, each with its
// share of the failed calls (percentage first), the kinds it covers and the calls no later call recovered from. Only when
// asked for (nextSteps), so the default deck keeps its fixed slides.
function whatYouCanDo(f, k) {
    if (!f.totals?.failed || !f.steps?.length) return null;
    const failed = f.totals.failed, b = k.out = [k.header("What you can do")];
    const hero = f.steps.length === 1 ? `One step covers all ${plural(failed, "failed call")}` : `${plural(f.steps.length, "step")} cover the ${plural(failed, "failed call")}`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    const top = 236, p = 34, w = R - L - 2 * p;
    const entries = f.steps.map(item => ({ title: item.step,
        sub: [`${tenth(item.calls / failed * 100)}% (${item.calls} of ${failed}) of the failed calls`, item.kinds.join(", "),
            item.notAgain && `${plural(item.notAgain, "call")} never called again`, item.againFailed && `${plural(item.againFailed, "call")} called again, none completed`, item.noLater && `${plural(item.noLater, "call")} with no later completed call`].filter(Boolean).join(" · "), short: item.kinds.join(", ") }));
    // The panel is as tall as its steps, up to the slide's foot.
    const h = Math.min(852 - top, 52 + listHeight(w, entries, false) + 40);
    b.push(k.panel(L, top, R - L, h));
    errorList(k, L + p, top + 52, w, top + h - 24, entries);
    return k.svg(`What you can do: ${hero}`, b);
}
const tenth = value => Math.round(value * 10) / 10;
const STYLE = font => `
@font-face{font-family:"Asta Sans";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:300 800;font-display:block}
*{box-sizing:border-box}
html{background:${c.canvas};color:${c.ink};color-scheme:${theme};font-family:"Asta Sans",system-ui,sans-serif}
body{margin:0}
main{display:grid;gap:28px;justify-items:center;padding:28px 0 96px}
.frame{width:min(96vw,calc((100vh - 120px) * 16 / 9));aspect-ratio:16/9;border-radius:14px;overflow:hidden;box-shadow:0 0 0 1px ${c.rule};scroll-margin-top:28px}
.slide{display:block;width:100%;height:100%}
.slide text{font-family:"Asta Sans",system-ui,sans-serif}
.title0{font-size:68px;font-weight:650;letter-spacing:-.01em}
.hero{font-size:54px;font-weight:650;letter-spacing:-.005em}
.lede{font-size:25px}
.big{font-size:84px;font-weight:650;letter-spacing:-.01em}
.point{font-size:24px}
.name{font-size:22px}
.detail{font-size:20px}
.small{font-size:18px}
.tiny{font-size:15.5px}
.strong{font-weight:650}
.note{font-style:italic}
.caps{font-size:14.5px;font-weight:600;letter-spacing:.14em}
nav{position:fixed;inset:auto 0 0 0;display:flex;justify-content:center;gap:14px;align-items:center;padding:12px;background:${c.paper};border-top:1px solid ${c.rule};font-size:15px}
nav button{font:inherit;color:${c.ink};background:${c.paper};border:1px solid ${c.rule};border-radius:6px;min-width:44px;min-height:36px;cursor:pointer}
nav button:focus-visible{outline:2px solid ${c.ink};outline-offset:2px}
@media print{@page{size:1600px 900px;margin:0}html{background:${c.page}}main{display:block;padding:0}nav{display:none}.frame{width:1600px;height:900px;border-radius:0;box-shadow:none;break-after:page}}
`;

const SCRIPT = `
const frames=[...document.querySelectorAll(".frame")],count=document.querySelector("#count");
let at=0;const go=i=>{at=Math.max(0,Math.min(frames.length-1,i));frames[at].scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});count.textContent=(at+1)+" / "+frames.length};
const seen=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){at=frames.indexOf(e.target);count.textContent=(at+1)+" / "+frames.length}},{threshold:.6});frames.forEach(f=>seen.observe(f));
document.querySelector("#prev").onclick=()=>go(at-1);document.querySelector("#next").onclick=()=>go(at+1);
addEventListener("keydown",e=>{if(["ArrowRight","PageDown"," "].includes(e.key)){e.preventDefault();go(at+1)}if(["ArrowLeft","PageUp"].includes(e.key)){e.preventDefault();go(at-1)}if(e.key==="Home")go(0);if(e.key==="End")go(frames.length-1)});
`;

export function renderDeck(findings, assets, { theme: chosen = "light", nextSteps = false } = {}) {
    if (!THEMES[chosen]) throw new Error(`Choose a light or dark deck, not ${chosen}.`);
    c = THEMES[chosen]; theme = chosen;
    if (!findings.totals) throw new Error("WIRE recorded no Work IQ tool calls in this period, so there's nothing for a deck to show.");
    findings = { ...findings, failureGroups: referenceErrors(findings.failureGroups ?? []) };
    const slides = [cover(findings, kit(assets, "s0")), glance(findings, kit(assets, "s1")), good(findings, kit(assets, "s2")),
        ...bad(findings, page => kit(assets, `s3${page}`)), ...when(findings, page => kit(assets, `s4${page}`)), ugly(findings, kit(assets, "s5")), ...unrecovered(findings, page => kit(assets, `s6${page}`)),
        nextSteps && whatYouCanDo(findings, kit(assets, "s7"))].filter(Boolean);
    const title = `My Work IQ findings, ${rangeLabel(findings.period.from, findings.period.to)}`;
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="WIRE findings deck, layout ${DECK_LAYOUT}, ${theme}"><title>${esc(title)}</title><style>${STYLE(assets.font)}</style></head>
<body><main>
${slides.map((svg, index) => `<section class="frame" id="slide-${index + 1}" aria-label="Slide ${index + 1} of ${slides.length}">${svg}</section>`).join("\n")}
</main>
<nav aria-label="Slides"><button id="prev" aria-label="Previous slide">‹</button><span id="count" aria-live="polite">1 / ${slides.length}</span><button id="next" aria-label="Next slide">›</button></nav>
<script>${SCRIPT}</script></body></html>
`;
    return { html, slides: slides.length, titles: slides.map(svg => /aria-label="([^"]*)"/.exec(svg)[1]) };
}
