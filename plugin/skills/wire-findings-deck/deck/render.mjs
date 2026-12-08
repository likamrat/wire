// Renders a findings deck (collect.mjs) as one self-contained HTML file in WIRE's report style: Asta Sans,
// WIRE's report-facing light tokens (web/tokens.mjs), Lucide icons and the Magenta Human Path lockup. Slides are
// 1600 x 900 SVG. A slide whose evidence is empty is left out rather than filled with something to say.
import { readFile } from "node:fs/promises";

const ASSETS = new URL("./assets/", import.meta.url);
const W = 1600, H = 900, L = 88, R = W - 88;
// WIRE's report-facing light tokens (web/tokens.mjs `light`), never its screen tokens.
export const REPORT_TOKENS = Object.freeze({ page: "#f4f5f9", paper: "#ffffff", canvas: "#eceef5", ink: "#222635", muted: "#515767",
    rule: "#cdd2df", success: "#086d7c", failure: "#a14d16" });
// The lockup's own magenta (assets/wire-brand.json light palette), for the brand mark, icons and the one accent rule.
export const BRAND = Object.freeze({ low: "#8f2966", high: "#c6398d" });
// WIRE's service icons (web/icon-roles.mjs serviceIconSources), by service category.
export const SERVICE_ICONS = Object.freeze({ Mail: "mail", Calendar: "calendar", Files: "folder", Teams: "users-round", People: "user-round",
    Tasks: "list-todo", Notes: "notebook", Directory: "network", Search: "search", Discovery: "book-open", Copilot: "message-circle",
    "Multiple workloads": "grid-2x2", "Platform metadata": "code-xml", Unknown: "circle-question-mark" });
const KIND_ICONS = { timeout: "clock", access: "shield-alert", delivery: "unplug", service: "octagon-alert", invalid: "circle-x", unknown: "circle-alert" };
const c = REPORT_TOKENS;

// Who a "good" or "weak" service is, stated on the slide so the reader knows the rule.
export const RULES = Object.freeze({ goodCalls: 10, goodPercent: 90, weakCalls: 5, weakPercent: 80, burstDays: 3 });

const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayLabel = day => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const rangeLabel = (from, to) => from.slice(0, 4) === to.slice(0, 4)
    ? `${dayLabel(from)} to ${dayLabel(to)}, ${to.slice(0, 4)}` : `${dayLabel(from)}, ${from.slice(0, 4)} to ${dayLabel(to)}, ${to.slice(0, 4)}`;
const listOf = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const opLabel = item => item.operation ? `${item.tool} ${item.operation}` : item.tool;
// The shortest form of what WIRE recorded for a failure: its code, HTTP status or MCP error, else its error text.
export function reasonOf(group, max = 70) {
    if (group.codes?.length) return `code ${group.codes.join(", ")}`;
    if (group.httpStatus) return `HTTP ${group.httpStatus}`;
    if (group.recordedAs && !/message only/i.test(group.recordedAs)) return group.recordedAs;
    const text = cleanRecorded(group.recorded);
    const mcp = /MCP error (\d+)/.exec(text);
    if (mcp) return `MCP error ${mcp[1]}`;
    const status = /HTTP (\d{3})/.exec(text);
    if (status) return `HTTP ${status[1]}`;
    const code = /error code (\w+)/i.exec(text);
    if (code) return `code ${code[1]}`;
    if (!text) return "no error text or code recorded";
    return text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : text;
}
// Failure groups by the error WIRE recorded, largest first, each with every tool or operation that got it.
export function errorsOf(groups) {
    const byText = new Map();
    for (const group of groups) {
        const recorded = cleanRecorded(group.recorded) || reasonOf(group);
        const entry = byText.get(recorded) ?? { recorded, reason: reasonOf(group), places: [], tools: [], calls: 0, kind: group.kind };
        if (!entry.places.includes(opLabel(group))) entry.places.push(opLabel(group));
        if (!entry.tools.includes(group.tool)) entry.tools.push(group.tool);
        entry.calls += group.count;
        byText.set(recorded, entry);
    }
    return [...byText.values()].sort((a, z) => z.calls - a.calls);
}
// One error named in a line: where it happened and what WIRE recorded, by its code when it has one.
const named = entry => `${entry.tools.length > 2 ? `${entry.tools.length} tools` : entry.places.join(", ")}: ${entry.reason}${entry.calls > 1 ? ` (${entry.calls} calls)` : ""}`;
// WIRE's recorded error without the MCP server's internal ID or a support request ID, which mean nothing on a slide.
export const cleanRecorded = text => String(text ?? "").replace(/^MCP server '[^']*':\s*/, "").replace(/\s*Work IQ request ID for support: [^\s.]+\.?/g, "").trim();

