// Builds every document diagram (README overview, Architecture and plugin guide) in one style: the Work IQ keynote look,
// without textures, with one type scale.
// Usage: node scripts/build-doc-diagrams.mjs [--out=<dir>]
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = new URL("../", import.meta.url);
const args = process.argv.slice(2);
if (args.some(value => !value.startsWith("--out="))) throw new TypeError("Usage: node scripts/build-doc-diagrams.mjs [--out=<dir>]");
const outArg = args.at(-1)?.slice("--out=".length);
const out = outArg ? pathToFileURL(outArg.replace(/[\\/]?$/, "/")) : new URL("docs/images/", root);

const read = path => readFile(new URL(path, root), "utf8");
const font = (await readFile(new URL("assets/fonts/asta-sans-latin-variable.woff2", root))).toString("base64");
const ofl = (await read("assets/fonts/OFL.txt")).replace(/-{2,}/g, match => "=".repeat(match.length));
const glyphs = JSON.parse(await read("assets/react-icons-lucide.json")).glyphs;
const wireIcons = { light: await read("assets/wire-icon.svg"), dark: await read("assets/wire-icon-dark.svg") };

// One type scale for every document diagram.
const TYPE = `
.name{font-size:17px;font-weight:600}
.statement{font-size:17px;font-weight:400}
.item{font-size:14.5px;font-weight:400}
.body{font-size:14.5px;font-weight:400}
.caps{font-size:12px;font-weight:600;letter-spacing:1.8px}`;

const palettes = {
    light: {
        bg0: "#ffffff", bg1: "#eef0f4", ink: "#1b1d22", muted: "#5a6070", panel: "#ffffff",
        row: ["#fafbfc", "#f1f3f6"], rowEdge: "#1b1d2233", rule: "#1b1d222e", arrow: "#3b404c", shadow: 0.06,
    },
    dark: {
        bg0: "#25272d", bg1: "#111215", ink: "#f2f3f5", muted: "#a2a7b2", panel: "#16171b",
        row: ["#24262c", "#1c1e23"], rowEdge: "#ffffff38", rule: "#ffffff2e", arrow: "#d9dce3", shadow: 0.35,
    },
};
const rims = {
    light: { workiq: ["#8b5cf6", "#3b82f6"], copilot: ["#1a7f37", "#afb8c1"], wire: ["#c45c9c", "#eaaed0"], band: ["#3b82f6", "#0ea5e9"] },
    dark: { workiq: ["#c4b5fd", "#60a5fa"], copilot: ["#3fb950", "#e6edf3"], wire: ["#ea9fcd", "#f7cfe5"], band: ["#7aa8f8", "#56c8f5"] },
};

const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const widths = new Map();
const wanted = new Set();
function measure(text, cls) {
    const key = `${cls}\u0000${text}`;
    wanted.add(key);
    return widths.get(key) ?? text.length * 8.5;
}

function workiqMark(prefix) {
    // Vector rebuild of the Work IQ mark: three ribbons around a rounded hexagon ring.
    const cx = 50, cy = 55, R = 50, rc = 17, hole = 18;
    const rad = d => d * Math.PI / 180, polar = (deg, r) => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];
    const verts = [-90, -30, 30, 90, 150, 210].map(a => polar(a, R));
    const t = rc / R;
    let outer = "";
    verts.forEach((v, i) => {
        const p = verts[(i + 5) % 6], n = verts[(i + 1) % 6];
        const a = [v[0] + (p[0] - v[0]) * t, v[1] + (p[1] - v[1]) * t], b = [v[0] + (n[0] - v[0]) * t, v[1] + (n[1] - v[1]) * t];
        outer += `${i ? "L" : "M"}${a[0].toFixed(2)} ${a[1].toFixed(2)}Q${v[0].toFixed(2)} ${v[1].toFixed(2)} ${b[0].toFixed(2)} ${b[1].toFixed(2)}`;
    });
    const ring = `${outer}Z M${cx + hole} ${cy}A${hole} ${hole} 0 1 0 ${cx - hole} ${cy}A${hole} ${hole} 0 1 0 ${cx + hole} ${cy}Z`;
    const add = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
    const unit = deg => [Math.cos(rad(deg)), Math.sin(rad(deg))];
    const seams = [0, 120, 240].map(rot => ({ p: polar(180 + rot, hole), d: unit(-90 + rot), n: unit(rot) }));
    const angle = p => Math.atan2(p[1] - cy, p[0] - cx) * 180 / Math.PI;
    const region = (a, b) => {
        const fa = add(a.p, a.d, 120), fb = add(b.p, b.d, 120);
        const s = angle(fa);
        let e = angle(fb);
        while (e <= s) e += 360;
        const arc = [];
        for (let x = s + 15; x < e; x += 15) arc.push(polar(x, 160));
        return `M${[a.p, fa, ...arc, fb, b.p, [cx, cy]].map(p => p.map(n => n.toFixed(2)).join(" ")).join("L")}Z`;
    };
    const ribbons = [
        [[0, "#3e64be"], [0.45, "#478bd9"], [1, "#4fdcfb"]],
        [[0, "#5f4294"], [0.45, "#8660b5"], [1, "#d99bfb"]],
        [[0, "#1a72cf"], [0.5, "#5f7cdb"], [1, "#a983e6"]],
    ];
    const defs = [], body = [];
    ribbons.forEach((stops, i) => {
        const a = seams[i], b = seams[(i + 1) % 3];
        const g0 = add(a.p, a.d, 24), g1 = add(b.p, b.d, 24), s0 = add(a.p, a.d, 20), s1 = add(s0, a.n, 16);
        defs.push(`<clipPath id="${prefix}-w${i}"><path d="${region(a, b)}"/></clipPath>`,
            `<linearGradient id="${prefix}-g${i}" gradientUnits="userSpaceOnUse" x1="${g0[0]}" y1="${g0[1]}" x2="${g1[0]}" y2="${g1[1]}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`,
            `<linearGradient id="${prefix}-s${i}" gradientUnits="userSpaceOnUse" x1="${s0[0]}" y1="${s0[1]}" x2="${s1[0]}" y2="${s1[1]}"><stop offset="0" stop-color="#1b1f4d" stop-opacity=".5"/><stop offset="1" stop-color="#1b1f4d" stop-opacity="0"/></linearGradient>`);
        body.push(`<g clip-path="url(#${prefix}-w${i})"><path d="${ring}" fill="url(#${prefix}-g${i})" fill-rule="evenodd"/><path d="${ring}" fill="url(#${prefix}-s${i})" fill-rule="evenodd"/></g>`);
    });
    return `<defs>${defs.join("")}</defs>${body.join("")}`;
}

