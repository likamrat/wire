import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { probeWire, wireOrigin } from "./wire-runtime.mjs";
import { createWaitingPage } from "./waiting-page.mjs";
import { createWireEvidence } from "./wire-evidence.mjs";
import { safeView } from "./wire-views.mjs";
import { createWireFetch } from "./wire-transport.mjs";

const [declaration] = manifest.canvases;
const fetchImpl = createWireFetch();
const findWire = () => probeWire(wireOrigin(), { fetchImpl });
const waiting = createWaitingPage(findWire);
const evidence = createWireEvidence({ findWire, fetchImpl });

// Tool results are JSON for the model; failures explain themselves instead of a generic error.
const handlers = {
    wire_status: () => evidence.status(),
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
                const wire = await findWire();
                if (!wire) return { title: "WIRE", url: await waiting.url() };
                const view = safeView(ctx.input?.view);
                return { title: "WIRE", url: `${wire.origin}${view ?? "/"}` };
            },
        })],
    },
});
