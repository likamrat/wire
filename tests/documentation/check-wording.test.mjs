import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const skill = new URL("../../.github/skills/wire-docs-writing/", import.meta.url);
const check = fileURLToPath(new URL("scripts/check-wording.mjs", skill));
const run = (input, ...args) => spawnSync(process.execPath, [check, ...args], { input, encoding: "utf8" });

test("wording findings identify the Markdown line without quoting private identifiers", () => {
    const lines = [
        "Dec 17", "2026-12-17", "2026-12-17T05:00Z", "v0.2.19", "Version 1.2.3", "Round 7", "test.19",
        "session-abc123", "Session ID: abc123", "session abc123", "12345678-1234-4321-9876-abcdef123456",
        "Currently unavailable", "Recently added", "Coming soon", "For now", "As of now", "At the moment",
        "WIRE now supports X", "It now shows errors", "It now includes charts", "It now uses tabs", "It now has Help",
        "It is now visible", "You can now save", "No longer supported", "This is new", "New in WIRE",
        "This is new in WIRE", "A new feature", "Newly added", "The latest version", "the latest release",
        "the latest build", "After the bug", "Build # 12", "This is **new** in WIRE", "Session ID: `abc123`",
    ];
    const result = run(["# Guide", "", ...lines].join("\r\n"), "-");
    assert.equal(result.status, 1, result.stderr);
    for (const [index, line] of lines.entries())
        assert.ok(result.stderr.includes(`-:${index + 3}:`), `Missed ${line}: ${result.stderr}`);
    assert.doesNotMatch(result.stderr, /abc123|abcdef123456/);
});

test("release exceptions allow dates and versions only in the named input", () => {
    const notes = "## What's new in v1.2.3\nDecember 17, 2026\n";
    const allowed = run(notes, "-", "--allow-versions=-");
    assert.equal(allowed.status, 0, allowed.stderr);
    const other = run(notes, "--allow-versions=CHANGELOG.md", "-");
    assert.equal(other.status, 1);
    assert.match(other.stderr, /-:1:/);
    assert.match(other.stderr, /-:2:/);
    const leaked = run(`${notes}Round 8`, "--allow-versions=-", "-");
    assert.equal(leaked.status, 1);
    assert.match(leaked.stderr, /-:3:/);
    assert.equal(run(notes, "--allow-versions=./-", "-").status, 1);
});

test("bad inputs fail even alongside a valid Markdown file", () => {
    const guide = fileURLToPath(new URL("SKILL.md", skill));
    for (const arg of ["--allow-versions=", "--unknown", check, `${guide}.missing.md`]) {
        const result = run("", guide, arg);
        assert.equal(result.status, 2, arg);
        assert.ok(result.stderr.trim());
    }
});

test("scan a skill folder and ordinary instructions without mistaking them for announcements", () => {
    const instructions = [
        "Open **What's new**. The session-specific label is unknown.",
        "Start a new round. Mark each question **repeated** or **new**.",
        "A single-owner delivery needs no new worker. Send the new instructions.",
        "New receipts must not claim a human text review.",
        "Use the latest saved grades. Check the whole range, not just the latest fixes.",
        "Choose it now. Confirm the release is Latest.",
    ];
    const result = run(instructions.join("\n"), fileURLToPath(skill), "-");
    assert.equal(result.status, 0, result.stderr);
});
