// One setup at a time on this computer, visible to every Copilot chat: each chat's plugin runs in its own process,
// so progress lives in %LOCALAPPDATA%\WIRE\setup\state.json and a setup.lock file names the process doing the work.
// A setup whose heartbeat stops (Copilot closed or reloaded mid-setup) reads as interrupted, and the next start takes over.
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export function createSetupState({ dir, now = Date.now, owner = `${process.pid}-${randomBytes(6).toString("hex")}`, staleMs = 60000, beatMs = 10000 }) {
    const stateFile = path.join(dir, "state.json"), lockFile = path.join(dir, "setup.lock");
    let beat = null, current = null;

    const readJson = async file => { try { return JSON.parse(await readFile(file, "utf8")); } catch { return null; } };
    async function write(state) {
        await mkdir(dir, { recursive: true });
        const temporary = `${stateFile}.${owner}.tmp`;
        await writeFile(temporary, JSON.stringify(state) + "\n");
        await rename(temporary, stateFile);
    }
    const fresh = state => state && now() - (state.heartbeat ?? 0) <= staleMs;

    return {
        owner,
        // { stage: "installing" | "failed" | "interrupted", target, message } from any chat, or null when no setup is recorded.
        async read() {
            const state = await readJson(stateFile);
            if (!state) return null;
            if (state.stage === "installing" && !fresh(state)) return { ...state, stage: "interrupted" };
            return state;
        },
        // True when this process now owns the setup; false while another live chat is setting up.
        async claim(target) {
            await mkdir(dir, { recursive: true });
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const handle = await open(lockFile, "wx");
                    await handle.writeFile(owner);
                    await handle.close();
                    current = { owner, target, stage: "installing", message: "Getting ready", startedAt: now(), heartbeat: now() };
                    await write(current);
                    beat = setInterval(() => { current.heartbeat = now(); void write(current).catch(() => {}); }, beatMs);
                    beat.unref?.();
                    return true;
                } catch (error) {
                    if (error.code !== "EEXIST") throw error;
                    if (fresh(await readJson(stateFile))) return false;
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
            clearInterval(beat);
            current = null;
            await rm(stateFile, { force: true });
            await rm(lockFile, { force: true });
        },
        async fail(message) {
            clearInterval(beat);
            const failed = { owner, target: current?.target ?? null, stage: "failed", message, heartbeat: now() };
            current = null;
            await write(failed);
            await rm(lockFile, { force: true });
        },
        // Cleared when the user starts again, so an old failure isn't shown over a new start.
        async clear() { await rm(stateFile, { force: true }); },
    };
}
