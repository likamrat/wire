import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BoardError } from "./store.mjs";
import { hostPaths } from "./host-paths.mjs";
import { sourceFileStamp } from "./collector-io.mjs";

// GitHub Copilot CLI chats live in the same `session-state` journal format the app uses, so each CLI
// is another origin of the same source rather than a separate source. App identities stay unqualified;
// CLI identities carry their origin so equal session IDs on Windows and WSL never merge.
export const CLI_ORIGINS = Object.freeze(["cli-windows", "cli-wsl"]);
export const SOURCE_ORIGINS = Object.freeze(["app", ...CLI_ORIGINS]);
export const CLI_ADAPTER = "copilot-cli-session-state-v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUALIFIED = /^(cli-windows|cli-wsl)\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
// A collected chat's key: the app's session ID, or a CLI session ID qualified by its origin.
export const SESSION_KEY = /^(?:cli-(?:windows|wsl)\.)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const CLI_CLIENT = "github/cli";
const sourceError = (message, status, code) => Object.assign(new BoardError(message, status), { code });

export const qualifiedSessionId = (origin, id) => `${origin}.${id}`;
export function sessionOrigin(id) {
    return typeof id === "string" && QUALIFIED.exec(id)?.[1] || "app";
}
export function rawSessionId(id) {
    return typeof id === "string" ? QUALIFIED.exec(id)?.[2] ?? id : id;
}
// Records without an origin were collected from the app; only CLI records carry one.
export function recordOrigin(record) {
    return CLI_ORIGINS.includes(record?.sourceOrigin) ? record.sourceOrigin : "app";
}

function windowsCliRoot(env) {
    return path.win32.join(env.USERPROFILE || os.homedir(), ".copilot", "session-state");
}

function runWsl(args) {
    return new Promise(resolve => {
        execFile("wsl.exe", args, { encoding: "utf16le", timeout: 4000, windowsHide: true }, (error, stdout) =>
            resolve(error ? null : String(stdout).replace(/\u0000/g, "").split(/\r?\n/).map(line => line.trim()).filter(Boolean)));
    });
}

let runningCache = null;
// Reading a stopped distribution would start it, so WIRE reads WSL only while it is already running.
export async function runningWslDistributions(now = Date.now(), fresh = false) {
    if (process.platform !== "win32") return null;
    if (!fresh && runningCache && now - runningCache.at < 15000) return runningCache.names;
    const names = await runWsl(["-l", "--running", "-q"]);
    runningCache = { at: now, names };
    return runningCache.names;
}

export function wslDistribution(root) {
    const match = /^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\/i.exec(root ?? "");
    return match ? match[1] : null;
}

async function directory(value) {
    try { return (await stat(value)).isDirectory(); } catch { return false; }
}

// The registered WSL distributions and each one's default user, from Windows' own WSL registration.
function wslRegistrations() {
    return new Promise(resolve => {
        execFile("reg.exe", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss", "/s"], { timeout: 4000, windowsHide: true }, (error, stdout) => {
            if (error) return resolve(null);
            const rows = [];
            let current = null, preferred = null;
            for (const line of String(stdout).split(/\r?\n/)) {
                const key = /\\Lxss\\(\{[0-9a-f-]+\})$/i.exec(line.trim());
                if (key) { current = { id: key[1].toLowerCase() }; rows.push(current); continue; }
                const value = /^\s+(\S+)\s+REG_\S+\s+(.*)$/.exec(line);
                if (!value) continue;
                if (!current && value[1] === "DefaultDistribution") preferred = value[2].trim().toLowerCase();
                else if (current && value[1] === "DistributionName") current.name = value[2].trim();
                else if (current && value[1] === "DefaultUid") current.uid = Number.parseInt(value[2].trim(), 16);
            }
            resolve({ preferred, distributions: rows.filter(row => row.name && Number.isSafeInteger(row.uid)) });
        });
    });
}

// The default user's home inside one distribution, from its public account list. No other home is considered.
export function passwdHome(passwd, uid) {
    for (const line of String(passwd).split("\n")) {
        const fields = line.split(":");
        if (fields.length >= 7 && Number(fields[2]) === uid && /^\/[^\0]*$/.test(fields[5])) return fields[5].replace(/\/+$/, "");
    }
    return null;
}

const defaultWslDeps = {
    running: () => runningWslDistributions(),
    registrations: wslRegistrations,
    readPasswd: distro => readFile(`\\\\wsl.localhost\\${distro}\\etc\\passwd`, "utf8"),
    isCliHome: async root => await directory(root) && await hasCliClient(root),
};

