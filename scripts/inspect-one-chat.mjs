import { parseArgs } from "node:util";

// Client only: contact the independently identified local owner, never start one or open its files.
async function inspect() {
    const { values } = parseArgs({ options: { port: { type: "string" }, runtime: { type: "string" }, interaction: { type: "string" } } });
    const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", port = Number(values.port);
    const key = process.env.WIRE_CHAT_INSPECTION_KEY;
    if (!Number.isInteger(port) || port < 1 || port > 65535 || String(port) !== values.port
        || !new RegExp(`^${uuid}$`).test(values.runtime) || !new RegExp(`^history-${uuid}-${uuid}$`).test(values.interaction)
        || !/^[a-f0-9]{64}$/.test(key ?? "")) throw new Error("Specify the owner's port, runtime ID, interaction ID and one-time inspection key.");
    const origin = `http://127.0.0.1:${port}`;
    const headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
    const post = (route, body) => fetch(origin + route, { method: "POST", headers, body: JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(30000) });
    const bootstrap = await post("/api/session", { inspectionOnly: true });
    if (!bootstrap.ok) throw new Error(`The owner refused the panel session (${bootstrap.status}).`);
    const panel = await bootstrap.json();
    if (panel.runtimeId !== values.runtime || panel.accessBootstrap?.mode !== "enforced" || panel.inspectionOnly !== true || !panel.capability) {
        throw new Error("The runtime does not match the approved owner. No inspection was requested.");
    }
    headers["X-Board-Capability"] = panel.capability;
    const response = await post("/api/usage-records/preview", { scenarioId: values.interaction, inspectionKey: key });
    if (!response.ok) {
        const { code } = await response.json();
        const reason = { INSPECTION_STATE_CHANGED: "The reviewed store or revision changed.",
            USAGE_COUNT_CHANGED: "The source, account or chat changed during verification.", wire_access_revoked: "Access was revoked." }[code];
        throw new Error(`The owner refused the inspection (${response.status}). ${reason ?? "No count was verified."}`);
    }
    const result = await response.json();
    if (result.status === "unverified" && /^[a-z-]{1,80}$/.test(result.reason)) return { status: result.status, reason: result.reason };
    if (result.status !== "verified" || !Number.isSafeInteger(result.tokens) || result.tokens < 0
        || !Number.isSafeInteger(result.modelCalls) || result.modelCalls < 1 || result.modelCalls > 512 || !/^[a-f0-9]{64}$/.test(result.callsSha256)) {
        throw new Error("The owner did not return a verified count.");
    }
    return { status: result.status, tokens: result.tokens, modelCalls: result.modelCalls, callsSha256: result.callsSha256 };
}
try { console.log(JSON.stringify(await inspect())); }
catch (error) { console.error(error.message); process.exitCode = 1; }