// Greedy wrap by an estimated glyph width (Asta Sans averages about half an em); the deck check measures the result.
function wrap(value, width, px, em = 0.52) {
    const per = Math.max(8, Math.floor(width / (px * em))), lines = [];
    let line = "";
    for (const word of String(value).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (next.length <= per) { line = next; continue; }
        if (line) lines.push(line);
        line = word.length > per ? `${word.slice(0, per - 1)}…` : word;
    }
    if (line) lines.push(line);
    return lines;
}
const clip = (value, width, px, em = 0.47) => {
    const per = Math.max(8, Math.floor(width / (px * em))), text = String(value);
    return text.length <= per ? text : `${text.slice(0, per - 1).replace(/\s+\S*$/, "")}…`;
};

export async function loadAssets() {
    const [font, logo, icons] = await Promise.all([readFile(new URL("asta-sans-latin-variable.woff2", ASSETS)),
        readFile(new URL("wire-logo.svg", ASSETS), "utf8"), readFile(new URL("icons.json", ASSETS), "utf8")]);
    return { font: font.toString("base64"), logo, glyphs: JSON.parse(icons).glyphs };
}

function kit(assets, id) {
    const t = (x, y, value, cls, { anchor = "start", color = c.ink, max } = {}) =>
        `<text x="${x}" y="${y}" class="${cls}" fill="${color}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${max ? ` data-max="${max}"` : ""}>${value}</text>`;
    const icon = (name, x, y, size = 24, color = BRAND.low) => {
        const glyph = assets.glyphs[name] ?? assets.glyphs["circle-alert"];
        const inner = glyph.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
        return `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</g>`;
    };
    const logo = (x, y, height, key) => {
        const inner = assets.logo.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")
            .replace(/<title[^>]*>.*?<\/title>|<desc[^>]*>.*?<\/desc>|<style>.*?<\/style>/gs, "")
            .replace(/id="([^"]+)"/g, `id="${id}-${key}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}-${key}-$1)`);
        return `<svg x="${x}" y="${y}" width="${height * 402 / 82}" height="${height}" viewBox="0 0 402 82" aria-hidden="true">${inner}</svg>`;
    };
    const caps = (x, y, value, options = {}) => t(x, y, esc(String(value).toUpperCase()), "caps", { color: c.muted, ...options });
    return {
        t, icon, logo, caps,
        panel: (x, y, w, h, edge = c.rule) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${c.paper}" stroke="${edge}" stroke-width="1.25"/>`,
        well: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${c.page}"/>`,
        bar: (x, y, w, h, ok, fail) => {
            const total = ok + fail, okW = total ? w * ok / total : 0, gap = ok && fail ? 2 : 0;
            return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${c.canvas}"/>`
                + (ok ? `<rect x="${x}" y="${y}" width="${Math.max(okW - gap, h)}" height="${h}" rx="${h / 2}" fill="${c.success}"/>` : "")
                + (fail ? `<rect x="${x + okW + gap}" y="${y}" width="${Math.max(w - okW - gap, h)}" height="${h}" rx="${h / 2}" fill="${c.failure}"/>` : "");
        },
        header: kicker => [logo(L, 60, 30, "head"), `<rect x="${L + 147 + 22}" y="62" width="1.5" height="26" fill="${c.rule}"/>`,
            caps(L + 147 + 46, 81, kicker, { color: c.ink })].join(""),
        svg: (label, body) => `<svg class="slide" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`
            + `<rect width="${W}" height="${H}" fill="${c.page}"/>${body.join("\n")}</svg>`,
    };
}