function kit(theme, id) {
    const c = palettes[theme], rim = rims[theme], dark = theme === "dark";
    const defs = [];
    for (const [name, [a, b]] of Object.entries(rim)) {
        defs.push(`<linearGradient id="${id}-rim-${name}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`);
    }
    defs.push(`<radialGradient id="${id}-bg" cx=".55" cy=".35" r=".9"><stop offset="0" stop-color="${c.bg0}"/><stop offset="1" stop-color="${c.bg1}"/></radialGradient>`,
        `<linearGradient id="${id}-row" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.row[0]}"/><stop offset="1" stop-color="${c.row[1]}"/></linearGradient>`,
        `<filter id="${id}-blur" x="-25%" y="-80%" width="150%" height="260%"><feGaussianBlur stdDeviation="7"/></filter>`,
        `<filter id="${id}-drop" x="-15%" y="-20%" width="135%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="10" flood-color="#000000" flood-opacity="${c.shadow}"/></filter>`,
        `<marker id="${id}-head" viewBox="0 0 12 12" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M2 1.5 10 6 2 10.5 4.2 6Z" fill="${c.arrow}" stroke="${c.arrow}" stroke-width="1.2" stroke-linejoin="round"/></marker>`);
    const I = 24, G = 12;
    const fill = `url(#${id}-row)`;
    const k = {
        c, dark, I, G, defs, fill,
        text: (x, y, value, cls, { anchor = "start", color = c.ink } = {}) =>
            `<text x="${x}" y="${y}" class="${cls}" fill="${color}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`}>${esc(value)}</text>`,
        icon: (name, x, y, size = I, color = c.ink) => {
            const svg = glyphs[name];
            if (!svg) throw new Error(`Missing Lucide glyph ${name}`);
            const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
            return `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
        },
        wire: (x, y, size) => {
            const body = wireIcons[theme].replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")
                .replace(/<title[^>]*>.*?<\/title>|<desc[^>]*>.*?<\/desc>|<style>.*?<\/style>/gs, "")
                .replace(/id="([^"]+)"/g, `id="${id}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}-$1)`);
            return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 82 82" aria-hidden="true">${body}</svg>`;
        },
        workiq: (x, y, size) => `<svg x="${x}" y="${y - size * 0.05}" width="${size}" height="${size * 1.1}" viewBox="0 0 100 110" aria-hidden="true">${workiqMark(`${id}-wq`)}</svg>`,
        background: (w, h) => `<rect width="${w}" height="${h}" rx="18" fill="url(#${id}-bg)"/>`,
        // A soft rim glow and shadow under each panel; no fill texture.
        panel: (x, y, w, h, tone, r = 14) =>
            `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="url(#${id}-rim-${tone})" stroke-width="4" opacity="${dark ? 0.17 : 0.09}" filter="url(#${id}-blur)"/>`
            + `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c.panel}" filter="url(#${id}-drop)"/>`
            + `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="url(#${id}-rim-${tone})" stroke-width="1.5"/>`,
        row: (x, y, w, h, tone) =>
            `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${tone ? `url(#${id}-rim-${tone})` : c.rowEdge}" stroke-width="1.25"/>`,
        group: (x, y, w, h, caption) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="none" stroke="${c.rule}" stroke-width="1"/>`
            + k.text(x + w / 2, y + 26, caption.toUpperCase(), "caps", { anchor: "middle", color: c.muted }),
        heading: (cx, y, mark, label, color = rim.copilot[0]) => {
            const text = label.toUpperCase(), size = 20, gap = 10, x = cx - (size + gap + measure(text, "caps")) / 2;
            const glyph = mark === "wire" ? k.wire(x, y - size / 2, size) : k.icon(mark, x, y - size / 2, size, color);
            return glyph + k.text(x + size + gap, y + 4.5, text, "caps");
        },
        // An icon beside a name and optional secondary lines, with the icon centered on the text block.
        item: (x, cy, glyph, label, lines = []) => {
            const mark = glyph === "workiq" ? k.workiq(x, cy - I / 2, I) : k.icon(glyph, x, cy - I / 2, I);
            const base = cy + 6 - lines.length * 21 / 2;
            return mark + k.text(x + I + G, base, label, "name")
                + lines.map((line, j) => k.text(x + I + G, base + 21 * (j + 1), line, "body", { color: c.muted })).join("");
        },
        itemWidth: (label, lines = []) => I + G + Math.max(measure(label, "name"), ...lines.map(line => measure(line, "body"))),
        // Every box centers its icon and text, horizontally and vertically.
        // Every box centers its icon and text. Boxes in one column pass the column's width (`span`), so their
        // icons and text start at the same x instead of each box centering its own.
        unit: (x, y, w, h, glyph, label, lines = [], span = k.itemWidth(label, lines)) => k.item(x + (w - span) / 2, y + h / 2, glyph, label, lines),
        span: (...entries) => Math.max(...entries.map(([, label, lines]) => k.itemWidth(label, Array.isArray(lines) ? lines : []))),
        // Every arrow: one stroke, one head, the same rounded corner at each bend.
        arrow: (points, { both = false } = {}) => {
            const r = 10;
            let d = `M${points[0][0]} ${points[0][1]}`;
            for (let i = 1; i < points.length - 1; i++) {
                const [px, py] = points[i - 1], [x, y] = points[i], [nx, ny] = points[i + 1];
                const a = Math.min(r, Math.hypot(x - px, y - py) / 2), b = Math.min(r, Math.hypot(nx - x, ny - y) / 2);
                const ux = Math.sign(x - px), uy = Math.sign(y - py), vx = Math.sign(nx - x), vy = Math.sign(ny - y);
                d += ` L${x - ux * a} ${y - uy * a} Q${x} ${y} ${x + vx * b} ${y + vy * b}`;
            }
            const [ex, ey] = points.at(-1);
            d += ` L${ex} ${ey}`;
            return `<path d="${d}" fill="none" stroke="${c.arrow}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${both ? ` marker-start="url(#${id}-head)"` : ""} marker-end="url(#${id}-head)"/>`;
        },
        label: (x, y, value, anchor = "middle") => k.text(x, y, value.toUpperCase(), "caps", { anchor, color: c.muted }),
    };
    return k;
}

