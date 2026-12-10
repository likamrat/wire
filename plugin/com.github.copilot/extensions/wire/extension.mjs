import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { DEFAULT_WIRE_PORT, probePort, probeWire, wireOrigin } from "./wire-runtime.mjs";
import { createPanelServer } from "./panel.mjs";
import { calendarWeek, createWireEvidence, outcomesNotTrend, successOverTime, WireToolError } from "./wire-evidence.mjs";
import { safeView } from "./wire-views.mjs";
import { createCurrentView } from "./wire-current-view.mjs";
import { createWireFetch } from "./wire-transport.mjs";
import { createLauncher, localAppData, portListening } from "./wire-launcher.mjs";
import { locateWire } from "./wire-locate.mjs";
import { createSetupFlow } from "./wire-setup-flow.mjs";
import { createSetupState } from "./wire-setup-state.mjs";
import os from "node:os";
import { createAgentHandoff } from "./wire-handoff.mjs";
import { createHiddenCards } from "./wire-hidden.mjs";
import { toolResult } from "./wire-guidance.mjs";
import { createCompletionGuard, followAgent, questionFrom } from "./wire-completion.mjs";
import { readReference } from "./wire-reference.mjs";
import { FIRST_RUN_MARKER, firstRun, notSetUp, panelSetupUnavailable, setupWindows, setupWsl } from "./wire-setup.mjs";
import { pluginSource } from "./wire-plugin-source.mjs";
// The findings deck skill keeps its renderer beside its SKILL.md.
import { saveFindingsDeck, deckDirectory } from "../../../skills/wire-findings-deck/deck/save.mjs";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const [declaration] = manifest.canvases;
const fetchImpl = createWireFetch();
// Where the user's WIRE was set up (wire-locate.mjs), read again at most every few seconds and right after a setup.
let located = null, locatedAt = 0;
async function where({ fresh = false } = {}) {
    if (fresh || !located || Date.now() - locatedAt > 5000) {
        located = await locateWire().catch(() => ({ origin: wireOrigin(), port: DEFAULT_WIRE_PORT, source: "default" }));
        locatedAt = Date.now();
    }
    return located;
}
// A WIRE busy with another request can miss the quick check while it still holds its port; that one gets longer to answer
// before anything calls it missing or starts another.
const findWire = async () => {
    const { origin, port } = await where();
    return await probeWire(origin, { fetchImpl }) ?? (await portListening(port) ? probeWire(origin, { fetchImpl, timeoutMs: 20000 }) : null);
};
const launcher = createLauncher({ port: DEFAULT_WIRE_PORT, findWire, locate: () => where({ fresh: true }),
    identify: port => probePort(wireOrigin(port), { fetchImpl, timeoutMs: 3000 }) });
let session;
// Why this panel can't set up WIRE on this system (macOS), or null where setup is offered.
const setupUnavailable = panelSetupUnavailable();
// Setup runs once per computer, whichever chat starts it; every chat's panel shows its progress.
const flow = createSetupFlow({
    state: createSetupState({ dir: process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), "WIRE", "setup")
        : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "WIRE", "setup") }),
    setups: { windows: ({ report }) => setupWindows({ report }), wsl: ({ report }) => setupWsl({ report }) },
    launcher,
    onDone: () => { located = null; },
});

// Agent tools start WIRE the same way as the canvas, then read it.
async function wireForTools() {
    const wire = await findWire();
    if (wire) return wire;
    const result = await launcher.ensure();
    if (result.stage === "ready") return findWire();
    throw new WireToolError("wire_unavailable", result.stage === "missing"
        ? setupUnavailable ? `WIRE isn't running. ${setupUnavailable}` : notSetUp(inApp())
        : `WIRE couldn't start. ${result.message ?? "The reason wasn't recorded."}`);
}

// The Copilot app shows canvases; the CLI reports none.
const inApp = () => session?.capabilities?.ui?.canvases !== false;

// Once per computer, the first session after install says how to finish, unless WIRE is already there.
async function firstRunNote() {
    const data = await localAppData();
    if (!data) return;
    const marker = path.join(data.local, "WIRE", FIRST_RUN_MARKER);
    if (existsSync(marker)) return;
    const present = Boolean(await findWire()) || (await where({ fresh: true })).source !== "default";
    await mkdir(path.dirname(marker), { recursive: true });
    await writeFile(marker, JSON.stringify({ shownAt: new Date().toISOString(), present }) + "\n");
    if (!present) await session.log(setupUnavailable ? `WIRE plugin is ready. ${setupUnavailable}` : firstRun(inApp()));
}
const hiddenCards = createHiddenCards();
const evidence = createWireEvidence({ findWire: wireForTools, fetchImpl, hiddenCards: () => hiddenCards.current() });
const handoff = createAgentHandoff({ session: () => session, cardTime: async record => (await evidence.cards([record]))[0]?.recorded ?? null });
const currentView = createCurrentView({ evidence, findWire, hiddenCards });
const completion = createCompletionGuard();
// Set when this plugin runs from a local copy, which Update can't reach (wire-plugin-source.mjs).
const localCopy = pluginSource();

