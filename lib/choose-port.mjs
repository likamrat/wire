// Chooses the port a newly set-up WIRE listens on. Setup records it (Windows binding.json, WSL copilot-wsl.json),
// and the Copilot plugin reads it from there, so WIRE needn't be on 4000.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";

export const FIRST_PORT = 4000;
const SPAN = 100;

// Ports the Windows WIRE hosts in `base` (%LOCALAPPDATA%\WIRE\WindowsHost) record, and the one recorded for `store`, if any.
export async function recordedPorts(base, store = null) {
    const reserved = [];
    let reuse = null;
    for (const name of await readdir(base).catch(() => [])) {
        if (name.startsWith("install-")) continue;  // a launcher the installer is still making or left unfinished
        try {
            const binding = JSON.parse(await readFile(path.join(base, name, "binding.json"), "utf8"));
            if (!Number.isInteger(binding.port)) continue;
            if (store && !binding.developmentMain && typeof binding.store === "string" && binding.store.toLowerCase() === store.toLowerCase()) reuse ??= binding.port;
            else reserved.push(binding.port);
        } catch {}
    }
    return { reuse, reserved };
}

// WIRE_PORT, when set, is where counting starts, so a test setup never reaches the user's WIRE on 4000.
export function startPort(env = process.env) {
    const value = env.WIRE_PORT;
    if (value === undefined || value === "") return FIRST_PORT;
    if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535 - SPAN) throw Error(`WIRE_PORT must be a port between 1 and ${65535 - SPAN}.`);
    return Number(value);
}

// True when this port can't be used: something accepts connections on it, or it can't be reserved on 127.0.0.1.
export async function portBusy(port, { host = "127.0.0.1", timeoutMs = 750 } = {}) {
    const connects = await new Promise(resolve => {
        const socket = net.connect({ port, host });
        const done = value => { socket.destroy(); resolve(value); };
        socket.setTimeout(timeoutMs, () => done(false));
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
    });
    if (connects) return true;
    return new Promise(resolve => {
        const server = net.createServer();
        server.once("error", () => resolve(true));
        server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(false)));
    });
}

const isWsl = () => {
    if (process.platform !== "linux") return false;
    try { return /microsoft/i.test(readFileSync("/proc/version", "utf8")); } catch { return false; }
};

// In WSL, ports Windows programs listen on, which WSL can't always see but the plugin on Windows would reach first.
export async function windowsListening({ exec = promisify(execFile) } = {}) {
    if (!isWsl()) return new Set();
    try {
        const { stdout } = await exec("/mnt/c/Windows/System32/netstat.exe", ["-a", "-n", "-p", "TCP"], { timeout: 15000 });
        return new Set([...stdout.matchAll(/^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)\s+\S+\s+LISTENING/gim)].map(match => Number(match[1])));
    } catch {
        return new Set();
    }
}

/**
 * The port for a WIRE store: the one already recorded for it (`reuse`), else the first port from startPort()
 * that no other WIRE record uses (`reserved`), nothing listens on and can be reserved.
 */
export async function choosePort({ reuse = null, reserved = [], env = process.env, busy = portBusy, windows = windowsListening } = {}) {
    if (Number.isInteger(reuse) && reuse > 0 && reuse <= 65535) return reuse;
    const from = startPort(env), taken = new Set(reserved), outside = await windows();
    for (let port = from; port < from + SPAN; port++) {
        if (taken.has(port) || outside.has(port)) continue;
        if (!(await busy(port))) return port;
    }
    throw Error(`No free port was found from ${from} to ${from + SPAN - 1}. Close a program using one of them, then set WIRE up again.`);
}