// Outer boxes side by side share their bottom edge, and a full-width band spans from the left box's left
// edge to the right box's right edge. Stacked boxes share both side edges.
function aligned(name, left, right, band, stacked = false) {
    const fail = what => { throw new Error(`${name}: ${what}`); };
    if (stacked) {
        if (left.x !== right.x || left.w !== right.w) fail("stacked boxes need the same left and right edges");
    } else if (Math.abs(left.y + left.h - (right.y + right.h)) > 0.01) fail("side-by-side boxes need the same bottom edge");
    if (band && (Math.abs(band.x - Math.min(left.x, right.x)) > 0.01
        || Math.abs(band.x + band.w - Math.max(left.x + left.w, right.x + right.w)) > 0.01)) fail("the band must span the boxes above it");
}

function shell(id, w, h, title, desc, k, body) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="${id}-title ${id}-desc">
<title id="${id}-title">${esc(title)}</title>
<desc id="${id}-desc">${typeof desc === "string" ? esc(desc) : desc.markup}</desc>
<!-- Generated by scripts/build-doc-diagrams.mjs. Edit the script, not this file.
Lucide icons (ISC), via React Icons (MIT), as bundled in assets/react-icons-lucide.json.
Asta Sans, embedded below:
${ofl} -->
<style>
@font-face{font-family:"Asta Sans";src:url("data:font/woff2;base64,${font}") format("woff2");font-weight:300 800;font-style:normal}
text{font-family:"Asta Sans","Segoe UI",Arial,sans-serif}${TYPE}
</style>
<defs>
${k.defs.join("\n")}
</defs>
${body.join("\n")}
</svg>
`;
}

const overviewDesc = "GitHub Copilot's app and CLI call Work IQ and record the calls and results; they are WIRE's data sources. Your WIRE instance reads that history read-only and keeps a copy of your Work IQ activity, which Analyze, Trends, Compare and Reports use. The WIRE plugin inside GitHub Copilot queries your WIRE instance. It's private to you: your WIRE instance keeps your Work IQ activity local.";
const runtimeDesc = "In a WIRE instance, the browser accesses one local Node server. Its collection, analysis, Search and report modules read GitHub Copilot app and CLI history, each source approved separately, and manage the WIRE instance's own evidence, state and saved report files.";

function overview(theme) {
    const id = `wire-overview-${theme}`, k = kit(theme, id), { c } = k;
    const W = 982, H = 632;
    const top = 176, bottom = 532, headY = 206;
    const cp = { x: 32, w: 384 }, cpcx = cp.x + cp.w / 2;
    const grp = { x: cp.x + 24, y: 230, w: cp.w - 48, h: 196 };
    const RH = 56, rows = [["github", "Copilot app", 304], ["github", "Copilot CLI", 372]];
    const plug = { x: cp.x + 24, w: cp.w - 48, cy: 476 };
    const wp = { x: 536, w: 414 }, wpcx = wp.x + wp.w / 2, axis = (headY + 24 + bottom - 20) / 2;
    const db = { x: wp.x + 24, w: 172, h: 236 }, dbY = axis - db.h / 2, dbcx = db.x + db.w / 2, ry = 12, bodyCy = (dbY + ry + dbY + db.h) / 2;
    const feats = [["chart-column", "Analyze"], ["chart-no-axes-combined", "Trends"], ["scale", "Compare"], ["clipboard-list", "Reports"]];
    const FH = 50, FG = 12, fx = wp.x + 240, fw = 150, span = feats.length * FH + (feats.length - 1) * FG, bus = wp.x + 218;
    const fcy = feats.map((_, i) => axis - span / 2 + i * (FH + FG) + FH / 2);
    const wq = { w: 200, y: 40, h: 64 };
    const grpCy = grp.y + grp.h / 2 + 18, gap = (cp.x + cp.w + wp.x) / 2;
    const lead = "Private to you.", rest = "Your WIRE instance keeps your Work IQ activity local.";
    const band = { x: cp.x, y: 556, w: wp.x + wp.w - cp.x, h: 56 }, bandW = k.I + k.G + measure(lead, "name") + 6 + measure(rest, "statement"), bx = band.x + (band.w - bandW) / 2, bcy = band.y + band.h / 2;
    const cyl = `M${db.x} ${dbY + ry} A${db.w / 2} ${ry} 0 0 1 ${db.x + db.w} ${dbY + ry} V${dbY + db.h - ry} A${db.w / 2} ${ry} 0 0 1 ${db.x} ${dbY + db.h - ry} Z`;
    const cpSpan = k.span(...rows, ["wire-mark", "WIRE plugin"]), featSpan = k.span(...feats);
    const body = [
        k.background(W, H),
        k.arrow([[cpcx - 44, top - 4], [cpcx - 44, wq.y + wq.h + 6]]), k.label(cpcx - 58, (wq.y + wq.h + top) / 2 + 4.5, "Calls", "end"),
        k.arrow([[cpcx + 44, wq.y + wq.h + 4], [cpcx + 44, top - 6]]), k.label(cpcx + 58, (wq.y + wq.h + top) / 2 + 4.5, "Results", "start"),
        k.panel(cpcx - wq.w / 2, wq.y, wq.w, wq.h, "workiq", 12),
        k.unit(cpcx - wq.w / 2, wq.y, wq.w, wq.h, "workiq", "Work IQ"),

        k.panel(cp.x, top, cp.w, bottom - top, "copilot"),
        k.heading(cpcx, headY, "github", "GitHub Copilot"),
        k.group(grp.x, grp.y, grp.w, grp.h, "Data sources"),
        ...rows.map(([glyph, label, cy]) => k.row(grp.x + 16, cy - RH / 2, grp.w - 32, RH) + k.unit(grp.x + 16, cy - RH / 2, grp.w - 32, RH, glyph, label, [], cpSpan)),
        k.row(plug.x, plug.cy - RH / 2, plug.w, RH, "wire") + k.unit(plug.x, plug.cy - RH / 2, plug.w, RH, "wire-mark", "WIRE plugin", [], cpSpan),

        k.panel(wp.x, top, wp.w, bottom - top, "wire"),
        k.heading(wpcx, headY, "wire", "WIRE instance"),
        ...fcy.map(y => k.arrow([[db.x + db.w + 4, axis], [bus, axis], [bus, y], [fx - 6, y]])),
        `<path d="${cyl}" fill="${k.fill}" stroke="${c.rowEdge}" stroke-width="1.25"/>`,
        `<ellipse cx="${dbcx}" cy="${dbY + ry}" rx="${db.w / 2}" ry="${ry}" fill="${c.row[0]}" stroke="${c.rowEdge}" stroke-width="1.25"/>`,
        k.icon("database", dbcx - 18, bodyCy - 34, 36),
        k.text(dbcx, bodyCy + 30, "Work IQ activity", "name", { anchor: "middle" }),
        ...feats.map(([glyph, label], i) => k.row(fx, fcy[i] - FH / 2, fw, FH) + k.unit(fx, fcy[i] - FH / 2, fw, FH, glyph, label, [], featSpan)),

        k.arrow([[grp.x + grp.w + 4, grpCy], [db.x - 6, grpCy]]), k.label(gap + 8, grpCy - 13, "Read-only"),
        k.arrow([[plug.x + plug.w + 6, plug.cy], [wp.x - 6, plug.cy]], { both: true }), k.label(gap, plug.cy - 13, "Queries"),

        k.panel(band.x, band.y, band.w, band.h, "band", 12),
        k.icon("shield", bx, bcy - k.I / 2),
        k.text(bx + k.I + k.G, bcy + 6, lead, "name"),
        k.text(bx + k.I + k.G + measure(lead, "name") + 6, bcy + 6, rest, "statement", { color: c.muted }),
    ];
    aligned(id, { x: cp.x, y: top, w: cp.w, h: bottom - top }, { x: wp.x, y: top, w: wp.w, h: bottom - top }, band);
    return shell(id, W, H, "WIRE architecture", overviewDesc, k, body);
}

function runtime(theme, narrow) {
    const id = `wire-runtime${narrow ? "-narrow" : ""}-${theme}`, k = kit(theme, id);
    const RH = 56, RG = 12;
    const sources = ["Copilot app", "Copilot CLI (Windows)", "Copilot CLI (WSL)"];
    const W = narrow ? 460 : 982;
    const groupH = 44 + sources.length * RH + (sources.length - 1) * RG + 16, cpH = 56 + groupH + 56;
    const cardH = 104, cardGap = 64, wpH = 188 + 152 + cardGap + cardH + (narrow ? cardGap + cardH : 0) + 24;
    // Side by side when wide; stacked, with the read path in a left lane, when narrow.
    const wp = narrow ? { x: 28, y: 16 + cpH + 56, w: W - 44, h: wpH } : { x: 416, y: 24, w: 534, h: wpH };
    const inner = { x: wp.x + 24, w: wp.w - 48 };
    const server = { x: inner.x, y: wp.y + 188, w: inner.w, h: 152 }, serverCy = server.y + 76;
    const cp = narrow ? { x: 28, y: 16, w: W - 44, h: cpH } : { x: 32, y: wp.y + wp.h - cpH, w: 328, h: cpH };
    const cpcx = cp.x + cp.w / 2, wpcx = wp.x + wp.w / 2;
    const grp = { x: cp.x + 24, w: cp.w - 48, y: cp.y + 56, h: groupH };
    const browser = { w: 300, h: 64, y: wp.y + 60 }, bx = wpcx - browser.w / 2;
    const cardTop = server.y + server.h + cardGap;
    // Wide: two cards side by side. Narrow: stacked, with the second path in a lane on the right.
    const cardW = narrow ? inner.w - 32 : (inner.w - 12) / 2;
    const cards = [
        { x: inner.x, y: cardTop, glyph: "database", name: "Evidence + state", lines: ["Snapshots, cursors", "Settings, consent"], label: "Read + commit" },
        { x: narrow ? inner.x : inner.x + cardW + 12, y: narrow ? cardTop + cardH + cardGap : cardTop, glyph: "files", name: "Saved reports", lines: ["HTML, PDF, JSON", "Markdown, manifests"], label: "Save + open" },
    ];
    const lane = inner.x + inner.w - 12;
    const modules = ["Collection + analysis", "Literal Search", "Report preparation", "Saved report reading"];
    const H = wp.y + wp.h + (narrow ? 16 : 24);
    const srcSpan = k.span(...sources.map(label => ["github", label]));
    const wireSpan = k.span(["monitor", "Browser UI", ["Analyze, Search, Reports"]], ["layers", "Local Node server", ["One server process"]]);
    const cardSpan = k.span(...cards.map(card => [card.glyph, card.name, card.lines]));
    // Narrow stacks every WIRE box in one column, so they all share one start.
    const colSpan = narrow ? Math.max(wireSpan, cardSpan) : wireSpan;
    const below = server.y + server.h + 4;
    const path = (card, i) => {
        if (!narrow) {
            const ax = card.x + cardW / 2;
            return k.arrow([[ax, below], [ax, card.y - 6]]) + k.label(ax + 12, server.y + server.h + 36.5, card.label, "start");
        }
        if (!i) return k.arrow([[card.x + 40, below], [card.x + 40, card.y - 6]]) + k.label(card.x + 52, server.y + server.h + 36.5, card.label, "start");
        return k.arrow([[lane, below], [lane, card.y + cardH / 2], [card.x + cardW + 6, card.y + cardH / 2]]) + k.label(lane - 14, card.y - cardGap / 2 + 4.5, card.label, "end");
    };
    const body = [
        k.background(W, H),
        k.panel(cp.x, cp.y, cp.w, cp.h, "copilot"),
        k.heading(cpcx, cp.y + 30, "github", "GitHub Copilot"),
        k.group(grp.x, grp.y, grp.w, grp.h, "Data sources"),
        ...sources.map((label, i) => {
            const y = grp.y + 44 + i * (RH + RG);
            return k.row(grp.x + 16, y, grp.w - 32, RH) + k.unit(grp.x + 16, y, grp.w - 32, RH, "github", label, [], srcSpan);
        }),
        k.text(cpcx, grp.y + grp.h + 30, "Each source approved separately", "body", { anchor: "middle", color: k.c.muted }),

        k.panel(wp.x, wp.y, wp.w, wp.h, "wire"),
        k.heading(wpcx, wp.y + 30, "wire", "WIRE instance"),
        k.arrow([[wpcx, browser.y + browser.h + 4], [wpcx, server.y - 6]]), k.label(wpcx + 14, (browser.y + browser.h + server.y) / 2 + 4.5, "Local HTTP", "start"),
        k.row(bx, browser.y, browser.w, browser.h),
        k.unit(bx, browser.y, browser.w, browser.h, "monitor", "Browser UI", ["Analyze, Search, Reports"], colSpan),
        k.row(server.x, server.y, server.w, server.h),
        k.unit(server.x, server.y + 4, server.w, 68, "layers", "Local Node server", ["One server process"], colSpan),
        `<line x1="${server.x + 20}" y1="${server.y + 76}" x2="${server.x + server.w - 20}" y2="${server.y + 76}" stroke="${k.c.rule}"/>`,
        ...modules.map((name, i) => k.text(server.x + server.w * (i % 2 ? 0.75 : 0.25), server.y + 108 + Math.floor(i / 2) * 26, name, "item", { anchor: "middle" })),
        ...cards.map((card, i) => path(card, i) + k.row(card.x, card.y, cardW, cardH) + (narrow ? k.item(wpcx - colSpan / 2, card.y + cardH / 2, card.glyph, card.name, card.lines) : k.unit(card.x, card.y, cardW, cardH, card.glyph, card.name, card.lines, cardSpan))),
        narrow
            ? k.arrow([[server.x - 4, serverCy], [14, serverCy], [14, grp.y + grp.h / 2], [grp.x - 6, grp.y + grp.h / 2]])
            : k.arrow([[server.x - 4, serverCy], [grp.x + grp.w + 6, serverCy]]),
        narrow ? k.label(24, cp.y + cp.h + 33, "Read", "start") : k.label((cp.x + cp.w + wp.x) / 2, serverCy - 13, "Read"),
    ];
    aligned(id, cp, wp, null, narrow);
    return shell(id, W, H, "WIRE local runtime", runtimeDesc, k, body);
}

// The same four parts in both paths, named as the runtime diagram names them, and its arrow meaning: from each part to
// the one it asks or accesses. Refresh reads Copilot history; opening
// a view reads only what WIRE kept.
const JOURNEY = [
    { glyph: "refresh-cw", title: "Refresh", labels: [null, "Local HTTP", "Commit"], rows: [
        ["user-round", "You", ["Choose Refresh"]],
        ["monitor", "Browser UI", ["Asks for a check, then updates"]],
        ["layers", "Local Node server", ["Reads approved app and CLI history"]],
        ["database", "Evidence + state", ["New calls, results and cursors"]],
    ] },
    { glyph: "panels-top-left", title: "Open a view", labels: [null, "Local HTTP", "Read"], rows: [
        ["user-round", "You", ["Open Analyze, Trends or Compare"]],
        ["monitor", "Browser UI", ["Shows the result"]],
        ["layers", "Local Node server", ["Reads only what WIRE kept"]],
        ["database", "Evidence + state", ["Read, not changed"]],
    ] },
];
const journeyDesc = "Two paths through a WIRE instance. Refresh: you choose Refresh, the browser UI asks the local Node server over local HTTP, the server reads the approved Copilot app and CLI history read-only and commits the new calls, results and cursors to WIRE's evidence and state, and the browser UI then updates the view. Open a view: you open Analyze, Trends or Compare, the browser UI asks the server over local HTTP, the server reads only what WIRE kept, and the result comes back to you. Reading leaves evidence and state unchanged.";

function journey(theme, narrow) {
    return twoPaths(theme, narrow, "wire-journey", "Refresh and opening a view", journeyDesc, JOURNEY);
}

function evaluations(theme, narrow) {
    const desc = "An independent reviewer checks the follow-up against the first call the agent listed. If the reply explains a different call, we trace the error, fix it and repeat the exchange in a new chat. We keep both ratings.";
    return twoPaths(theme, narrow, "wire-evaluations", "Checking an answer and a fix", desc, [
        { glyph: "messages-square", title: "Check the answer", labels: [null, null], rows: [
            ["message-circle", "New chat", ["Ask about last week's errors"]],
            ["message-circle-reply", "Follow-up", ["Ask why the first one failed"]],
            ["scale", "Independent review", ["Match the reply to that call"]],
        ] },
        { glyph: "wrench", title: "If the reply names the wrong call", labels: [null, null], rows: [
            ["file-search", "Find the mismatch", ["Check the record, tool and reply"]],
            ["wrench", "Fix the cause", ["Correct how the call is chosen"]],
            ["refresh-cw", "Repeat in a new chat", ["Keep both ratings"]],
        ] },
    ]);
}

function twoPaths(theme, narrow, slug, title, desc, paths) {
    const id = `${slug}${narrow ? "-narrow" : ""}-${theme}`, k = kit(theme, id);
    const RH = 64, AG = 48, W = narrow ? 460 : 982;
    const h = 60 + paths[0].rows.length * RH + (paths[0].rows.length - 1) * AG + 24;
    const panels = narrow
        ? [{ x: 28, y: 16, w: W - 44, h }, { x: 28, y: 16 + h + 28, w: W - 44, h }]
        : [{ x: 32, y: 24, w: 443, h }, { x: 507, y: 24, w: 443, h }];
    const H = panels[1].y + h + (narrow ? 16 : 24);
    // One column start for every row in both paths.
    const span = k.span(...paths.flatMap(path => path.rows));
    const body = [k.background(W, H)];
    paths.forEach((path, p) => {
        const panel = panels[p], rx = panel.x + 24, rw = panel.w - 48, cx = panel.x + panel.w / 2;
        const ry = path.rows.map((_, i) => panel.y + 60 + i * (RH + AG));
        // A neutral outline: you sit outside the WIRE instance, so the wire rim would wrongly enclose you.
        body.push(k.group(panel.x, panel.y, panel.w, panel.h, ""),
            k.heading(cx, panel.y + 30, path.glyph, path.title, k.c.ink),
            ...path.rows.map((row, i) => k.row(rx, ry[i], rw, RH) + k.unit(rx, ry[i], rw, RH, ...row, span)),
            ...path.labels.map((label, i) => k.arrow([[cx, ry[i] + RH + 4], [cx, ry[i + 1] - 6]])
                + (label ? k.label(cx + 14, ry[i] + RH + AG / 2 + 4.5, label, "start") : "")));
    });
    aligned(id, panels[0], panels[1], null, narrow);
    return shell(id, W, H, title, desc, k, body);
}
// The plugin's parts as the plugin guide names them. Refresh these labels when the plugin changes.
const PLUGIN = {
    chat: ["message-square", "Your chat", ["Copilot app or CLI"]],
    parts: [
        ["bot", "WIRE agent", ["Answers with WIRE's numbers"]],
        ["list-checks", "Skills", ["One for each kind of question"]],
        ["wrench", "WIRE tools", ["Read your WIRE instance"]],
    ],
    panel: ["wire-mark", "WIRE panel", ["Beside your chat in the Copilot app"]],
    pages: ["panels-top-left", "WIRE pages", ["Analyze, Trends, Compare, Reports"]],
    activity: ["database", "Work IQ activity", ["Kept on your computer"]],
    lead: "Copilot may ask permission",
    rest: "to read full prompts, show Search matches, edit drafts or save files.",
};
const pluginDesc = "In the Copilot app or CLI, the WIRE agent uses skills and tools to read your WIRE instance over local HTTP. The app also shows WIRE beside the chat. Copilot may ask permission to read full prompts, show Search matches, edit drafts or save files.";

function plugin(theme, narrow) {
    const id = `wire-plugin${narrow ? "-narrow" : ""}-${theme}`, k = kit(theme, id), { c } = k;
    const RH = 64, AG = 32, W = narrow ? 460 : 982;
    const cp = narrow ? { x: 28, y: 16, w: W - 44 } : { x: 32, y: 24, w: 420 };
    const chat = { x: cp.x + 24, y: cp.y + 56, w: cp.w - 48 };
    const grp = { x: cp.x + 24, y: chat.y + RH + 52, w: cp.w - 48 };
    const rowX = grp.x + 16, rowW = grp.w - 32;
    const rowY = [0, 1, 2].map(i => grp.y + 44 + i * (RH + AG));
    const panelY = rowY[2] + RH + 16;
    grp.h = panelY + RH + 20 - grp.y;
    cp.h = grp.y + grp.h + 24 - cp.y;
    const toolsCy = rowY[2] + RH / 2, panelCy = panelY + RH / 2;
    // Wide: WIRE sits beside Copilot, its rows level with the tools and the panel. Narrow: below, pages first.
    const wp = narrow ? { x: 28, y: cp.y + cp.h + 56, w: W - 44 } : { x: 572, w: 378 };
    const wrX = wp.x + 24, wrW = wp.w - 48;
    let pagesY, activityY;
    if (narrow) {
        pagesY = wp.y + 56; activityY = pagesY + RH + 28; wp.h = activityY + RH + 24 - wp.y;
    } else {
        activityY = rowY[2]; pagesY = panelY; wp.y = activityY - 76; wp.h = cp.y + cp.h - wp.y;
    }
    const band = { y: Math.max(cp.y + cp.h, wp.y + wp.h) + 24, h: narrow ? 98 : 56 };
    band.x = cp.x; band.w = Math.max(cp.x + cp.w, wp.x + wp.w) - cp.x;
    const H = band.y + band.h + (narrow ? 16 : 24);
    const bcy = band.y + band.h / 2;
    const plugSpan = k.span(PLUGIN.chat, ...PLUGIN.parts, PLUGIN.panel), instSpan = k.span(PLUGIN.pages, PLUGIN.activity);
    const leadW = measure(PLUGIN.lead, "name"), restW = measure(PLUGIN.rest, "statement");
    const body = [
        k.background(W, H),
        k.panel(cp.x, cp.y, cp.w, cp.h, "copilot"),
        k.heading(cp.x + cp.w / 2, cp.y + 30, "github", "GitHub Copilot"),
        k.row(chat.x, chat.y, chat.w, RH) + k.unit(chat.x, chat.y, chat.w, RH, ...PLUGIN.chat, plugSpan),
        k.arrow([[cp.x + cp.w / 2, chat.y + RH + 4], [cp.x + cp.w / 2, grp.y - 6]]), k.label(cp.x + cp.w / 2 + 14, chat.y + RH + 30.5, "Asks", "start"),
        k.group(grp.x, grp.y, grp.w, grp.h, "WIRE plugin"),
        ...PLUGIN.parts.map((part, i) => k.row(rowX, rowY[i], rowW, RH) + k.unit(rowX, rowY[i], rowW, RH, ...part, plugSpan)),
        ...[0, 1].map(i => k.arrow([[rowX + rowW / 2, rowY[i] + RH + 4], [rowX + rowW / 2, rowY[i + 1] - 6]])),
        k.row(rowX, panelY, rowW, RH, "wire") + k.unit(rowX, panelY, rowW, RH, ...PLUGIN.panel, plugSpan),

        k.panel(wp.x, wp.y, wp.w, wp.h, "wire"),
        k.heading(wp.x + wp.w / 2, wp.y + 30, "wire", "WIRE instance"),
        k.row(wrX, pagesY, wrW, RH) + k.unit(wrX, pagesY, wrW, RH, ...PLUGIN.pages, instSpan),
        k.row(wrX, activityY, wrW, RH) + k.unit(wrX, activityY, wrW, RH, ...PLUGIN.activity, instSpan),
        ...(narrow ? [
            k.arrow([[rowX + rowW - 48, panelY + RH + 4], [rowX + rowW - 48, pagesY - 6]]), k.label(rowX + rowW - 60, (panelY + RH + pagesY) / 2 + 4.5, "Shows", "end"),
            k.arrow([[rowX - 4, toolsCy], [14, toolsCy], [14, activityY + RH / 2], [wrX - 6, activityY + RH / 2]]),
            k.label(24, (panelY + RH + pagesY) / 2 + 4.5, "Local HTTP", "start"),
        ] : [
            k.arrow([[rowX + rowW + 4, toolsCy], [wrX - 6, toolsCy]]), k.label((cp.x + cp.w + wp.x) / 2, toolsCy - 13, "Local HTTP"),
            k.arrow([[rowX + rowW + 4, panelCy], [wrX - 6, panelCy]]), k.label((cp.x + cp.w + wp.x) / 2, panelCy - 13, "Shows"),
        ]),

        k.panel(band.x, band.y, band.w, band.h, "band", 12),
        ...(narrow ? [
            k.icon("shield", band.x + 20, band.y + 16),
            k.text(band.x + 20 + k.I + k.G, band.y + 34, PLUGIN.lead, "name"),
            k.text(band.x + 20 + k.I + k.G, band.y + 56, "to read full prompts, show Search matches,", "body", { color: c.muted }),
            k.text(band.x + 20 + k.I + k.G, band.y + 78, "edit drafts or save files.", "body", { color: c.muted }),
        ] : (() => {
            const bx = band.x + (band.w - (k.I + k.G + leadW + 6 + restW)) / 2;
            return [
                k.icon("shield", bx, bcy - k.I / 2),
                k.text(bx + k.I + k.G, bcy + 6, PLUGIN.lead, "name"),
                k.text(bx + k.I + k.G + leadW + 6, bcy + 6, PLUGIN.rest, "statement", { color: c.muted }),
            ];
        })()),
    ];
    aligned(id, cp, wp, band, narrow);
    return shell(id, W, H, "WIRE plugin architecture", pluginDesc, k, body);
}

// What WIRE keeps and where: the approved sources it reads, what it saves in its data folder on the computer
// running it, what it never copies, and who reads the saved facts. Named as collection.md names them.
const STORAGE = {
    sources: [["github", "Copilot app", ["History and token records"]], ["github", "Copilot CLI (Windows)", ["Chat history"]],
        ["github", "Copilot CLI (WSL)", ["Chat history"]]],
    notCopied: ["Work IQ result contents", "The model's private reasoning", "Attachment contents", "Detected credentials"],
    collect: ["layers", "Collection", ["Screens and keeps records"]],
    kept: [["database", "Activity", ["Prompts, calls, outcomes, timing"]], ["message-square", "Optional text", ["Copilot replies, call descriptions"]],
        ["files", "Settings and reports", ["Approvals, progress, saved reports"]]],
    readers: ["panels-top-left", "WIRE pages and WIRE agent", ["Read the same allowed facts"]],
    title: "WIRE data folder, on the computer running WIRE",
    // Default folders, then the override. MAC_KEY is a marked support note with its caveat, never a support claim.
    key: () => [{ where: "Windows default", folder: "%LOCALAPPDATA%\\WorkIQEvidence\\data" },
        { where: "Linux and WSL default", folder: "~/.local/share/WorkIQEvidence/data" }, MAC_KEY,
        { where: "Any folder you choose", folder: "WORKIQ_EVIDENCE_DATA_DIR" }],
};
/* <!-- macos-support:start --> WIRE doesn't fully support macOS: the figure names its default folder only inside a marked note with that caveat. */
const MAC_KEY = { where: "macOS default", folder: "~/Library/Application Support/WorkIQEvidence/data", note: "WIRE doesn't fully support macOS.", supportNote: true };
const MAC_DESC = " The macOS default is ~/Library/Application Support/WorkIQEvidence/data; WIRE doesn't fully support macOS.";
/* <!-- macos-support:end --> */
const storageDesc = "GitHub Copilot records prompts, Work IQ calls, results and replies in its own history on this computer. WIRE reads each approved source read-only: the Copilot app's history and token records, and the Copilot CLI's chat history on Windows and in WSL. Collection screens what it reads and saves activity (prompts, calls, outcomes and timing), optional text (Copilot replies and call descriptions, when those settings are on) and settings and saved reports in the WIRE data folder on the computer running WIRE. Work IQ result contents, the model's private reasoning, attachment contents and detected credentials aren't copied. WIRE's pages and the WIRE agent read the same allowed facts from that folder. The data folder defaults to %LOCALAPPDATA%\\WorkIQEvidence\\data on Windows and ~/.local/share/WorkIQEvidence/data on Linux and in WSL.";
const storageOverride = " WORKIQ_EVIDENCE_DATA_DIR sets any other folder.";
// The description carries the same marked support note as the key.
// Assembled so this file's own marked note above stays the only one in source; the output carries the full note.
const SUPPORT_NOTE = ["ma", "cos-support"].join("");
const [noteStart, noteEnd] = ["start", "end"].map(edge => `<!-- ${SUPPORT_NOTE}:${edge} -->`);
const storageDescMarkup = () => esc(storageDesc) + noteStart + esc(MAC_DESC) + noteEnd + esc(storageOverride);

function storage(theme, narrow) {
    const id = `wire-storage${narrow ? "-narrow" : ""}-${theme}`, k = kit(theme, id), { c } = k;
    const RH = 56, RG = 10, BH = 64, AG = 44, W = narrow ? 460 : 982;
    const srcH = 44 + STORAGE.sources.length * RH + (STORAGE.sources.length - 1) * RG + 16;
    const notH = 44 + STORAGE.notCopied.length * 24 + 8;
    const keptH = 44 + STORAGE.kept.length * RH + (STORAGE.kept.length - 1) * RG + 16;
    const cpH = 56 + srcH + 24 + notH + 24;
    const wpH = 56 + BH + AG + keptH + AG + BH + 24;
    const cp = narrow ? { x: 28, y: 16, w: W - 44, h: cpH } : { x: 32, y: 24, w: 310 };
    const wp = narrow ? { x: 28, y: cp.y + cpH + 56, w: W - 44, h: wpH } : { x: 506, y: 24, w: 444, h: wpH };
    if (!narrow) { cp.h = wp.h; }
    const src = { x: cp.x + 24, y: cp.y + 56, w: cp.w - 48, h: srcH };
    const not = { x: cp.x + 24, y: src.y + srcH + 24, w: cp.w - 48, h: notH };
    const ix = wp.x + 24, iw = wp.w - 48;
    const collectY = wp.y + 56, kept = { x: ix, y: collectY + BH + AG, w: iw, h: keptH }, readersY = kept.y + keptH + AG;
    // Side by side, the left column ends level with the bottom box on the right. The list starts under its heading,
    // in the same rhythm as the other groups.
    if (!narrow) not.h = readersY + BH - not.y;
    const notTop = not.y + 50;
    const keyRow = narrow ? 46 : 28, noteRow = 22, key = STORAGE.key();
    // On a phone a long folder breaks after a "/" so it stays inside the band.
    const room = W - 44 - 2 * (24 + k.I + k.G);
    const folderLines = folder => {
        if (measure(folder, "body") <= room) return [folder];
        // Keep the folder's last two names together: "WorkIQEvidence/data".
        const cut = folder.lastIndexOf("/", folder.lastIndexOf("/") - 1);
        return [folder.slice(0, cut + 1), folder.slice(cut + 1)];
    };
    const titleLines = narrow ? ["WIRE data folder,", "on the computer running WIRE"] : [STORAGE.title], titleH = 22 * (titleLines.length - 1);
    const band = { x: cp.x, y: Math.max(cp.y + cp.h, wp.y + wp.h) + 24, w: wp.x + wp.w - cp.x, h: 56 + titleH + key.reduce((sum, item) => sum + keyRow + (narrow && item.note ? noteRow : 0) + (narrow ? folderLines(item.folder).length - 1 : 0) * noteRow, 0) + 8 };
    const H = band.y + band.h + (narrow ? 16 : 24);
    const srcSpan = k.span(...STORAGE.sources), wireSpan = k.span(STORAGE.collect, STORAGE.readers, ...STORAGE.kept);
    const midY = collectY + BH / 2, srcCy = src.y + src.h / 2;
    const body = [
        k.background(W, H),
        k.panel(cp.x, cp.y, cp.w, cp.h, "copilot"),
        k.heading(cp.x + cp.w / 2, cp.y + 30, "github", "GitHub Copilot"),
        k.group(src.x, src.y, src.w, src.h, "Approved sources"),
        ...STORAGE.sources.map((row, i) => {
            const y = src.y + 44 + i * (RH + RG);
            return k.row(src.x + 16, y, src.w - 32, RH) + k.unit(src.x + 16, y, src.w - 32, RH, ...row, srcSpan);
        }),
        k.group(not.x, not.y, not.w, not.h, "Not copied to WIRE"),
        ...STORAGE.notCopied.map((line, i) => k.text(not.x + not.w / 2, notTop + i * 24, line, "body", { anchor: "middle", color: c.muted })),

        k.panel(wp.x, wp.y, wp.w, wp.h, "wire"),
        k.heading(wp.x + wp.w / 2, wp.y + 30, "wire", "WIRE instance"),
        k.row(ix, collectY, iw, BH) + k.unit(ix, collectY, iw, BH, ...STORAGE.collect, wireSpan),
        k.arrow([[wp.x + wp.w / 2, collectY + BH + 4], [wp.x + wp.w / 2, kept.y - 6]]), k.label(wp.x + wp.w / 2 + 14, collectY + BH + AG / 2 + 4.5, "Saves", "start"),
        k.group(kept.x, kept.y, kept.w, kept.h, "WIRE data folder"),
        ...STORAGE.kept.map((row, i) => {
            const y = kept.y + 44 + i * (RH + RG);
            return k.row(kept.x + 16, y, kept.w - 32, RH) + k.unit(kept.x + 16, y, kept.w - 32, RH, ...row, wireSpan);
        }),
        k.arrow([[wp.x + wp.w / 2, kept.y + kept.h + 4], [wp.x + wp.w / 2, readersY - 6]]), k.label(wp.x + wp.w / 2 + 14, kept.y + kept.h + AG / 2 + 4.5, "Reads", "start"),
        k.row(ix, readersY, iw, BH, "wire") + k.unit(ix, readersY, iw, BH, ...STORAGE.readers, wireSpan),
        narrow
            ? k.arrow([[src.x - 4, srcCy], [14, srcCy], [14, midY], [ix - 6, midY]])
            : k.arrow([[src.x + src.w + 4, srcCy], [(cp.x + cp.w + wp.x) / 2, srcCy], [(cp.x + cp.w + wp.x) / 2, midY], [ix - 6, midY]]),
        narrow ? k.label(24, cp.y + cp.h + 33, "Read-only", "start") : k.label((cp.x + cp.w + wp.x) / 2, srcCy + 26, "Read-only"),

        k.panel(band.x, band.y, band.w, band.h, "band", 12),
        k.icon("folder", band.x + 24, band.y + 18),
        ...titleLines.map((line, i) => k.text(band.x + 24 + k.I + k.G, band.y + 36 + i * 22, line, "name")),
        ...(() => {
            const tx = band.x + 24 + k.I + k.G, out = [];
            let y = band.y + (narrow ? 66 : 70) + titleH;
            for (const item of key) {
                const lines = narrow ? folderLines(item.folder) : [item.folder], extra = (lines.length - 1) * noteRow;
                const parts = narrow
                    ? [k.label(tx, y, item.where, "start"), ...lines.map((line, j) => k.text(tx, y + 22 + j * noteRow, line, "body"))]
                    : [k.label(tx, y, item.where, "start"), k.text(band.x + 300, y, item.folder, "body")];
                // Wide: the caveat follows its folder on the same row, so every row keeps one rhythm. Narrow: on its own line.
                if (item.note) parts.push(narrow ? k.text(tx, y + 22 + extra + noteRow, item.note, "body", { color: c.muted })
                    : k.text(band.x + 300 + measure(item.folder, "body") + 16, y, item.note, "body", { color: c.muted }));
                // A support note stays inside its markers, so the figure never names that system outside its caveat.
                out.push(item.supportNote ? noteStart + parts.join("") + noteEnd : parts.join(""));
                y += keyRow + extra + (narrow && item.note ? noteRow : 0);
            }
            return out;
        })(),
    ];
    aligned(id, cp, wp, band, narrow);
    return shell(id, W, H, "What WIRE saves and where", { markup: storageDescMarkup() }, k, body);
}

const render = () => ["light", "dark"].flatMap(theme => {
    const suffix = theme === "dark" ? "-dark" : "";
    return [
        [`wire-architecture${suffix}.svg`, overview(theme)],
        [`wire-runtime${suffix}.svg`, runtime(theme, false)],
        [`wire-runtime-narrow${suffix}.svg`, runtime(theme, true)],
        [`wire-journey${suffix}.svg`, journey(theme, false)],
        [`wire-journey-narrow${suffix}.svg`, journey(theme, true)],
        [`wire-evaluations${suffix}.svg`, evaluations(theme, false)],
        [`wire-evaluations-narrow${suffix}.svg`, evaluations(theme, true)],
        [`wire-plugin${suffix}.svg`, plugin(theme, false)],
        [`wire-plugin-narrow${suffix}.svg`, plugin(theme, true)],
        [`wire-storage${suffix}.svg`, storage(theme, false)],
        [`wire-storage-narrow${suffix}.svg`, storage(theme, true)],
    ];
});

// Measure every label with the embedded font, then lay out again with exact widths.
render();
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    await page.setContent(`<style>@font-face{font-family:"Asta Sans";src:url("data:font/woff2;base64,${font}") format("woff2");font-weight:300 800}
text{font-family:"Asta Sans"}${TYPE}</style><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" id="m"></svg>`);
    await page.evaluate(async () => { await document.fonts.load('600 17px "Asta Sans"'); await document.fonts.ready; });
    const keys = [...wanted];
    const measured = await page.evaluate(keys => keys.map(key => {
        const [cls, value] = key.split("\u0000"), el = document.createElementNS("http://www.w3.org/2000/svg", "text");
        el.setAttribute("class", cls);
        el.textContent = value;
        document.getElementById("m").appendChild(el);
        return el.getBBox().width;
    }), keys);
    keys.forEach((key, i) => widths.set(key, measured[i]));
} finally {
    await browser.close();
}
await mkdir(out, { recursive: true });
const files = render();
for (const [file, svg] of files) await writeFile(new URL(file, out), svg);
console.log(`Wrote ${files.length} diagrams to ${decodeURIComponent(out.pathname)}`);