function cover(f, k, timeZoneLabel) {
    const lh = 96, lw = lh * 402 / 82, b = [];
    b.push(k.logo((W - lw) / 2, 236, lh, "cover"));
    b.push(k.t(W / 2, 438, "My Work IQ findings", "title0", { anchor: "middle" }));
    b.push(`<rect x="${W / 2 - 28}" y="476" width="56" height="2" rx="1" fill="${BRAND.high}"/>`);
    b.push(k.t(W / 2, 540, esc(`${rangeLabel(f.period.from, f.period.to)} · ${timeZoneLabel}`), "lede", { anchor: "middle", color: c.muted }));
    if (f.totals) b.push(k.t(W / 2, 582, esc(`${f.totals.calls.toLocaleString("en-US")} Work IQ tool calls${f.interactions ? ` in ${f.interactions.toLocaleString("en-US")} interactions` : ""}`), "lede", { anchor: "middle", color: c.muted }));
    b.push(k.caps(W / 2, 804, `Recorded by WIRE on this computer · No prompt text${f.visibleOnly ? " · Visible activity only" : ""}`, { anchor: "middle" }));
    return k.svg("My Work IQ findings", b);
}

function glance(f, k) {
    const b = [k.header("At a glance")];
    const change = f.change;
    const hero = change == null ? `${f.totals.successPercent}% of Work IQ calls succeeded`
        : change <= -1 ? "Work IQ calls succeeded less often than before"
        : change >= 1 ? "Work IQ calls succeeded more often than before" : "Work IQ calls succeeded about as often as before";
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    b.push(k.t(L, 242, esc(`${f.totals.calls.toLocaleString("en-US")} Work IQ tool calls${f.interactions ? ` in ${f.interactions.toLocaleString("en-US")} interactions` : ""}, ${rangeLabel(f.period.from, f.period.to)}.`), "lede", { color: c.muted, max: R }));
    const cards = [{ glyph: "circle-check", label: "Succeeded", stat: `${f.totals.successPercent}%`,
        lines: [`(${f.totals.succeeded} of ${f.totals.calls} Work IQ tool calls)`],
        note: f.baseline && change != null ? `${change === 0 ? "The same as" : `${Math.abs(change)} points ${change < 0 ? "lower" : "higher"} than`} ${rangeLabel(f.baseline.from, f.baseline.to).replace(/, \d{4}$/, "")} (${f.baseline.successPercent}%)` : null }];
    if (f.problems) cards.push({ glyph: "triangle-alert", label: "Interactions with a problem", stat: f.problems.phrase.split(" ")[0],
        lines: [f.problems.phrase.slice(f.problems.phrase.indexOf("("))], edge: BRAND.high });
    const follow = f.after?.followUp, later = f.after?.completedLater;
    if (follow) cards.push({ glyph: "user-round", label: "You followed up", stat: follow.split(" ")[0],
        lines: [`${follow.slice(follow.indexOf("(")).replace(/\)$/, " with a problem)")} in the same request`],
        note: later ? `In ${later.split(" (")[0]} (${later.split(" (")[1].replace(/ interactions\)$/, ")")}, a later call to the same tool and operation completed` : null });
    const gap = 28, w = (R - L - gap * (cards.length - 1)) / cards.length, y = 286, h = 420, p = 36;
    cards.forEach((card, index) => {
        const x = L + index * (w + gap);
        b.push(k.panel(x, y, w, h, card.edge), k.icon(card.glyph, x + p, y + 34, 26), k.caps(x + p + 40, y + 54, card.label, { color: c.ink, max: x + w - 20 }));
        b.push(k.t(x + p, y + 180, esc(card.stat), "big", { max: x + w - 20 }));
        let line = y + 236;
        for (const text of card.lines) for (const part of wrap(text, w - 2 * p, 22)) { b.push(k.t(x + p, line, esc(part), "name", { max: x + w - 20 })); line += 30; }
        if (card.note) { line += 14; for (const part of wrap(card.note, w - 2 * p, 18)) { b.push(k.t(x + p, line, esc(part), "small", { color: c.muted, max: x + w - 20 })); line += 26; } }
    });
    const notes = [f.unreadChats, "A completed call isn't necessarily a correct answer: WIRE records what happened, not whether the answer was right."].filter(Boolean);
    notes.forEach((note, index) => {
        b.push(k.icon("info", L, 738 + index * 40, 20, c.muted), k.t(L + 32, 755 + index * 40, esc(note), "detail", { color: c.muted, max: R }));
    });
    return k.svg(`At a glance: ${hero}`, b);
}