const panels = createPanelServer({
    notice: localCopy,
    // Opening the canvas is the start action; status never retries a failed start.
    status: async () => {
        const wire = await findWire();
        if (wire) return { stage: "ready" };
        const setup = await flow.status();
        if (setup) return setup;
        const { stage, message } = launcher.status();
        if (stage === "idle") { void launcher.ensure(); return { stage: "starting" }; }
        const note = message ?? (stage === "missing" ? setupUnavailable : null);
        return { stage, ...(note && { message: note }) };
    },
    wireUrl: async view => {
        const wire = await findWire();
        return wire ? `${wire.origin}${safeView(view) ?? "/"}` : null;
    },
    ask: request => handoff.ask(request),
    install: setupUnavailable ? null : target => flow.install(target),
    // Try again repeats what failed: the setup, or one new start of WIRE joined by any already under way.
    retry: () => flow.retry(),
    onView: (path, record, extras) => currentView.update(path, record, extras),
    // Only a deck saved in the user's WIRE decks folder, read by its own file name.
    readDeck: name => readFile(path.join(deckDirectory(), name), "utf8").catch(() => null),
});

// Tool results are JSON for the model (toolResult in wire-guidance.mjs).
const handlers = {
    wire_status: async () => {
        const wire = await findWire();
        const plugin = localCopy ? { plugin: localCopy } : {};
        return wire ? { running: true, url: `${wire.origin}/`, build: wire.build, ...plugin } : { running: false, start: launcher.status(), ...plugin };
    },
    wire_current_view: () => currentView.describe(),
    wire_query: input => evidence.query(input),
    wire_trends: input => evidence.trends(input),
    wire_compare_periods: input => evidence.comparePeriods(input),
    wire_compare: input => evidence.compareScopes(input),
    wire_collection_status: () => evidence.collectionStatus(),
    wire_find_failures: input => evidence.findFailures(input),
    wire_get_interaction: input => evidence.getInteraction(input),
    wire_compare_call: input => evidence.compareCall(input),
    wire_search: input => evidence.search(input),
    wire_report_drafts: () => evidence.reportDrafts(),
    wire_edit_report_draft: input => evidence.editReportDraft(input),
    wire_get_prompt_text: input => evidence.promptText(input),
    wire_reference: input => readReference(input),
    wire_eval_patterns: input => evidence.evalPatterns(input),
    wire_save_eval_cases: input => evidence.saveEvalCases(input),
    wire_save_findings_deck: input => saveFindingsDeck(evidence, input),
};

function tool(definition) {
    return {
        ...definition,
        handler: async input => {
            const supporting = completion.supporting(definition.name);
            const words = completion.words() || await questionFrom(session, completion);
            input = outcomesNotTrend(definition.name, successOverTime(definition.name, calendarWeek(definition.name, input ?? {}, words, evidence), words), words);
            const result = await toolResult(definition.name, supporting ? { ...input, supporting: true } : input, () => handlers[definition.name](input ?? {}));
            completion.toolResult(result.guided ? JSON.stringify(result.guided) : result.textResultForLlm, definition.name);
            return result;
        },
    };
}

session = await joinSession({
    tools: { definitions: manifest.tools.map(tool) },
    // A completion summary never stands in for a chart the reply doesn't have (wire-completion.mjs); in a WIRE conversation the
    // user's turn says where the answer goes.
    hooks: { handlers: { onPreToolUse: input => completion.preToolUse(input), onPostToolUse: input => completion.postToolUse(input),
        onUserPromptSubmitted: input => completion.userPrompt(input), onAgentStop: input => completion.agentStop(input) } },
    canvases: {
        definitions: [createCanvas({
            ...declaration,
            // Idempotent: a reopen or provider reconnect resolves the same WIRE again.
            open: async ctx => {
                // A saved findings deck, shown as it was saved.
                const deck = typeof ctx.input?.deck === "string" ? await panels.deckUrl(ctx.input.deck) : null;
                if (deck) return { title: "WIRE findings deck", url: deck };
                const view = safeView(ctx.input?.view);
                const ready = Boolean(await findWire());
                if (!ready) void launcher.ensure();
                return { title: "WIRE", url: await panels.panelUrl(view, { ready }) };
            },
        })],
    },
});
session.on("user.message", event => completion.userMessage(event.data ?? {}));
session.on("assistant.message", event => completion.assistantMessage(event.data?.content, event));
void followAgent(session, completion);
// Never holds up the session; a failure here only means the note isn't shown.
void firstRunNote().catch(() => {});
