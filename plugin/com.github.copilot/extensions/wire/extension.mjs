import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { DEFAULT_WIRE_PORT, probePort, wireOrigin } from "./wire-runtime.mjs";
import { createPanelServer } from "./panel.mjs";
import { calendarWeek, createWireEvidence, outcomesNotTrend, successOverTime, WireToolError } from "./wire-evidence.mjs";
import { safeView } from "./wire-views.mjs";
import { createCurrentView, createViewReceipts } from "./wire-current-view.mjs";
import { createWireFetch } from "./wire-transport.mjs";
import { createFindWire, createLauncher, localAppData, startFailure, withNextStep, wslInstalled } from "./wire-launcher.mjs";
import { locateWire } from "./wire-locate.mjs";
import { createSetupFlow, setupFromTool } from "./wire-setup-flow.mjs";
import { createSetupState } from "./wire-setup-state.mjs";
import { choiceTarget, cliChoices, WHERE } from "./wire-where.mjs";
import os from "node:os";
import { createAgentHandoff } from "./wire-handoff.mjs";
import { createHiddenCards } from "./wire-hidden.mjs";
import { toolResult } from "./wire-guidance.mjs";
import { askedAbout, createCompletionGuard, followAgent, questionFrom } from "./wire-completion.mjs";
import { createEvalSave } from "./wire-eval-save.mjs";
import { readReference } from "./wire-reference.mjs";
import { suggestPrompts } from "./wire-suggest.mjs";
import { FIRST_RUN_MARKER, firstRun, notSetUp, panelSetupUnavailable, setupWindows, setupWsl } from "./wire-setup.mjs";
import { pluginSource } from "./wire-plugin-source.mjs";
import { agentVersionLine, createVersionNotice, installedVersion, manualUpdate, publishedVersion, updatePlugin } from "./wire-version.mjs";
// The findings deck skill keeps its renderer beside its SKILL.md.
import { deckDates, deckDirectory, saveFindingsDeck } from "../../../skills/wire-findings-deck/deck/save.mjs";
import { createDeckConsent } from "./deck-consent.mjs";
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
// before anything calls it missing or starts another (wire-launcher.mjs).
const findWire = createFindWire({ where, fetchImpl });
const launcher = createLauncher({ port: DEFAULT_WIRE_PORT, findWire, locate: () => where({ fresh: true }),
    warn: message => void session.log(message).catch(() => console.warn(message)),
    identify: port => probePort(wireOrigin(port), { fetchImpl, timeoutMs: 3000 }) });
let session;
// Why this panel can't set up WIRE on this system (macOS), or null where setup is offered.
const setupUnavailable = panelSetupUnavailable();
// Setup runs once per computer, whichever chat starts it; every chat's panel shows its progress.
const flow = createSetupFlow({
    state: createSetupState({ dir: process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), "WIRE", "setup")
        : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "WIRE", "setup") }),
    setups: { windows: options => setupWindows(options), wsl: options => setupWsl(options) },
    launcher,
    onDone: () => { located = null; },
});
// Where setup starts unless the user picks: Windows wherever there is Windows, else this Linux or WSL.
const defaultTarget = process.platform === "win32" ? "windows" : "wsl";
let wslAvailable = null;
const wslChoice = async () => (wslAvailable ??= wslInstalled());

