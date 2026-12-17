import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const skill = new URL("../../.github/skills/wire-end-to-end-delivery/", import.meta.url);
const check = fileURLToPath(new URL("scripts/check-release-notes.mjs", skill));

test("release notes distinguish public product help from private review material", t => {
    const dir = mkdtempSync(join(tmpdir(), "wire-release-notes-"));
    t.after(() => rmSync(dir, { recursive: true }));
    const draft = join(dir, "notes.md");
    const guide = readFileSync(new URL("references/release-notes.md", skill), "utf8");
    const excerpt = guide.match(/```markdown\r?\n([^]*?)```/)[1];
    const run = (...options) => spawnSync(process.execPath, [check, draft, ...options], { encoding: "utf8" });
    writeFileSync(draft, `${excerpt}- [Learn how we evaluate WIRE](https://github.com/likamrat/wire/blob/main/docs/evaluations.md).\n`);
    const small = run("--sections=Changed");
    assert.equal(small.status, 0, small.stderr);
    assert.match(run().stderr, /Missing ### Added/);

    const broken = `### Added
- Internal notes: Round 8 passed.
### Changed
#### Setup
#### Reports
- [Private copy](file:///tmp/notes.md)
### Fixed
- See the worker discussion.
`;
    writeFileSync(draft, broken);
    const result = run();
    assert.equal(result.status, 1);
    for (const issue of ["Missing opening", "Missing ### Removed", "missing ####", "empty area", "internal process", "private paths"])
        assert.ok(result.stderr.includes(issue), result.stderr);
    assert.equal(readFileSync(draft, "utf8"), broken);
});
