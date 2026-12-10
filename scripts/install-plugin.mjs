// Installs, updates or repairs the WIRE Copilot plugin so it comes from the wire marketplace (wire@wire):
//   node scripts/install-plugin.mjs          install or update wire@wire from the release, turn it on, then remove any local copy
//   node scripts/install-plugin.mjs --check  report only; exits 1 if Update can't keep the plugin current
//   node scripts/install-plugin.mjs --channel <branch>  the same, from a likamrat/wire test channel whose
//                                            catalog pins a plugin candidate; run without it to return to the release
// Uses COPILOT_HOME when set. A removed local copy is backed up first, with the command that reinstalls it.
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { PLUGIN, channelOf, marketplaceSteps, pluginInstallState } from "../lib/plugin-install.mjs";

const home = process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
const run = promisify(execFile);
const at = process.argv.indexOf("--channel");

// Copilot writes leading "//" comment lines above the JSON.
async function json(file) {
    try { return JSON.parse((await readFile(path.join(home, file), "utf8")).replace(/^(?:\s*\/\/[^\n]*\n)+/, "")); } catch (error) {
        if (error.code === "ENOENT") return {};
        throw new Error(`Couldn't read ${path.join(home, file)}: ${error.message}`);
    }
}
let channel = null;
const read = async () => pluginInstallState(await json("config.json"), await json("settings.json"), channel);

async function copilot(args) {
    console.log(`> copilot ${args.join(" ")}`);
    const { stdout, stderr } = await run("copilot", args, { windowsHide: true, timeout: 300000 });
    const said = `${stdout}${stderr}`.trim();
    if (said) console.log(said);
}

async function backUp(copy) {
    const folder = path.join(home, "wire-plugin-backups", new Date().toISOString().replace(/[:.]/g, "-"));
    await mkdir(folder, { recursive: true });
    const saved = path.join(folder, "plugin");
    if (copy.cache_path && existsSync(copy.cache_path)) await cp(copy.cache_path, saved, { recursive: true });
    const source = copy.installed_source?.path ?? copy.source?.path;
    const undo = existsSync(saved) ? saved : source;
    await writeFile(path.join(folder, "receipt.json"), JSON.stringify({
        removed: copy, savedCopy: existsSync(saved) ? saved : null,
        undo: undo ? `copilot plugin install "${undo}"` : null,
    }, null, 2) + "\n");
    return { folder, undo };
}

try {
    if (at > 0) channel = channelOf(process.argv[at + 1] ?? "");
    let state = await read();
    if (process.argv.includes("--check")) {
        console.log(state.problems.length ? state.problems.join("\n") : `${PLUGIN} v${state.installed.version} from the wire marketplace${channel ? ` (test channel ${channel})` : "; Update keeps it current"}.`);
        process.exitCode = state.problems.length ? 1 : 0;
    } else {
        for (const args of marketplaceSteps(state, channel)) await copilot(args);
        state = await read();
        if (!state.installed || !state.enabled) throw new Error(`${PLUGIN} still isn't installed and on, so no local copy was removed.`);
        for (let tries = state.copies.length; tries > 0 && state.copies.length; tries--) {
            const [copy] = state.copies;
            const { folder, undo } = await backUp(copy);
            console.log(`Saved the local copy (v${copy.version ?? "?"}) in ${folder}.${undo ? ` To put it back: copilot plugin install "${undo}"` : ""}`);
            // "wire" alone matches whichever wire plugin is listed first, possibly wire@wire; "wire@" is only the local copy.
            await copilot(["plugin", "uninstall", "wire@"]);
            state = await read();
            if (!state.installed) {
                await copilot(["plugin", "install", PLUGIN]);
                state = await read();
            }
        }
        if (state.problems.length) throw new Error(state.problems.join("\n"));
        console.log(`${PLUGIN} v${state.installed.version} is installed from the wire marketplace${channel ? ` (test channel ${channel})` : ""} and on.`
            + `\nNext: in the Copilot app, reload extensions, then open WIRE from the Canvas picker. If WIRE isn't on this computer yet, it offers to set it up.`
            + (channel ? "\nTo return to the released plugin: node scripts/install-plugin.mjs" : ""));
    }
} catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
}
