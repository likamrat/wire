import { stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { BoardError } from "./store.mjs";
import { hostPaths } from "./host-paths.mjs";
import { sourceHost } from "./source-host.mjs";
import { readCollectionMetadata, readSourceMetadata } from "./source-reader.mjs";
import { CLI_ORIGINS, discoverCliRoster } from "./cli-sources.mjs";

export { SOURCE_ADAPTER, DISCOVERY_LIMITS, sourcePromptCreation } from "./source-metadata.mjs";
const sourceError = (message, status, code) => Object.assign(new BoardError(message, status), { code });

export function sourceDefaults(env = process.env) {
    const root = env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
    return { appDbPath: path.join(root, "data.db"), sessionRoot: path.join(root, "session-state") };
}

export function validateStoredSourcePaths(config) {
    if (typeof config?.appDbPath !== "string" || typeof config?.sessionRoot !== "string") {
        throw sourceError("Choose the Copilot app's absolute data.db path and CLI session-state directory. No other file tree is scanned.", 422, "source_paths_invalid");
    }
    const database = hostPaths.describe(config.appDbPath), history = hostPaths.describe(config.sessionRoot);
    if (database.foreignWindows !== history.foreignWindows || !database.absolute || !history.absolute
        || database.name.toLowerCase() !== "data.db" || history.name.toLowerCase() !== "session-state") {
        throw sourceError("Saved source references are invalid. No history was read.", 422, "source_paths_invalid");
    }
}

export function validateSourcePaths(config) {
    validateStoredSourcePaths(config);
    sourceHost(config).assertCurrent();
}

export async function detectSource() {
    const candidate = sourceDefaults();
    try {
        validateSourcePaths(candidate);
        const files = sourceHost(candidate);
        const [db, root] = await Promise.all([stat(files.databaseFile()), stat(files.historyRoot())]);
        if (!db.isFile() || !root.isDirectory()) throw new BoardError("The suggested local Copilot source is unavailable.", 422);
        return { ...candidate, available: true, basis: "COPILOT_HOME or documented default ~/.copilot; named app metadata only. Approval required before reading GitHub Copilot chats." };
    } catch (error) {
        return { ...candidate, available: false, error: error instanceof BoardError ? error.message : `Local source not found (${error.code ?? "SOURCE_UNAVAILABLE"}). Choose paths below.` };
    }
}

export async function discoverSources(config, { includeIdentity = false, selection } = {}) {
    validateSourcePaths(config);
    return readSourceMetadata(sourceHost(config), { includeIdentity, selection });
}

export async function discoverCollectionSources(config, verify) {
    validateSourcePaths(config);
    return withCliSources(await readCollectionMetadata(sourceHost(config), verify), config);
}

// The app's own list only, for checks that follow a change in the app's metadata. CLI membership
// doesn't depend on it, so those checks reuse the CLI rows from the cycle's discovery.
export async function discoverAppCollectionSources(config, verify) {
    validateSourcePaths(config);
    return withCliSources(await readCollectionMetadata(sourceHost(config), verify), { appPaused: config.appPaused });
}

// App-only configurations keep the app projection exactly as read.
export async function withCliSources(app, config) {
    if (!config.cliSources && !config.appPaused) return app;
    const roster = config.appPaused
        ? app.roster.map(row => row.eligible ? { ...row, eligible: false, disposition: "source-paused" } : row) : app.roster;
    const origins = { app: { state: config.appPaused ? "paused" : "available", counts: { sessions: app.counts.sessions, eligible: app.counts.eligible } } };
    const rows = [];
    for (const origin of CLI_ORIGINS) {
        const entry = config.cliSources?.[origin];
        if (!entry) continue;
        const found = await discoverCliRoster(origin, entry, app, { appSessionRoot: config.sessionRoot, checkedAt: app.checkedAt });
        origins[origin] = { state: found.state, counts: found.counts, ...(found.error ? { error: found.error } : {}) };
        rows.push(...found.roster);
    }
    return { ...app, roster: [...roster, ...rows], origins };
}