function good(f, k) {
    const held = f.services.filter(s => !["Multiple workloads", "Unknown"].includes(s.category) && s.calls >= RULES.goodCalls && s.successPercent >= RULES.goodPercent)
        .sort((a, z) => z.successPercent - a.successPercent || z.calls - a.calls).slice(0, 6);
    if (!held.length) return null;
    const b = [k.header("The good")];
    const hero = held.length === 1 ? `${held[0].label} held up` : `${plural(held.length, "service")} held up`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    b.push(k.t(L, 242, esc(`Services with ${RULES.goodCalls} or more calls that succeeded at least ${RULES.goodPercent}% of the time.`), "lede", { color: c.muted, max: R }));
    const top = 286, rh = 82, h = 76 + held.length * rh;
    b.push(k.panel(L, top, R - L, h));
    b.push(k.caps(L + 400, top + 44, "Succeeded and failed calls"), k.caps(R - 330, top + 44, "Succeeded", { anchor: "end" }), k.caps(R - 40, top + 44, "Typical call", { anchor: "end" }));
    held.forEach((s, i) => {
        const y = top + 66 + i * rh;
        if (i) b.push(`<rect x="${L + 32}" y="${y - 4}" width="${R - L - 64}" height="1" fill="${c.rule}"/>`);
        b.push(k.icon(SERVICE_ICONS[s.category] ?? "circle-question-mark", L + 36, y + 24, 26), k.t(L + 82, y + 46, esc(s.label), "name", { max: L + 380 }));
        b.push(k.bar(L + 400, y + 32, 420, 14, s.succeeded, s.failed));
        b.push(k.t(R - 330, y + 46, `<tspan class="strong">${s.successPercent}%</tspan> <tspan fill="${c.muted}">(${s.succeeded} of ${s.calls})</tspan>`, "name", { anchor: "end" }));
        b.push(k.t(R - 40, y + 46, esc(s.typical ?? "—"), "name", { anchor: "end" }));
    });
    const legendY = top + h + 44;
    b.push(`<rect x="${L}" y="${legendY - 12}" width="14" height="14" rx="7" fill="${c.success}"/>`, k.t(L + 24, legendY, "Succeeded", "detail", { color: c.muted }));
    b.push(`<rect x="${L + 150}" y="${legendY - 12}" width="14" height="14" rx="7" fill="${c.failure}"/>`, k.t(L + 174, legendY, "Failed", "detail", { color: c.muted }));
    b.push(k.t(L + 270, legendY, "Typical call: the median time a call took.", "detail", { color: c.muted }));
    return k.svg(`The good: ${hero}`, b);
}

function bad(f, k) {
    if (!f.kinds.length || !f.totals?.failed) return null;
    const b = [k.header("The bad")];
    const pct = f.failedPhrase.split(" ")[0];
    const hero = f.kinds.length === 1 ? `${pct} of calls failed, all one way` : `${pct} of calls failed, in ${f.kinds.length} different ways`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    b.push(k.t(L, 242, esc(`${f.failedPhrase} failed. One row per kind of failure, with the errors WIRE recorded.`), "lede", { color: c.muted, max: R }));
    const shown = f.kinds.length > 6 ? f.kinds.slice(0, 5) : f.kinds;
    // Every error of each kind is named by what WIRE recorded: a kind with one error keeps its whole text, several are listed by code.
    const width = R - L - 110;
    const detail = kind => {
        const errors = errorsOf(f.failureGroups.filter(group => group.kind === kind.kind));
        if (!errors.length) return [];
        const text = errors.length === 1 ? `${errors[0].places.join(", ")}: ${errors[0].recorded}` : errors.map(named).join(" · ");
        return wrap(text, width, 17, 0.5);
    };
    const rows = shown.map(kind => ({ kind, lines: detail(kind) }));
    const gap = 8, room = 846 - 276 - gap * (rows.length - 1);
    let most = 3;
    while (most > 1 && rows.reduce((sum, row) => sum + 54 + Math.min(row.lines.length, most) * 23, 0) > room) most--;
    let y = 276;
    for (const { kind, lines } of rows) {
        const kept = lines.length > most ? [...lines.slice(0, most - 1), clip(lines.slice(most - 1).join(" "), width, 17)] : lines;
        const h = 54 + kept.length * 23;
        b.push(k.panel(L, y, R - L, h), k.icon(KIND_ICONS[kind.kind] ?? "circle-alert", L + 26, y + 18, 26));
        b.push(k.t(L + 70, y + 38, `<tspan class="strong">${esc(kind.label)}</tspan><tspan dx="14" fill="${c.muted}">${esc(kind.tools.map(item => `${item.tool} ${item.calls}`).join(" · "))}</tspan>`, "name", { max: R - 190 }));
        b.push(k.t(R - 28, y + 38, esc(plural(kind.calls, "call")), "name", { anchor: "end" }));
        kept.forEach((line, j) => b.push(k.t(L + 70, y + 64 + j * 23, esc(line), "small", { color: c.muted, max: R - 28 })));
        y += h + gap;
    }    if (shown.length < f.kinds.length) {
        const rest = f.kinds.slice(5), y = top + 5 * (h + gap);
        b.push(k.panel(L, y, R - L, h), k.icon("circle-alert", L + 26, y + 22, 26));
        b.push(k.t(L + 70, y + 41, `<tspan class="strong">${plural(rest.length, "more kind")}</tspan><tspan dx="14" fill="${c.muted}">${esc(rest.map(item => item.label).join(" · "))}</tspan>`, "name", { max: R - 190 }));
        b.push(k.t(R - 28, y + 41, esc(plural(rest.reduce((sum, item) => sum + item.calls, 0), "call")), "name", { anchor: "end" }));
    }
    return k.svg(`The bad: ${hero}`, b);
}

