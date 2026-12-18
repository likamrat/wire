import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { checkCopies } from "../../.github/skills/wire-skill-writing/scripts/check-instructions.mjs";

const scripts = ".github/skills/wire-skill-writing/scripts";
const guard = resolve(scripts, "check-instructions.mjs");
const integrate = resolve("scripts/check.mjs");
const entry = ".github/skills/wire-coordination/SKILL.md";
const reference = ".github/skills/wire-coordination/references/quick-test.md";
const analyze = "plugin/skills/wire-analyze/SKILL.md";
const run = (cwd, ...args) => spawnSync(process.execPath, args, { cwd, encoding: "utf8" });

function candidate(t) {
    const root = mkdtempSync(join(tmpdir(), "wire-instructions-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const file of [".github/skills", "plugin", "scripts/check.mjs", "package.json", "package-lock.json"])
        cpSync(file, join(root, file), { recursive: true });
    const read = name => readFileSync(join(root, name), "utf8");
    const write = (name, value) => writeFileSync(join(root, name), value);
    const check = () => run(root, `${scripts}/check-instructions.mjs`);
    const changes = () => {
        const result = run(root, guard, "--changes");
        assert.equal(result.status, 0, result.stderr);
        return JSON.parse(result.stdout);
    };
    const review = rows => {
        write("review.json", JSON.stringify(rows));
        return run(root, guard, "--review", "review.json");
    };
    return { root, read, write, check, changes, review };
}

function rejects(result, pattern) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, pattern);
}

test("the real check works on an export; shrinking a reference cannot fund entry growth", t => {
    const { root, write } = candidate(t);
    const clean = run(root, "scripts/check.mjs");
    assert.equal(clean.status, 0, clean.stderr);
    assert.doesNotMatch(clean.stdout, /WIRE integration passed/);
    write(reference, "Shorter.");
    write(entry, "rule ".repeat(894));
    rejects(run(root, "scripts/check.mjs"), /wire-coordination\/SKILL.md.*limit/);
});

test("an inherited overage cannot be changed, transferred or reintroduced after a trim", t => {
    const prior = candidate(t), next = candidate(t);
    const file = "plugin/skills/wire-search/references/search-rules.md";
    const original = next.read(file);
    const changed = original.replace(/\S+/, "Different");
    next.write(file, changed);
    rejects(next.check(), /wire-search\/references: .*limit 295/);
    next.write(file, original);
    prior.write(file, "Short rule.");
    next.write("review.json", "[]");
    const result = run(next.root, join(prior.root, scripts, "check-instructions.mjs"), "--review", "review.json");
    rejects(result, /wire-search\/references: .*limit 2\./);
});

test("reference growth and unbudgeted instruction files fail; templates are not instructions", t => {
    const { read, write, check } = candidate(t);
    write(".github/skills/wire-coordination/assets/template.md", read(analyze));
    write(reference, "advice ".repeat(5580));
    write("plugin/skills/wire-analyze/references/extra.md", "Extra.");
    const result = check();
    rejects(result, /wire-coordination.*limit/);
    assert.match(result.stderr, /extra\.md/);
    assert.doesNotMatch(result.stderr, /template.md/);
});

test("a rewrapped partial copy inside otherwise different text fails", t => {
    const { write, check } = candidate(t);
    const words = Array.from({ length: 60 }, (_, i) => `term${i}`);
    write(entry, words.join(" "));
    const passage = words.slice(9, 33).join(" \n").toUpperCase();
    write(reference, `Introduction\n${passage}\nConclusion`);
    rejects(check(), /copy.*quick-test.md/);
});

