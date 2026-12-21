import { rawSessionId } from "./cli-sources.mjs";
import { open, mkdir, readFile, readlink, realpath, unlink, stat as fileStat } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { isUtf8 } from "node:buffer";
import path from "node:path";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { BoardError, writeExclusive, preparePublicationCheck, replaceFile } from "./store.mjs";
import { historyGap, isHistoryGap, validEventEnvelope } from "./prompt-linkage.mjs";
import { hostPaths } from "./host-paths.mjs";
import { recordedChatSetup } from "../web/copilot-facts.mjs";

const ownedCollectorLocks = new Map();
const reviewedClaims = new AsyncLocalStorage();
export const hash = value => createHash("sha256").update(value).digest("hex");
export const sourceFileStamp = value => [value.dev, value.ino, value.birthtimeMs, value.size, value.mtimeMs, value.ctimeMs].join(":");
let writerHostPromise;
export function collectorHostIdentity() {
    writerHostPromise ??= (async () => {
        if (process.platform !== "linux") return Object.freeze({
            schemaVersion: 1, platform: process.platform, machine: hash(os.hostname()),
            bootId: null, pidNamespace: "global",
        });
        try {
            const [machine, boot, namespace] = await Promise.all([
                readFile("/etc/machine-id", "utf8"), readFile("/proc/sys/kernel/random/boot_id", "utf8"),
                readlink("/proc/self/ns/pid"),
            ]);
            if (!/^[a-f0-9]{32}$/i.test(machine.trim())
                || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(boot.trim())
                || !/^pid:\[\d+\]$/.test(namespace)) throw new Error("Unqualified Linux process namespace.");
            return Object.freeze({ schemaVersion: 1, platform: "linux", machine: hash(machine.trim()),
                bootId: boot.trim(), pidNamespace: namespace });
        } catch (error) {
            throw Object.assign(new BoardError("This host's writer identity cannot be verified. No writer was started.", 503),
                { code: "COLLECTOR_HOST_UNAVAILABLE", cause: error });
        }
    })();
    return writerHostPromise;
}
function validWriterHost(value) {
    return value && Object.keys(value).length === 5 && value.schemaVersion === 1
        && typeof value.platform === "string" && /^[a-f0-9]{64}$/.test(value.machine ?? "")
        && (value.platform === "linux"
            ? /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.bootId ?? "") && /^pid:\[\d+\]$/.test(value.pidNamespace ?? "")
            : value.bootId === null && value.pidNamespace === "global");
}
export async function readJson(file, missing = null) {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return missing; throw error; }
}
export async function atomicJson(file, value, { assertCurrent, preparePublication } = {}) {
    if (assertCurrent !== undefined && typeof assertCurrent !== "function") throw new TypeError("Invalid atomic-write guard.");
    if (preparePublication !== undefined && (typeof preparePublication !== "function" || typeof assertCurrent !== "function")) {
        throw new TypeError("Publication preparation requires its synchronous guard.");
    }
    const check = () => { assertCurrent?.(); };
    await preparePublicationCheck(check, preparePublication);
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
        await writeExclusive(temp, JSON.stringify(value));
        // Async source revalidation is preparation, never a replacement for the final synchronous guard.
        await preparePublicationCheck(check, preparePublication);
        await replaceFile(temp, file, check);
    } catch (error) {
        try { await unlink(temp); } catch (cleanup) { if (cleanup.code !== "ENOENT") throw new AggregateError([error, cleanup], "Atomic write cleanup failed."); }
        throw error;
    }
}

// The managed crash path reserves BOTH existing stale leases before reading
// the operation journals. A competing ordinary reclaim uses the same guards.
// A lease written before this computer last started belongs to a writer that a
// restart ended: its PID may since name another process, and on Linux the boot
// in its host identity has changed, so neither proves a live writer.
export async function withReviewedCollectorClaims(work, { bootedAt = Date.now() - os.uptime() * 1000 } = {}) {
    const claims = new Map();
    async function reserve(directory, pid, run) {
        const file = path.join(directory, "collector.lock");
        if (await realpath(file) !== file) throw new BoardError("The reviewed writer path changed.", 409);
        const guard = `${file}.recovery`;
        const handle = await open(guard, "wx", 0o600);
        try {
            const owner = await readJson(file), host = await collectorHostIdentity();
            const restarted = (await fileStat(file)).mtimeMs < bootedAt - 5000 && owner?.host?.platform === host.platform && owner.host.machine === host.machine;
            if (owner?.pid !== pid || Object.keys(owner).length !== 3
                || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner.token)
                || !restarted && !isDeepStrictEqual(owner.host, host)) throw new BoardError("The writer PID or host does not match.", 409);
            if (!restarted) assertProcessExited(pid);
            claims.set(file, owner);
            return await run(owner);
        } finally {
            claims.delete(file);
            try { await handle.close(); } finally { await unlink(guard); }
        }
    }
    return reviewedClaims.run(claims, () => work(reserve));
}

export function assertProcessExited(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) throw new BoardError("Invalid reviewed process identity.", 409);
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") return; throw error; }
    throw new BoardError("The original process is live or its PID has been reused.", 409);
}