// The days most failed calls fell on, when a few days hold at least half of them.
export function burstsOf(f) {
    const failed = f.totals?.failed ?? 0;
    if (!failed) return null;
    const ranked = f.days.filter(day => day.failedCalls >= 2).sort((a, z) => z.failedCalls - a.failedCalls || a.date.localeCompare(z.date)).slice(0, RULES.burstDays);
    const sum = ranked.reduce((total, day) => total + day.failedCalls, 0);
    return ranked.length && sum * 2 >= failed && ranked.length < f.days.filter(day => day.failedCalls).length
        ? { days: ranked.sort((a, z) => a.date.localeCompare(z.date)), calls: sum, of: failed } : null;
}

function when(f, k) {
    const bursts = burstsOf(f);
    if (!bursts) return null;
    const b = [k.header("When it went wrong")];
    const hero = `Most failures came on ${plural(bursts.days.length, "day")}`;
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    const share = `${Math.round(bursts.calls / bursts.of * 1000) / 10}% (${bursts.calls} of ${bursts.of} failed calls)`;
    b.push(k.t(L, 242, esc(`${share} were on ${listOf(bursts.days.map(day => dayLabel(day.date)))}.`), "lede", { color: c.muted, max: R }));
    // Failed calls per day, every day of the period, from zero.
    const top = 300, ch = 180, x0 = L + 40, x1 = R - 16, most = Math.max(...f.days.map(day => day.failedCalls), 1);
    const step = (x1 - x0) / f.days.length, bw = Math.max(4, Math.min(30, step * 0.62));
    b.push(k.panel(L, top - 34, R - L, ch + 104), k.caps(L + 24, top - 4, "Failed calls per day"));
    b.push(`<rect x="${x0 - 8}" y="${top + ch}" width="${x1 - x0 + 16}" height="1.25" fill="${c.rule}"/>`);
    const burstSet = new Set(bursts.days.map(day => day.date)), labels = [];
    f.days.forEach((day, i) => {
        const x = x0 + i * step + (step - bw) / 2, hgt = day.failedCalls / most * (ch - 40);
        if (day.failedCalls) b.push(`<rect x="${x}" y="${top + ch - hgt}" width="${bw}" height="${hgt}" rx="3" fill="${c.failure}" opacity="${burstSet.has(day.date) ? 1 : 0.55}"/>`,
            k.t(x + bw / 2, top + ch - hgt - 10, String(day.failedCalls), "small strong", { anchor: "middle" }));
        if (i === 0 || i === f.days.length - 1 || burstSet.has(day.date)) labels.push({ x: x + bw / 2, text: dayLabel(day.date) });
    });
    // Date labels that would touch drop to a second row.
    let last = -Infinity;
    for (const label of labels) {
        const row = label.x - last < 76 ? 1 : 0;
        b.push(k.t(label.x, top + ch + 28 + row * 22, esc(label.text), "small", { anchor: "middle", color: c.muted }));
        if (!row) last = label.x;
    }
    // What WIRE recorded on each of those days, from the failures that happened only that day.
    const cardsTop = 574, gap = 24, w = (R - L - gap * (bursts.days.length - 1)) / bursts.days.length, hc = 300;
    const kindLabel = kind => f.kindLabels?.[kind] ?? f.kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    bursts.days.forEach((day, i) => {
        const x = L + i * (w + gap), label = dayLabel(day.date);
        b.push(k.panel(x, cardsTop, w, hc), k.icon("calendar-days", x + 24, cardsTop + 22, 22));
        b.push(k.t(x + 58, cardsTop + 40, `<tspan class="strong">${esc(label)}</tspan><tspan dx="10" fill="${c.muted}">${esc(plural(day.failedCalls, "failed call"))}</tspan>`, "name", { max: x + w - 16 }));
        const own = f.failureGroups.filter(group => group.when === label), all = errorsOf(own);
        // Failures WIRE dates as a range that includes this day: some of their calls were this day, so they're named too.
        const at = f.days.findIndex(item => item.date === day.date);
        const spanning = f.failureGroups.filter(group => {
            const [first, last] = String(group.when ?? "").split("–");
            if (!last) return false;
            const from = f.days.findIndex(item => dayLabel(item.date) === first), to = f.days.findIndex(item => dayLabel(item.date) === last);
            return from >= 0 && to >= 0 && from <= at && at <= to;
        });
        const counted = own.reduce((sum, group) => sum + group.count, 0), spread = day.failedCalls - counted;
        // Every error that day is named by what WIRE recorded. When there's room, each gets its recorded text in full;
        // otherwise each gets one line with its code, so none is folded into a count.
        const span = spanning.map(group => `${opLabel(group)}: ${reasonOf(group, 50)} (${group.when})`);
        const spanHead = spread > 0 ? `Plus ${plural(spread, "call")} from failures that ran over several days${span.length ? ":" : "."}` : null;
        const spanLines = spread > 0 ? [...wrap(spanHead, w - 48, 15.5, 0.47), ...span.flatMap(line => wrap(line, w - 48, 15.5, 0.47))] : [];
        const linesOf = (entry, room) => {
            const lines = wrap(entry.recorded, w - 48, 15.5, 0.47);
            return lines.length > room ? [...lines.slice(0, room - 1), clip(lines.slice(room - 1).join(" "), w - 48, 15.5)] : lines;
        };
        const roomFor = n => n === 1 ? 4 : n === 2 ? 2 : 1;
        const fullHeight = all.length <= 3 ? all.reduce((sum, entry) => sum + 34 + (linesOf(entry, roomFor(all.length)).length + (entry.tools.length > 2 ? 1 : 0)) * 21, 0) : Infinity;
        let y = cardsTop + 82;
        const bottom = cardsTop + hc - 16 - spanLines.length * 21;
        if (y + fullHeight - 20 <= bottom) {
            for (const entry of all) {
                const head = `${kindLabel(entry.kind)} · ${entry.tools.length > 1 ? `${entry.tools.length} tools` : entry.tools[0]} · ${plural(entry.calls, "call")}`;
                b.push(k.t(x + 24, y, esc(clip(head, w - 48, 18, 0.5)), "small strong", { max: x + w - 16 }));
                const kept = linesOf(entry, roomFor(all.length));
                kept.forEach((line, j) => b.push(k.t(x + 24, y + 24 + j * 21, esc(line), "tiny", { color: c.muted, max: x + w - 16 })));
                if (entry.tools.length > 2) b.push(k.t(x + 24, y + 24 + kept.length * 21, esc(clip(entry.tools.join(", "), w - 48, 15.5)), "tiny", { color: c.muted, max: x + w - 16 }));
                y += 34 + (kept.length + (entry.tools.length > 2 ? 1 : 0)) * 21;
            }
        } else {
            // One entry per error: its kind, then the tool and what WIRE recorded, wrapped rather than cut.
            y -= 6;
            for (const entry of all) {
                const label = kindLabel(entry.kind), where = entry.tools.length > 2 ? `${entry.tools.length} tools` : entry.tools.join(", ");
                const lines = wrap(`${label} · ${where}: ${entry.reason}${entry.calls > 1 ? ` (${entry.calls} calls)` : ""}`, w - 48, 15.5, 0.5);
                lines.forEach((line, j) => b.push(k.t(x + 24, y + j * 20, j ? esc(line) : `<tspan class="strong">${esc(label)}</tspan><tspan fill="${c.muted}">${esc(line.slice(label.length))}</tspan>`, "tiny", { color: c.muted, max: x + w - 16 })));
                y += lines.length * 20 + 4;
            }
        }
        spanLines.forEach((line, j) => b.push(k.t(x + 24, cardsTop + hc - 22 - (spanLines.length - 1 - j) * 21, esc(line), "tiny", { color: j === 0 ? c.ink : c.muted, max: x + w - 16 })));    });
    return k.svg(`When it went wrong: ${hero}`, b);
}

