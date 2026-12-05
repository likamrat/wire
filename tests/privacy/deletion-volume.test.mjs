import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { privateFixture, fixture } from "../support/helpers.mjs";
import { replaceEvidence, loadBoardState } from "../../lib/store.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { BOARD_ID } from "../../lib/evidence.mjs";

const scope = { scope: "all", timeContext: { timeZone: "UTC", locale: "en-US" } };

test("over 512 MiB of retained copies previews and cancels without writes, deduplicates accurately, and purges with bounded heap", { timeout: 180000 }, async t => {
    const record = fixture("large-copy");
    const { context } = await privateFixture(t, [record]);
    const padding = "synthetic roster padding ".repeat(Math.ceil(4 * 1024 ** 2 / 25));
    for (let version = 0; version < 132; version++) await replaceEvidence(context, () => ({
        records: [record], importCoverage: { counts: {}, roster: [], padding, version },
    }));
    const directory = path.join(context.dataDir, "private-evidence");
    const names = await readdir(directory);
    let bytes = 0;
    for (const name of names) bytes += (await stat(path.join(directory, name))).size;
    assert.ok(bytes > 512 * 1024 ** 2, `Exercise the failed production threshold, not a small proxy: ${bytes} bytes`);
    const stateFile = path.join(context.dataDir, `${BOARD_ID}.state.json`);
    const before = await readFile(stateFile);
    const controller = createDeletionController(context);
    const first = await controller.preview("panel", scope);
    assert.equal(first.counts.records, 1);
    assert.equal(first.counts.toolCalls, 1);
    assert.equal(first.counts.retainedOnly, 0);
    controller.cancel("panel", first.operationId);
    assert.deepEqual(await readFile(stateFile), before);
    assert.deepEqual(await readdir(directory), names);
    for (const name of names) assert.equal(createHash("sha256").update(await readFile(path.join(directory, name))).digest("hex") + ".json", name);
    const preview = await controller.preview("panel", scope);
    assert.equal(preview.counts.records, 1);
    const result = await controller.confirm("panel", { operationId: preview.operationId, confirmed: true });
    assert.equal(result.phase, "complete");
    assert.deepEqual((await loadBoardState(context)).evidence, []);
    const after = await readdir(directory);
    assert.ok(names.every(name => !after.includes(name)), "All original private-content copies were removed");
    for (const name of after) assert.deepEqual(JSON.parse(await readFile(path.join(directory, name))).records, []);
    t.diagnostic(`Synthetic retained input ${bytes} bytes in ${names.length} snapshots; one canonical record deleted. Run also under --max-old-space-size=192.`);
});

test("oversized individual inputs fail explicitly without changing any collected state", async t => {
    const { context } = await privateFixture(t);
    await replaceEvidence(context, records => ({ records, importCoverage: { padding: "x".repeat(17 * 1024 ** 2) } }));
    const before = await readFile(path.join(context.dataDir, `${BOARD_ID}.state.json`));
    await assert.rejects(createDeletionController(context).preview("panel", scope), error => error.status === 413 && /per-file/.test(error.message));
    assert.deepEqual(await readFile(path.join(context.dataDir, `${BOARD_ID}.state.json`)), before);
    assert.equal((await loadBoardState(context)).evidence.length, 1);
});

test("the unique-content budget fails closed instead of accumulating an unbounded scan", { timeout: 60000 }, async t => {
    const unique = await privateFixture(t);
    const text = "x".repeat(512 * 1024);
    for (let version = 0; version < 129; version++) {
        const record = fixture(`unique-${version}`);
        record.userPrompt.text = text;
        await replaceEvidence(unique.context, () => ({ records: [record] }));
    }
    const stateFile = path.join(unique.context.dataDir, `${BOARD_ID}.state.json`);
    const before = await readFile(stateFile);
    await assert.rejects(createDeletionController(unique.context).preview("panel", scope), error => error.status === 413 && /64 MiB.*memory budget/.test(error.message));
    assert.deepEqual(await readFile(stateFile), before);
});