export async function acquireCollectorLock(dataDir) {
    const host = await collectorHostIdentity();
    await mkdir(dataDir, { recursive: true });
    const key = path.resolve(dataDir);
    const file = path.join(dataDir, "collector.lock");
    const owner = { pid: process.pid, token: randomUUID(), host };
    async function claim() { await writeExclusive(file, JSON.stringify(owner)); }
    const reviewed = reviewedClaims.getStore()?.get(file);
    if (reviewed) {
        if (!isDeepStrictEqual(await readJson(file), reviewed)) throw new BoardError("The reviewed writer lease changed.", 409);
        // The stale file remains present until the new owner is published.
        await atomicJson(file, owner);
        reviewedClaims.getStore().delete(file);
    } else try { await claim(); }
    catch (error) {
        if (error.code !== "EEXIST") throw error;
        // Only one process may reclaim a dead owner. A live/reused PID fails closed.
        const recovery = `${file}.recovery`;
        let handle;
        try { handle = await open(recovery, "wx", 0o600); }
        catch (error) { if (error.code === "EEXIST") throw new BoardError("Collector lock recovery is in progress. Retry after its owner exits.", 409); throw error; }
        try {
            const previous = await readJson(file);
            if (previous) {
                if (!Number.isInteger(previous.pid) || previous.pid < 1) throw new BoardError("Collector lock is invalid. Inspect the private lock before recovery.", 409);
                if (!validWriterHost(previous.host)) throw Object.assign(new BoardError(
                    "The saved writer lock has no verified host identity. Close its original owner before changing hosts; no second writer was started.", 409),
                { code: "COLLECTOR_OWNER_UNQUALIFIED" });
                if (previous.host.platform !== host.platform || previous.host.machine !== host.machine
                    || previous.host.bootId === host.bootId && previous.host.pidNamespace !== host.pidNamespace) {
                    throw Object.assign(new BoardError("Another host or process namespace owns this private collection. No second writer was started.", 409),
                        { code: "COLLECTOR_OWNER_FOREIGN" });
                }
                // A PID probe is meaningful only in the same machine/boot/namespace.
                let alive = previous.host.bootId === host.bootId;
                if (alive) {
                    try { process.kill(previous.pid, 0); } catch (error) { if (error.code === "ESRCH") alive = false; else throw error; }
                }
                if (alive) throw new BoardError("Another runtime owns this private collection. No second writer was started.", 409);
                await unlink(file);
            }
            await claim();
        } finally { await handle.close(); await unlink(recovery); }
    }
    ownedCollectorLocks.set(key, owner);
    return async () => {
        try {
            const current = await readJson(file);
            if (current?.token !== owner.token || current?.pid !== owner.pid
                || JSON.stringify(current?.host) !== JSON.stringify(owner.host)) throw new Error("Collector writer lock ownership changed.");
            await unlink(file);
        } finally {
            if (ownedCollectorLocks.get(key) === owner) ownedCollectorLocks.delete(key);
        }
    };
}

export async function assertCollectorLockOwned(dataDir) {
    const owned = typeof dataDir === "string" ? ownedCollectorLocks.get(path.resolve(dataDir)) : undefined;
    if (!owned) throw Object.assign(new BoardError("The existing collector must own the private writer lock.", 409),
        { code: "COLLECTOR_LOCK_REQUIRED" });
    const current = await readJson(path.join(dataDir, "collector.lock"));
    if (current?.token !== owned.token || current?.pid !== owned.pid
        || JSON.stringify(current?.host) !== JSON.stringify(owned.host)) {
        throw Object.assign(new BoardError("Collector writer lock ownership changed; no write was admitted.", 409),
            { code: "COLLECTOR_LOCK_CHANGED" });
    }
}

export const TAIL_LIMITS = Object.freeze({
    initialFileBytes: 64 * 1024 ** 2, chunkBytes: 4 * 1024 ** 2,
    cycleBytes: 32 * 1024 ** 2, maxLineBytes: 1024 ** 2,
    maxContextBytes: 512 * 1024, maxContextEvents: 2000,
    // One accepted original must survive until its first call, independently of general correlation context.
    maxPendingPromptBytes: 1024 ** 2 + 2048,
});

// A tool result can be written twice into one entry (content and detailedContent), and again
// into its postToolUse hook. Such an entry is read in pieces, never held whole.
export const LARGE_LINE_LIMITS = Object.freeze({
    lineBytes: 24 * 1024 ** 2, pieceBytes: 1024 ** 2,
    // How far back a completion's own start, hooks and other large entries can be read again.
    lookbehindBytes: 24 * 1024 ** 2,
    // A read that starts a collection cycle or a check's reading step may read one entry up to this size,
    // and again its postToolUse hook holding the same result, beyond the ordinary budget. Memory stays at one piece;
    // only that cycle or step reads more. A larger entry stays unread and says so.
    entryBytes: 64 * 1024 ** 2,
    cycleBytes: 2 * 64 * 1024 ** 2 + 4 * TAIL_LIMITS.chunkBytes,
    // One verified read, including entries read in pieces: a completion read whole and the read back over its hook.
    spanBytes: 2 * 64 * 1024 ** 2 + 4 * TAIL_LIMITS.chunkBytes,
});

export function hasUnfinishedLastEntry(cursor) {
    return cursor.backlogBytes === cursor.partialBytes && (cursor.partialBytes > 0 || cursor.skipping === true);
}

export function tailReadBudget(cursor, availableBytes) {
    const partial = cursor?.partialBytes ?? 0;
    if (!Number.isSafeInteger(availableBytes) || availableBytes < 0 || availableBytes > TAIL_LIMITS.cycleBytes
        || !Number.isSafeInteger(partial) || partial < 0 || partial >= TAIL_LIMITS.chunkBytes) {
        throw new TypeError("Invalid pending-tail read budget.");
    }
    const budget = Math.min(availableBytes, TAIL_LIMITS.chunkBytes);
    return partial && partial >= budget ? 0 : budget;
}

export function contextFits(events) {
    const latest = events.findLast(event => event.type === "user.message" || isHistoryGap(event));
    const pending = isHistoryGap(latest) || latest?.data?.wirePromptCapture?.version === 1 ? latest : undefined;
    return events.length <= TAIL_LIMITS.maxContextEvents
        && (!pending || Buffer.byteLength(JSON.stringify(pending)) <= TAIL_LIMITS.maxPendingPromptBytes)
        && Buffer.byteLength(JSON.stringify(events.filter(event => event !== pending))) <= TAIL_LIMITS.maxContextBytes;
}

