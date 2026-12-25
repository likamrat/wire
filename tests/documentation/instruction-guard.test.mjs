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

function candidate(t, reviewer = guard) {
    const root = mkdtempSync(join(tmpdir(), "wire-instructions-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const file of [".github/skills", "AGENTS.md", "plugin", "scripts/check.mjs", "package.json", "package-lock.json"])
        cpSync(file, join(root, file), { recursive: true });
    const read = name => readFileSync(join(root, name), "utf8");
    const write = (name, value) => writeFileSync(join(root, name), value);
    const check = () => run(root, `${scripts}/check-instructions.mjs`);
    const changes = () => {
        const result = run(root, reviewer, "--changes");
        assert.equal(result.status, 0, result.stderr);
        return JSON.parse(result.stdout);
    };
    const review = rows => {
        write("review.json", JSON.stringify(rows));
        return run(root, reviewer, "--review", "review.json");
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

test("the development total includes templates and root guidance even below individual ceilings", t => {
    const { read, write, changes, review } = candidate(t);
    const template = ".github/skills/wire-coordination/assets/round-results-template.md";
    for (const file of [template, "AGENTS.md"]) {
        const original = read(file);
        write(file, original + "\nExtra guidance.\n");
        assert.deepEqual(changes().map(edit => edit.path), [file]);
        rejects(review([]), /Development instructions: .*limit/);
        write(file, original);
    }
});

test("coordinated review checks independent agreement before code and evidence for the submitted revision", t => {
    const { root, write } = candidate(t);
    const plan = {
        number: 1, coordinator: "lead", worker: "builder", reviewer: "reader",
        assumption: "Inputs stay ordered", challenge: "Reverse the records", agreement: "review-note-1",
    };
    const revision = "a".repeat(40);
    const accepted = { ...plan, revision, verdict: "accepted", evidence: "order comparison" };
    const check = (row, ...args) => {
        write("attempts.json", JSON.stringify({ cause: "ordering", attempts: [row] }));
        return run(root, integrate, ...args, "attempts.json");
    };
    const before = check(plan, "--before-code", "ordering");
    assert.equal(before.status, 0, before.stderr);
    assert.doesNotMatch(before.stdout, /integration passed/);
    const fingerprint = before.stdout.match(/plan ([a-f0-9]{64})/)[1];
    rejects(check({ ...plan, reviewer: "builder" }, "--before-code", "ordering"), /distinct/);
    rejects(check({ ...plan, worker: "lead" }, "--before-code", "ordering"), /distinct/);
    rejects(check({ ...plan, agreement: "" }, "--before-code", "ordering"), /agreement/);
    rejects(check({ ...plan, challenge: "TBD" }, "--before-code", "ordering"), /challenge/);
    rejects(check(accepted, "--before-code", "ordering"), /submitted/);
    rejects(check(accepted, "--reviewed", "ordering", revision), /plan-hash/);
    rejects(check(accepted, "--reviewed", "another", revision, fingerprint), /cause/);
    rejects(check(accepted, "--reviewed", "ordering", "b".repeat(40), fingerprint), /revision/);
    const reviewed = row => check(row, "--reviewed", "ordering", revision, fingerprint);
    rejects(reviewed({ ...accepted, evidence: "" }), /evidence/);
    rejects(reviewed({ ...accepted, verdict: "rejected" }), /rejected/);
    const result = reviewed(accepted);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /integration passed/);
    assert.ok(result.stdout.includes(`plan ${fingerprint}, revision ${revision}`));
    rejects(reviewed({ ...accepted, challenge: "Compare adjacent rows" }), /differs from the before-code receipt/);
});

test("recurrence preserves the earlier acceptance and counts it against a stricter user limit", t => {
    const { root, write } = candidate(t);
    const plan = {
        number: 1, coordinator: "lead", worker: "builder", reviewer: "reader",
        assumption: "Order is stable", challenge: "Reverse rows", agreement: "review-note-1",
    };
    const first = { ...plan, revision: "a".repeat(40), verdict: "accepted", evidence: "initial review" };
    const again = { ...plan, number: 2, agreement: "review-note-2" };
    const check = (previous, next, policy = {}) => {
        write("attempts.json", JSON.stringify({ cause: "ordering", attempts: [previous, next], ...policy }));
        return run(root, integrate, "--before-code", "ordering", "attempts.json");
    };
    rejects(check(first, again), /recurrence/);
    const recurred = { ...first, recurrence: "same fault at normal entry" };
    write("attempts.json", JSON.stringify({ cause: "ordering", attempts: [recurred] }));
    rejects(run(root, integrate, "--reviewed", "ordering", first.revision, "a".repeat(64), "attempts.json"), /recurred/);
    assert.equal(check(recurred, again).status, 0);
    rejects(check(recurred, again, { limit: 1 }), /source/);
    const policy = { limit: 1, source: "first decision" };
    rejects(check(recurred, again, policy), /limit/);
    rejects(check({ ...first, verdict: "rejected" }, again, policy), /limit/);
    const reopen = { source: "second decision", failedAssumption: "Ordering varies", alternative: "Pair by key", limit: 1 };
    assert.equal(check(recurred, { ...again, reopen }, policy).status, 0);
    rejects(check(recurred, { ...again, reopen: { ...reopen, source: policy.source } }, policy), /reused/);
    rejects(check(recurred, again, { limit: 3, source: "first decision" }), /limit/);
});

test("changing owners cannot reset rejections or reuse a decision beyond its allowance", t => {
    const { root, write } = candidate(t);
    const plan = number => ({
        number, coordinator: "lead", worker: `builder-${number}`, reviewer: "reader",
        assumption: "Stable order", challenge: "Permute records", agreement: `note-${number}`,
    });
    const rejected = number => ({
        ...plan(number), revision: String(number).repeat(40), verdict: "rejected", evidence: "Different totals",
    });
    const check = (...attempts) => {
        write("attempts.json", JSON.stringify({ cause: "ordering", attempts }));
        return run(root, integrate, "--before-code", "ordering", "attempts.json");
    };
    rejects(check(), /history/);
    rejects(check(plan(1), plan(2)), /revision/);
    rejects(check(rejected(1), plan(1)), /number/);
    assert.equal(check(rejected(1), plan(2)).status, 0);
    rejects(check(rejected(1), rejected(2), plan(3)), /limit/);
    const reopen = { source: "decision-3", failedAssumption: "Order can change", alternative: "Match stable keys", limit: 1 };
    const prior = [rejected(1), rejected(2)];
    rejects(check(...prior, { ...plan(3), reopen: { ...reopen, alternative: "" } }), /alternative/);
    assert.equal(check(...prior, { ...plan(3), reopen }).status, 0);
    const third = { ...rejected(3), reopen };
    rejects(check(...prior, third, plan(4)), /limit/);
    rejects(check(...prior, third, { ...plan(4), reopen }), /reused/);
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
    const prior = candidate(t);
    const { write, changes, review } = candidate(t, join(prior.root, scripts, "check-instructions.mjs"));
    const file = ".github/skills/wire-skill-writing/SKILL.md";
    const old = "Give each rule one home.";
    const replacement = "Link each rule once.";
    const text = `---\nname: wire-skill-writing\ndescription: Write skills.\nlicense: MIT\n---\n\n## Ownership\n\n${old}\n`;
    prior.write(file, text);
    write(file, text.replace("license: MIT\n", "").replace(old, replacement));
    const [edit] = changes();
    assert.equal(edit.removed, "4,9");
    assert.equal(edit.added, "8");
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
