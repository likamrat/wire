import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diff } from "node:util";
import { agent, developmentLimit, limits, repeats, scopes, wording } from "./instruction-limits.mjs";

const base = resolve(import.meta.dirname, "../../../..");
const wordingCheck = ".github/skills/wire-docs-writing/scripts/check-wording.mjs";
const hash = text => createHash("sha256").update(text).digest("hex");
const fingerprint = text => hash(text).slice(0, 24);
const read = (root, file) => readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n");
const known = new Set([...limits.keys(), ...Array.from(scopes.values()).flatMap(scope => scope.files)]);

function* walk(root, dir) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = `${dir}/${item.name}`;
        if (item.isDirectory()) yield* walk(root, path);
        else if (item.isFile()) yield path;
        else throw new Error(`Expected a regular instruction source: ${path}`);
    }
}

function instructions(root) {
    const docs = new Map();
    for (const dir of [".github/skills", "plugin/skills", "plugin/com.github.copilot/agents"]) {
        for (const file of walk(root, dir)) {
            if (file.includes("/assets/")) continue;
            if (/\.(?:mjs|js|cjs)$/.test(file) && /\/(?:scripts|deck)\//.test(file)) continue;
            docs.set(file, read(root, file));
        }
    }
    return docs;
}

function sizes(docs, problems, prior) {
    for (const file of docs.keys())
        if (!known.has(file)) problems.push(`Unknown instruction file: ${file}`);
    function check(name, files, published) {
        const count = source => files.reduce((n, file) => n + (source.get(file)?.match(/\S+/g)?.length ?? 0), 0);
        const words = count(docs), limit = prior ? Math.min(published, count(prior)) : published;
        if (words > limit) problems.push(`${name}: ${words} words; limit ${limit}. Remove or replace text.`);
    }
    for (const [file, limit] of limits) check(file, [file], limit);
    for (const [name, { files, limit }] of scopes) check(name, files, limit);
}

function checkWording(docs, problems, prior) {
    const lines = [], locations = [];
    for (const [file, text] of docs) {
        let allowed = wording.get(file);
        if (allowed && prior && !prior.get(file)?.split("\n").some(line => fingerprint(line) === allowed)) allowed = null;
        let line = 1;
        for (const paragraph of text.split(/\n[ \t]*\n/)) {
            const start = line;
            const clean = paragraph.split("\n").map(line => {
                if (!allowed || fingerprint(line) !== allowed) return line;
                allowed = null;
                return "";
            });
            for (const raw of clean) {
                lines.push(raw);
                locations.push(`${file}:${line++}`);
            }
            if (clean.length > 1) {
                lines.push(clean.join(" "));
                locations.push(`${file}:${start}-${line - 1}`);
            }
            line++;
        }
    }
    const result = spawnSync(process.execPath, [join(base, wordingCheck), "-"], {
        input: lines.join("\n"), encoding: "utf8",
    });
    if (result.error) throw result.error;
    if (result.status === 0) return;
    if (result.status !== 1) throw new Error(result.stderr || "Wording check failed.");
    for (const finding of result.stderr.trim().split(/\r?\n/)) {
        const match = /^-:(\d+): (.+)$/.exec(finding);
        if (!match) throw new Error(`Unexpected wording check output: ${finding}`);
        problems.push(`${locations[match[1] - 1]}: ${match[2]}`);
    }
}

const width = 24;
function windows(docs, allowed, inventory) {
    const occurrences = new Map();
    for (const [file, text] of docs) {
        const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
        for (let i = 0; i + width <= words.length; i++) {
            const key = words.slice(i, i + width).join(" ");
            if (!occurrences.has(key)) occurrences.set(key, []);
            occurrences.get(key).push(file);
            if (!allowed) continue;
            const run = inventory.get(fingerprint(key));
            if (!run) continue;
            const [length, digest, entries] = run;
            if (fingerprint(words.slice(i, i + length).join(" ")) !== digest) continue;
            const paths = entries.split(" ").map(name => name === "agent" ? agent : `plugin/skills/wire-${name}/SKILL.md`);
            for (let j = i; j + width <= i + length; j++) allowed.set(words.slice(j, j + width).join(" "), paths);
        }
    }
    return occurrences;
}

export function checkCopies(docs, inventory, prior) {
    const allowed = new Map(), occurrences = windows(docs, allowed, inventory);
    const previous = prior && windows(prior);
    const reported = new Map();
    for (const [key, paths] of occurrences) {
        if (new Set(paths).size < 2) continue;
        const remaining = new Set(allowed.get(key)?.filter(path => !previous || previous.get(key)?.includes(path)));
        for (const file of paths) {
            if (remaining.delete(file) || reported.has(file)) continue;
            reported.set(file, `Instruction copy in ${file} also in ${paths.find(other => other !== file)} (${width}+ words).`);
        }
    }
    return [...reported.values()];
}

function developmentWords(root) {
    const words = file => read(root, file).match(/\S+/g)?.length ?? 0;
    let total = words("AGENTS.md");
    for (const file of walk(root, ".github/skills")) if (/\.md$/i.test(file)) total += words(file);
    return total;
}

function checkInstructions(root, prior, docs = instructions(root)) {
    const problems = [];
    sizes(docs, problems, prior);
    const total = developmentWords(root);
    const limit = prior ? Math.min(developmentLimit, developmentWords(base)) : developmentLimit;
    if (total > limit) problems.push(`Development instructions: ${total} words; limit ${limit}.`);
    checkWording(docs, problems, prior);
    problems.push(...checkCopies(docs, repeats, prior));
    return [...new Set(problems)];
}

// Integration runs this file and its dependencies from the accepted tree,
// not from the candidate. The candidate supplies data, never checker code.
function protectedFiles(root) {
    const manifest = JSON.parse(read(root, "package.json"));
    const checks = ["precheck", "check", "postcheck"].map(key => manifest.scripts?.[key]);
    const files = new Map([["package.json", JSON.stringify(checks)]]);
    for (const file of ["scripts/check.mjs", wordingCheck, ".github/skills/wire-review/scripts/check-attempts.mjs",
        ...walk(root, ".github/skills/wire-skill-writing/scripts")])
        files.set(file, read(root, file));
    return files;
}

function sources(root, docs) {
    const files = new Map(docs);
    files.set("AGENTS.md", read(root, "AGENTS.md"));
    // Templates and other text assets need review, but don't spend the
    // reference budget. Include injected guidance regardless of module name.
    for (const path of [...walk(root, ".github/skills"), ...walk(root, "plugin")]) {
        if (!docs.has(path) && !/\.(?:png|css|svg|woff2)$/.test(path) && path !== "plugin/plugin.json")
            files.set(path, read(root, path));
    }
    const { version, ...manifest } = JSON.parse(read(root, "plugin/plugin.json"));
    files.set("plugin/plugin.json", JSON.stringify(manifest));
    return files;
}

function changes(oldFiles, newFiles) {
    const edits = [];
    for (const path of new Set([...oldFiles.keys(), ...newFiles.keys()])) {
        const before = oldFiles.get(path), after = newFiles.get(path);
        if (before === after) continue;
        edits.push({ path, before, after, change: hash(JSON.stringify([path, before, after])) });
    }
    return edits;
}

function inventory({ path, change, before, after }) {
    const lines = text => text?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const removed = [], added = [];
    let oldLine = 0, newLine = 0;
    for (const [side] of diff(lines(before), lines(after))) {
        if (side >= 0) oldLine++;
        if (side <= 0) newLine++;
        if (side > 0) removed.push(oldLine);
        if (side < 0) added.push(newLine);
    }
    function ranges(numbers) {
        const spans = [];
        for (const n of numbers) {
            if (spans.at(-1)?.[1] === n - 1) spans.at(-1)[1] = n;
            else spans.push([n, n]);
        }
        return spans.map(([start, end]) => start === end ? start : `${start}-${end}`).join(",");
    }
    return { path, change, removed: ranges(removed), added: ranges(added) };
}

function checkReview(edits, rows, problems) {
    if (!Array.isArray(rows)) throw new Error("Expected a review array.");
    const pending = new Map(edits.map(edit => [edit.path, edit]));
    for (const row of rows) {
        const edit = pending.get(row?.path);
        if (!edit) {
            problems.push(`Unrelated or duplicate review: ${row?.path}`);
            continue;
        }
        const { path, before = "", after = "" } = edit;
        pending.delete(path);
        if (row.change !== edit.change) problems.push(`Stale review: ${path}`);
        const { removed, added } = inventory(edit);
        if (row.removed !== removed || row.added !== added) problems.push(`${path}: incomplete changed-line inventory.`);
        for (const key of ["owner", "winner", "counterexample"]) {
            if (typeof row[key] !== "string" || /^(?:tbd|todo|n\/a|none|unknown)$/i.test(row[key].trim())
                || (row[key].match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < (key === "owner" ? 1 : 2))
                problems.push(`${path}: describe ${key}.`);
        }
        if (row.winner === row.counterexample) problems.push(`${path}: give a distinct counterexample.`);
        const quotes = Array.isArray(row.replaced) ? row.replaced : [row.replaced];
        const sides = new Set();
        for (const quote of quotes) {
            const addition = typeof quote === "string" && quote.startsWith("+");
            const excerpt = typeof quote !== "string" ? "" : addition ? quote.slice(1) : quote;
            const words = excerpt.match(/[\p{L}\p{N}]+/gu) ?? [];
            const delta = excerpt && before.split(excerpt).length - after.split(excerpt).length;
            if (words.length < 2 || words.join("").length < 8 || (addition ? delta >= 0 : delta <= 0))
                problems.push(`${path}: replaced needs a changed phrase with two words and eight letters or digits (prefix additions with +).`);
            sides.add(addition);
        }
        if ((removed && !sides.has(false)) || (added && !sides.has(true)))
            problems.push(`${path}: replaced must cover each changed side.`);
    }
    for (const path of pending.keys()) problems.push(`Missing review: ${path}`);
}

function compare(root) {
    if (root === base) throw new Error("Run the checker from a separate trusted base.");
    const prior = instructions(base), docs = instructions(root);
    const accepted = sources(base, prior), candidate = sources(root, docs);
    return { prior, docs, accepted, candidate, edits: changes(accepted, candidate) };
}

export function integrationCheck(root, args) {
    if (!args.length && root === base) return { problems: checkInstructions(root) };
    if (args.length !== 1) throw new Error("Usage: node <accepted-tree>/scripts/check.mjs <private-review.json>");
    const { prior, docs, accepted, candidate, edits } = compare(root);
    const problems = checkInstructions(root, prior, docs);
    const protectedBase = protectedFiles(base);
    for (const { path } of changes(protectedBase, protectedFiles(root)))
        problems.push(`Protected checker or wiring changed: ${path}`);
    const rows = JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, ""));
    checkReview(edits, rows, problems);
    const receipt = hash(JSON.stringify([[...protectedBase], [...accepted], [...candidate], rows]));
    return { problems, receipt };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = realpathSync(process.cwd()), args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--changes") {
        console.log(JSON.stringify(compare(root).edits.map(inventory), null, 2));
    } else {
        if (args.length && !(args.length === 2 && args[0] === "--review"))
            throw new Error("Usage: node <trusted checker> --changes | --review <file>");
        const { problems } = integrationCheck(root, args.slice(1));
        for (const problem of problems) console.error(problem);
        if (problems.length) process.exitCode = 1;
    }
}