// A fresh bounded read, not a saved-start assertion or a rewind of the main cursor.
// entryBytes: the completion was read whole in a cycle or step that may take one entry that large; read back as far
// as its postToolUse hook, which holds the same result, can reach, and read that hook whole too.
export async function readCompletionLookbehind(file, sessionId, completion, recovery, budget, precedingFrom, { entryBytes } = {}) {
    if (!Number.isSafeInteger(budget) || budget < TAIL_LIMITS.chunkBytes) {
        throw new RangeError("Completion lookbehind requires its full bounded read budget.");
    }
    if (entryBytes !== undefined && (!Number.isSafeInteger(entryBytes) || entryBytes < LARGE_LINE_LIMITS.lineBytes
        || entryBytes > LARGE_LINE_LIMITS.entryBytes || budget > LARGE_LINE_LIMITS.cycleBytes)) {
        throw new RangeError("Completion lookbehind accepts only a bounded large-entry read.");
    }
    if (completion?.event?.type !== "tool.execution_complete" || !Number.isSafeInteger(completion.offset)
        || !Number.isSafeInteger(completion.endOffset) || completion.offset < 0 || completion.endOffset <= completion.offset
        || (precedingFrom === undefined ? !/^[a-f0-9]{64}$/.test(completion.sha256 ?? "") || !/^[a-f0-9]{64}$/.test(completion.endAnchor ?? "")
            : !Number.isSafeInteger(precedingFrom) || precedingFrom < 0 || precedingFrom > completion.offset
                || !/^[a-f0-9]{64}$/.test(completion.startAnchor ?? ""))
        || typeof recovery?.sourceIdentity !== "string" || typeof recovery.sourceStamp !== "string") {
        throw new TypeError("Completion lookbehind requires an exact original completion fence.");
    }
    let bytesRead = 0;
    // Startup, four tail guards and our boundary anchor, with one byte spare.
    const payloadLimit = TAIL_LIMITS.chunkBytes - (65536 + 5 * 128 + 1);
    const endOffset = precedingFrom === undefined ? completion.endOffset : completion.offset;
    const changed = () => Object.assign(new BoardError("Source history changed during completion qualification. Prior evidence retained.", 409),
        { code: "HISTORY_SOURCE_CHANGED" });
    const cursorAt = async offset => {
        const handle = await open(file, "r");
        let anchor, skipping = false;
        try {
            if (sourceFileStamp(await handle.stat()) !== recovery.sourceStamp) throw changed();
            const prefix = Buffer.alloc(Math.min(offset, 128));
            const read = await handle.read(prefix, 0, prefix.length, offset - prefix.length);
            bytesRead += read.bytesRead;
            if (read.bytesRead !== prefix.length) throw changed();
            anchor = hash(prefix);
            if (offset) skipping = prefix.at(-1) !== 10;
        } finally { await handle.close(); }
        return { identity: recovery.sourceIdentity, offset, anchor, skipping,
            ...(skipping ? { skipReason: "initial-window" } : {}),
            droppedBytes: offset, rotations: 0, malformedLines: 0, oversizedLines: 0 };
    };
    const callId = completion.event.data?.toolCallId;
    const hasStart = found => found?.original.some(({ event }) => event.type === "tool.execution_start" && event.data?.toolCallId === callId);
    // A window that begins inside an entry sees only its end, so that part's length alone can't tell whether the entry is
    // large (such as the call's own postToolUse hook). Look for that entry's start within the 1 MiB line limit before the window.
    const beganInsideLarge = async (offset, firstEntry) => {
        const visible = firstEntry - offset;
        if (visible > TAIL_LIMITS.maxLineBytes) return true;
        const length = Math.min(offset, TAIL_LIMITS.maxLineBytes - visible + 1);
        const handle = await open(file, "r");
        try {
            if (sourceFileStamp(await handle.stat()) !== recovery.sourceStamp) throw changed();
            const probe = Buffer.alloc(length), read = await handle.read(probe, 0, length, offset - length);
            bytesRead += read.bytesRead;
            if (read.bytesRead !== length) throw changed();
            return length === TAIL_LIMITS.maxLineBytes - visible + 1 && probe.indexOf(10) === -1;
        } finally { await handle.close(); }
    };
    try {
        let narrow = null;
        if (endOffset - completion.offset <= payloadLimit) {
            const previous = await cursorAt(Math.max(precedingFrom ?? 0, endOffset - payloadLimit));
            let tail;
            try {
                tail = await readTail(file, sessionId, previous, TAIL_LIMITS.chunkBytes - bytesRead, {
                    completionMetadata: true, copilotTelemetry: true, chargeGuards: precedingFrom !== undefined,
                    fence: { identity: recovery.sourceIdentity, endOffset, anchor: precedingFrom === undefined ? completion.endAnchor : completion.startAnchor },
                });
            } catch (error) { bytesRead += error.bytesRead ?? 0; throw error; }
            bytesRead += tail.bytesRead;
            if (tail.recovery.sourceStamp !== recovery.sourceStamp || tail.recovery.readEnd !== endOffset
                || precedingFrom === undefined && ![...tail.recovery.projected, ...tail.recovery.failedProjected ?? []].some(entry => entry.offset === completion.offset
                    && entry.endOffset === completion.endOffset && entry.sha256 === completion.sha256)) throw changed();
            narrow = tail.recovery;
            const firstEntry = Math.min(narrow.readEnd, ...[...narrow.original, ...narrow.projected, ...narrow.failedProjected ?? []].map(entry => entry.offset));
            // Read further back only when large entries could hide the start: another oversized entry in
            // this window, or a window that began inside one. Ordinary entries keep the one-read bound.
            // A read that covered every byte before this completion from the start of the log and met no entry
            // over the line limit has already shown that the window can't begin inside a large one.
            const before = completion.cursorBefore;
            const noLargeBefore = before?.identity === recovery.sourceIdentity && before.offset === completion.offset
                && before.droppedBytes === 0 && before.oversizedLines === 0 && before.skipping === false;
            const largeBetween = tail.cursor.oversizedLines - (completion.endOffset - completion.offset > TAIL_LIMITS.maxLineBytes ? 1 : 0) > 0
                || previous.skipping && (precedingFrom !== undefined || hasStart(narrow) || noLargeBefore ? false
                    : await beganInsideLarge(previous.offset, firstEntry));
            if (precedingFrom !== undefined || hasStart(narrow) || !largeBetween) return { recovery: narrow, bytesRead };
        }
        // The call's start lies behind large entries, such as its own postToolUse hook. Read back
        // further in bounded reads that end exactly where this completion starts, then add the
        // completion this read already verified. An unchanged source stamp ties the two together.
        const fenceAnchor = completion.startAnchor ?? completion.cursorBefore?.anchor;
        const room = budget - bytesRead - TAIL_LIMITS.chunkBytes;
        // A read back that this budget cuts short says so, so the caller can retry with a fresh budget instead of passing the call.
        const shortOfBudget = () => ({ recovery: narrow, bytesRead, reason: "lookbehind-budget" });
        if (precedingFrom !== undefined || !/^[a-f0-9]{64}$/.test(fenceAnchor ?? "")) {
            return narrow ? { recovery: narrow, bytesRead } : { recovery: null, bytesRead, reason: "lookbehind-span-limit" };
        }
        if (room < 0) return shortOfBudget();
        const lookbehind = entryBytes === undefined ? LARGE_LINE_LIMITS.lookbehindBytes
            : Math.max(LARGE_LINE_LIMITS.lookbehindBytes, Math.min(entryBytes, completion.endOffset - completion.offset) + TAIL_LIMITS.chunkBytes);
        const windowStart = Math.max(0, completion.offset - Math.min(lookbehind, payloadLimit + room));
        const cutShort = windowStart > Math.max(0, completion.offset - lookbehind);
        let cursor = await cursorAt(windowStart);
        const found = { original: [], projected: [], failedProjected: [] };
        while (cursor.offset < completion.offset) {
            const left = budget - bytesRead;
            if (left < 65536 + 512 + 1024) break;
            let tail;
            try {
                tail = await readTail(file, sessionId, cursor, Math.min(left, TAIL_LIMITS.chunkBytes), {
                    completionMetadata: true, copilotTelemetry: true, chargeGuards: true,
                    fence: { identity: recovery.sourceIdentity, endOffset: completion.offset, anchor: fenceAnchor },
                    largeLines: { extraBytes: Math.min(entryBytes === undefined ? TAIL_LIMITS.cycleBytes : LARGE_LINE_LIMITS.cycleBytes,
                        Math.max(0, left - TAIL_LIMITS.chunkBytes)), ...(entryBytes === undefined ? {} : { entryBytes }) },
                });
            } catch (error) { bytesRead += error.bytesRead ?? 0; throw error; }
            bytesRead += tail.bytesRead;
            if (tail.recovery.sourceStamp !== recovery.sourceStamp) throw changed();
            for (const key of Object.keys(found)) found[key].push(...tail.recovery[key] ?? []);
            if (tail.cursor.offset === cursor.offset) break;
            cursor = tail.cursor;
        }
        if (cursor.offset !== completion.offset || !hasStart(found)) {
            if (cutShort || cursor.offset !== completion.offset && budget - bytesRead < 65536 + 512 + 1024) return shortOfBudget();
            return narrow ? { recovery: narrow, bytesRead } : { recovery: null, bytesRead, reason: "lookbehind-span-limit" };
        }
        const failed = completion.event.data.success === false;
        return { recovery: { sourceIdentity: recovery.sourceIdentity, readStart: windowStart, readEnd: completion.endOffset,
            original: found.original, projected: failed ? found.projected : [...found.projected, completion],
            failedProjected: failed ? [...found.failedProjected, completion] : found.failedProjected,
            sourceStamp: recovery.sourceStamp }, bytesRead };
    } catch (error) {
        error.bytesRead = bytesRead;
        throw error;
    }
}

