// The Work IQ plugin Copilot has installed for each approved source, and the service address its MCP configuration
// names, read at collection time from that source's own Copilot home. Only named files are read: the home's
// config.json (install records) and settings.json (on/off), then the installed Work IQ plugin's manifest and MCP
// configuration under installed-plugins. No chat history, account database, credential or other plugin is read, and
// nothing is kept beyond the plugin's identity, version, on/off state, transport and a credential-free address.
// The GitHub-managed Work IQ connector the app uses is defined outside local configuration, so it has no address here.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { hostPaths } from "./host-paths.mjs";
import { atomicJson, readJson } from "./collector-io.mjs";
import { CLI_ORIGINS } from "./cli-sources.mjs";

export const WORKIQ_CONNECTION_FILE = "workiq-connection.json";
const SCHEMA = 1;
// Names Work IQ's own plugin gives itself and its preview channel.
const WORKIQ_PLUGIN = /^workiq(?:-preview)?$/;
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const CONFIG_MAX = 1 << 20, PLUGIN_FILE_MAX = 256 << 10;
const MANIFESTS = ["plugin.json", ".plugin/plugin.json", ".github/plugin/plugin.json", ".claude-plugin/plugin.json"];
const MCP_FILES = ["mcp.json", ".mcp.json", ".github/mcp.json"];
const TRANSPORTS = new Set(["http", "sse", "streamable-http", "stdio", "local"]);
// A later check with the same values extends a span only when it follows the previous check closely; a longer gap
// (WIRE stopped, the source paused) starts a new span, so no value is claimed for time nobody checked.
export const CONTINUITY_MS = 5 * 60000;
const PERSIST_MS = 5 * 60000;
const KEEP_SPANS = 200;

const problem = reason => Object.assign(new Error(reason), { reason });

// Copilot writes leading "//" comment lines above its JSON.
function parseCopilotJson(text) {
    if (!text || !text.trim()) return {};
    return JSON.parse(text.replace(/^(?:\s*\/\/[^\n]*\n)+/, ""));
}

async function boundedText(file, max, { optional = true } = {}) {
    let info;
    try { info = await stat(file); }
    catch (error) {
        if (optional && ["ENOENT", "ENOTDIR"].includes(error.code)) return null;
        throw problem(`unreadable:${error.code ?? "stat"}`);
    }
    if (!info.isFile()) throw problem("unreadable:not-a-file");
    if (info.size > max) throw problem("unreadable:too-large");
    try { return await readFile(file, "utf8"); }
    catch (error) { throw problem(`unreadable:${error.code ?? "read"}`); }
}

async function jsonFile(file, max) {
    const text = await boundedText(file, max);
    if (text === null) return null;
    try {
        const value = parseCopilotJson(text);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        return value;
    } catch { throw problem("unreadable:invalid-json"); }
}

// The address without user info, query or fragment, and without a path segment that could carry a key.
export function safeServiceAddress(value) {
    if (typeof value !== "string" || !value || value.length > 2048) return { address: null, partsRemoved: typeof value === "string" && value.length > 0 };
    let url;
    try { url = new URL(value); } catch { return { address: null, partsRemoved: true }; }
    if (!["https:", "http:"].includes(url.protocol) || !url.hostname) return { address: null, partsRemoved: true };
    const segments = url.pathname.split("/").filter(Boolean);
    const keyLike = segment => segment.length > 64 || !/^[A-Za-z0-9._~-]+$/.test(segment)
        || segment.length >= 24 && /\d/.test(segment) && /[A-Za-z]/.test(segment);
    const pathSafe = !segments.some(keyLike);
    const pathname = pathSafe && segments.length ? `/${segments.join("/")}` : "";
    return { address: `${url.protocol}//${url.host}${pathname}`,
        partsRemoved: Boolean(url.username || url.password || url.search || url.hash) || !pathSafe };
}

// Where Copilot put an installed plugin, relative to installed-plugins: its recorded location when that lies there,
// otherwise the documented marketplace layout. Nothing outside installed-plugins is ever named.
export function installedPluginPath(entry) {
    const parts = typeof entry?.cache_path === "string" ? entry.cache_path.split(/[\\/]+/).filter(Boolean) : [];
    const at = parts.map(part => part.toLowerCase()).lastIndexOf("installed-plugins");
    const recorded = at >= 0 ? parts.slice(at + 1) : [];
    if (recorded.length >= 2 && recorded.length <= 3 && recorded.every(part => SEGMENT.test(part) && part !== "..")) return recorded;
    return typeof entry?.marketplace === "string" && SEGMENT.test(entry.marketplace) ? [entry.marketplace, entry.name] : null;
}

const within = (root, relative) => {
    if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) return null;
    const parts = relative.split(/[\\/]+/).filter(part => part && part !== ".");
    if (!parts.length || parts.some(part => part === ".." || /[\u0000-\u001f]/.test(part))) return null;
    return path.join(root, ...parts);
};

