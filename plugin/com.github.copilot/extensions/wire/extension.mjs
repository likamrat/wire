import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { DEFAULT_WIRE_PORT, probeWire, wireOrigin } from "./wire-runtime.mjs";
import { createPanelServer } from "./panel.mjs";
import { createWireEvidence, WireToolError } from "./wire-evidence.mjs";
import { safeView, views } from "./wire-views.mjs";
import { createWireFetch } from "./wire-transport.mjs";
import { createLauncher } from "./wire-launcher.mjs";
import { createAgentHandoff } from "./wire-handoff.mjs";
import { setupWindows, setupWsl } from "./wire-setup.mjs";

const [declaration] = manifest.canvases;
const fetchImpl = createWireFetch();
const findWire = () => probeWire(wireOrigin(), { fetchImpl });
const launcher = createLauncher({ port: DEFAULT_WIRE_PORT, findWire });
let session;
let currentView = null;
let setup = null;

// First-time setup, started only by the user's click on the panel's setup button.
function install(target) {
    if (setup?.stage === "installing" || setup?.stage === "starting") return;
    setup = { stage: "installing", message: "Getting ready" };
    const report = message => { setup = { stage: "installing", message }; };
    const work = target === "wsl" ? setupWsl({ port: DEFAULT_WIRE_PORT, report }) : setupWindows({ port: DEFAULT_WIRE_PORT, report });
    work.then(() => { setup = null; return launcher.ensure(); })
        .catch(error => { setup = { stage: "missing", message: `Setup stopped: ${error.message}` }; });
}

// Agent tools start WIRE the same way as the canvas, then read it.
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
const handoff = createAgentHandoff({ session: () => session });

const panels = createPanelServer({
    // Opening the canvas is the start action; status never retries a failed start.
    status: async () => {
        const wire = await findWire();
        if (wire) return { stage: "ready" };
        if (setup) return setup;
        const { stage, message } = launcher.status();
        if (stage === "idle") { void launcher.ensure(); return { stage: "starting" }; }
        return { stage, ...(message && { message }) };
    },
    wireUrl: async view => {
        const wire = await findWire();
        return wire ? `${wire.origin}${safeView(view) ?? "/"}` : null;
    },
    ask: request => handoff.ask(request),
    install,
    onView: (path, record) => {
        const reading = views.request(record);
        const view = reading ?? safeView(path);
        if (view) currentView = { view, ...(reading && { record }), at: new Date().toISOString() };
    },
});

// Tool results are JSON for the model; failures explain themselves instead of a generic error.
const handlers = {
    wire_status: async () => {
        const wire = await findWire();
        return wire ? { running: true, url: `${wire.origin}/`, build: wire.build } : { running: false, start: launcher.status() };
    },
    wire_current_view: async () => {
        if (!currentView) return { open: false, note: "No WIRE panel has reported a page in this conversation. Ask the user what they're looking at." };
        const wire = await findWire();
        return { open: true, ...currentView, ...(wire && { url: `${wire.origin}${currentView.view}` }) };
    },
    wire_query: input => evidence.query(input),
    wire_trends: input => evidence.trends(input),
    wire_compare_periods: input => evidence.comparePeriods(input),
    wire_collection_status: () => evidence.collectionStatus(),
    wire_find_failures: input => evidence.findFailures(input),
    wire_get_interaction: input => evidence.getInteraction(input),
    wire_compare_call: input => evidence.compareCall(input),
    wire_search: input => evidence.search(input),
    wire_report_drafts: () => evidence.reportDrafts(),
    wire_edit_report_draft: input => evidence.editReportDraft(input),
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

session = await joinSession({
    tools: { definitions: manifest.tools.map(tool) },
    canvases: {
        definitions: [createCanvas({
            ...declaration,
            // Idempotent: a reopen or provider reconnect resolves the same WIRE again.
            open: async ctx => {
                const view = safeView(ctx.input?.view);
                const ready = Boolean(await findWire());
                if (!ready) void launcher.ensure();
                return { title: "WIRE", url: await panels.panelUrl(view, { ready }) };
            },
        })],
    },
});