// Reuse only bytes this read already acquired. A later page can extend an
// unbroken prefix; it cannot nominate its first visible message as the kickoff.
function firstPromptBoundary(prefix, bytes, readStart, priorThrough, projection) {
    function scan(buffer, base, start) {
        let end;
        while ((end = buffer.indexOf(10, start)) !== -1) {
            const line = buffer.subarray(start, end);
            if (line.length) {
                if (line.length > TAIL_LIMITS.maxLineBytes || !isUtf8(line)) break;
                const text = line.toString("utf8");
                let event;
                try { event = JSON.parse(text); }
                catch (error) { if (!(error instanceof SyntaxError)) throw error; break; }
                if (!(base + start === 0 && event?.type === "session.start") && !validEventEnvelope(event)
                    || !projection.unambiguousOriginalFields(text, { maxChars: TAIL_LIMITS.maxLineBytes })) break;
                if (event.type === "user.message") {
                    if (event.agentId != null || event.checkpoint !== undefined && event.checkpoint !== false
                        || event.ephemeral !== undefined && event.ephemeral !== false || typeof event.data?.content !== "string"
                        || !/^[a-zA-Z0-9_.:-]{1,512}$/.test(event.id)) break;
                    return { through: base + end + 1, id: event.id };
                }
            }
            start = end + 1;
        }
        return { through: base + start, id: null, blocked: end !== -1 };
    }
    const head = scan(prefix, 0, 0);
    if (head.id || head.blocked) return head;
    const through = Math.max(head.through, priorThrough);
    return readStart <= through && through < readStart + bytes.length ? scan(bytes, readStart, through - readStart)
        : { through, id: null };
}