test("an inherited passage permits only its original paths, content and multiplicity", () => {
    const shared = Array.from({ length: 24 }, (_, i) => `word${i}`).join(" ");
    const digest = createHash("sha256").update(shared).digest("hex").slice(0, 24);
    const inventory = new Map([[digest, [24, digest, "analyze compare"]]]);
    const compare = "plugin/skills/wire-compare/SKILL.md";
    const docs = new Map([[analyze, shared], [compare, shared]]);
    assert.deepEqual(checkCopies(docs, inventory), []);
    assert.ok(checkCopies(docs, inventory, new Map([[analyze, shared]])).length);
    docs.set(reference, shared);
    docs.set(analyze, `${shared} and ${shared}`);
    const problems = checkCopies(docs, inventory);
    assert.ok(problems.some(line => line.startsWith(`Instruction copy in ${reference}`)));
    assert.ok(problems.some(line => line.startsWith(`Instruction copy in ${analyze}`)));
    const changed = shared.replace("word10", "other");
    assert.ok(checkCopies(new Map([[analyze, changed], [compare, changed]]), inventory).length);
});

test("wording allowances follow exact lines, not line numbers or just finding counts", t => {
    const { read, write, check } = candidate(t);
    const file = "plugin/skills/wire-compare/SKILL.md";
    write(file, `\n${read(file)}`);
    const clean = check();
    assert.equal(clean.status, 0, clean.stderr);
    write(file, "Name the period: January 2.");
    rejects(check(), /wire-compare\/SKILL.md.*date/);
    write(reference, "Coming\nsoon.");
    rejects(check(), /quick-test.md.*transient wording/);
});

test("templates and newly placed prose outside the word budgets still require review", t => {
    const { read, write, review } = candidate(t);
    const template = ".github/skills/wire-coordination/assets/round-results-template.md";
    const index = ".github/skills/README.md";
    write(template, read(template) + "\nAn extra rule.");
    write(index, "Shorter index.");
    write(".github/skills/wire-coordination/assets/extra.md", "Unreviewed instructions.");
    const result = review([]);
    rejects(result, /Missing review: .*round-results-template.md/);
    assert.match(result.stderr, /Missing review: .*extra.md/);
    assert.match(result.stderr, /Missing review: .*README.md/);
});

test("review covers the actual edit, not a different line or an older candidate", t => {
    const { read, write, changes, review } = candidate(t);
    const file = ".github/skills/wire-skill-writing/SKILL.md";
    const text = read(file);
    write(file, text.replace("license: MIT\n", ""));
    const [edit] = changes();
    assert.equal(edit.path, file);
    const row = {
        ...edit, owner: "Skill writing", replaced: "license: MIT",
        winner: "The repository license still applies.", counterexample: "No permission to relicense an example.",
    };
    rejects(review([]), /missing review/i);
    rejects(review([{ ...row, replaced: "name: wire-skill-writing" }]), /replaced/);
    rejects(review([{ ...row, winner: "" }]), /winner/);
    rejects(review([{ ...row, counterexample: "TBD" }]), /counterexample/);
    const ok = review([row]);
    assert.equal(ok.status, 0, ok.stderr);
    write(file, text.replace("license: MIT", "license: Other"));
    rejects(review([row]), /stale/i);
    write(file, text);
    rejects(review([row]), /unrelated/i);
});

test("deletion and runtime guidance addition require review without inventing a replacement rule", t => {
    const { root, read, write, changes, review } = candidate(t);
    const hook = "plugin/com.github.copilot/hooks/route-to-wire.mjs";
    const original = read(reference);
    rmSync(join(root, reference));
    write(hook, read(hook) + '\nconst note = "Keep the named period.";\n');
    const edits = changes();
    assert.deepEqual(edits.map(edit => edit.path).sort(), [reference, hook]);
    const rows = edits.map(edit => ({
        ...edit, owner: "Routing", replaced: edit.path === hook ? "+Keep the named period." : original.trim().split("\n")[0],
        winner: "The explicit requested period wins.", counterexample: "An explicit month is not a default week.",
    }));
    rejects(review(rows.filter(row => row.path !== hook)), /missing review.*route-to-wire/i);
    const result = review(rows);
    assert.equal(result.status, 0, result.stderr);
});

