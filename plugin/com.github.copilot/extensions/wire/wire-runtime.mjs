// Finds the user's existing WIRE. Never starts, stops or writes to it.
export const WIRE_SERVICE = "workiq-evidence";
export const WIRE_PROTOCOL = 1;
export const DEFAULT_WIRE_PORT = 4000;

export function wireOrigin(port = DEFAULT_WIRE_PORT) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError("Invalid WIRE port.");
    return `http://127.0.0.1:${port}`;
}

// Resolves to { origin, runtimeId, build } for a compatible WIRE, or null when none answers.
export async function probeWire(origin, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
    let response;
    try {
        response = await fetchImpl(`${origin}/health`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        return null;
    }
    if (!response.ok) return null;
    let body;
    try { body = await response.json(); } catch { return null; }
    if (body?.service !== WIRE_SERVICE || body.protocol !== WIRE_PROTOCOL || typeof body.runtimeId !== "string") return null;
    return { origin, runtimeId: body.runtimeId, build: typeof body.build === "string" ? body.build : null };
}
