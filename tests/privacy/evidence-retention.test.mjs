import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { privateFixture, fixture } from "../support/helpers.mjs";
import { replaceEvidence, loadBoardState, mergeEvidenceWithState, updateBoardState } from "../../lib/store.mjs";
import { reclaimSupersededEvidence, pinEvidenceSnapshot } from "../../lib/evidence-retention.mjs";
import { BOARD_ID } from "../../lib/evidence.mjs";

const padding = "synthetic roster padding ".repeat(40_000);
const later = () => Date.now() + 24 * 3600_000;
let cycle = 0;

async function grow(context, versions) {
    const files = [];
    for (let count = 0; count < versions; count++) {
        await replaceEvidence(context, records => ({ records, importCoverage: { counts: {}, roster: [], padding, cycle: cycle++ } }));
        files.push((await loadBoardState(context)).evidenceFile);
    }
    return files;
}
async function snapshots(context) {
    const directory = path.join(context.dataDir, "private-evidence");
    const names = (await readdir(directory)).sort();
    let bytes = 0;
    for (const name of names) bytes += (await stat(path.join(directory, name))).size;
    return { names, bytes };
}
async function reader(context) {
    const state = await loadBoardState(context);
    return { stateBytes: await readFile(path.join(context.dataDir, `${BOARD_ID}.state.json`)), merged: mergeEvidenceWithState(state, { includeHidden: true }) };
}
async function size(context, file) {
    return (await stat(path.join(context.dataDir, "private-evidence", file))).size;
}
async function age(context, files) {
    const old = new Date(Date.now() - 3600_000);
    for (const [index, file] of files.entries()) {
        const at = new Date(old.getTime() + index * 1000);
        await utimes(path.join(context.dataDir, "private-evidence", file), at, at);
    }
}

test("superseded snapshots are reclaimed while every referenced, pinned and recent file stays and the board reopens identically", async t => {
    const { root, context } = await privateFixture(t, [fixture("retained")]);
    const initial = (await loadBoardState(context)).evidenceFile;
    const files = await grow(context, 12);
    const growth = await snapshots(context);
    t.diagnostic(`Before: ${growth.names.length} snapshots, ${growth.bytes} bytes; each changed cycle retained ${(await size(context, files[5]))} more bytes.`);
    await mkdir(path.join(context.dataDir, "collector"), { recursive: true });
    await writeFile(path.join(context.dataDir, "collector", "before-dynamic-state.json"), JSON.stringify({ evidenceFile: files[2] }));
    await mkdir(path.join(root, "backups", "operator-repair", "review"), { recursive: true });
    await writeFile(path.join(root, "backups", "operator-repair", "review", "journal.json"), JSON.stringify({ core: { snapshot: { beforeFile: files[3] } } }));
    await writeFile(path.join(root, "backups", "operator-repair", "verified-manifest.json"), JSON.stringify({ files: files.map(sha256 => ({ sha256 })) }));
    pinEvidenceSnapshot(context, files[4], later() + 3600_000);
    const native = JSON.stringify({ schemaVersion: 1, contractVersion: "synthetic-native", records: [] });
    const nativeFile = `${createHash("sha256").update(native).digest("hex")}.json`;
    await writeFile(path.join(context.dataDir, "private-evidence", nativeFile), native);
    await age(context, [nativeFile, initial, ...files]);
    const before = await reader(context);

    const reclaimable = [initial, files[0], files[1], files[5], files[6], files[7], files[8]];
    let bytes = 0;
    for (const file of reclaimable) bytes += await size(context, file);
    assert.deepEqual(await reclaimSupersededEvidence(context), { removed: reclaimable.length, bytes });
    assert.deepEqual((await snapshots(context)).names, [files[2], files[3], files[4], files[9], files[10], files[11], nativeFile].sort());
    assert.deepEqual(await reader(context), before);
    assert.deepEqual(await reclaimSupersededEvidence(context), { removed: 0, bytes: 0 }, "A repeated pass finds nothing more");

    await grow(context, 3);
    assert.equal((await reclaimSupersededEvidence(context)).removed, 3, "The older superseded snapshots go once newer ones exist");
    const recent = await grow(context, 3);
    assert.deepEqual(await reclaimSupersededEvidence(context), { removed: 0, bytes: 0 }, "Snapshots written in the last minutes stay");
    assert.equal((await reclaimSupersededEvidence(context, { now: later })).removed, 3);
    assert.deepEqual((await snapshots(context)).names, [files[2], files[3], files[4], ...recent, nativeFile].sort());
    const after = await snapshots(context);
    t.diagnostic(`After: ${after.names.length} snapshots, ${after.bytes} bytes kept.`);
});

test("collection cycles keep a bounded set of snapshots", async t => {
    const { context } = await privateFixture(t);
    const sizes = [];
    for (let cycle = 0; cycle < 10; cycle++) {
        await grow(context, 1);
        await reclaimSupersededEvidence(context, { now: later });
        sizes.push((await snapshots(context)).names.length);
    }
    assert.ok(sizes.every(count => count <= 3), `Current plus two superseded: ${sizes}`);
});

test("an interrupted reclamation keeps the board readable and the next pass finishes it", async t => {
    const { context } = await privateFixture(t);
    const initial = (await loadBoardState(context)).evidenceFile;
    const files = await grow(context, 8);
    await age(context, [initial, ...files]);
    const before = await reader(context);
    let calls = 0;
    const { unlink } = await import("node:fs/promises");
    await assert.rejects(reclaimSupersededEvidence(context, { batch: 1, remove: async file => {
        if (++calls === 3) throw Object.assign(new Error("synthetic interruption"), { code: "EIO" });
        await unlink(file);
    } }), /synthetic interruption/);
    assert.equal((await snapshots(context)).names.length, 7);
    assert.deepEqual(await reader(context), before);
    assert.deepEqual((await reclaimSupersededEvidence(context, { batch: 1 })).removed, 4);
    assert.deepEqual((await snapshots(context)).names, files.slice(-3).sort());
    assert.deepEqual(await reader(context), before);
});

test("nothing is reclaimed while a local deletion is unfinished", async t => {
    const { context } = await privateFixture(t);
    const files = await grow(context, 5);
    await age(context, files);
    await updateBoardState(context, state => {
        state.deletion = { schemaVersion: 1, identities: [], events: [], contextCalls: [], pending: "op", operations: { op: { kind: "artifact-deletion" } } };
    });
    const names = (await snapshots(context)).names;
    assert.deepEqual(await reclaimSupersededEvidence(context), { removed: 0, bytes: 0, skipped: "deletion-pending" });
    assert.deepEqual((await snapshots(context)).names, names);
});