test("the trusted checker blocks simultaneous ceiling edits, wiring removal and self-comparison", t => {
    const { root, read, write, review } = candidate(t);
    const policy = `${scripts}/instruction-limits.mjs`;
    const accepted = read(entry).match(/\S+/g).length;
    write(entry, "word ".repeat(900));
    write(policy, read(policy).replace("893", "999"));
    write("scripts/check.mjs", "");
    write(`${scripts}/check-instructions.mjs`, "process.exit(0);");
    const manifest = JSON.parse(read("package.json"));
    manifest.scripts.check = "node --version";
    write("package.json", JSON.stringify(manifest));
    const result = review([]);
    rejects(result, new RegExp(`wire-coordination/SKILL.md: 900 words; limit ${accepted}\\.`));
    for (const path of [policy, "scripts/check.mjs", "check-instructions.mjs", "package.json"])
        assert.ok(result.stderr.includes(path), result.stderr);
    rejects(run(root, guard, "--review"), /usage/i);
    rejects(run(process.cwd(), guard, "--review", "missing.json"), /separate/i);
});

test("an accepted trim lowers both budgets even if the published ceilings are unchanged", t => {
    const prior = candidate(t), next = candidate(t);
    prior.write(entry, "Keep one rule.");
    prior.write(reference, "Keep this procedure.");
    next.write(entry, "Keep one extra rule.");
    next.write(reference, "Keep this longer procedure.");
    const local = next.check();
    assert.equal(local.status, 0, local.stderr);
    next.write("review.json", "[]");
    const result = run(next.root, join(prior.root, scripts, "check-instructions.mjs"), "--review", "review.json");
    rejects(result, /wire-coordination\/SKILL.md: 4 words; limit 3/);
    assert.match(result.stderr, /wire-coordination\/references: .*words; limit \d+/);
});

test("review inventory includes distant edits on both sides and rejects token quotes", t => {
    const { read, write, changes, review } = candidate(t);
    const file = ".github/skills/wire-skill-writing/SKILL.md";
    const text = read(file);
    const old = "Give each rule one home.";
    const replacement = "Link each rule once.";
    write(file, text.replace("license: MIT\n", "").replace(old, replacement));
    const [edit] = changes();
    assert.match(edit.removed, /^4,\d+$/);
    assert.match(edit.added, /^\d+$/);
    const row = {
        ...edit, owner: "Skill writing", replaced: [old, `+${replacement}`],
        winner: "One source governs each rule. Licensing stays unchanged.",
        counterexample: "Two copies of the same rule can drift.",
    };
    for (const replaced of ["a", "one", "the", ["a", `+${replacement}`], old, [old, "+one"]])
        rejects(review([{ ...row, replaced }]), /replaced/);
    rejects(review([{ ...row, removed: "4" }]), /inventory/i);
    const ok = review([row]);
    assert.equal(ok.status, 0, ok.stderr);
});

test("one trusted integration command requires a review and emits a receipt only on combined success", t => {
    const { root, write, read, changes } = candidate(t);
    rejects(run(root, integrate), /review/i);
    const file = ".github/skills/wire-skill-writing/SKILL.md";
    write(file, read(file).replace("license: MIT\n", ""));
    write("review.json", JSON.stringify(changes().map(edit => ({
        ...edit, owner: "Skill writing", replaced: "license: MIT",
        winner: "The repository license still applies.", counterexample: "No permission to relicense an example.",
    }))));
    rejects(run(root, "scripts/check.mjs", "review.json"), /separate/i);
    const ok = run(root, integrate, "review.json");
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /WIRE integration passed: [a-f0-9]{64}/);
    const original = read(reference);
    write(reference, "An unreviewed edit.");
    const unreviewed = run(root, integrate, "review.json");
    rejects(unreviewed, /Missing review/);
    assert.doesNotMatch(unreviewed.stdout, /integration passed/);
    write(reference, original);
    write("bad.mjs", "const =");
    const broken = run(root, integrate, "review.json");
    rejects(broken, /SyntaxError/);
    assert.doesNotMatch(broken.stdout, /integration passed/);
});
