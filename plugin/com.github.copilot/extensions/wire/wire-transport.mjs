// How the plugin reaches WIRE's HTTP port from wherever Copilot runs.
// Inside WSL with NAT networking, Windows loopback isn't reachable, so requests go
// through Windows' own curl.exe via WSL interop. Either way the request reaches the
// same single WIRE on Windows; nothing else is started.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";

export function isWsl({ platform = process.platform, release = os.release(), env = process.env } = {}) {
    return platform === "linux" && (Boolean(env.WSL_DISTRO_NAME) || /microsoft/i.test(release));
}

function windowsCurl() {
    for (const candidate of ["/mnt/c/Windows/System32/curl.exe", "/mnt/c/WINDOWS/system32/curl.exe"]) {
        if (existsSync(candidate)) return candidate;
    }
    return "curl.exe";
}

// A minimal fetch replacement for JSON requests, run by Windows curl.exe.
export function createInteropFetch({ run = execFile, curl = windowsCurl() } = {}) {
    return (url, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
        const args = ["-sS", "--connect-timeout", "3", "--max-time", "120", "-X", method, "-w", "\n%{http_code}"];
        for (const [name, value] of Object.entries(headers)) args.push("-H", `${name}: ${value}`);
        if (body !== undefined) args.push("--data-binary", "@-");
        args.push(url);
        const child = run(curl, args, { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout) => {
            if (error) return reject(Object.assign(new Error("WIRE couldn't be reached from WSL."), { cause: error }));
            const split = stdout.lastIndexOf("\n");
            const status = Number(stdout.slice(split + 1));
            const text = stdout.slice(0, split);
            if (!Number.isInteger(status) || status < 100) return reject(new Error("WIRE couldn't be reached from WSL."));
            resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text) });
        });
        if (body !== undefined) child.stdin.end(body);
    });
}

// Why a connection to WIRE failed, in words, from Node's or curl's error.
const CONNECTION = {
    ECONNREFUSED: "nothing accepted the connection, so WIRE isn't running or is restarting",
    ECONNRESET: "the connection closed before WIRE answered",
    UND_ERR_SOCKET: "the connection closed before WIRE answered",
    EPIPE: "the connection closed before WIRE answered",
    ETIMEDOUT: "the connection timed out",
    UND_ERR_CONNECT_TIMEOUT: "the connection timed out",
    EHOSTUNREACH: "the address can't be reached from here",
    ENETUNREACH: "the address can't be reached from here",
    // Windows curl.exe's exit codes, for the route from WSL.
    7: "nothing accepted the connection, so WIRE isn't running or is restarting",
    28: "the connection timed out",
    52: "the connection closed before WIRE answered",
    56: "the connection closed before WIRE answered",
};

// A request that never got an answer says where it went and why, instead of Node's bare "fetch failed".
// A wait that ran out keeps its own name, so its caller still tells it apart. Never a command line: it carries WIRE's read key.
export function unreachable(url, method, error) {
    let where = String(url), call = `${method ?? "GET"} ${url}`;
    try { const parsed = new URL(url); where = parsed.host; call = `${method ?? "GET"} ${parsed.pathname}`; } catch {}
    const cause = error?.cause?.code ?? error?.code;
    const said = error?.message && error.message !== "fetch failed" ? error.message.replace(/[.\s]+$/, "") : null;
    const why = CONNECTION[cause] ?? said ?? "no reason was given";
    return Object.assign(new Error(`WIRE didn't answer at ${where}: ${why}.`), {
        code: "wire_unreachable", call, cause: error,
        ...(typeof cause === "string" && !CONNECTION[cause] ? { recorded: `Connection error ${cause}.` } : {}),
    });
}

function answered(fetchImpl) {
    return async (url, options = {}) => {
        try { return await fetchImpl(url, options); }
        catch (error) {
            if (error?.name === "AbortError" || error?.name === "TimeoutError" || error?.code === "wire_unreachable") throw error;
            throw unreachable(url, options?.method, error);
        }
    };
}

// Plain fetch, falling back to the interop route only inside WSL when loopback can't connect.
export function createWireFetch({ wsl = isWsl(), interop = createInteropFetch, direct = fetch } = {}) {
    if (!wsl) return answered(direct);
    return answered(wslFetch({ interop, direct }));
}

function wslFetch({ interop, direct }) {
    let route;
    return async (url, options) => {
        if (route) return route(url, options);
        try {
            const response = await direct(url, options);
            route = direct;
            return response;
        } catch (error) {
            if (!url.startsWith("http://127.0.0.1:")) throw error;
            const fallback = interop();
            const response = await fallback(url, options);
            route = fallback;
            return response;
        }
    };
}
