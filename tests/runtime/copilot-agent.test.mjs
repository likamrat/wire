import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AGENT_COMMANDS, createCopilotAgent } from "../../lib/copilot-agent.mjs";
import { listReferences, readReference } from "../../plugin/com.github.copilot/extensions/wire/wire-reference.mjs";
import { capabilitiesFrom } from "../../plugin/com.github.copilot/extensions/wire/wire-suggest.mjs";

test("the parsed WIRE menu and every named route survive loading without the skill tool", async () => {
    const agent = await readFile(new URL("../../plugin/com.github.copilot/agents/wire.agent.md", import.meta.url), "utf8");
    const menu = capabilitiesFrom(agent);
    assert.ok(menu);
    assert.equal(menu.match(/^- \*\*/gm)?.length, 10);
    const references = await listReferences();
    const names = [...references].filter(([, url]) => url.pathname.endsWith("/SKILL.md")).map(([name]) => name);
    assert.equal(names.length, 11);
    const routes = new Set([...agent.matchAll(/`(wire-[a-z-]+)`/g)].map(match => match[1]));
    assert.deepEqual(routes, new Set(names));

    // Discovery can fail before the extension delivers the shared rules.
    const opening = agent.match(/^Work silently\..+$/m)?.[0];
    const setup = agent.match(/^> WIRE's tools aren't loaded.+$/m)?.[0];
    assert.ok(opening && setup);
    for (const name of names) {
        const { text } = await readReference({ name });
        assert.equal(text.match(/^Work silently\..+$/m)?.[0], opening, `${name} first reply`);
        assert.equal(text.trimEnd().split("\n").at(-1), setup, `${name} offline instructions`);
        assert.match(text, /If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible\. Otherwise reply only as quoted\./, name);
    }
});

test("one call against its peers has the diagnostic tool's single owner, not two-sided defaults", async () => {
    const extension = JSON.parse(await readFile(new URL("../../plugin/com.github.copilot/extensions/wire/extension.json", import.meta.url), "utf8"));
    const peer = extension.tools.find(tool => tool.name === "wire_compare_call");
    const owner = /First load the (wire-[a-z-]+) skill/.exec(peer.description)?.[1];
    assert.equal(owner, "wire-diagnostic");
    const { text } = await readReference({ name: owner });
    assert.match(text, /`wire_compare_call`.*all recorded activity unless/);
    const compare = (await readReference({ name: "wire-compare" })).text;
    assert.ok(compare.split("30 days")[0].includes(`\`${owner}\``));
    assert.ok(!compare.includes(peer.name));
});

const HOME = "C:\\Users\\invented";
const copilotHome = path.join(HOME, ".copilot");
const added = { installedPlugins: [{ name: "wire", marketplace: "wire", version: "0.2.16", enabled: true }] };
const marketplace = { extraKnownMarketplaces: { wire: { source: { source: "github", repo: "likamrat/wire" } } } };
const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64");

// An invented Windows computer: its Copilot files, the WSL distributions that are running and what each one holds.
// Like an npm CLI under nvm, a distribution's CLI runs only from the login shell, whose PATH has node.
function computer({ windows = {}, wsl = {}, fail = {} } = {}) {
    const files = { config: windows.config ?? {}, settings: windows.settings ?? {} };
    const calls = [];
    const run = async (file, args, { input } = {}) => {
        const distro = file === "wsl.exe" ? wsl[args[1]] : null;
        if (distro && args[3] !== "bash") throw Object.assign(new Error("Command failed"), { code: 127, stderr: "/usr/bin/env: 'node': No such file or directory\n" });
        if (distro && !input?.startsWith("exec ")) {
            calls.push([file, ...args]);
            return { stdout: `${distro.cli}\n${b64(distro.config ?? {})}\n${b64(distro.settings ?? {})}\n`, stderr: "" };
        }
        // What the login shell runs: the script's single-quoted words.
        const words = distro ? [...input.matchAll(/'((?:[^']|'\\'')*)'/g)].map(match => match[1].replaceAll("'\\''", "'")) : null;
        if (distro) assert.equal(input, `exec ${words.map(word => `'${word.replaceAll("'", "'\\''")}'`).join(" ")}\n`, "only quoted words reach the shell");
        calls.push(distro ? [file, ...args.slice(0, 3), ...words] : [file, ...args]);
        const command = (distro ? words.slice(1) : args).join(" ");
        const table = distro ? distro.fail ?? {} : fail;
        if (table[command]) throw table[command];
        if (command === "plugin install wire@wire") (distro ?? files).config = added;
        return { stdout: "", stderr: "" };
    };
    const read = async file => {
        if (file === path.join(copilotHome, "config.json")) return "// Managed by Copilot.\n" + JSON.stringify(files.config);
        if (file === path.join(copilotHome, "settings.json")) return JSON.stringify(files.settings);
        throw Object.assign(new Error("missing"), { code: "ENOENT" });
    };
    const agent = createCopilotAgent({ platform: "win32", env: {}, home: HOME, run, read, running: async () => Object.keys(wsl) });
    return { agent, calls };
}
const plugin = calls => calls.filter(call => call.includes("plugin")).map(call => call.join(" "));

test("the agent counts as added only when wire@wire, or a local copy, is installed and on", async () => {
    assert.equal((await computer().agent.status()).added, false);
    assert.equal((await computer({ windows: { config: added } }).agent.status()).added, true);
    assert.equal((await computer({ windows: { config: added, settings: { enabledPlugins: { "wire@wire": false } } } }).agent.status()).added, false,
        "installed but turned off isn't added");
    assert.equal((await computer({ windows: { config: { installedPlugins: [{ name: "wire", version: "0.2.15" }] } } }).agent.status()).added, true,
        "a copy installed from a folder still gives the agent");
});

