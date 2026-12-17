import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    function run(action = "--write", exit = 0) {
        writeFileSync(input, JSON.stringify(data));
        const result = spawnSync(process.execPath, [tool, input, action], { encoding: "utf8" });
        assert.equal(result.status, exit, result.stderr || result.stdout);
        return exit ? result.stderr : readFileSync(page, "utf8");
    }
    return { data, page, run };
}

test("a batch keeps ungraded settings out of bars and cannot close with missing grades", t => {
    const { data, run, page } = example(t);
    const closed = structuredClone(data);
    data.state = "in progress";
    delete data.verdict;
    data.activity = "Waiting for the second model";
    for (const prompt of data.prompts) prompt.grades["Model B"] = "pending";
    const partial = run();
    assert.match(partial, /bar \[33\.3\]\n```\n\nNot graded: Model B\./);
    assert.match(partial, /Coverage:\*\* 50% \(3\/6\)/);
    assert.doesNotMatch(partial, /line \[/);
    data.state = "complete";
    assert.match(run("--write", 1), /graded \+ excluded/);
    assert.equal(readFileSync(page, "utf8"), partial);
    Object.assign(data, closed);
    data.history.unshift({ round: 1, basis: "different rubric", graded: 5, passed: 5 });
    const final = run();
    assert.match(final, /line \[40, 60\]/);
    assert.match(final, /Model A \| 33\.3% \(1\/3\) \| 100% \(3\/3\) \| 50% \(1\/2\) \| 0% \(0\/1\)/);
    assert.match(final, /## Not scored[\s\S]*⚪ #3 \| Model B/);
    assert.match(final, /## Prompts safe to demo[\s\S]*\| 2 \| .*🟢 \|\n\| 1 \| .*🔴 \|\n$/);
    data.prompts[0].grades["Model A"] = "pass";
    assert.match(run("--write", 1), /closed/);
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