test("checkpoint events past the 32 MiB metadata budget are read one source at a time, so a day and All preview and All deletes", { timeout: 180000 }, async t => {
    const record = fixture("busy-store");
    const { context } = await privateFixture(t, [record]);
    const directory = path.join(context.dataDir, "collector", "c".repeat(64));
    await mkdir(directory, { recursive: true });
    // Many chats with many small events, like a long-used store: about 45 MiB of compact event metadata in total.
    const sources = 36, perSource = 10000;
    for (let source = 0; source < sources; source++) {
        const id = `00000000-0000-4000-8000-${String(source).padStart(12, "0")}`;
        const events = Array.from({ length: perSource }, (_, index) => ({
            id: `${id}-event-${index}`, type: index % 2 ? "assistant.turn_end" : "tool.execution_start", timestamp: "2026-09-29T12:00:00Z",
            data: index % 2 ? {} : { toolCallId: `${id}-call-${index}`, toolName: "synthetic" } }));
        await writeFile(path.join(directory, `${id}.json`), JSON.stringify({ schemaVersion: 1, cursor: { offset: 64 }, events }));
    }
    await writeFile(path.join(directory, "test-session.json"), JSON.stringify({ schemaVersion: 1, cursor: { offset: 64 }, events: [
        { id: "test-start-busy-store", type: "tool.execution_start", timestamp: "2026-09-30T12:00:00Z", data: { toolCallId: "test-call-busy-store" } },
        { id: "kept-other-day", type: "assistant.turn_end", timestamp: "2026-09-29T12:00:00Z", data: {} },
    ] }));
    const names = (await readdir(directory)).sort();
    const recoveryFile = path.join(context.dataDir, "prior-state.snapshot.json");
    await writeFile(recoveryFile, JSON.stringify(await loadBoardState(context)));
    const bytes = async () => Object.fromEntries(await Promise.all(names.map(async name => [name, await readFile(path.join(directory, name), "utf8")])));
    const before = await bytes();
    const controller = createDeletionController(context);

    const day = await controller.preview("panel", { scope: "range", from: "2026-09-30", to: "2026-09-30", timeContext: scope.timeContext });
    assert.equal(day.counts.records, 1);
    assert.equal(day.counts.localCopies, 4, "Evidence, review state, its recovery copy and only the one chat's checkpoint change");
    controller.cancel("panel", day.operationId);
    const preview = await controller.preview("panel", scope);
    assert.equal(preview.counts.records, 1);
    assert.equal(preview.counts.localCopies, sources + 4);
    assert.deepEqual(await bytes(), before, "Previews read without writing");

    assert.equal((await controller.confirm("panel", { operationId: preview.operationId, confirmed: true })).phase, "complete");
    for (const name of names) assert.deepEqual(JSON.parse(await readFile(path.join(directory, name), "utf8")).events, [], name);
    const { deletion, evidence } = await loadBoardState(context);
    assert.deepEqual(evidence, []);
    assert.equal(deletion.events.length, sources * perSource + 2, "Every deleted event stays suppressed");
    assert.equal(deletion.contextCalls.length, sources * perSource / 2 + 1);
    const recovery = JSON.parse(await readFile(recoveryFile, "utf8"));
    assert.deepEqual(recovery.cards, {});
    assert.deepEqual([recovery.deletion.epoch, recovery.deletion.events, recovery.deletion.contextCalls], [deletion.epoch, [], []],
        "The live state alone holds the markers, so the recovery copy stays within the per-file limit");
    const again = await controller.preview("panel", { scope: "range", from: "2026-09-29", to: "2026-09-30", timeContext: scope.timeContext });
    assert.equal(again.counts.records, 0, "Delete activity still previews after deleting everything");
    controller.cancel("panel", again.operationId);
    t.diagnostic(`${sources * perSource + 2} checkpoint events in ${names.length} chats.`);
});

test("other retained metadata past 32 MiB still fails closed", { timeout: 60000 }, async t => {
    const { context } = await privateFixture(t);
    const directory = path.join(context.dataDir, "recorder-attempts");
    await mkdir(directory, { recursive: true });
    for (let index = 0; index < 3; index++) await writeFile(path.join(directory, `${String(1790000000000 + index)}-${"0".repeat(8)}-0000-4000-8000-${String(index).padStart(12, "0")}.attempt.json`),
        JSON.stringify({ startedAt: "2026-09-30T12:00:00Z", padding: "x".repeat(12 * 1024 ** 2) }));
    await assert.rejects(createDeletionController(context).preview("panel", scope), error => error.status === 413 && /32 MiB.*memory budget/.test(error.message));
    assert.equal((await loadBoardState(context)).evidence.length, 1);
});