test("a running WSL distribution with its own Copilot CLI is included; one that only sees Windows' CLI is skipped", async () => {
    const { agent } = computer({ windows: { config: added }, wsl: {
        Ubuntu: { cli: "/home/invented/.local/bin/copilot" },
        Debian: { cli: "" },
    } });
    assert.deepEqual((await agent.status()).places, [
        { id: "local", label: "Windows", added: true },
        { id: "wsl:Ubuntu", label: "WSL (Ubuntu)", added: false },
    ]);
    const none = computer({ windows: { config: added } });
    assert.deepEqual((await none.agent.status()).places.map(place => place.id), ["local"], "no running distribution, no WSL row");
    assert.ok(!none.calls.some(call => call[0] === "wsl.exe" && call.includes("-d")), "WSL isn't asked anything when nothing is running");
});

test("Add runs the three Copilot commands wherever the agent is missing, and status then reads it as added", async () => {
    const { agent, calls } = computer({ wsl: { Ubuntu: { cli: "/home/invented/.local/bin/copilot" } } });
    assert.deepEqual(agent.add(), { adding: true });
    assert.equal((await agent.status()).adding, true);
    await agent.settled();
    assert.deepEqual(plugin(calls), [
        ...AGENT_COMMANDS,
        ...AGENT_COMMANDS.map(command => "wsl.exe -d Ubuntu -- /home/invented/.local/bin/" + command),
    ]);
    const after = await agent.status();
    assert.equal(after.added, true);
    assert.deepEqual(after.places.map(place => place.added), [true, true]);
    assert.deepEqual(after.result.outcomes.map(row => row.outcome), ["added", "added"]);
    assert.equal(after.result.failed, undefined);
});

test("Add keeps a marketplace channel the user chose and skips places that already have the agent", async () => {
    const pinned = { extraKnownMarketplaces: { wire: { source: { source: "github", repo: "likamrat/wire", ref: "plugin-candidate" } } } };
    const { agent, calls } = computer({ windows: { settings: pinned }, wsl: { Ubuntu: { cli: "/usr/bin/copilot", config: added } } });
    agent.add(); await agent.settled();
    assert.deepEqual(plugin(calls), ["copilot plugin marketplace update wire", "copilot plugin install wire@wire", "copilot plugin enable wire@wire"],
        "the pinned marketplace isn't removed, and WSL, which already has it, isn't touched");
});

test("in WSL, Add runs the CLI from the login shell that found it, so an nvm CLI finds node; its path stays one quoted word", async () => {
    const cli = "/home/o'neil/.nvm/versions/node/v24.0.0/bin/copilot";
    const { agent, calls } = computer({ windows: { config: added }, wsl: { Ubuntu: { cli } } });
    agent.add(); await agent.settled();
    const status = await agent.status();
    assert.equal(status.result.failed, undefined);
    assert.deepEqual(status.places.map(place => place.added), [true, true]);
    assert.deepEqual(plugin(calls), AGENT_COMMANDS.map(command => `wsl.exe -d Ubuntu -- ${cli} ${command.slice("copilot ".length)}`));
});

test("a failed Add says which command failed and why, and offers the commands to run instead", async () => {
    const noNode = Object.assign(new Error("Command failed"), { code: 127, stderr: "/usr/bin/env: ‘node’: No such file or directory\n" });
    const partly = computer({ wsl: { Ubuntu: { cli: "/usr/local/bin/copilot", fail: { "plugin marketplace add likamrat/wire": noNode } } } });
    partly.agent.add(); await partly.agent.settled();
    const after = await partly.agent.status();
    assert.equal(after.added, true, "Windows has it");
    assert.deepEqual(after.result.outcomes.map(({ label, outcome, short }) => [label, outcome, short]),
        [["Windows", "added", undefined], ["WSL (Ubuntu)", "failed", "Node.js wasn't found"]], "the notice gets a short cause per place");
    assert.deepEqual(after.result.failed,
        ["WSL (Ubuntu): \"copilot plugin marketplace add likamrat/wire\" failed: /usr/bin/env: ‘node’: No such file or directory"], "Settings keeps Copilot's own words");
    const missingCli = computer({ fail: { "plugin marketplace add likamrat/wire": Object.assign(new Error("spawn copilot ENOENT"), { code: "ENOENT" }) } });
    missingCli.agent.add(); await missingCli.agent.settled();
    const status = await missingCli.agent.status();
    assert.equal(status.added, false);
    assert.deepEqual(status.result.failed, ["Windows: WIRE couldn't find the GitHub Copilot CLI (copilot) on this computer."]);
    assert.deepEqual(status.result.commands, AGENT_COMMANDS);

    const refused = computer({ windows: { settings: marketplace }, fail: { "plugin install wire@wire":
        Object.assign(new Error("Command failed"), { code: 1, stderr: "Fetching plugin...\nError: could not reach github.com (ETIMEDOUT)\n" }) } });
    refused.agent.add(); await refused.agent.settled();
    assert.deepEqual((await refused.agent.status()).result.failed,
        ['Windows: "copilot plugin install wire@wire" failed: Error: could not reach github.com (ETIMEDOUT)']);
    assert.ok(!plugin(refused.calls).includes("copilot plugin enable wire@wire"), "it stops at the first failed command");
});