export async function readTail(file, sessionId, previous, budget = TAIL_LIMITS.chunkBytes,
    { startAtBeginning = false, consumedThrough, fence, completionMetadata = false, chargeGuards = false, nextProjectionPage, pinOriginalIds, firstPromptSource, cliMetering, fetchBindings = false, largeLines, copilotTelemetry = false } = {}) {
    if (typeof startAtBeginning !== "boolean" || typeof completionMetadata !== "boolean"
        || typeof copilotTelemetry !== "boolean" || copilotTelemetry && (!completionMetadata || cliMetering || nextProjectionPage || pinOriginalIds)
        || largeLines !== undefined && (!completionMetadata || cliMetering || pinOriginalIds || nextProjectionPage
            || !Number.isSafeInteger(largeLines?.extraBytes) || largeLines.extraBytes < 0
            || largeLines.extraBytes > (largeLines.entryBytes === undefined ? TAIL_LIMITS.cycleBytes : LARGE_LINE_LIMITS.cycleBytes)
            || largeLines.entryBytes !== undefined && (!Number.isSafeInteger(largeLines.entryBytes)
                || largeLines.entryBytes < LARGE_LINE_LIMITS.lineBytes || largeLines.entryBytes > LARGE_LINE_LIMITS.entryBytes)
            || largeLines.defer !== undefined && typeof largeLines.defer !== "boolean"
            || largeLines.verify !== undefined && typeof largeLines.verify !== "function")
        || typeof chargeGuards !== "boolean" || chargeGuards && (!Number.isSafeInteger(budget) || budget < 65536 + 512)
        || nextProjectionPage !== undefined && (!completionMetadata || !chargeGuards || typeof nextProjectionPage !== "function")
        || pinOriginalIds !== undefined && (!fence || !completionMetadata || !chargeGuards || !(pinOriginalIds instanceof Set) || pinOriginalIds.size > 32)
        || cliMetering !== undefined && (!completionMetadata || Boolean(fence) !== chargeGuards || pinOriginalIds || nextProjectionPage || typeof cliMetering.verify !== "function"
            || !Number.isSafeInteger(cliMetering.extraBytes) || cliMetering.extraBytes < 0 || cliMetering.extraBytes > TAIL_LIMITS.cycleBytes - budget)) {
        throw new TypeError("Invalid event-read window.");
    }
    if (fence && (typeof fence.identity !== "string" || !fence.identity || fence.identity.length > 1024
        || !Number.isSafeInteger(fence.endOffset) || fence.endOffset < 1
        || fence.anchor !== null && !/^[a-f0-9]{64}$/.test(fence.anchor ?? "")
        || !Number.isSafeInteger(budget) || budget < 65536 + 512)) throw new TypeError("Invalid bounded prefix read.");
    let projection = completionMetadata || firstPromptSource ? await import("./completion-projection.mjs") : null;
    const handle = await open(file, "r");
    let chargedBytes = 0, payloadBytesRead = 0, extraBoundaryBytes = 0, beforeRead = Buffer.alloc(0);
    const read = async (buffer, length, position) => {
        const result = await handle.read(buffer, 0, length, position);
        chargedBytes += result.bytesRead;
        return result;
    };
    const invalidated = () => Object.assign(new BoardError("Backfill source generation or boundary changed. Prior evidence retained.", 409),
        { code: "BACKFILL_GENERATION_CHANGED" });
    try {
        const stat = await handle.stat();
        if (fence && stat.size < fence.endOffset) throw invalidated();
        const prefix = Buffer.alloc(Math.min(stat.size, 65536, fence?.endOffset ?? Infinity));
        await read(prefix, prefix.length, 0);
        let startup;
        try { startup = JSON.parse(prefix.subarray(0, prefix.indexOf(10) < 0 ? prefix.length : prefix.indexOf(10)).toString("utf8")); }
        catch { throw Object.assign(new BoardError("Local log startup is incomplete or invalid; source not consumed.", 422), { code: "HISTORY_STARTUP_INVALID" }); }
        if (startup.type !== "session.start" || startup.data?.sessionId !== rawSessionId(sessionId) || startup.data.version !== 1) throw Object.assign(new BoardError("Local log startup identity/schema does not match the mapped chat.", 422), { code: "HISTORY_IDENTITY_UNSUPPORTED" });
        let identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}:${startup.id}`;
        const recordedIdentity = fence?.identity ?? previous?.identity;
        if (recordedIdentity && recordedIdentity !== identity
            && /^\d+:/.test(recordedIdentity)
            && recordedIdentity.slice(recordedIdentity.indexOf(":") + 1) === `${stat.ino}:${stat.birthtimeMs}:${startup.id}`
            && hostPaths.windowsSource(file)) {
            // A WSL remount changes DrvFS's device number, not this qualified Windows file.
            identity = recordedIdentity;
        }
        let fenceAnchor;
        const readFenceAnchor = async () => {
            const anchor = Buffer.alloc(Math.min(fence.endOffset, 128));
            const result = await read(anchor, anchor.length, fence.endOffset - anchor.length);
            if (result.bytesRead !== anchor.length) throw invalidated();
            return hash(anchor);
        };
        if (fence) {
            if (identity !== fence.identity || previous && (previous.identity !== identity || previous.offset > fence.endOffset)) throw invalidated();
            fenceAnchor = await readFenceAnchor();
            if (fence.anchor !== null && fenceAnchor !== fence.anchor) throw invalidated();
        }
        let reset = Boolean(previous && (previous.identity !== identity || stat.size < previous.offset));
        if (previous && !reset && previous.offset) {
            const anchor = Buffer.alloc(Math.min(previous.offset, 128));
            await read(anchor, anchor.length, previous.offset - anchor.length);
            beforeRead = anchor;
            reset = hash(anchor) !== previous.anchor;
        }
        if (fence && reset) throw invalidated();
        const initialOffset = startAtBeginning || fence ? 0 : Math.max(0, stat.size - TAIL_LIMITS.initialFileBytes);
        let cursor = !previous || reset ? {
            identity, offset: initialOffset,
            droppedBytes: initialOffset, rotations: (previous?.rotations ?? 0) + Number(reset),
            malformedLines: 0, oversizedLines: 0, skipping: initialOffset > 0,
        } : { ...previous };
        // An earlier version temporarily rewound a fully consumed log for recounting.
        // Resume at its original end only for the same generation and an intact line boundary.
        if (consumedThrough !== undefined && !reset) {
            if (fence || !previous || !Number.isSafeInteger(consumedThrough) || consumedThrough < previous.offset
                || consumedThrough !== previous.logBytes || consumedThrough > stat.size) throw invalidated();
            beforeRead = Buffer.alloc(Math.min(consumedThrough, 128));
            await read(beforeRead, beforeRead.length, consumedThrough - beforeRead.length);
            if (beforeRead.at(-1) !== 10) throw invalidated();
            cursor = { ...cursor, offset: consumedThrough, anchor: hash(beforeRead), partialBytes: 0, skipping: false };
        }
        if ((!previous || reset) && initialOffset > 0) {
            const boundary = Buffer.alloc(1);
            await read(boundary, 1, initialOffset - 1);
            cursor.skipping = boundary[0] !== 10;
            if (cursor.skipping) cursor.skipReason = "initial-window";
        }
        if (completionMetadata && (!previous || reset)) {
            beforeRead = Buffer.alloc(Math.min(cursor.offset, 128));
            if (beforeRead.length) extraBoundaryBytes = (await read(beforeRead, beforeRead.length, cursor.offset - beforeRead.length)).bytesRead;
        }
        const endOffset = fence?.endOffset ?? stat.size;
        const available = fence || chargeGuards ? Math.min(budget, TAIL_LIMITS.chunkBytes) - chargedBytes - 256 : budget - extraBoundaryBytes;
        const length = Math.max(0, Math.min(endOffset - cursor.offset, available, TAIL_LIMITS.chunkBytes));
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await read(buffer, length, cursor.offset);
        payloadBytesRead = bytesRead;
        const bytes = buffer.subarray(0, bytesRead);
        const readStart = cursor.offset, original = [], projected = [], failedProjected = [], meteringOnly = [], cliResults = [], unreadLarge = [];
        // Why a large entry couldn't be used: a reason, its type and unrecognized field names. Never a value.
        const unread = (reason, value, offset) => { if (unreadLarge.length < 64) unreadLarge.push({ reason, offset,
            ...(value?.type ? { type: value.type } : {}), ...(value?.fields ? { fields: value.fields } : {}) }); };
        const cliProjection = cliMetering && { identifySubject: chargeGuards, mode: !fence ? "collect" : cliMetering.correctCalls ? "correct" : "meter" };
        const saveCliResult = (at, endOffset, proof) => {
            const offset = readStart + at;
            cliResults.push({ offset, endOffset, event: proof.cliEvent ?? proof.event, returnedTextBytes: proof.returnedTextBytes,
                ...(!fence ? { startAnchor: hash(at >= 128 ? bytes.subarray(at - 128, at)
                    : Buffer.concat([beforeRead, bytes.subarray(0, at)]).subarray(-128)) } : {}) });
        };
        const samePromptSource = !reset && firstPromptSource?.cursor?.identity === identity;
        const boundary = firstPromptSource && !(samePromptSource && firstPromptSource.firstPromptEventId)
            ? firstPromptBoundary(prefix, bytes, readStart, samePromptSource && previous?.identity === identity
                && firstPromptSource.firstPromptPrefix?.offset === readStart
                && firstPromptSource.firstPromptPrefix.anchor === previous.anchor ? readStart : 0, projection) : null;
        const events = [];
        let meteringProof = false;
        const gap = (reason, at, projected) => {
            const last = events.at(-1);
            // A guarded reread matches each verified projection to its own source offset.
            if (last?.type === "wire.history_gap" && !(fence && chargeGuards && last.data.projected && projected)) {
                // A merged gap is a verified projection only while every line it covers is one.
                if (last.data.projected && !projected) delete last.data.projected;
                return;
            }
            const offset = cursor.offset + at;
            events.push(historyGap(`wire-gap-${hash(`${identity}:${offset}:${reason}`)}`, reason, offset, projected));
        };
        if ((!previous || reset) && initialOffset > 0) gap("initial-window", 0);
        if (cursor.skipping) gap(cursor.skipReason ?? (!previous || reset ? "initial-window" : "unavailable"), 0);
        let start = 0, end;
        while ((end = bytes.indexOf(10, start)) !== -1) {
            const line = bytes.subarray(start, end);
            if (cursor.skipping) { cursor.skipping = false; delete cursor.skipReason; }
            else if (line.length > TAIL_LIMITS.maxLineBytes) {
                let blocking = false, meteringType;
                // Only a line that names itself a pasted image needs the extra envelope check.
                const image = !pinOriginalIds && bytes.subarray(start, Math.min(end, start + 512)).includes('"session.binary_asset"');
                const envelope = readStart + start > 0 && pinOriginalIds ? projection.projectReviewEnvelope(bytes.subarray(start, end + 1),
                    { maxInputBytes: TAIL_LIMITS.chunkBytes, maxOutputBytes: projection.COMPLETION_PROJECTION_LIMITS.outputBytes }) : null;
                if (pinOriginalIds && envelope?.kind === "review-envelope") {
                    original.push({ offset: readStart + start, endOffset: readStart + end + 1, event: envelope.event,
                        uniqueOriginEnvelope: true, oversizedOrigin: true });
                } else {
                    cursor.oversizedLines++;
                    blocking = true;
                }
                if ((completionMetadata || image) && !pinOriginalIds) {
                    projection ??= await import("./completion-projection.mjs");
                    const originalBytes = bytes.subarray(start, end + 1);
                    const budgets = { maxInputBytes: TAIL_LIMITS.chunkBytes, maxOutputBytes: TAIL_LIMITS.maxLineBytes };
                    const projectedEvent = nextProjectionPage
                        ? await projection.projectVerifiedSourceEvent(originalBytes, budgets, async () => {
                            if (!await nextProjectionPage()) return false;
                            if (sourceFileStamp(await fileStat(file)) !== sourceFileStamp(stat)) throw invalidated();
                            return true;
                        })
                        : cliMetering ? projection.projectCliMeteringEvent(originalBytes, budgets, undefined, cliProjection)
                            : completionMetadata ? projection.projectLargeSourceEvent(originalBytes, budgets, { copilotTelemetry }) : projection.projectOversizedSourceEvent(originalBytes, budgets);
                    if (projectedEvent.kind === "cli-completion" || projectedEvent.cliEvent) {
                        meteringType = "tool.execution_complete"; meteringProof = true;
                        saveCliResult(start, readStart + end + 1, projectedEvent);
                    }
                    if (projectedEvent.kind === "metering-gap" && (completionMetadata || projectedEvent.type === "session.binary_asset")) {
                        meteringType = projectedEvent.type;
                        if (cliMetering && meteringType === "tool.execution_complete") meteringProof = true;
                        if (meteringType === "session.binary_asset") blocking = false;
                        if (fence && chargeGuards) meteringOnly.push({ offset: readStart + start, event: projectedEvent.subject });
                    }
                    const verifiedEntry = event => {
                        const offset = readStart + start;
                        const startAnchor = hash(start >= 128 ? bytes.subarray(start - 128, start)
                            : Buffer.concat([beforeRead, bytes.subarray(0, start)]).subarray(-128));
                        return {
                            offset, endOffset: readStart + end + 1, event,
                            sha256: hash(bytes.subarray(start, end + 1)),
                            endAnchor: hash(bytes.subarray(Math.max(start, end + 1 - 128), end + 1)),
                            cursorBefore: { ...cursor, offset, anchor: startAnchor, oversizedLines: cursor.oversizedLines - 1,
                                partialBytes: 0, logBytes: endOffset, backlogBytes: endOffset - offset, skipping: false },
                        };
                    };
                    if (completionMetadata && projectedEvent.kind === "unavailable") unread(projectedEvent.reason, projectedEvent, readStart + start);
                    if (completionMetadata && projectedEvent.kind === "projected") {
                        const verified = projectedEvent.event;
                        if (!verified.agentId && !verified.data?.parentToolCallId) meteringType = verified.type;
                        projected.push(verifiedEntry(projectedEvent.event));
                    }
                    // A verified main-agent failure too large to read keeps only its identity and failed outcome.
                    // It is kept apart from projected results, which other readers count as successful completions.
                    if (completionMetadata && !cliMetering && !nextProjectionPage && projectedEvent.kind === "metering-gap"
                        && projectedEvent.type === "tool.execution_complete" && projectedEvent.subject) {
                        const { id, type, timestamp, parentId, data } = projectedEvent.subject;
                        failedProjected.push(verifiedEntry({ id, type, timestamp, ...(parentId ? { parentId } : {}),
                            data: { toolCallId: data.toolCallId, success: false, ...(data.turnId ? { turnId: data.turnId } : {}) } }));
                    }
                }
                // The gap keeps its place for completion recovery; a verified main-agent projection is marked so it does not hide a token total.
                if (blocking) gap("oversized-line", start, meteringType);
            }
            else if (line.length) {
                try {
                    if (chargeGuards && !isUtf8(line)) throw new TypeError("Invalid UTF-8 history entry.");
                    const text = line.toString("utf8"), event = JSON.parse(text);
                    if (!validEventEnvelope(event) && !(cursor.offset + start === 0 && event?.type === "session.start")) {
                        throw new TypeError("Invalid event envelope.");
                    }
                    events.push(event);
                    if (completionMetadata && isUtf8(line)) {
                        const entry = { offset: readStart + start, endOffset: readStart + end + 1, event };
                        if (cliMetering && !fence && ["tool.execution_start", "hook.start", "hook.end", "permission.requested", "permission.completed"].includes(event.type)) {
                            entry.cliFieldsVerified = JSON.stringify(event) === text || projection.unambiguousOriginalFields(text);
                        }
                        const bindFetch = fetchBindings && (event.type === "tool.execution_start" && event.data?.mcpToolName === "fetch"
                            && typeof event.data.mcpServerName === "string" && event.data.mcpServerName.startsWith("cc-")
                            || event.type === "tool.execution_complete" && event.data?.success === false
                            && event.data.result == null && event.data.error?.code === "failure");
                        if (pinOriginalIds && (!entry.offset || pinOriginalIds.has(event.id))
                            || bindFetch && projection.unambiguousOriginalFields(text, { maxChars: TAIL_LIMITS.maxLineBytes })) {
                            entry.lineSha256 = hash(bytes.subarray(start, end + 1));
                        }
                        if (chargeGuards) {
                            entry.originalDigest = hash(line.at(-1) === 13 ? line.subarray(0, -1) : line);
                            // A valid line that isn't byte-identical to JSON.stringify output is accepted only when its fields are unambiguous.
                            const fieldDigest = hash(JSON.stringify(event));
                            if (fieldDigest !== entry.originalDigest) {
                                const opts = { maxChars: TAIL_LIMITS.maxLineBytes };
                                if (!pinOriginalIds) {
                                    if (projection.unambiguousOriginalFields(text, opts)) entry.fieldsDigest = fieldDigest;
                                } else {
                                    if ((!entry.offset || pinOriginalIds.has(event.id)) && projection.unambiguousOriginalFields(text, opts)) {
                                        entry.fieldsDigest = fieldDigest;
                                    } else if (entry.offset && projection.unambiguousOriginalFields(text, { ...opts, identityOnly: true })) {
                                        entry.uniqueOriginEnvelope = true;
                                    }
                                }
                            }
                        }
                        original.push(entry);
                    }
                } catch { cursor.malformedLines++; gap("malformed-line", start); }
            }
            start = end + 1;
        }
        let remaining = bytes.length - start;
        const pendingLimit = completionMetadata ? TAIL_LIMITS.chunkBytes - 1 : TAIL_LIMITS.maxLineBytes;
        // At a known line start, one full chunk without a newline would otherwise become an
        // unexplained gap. Read at most one more chunk under the *same* collector cycle and lease.
        if (cliMetering && !cursor.skipping && start === 0 && budget === TAIL_LIMITS.chunkBytes && remaining === available && cursor.offset + remaining < endOffset) {
            const length = Math.min(TAIL_LIMITS.chunkBytes, endOffset - cursor.offset - remaining);
            if (length > cliMetering.extraBytes) return { deferred: true, bytesRead: chargeGuards ? chargedBytes : payloadBytesRead + extraBoundaryBytes };
            await cliMetering.verify();
            const more = Buffer.alloc(length), next = await read(more, length, cursor.offset + remaining);
            payloadBytesRead += next.bytesRead;
            await cliMetering.verify();
            if (next.bytesRead !== length || sourceFileStamp(await fileStat(file)) !== sourceFileStamp(stat)) {
                throw Object.assign(new BoardError("The CLI chat changed while verifying a large result.", 409), { code: "HISTORY_SOURCE_CHANGED" });
            }
            const lf = more.indexOf(10);
            if (lf >= 0) {
                const proof = projection.projectCliMeteringEvent(bytes, { maxInputBytes: TAIL_LIMITS.chunkBytes,
                    maxOutputBytes: TAIL_LIMITS.maxLineBytes }, more.subarray(0, lf + 1), cliProjection);
                if (proof.kind === "metering-gap" || proof.kind === "cli-completion") {
                    meteringProof = true;
                    cursor.oversizedLines++;
                    gap("oversized-line", start, proof.type ?? proof.event.type);
                    if (proof.kind === "cli-completion") saveCliResult(0, readStart + remaining + lf + 1, proof);
                    else if (chargeGuards) meteringOnly.push({ offset: readStart, event: proof.subject });
                    start = remaining + lf + 1;
                    remaining = 0;
                }
            }
            if (chargeGuards && !meteringProof) return { unverifiedCliLine: true, bytesRead: chargedBytes };
        }
        let streamedLine = false, largeEntryBytes = 0, skipTo = 0;
        // An entry longer than this whole read starts at its first byte. Read the rest in
        // bounded pieces and keep only what a smaller oversized entry would keep.
        if (largeLines && !cursor.skipping && start === 0 && remaining === bytes.length && remaining === length
            && remaining > TAIL_LIMITS.maxLineBytes && readStart + remaining < endOffset) {
            const entryLimit = largeLines.entryBytes ?? LARGE_LINE_LIMITS.lineBytes;
            const cap = Math.min(entryLimit, endOffset - readStart);
            const usable = Math.max(0, largeLines.extraBytes - (chargeGuards ? 1024 : 0));
            const limitBytes = Math.min(cap, remaining + usable);
            await largeLines.verify?.();
            const digest = createHash("sha256").update(bytes);
            let position = readStart + remaining, lineEnd = null, last = Buffer.from(bytes.subarray(-128));
            const nextPiece = async () => {
                const size = Math.min(LARGE_LINE_LIMITS.pieceBytes, readStart + limitBytes - position);
                if (lineEnd !== null || size <= 0) return null;
                const piece = Buffer.alloc(size), result = await read(piece, size, position);
                payloadBytesRead += result.bytesRead;
                if (result.bytesRead !== size) {
                    throw Object.assign(new BoardError("Source history changed while reading a large entry. No progress was admitted.", 409),
                        { code: "HISTORY_SOURCE_CHANGED" });
                }
                const lf = piece.indexOf(10), used = lf === -1 ? piece : piece.subarray(0, lf + 1);
                digest.update(used);
                last = used.length >= 128 ? Buffer.from(used.subarray(-128)) : Buffer.concat([last, used]).subarray(-128);
                position += used.length;
                if (lf !== -1) lineEnd = position;
                return used;
            };
            projection ??= await import("./completion-projection.mjs");
            const result = await projection.projectStreamedSourceEvent(bytes,
                { maxInputBytes: TAIL_LIMITS.chunkBytes, maxOutputBytes: TAIL_LIMITS.maxLineBytes }, nextPiece,
                { maxTotalBytes: limitBytes, maxPages: projection.projectionPages, copilotTelemetry });
            // A refused projection still needs the entry's end.
            while (lineEnd === null && await nextPiece()) { /* scan to the end of this entry */ }
            await largeLines.verify?.();
            // A read that couldn't take the largest entry leaves it for one that starts a fresh cycle or step.
            if (lineEnd === null && largeLines.defer && (limitBytes < cap || entryLimit < LARGE_LINE_LIMITS.entryBytes && limitBytes === entryLimit)) {
                return { deferred: true, bytesRead: chargeGuards ? chargedBytes : payloadBytesRead + extraBoundaryBytes };
            }
            // Over the largest entry any read can take is "entry-limit"; a smaller limit is this read's budget.
            if (lineEnd === null && limitBytes === LARGE_LINE_LIMITS.entryBytes) {
                unread("entry-limit", undefined, readStart);
                // These bytes hold no line end, so skipping the entry continues after them rather than reading them again.
                skipTo = position - readStart;
            } else if (lineEnd === null) unread(limitBytes < cap || entryLimit < LARGE_LINE_LIMITS.entryBytes && limitBytes === entryLimit
                ? "read-budget" : "unfinished-entry", undefined, readStart);
            else if (result.kind === "unavailable") unread(result.reason, result, readStart);
            if (lineEnd !== null) {
                streamedLine = true;
                largeEntryBytes = lineEnd - readStart;
                const startAnchor = hash(beforeRead.subarray(-128));
                const cursorBefore = { ...cursor, offset: readStart, anchor: startAnchor, partialBytes: 0,
                    logBytes: endOffset, backlogBytes: endOffset - readStart, skipping: false };
                const sha256 = digest.digest("hex");
                const entry = event => ({ offset: readStart, endOffset: lineEnd, event, sha256,
                    endAnchor: hash(last), startAnchor, cursorBefore });
                let meteringType, blocking = true;
                cursor.oversizedLines++;
                if (result.kind === "projected") {
                    if (!result.event.agentId && !result.event.data?.parentToolCallId) meteringType = result.event.type;
                    projected.push(entry(result.event));
                } else if (result.kind === "metering-gap") {
                    meteringType = result.type;
                    if (result.type === "session.binary_asset") blocking = false;
                    if (fence && chargeGuards) meteringOnly.push({ offset: readStart, event: result.subject });
                    if (result.type === "tool.execution_complete" && result.subject) {
                        const { id, type, timestamp, parentId, data } = result.subject;
                        failedProjected.push(entry({ id, type, timestamp, ...(parentId ? { parentId } : {}),
                            data: { toolCallId: data.toolCallId, success: false, ...(data.turnId ? { turnId: data.turnId } : {}) } }));
                    }
                }
                if (blocking) gap("oversized-line", 0, meteringType);
                start = lineEnd - readStart;
                remaining = 0;
            }
        }
        if (remaining > pendingLimit || cursor.skipping || skipTo) {
            if (!cursor.skipping) { cursor.oversizedLines++; cursor.skipReason = "oversized-line"; gap("oversized-line", start); }
            cursor.skipping = true;
            start = Math.max(bytes.length, skipTo);
        }
        const fenceTruncated = Boolean(fence && cursor.offset + bytes.length === fence.endOffset && remaining);
        if (fenceTruncated && start < bytes.length) {
            gap("initial-window", start);
            start = bytes.length;
        }
        // Never checkpoint raw unfinished JSON/UTF-8. Re-read that bounded tail after append/restart.
        cursor.offset += start;
        cursor.partialBytes = cursor.skipping || fenceTruncated ? 0 : remaining;
        cursor.logBytes = endOffset;
        cursor.backlogBytes = endOffset - cursor.offset;
        const anchor = Buffer.alloc(Math.min(cursor.offset, 128));
        await read(anchor, anchor.length, cursor.offset - anchor.length);
        cursor.anchor = hash(anchor);
        let completedStamp = sourceFileStamp(stat);
        if (fence) {
            const current = await fileStat(file);
            if (`${current.dev}:${current.ino}:${current.birthtimeMs}` !== `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`
                || current.size < fence.endOffset || await readFenceAnchor() !== fenceAnchor) throw invalidated();
            completedStamp = sourceFileStamp(current);
        } else if (boundary || projected.length || failedProjected.length || meteringProof || streamedLine || skipTo || cursor.partialBytes > TAIL_LIMITS.maxLineBytes) {
            if (sourceFileStamp(await fileStat(file)) !== completedStamp) {
                throw Object.assign(new BoardError("Source history changed during bounded metadata reading. No progress was admitted.", 409),
                    { code: "HISTORY_SOURCE_CHANGED" });
            }
        }
        // An unrelated tail page must not erase progress on a separately verified
        // prefix. Reuse that progress only at its matching cursor and byte anchor.
        let prefixProgress;
        if (boundary && !boundary.blocked && !boundary.id) {
            if (boundary.through === cursor.offset && cursor.offset > 0) prefixProgress = { offset: cursor.offset, anchor: cursor.anchor };
            else if (samePromptSource && firstPromptSource.firstPromptPrefix?.offset < readStart) prefixProgress = firstPromptSource.firstPromptPrefix;
        }
        return { cursor, events, bytesRead: fence || chargeGuards ? chargedBytes : payloadBytesRead + extraBoundaryBytes, reset, startupEventId: startup.id,
            chatSetup: recordedChatSetup(startup.data),
            ...(largeEntryBytes ? { largeEntryBytes } : {}),
            ...(meteringProof ? { meteringProof: true } : {}),
            ...(boundary ? { firstPromptBoundary: { id: boundary.id, prefix: prefixProgress } } : {}),
            ...(fence ? { fenceAnchor, fenceTruncated, sourceStamp: completedStamp } : {}),
            ...(completionMetadata ? { recovery: { sourceIdentity: identity, readStart, readEnd: readStart + Math.max(bytes.length, start),
                ...(fetchBindings && prefix.indexOf(10) >= 0 ? { startupBytes: prefix.indexOf(10) + 1,
                    startupSha256: hash(prefix.subarray(0, prefix.indexOf(10) + 1)) } : {}),
                original, projected, ...(failedProjected.length ? { failedProjected } : {}), ...(unreadLarge.length ? { unreadLarge } : {}), ...(meteringOnly.length ? { meteringOnly } : {}), ...(cliResults.length ? { cliResults } : {}), sourceStamp: completedStamp } } : {}) };
    } catch (error) {
        if (fence || chargeGuards) error.bytesRead = chargedBytes;
        else if (completionMetadata) error.bytesRead = payloadBytesRead + extraBoundaryBytes;
        throw error;
    } finally { await handle.close(); }
}