function ugly(f, k) {
    const weak = f.services.filter(s => !["Multiple workloads", "Unknown"].includes(s.category) && s.calls >= RULES.weakCalls && s.successPercent < RULES.weakPercent)
        .sort((a, z) => a.successPercent - z.successPercent || z.calls - a.calls).slice(0, 3);
    const stuck = f.patterns.filter(item => /^no later call/i.test(item.severityWhy ?? ""));
    if (!weak.length && !stuck.length) return null;
    const b = [k.header("The ugly")];
    const hero = weak.length ? `${listOf(weak.map(s => s.label))} ${weak.length === 1 ? "was" : "were"} the weakest` : "Problems that didn't recover";
    b.push(k.t(L, 190, esc(hero), "hero", { max: R }));
    b.push(k.t(L, 242, esc(weak.length ? `Services with ${RULES.weakCalls} or more calls that succeeded less than ${RULES.weakPercent}% of the time, and the problems behind them.`
        : "No later call to the same tool and operation completed after these."), "lede", { color: c.muted, max: R }));
    const kindLabel = kind => f.kindLabels?.[kind] ?? f.kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    const top = 286, gap = 28, hc = stuck.length ? 418 : 500;
    if (weak.length) {
        const w = (R - L - gap * (weak.length - 1)) / weak.length, p = 34;
        weak.forEach((s, i) => {
            const x = L + i * (w + gap);
            b.push(k.panel(x, top, w, hc, BRAND.high), k.icon(SERVICE_ICONS[s.category] ?? "circle-question-mark", x + p, top + 30, 26));
            b.push(k.caps(x + p + 40, top + 50, s.label, { color: c.ink, max: x + w - 16 }));
            b.push(k.t(x + p, top + 132, `${s.successPercent}%`, "big"));
            b.push(k.t(x + p, top + 170, esc(`(${s.succeeded} of ${s.calls} calls) succeeded`), "point", { max: x + w - 16 }));
            b.push(`<rect x="${x + p}" y="${top + 190}" width="${w - 2 * p}" height="1" fill="${c.rule}"/>`);
            // Each problem by its kind, where it happened and what WIRE recorded; a service with more than three names the rest below.
            const own = f.patterns.filter(item => item.service === s.label).sort((a, z) => z.calls - a.calls);
            const full = own.length > 3 ? own.slice(0, 2) : own, rest = own.slice(full.length);
            full.forEach((item, j) => {
                const y = top + 224 + j * 66, isStuck = stuck.includes(item);
                b.push(k.icon(KIND_ICONS[item.kind] ?? "circle-alert", x + p, y - 18, 22, isStuck ? c.failure : c.muted));
                b.push(k.t(x + p + 34, y, `<tspan class="strong">${esc(kindLabel(item.kind))}</tspan><tspan dx="10" fill="${c.muted}">${esc(plural(item.calls, "call"))} · ${esc(item.when ?? "")}</tspan>`, "small", { max: x + w - 16 }));
                b.push(k.t(x + p + 34, y + 22, esc(clip(opLabel(item), w - 2 * p - 34, 15.5)), "tiny", { color: isStuck ? c.failure : c.muted, max: x + w - 16 }));
                b.push(k.t(x + p + 34, y + 42, esc(clip(reasonOf(item, 60), w - 2 * p - 34, 15.5)), "tiny", { color: isStuck ? c.failure : c.muted, max: x + w - 16 }));
            });
            if (rest.length) wrap(`Also ${rest.map(item => `${opLabel(item)}: ${reasonOf(item, 40)} (${plural(item.calls, "call")})`).join(" · ")}.`, w - 2 * p, 15.5, 0.47).slice(0, 3)
                .forEach((line, j) => b.push(k.t(x + p, top + 224 + 2 * 66 + j * 21, esc(line), "tiny", { color: c.ink, max: x + w - 16 })));
        });
    }    if (stuck.length) {
        const y = weak.length ? top + hc + 26 : top;
        const names = wrap(stuck.map(item => `${opLabel(item)}: ${reasonOf(item, 50)} (${item.when})`).join(" · "), R - L - 100, 17, 0.47);
        b.push(k.panel(L, y, R - L, 68 + names.length * 24, BRAND.high), k.icon("rotate-ccw", L + 28, y + 30, 24, c.failure));
        b.push(k.t(L + 70, y + 41, `<tspan class="strong">${esc(`No later call completed after ${plural(stuck.length, "problem")}`)}</tspan>${weak.length && stuck.some(item => weak.some(s => s.label === item.service)) ? `<tspan dx="12" fill="${c.muted}">marked in orange above</tspan>` : ""}`, "name", { max: R - 24 }));
        names.forEach((line, j) => b.push(k.t(L + 70, y + 70 + j * 24, esc(line), "small", { color: c.muted, max: R - 24 })));
    }    return k.svg(`The ugly: ${hero}`, b);
}

