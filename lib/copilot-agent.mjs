// Whether WIRE's agent is added to GitHub Copilot, and adding it, for the "Add" offers in WIRE's pages.
// The agent comes from WIRE's plugin, wire@wire from the wire marketplace. On Windows it is checked and
// added for this computer's Copilot (the app and the CLI share one Copilot home) and for the Copilot CLI
// in each WSL distribution that is already running; WIRE never starts WSL to look.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { marketplaceSteps, pluginInstallState } from "./plugin-install.mjs";
import { runningWslDistributions } from "./cli-sources.mjs";

export const AGENT_COMMANDS = Object.freeze([
    "copilot plugin marketplace add likamrat/wire",
    "copilot plugin install wire@wire",
    "copilot plugin enable wire@wire",
]);
const DISTRIBUTION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// Prints the distribution's own Copilot CLI (not the Windows one WSL can also see), then its config.json and settings.json.
const PROBE = 'c=$(type -ap copilot 2>/dev/null | grep -v "^/mnt/" | head -n 1); h="${COPILOT_HOME:-$HOME/.copilot}"; '
    + 'printf "%s\\n" "$c"; base64 -w0 "$h/config.json" 2>/dev/null; printf "\\n"; base64 -w0 "$h/settings.json" 2>/dev/null; printf "\\n"';
const shellQuote = text => `'${String(text).replace(/'/g, "'\\''")}'`;

// Copilot writes leading "//" comment lines above its JSON.
export function readCopilotJson(text) {
    if (!text || !text.trim()) return {};
    return JSON.parse(text.replace(/^(?:\s*\/\/[^\n]*\n)+/, ""));
}

// Added means the WIRE agent is installed and on: wire@wire from the marketplace, or a folder-installed copy that's on.
export function agentAdded(config, settings) {
    const state = pluginInstallState(config, settings);
    return { state, added: Boolean(state.installed) && state.enabled || state.copies.some(copy => copy.enabled !== false) };
}

function runCommand(file, args, { timeout = 180000, input } = {}) {
    return new Promise((resolve, reject) => {
        const child = execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
            error ? reject(Object.assign(error, { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })) : resolve({ stdout: String(stdout), stderr: String(stderr) }));
        // Close standard input so a command never waits on it; WSL's read script arrives this way.
        child.stdin?.end(input ?? "");
    });
}

// One line a person can act on: which command failed and Copilot's own reason, kept short.
const lastLine = error => `${error?.stderr ?? ""}\n${error?.stdout ?? ""}`.split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1);
const clip = (text, size) => text.length > size ? text.slice(0, size - 1) + "…" : text;
export function failureReason(error, command) {
    if (error?.code === "ENOENT") return "WIRE couldn't find the GitHub Copilot CLI (copilot) on this computer.";
    if (error?.killed || error?.signal === "SIGTERM") return `"${command}" didn't finish in time.`;
    return `"${command}" failed: ${clip(lastLine(error) ?? error?.message ?? "No reason was given.", 240)}`;
}

// The same failure in a few words for a notice that names the place first ("Not added in WSL (Ubuntu): …").
export function failureCause(error) {
    if (error?.code === "ENOENT") return "the GitHub Copilot CLI wasn't found";
    if (error?.killed || error?.signal === "SIGTERM") return "Copilot didn't finish in time";
    const said = lastLine(error) ?? error?.message;
    // A CLI started with "#!/usr/bin/env node" when node isn't on its PATH.
    if (/\benv: \W?node\W?: No such file or directory/.test(said ?? "")) return "Node.js wasn't found";
    return said ? clip(said.replace(/\.$/, ""), 120) : "Copilot gave no reason";
}