// Agent tools start WIRE the same way as the canvas, then read it. Asking the WIRE agent is first use: setup starts
// (app: shown in the WIRE canvas) or the user picks where it runs (CLI).
let asked = false;
async function wireForTools() {
    const wire = await findWire();
    if (wire) return wire;
    const result = await launcher.ensure();
    if (result.stage === "ready") return findWire();
    if (result.stage !== "missing") throw new WireToolError("wire_unavailable", startFailure(result));
    if (setupUnavailable) throw new WireToolError("wire_unavailable", `WIRE isn't running. ${setupUnavailable}`);
    const app = inApp();
    const ask = !app && !asked && session?.capabilities?.ui?.elicitation ? async () => {
        asked = true;
        const answer = await session.ui.select(`${WHERE.question} WIRE runs on this computer and setup takes a few minutes the first time.`,
            cliChoices({ wslAvailable: await wslChoice() }));
        return choiceTarget(answer);
    } : null;
    try {
        await setupFromTool({ flow, inApp: app, ask, defaultTarget, notSetUp: notSetUp(false), log: message => void session.log(`WIRE setup: ${message}`).catch(() => {}) });
    } catch (error) {
        throw new WireToolError("wire_unavailable", error.message);
    }
    located = null;
    const ready = await launcher.ensure();
    if (ready.stage === "ready") return findWire();
    throw new WireToolError("wire_unavailable", startFailure({ ...ready, message: `WIRE was set up but couldn't start. ${ready.message ?? ""}`.trim() }));
}

// The Copilot app shows canvases; the CLI reports none.
const inApp = () => session?.capabilities?.ui?.canvases !== false;
// A CLI that can show a question: there, a Work IQ question asks where WIRE runs and sets it up.
const canAsk = () => !inApp() && Boolean(session?.capabilities?.ui?.elicitation);

// Once per computer, the first session after install says how to finish, unless WIRE is already there.
async function firstRunNote() {
    const data = await localAppData();
    if (!data) return;
    const marker = path.join(data.local, "WIRE", FIRST_RUN_MARKER);
    if (existsSync(marker)) return;
    const present = Boolean(await findWire()) || (await where({ fresh: true })).source !== "default";
    await mkdir(path.dirname(marker), { recursive: true });
    await writeFile(marker, JSON.stringify({ shownAt: new Date().toISOString(), present }) + "\n");
    if (!present) await session.log(setupUnavailable ? `WIRE plugin is ready. ${setupUnavailable}` : firstRun(inApp(), { canAsk: canAsk() }));
}
const hiddenCards = createHiddenCards();
const evidence = createWireEvidence({ findWire: wireForTools, fetchImpl, hiddenCards: () => hiddenCards.current(), readChat: page => session.rpc.eventLog.read(page) });
const handoff = createAgentHandoff({ session: () => session, cardTime: async record => (await evidence.cards([record]))[0]?.recorded ?? null });
const currentView = createCurrentView({ evidence, findWire, hiddenCards, receipt: createViewReceipts({ chat: () => session?.sessionId }) });
const completion = createCompletionGuard();
const deckConsent = createDeckConsent();
// Set when this plugin runs from a local copy, which Update can't reach (wire-plugin-source.mjs).
const localCopy = pluginSource();

const panels = createPanelServer({
    notice: localCopy,
    // Opening the canvas is the start action; status never retries a failed start.
    status: async () => {
        const wire = await findWire();
        if (wire) return { stage: "ready" };
        const setup = await flow.status();
        const wsl = setupUnavailable ? {} : { wsl: await wslChoice(), setupTarget: defaultTarget };
        if (setup?.stage === "installing") return { ...setup, ...wsl };
        // An installed WIRE comes before a setup that stopped earlier: a failed or cancelled setup shows only when there
        // is no WIRE on this computer to start.
        const { stage, message } = launcher.status();
        if (stage === "idle") { void launcher.ensure(); return { stage: "starting" }; }
        if (setup && stage === "missing") return { ...setup, ...wsl };
        // No WIRE here and no setup recorded: an open panel is first use, so setup starts now and Prepare shows at once.
        if (stage === "missing" && !setupUnavailable && await flow.autoStart(defaultTarget) === "installing") {
            return { ...(await flow.status() ?? { stage: "installing", message: "Getting ready", target: defaultTarget }), ...wsl };
        }
        const note = message ? withNextStep(message) : (stage === "missing" ? setupUnavailable : null);
        return { stage, ...(note && { message: note }), ...wsl };
    },
    wireUrl: async view => {
        const wire = await findWire();
        return wire ? { url: `${wire.origin}${safeView(view) ?? "/"}`, stopRuntime: launcher.stopCheckFor(wire) } : null;
    },
    stopNotice: runtimeId => launcher.stopNotice(runtimeId),
    ask: request => handoff.ask(request),
    // Set up there, or, while setting up somewhere else, stop that cleanly and set up there instead.
    install: setupUnavailable ? null : async target => {
        if (target === "wsl" && !(await wslChoice())) return;
        const now = await flow.status();
        if (now?.stage === "installing") { if (now.target !== target) await flow.switchTo(target); return; }
        flow.install(target);
    },
    cancel: setupUnavailable ? null : () => flow.cancel(),
    // Try again repeats what failed: one new start of an installed WIRE (joined by any already under way), else the setup.
    retry: async () => launcher.status().stage === "missing" ? flow.retry() : void launcher.ensure(),
    onView: (path, record, extras) => currentView.update(path, record, extras),
    // Only a deck saved in the user's WIRE decks folder, read by its own file name.
    readDeck: name => readFile(path.join(deckDirectory(), name), "utf8").catch(() => null),
});

