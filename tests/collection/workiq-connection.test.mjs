import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectionSummary } from "../../lib/collector.mjs";
import { openWorkIqConnectionLog, readWorkIqConnection, safeServiceAddress, workIqConnectionAt, WORKIQ_CONNECTION_FILE } from "../../lib/workiq-connection.mjs";
import { recollectionFixture, addWslChat } from "./recollection-fixture.mjs";

// An invented Copilot home with Work IQ's plugin installed the way Copilot records it. The plugin's recorded
// location uses the other platform's form (a WSL home read from Windows), so only its installed-plugins part counts.
async function copilotHome(home, { version = "3.0.0", url = "https://workiq.example.test/mcp", enabled, disabledServers = [] } = {}) {
    const plugin = path.join(home, "installed-plugins", "copilot-plugins", "workiq");
    await mkdir(path.join(plugin, ".github", "plugin"), { recursive: true });
    await writeFile(path.join(home, "config.json"), "// Written by Copilot\n// Do not edit\n" + JSON.stringify({
        loggedInUsers: [{ login: "invented", token: "gho_inventedtokeninventedtoken0000" }],
        installedPlugins: [
            { name: "workiq", marketplace: "copilot-plugins", version, enabled: true, cache_path: "/home/invented/.copilot/installed-plugins/copilot-plugins/workiq" },
            { name: "workiq-productivity", marketplace: "copilot-plugins", version: "1.0.0", enabled: true },
            { name: "other", marketplace: "elsewhere", version: "9.9.9", enabled: true },
        ],
    }));
    await writeFile(path.join(home, "settings.json"), JSON.stringify({
        enabledPlugins: enabled === undefined ? {} : { "workiq@copilot-plugins": enabled }, disabledMcpServers: disabledServers,
    }));
    await writeFile(path.join(plugin, ".github", "plugin", "plugin.json"), JSON.stringify({ name: "workiq", version, skills: "./skills/" }));
    await writeFile(path.join(plugin, ".mcp.json"), JSON.stringify({ mcpServers: { workiq: {
        type: "http", url, oauthClientId: "00000000-0000-0000-0000-000000000000", oauthPublicClient: true, auth: { redirectPort: 1 },
    } } }));
}

test("a service address keeps only scheme, host and a plain path", () => {
    assert.deepEqual(safeServiceAddress("https://workiq.example.test/mcp"), { address: "https://workiq.example.test/mcp", partsRemoved: false });
    assert.deepEqual(safeServiceAddress("https://user:secret@workiq.example.test:8443/mcp/?code=abc#frag"),
        { address: "https://workiq.example.test:8443/mcp", partsRemoved: true });
    assert.deepEqual(safeServiceAddress("https://workiq.example.test/mcp/a1b2c3d4e5f6a7b8c9d0e1f2a3b4"), { address: "https://workiq.example.test", partsRemoved: true });
    assert.equal(safeServiceAddress("file:///etc/passwd").address, null);
    assert.equal(safeServiceAddress("${WORKIQ_URL}").address, null);
});

test("Windows and WSL keep their own checked address at call time, never a later setting or an unreadable interval", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-plugin-checks-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const win = path.join(root, "windows"), wsl = path.join(root, "wsl");
    const config = { cliSources: { "cli-windows": { sessionRoot: path.join(win, "session-state") },
        "cli-wsl": { sessionRoot: path.join(wsl, "session-state") } } };
    const origins = Object.keys(config.cliSources);
    const time = minute => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
    let minute = 0;
    const open = () => openWorkIqConnectionLog(root, { now: () => time(minute) });
    let log = await open();
    const check = async at => { minute = at; await log.commit(await log.read(config, origins)); };
    await copilotHome(win, { version: "3.7.3", url: "https://user:private@windows.example.test/mcp?token=secret#hidden" });
    await copilotHome(wsl, { version: "3.0.0", url: "https://wsl.example.test/mcp" });
    await check(0); await check(2);
    await copilotHome(win, { version: "3.7.4", url: "https://later.example.test/mcp" });
    await writeFile(path.join(wsl, "settings.json"), "{");
    await check(3); await log.flush();
    log = await open();
    await writeFile(path.join(wsl, "settings.json"), "{}");
    await check(4);
    const at = (origin, minute) => workIqConnectionAt(log.status(origin), time(minute));
    const reading = (origin, minute) => at(origin, minute).span.plugins.map(p => [p.version, p.servers[0].address]);
    assert.deepEqual(reading("cli-windows", 1), [["3.7.3", "https://windows.example.test/mcp"]]);
    assert.deepEqual(reading("cli-wsl", 1), [["3.0.0", "https://wsl.example.test/mcp"]]);
    assert.deepEqual(reading("cli-windows", 4), [["3.7.4", "https://later.example.test/mcp"]]);
    assert.equal(at("cli-wsl", 3).state, "between-checks");
    assert.equal(at("cli-windows", -1).state, "before-recording");
    assert.doesNotMatch(JSON.stringify(log.snapshot()), /private|secret|hidden|oauth|gho_|reached/);
});

