// Writes every guide's contents list in one format: "**Contents**", then one bullet per section.
// A bullet may name chosen subsections after a colon. Labels and subsections already written are kept.
// Usage: node scripts/build-doc-contents.mjs [--check]
import { readdir, readFile, writeFile } from "node:fs/promises";
import { renderGuide } from "../lib/documentation-render.mjs";

const root = new URL("../", import.meta.url);
const check = process.argv.includes("--check");
if (process.argv.slice(2).some(value => value !== "--check")) throw new TypeError("Usage: node scripts/build-doc-contents.mjs [--check]");

const files = ["README.md", "CONTRIBUTING.md", "SECURITY.md",
    ...(await readdir(new URL("docs/", root))).filter(name => name.endsWith(".md")).sort().map(name => `docs/${name}`)];
const width = 100;

// A contents block starts with a line that opens with **Contents and ends at the blank line after its links.
function findBlock(lines) {
    const start = lines.findIndex(line => /^\*\*Contents/.test(line));
    if (start < 0) return null;
    let end = start + 1;
    if (lines[start].trim() === "**Contents**") {
        while (end < lines.length && lines[end].trim() === "") end++;
        while (end < lines.length && lines[end].trim() !== "") end++;
    } else while (end < lines.length && lines[end].trim() !== "") end++;
    return { start, end };
}

function wrap(items) {
    const out = [];
    let line = "";
    for (const [i, item] of items.entries()) {
        const piece = i === 0 ? `- ${item}` : i === 1 ? `: ${item}` : `, ${item}`;
        if (line && i > 0 && (line + piece).length > width) {
            out.push(line + (i === 1 ? ":" : ","));
            line = `  ${item}`;
        } else line += piece;
    }
    out.push(line);
    return out;
}

let stale = 0;
for (const file of files) {
    const url = new URL(file, root), text = (await readFile(url, "utf8")).replaceAll("\r\n", "\n");
    const { headings, anchors } = renderGuide(text);
    const sections = headings.filter(heading => heading.depth === 2);
    const lines = text.split("\n"), block = findBlock(lines);
    if (sections.length < 2) {
        if (block) throw new Error(`${file} has a contents list but fewer than two sections`);
        continue;
    }
    const links = block ? [...lines.slice(block.start, block.end).join("\n").matchAll(/\[([^\]]+)\]\(#([^)]+)\)/g)].map(m => ({ label: m[1], id: m[2] })) : [];
    for (const link of links) if (!anchors.has(link.id)) throw new Error(`${file}: contents link #${link.id} has no heading`);
    const ids = new Set(sections.map(section => section.id));
    const bullets = sections.map(section => {
        const at = links.findIndex(link => link.id === section.id);
        const next = at < 0 ? at : links.findIndex((link, i) => i > at && ids.has(link.id));
        const subs = at < 0 ? [] : links.slice(at + 1, next < 0 ? links.length : next);
        const label = at < 0 ? section.text : links[at].label;
        return wrap([`[${label}](#${section.id})`, ...subs.map(sub => `[${sub.label}](#${sub.id})`)]).join("\n");
    });
    const contents = ["**Contents**", "", ...bullets];
    let next;
    if (block) next = [...lines.slice(0, block.start), ...contents, ...lines.slice(block.end)];
    else {
        // No list yet: place it before the first section.
        const first = lines.findIndex(line => /^## /.test(line));
        next = [...lines.slice(0, first), ...contents, "", ...lines.slice(first)];
    }
    const result = next.join("\n");
    if (result === text) continue;
    stale++;
    if (check) console.error(`${file}: contents list is out of date. Run node scripts/build-doc-contents.mjs`);
    else await writeFile(url, result);
}
if (check && stale) process.exit(1);
console.log(check ? "Contents lists are current." : `Updated ${stale} contents lists.`);