const STYLE = font => `
@font-face{font-family:"Asta Sans";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:300 800;font-display:block}
*{box-sizing:border-box}
html{background:${c.canvas};color:${c.ink};font-family:"Asta Sans",system-ui,sans-serif}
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
.caps{font-size:14.5px;font-weight:600;letter-spacing:.14em}
nav{position:fixed;inset:auto 0 0 0;display:flex;justify-content:center;gap:14px;align-items:center;padding:12px;background:${c.paper};border-top:1px solid ${c.rule};font-size:15px}
nav button{font:inherit;color:${c.ink};background:${c.paper};border:1px solid ${c.rule};border-radius:6px;min-width:44px;min-height:36px;cursor:pointer}
nav button:focus-visible{outline:2px solid ${BRAND.low};outline-offset:2px}
@media print{@page{size:1600px 900px;margin:0}html{background:#fff}main{display:block;padding:0}nav{display:none}.frame{width:1600px;height:900px;border-radius:0;box-shadow:none;break-after:page}}
`;

const SCRIPT = `
const frames=[...document.querySelectorAll(".frame")],count=document.querySelector("#count");
let at=0;const go=i=>{at=Math.max(0,Math.min(frames.length-1,i));frames[at].scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});count.textContent=(at+1)+" / "+frames.length};
const seen=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){at=frames.indexOf(e.target);count.textContent=(at+1)+" / "+frames.length}},{threshold:.6});frames.forEach(f=>seen.observe(f));
document.querySelector("#prev").onclick=()=>go(at-1);document.querySelector("#next").onclick=()=>go(at+1);
addEventListener("keydown",e=>{if(["ArrowRight","PageDown"," "].includes(e.key)){e.preventDefault();go(at+1)}if(["ArrowLeft","PageUp"].includes(e.key)){e.preventDefault();go(at-1)}if(e.key==="Home")go(0);if(e.key==="End")go(frames.length-1)});
`;

