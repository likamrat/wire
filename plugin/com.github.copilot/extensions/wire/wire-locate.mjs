// Where the user's WIRE is, from the records WIRE's setup leaves, without starting anything:
//   Windows: %LOCALAPPDATA%\WIRE\WindowsHost\<id>\binding.json
//   WSL:     the plugin's Windows record of a WSL setup (wsl-setup.json), else ~/.local/share/WIRE/copilot-wsl.json,
//            read only from inside WSL or while its default distribution is already running.
// Which record wins: the one the plugin's setup made ("copilot": true), then one on WIRE's usual port
// (WIRE_PORT, else 4000), then the most recently used. A development host is never the plugin's WIRE.
// Resolves to { origin, port, source: "windows" | "wsl" | "default", home? }.
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { defaultPort, wireOrigin } from "./wire-runtime.mjs";
import { defaultDistroRunning, localAppData, testRegistration, windowsBindings, WSL_MARKER } from "./wire-launcher.mjs";
import { isWsl } from "./wire-transport.mjs";

const run = promisify(execFile);
const validPort = port => Number.isInteger(port) && port >= 1 && port <= 65535;

async function readJson(file) {
    try { return JSON.parse(await readFile(file, "utf8")); } catch { return null; }
}

async function windowsRecords(appData) {
    const bindings = await windowsBindings(appData);
    const records = [];
    const unreadable = bindings.find(row => row.problem);
    if (unreadable) return [unreadable];
    for (const row of bindings) {
        const { binding, used, home } = row;
        if (binding.developmentMain) continue;
        const test = testRegistration(bindings, row);
        records.push({ source: "windows", port: binding.port, copilot: binding.copilot === true, used, home: test?.home ?? home,
            ...(test?.problem ? { problem: test.problem } : test && { testSlot: test.binding.testBuild.slot }) });
    }
    return records;
}

// The WSL record inside WSL itself: a plain file there; from Windows, only while the default distribution already runs.
async function wslInsideRecord({ wsl, exec }) {
    if (wsl) {
        const share = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
        const file = path.join(share, "WIRE", "copilot-wsl.json");
        const record = await readJson(file);
        const used = await stat(file).catch(() => null);
        return record && validPort(record.port) ? { source: "wsl", port: record.port, copilot: true, used: used?.mtimeMs ?? 0 } : null;
    }
    if (process.platform !== "win32") return null;
    try {
        const { stdout: listing } = await exec("wsl.exe", ["--list", "--verbose"], { windowsHide: true, timeout: 15000, env: { ...process.env, WSL_UTF8: "1" } });
        if (!defaultDistroRunning(listing)) return null;
        const { stdout } = await exec("wsl.exe", ["-e", "bash", "-lc", 'cat "$HOME/.local/share/WIRE/copilot-wsl.json"'], { windowsHide: true, timeout: 30000 });
        const record = JSON.parse(stdout);
        return validPort(record.port) ? { source: "wsl", port: record.port, copilot: true, used: 0 } : null;
    } catch {
        return null;
    }
}

export async function wireRecords({ appData = () => localAppData(), wsl = isWsl(), exec = run } = {}) {
    const data = await appData().catch(() => null);
    const records = await windowsRecords(data);
    if (records[0]?.problem && !records[0].port) return records;
    const marker = data ? await readJson(path.join(data.local, "WIRE", WSL_MARKER)) : null;
    if (marker && validPort(marker.port)) {
        const used = await stat(path.join(data.local, "WIRE", WSL_MARKER)).catch(() => null);
        records.push({ source: "wsl", port: marker.port, copilot: true, used: used?.mtimeMs ?? 0 });
    } else {
        const inside = await wslInsideRecord({ wsl, exec });
        if (inside) records.push(inside);
    }
    return records;
}

export function chooseRecord(records, usualPort) {
    const newest = list => [...list].sort((a, b) => b.used - a.used)[0] ?? null;
    return newest(records.filter(record => record.copilot)) ?? newest(records.filter(record => record.port === usualPort)) ?? newest(records);
}

export async function locateWire({ env = process.env, ...options } = {}) {
    const usualPort = defaultPort(env);
    const record = chooseRecord(await wireRecords(options), usualPort);
    if (!record) return { origin: wireOrigin(usualPort), port: usualPort, source: "default" };
    if (record.problem) return { origin: wireOrigin(record.port ?? usualPort), port: record.port ?? usualPort, source: "windows", problem: record.problem };
    return { origin: wireOrigin(record.port), port: record.port, source: record.source, ...(record.home && { home: record.home }),
        ...(record.testSlot && { testSlot: record.testSlot }) };
}