test("plugin versions and service paths cannot carry credential-shaped values", async t => {
    const home = await mkdtemp(path.join(os.tmpdir(), "wire-plugin-fields-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const secret = "ghp_" + "a".repeat(36);
    await copilotHome(home, { version: secret, url: `https://workiq.example.test/mcp/${secret}` });
    const [plugin] = (await readWorkIqConnection(home)).plugins;
    assert.equal(plugin.version, null);
    assert.equal(plugin.servers[0].address, "https://workiq.example.test");
    assert.equal(plugin.servers[0].partsRemoved, true);
});

test("a Copilot home's Work IQ plugin is read without its credentials or other plugins", async t => {
    const home = await mkdtemp(path.join(os.tmpdir(), "wire-workiq-home-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    assert.deepEqual(await readWorkIqConnection(home), { plugins: [] }, "No install records means no Work IQ plugin");
    await copilotHome(home, { url: "https://u:p@workiq.example.test/mcp?key=secret", enabled: false, disabledServers: ["workiq"] });
    const read = await readWorkIqConnection(home);
    assert.deepEqual(read, { plugins: [{ id: "workiq@copilot-plugins", name: "workiq", marketplace: "copilot-plugins", version: "3.0.0", enabled: false,
        mcpConfig: "read", servers: [{ name: "workiq", transport: "http", address: "https://workiq.example.test/mcp", partsRemoved: true, enabled: false }] }] });
    assert.doesNotMatch(JSON.stringify(read), /secret|gho_|oauth|00000000|invented|productivity/);
    await writeFile(path.join(home, "settings.json"), "{ not json");
    await assert.rejects(readWorkIqConnection(home), { reason: "unreadable:invalid-json" });
});

test("an MCP server's own on/off stays apart from its plugin's, and missing or unreadable settings never read as no server", async t => {
    const { createCollectionStatus } = await import("../../lib/collection-status.mjs");
    const { workIqReading } = await import("../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs");
    const home = await mkdtemp(path.join(os.tmpdir(), "wire-workiq-server-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const screen = plugins => createCollectionStatus().workIq.current({ current: { observedAt: "2026-12-01T00:00:00Z", plugins } }, iso => iso);
    // The plugin is on; Copilot's MCP settings turn its server off.
    await copilotHome(home, { disabledServers: ["workiq"] });
    const off = await readWorkIqConnection(home);
    assert.deepEqual([off.plugins[0].enabled, off.plugins[0].servers[0].enabled], [true, false]);
    assert.equal(screen(off.plugins).plugin, "workiq@copilot-plugins 3.0.0");
    assert.equal(screen(off.plugins).address, "workiq · HTTP · https://workiq.example.test/mcp · turned off in Copilot's MCP settings");
    assert.deepEqual(screen(off.plugins).rows, [
        ["Plugin", "workiq@copilot-plugins 3.0.0"], ["Plugin setting", "On"],
        ["MCP server", "workiq"], ["Server setting", "Off in Copilot"], ["Connection type", "HTTP"],
        ["Address", "https://workiq.example.test/mcp"],
    ]);
    assert.equal(workIqReading(off), "Work IQ plugin workiq@copilot-plugins version 3.0.0 (plugin on), MCP server workiq at https://workiq.example.test/mcp over http, turned off in Copilot's MCP settings");
    // The plugin's MCP configuration is gone: no server is claimed.
    await rm(path.join(home, "installed-plugins", "copilot-plugins", "workiq", ".mcp.json"));
    const missing = await readWorkIqConnection(home);
    assert.deepEqual([missing.plugins[0].mcpConfig, missing.plugins[0].servers], ["not-found", []]);
    assert.equal(screen(missing.plugins).address, "No MCP settings found for this plugin");
    assert.match(workIqReading(missing), /\(plugin on\), with no MCP settings found$/);
    // Unreadable settings are unknown, not empty.
    await writeFile(path.join(home, "installed-plugins", "copilot-plugins", "workiq", ".mcp.json"), "{ not json");
    const unreadable = await readWorkIqConnection(home);
    assert.equal(unreadable.plugins[0].mcpConfig, "unreadable");
    assert.equal(screen(unreadable.plugins).address, "Its MCP settings couldn't be read");
    assert.deepEqual(screen([...missing.plugins, ...unreadable.plugins]).rows.filter(([label]) => label === "MCP server"),
        [["MCP server", "No MCP settings found for this plugin"], ["MCP server", "Its MCP settings couldn't be read"]]);
    assert.match(workIqReading(unreadable), /, whose MCP settings WIRE couldn't read$/);
});

test("a historical check keeps each server setting beside its own name even when the plugin is off or an address is withheld", async () => {
    const { createCollectionStatus } = await import("../../lib/collection-status.mjs");
    const at = "2026-12-01T00:00:00Z";
    const plugins = [{ id: "workiq", version: null, enabled: false, mcpConfig: "read", servers: [
        { name: "remote", enabled: true, transport: "http", address: "https://workiq.example.test", partsRemoved: true },
        { name: "desktop", enabled: false, transport: "stdio" },
        { name: "other", partsRemoved: true },
    ] }];
    const log = { spans: [{ observedAt: at, confirmedAt: at, plugins }] };
    assert.deepEqual(createCollectionStatus().workIq.at(log, at, iso => iso).rows, [
        ["Plugin", "workiq (version not recorded)"], ["Plugin setting", "Off"],
        ["MCP server", "remote"], ["Server setting", "On in Copilot"], ["Connection type", "HTTP"],
        ["Address", "https://workiq.example.test (private parts not kept)"],
        ["MCP server", "desktop"], ["Server setting", "Off in Copilot"], ["Connection type", "Local command"],
        ["Address", "Runs on this computer, no address"],
        ["MCP server", "other"], ["Server setting", "Not recorded"], ["Connection type", "Not recorded"],
        ["Address", "Address not kept: it could carry a key"],
    ]);
});

test("each committed check records the Work IQ plugin per source, as distinct spans from when each was seen", async t => {
    const f = await recollectionFixture(t, { collectInitially: false });
    await copilotHome(f.root);
    const first = await f.collector.collectNow();
    const app = first.sources.app.workIq;
    assert.equal(app.basis, "collection-time");
    assert.equal(app.spans.length, 1);
    assert.deepEqual(app.current.plugins.map(p => [p.id, p.version, p.enabled, p.servers[0].address]),
        [["workiq@copilot-plugins", "3.0.0", true, "https://workiq.example.test/mcp"]]);
    assert.ok(Date.parse(app.recordedSince) >= Date.parse(first.check.startedAt), "Never dated before the check that saw it");
    assert.equal(app.managedConnectorAddress, "not-in-local-configuration");

    const again = (await f.collector.collectNow()).sources.app.workIq;
    assert.equal(again.spans.length, 1, "The same values seen again extend the span");
    assert.ok(again.current.confirmedAt > app.current.confirmedAt);

    await copilotHome(f.root, { version: "3.1.0", url: "https://workiq-next.example.test/mcp" });
    const changed = (await f.collector.collectNow()).sources.app.workIq;
    assert.equal(changed.spans.length, 2);
    assert.deepEqual(changed.spans[0], again.spans[0], "The earlier span keeps exactly what was seen");
    assert.ok(changed.spans[1].observedAt > changed.spans[0].confirmedAt);
    assert.equal(changed.current.plugins[0].version, "3.1.0");

    const log = { recordedSince: changed.recordedSince, spans: changed.spans };
    assert.equal(workIqConnectionAt(log, changed.spans[0].confirmedAt).span.plugins[0].version, "3.0.0");
    assert.equal(workIqConnectionAt(log, new Date(Date.parse(changed.recordedSince) - 1000).toISOString()).state, "before-recording");
    const gap = new Date((Date.parse(changed.spans[0].confirmedAt) + Date.parse(changed.spans[1].observedAt)) / 2).toISOString();
    if (gap > changed.spans[0].confirmedAt && gap < changed.spans[1].observedAt) assert.equal(workIqConnectionAt(log, gap).state, "between-checks");

    // A WSL CLI has its own home and its own record; the app's is unchanged by it.
    await copilotHome(path.join(f.root, "wsl-home", ".copilot"), { version: "2.0.0" });
    await addWslChat(f);
    const status = await f.collector.status();
    assert.deepEqual(status.sources["cli-wsl"].workIq.current.plugins.map(p => p.version), ["2.0.0"]);
    assert.deepEqual(status.sources.app.workIq.current.plugins.map(p => p.version), ["3.1.0"]);

    // The status every tab reads, and the plugin's collection-status tool, carry the same record.
    const summary = collectionSummary(status);
    assert.equal(summary.sources.app.workIq.spanCount, 2);
    assert.deepEqual(summary.sources.app.workIq.current, status.sources.app.workIq.current);

    const saved = JSON.parse(await readFile(path.join(f.context.dataDir, "collector", WORKIQ_CONNECTION_FILE), "utf8"));
    assert.deepEqual(saved.origins.app.spans.map(span => span.plugins[0].version), ["3.0.0", "3.1.0"]);
    await f.restart();
    assert.deepEqual((await f.collector.status()).sources.app.workIq.spans.map(span => span.plugins[0].version), ["3.0.0", "3.1.0"],
        "The record survives a restart");
});