export function renderDeck(findings, assets, { timeZoneLabel = findings.period.timeZone } = {}) {
    if (!findings.totals) throw new Error("WIRE recorded no Work IQ tool calls in this period, so there's nothing for a deck to show.");
    const slides = [cover(findings, kit(assets, "s0"), timeZoneLabel), glance(findings, kit(assets, "s1")), good(findings, kit(assets, "s2")),
        bad(findings, kit(assets, "s3")), when(findings, kit(assets, "s4")), ugly(findings, kit(assets, "s5"))].filter(Boolean);
    const title = `My Work IQ findings, ${rangeLabel(findings.period.from, findings.period.to)}`;
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="WIRE findings deck"><title>${esc(title)}</title><style>${STYLE(assets.font)}</style></head>
<body><main>
${slides.map((svg, index) => `<section class="frame" id="slide-${index + 1}" aria-label="Slide ${index + 1} of ${slides.length}">${svg}</section>`).join("\n")}
</main>
<nav aria-label="Slides"><button id="prev" aria-label="Previous slide">‹</button><span id="count" aria-live="polite">1 / ${slides.length}</span><button id="next" aria-label="Next slide">›</button></nav>
<script>${SCRIPT}</script></body></html>
`;
    return { html, slides: slides.length, titles: slides.map(svg => /aria-label="([^"]*)"/.exec(svg)[1]) };
}
