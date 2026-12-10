// The setup a WIRE panel or tool can start, shared by every Copilot chat on this computer (wire-setup-state.mjs).
// status() is what a panel shows while setup is involved, or null when only starting WIRE is (the launcher's status).
export const INTERRUPTED = "Setup was interrupted before it finished. Choose Set up and start WIRE to continue where it stopped.";

export function createSetupFlow({ state, setups, launcher, onDone = () => {} }) {
    let local = null;

    async function install(target) {
        if (local) return;
        if (!(await state.claim(target))) return;
        local = { stage: "installing", message: "Getting ready", target };
        const report = message => { local = { ...local, message }; void state.report(message).catch(() => {}); };
        try {
            await (setups[target] ?? setups.windows)({ report });
            local = null;
            await state.finish();
            onDone();
            await launcher.ensure();
        } catch (error) {
            local = null;
            await state.fail(error.message).catch(() => {});
        }
    }

    return {
        install(target) { void install(target); },
        // Try again repeats what failed: the setup if setup stopped, otherwise one new start of WIRE.
        async retry() {
            if (local) return;
            const shared = await state.read();
            if (shared?.stage === "failed") { await state.clear(); void install(shared.target ?? "windows"); return; }
            void launcher.ensure();
        },
        async status() {
            if (local) return { stage: "installing", message: local.message };
            const shared = await state.read();
            if (!shared) return null;
            if (shared.stage === "installing") return { stage: "installing", message: shared.message };
            if (shared.stage === "failed") return { stage: "failed", reason: "setup", message: `Setup stopped. ${shared.message}` };
            if (shared.stage === "interrupted") return { stage: "missing", message: INTERRUPTED };
            return null;
        },
        busy: () => Boolean(local),
    };
}