// Only running distributions are read, so WIRE never starts one; each is checked at its own default user's home.
export async function detectWslCli(deps = defaultWslDeps) {
    const running = await deps.running();
    if (running === null) return { sessionRoot: null, available: false, reason: "wsl-unavailable" };
    if (!running.length) return { sessionRoot: null, available: false, reason: "wsl-not-running" };
    const registered = await deps.registrations();
    const known = registered?.distributions ?? [];
    const ordered = [...known].sort((a, b) => Number(b.id === registered.preferred) - Number(a.id === registered.preferred));
    for (const distribution of ordered) {
        if (!running.some(name => name.toLowerCase() === distribution.name.toLowerCase())) continue;
        let home;
        try { home = passwdHome(await deps.readPasswd(distribution.name), distribution.uid); } catch { continue; }
        if (!home) continue;
        const root = path.win32.join(`\\\\wsl.localhost\\${distribution.name}`, ...home.split("/").filter(Boolean), ".copilot", "session-state");
        if (await deps.isCliHome(root)) return { sessionRoot: root, available: true };
    }
    return { sessionRoot: null, available: false, reason: "not-found" };
}

// Detection checks that folders exist; it reads no chat metadata and never starts WSL.
export async function detectCliSources({ env = process.env, appSessionRoot, wsl } = {}) {
    const found = {};
    if (process.platform === "win32") {
        const root = windowsCliRoot(env);
        found["cli-windows"] = { sessionRoot: root, available: await directory(root) && await hasCliClient(root) };
        found["cli-wsl"] = await detectWslCli(wsl);
    } else {
        const root = path.join(env.COPILOT_HOME || path.join(os.homedir(), ".copilot"), "session-state");
        const inWsl = /microsoft/i.test(os.release());
        found[inWsl ? "cli-wsl" : "cli-windows"] = { sessionRoot: root, available: await directory(root) && await hasCliClient(root) };
    }
    if (appSessionRoot && found["cli-windows"]?.sessionRoot
        && path.win32.resolve(found["cli-windows"].sessionRoot).toLowerCase() === path.win32.resolve(appSessionRoot).toLowerCase()) {
        found["cli-windows"].sharedWithApp = true;
    }
    return found;
}
// The CLI keeps its command history beside its chats; the app alone does not create it.
async function hasCliClient(root) {
    try { return (await stat(path.join(path.dirname(root), "command-history-state.json"))).isFile(); } catch { return false; }
}
export function validateCliSources(value) {
    const invalid = () => { throw sourceError("Choose an absolute GitHub Copilot CLI session-state folder.", 422, "source_paths_invalid"); };
    if (value === undefined) return;
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !CLI_ORIGINS.includes(key))) invalid();
    for (const entry of Object.values(value)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)
            || Object.keys(entry).some(key => !["sessionRoot", "paused", "usageRecords", "usageRecordsGrant", "approvedAt", "account", "deletedChats"].includes(key))
            || typeof entry.sessionRoot !== "string" || typeof entry.paused !== "boolean"
            || entry.deletedChats !== undefined && typeof entry.deletedChats !== "boolean"
            || entry.usageRecords !== undefined && typeof entry.usageRecords !== "boolean") invalid();
        const info = hostPaths.describe(entry.sessionRoot);
        if (!info.absolute || info.name.toLowerCase() !== "session-state") invalid();
    }
}

