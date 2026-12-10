// Finds the user's existing WIRE. Never starts, stops or writes to it.
export const WIRE_SERVICE = "workiq-evidence";
export const WIRE_PROTOCOL = 1;
// WIRE's usual port. WIRE_PORT changes it, for a second WIRE or a clean-profile test that must not reach the user's own.
export function defaultPort(env = process.env) {
    const port = Number(env.WIRE_PORT);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 4000;
}
export const DEFAULT_WIRE_PORT = defaultPort();

export function wireOrigin(port = DEFAULT_WIRE_PORT) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError("Invalid WIRE port.");
    return `http://127.0.0.1:${port}`;
}

// What this plugin needs from WIRE (WIRE's /health pluginApi). A WIRE without pluginApi predates it and still works;
// only a lower number than this blocks. Raise it the first time the plugin relies on something new in WIRE.
export const REQUIRED_PLUGIN_API = 0;

// What answers on a WIRE port: { kind: "wire", origin, runtimeId, build } for a compatible WIRE, "incompatible" for a WIRE
// this plugin can't read, "other" for another program that answered, or "silent" when nothing answered in time.
export async function probePort(origin, { fetchImpl = fetch, timeoutMs = 1500, required = REQUIRED_PLUGIN_API } = {}) {
    let response;
    try {
        response = await fetchImpl(`${origin}/health`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        return { kind: "silent" };
    }
    let body = null;
    try { body = await response.json(); } catch {}
    if (body?.service !== WIRE_SERVICE) return { kind: "other" };
    if (!response.ok || body.protocol !== WIRE_PROTOCOL || typeof body.runtimeId !== "string") return { kind: "incompatible" };
    if (typeof body.pluginApi === "number" && body.pluginApi < required) return { kind: "incompatible" };
    return { kind: "wire", origin, runtimeId: body.runtimeId, build: typeof body.build === "string" ? body.build : null };
}

// Resolves to { origin, runtimeId, build } for a compatible WIRE, or null when none answers.
export async function probeWire(origin, options) {
    const { kind, ...wire } = await probePort(origin, options);
    return kind === "wire" ? wire : null;
}
