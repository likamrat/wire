import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const skill = new URL("../../.github/skills/wire-coordination/", import.meta.url);
const tool = fileURLToPath(new URL("scripts/eval-results.mjs", skill));

function example(t) {
    const dir = mkdtempSync(join(tmpdir(), "wire-results-"));
    t.after(() => rmSync(dir, { recursive: true }));
    const input = join(dir, "results.json");
    const data = JSON.parse(readFileSync(new URL("assets/example.json", skill), "utf8"));
    const page = join(dir, `wire-eval-${data.build}-r${data.round}.md`);
    const details = page.replace(/\.md$/, "-details.md");
    function run(action = "--write", exit = 0) {
        writeFileSync(input, JSON.stringify(data));
        const result = spawnSync(process.execPath, [tool, input, action], { encoding: "utf8" });
        assert.equal(result.status, exit, result.stderr || result.stdout);
        return exit ? result.stderr : readFileSync(page, "utf8");
    }
    return { data, page, details, run };
}

test("a batch keeps ungraded settings out of bars and cannot close with missing grades", t => {
    const { data, run, page, details } = example(t);
    const closed = structuredClone(data);
    data.state = "in progress";
    delete data.verdict;
    data.activity = "Waiting for the second model";
    for (const prompt of data.prompts) prompt.grades["Model B"] = "pending";
    const partial = run();
    assert.match(partial, /bar \[33\.3\]\n```\n\nNot graded: Model B\./);
    assert.match(partial, /Coverage:\*\* 50% \(3\/6\)/);
    assert.doesNotMatch(partial, /line \[/);
    const batch = readFileSync(details, "utf8");
    assert.match(batch, /Waiting for the second model/);
    assert.doesNotMatch(partial, /Waiting for the second model|First grades saved/);
    data.state = "complete";
    assert.match(run("--write", 1), /graded \+ excluded/);
    assert.equal(readFileSync(page, "utf8"), partial);
    assert.equal(readFileSync(details, "utf8"), batch);
    Object.assign(data, closed);
    data.history.unshift({ round: 1, basis: "different rubric", graded: 5, passed: 5 });
    const final = run();
    assert.match(final, /line \[40, 60\]/);
    assert.match(final, /Model A \| 33\.3% \(1\/3\) \| \+33\.3 points \| 50% \(1\/2\) \| 0% \(0\/1\)/);
    assert.match(final, /Which day was busiest\? \| Model A \| 🔴 → 🟢/);
    assert.match(final, /## Not tested[\s\S]*The required view was unavailable \| 1 excluded/);
    assert.match(readFileSync(details, "utf8"), /## Not scored[\s\S]*⚪ #3 \| Model B/);
    assert.match(final, /## Prompts safe to demo[\s\S]*\| 2 \| .*🟢 \|\n\| 1 \| .*🔴 \|\n$/);
    data.prompts[0].grades["Model A"] = "pass";
    assert.match(run("--write", 1), /closed/);
});

test("a large round keeps logs and the full list out of results and rejects a pasted status history", t => {
    const { run, page, details, data } = example(t);
    data.prompts = Array.from({ length: 80 }, (_, i) => ({
        number: i + 1, kind: "known", prompt: `Question ${i + 1}?`,
        grades: { "Model A": i < 20 ? { status: "fail", reason: `Problem ${i}` } : "pass", "Model B": "pass" },
    }));
    data.history[0].prompts = data.prompts.map(prompt => ({
        ...prompt, grades: { ...prompt.grades, "Model B": { status: "partial", reason: "Missing link" } },
    }));
    data.planned = data.history[0].planned = 160;
    data.logs = Array.from({ length: 70 }, (_, i) => `Batch ${i + 1}: saved grades and checked the remaining work.`);
    const good = run();
    const full = readFileSync(details, "utf8");
    assert.ok(good.includes(`](${basename(details)})`) && full.includes(`](${basename(page)})`));
    assert.doesNotMatch(good, /Batch 70|Question 80|Results by prompt|Run details|Run log/);
    assert.match(full, /Question 80[\s\S]*Batch 70/);
    assert.equal(good.match(/^\| Problem \d+ /gm).length, 8);
    assert.equal(good.match(/🟡 → 🟢/g).length, 5);
    assert.equal(good.match(/^\| \d+ \| Question /gm).length, 5);
    assert.equal(run(page), good);
    writeFileSync(page, good.replace("## Scores", `${data.logs.join("\n")}\n\n## Scores`));
    const errors = run(page, 1);
    assert.match(errors, /60 lines and 400 words/);
    assert.match(errors, /status, log/);
    writeFileSync(page, good.replace("## Scores", "## What got better"));
    assert.match(run(page, 1), /section order/);
    writeFileSync(page, good);
    writeFileSync(details, full.replace("Batch 70", "Missing"));
    assert.match(run(page, 1), /Details differ/);
    data.summary = ["Batch 4: grading now"];
    assert.match(run("--write", 1), /status updates/);
});

test("horizontal navigation is rejected in results, details and standalone casebooks", t => {
    const { run, page, details } = example(t);
    const good = run();
    const navigation = "[Scores](#scores) · [Problems](#problems)";
    writeFileSync(page, `${good}\n${navigation}`);
    assert.match(run(page, 1), /Horizontal navigation/);
    writeFileSync(page, good);
    const full = readFileSync(details, "utf8");
    writeFileSync(details, `${full}\n${navigation}`);
    assert.match(run(page, 1), /Horizontal navigation/);
    const check = () => spawnSync(process.execPath, [tool, "--check-navigation", details], { encoding: "utf8" });
    assert.equal(check().status, 1);
    writeFileSync(details, `${full}\n- [Scores](#scores)\n- [Problems](#problems)`);
    assert.equal(check().status, 0);
});

test("read-only check rejects a stale chart, literal escapes and missing demo table together", t => {
    const { run, page } = example(t);
    const good = run();
    assert.equal(run(page), good);
    const bad = good.split("## Prompts safe to demo")[0]
        .replace(/```mermaid[^]*?```/, "![old](chart.svg)\\n");
    writeFileSync(page, bad);
    const errors = run(page, 1);
    assert.match(errors, /inline Mermaid/);
    assert.match(errors, /escaped line breaks/);
    assert.match(errors, /safe to demo last/);
    assert.equal(readFileSync(page, "utf8"), bad);
});