function serversOf(config) {
    const map = config && typeof config === "object" && !Array.isArray(config)
        ? config.mcpServers && typeof config.mcpServers === "object" && !Array.isArray(config.mcpServers) ? config.mcpServers : config : null;
    if (!map) return null;
    return Object.entries(map).filter(([name, server]) => NAME.test(name) && server && typeof server === "object" && !Array.isArray(server))
        .slice(0, 20).map(([name, server]) => ({ name, server }));
}

async function pluginServers(directory) {
    let manifest = null;
    for (const name of MANIFESTS) {
        manifest = await jsonFile(path.join(directory, ...name.split("/")), PLUGIN_FILE_MAX);
        if (manifest) break;
    }
    let servers = null;
    const declared = manifest?.mcpServers;
    if (declared && typeof declared === "object") servers = serversOf(declared);
    else if (typeof declared === "string") {
        const file = within(directory, declared);
        servers = file ? serversOf(await jsonFile(file, PLUGIN_FILE_MAX)) : null;
    } else {
        for (const name of MCP_FILES) {
            const config = await jsonFile(path.join(directory, ...name.split("/")), PLUGIN_FILE_MAX);
            if (config) { servers = serversOf(config); break; }
        }
    }
    return { manifestVersion: typeof manifest?.version === "string" ? manifest.version.slice(0, 64) : null, servers };
}

// The Work IQ plugins one Copilot home holds now. Throws { reason } when its configuration can't be read.
export async function readWorkIqConnection(home) {
    const config = await jsonFile(path.join(home, "config.json"), CONFIG_MAX) ?? {};
    const settings = await jsonFile(path.join(home, "settings.json"), CONFIG_MAX) ?? {};
    const installed = Array.isArray(config.installedPlugins) ? config.installedPlugins.slice(0, 500) : [];
    const disabledServers = new Set(Array.isArray(settings.disabledMcpServers) ? settings.disabledMcpServers.filter(name => typeof name === "string") : []);
    const plugins = [];
    for (const entry of installed) {
        if (!entry || typeof entry.name !== "string" || !WORKIQ_PLUGIN.test(entry.name)) continue;
        const marketplace = typeof entry.marketplace === "string" && NAME.test(entry.marketplace) ? entry.marketplace : null;
        const id = marketplace ? `${entry.name}@${marketplace}` : entry.name;
        const enabled = entry.enabled !== false && settings.enabledPlugins?.[id] !== false;
        const relative = installedPluginPath(entry);
        let found = { manifestVersion: null, servers: null }, mcpConfig = "not-found";
        if (relative) {
            try {
                found = await pluginServers(path.join(home, "installed-plugins", ...relative));
                mcpConfig = found.servers ? "read" : "not-found";
            } catch (error) {
                if (!error.reason) throw error;
                mcpConfig = "unreadable";
            }
        }
        const version = typeof entry.version === "string" && entry.version ? entry.version.slice(0, 64) : found.manifestVersion;
        const servers = (found.servers ?? []).map(({ name, server }) => {
            const declared = typeof server.type === "string" && TRANSPORTS.has(server.type) ? server.type : null;
            const remote = typeof server.url === "string";
            const transport = declared ?? (remote ? "http" : typeof server.command === "string" ? "stdio" : null);
            const { address, partsRemoved } = remote && transport !== "stdio" && transport !== "local" ? safeServiceAddress(server.url) : { address: null, partsRemoved: false };
            return { name, transport, address, ...(partsRemoved ? { partsRemoved: true } : {}), enabled: !disabledServers.has(name) };
        }).sort((a, b) => a.name.localeCompare(b.name));
        plugins.push({ id, name: entry.name, marketplace, version: version ?? null, enabled, mcpConfig, servers });
    }
    plugins.sort((a, b) => a.id.localeCompare(b.id));
    return { plugins };
}

// The approved Copilot home of each origin: beside the app's data.db, or above a CLI's session-state folder.
export function copilotHomeOf(config, origin) {
    const named = origin === "app" ? config?.appDbPath : config?.cliSources?.[origin]?.sessionRoot;
    if (typeof named !== "string") return null;
    return path.dirname(hostPaths.local(named));
}

// Which origins this collection check read: an approved, unpaused app, and each CLI its discovery found available.
export function checkedOrigins(config, discovery) {
    const origins = [];
    if (config?.approved && config.appPaused !== true) origins.push("app");
    for (const origin of CLI_ORIGINS) {
        if (config?.cliSources?.[origin] && !config.cliSources[origin].paused && discovery?.origins?.[origin]?.state === "available") origins.push(origin);
    }
    return origins;
}

const sameFacts = (a, b) => JSON.stringify(a.plugins) === JSON.stringify(b.plugins);

// Adds one collection check's reading to an origin's spans: the same values seen again soon after extend the
// latest span; anything else starts a new one from this check. Spans are never moved earlier than when seen.
export function recordReading(spans, facts, at) {
    const list = Array.isArray(spans) ? spans : [];
    const last = list.at(-1);
    if (last && sameFacts(last, facts) && Date.parse(at) >= Date.parse(last.confirmedAt)
        && Date.parse(at) - Date.parse(last.confirmedAt) <= CONTINUITY_MS) {
        return { spans: [...list.slice(0, -1), { ...last, confirmedAt: at }], changed: false };
    }
    const next = [...list, { observedAt: at, confirmedAt: at, plugins: facts.plugins }];
    return { spans: next.slice(-KEEP_SPANS), changed: true };
}

