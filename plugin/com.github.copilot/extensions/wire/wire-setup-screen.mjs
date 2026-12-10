// What the WIRE panel shows while WIRE is set up or started: WIRE's update screen (#appUpdateFence) with setup's
// words. Self-contained, because the panel page runs this same function's source (panel.mjs); tests import it.
// status: the panel's /status reply. memory: { afterSetup, step } kept by the page between replies.
// Returns { kind: "progress" | "ready" | "stopped", title, lines, step, steps, primary, wsl, cancel, handoverMs }.
export function setupScreen(status, memory = {}) {
    const steps = ["Prepare", "Download", "Install", "Start", "Open"];
    const stepScreens = [
        { title: "Setting up WIRE", lines: ["WIRE checks this computer first."] },
        { title: "Downloading WIRE", lines: ["This takes a few minutes the first time."] },
        { title: "Installing WIRE", lines: ["WIRE installs on this computer only.", "This takes a few minutes the first time."] },
        { title: "Starting WIRE", lines: ["WIRE opens here in a moment."] },
    ];
    const stepOf = message => /^(Getting ready|Checking this computer|Checking the connection|Setting up WIRE in WSL|Checking WSL)/.test(message) ? 0
        : /^Downloading/.test(message) ? 1 : /^(Building WIRE|Registering WIRE's launcher)/.test(message) ? 2 : /^Starting WIRE/.test(message) ? 3 : null;
    const s = status ?? {}, message = typeof s.message === "string" ? s.message.trim() : "";
    // Setting up somewhere other than WSL offers WSL; on Linux or in WSL, setup is already there.
    const offerWsl = s.canInstall && s.setupTarget !== "wsl" ? (s.wsl === false ? "disabled" : "on") : null;
    const stopped = (title, line, primary = null, wsl = offerWsl) => ({ kind: "stopped", title, lines: [line], step: null, steps: null, primary, wsl, cancel: false });
    const setUp = label => s.canInstall ? { label, action: "install", target: s.target ?? s.setupTarget ?? "windows" } : null;

    if (s.stage === "installing") {
        // Every step is shown, as in WIRE's update: a setup that just started opens on Prepare even when it has moved on.
        const fresh = memory.step === undefined && typeof s.startedAt === "number" && (memory.now ?? Date.now()) - s.startedAt < 10000;
        const step = fresh ? 0 : stepOf(message) ?? memory.step ?? 0, screen = stepScreens[step];
        // A message that isn't a step name is news for this step (a moved port, a blocked launcher): shown first.
        const lines = !fresh && stepOf(message) === null && message && message !== "Getting ready" ? [message, ...screen.lines] : screen.lines;
        return { kind: "progress", title: screen.title, lines, step, steps, primary: null,
            wsl: s.target === "wsl" ? null : offerWsl, cancel: Boolean(s.canCancel), memory: { afterSetup: true, step } };
    }
    if (s.stage === "starting" || s.stage === "waiting") {
        const lines = message ? [message] : stepScreens[3].lines;
        return memory.afterSetup
            ? { kind: "progress", title: stepScreens[3].title, lines, step: 3, steps, primary: null, wsl: null, cancel: false, memory: { afterSetup: true, step: 3 } }
            : { kind: "progress", title: "Starting WIRE", lines, step: s.stage === "waiting" ? 3 : 2, steps: null, primary: null, wsl: null, cancel: false, memory };
    }
    if (s.stage === "ready") {
        return memory.afterSetup
            ? { kind: "ready", title: "WIRE is ready", lines: ["Next, choose which Copilot history WIRE reads."], step: 5, steps, primary: null, wsl: null, cancel: false, handoverMs: 2500, memory }
            : { kind: "ready", title: "Opening WIRE", lines: [], step: 5, steps: null, primary: null, wsl: null, cancel: false, handoverMs: 600, memory };
    }
    if (s.stage === "failed") {
        const retry = s.canRetry ? { label: "Try again", action: "retry" } : null;
        return s.reason === "setup"
            ? stopped("WIRE couldn't be set up", message || "Setup stopped before it finished.", retry, s.target === "wsl" ? null : offerWsl)
            : stopped("WIRE couldn't start", message || "Choose Try again to start it once more.", retry, null);
    }
    if (s.stage === "missing") {
        if (!s.canInstall) return stopped("WIRE isn't running", message || "Start WIRE and it opens here.", null, null);
        if (s.reason === "cancelled") return stopped("WIRE isn't set up", "Setup was cancelled.", setUp("Set up WIRE"));
        if (s.reason === "interrupted") return stopped("WIRE isn't set up", "Setup was interrupted.", setUp("Continue setup"), s.target === "wsl" ? null : offerWsl);
        return stopped("WIRE isn't set up", "Set it up once and it opens here.", setUp("Set up WIRE"));
    }
    return { kind: "progress", title: "Starting WIRE", lines: stepScreens[3].lines, step: 2, steps: null, primary: null, wsl: null, cancel: false, memory };
}
