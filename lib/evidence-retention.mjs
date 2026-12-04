import { createReadStream } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { exclusiveBoard, onEvidenceSnapshotStaged, resolveDataDir } from "./store.mjs";

// Each changed collection cycle writes a complete content-addressed board snapshot and moves
// the board pointer to it. Superseded snapshots are reclaimed here. Kept, and why:
// - the snapshot the committed board points to (all screens, Search and reports read it);
// - every snapshot named anywhere in WIRE's own metadata in the store or its backups folder (state,
//   recovery receipts, migration manifest, before-dynamic backup, deletion staging, repair journals);
// - snapshots a prepared report preview has pinned until it can no longer be saved;
// - the newest superseded snapshots, and any written in the last few minutes;
// - every file that is not recognizably a board snapshot (Microsoft 365 retention blocks).
// Only an unreferenced, older board snapshot is unlinked. Unlinking never changes a pointer,
// so an interrupted pass leaves a readable store and the next pass resumes.
export const EVIDENCE_RETENTION = Object.freeze({ newestSuperseded: 2, minAgeMs: 2 * 60_000, batch: 1000, delayMs: 30_000 });

const snapshotName = /^[a-f0-9]{64}\.json$/;
const hashToken = /[a-f0-9]{64}/g;
const checkpointDirectory = /^[a-f0-9]{64}$/;
const boardHead = /^\{"(?:records|importCoverage)":/;
const pins = new Map();

export function pinEvidenceSnapshot(session, file, until) {
    if (!snapshotName.test(file ?? "") || !Number.isFinite(until)) return;
    const key = resolveDataDir(session);
    if (!pins.has(key)) pins.set(key, new Map());
    const held = pins.get(key);
    held.set(file, Math.max(held.get(file) ?? 0, until));
}

function pinned(dir, now) {
    const held = pins.get(dir) ?? new Map();
    for (const [file, until] of held) if (until < now) held.delete(file);
    return held;
}

async function scanTokens(file, found) {
    let carry = "";
    for await (const chunk of createReadStream(file, { encoding: "latin1", highWaterMark: 1024 ** 2 })) {
        const text = carry + chunk;
        for (const match of text.matchAll(hashToken)) found.add(match[0]);
        carry = text.slice(-63);
    }
}

// Any 64-hex token in WIRE-owned metadata counts as a reference. Over-matching only keeps more.
// Collector checkpoint folders hold copies of source chat events, not WIRE pointers. The store's
// sibling backups folder (managed migration and operator repair backups) is read too, so a backed-up
// board or repair journal can still be restored; its *manifest.json inventories only list files
// that existed when the backup was taken and do not depend on them.
async function metadataReferences(dir) {
    const found = new Set();
    async function walk(directory, inBackups) {
        let entries;
        try { entries = await readdir(directory, { withFileTypes: true }); }
        catch (error) { if (inBackups && error.code === "ENOENT" && directory === backups) return; throw error; }
        for (const entry of entries) {
            if (entry.isDirectory()) {
                if (entry.name === "private-evidence" || path.basename(directory) === "collector" && checkpointDirectory.test(entry.name)) continue;
                await walk(path.join(directory, entry.name), inBackups);
            } else if (entry.isFile() && !(inBackups && /manifest\.json$/i.test(entry.name))) {
                await scanTokens(path.join(directory, entry.name), found);
            }
        }
    }
    const backups = path.join(path.dirname(dir), "backups");
    await walk(dir, false);
    await walk(backups, true);
    return found;
}

async function isBoardSnapshot(file) {
    const handle = await open(file, "r");
    try {
        const head = Buffer.alloc(24);
        const { bytesRead } = await handle.read(head, 0, head.length, 0);
        return boardHead.test(head.subarray(0, bytesRead).toString("latin1"));
    } finally { await handle.close(); }
}

async function reclaimBatch(session, { now, limit, remove, keepNewest }) {
    return exclusiveBoard(session, async state => {
        if (state.deletion?.pending) return { removed: 0, bytes: 0, more: false, skipped: "deletion-pending" };
        const dir = resolveDataDir(session), evidence = path.join(dir, "private-evidence");
        const keep = await metadataReferences(dir);
        if (state.evidenceFile) keep.add(state.evidenceFile.slice(0, -5));
        for (const item of state.nativeRetention?.partitions ?? []) keep.add(String(item.file).slice(0, 64));
        for (const file of pinned(dir, now).keys()) keep.add(file.slice(0, -5));
        let names;
        try { names = await readdir(evidence); }
        catch (error) { if (error.code === "ENOENT") return { removed: 0, bytes: 0, more: false }; throw error; }
        const unreferenced = [];
        for (const name of names) {
            if (!snapshotName.test(name) || keep.has(name.slice(0, 64))) continue;
            const file = path.join(evidence, name), info = await lstat(file);
            if (info.isFile() && info.nlink === 1) unreferenced.push({ file, size: info.size, mtime: info.mtimeMs });
        }
        unreferenced.sort((a, b) => b.mtime - a.mtime);
        // Newest first: skip the newest superseded board snapshots, then select only old enough ones.
        let skipped = 0, more = false;
        const eligible = [];
        for (const item of unreferenced) {
            if (skipped >= keepNewest && now - item.mtime < EVIDENCE_RETENTION.minAgeMs) continue;
            if (!await isBoardSnapshot(item.file)) continue;
            if (skipped < keepNewest) { skipped++; continue; }
            if (eligible.length === limit) { more = true; break; }
            eligible.push(item);
        }
        let removed = 0, bytes = 0;
        for (const item of eligible) {
            try { await remove(item.file); }
            catch (error) { if (error.code === "ENOENT") continue; throw error; }
            removed++; bytes += item.size;
        }
        return { removed, bytes, more };
    }, { readOnly: true });
}

// Runs in the board writer queue, one bounded batch per admission so collection is not held up.
export async function reclaimSupersededEvidence(session, { now = Date.now, batch = EVIDENCE_RETENTION.batch, remove = unlink,
    keepNewest = EVIDENCE_RETENTION.newestSuperseded } = {}) {
    if (session.waitForWriterActivation) await session.waitForWriterActivation();
    const total = { removed: 0, bytes: 0 };
    for (;;) {
        const result = await reclaimBatch(session, { now: now(), limit: batch, remove, keepNewest });
        total.removed += result.removed; total.bytes += result.bytes;
        if (result.skipped) return { ...total, skipped: result.skipped };
        if (!result.more || !result.removed) return total;
        await new Promise(resolve => setImmediate(resolve));
    }
}

// Reclaims once at startup and again shortly after each new board snapshot is staged.
export function createEvidenceReclaimer(session, { delayMs = EVIDENCE_RETENTION.delayMs, log = console } = {}) {
    let timer = null, running = null, again = false, closed = false;
    const run = () => {
        timer = null;
        if (closed) return;
        if (running) { again = true; return; }
        running = reclaimSupersededEvidence(session).then(result => {
            if (result.removed) log.info?.("[workiq-runtime] reclaimed superseded evidence snapshots", { files: result.removed, bytes: result.bytes });
        }, error => {
            log.warn?.("[workiq-runtime] evidence reclamation skipped", { code: error.code ?? "INTERNAL" });
        }).finally(() => {
            running = null;
            if (again && !closed) { again = false; schedule(); }
        });
    };
    const schedule = () => {
        if (closed || timer) return;
        timer = setTimeout(run, delayMs);
        timer.unref?.();
    };
    const unsubscribe = onEvidenceSnapshotStaged(session, schedule);
    return {
        start() { if (!closed && !timer && !running) run(); },
        async close() {
            closed = true;
            unsubscribe();
            if (timer) clearTimeout(timer);
            await running;
        },
    };
}
