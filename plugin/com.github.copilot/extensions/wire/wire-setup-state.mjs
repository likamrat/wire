// One setup at a time on this computer, visible to every Copilot chat: each chat's plugin runs in its own process,
// so progress lives in %LOCALAPPDATA%\WIRE\setup\state.json and a setup.lock file names the process doing the work.
// A setup whose heartbeat stops (Copilot closed or reloaded mid-setup) reads as interrupted, and the next start takes over.
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export function createSetupState({ dir, now = Date.now, owner = `${process.pid}-${randomBytes(6).toString("hex")}`, staleMs = 60000, beatMs = 10000 }) {
    const stateFile = path.join(dir, "state.json"), lockFile = path.join(dir, "setup.lock"), cancelFile = path.join(dir, "cancel.json");
    let beat = null, current = null, writes = 0, queue = Promise.resolve();

    const readJson = async file => { try { return JSON.parse(await readFile(file, "utf8")); } catch { return null; } };
    // One write at a time, in order: a heartbeat still waiting on a held file must never land after the setup's end.
    function write(state) {
        const done = queue.then(() => replace(state));
        queue = done.catch(() => {});
        return done;
    }
    async function replace(state) {
        await mkdir(dir, { recursive: true });
        const temporary = `${stateFile}.${owner}.${++writes}.tmp`;
        await writeFile(temporary, JSON.stringify(state) + "\n");
        // On Windows a rename over a file another chat is reading fails until that read closes it. Busy chats can keep
        // it open for seconds, so retry for a while: a lost write would leave every chat showing a setup that ended.
        for (const deadline = Date.now() + 20000, start = Date.now(); ;) {
            try { await rename(temporary, stateFile); return; }
            catch (error) {
                if (!["EPERM", "EBUSY", "EACCES"].includes(error.code) || Date.now() > deadline) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
                await new Promise(resolve => setTimeout(resolve, Math.min(100, 10 + (Date.now() - start) / 20)));
            }
        }
    }
    const fresh = state => state && now() - (state.heartbeat ?? 0) <= staleMs;
    const release = async () => { clearInterval(beat); current = null; await rm(cancelFile, { force: true }); await rm(lockFile, { force: true }); };

    return {
        owner,
        // { stage: "installing" | "failed" | "cancelled" | "interrupted", target, message, cancel? } from any chat, or null.
        async read() {
            const state = await readJson(stateFile);
            if (!state) return null;
            if (state.stage === "installing" && !fresh(state)) return { ...state, stage: "interrupted" };
            const cancel = state.stage === "installing" ? await readJson(cancelFile) : null;
            return cancel ? { ...state, cancel } : state;
        },
        // True when this process now owns the setup; false while another live chat is setting up.
        async claim(target) {
            await mkdir(dir, { recursive: true });
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const handle = await open(lockFile, "wx");
                    await handle.writeFile(owner);
                    await handle.close();
                    await rm(cancelFile, { force: true });
                    current = { owner, target, stage: "installing", message: "Getting ready", startedAt: now(), heartbeat: now() };
                    await write(current);
                    beat = setInterval(() => { current.heartbeat = now(); void write(current).catch(() => {}); }, beatMs);
                    beat.unref?.();
                    return true;
                } catch (error) {
                    if (error.code !== "EEXIST") throw error;
                    const shared = await readJson(stateFile);
                    if (fresh(shared)) return false;
                    // A lock taken a moment ago, before its owner recorded any progress, is live too.
                    const taken = await stat(lockFile).then(info => info.mtimeMs).catch(() => 0);
                    if (!shared && Date.now() - taken <= staleMs) return false;
                    // The setup that held the lock stopped answering; its folders are resumed, not overwritten.
                    await rm(lockFile, { force: true });
                }
            }
            return false;
        },
        async report(message) {
            if (!current) return;
            current = { ...current, message, heartbeat: now() };
            await write(current);
        },
        async finish() {
            await release();
            await queue;
            await rm(stateFile, { force: true });
        },
        async fail(message) {
            const failed = { owner, target: current?.target ?? null, stage: "failed", message, heartbeat: now() };
            await release();
            await write(failed);
        },
        // The user cancelled (or switched where WIRE runs): remembered, so opening WIRE again doesn't restart it unasked.
        async stop() {
            const stopped = { owner, target: current?.target ?? null, stage: "cancelled", heartbeat: now() };
            await release();
            await write(stopped);
        },
        // A Cancel from a chat that isn't doing the setup; the chat doing it stops at its next check.
        async requestCancel(to = null) {
            await mkdir(dir, { recursive: true });
            await writeFile(cancelFile, JSON.stringify({ to, at: now() }) + "\n");
        },
        // Cleared when the user starts again, so an old failure isn't shown over a new start.
        async clear() { await rm(stateFile, { force: true }); await rm(cancelFile, { force: true }); },
    };
}
