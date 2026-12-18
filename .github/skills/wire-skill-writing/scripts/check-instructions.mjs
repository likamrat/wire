import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agent, limits, repeats, scopes, wording } from "./instruction-limits.mjs";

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

function sizes(docs, problems) {
    const counts = new Map();
    for (const [file, text] of docs) {
        if (!known.has(file)) problems.push(`Unknown instruction file: ${file}`);
        counts.set(file, text.match(/\S+/g)?.length ?? 0);
    }
    function check(name, words, limit) {
        if (words > limit) problems.push(`${name}: ${words} words; limit ${limit}. Remove or replace text.`);
    }
    for (const [file, limit] of limits) check(file, counts.get(file) ?? 0, limit);
    for (const [name, { files, limit }] of scopes)
        check(name, files.reduce((sum, file) => sum + (counts.get(file) ?? 0), 0), limit);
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

export function checkInstructions(root, prior, docs = instructions(root)) {
    const problems = [];
    sizes(docs, problems);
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
    for (const file of ["scripts/check.mjs", wordingCheck, ...walk(root, ".github/skills/wire-skill-writing/scripts")])
        files.set(file, read(root, file));
    return files;
}

function sources(root, docs) {
    const files = new Map(docs);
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
        for (const key of ["owner", "winner", "counterexample"]) {
            if (typeof row[key] !== "string" || /^(?:tbd|todo|n\/a|none|unknown)$/i.test(row[key].trim())
                || (row[key].match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < (key === "owner" ? 1 : 2))
                problems.push(`${path}: describe ${key}.`);
        }
        if (row.winner === row.counterexample) problems.push(`${path}: give a distinct counterexample.`);
        const quote = typeof row.replaced === "string" ? row.replaced : "";
        const addition = quote.startsWith("+");
        const excerpt = addition ? quote.slice(1) : quote;
        const delta = before.split(excerpt).length - after.split(excerpt).length;
        if (!/[\p{L}\p{N}]/u.test(excerpt) || (addition ? delta >= 0 || !isAddition(before, after) : delta <= 0))
            problems.push(`${path}: replaced must quote removed text, or +added text for a pure addition.`);
    }
    for (const path of pending.keys()) problems.push(`Missing review: ${path}`);
}

function isAddition(before, after) {
    let offset = 0;
    for (const char of before) {
        offset = after.indexOf(char, offset);
        if (offset === -1) return false;
        offset += char.length;
    }
    return true;
}

function main(root, args) {
    if (!args.length && root === base) return checkInstructions(root);
    const list = args.length === 1 && args[0] === "--changes";
    if (!list && !(args.length === 2 && args[0] === "--review"))
        throw new Error("Usage: from candidate, node <trusted checker> --changes | --review <file>");
    if (root === base) throw new Error("Run the checker from a separate trusted base.");
    const prior = instructions(base), docs = instructions(root);
    const edits = changes(sources(base, prior), sources(root, docs));
    if (list) {
        console.log(JSON.stringify(edits.map(({ path, change }) => ({ path, change })), null, 2));
        return [];
    }
    const problems = checkInstructions(root, prior, docs);
    for (const { path } of changes(protectedFiles(base), protectedFiles(root)))
        problems.push(`Protected checker or wiring changed: ${path}`);
    checkReview(edits, JSON.parse(readFileSync(args[1], "utf8").replace(/^\uFEFF/, "")), problems);
    return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const problems = main(realpathSync(process.cwd()), process.argv.slice(2));
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exitCode = 1;
}