// Tool results are JSON for the model (toolResult in wire-guidance.mjs).
// The chat's eval-pattern reads and the proof a file save needs (wire-eval-save.mjs).
const evalSave = createEvalSave();
const handlers = {
    wire_status: async () => {
        // Asking about WIRE is using it: a stopped WIRE is started first, so the answer is never "start WIRE yourself".
        let wire = await findWire();
        // The WIRE agent & skills' own version beside the published one, so a version question is answered without updating.
        const published = await publishedVersion({ cacheFile: process.env.COPILOT_PLUGIN_DATA ? path.join(process.env.COPILOT_PLUGIN_DATA, "version-check.json") : null }).catch(() => null);
        const agentVersion = agentVersionLine(installedVersion(), published);
        // The steps for this installation, so a later "how do I update it myself?" never guesses what Update would install.
        const manual = !localCopy && installedVersion() ? manualUpdate(installedVersion(), published) : null;
        const plugin = { ...(localCopy && { plugin: localCopy }), ...(agentVersion && { agentVersion }), ...(manual && { manualUpdate: manual }) };
        if (!wire) {
            const result = await launcher.ensure();
            if (result.stage === "ready") wire = await findWire();
            else return { running: false, ...(result.stage === "missing" ? { setUp: false, next: notSetUp(inApp(), { canAsk: canAsk() }) } : { reason: startFailure(result) }), ...plugin };
        }
        return wire ? { running: true, url: `${wire.origin}/`, build: wire.build, ...plugin } : { running: false, start: launcher.status(), ...plugin };
    },
    wire_current_view: () => currentView.describe(),
    wire_query: input => evidence.query(input),
    wire_trends: input => evidence.trends(input),
    wire_compare_periods: input => evidence.comparePeriods(input),
    wire_compare: input => evidence.compareScopes(input),
    wire_collection_status: input => evidence.collectionStatus(input),
    wire_find_failures: input => evidence.findFailures(input),
    wire_get_interaction: (input, call) => evidence.getInteraction(input, call?.toolCallId),
    wire_compare_call: input => evidence.compareCall(input),
    wire_search: input => evidence.search(input),
    wire_report_drafts: () => evidence.reportDrafts(),
    wire_edit_report_draft: input => evidence.editReportDraft(input),
    wire_get_prompt_text: input => evidence.promptText(input),
    wire_reference: input => readReference(input, undefined, { skillFirst: name => completion.skillFirst(name) }),
    // Never starts WIRE: a capability question gets generic prompts when it isn't running.
    wire_suggest_prompts: input => suggestPrompts({ running: () => findWire(), evidence, choice: input.choice }),
    wire_eval_patterns: async input => {
        const result = await evidence.evalPatterns(input);
        evalSave.read(input, result);
        return result;
    },
    // A file on the user's computer: only on proof from the user's own turn in this chat, with the overview scoped to the read its
    // cases came from (wire-eval-save.mjs); never on the model's userAgreed alone.
    wire_save_eval_cases: async input => {
        const own = (completion.words() || await questionFrom(session, completion)) && completion.own();
        const checked = evalSave.check({ cases: input?.cases, own, confirmations: completion.confirmations() });
        return checked.refusal ?? evidence.saveEvalCases({ ...input, scope: checked.scope });
    },
    // Saved only on the user's own direct request for a findings deck in this chat, or a light or dark copy of the deck just saved (deck-consent.mjs).
    wire_save_findings_deck: input => deckConsent.save({ input, said: async () => (completion.words() || await questionFrom(session, completion)) && completion.own(), turn: () => completion.turn(),
        dates: params => deckDates(evidence, params), write: params => saveFindingsDeck(evidence, params) }),
    // Asks first (wire-version.mjs): it runs only on the user's own yes to its question or update note, read from their turn.
    wire_update: async input => ({ responseType: "value", ...(await updatePlugin({ localCopy, said: completion.own(), turn: completion.turn(), answers: at => completion.answers(at), chat: session?.sessionId ?? "this chat" })) }),
};
// Whether a newer WIRE agent & skills is published, or WIRE and they are out of step: checked once in the background, said once.
const versionNotice = createVersionNotice({
    latest: () => publishedVersion({ cacheFile: process.env.COPILOT_PLUGIN_DATA ? path.join(process.env.COPILOT_PLUGIN_DATA, "version-check.json") : null }),
    health: async () => { const response = await fetchImpl(`${(await where()).origin}/health`, { redirect: "error", signal: AbortSignal.timeout(1500) }); return response.ok ? response.json() : null; },
});
// Lookups that don't answer on their own carry no notice.
const NO_NOTICE = new Set(["wire_reference", "wire_current_view", "wire_update", "wire_suggest_prompts"]);
const NOTICE_WAIT_MS = 3000;

