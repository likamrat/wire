// The setup a WIRE panel or tool can start, shared by every Copilot chat on this computer (wire-setup-state.mjs).
// Opening WIRE or asking the WIRE agent starts it (autoStart); a cancelled or failed setup waits for the user instead.
// status() is what a panel shows while setup is involved, or null when only starting WIRE is (the launcher's status).
import { SetupCancelled } from "./wire-setup.mjs";

export const INTERRUPTED = "Setup was interrupted.";
export const CANCELLED = "Setup was cancelled.";

export function createSetupFlow({ state, setups, launcher, onDone = () => {}, pollMs = 1000 }) {
    let local = null;

    async function install(target) {
        if (local) return;
        // Marked at once, so a status read straight after starting already shows the setup.
        const controller = new AbortController();
        local = { stage: "installing", message: "Getting ready", target, controller, next: null, startedAt: Date.now() };
        const run = local;
        if (!(await state.claim(target))) { local = null; return; }
        // Another chat's Cancel or switch reaches the chat doing the work through the shared state.
        const watch = setInterval(async () => {
            const shared = await state.read().catch(() => null);
            if (shared?.cancel && !controller.signal.aborted) { run.next = shared.cancel.to ?? null; controller.abort(); }
        }, pollMs);
        watch.unref?.();
        const report = message => { run.message = message; void state.report(message).catch(() => {}); };
        try {
            await (setups[target] ?? setups.windows)({ report, signal: controller.signal });
            clearInterval(watch);
            local = null;
            await state.finish();
            onDone();
            await launcher.ensure();
        } catch (error) {
            clearInterval(watch);
            local = null;
            if (controller.signal.aborted || error instanceof SetupCancelled) {
                await state.stop().catch(() => {});
                if (run.next) await install(run.next);
                return;
            }
            await state.fail(error.message).catch(() => {});
        }
    }

    async function cancel(to = null) {
        if (local) { local.next = to; local.controller.abort(); return; }
        const shared = await state.read();
        if (shared?.stage === "installing") await state.requestCancel(to);
        else if (to) { await state.clear(); void install(to); }
    }

    return {
        install(target) { void install(target); },
        // First use: start where WIRE usually runs, or continue an interrupted setup where it was.
        async autoStart(target) {
            if (local) return "installing";
            const shared = await state.read();
            if (shared?.stage === "installing") return "installing";
            if (shared?.stage === "failed" || shared?.stage === "cancelled") return shared.stage;
            void install(shared?.stage === "interrupted" ? shared.target ?? target : target);
            return "installing";
        },
        cancel: () => cancel(null),
        // Set up somewhere else instead: the current setup stops cleanly first.
        switchTo: target => cancel(target),
        // Try again repeats what failed: the setup if setup stopped, otherwise one new start of WIRE.
        async retry() {
            if (local) return;
            const shared = await state.read();
            if (shared?.stage === "failed") { await state.clear(); void install(shared.target ?? "windows"); return; }
            void launcher.ensure();
        },
        async status() {
            if (local) return { stage: "installing", message: local.message, target: local.target, startedAt: local.startedAt };
            const shared = await state.read();
            if (!shared) return null;
            if (shared.stage === "installing") return { stage: "installing", message: shared.message, target: shared.target, startedAt: shared.startedAt };
            if (shared.stage === "failed") return { stage: "failed", reason: "setup", message: shared.message, target: shared.target };
            if (shared.stage === "interrupted") return { stage: "missing", reason: "interrupted", message: INTERRUPTED, target: shared.target };
            if (shared.stage === "cancelled") return { stage: "missing", reason: "cancelled", message: CANCELLED };
            return null;
        },
        busy: () => Boolean(local),
    };
}

// What a WIRE tool says or does when WIRE isn't on this computer. Asking the WIRE agent is first use, like opening WIRE:
// in the app, setup starts and the WIRE canvas shows it (with the WSL choice); in the CLI, which has no canvas, the user
// picks where WIRE runs from cliChoices and the tool waits for setup, then answers. Returns once WIRE is set up and started.
// Each message is written to the user, so a copy passed on as it is still reads right.
export const TOOL_SETUP = {
    started: "WIRE is being set up on this computer; the first setup takes a few minutes. You can follow it in the WIRE panel beside the chat, "
        + "where you can also choose WSL instead. Ask again once WIRE shows there.",
    cancelled: "WIRE setup was cancelled. To set it up, open WIRE from the Canvas picker.",
    failed: reason => `WIRE couldn't be set up. ${reason} Open WIRE from the Canvas picker and choose Try again.`,
    notNow: "WIRE isn't set up on this computer yet; you didn't choose to set it up now. Ask again whenever you want to.",
    cliFailed: reason => `WIRE couldn't be set up. ${reason} Ask again to try once more.`,
};

export async function setupFromTool({ flow, inApp, ask = null, log = () => {}, defaultTarget = "windows", notSetUp, pollMs = 1000, waitMs = 30 * 60000, askTimeoutMs = 60000,
    settleMs = 15000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now }) {
    if (inApp) {
        const started = await flow.autoStart(defaultTarget);
        if (started === "cancelled") throw new Error(TOOL_SETUP.cancelled);
        if (started === "failed") throw new Error(TOOL_SETUP.failed((await flow.status())?.message ?? ""));
        // Setup checks this computer first and can refuse at once (an existing WIRE owns the data folder): that refusal is
        // what the user hears, never "WIRE is being set up".
        for (const end = now() + settleMs; now() < end; await sleep(Math.min(pollMs, 500))) {
            const status = await flow.status();
            if (status?.stage === "failed") throw new Error(TOOL_SETUP.failed(status.message ?? ""));
            if (status?.stage !== "installing" || !/^(Getting ready|Checking this computer)/.test(status.message ?? "")) break;
        }
        throw new Error(TOOL_SETUP.started);
    }
    if ((await flow.status())?.stage !== "installing") {
        if (!ask) throw new Error(notSetUp);
        // An unattended run (copilot -p) can show the question with nobody to answer it: no answer in time is "Not now".
        let timer;
        const target = await Promise.race([ask(), new Promise(resolve => { timer = setTimeout(() => resolve(null), askTimeoutMs); timer.unref?.(); })])
            .finally(() => clearTimeout(timer));
        if (!target) throw new Error(TOOL_SETUP.notNow);
        flow.install(target);
    }
    let said = null;
    for (const started = now(); now() - started < waitMs; await sleep(pollMs)) {
        const status = await flow.status();
        if (!status) return;
        if (status.stage === "failed") throw new Error(TOOL_SETUP.cliFailed(status.message));
        if (status.stage === "missing") throw new Error(TOOL_SETUP.notNow);
        if (status.message && status.message !== said) { said = status.message; log(status.message); }
    }
    throw new Error(TOOL_SETUP.cliFailed("Setup is still running."));
}