// What WIRE recorded for an origin at one moment, as of its collection checks.
export function workIqConnectionAt(log, at) {
    const spans = log?.spans ?? [];
    const t = Date.parse(at);
    if (!spans.length || !Number.isFinite(t)) return { state: "not-recorded" };
    if (log.recordedSince && t < Date.parse(log.recordedSince)) return { state: "before-recording", recordedSince: log.recordedSince };
    if (t < Date.parse(spans[0].observedAt)) return { state: "no-longer-kept", keptSince: spans[0].observedAt };
    for (let i = 0; i < spans.length; i++) {
        const span = spans[i];
        if (t >= Date.parse(span.observedAt) && t <= Date.parse(span.confirmedAt)) return { state: "recorded", span };
        const next = spans[i + 1];
        if (next && t > Date.parse(span.confirmedAt) && t < Date.parse(next.observedAt)) return { state: "between-checks", before: span, after: next };
    }
    return { state: "after-last-check", before: spans.at(-1) };
}

function validLog(value) {
    if (!value || value.schemaVersion !== SCHEMA || !value.origins || typeof value.origins !== "object") return false;
    return Object.entries(value.origins).every(([origin, log]) => ["app", ...CLI_ORIGINS].includes(origin)
        && typeof log?.recordedSince === "string" && Array.isArray(log.spans)
        && log.spans.every(span => typeof span?.observedAt === "string" && typeof span.confirmedAt === "string" && Array.isArray(span.plugins)));
}

// The collector's saved record of these readings, one file in its own folder.
export async function openWorkIqConnectionLog(root, { read = readWorkIqConnection, now = () => new Date().toISOString() } = {}) {
    const file = path.join(root, WORKIQ_CONNECTION_FILE);
    let saved = null, writable = true;
    try { saved = await readJson(file); } catch { saved = null; }
    if (saved && !validLog(saved)) {
        // A later build's record stays untouched; an unreadable one is replaced from the next check.
        if (Number.isSafeInteger(saved?.schemaVersion) && saved.schemaVersion > SCHEMA) writable = false;
        saved = null;
    }
    const state = { schemaVersion: SCHEMA, origins: saved?.origins ?? {} };
    const problems = {};
    let persistedAt = 0, dirty = false, saveProblem = null;
    // Saving this record never stops collection; a failed save is retried with the next check.
    async function persist(force) {
        if (!writable || !dirty) return;
        if (!force && Date.now() - persistedAt < PERSIST_MS) return;
        try { await atomicJson(file, state); }
        catch (error) { saveProblem = { at: now(), reason: `unsaved:${error?.code ?? "write"}` }; return; }
        dirty = false; persistedAt = Date.now(); saveProblem = null;
    }
    return {
        // Reads each origin's home for this check. Nothing is recorded until the check itself commits.
        async read(config, origins, verify = async () => {}) {
            const readings = [];
            for (const origin of origins) {
                // Access withdrawn or settings changed: stop before reading anything more.
                await verify();
                const at = now();
                try {
                    const home = copilotHomeOf(config, origin);
                    if (home) readings.push({ origin, at, facts: await read(home) });
                } catch (error) {
                    readings.push({ origin, at, problem: typeof error?.reason === "string" ? error.reason
                        : error?.code === "host_path_unavailable" ? "unreadable:path" : "unreadable:unexpected" });
                }
            }
            await verify();
            return readings;
        },
        // Records a committed check's readings. A home that couldn't be read records nothing for that check.
        async commit(readings) {
            let changed = false;
            for (const { origin, at, facts, problem: reason } of readings ?? []) {
                if (reason) { problems[origin] = { at, reason }; continue; }
                delete problems[origin];
                const log = state.origins[origin] ?? { recordedSince: at, spans: [] };
                const next = recordReading(log.spans, facts, at);
                state.origins[origin] = { recordedSince: log.recordedSince, spans: next.spans };
                changed ||= next.changed;
                dirty = true;
            }
            await persist(changed);
        },
        flush: () => persist(true),
        status(origin) {
            const log = state.origins[origin];
            const spans = log?.spans ?? [];
            return {
                basis: "collection-time",
                recordedSince: log?.recordedSince ?? null,
                current: spans.at(-1) ?? null,
                spans,
                lastReadProblem: problems[origin] ?? null,
                ...(saveProblem ? { saveProblem } : {}),
                ...(writable ? {} : { saving: "newer-record-kept" }),
                // The app's GitHub-managed Work IQ connector is configured outside the local Copilot home.
                managedConnectorAddress: "not-in-local-configuration",
            };
        },
        snapshot: () => structuredClone(state),
    };
}

// Collection status read by every open tab carries only the latest spans; the full record is in its details.
export const SUMMARY_SPANS = 5;
export function summarizeWorkIqStatus(status) {
    if (!status?.spans) return status;
    return { ...status, spans: status.spans.slice(-SUMMARY_SPANS), spanCount: status.spans.length };
}