function tool(definition) {
    return {
        ...definition,
        handler: async (input, call) => {
            const supporting = completion.supporting(definition.name);
            const words = completion.words() || await questionFrom(session, completion);
            input = outcomesNotTrend(definition.name, successOverTime(definition.name, calendarWeek(definition.name, askedAbout(definition.name, input ?? {}), words, evidence), words), words);
            input = completion.withPriorMeasure(definition.name, completion.withSourceCoverage(definition.name, input));
            input = completion.withFailureContext(definition.name, input);
            // Read after the answer is ready, waiting briefly for a check still running, so the first answer carries it.
            const note = NO_NOTICE.has(definition.name) || supporting ? null : () => versionNotice.settled(NOTICE_WAIT_MS);
            const result = await toolResult(definition.name, supporting ? { ...input, supporting: true } : input, () => handlers[definition.name](input ?? {}, call), { note });
            if (result.resultType === "success" && result.guided?.updateNote) versionNotice.shown({ chat: session?.sessionId ?? "this chat", turn: completion.turn(), answers: completion.answers().length });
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
        onUserPromptSubmitted: input => completion.userPrompt(input) } },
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
                // Opening WIRE is first use: when it isn't on this computer, setup starts here, where the panel shows it.
                if (!ready) void launcher.ensure().then(result => {
                    if (result.stage === "missing" && !setupUnavailable) return flow.autoStart(defaultTarget);
                }).catch(() => {});
                return { title: "WIRE", url: await panels.panelUrl(view, { ready }) };
            },
        })],
    },
});
// The user's own question only: a sub-agent's prompt (the WIRE agent handed a question by Copilot) is Copilot's words, never the
// user's, so it neither starts a new question nor counts as what the user said (an update's consent, a reading of "this week").
session.on("user.message", event => { if (!event.agentId) completion.userMessage(event.data ?? {}); });
session.on("assistant.message", event => completion.assistantMessage(event.data?.content, event));
void followAgent(session, completion);
// Never holds up the session; a failure here only means the note isn't shown.
void firstRunNote().catch(() => {});
// The Start menu and desktop entries follow a running WIRE's installed-launcher host, before a restart needs them.
void launcher.followRunning();