// Minimal reader for the CLI's flat `workspace.yaml`: top-level scalar keys only.
export function parseWorkspaceYaml(text) {
    const result = {};
    for (const line of String(text).split(/\r?\n/)) {
        const match = /^([a-z_]+):\s?(.*)$/.exec(line);
        if (!match) continue;
        let value = match[2].trim();
        if (/^["'].*["']$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, "\"");
        if (value === "" || value === "|" || value === ">" || value === "|-" || value === ">-") continue;
        result[match[1]] = value;
    }
    return result;
}

async function workspaceMetadata(folder) {
    try {
        const file = path.join(folder, "workspace.yaml");
        const info = await stat(file);
        if (!info.isFile() || info.size > 65536) return null;
        return parseWorkspaceYaml(await readFile(file, "utf8"));
    } catch { return null; }
}

const metadataCache = new Map();
async function cachedMetadata(folder) {
    let info;
    try { info = await stat(path.join(folder, "workspace.yaml")); } catch { return null; }
    const key = `${info.size}:${info.mtimeMs}`, cached = metadataCache.get(folder);
    if (cached?.key === key) return cached.value;
    const value = await workspaceMetadata(folder);
    metadataCache.set(folder, { key, value });
    return value;
}

// A Windows CLI chat is one the app does not list and whose own metadata names the CLI client.
// Without a complete app list, nothing in a shared folder can be attributed to the CLI.
export async function discoverCliRoster(origin, entry, appDiscovery, { appSessionRoot, checkedAt = new Date().toISOString(), runningDistributions, selectedId } = {}) {
    if (selectedId !== undefined && !UUID.test(selectedId)) throw new TypeError("Invalid selected CLI chat.");
    const result = { origin, state: "available", counts: { folders: 0, sessions: 0, eligible: 0 }, roster: [] };
    if (entry.paused) return { ...result, state: "paused" };
    const root = hostPaths.local(entry.sessionRoot);
    const distro = wslDistribution(root);
    if (distro) {
        const running = runningDistributions === undefined ? await runningWslDistributions(Date.now(), selectedId !== undefined) : runningDistributions;
        if (!running?.some(name => name.toLowerCase() === distro.toLowerCase())) return { ...result, state: "not-running" };
    }
    // The app's list governs only the folder the app itself writes; another home has no app chats in it.
    const shared = typeof appSessionRoot === "string" && hostPaths.same(root, appSessionRoot);
    const named = selectedId !== undefined && appDiscovery?.selectedId === selectedId && typeof appDiscovery.appClaimsSelected === "boolean";
    // Past the bounded full list the app's chats are named by ID only; with every one named, the app's list is still complete.
    const beyond = appDiscovery?.archivedBeyondLimit ?? [];
    const appListed = new Set(shared ? named ? (appDiscovery.appClaimsSelected ? [selectedId] : []) : [...appDiscovery?.roster?.map(row => row.sessionId) ?? [], ...beyond] : []);
    const complete = appDiscovery?.counts?.skippedByLimit === beyond.length + (appDiscovery?.counts?.skippedInvalidIds ?? 0);
    if (shared && !named && !(appDiscovery && complete)) return { ...result, state: "app-list-incomplete" };
    let appHome = shared;
    if (!shared) try { appHome = (await stat(path.join(path.dirname(root), "data.db"))).isFile(); } catch {}
    let names;
    if (selectedId !== undefined) names = [selectedId];
    else {
        try { names = (await readdir(root, { withFileTypes: true })).filter(e => e.isDirectory() && UUID.test(e.name)).map(e => e.name); }
        catch (error) { return { ...result, state: "unavailable", error: error.code ?? "unavailable" }; }
        // Every chat folder in a complete listing. The CLI's own delete removes a chat's folder, so a chat WIRE read
        // here before whose folder is gone was deleted in the CLI. Kept off the enumerable result so status never shows it.
        Object.defineProperty(result, "folders", { value: new Set(names) });
    }
    for (const name of names) {
        result.counts.folders++;
        if (appListed.has(name)) continue;
        const location = path.join(root, name);
        let metadataFile, before;
        if (selectedId !== undefined) {
            const { safeDeletionFile } = await import("./deletion-storage.mjs");
            metadataFile = await safeDeletionFile(root, path.join(name, "workspace.yaml"));
            await safeDeletionFile(root, path.join(name, "events.jsonl"));
            try { before = sourceFileStamp(await stat(metadataFile)); }
            catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) continue; throw error; }
        }
        const meta = selectedId === undefined ? await cachedMetadata(location) : await workspaceMetadata(location);
        if (!meta || meta.id && meta.id !== name) continue;
        if (metadataFile) {
            if (sourceFileStamp(await stat(metadataFile)) !== before) continue;
            result.workspaceStamp = before;
        }
        const client = meta.client_name ?? meta.last_client_name;
        // Older CLI builds wrote no client name; only a home without the app can own those chats.
        const owned = client === CLI_CLIENT || client === undefined && !appHome;
        if (!owned) continue;
        let history = false;
        try { history = (await stat(path.join(location, "events.jsonl"))).isFile(); } catch {}
        if (!history) continue;
        const sessionId = qualifiedSessionId(origin, name);
        result.counts.sessions++;
        result.counts.eligible++;
        result.roster.push({
            adapter: CLI_ADAPTER, origin, sessionId, appId: sessionId, appUrl: null,
            name: meta.name || "Chat name not recorded", projectId: null, projectType: null,
            project: meta.cwd ? path.posix.basename(meta.cwd.replace(/\\/g, "/")) || null : null,
            checkedAt, archivedAt: null, workspaceIds: [], activeWorkspaceIds: [],
            archiveEvidence: null, promptCreation: null, eligible: true, disposition: "eligible",
        });
    }
    result.roster.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
    return result;
}

// The CLI records managed connectors by their GitHub-issued name, not the app's event mapping. A Work IQ
// call needs all of it: GitHub-managed configuration, the connector's own name on both server fields, a tool
// name built from that server, the Work IQ display name and a Work IQ tool. A display name alone never counts.
const MANAGED_CONNECTOR = /^github-copilot-connector-[0-9a-f]{8,64}$/;
export function isManagedCliWorkIq(data) {
    return Boolean(data) && data.mcpConfigSource === "managed" && MANAGED_CONNECTOR.test(data.mcpServerName ?? "")
        && data.mcpConfigServerName === data.mcpServerName && typeof data.mcpToolName === "string"
        && data.toolName === `${data.mcpServerName}-${data.mcpToolName}`
        && ["Work IQ", "WorkIQ"].includes(data.mcpServerDisplayName);
}
