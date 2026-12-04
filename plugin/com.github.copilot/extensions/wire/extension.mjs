import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { DEFAULT_WIRE_PORT, probeWire, wireOrigin } from "./wire-runtime.mjs";
import { createWaitingPage } from "./waiting-page.mjs";
import { createWireEvidence, WireToolError } from "./wire-evidence.mjs";
import { safeView } from "./wire-views.mjs";
import { createWireFetch } from "./wire-transport.mjs";
import { createLauncher } from "./wire-launcher.mjs";

const [declaration] = manifest.canvases;
const fetchImpl = createWireFetch();
const findWire = () => probeWire(wireOrigin(), { fetchImpl });
const launcher = createLauncher({ port: DEFAULT_WIRE_PORT, findWire });

// The panel's start screen. Opening the canvas is the start action; status never retries a failed start.
const waiting = createWaitingPage({
    status: async view => {
        const wire = await findWire();
        if (wire) return { stage: "ready", url: `${wire.origin}${safeView(view) ?? "/"}` };
        const { stage, message } = launcher.status();
        if (stage === "idle") { void launcher.ensure(); return { stage: "starting" }; }
        return { stage, ...(message && { message }) };
    },
});

// Agent tools start WIRE the same way, then read it.
async function wireForTools() {
    const wire = await findWire();
    if (wire) return wire;
    const result = await launcher.ensure();
    if (result.stage === "ready") return findWire();
    throw new WireToolError("wire_unavailable", result.stage === "missing"
        ? "WIRE isn't running and no WIRE installation was found on this computer. The user can start WIRE the usual way."
        : `WIRE couldn't start: ${result.message ?? "unknown reason"}`);
}
const evidence = createWireEvidence({ findWire: wireForTools, fetchImpl });

// Tool results are JSON for the model; failures explain themselves instead of a generic error.
const handlers = {
    wire_status: async () => {
        const wire = await findWire();
        return wire ? { running: true, url: `${wire.origin}/`, build: wire.build } : { running: false, start: launcher.status() };
    },
    wire_query: input => evidence.query(input),
    wire_trends: input => evidence.trends(input),
    wire_compare_periods: input => evidence.comparePeriods(input),
    wire_collection_status: () => evidence.collectionStatus(),
    wire_find_failures: input => evidence.findFailures(input),
    wire_get_interaction: input => evidence.getInteraction(input),
    wire_compare_call: input => evidence.compareCall(input),
    wire_get_prompt_text: input => evidence.promptText(input),
};

function tool(definition) {
    return {
        ...definition,
        handler: async input => {
            try {
                return { textResultForLlm: JSON.stringify(await handlers[definition.name](input ?? {})), resultType: "success" };
            } catch (error) {
                const reason = error?.code ? `${error.code}: ${error.message}` : "WIRE couldn't answer this request.";
                return { textResultForLlm: reason, resultType: "failure" };
            }
        },
    };
}

await joinSession({
    tools: { definitions: manifest.tools.map(tool) },
    canvases: {
        definitions: [createCanvas({
            ...declaration,
            // Idempotent: a reopen or provider reconnect resolves the same WIRE again.
            open: async ctx => {
                const view = safeView(ctx.input?.view);
                const wire = await findWire();
                if (wire) return { title: "WIRE", url: `${wire.origin}${view ?? "/"}` };
                void launcher.ensure();
                return { title: "WIRE", url: await waiting.url(view) };
            },
        })],
    },
});
