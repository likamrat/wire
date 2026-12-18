import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const rules = [
    ["round or build", /\b(?:(?:round|build)\s*(?:#\s*)?\d+|test\.\d+)\b/i],
    ["session identifier", /\bsession(?:[-_ ]?id)?(?:\s*[:=#]\s*|[\s_-]+(?=[a-z_-]*\d))[\w-]+\b/i],
    ["GUID", /\b[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b/i],
    ["transient wording", /\b(?:currently|recently|coming\s+soon|for\s+now|as\s+of\s+now|at\s+the\s+moment)\b/i],
    ["change announcement", /\b(?:now\s+(?:supports|shows|includes|uses|has)|(?:is|can)\s+now|no\s+longer)\b/i],
    ["feature announcement", /\b(?:is\s+new|new\s+(?:in|features?)|newly\s+added)\b/i],
    ["relative release", /\bthe\s+latest\s+(?:version|release|build)\b/i],
    ["incident history", /\b(?:after|since)\s+(?:the|this|that)\s+(?:bug|incident|fix|regression)\b/i],
];
const releaseFacts = [
    ["date", /\b\d{4}-\d{2}-\d{2}(?=\b|T\d)|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}\b/i],
    ["version", /(?<![\w.])(?:v\d+\.\d+(?:\.\d+)?|\d+\.\d+\.\d+)\b(?!\.\d)/i],
];

function* markdown(path) {
    if (path === "-") yield path;
    else if (statSync(path).isDirectory()) {
        for (const entry of readdirSync(path, { withFileTypes: true })) {
            if (entry.isDirectory() && ![".git", "node_modules", "dist"].includes(entry.name))
                yield* markdown(join(path, entry.name));
            else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name))
                yield join(path, entry.name);
        }
    } else if (/\.(md|markdown)$/i.test(path)) yield path;
    else throw new Error(`Expected a Markdown file or directory: ${path}`);
}

const inputKey = file => file === "-" ? file : resolve(file);

try {
    const inputs = [], allowed = new Set();
    for (const arg of process.argv.slice(2)) {
        if (arg.startsWith("--allow-versions=")) {
            const file = arg.slice("--allow-versions=".length);
            if (!file.trim()) throw new Error("Expected a file after --allow-versions=");
            allowed.add(inputKey(file));
        } else if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
        else inputs.push(arg);
    }
    if (!inputs.length) throw new Error("Usage: node check-wording.mjs <file-or-folder> [...] [--allow-versions=file.md]");

    let count = 0;
    for (const input of inputs) for (const file of markdown(input)) {
        count++;
        const checks = allowed.has(inputKey(file)) ? rules : [...rules, ...releaseFacts];
        const source = readFileSync(file === "-" ? 0 : file, "utf8");
        for (const [index, raw] of source.split(/\r?\n/).entries()) {
            const line = raw.replace(/\bwhat['’]s new\b/gi, "");
            const plain = line.replace(/[*`]/g, "");
            for (const [reason, pattern] of checks) {
                if (!pattern.test(line) && !pattern.test(plain)) continue;
                console.error(`${file}:${index + 1}: ${reason}`);
                process.exitCode = 1;
            }
        }
    }
    if (!count) throw new Error("No Markdown files found.");
} catch (error) {
    console.error(error.message);
    process.exitCode = 2;
}