export function createCopilotAgent({
    platform = process.platform, env = process.env, home = os.homedir(),
    run = runCommand, read = file => readFile(file, "utf8"), running = () => runningWslDistributions(),
} = {}) {
    const copilotHome = env.COPILOT_HOME || path.join(home, ".copilot");
    const optional = async file => { try { return await read(file); } catch (error) { if (error.code === "ENOENT") return ""; throw error; } };

    async function places() {
        const local = {
            id: "local", label: platform === "win32" ? "Windows" : "this computer",
            exec: args => run("copilot", args),
            check: async () => agentAdded(readCopilotJson(await optional(path.join(copilotHome, "config.json"))),
                readCopilotJson(await optional(path.join(copilotHome, "settings.json")))),
        };
        const found = [local];
        if (platform !== "win32") return found;
        for (const name of (await running().catch(() => null)) ?? []) {
            if (!DISTRIBUTION.test(name)) continue;
            const probe = async () => {
                // The script goes in on standard input: wsl.exe doesn't keep the quotes of a script passed as an argument.
                const { stdout } = await run("wsl.exe", ["-d", name, "--", "bash", "-ls"], { timeout: 15000, input: PROBE });
                const [cli = "", config = "", settings = ""] = stdout.split("\n").map(line => line.trim());
                const decode = text => readCopilotJson(Buffer.from(text, "base64").toString("utf8"));
                return { cli, ...agentAdded(decode(config), decode(settings)) };
            };
            let first;
            try { first = await probe(); } catch { continue; }
            if (!/^\/[^\s]+$/.test(first.cli)) continue;
            found.push({
                id: `wsl:${name}`, label: `WSL (${name})`, cli: first.cli, first,
                // The CLI runs in the same login shell that found it: an npm CLI under nvm needs that shell's PATH to find node.
                exec: args => run("wsl.exe", ["-d", name, "--", "bash", "-ls"],
                    { input: `exec ${[first.cli, ...args].map(shellQuote).join(" ")}\n` }),
                check: probe,
            });
        }
        return found;
    }

    async function read_() {
        const result = [];
        for (const place of await places()) {
            const checked = place.first ?? await place.check();
            result.push({ place, ...checked });
        }
        return result;
    }

    let job = null, last = null;
    const summary = checked => ({
        available: true,
        added: checked[0].added,
        places: checked.map(({ place, added }) => ({ id: place.id, label: place.label, added })),
    });

    async function addTo({ place, state }) {
        if (state.marketplace === "other") throw Object.assign(new Error(`A plugin marketplace named "wire" comes from somewhere other than likamrat/wire. Remove it with "copilot plugin marketplace remove wire".`), { known: true, short: `a marketplace named "wire" comes from somewhere other than likamrat/wire` });
        // Keep a marketplace channel the user already chose; a missing marketplace is added from the release.
        for (const args of marketplaceSteps(state, state.marketplace === "wire" ? state.channel : null)) {
            try { await place.exec(args); }
            catch (error) { throw Object.assign(new Error(failureReason(error, ["copilot", ...args].join(" "))), { known: true, short: failureCause(error) }); }
        }
        const after = await place.check();
        if (!after.added) throw Object.assign(new Error("Copilot finished, but the WIRE agent still isn't on."), { known: true, short: "Copilot finished, but the agent still isn't on" });
    }

    return {
        async status() {
            return { ...summary(await read_()), adding: Boolean(job), ...(last && { result: last }) };
        },
        // Starts adding the agent wherever it's missing and returns at once; status() reports the outcome.
        add() {
            job ??= (async () => {
                const outcomes = [];
                try {
                    for (const checked of await read_()) {
                        if (checked.added) continue;
                        try { await addTo(checked); outcomes.push({ id: checked.place.id, label: checked.place.label, outcome: "added" }); }
                        catch (error) {
                            outcomes.push({ id: checked.place.id, label: checked.place.label, outcome: "failed",
                                reason: error.known ? error.message : "WIRE couldn't run the GitHub Copilot CLI.",
                                short: error.known ? error.short : "WIRE couldn't run the GitHub Copilot CLI" });
                        }
                    }
                } catch {
                    outcomes.push({ id: "local", label: platform === "win32" ? "Windows" : "this computer", outcome: "failed",
                        reason: "WIRE couldn't read GitHub Copilot's plugin settings.", short: "WIRE couldn't read Copilot's plugin settings" });
                }
                const failed = outcomes.filter(row => row.outcome === "failed");
                last = { at: new Date().toISOString(), outcomes,
                    ...(failed.length && { failed: failed.map(row => `${row.label}: ${row.reason}`), commands: AGENT_COMMANDS }) };
            })().finally(() => { job = null; });
            return { adding: true };
        },
        // For tests and shutdown: the add that is running now, if any.
        settled: () => job ?? Promise.resolve(),
    };
}
