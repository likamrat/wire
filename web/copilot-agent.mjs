import { createToastTimer } from "./toast.mjs";

// "Add the WIRE agent to GitHub Copilot": one offer shown in four places that share a single Add.
// - A notice at the lower right, in the same stack as the update notice.
// - A line at the top of Analyze.
// - Step 2 of the welcome a new instance shows.
// - A row in Settings > General, which also says where the agent was added.
// Add changes in place to Adding, then Added. Closing the notice or the Analyze line hides both until WIRE
// is reloaded; closing the welcome is final (its own preference). Once the agent is added, only Settings shows it.
// Presentation only: whether the agent is added, and adding it, belong to the WIRE runtime.
export const copilotAgentStyles = `
.copilot-agent-add {display:inline-flex;align-items:center;justify-content:center;gap:var(--space-sm);white-space:nowrap}
.copilot-agent-add .wire-icon {flex:none;width:16px;height:16px}
.copilot-agent-add[data-state=added]:disabled {color:var(--success);border-color:var(--success);background:transparent;opacity:1;cursor:default}
.copilot-agent-add[data-state=adding]:disabled {color:var(--ink);opacity:1;cursor:progress}
.copilot-agent-add[aria-busy=true] .update-spinner {animation:wire-update-spin .9s linear infinite}
.wire-toast.copilot-agent-notice>.wire-icon {color:var(--accent)}
.wire-toast.copilot-agent-notice[data-tone=added]>.wire-icon {color:var(--success)}
.wire-toast.copilot-agent-notice:is([data-tone=failed],[data-tone=partial])>.wire-icon {color:var(--warning)}
.copilot-agent-notice .ux-code-block {margin:var(--space-sm) 0 0}
.copilot-agent-notice .ux-code-block pre {font-size:.75rem;white-space:pre-wrap;overflow-wrap:anywhere}
.copilot-agent-hint {position:relative;overflow:hidden;display:flex;align-items:center;gap:var(--space-md);min-height:52px;margin:0 0 var(--space-md);
 padding:6px var(--space-xs) 6px 14px;border:1px solid color-mix(in srgb,var(--accent) 28%,transparent);border-radius:var(--radius);
 background:linear-gradient(90deg,color-mix(in srgb,var(--accent) 14%,var(--paper)) 0%,var(--paper) 70%);color:var(--ink);box-shadow:var(--toast-shadow,none);
 animation:copilot-agent-rise 280ms cubic-bezier(.2,0,0,1) both}
.copilot-agent-hint[hidden] {display:none}
.copilot-agent-hint::after {content:"";position:absolute;inset:0;pointer-events:none;
 background:linear-gradient(100deg,transparent 35%,color-mix(in srgb,var(--paper) 70%,transparent) 50%,transparent 65%);
 transform:translateX(-100%);animation:copilot-agent-sheen 1.4s 400ms ease-out 1 both}
.copilot-agent-hint>img {flex:none;width:28px;height:28px}
.copilot-agent-hint-text {flex:1;min-width:0;margin:0;font-weight:var(--weight-strong)}
.copilot-agent-hint-text span {font-weight:var(--weight-regular);color:var(--muted)}
.copilot-agent-hint>.copilot-agent-add {flex:none}
.copilot-agent-hint>.wire-toast-close {flex:none;display:grid;place-items:center;inline-size:40px;min-block-size:40px;padding:0;color:var(--muted)}
.copilot-agent-hint>.wire-toast-close .wire-icon {width:20px;height:20px}
@keyframes copilot-agent-rise {from {opacity:0;transform:translateY(8px)}}
@keyframes copilot-agent-sheen {to {transform:translateX(100%)}}
#copilotAgentRow {grid-template-columns:minmax(0,1fr) auto;align-items:center}
#copilotAgentRow>.copilot-agent-add {justify-self:end}
#copilotAgentRow .copilot-agent-problem {color:var(--warning)}
#copilotAgentRow .ux-code-block {margin-top:var(--space-sm)}
@media(prefers-reduced-motion:reduce) {
 .copilot-agent-hint {animation:none}
 .copilot-agent-hint::after {display:none}
 .copilot-agent-add[aria-busy=true] .update-spinner {animation:none}
}
@media(max-width:40rem) {.copilot-agent-hint {flex-wrap:wrap} .copilot-agent-hint-text {flex-basis:calc(100% - 80px)}}
`;

export function mountCopilotAgent({ api, ux, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    const $ = id => document.getElementById(id);
    // The installed WIRE marks its pages when it can check and add the agent; otherwise nothing is offered or asked.
    if (!document.body.hasAttribute("data-copilot-agent")) return null;
    const OFFER = "Add the WIRE agent to GitHub Copilot to ask it about your Work IQ activity.";
    const ADDED = "WIRE agent added to GitHub Copilot.";
    const USE = "Open a new chat in GitHub Copilot and choose WIRE.";
    const COMMANDS = "copilot plugin marketplace add likamrat/wire\ncopilot plugin install wire@wire\ncopilot plugin enable wire@wire";
    // phase: idle, or the Add started from this page: adding, added or failed.
    let status = null, phase = "idle", failure = null, dismissed = false, notice = null, polling = false, retired = false;
    let successTimer;

    const offered = () => status?.available === true && status.added === false;
    const missing = () => (status?.places ?? []).filter(place => !place.added);
    const where = places => places.map(place => place.label).join(" and ");
    // After an Add from this page that worked here but not in every place (say, a WSL distribution): the places it missed.
    function partly() {
        if (phase !== "added" || !status?.added) return [];
        const left = new Set(missing().map(place => place.id));
        return (status.result?.outcomes ?? []).filter(row => row.outcome === "failed" && left.has(row.id));
    }
    // What every Add button shows now.
    function buttonState({ everywhere = false } = {}) {
        if (phase === "adding" || status?.adding) return "adding";
        if (everywhere ? status?.available && !missing().length : status?.added) return "added";
        return "offer";
    }
    // The notice and the Analyze line: after a partly working Add, their button retries the places it missed.
    const offerState = () => buttonState({ everywhere: partly().length > 0 });
    function paint(button, state) {
        button.dataset.state = state;
        button.disabled = state !== "offer";
        button.setAttribute("aria-busy", String(state === "adding"));
        if (state === "adding") {
            const spinner = document.createElement("span");
            spinner.className = "update-spinner"; spinner.setAttribute("aria-hidden", "true");
            button.replaceChildren(spinner, "Adding");
        } else if (state === "added") button.replaceChildren("Added", ux.icon("select-check"));
        else if (partly().length) button.replaceChildren(`Try again in ${where(partly())}`);
        else button.replaceChildren(phase === "failed" || failure?.length ? "Try again" : "Add");
    }
    function addButton(primary) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = (primary ? "primary " : "") + "copilot-agent-add";
        button.addEventListener("click", () => void add());
        return button;
    }
    function close(label, onClose) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "quiet icon-only wire-toast-close";
        button.setAttribute("aria-label", label);
        button.append(ux.icon("close"));
        button.addEventListener("click", onClose);
        return button;
    }
    function dismiss() { dismissed = true; render(); }
    function commandsBlock() {
        return ux.codeBlock(COMMANDS, { label: "Run in a terminal", copyLabel: "Copy commands", tooltip: "Copy commands" });
    }
    const failedReason = () => failure?.join(" ") || "WIRE couldn't add the agent.";
    function sentence() {
        if (phase === "failed") return ["WIRE couldn't add the agent to GitHub Copilot.", failedReason()];
        const left = partly();
        if (left.length) {
            const added = (status.places ?? []).filter(place => place.added);
            return [`Added on ${where(added)}. Not added in ${left.map(row => `${row.label}: ${row.short ?? "WIRE couldn't add it there"}`).join("; ")}.`, ""];
        }
        if (buttonState() === "added") return [ADDED, USE];
        return [OFFER, ""];
    }

    function renderNotice() {
        const welcome = document.querySelector("#firstConnectionWelcome[open]");
        const disconnected = $("workspace")?.dataset.firstConnection === "disconnected";
        const show = !dismissed && (offered() || phase !== "idle") && (phase !== "idle" || !welcome && !disconnected);
        if (!show) {
            if (notice) { const leaving = notice; notice = null; leaving.setAttribute("inert", ""); setTimeout(() => leaving.remove(), 320); }
            return;
        }
        const tone = phase === "failed" ? "failed" : partly().length ? "partial" : buttonState() === "added" ? "added" : "offer";
        if (notice?.dataset.tone === tone && notice.dataset.phase === phase) { paint(notice.querySelector(".copilot-agent-add"), offerState()); return; }
        const fresh = !notice;
        notice ??= document.createElement("aside");
        notice.className = "wire-toast copilot-agent-notice";
        notice.dataset.tone = tone; notice.dataset.phase = phase; notice.dataset.layout = "stacked";
        notice.setAttribute("aria-label", "WIRE agent for GitHub Copilot");
        const [title, line] = sentence();
        const copy = document.createElement("div");
        copy.className = "wire-toast-copy"; copy.setAttribute("role", "status");
        const strong = document.createElement("strong"); strong.textContent = title;
        copy.append(strong);
        if (line) { const p = document.createElement("p"); p.textContent = line; copy.append(p); }
        const actions = document.createElement("div");
        actions.className = "wire-toast-actions";
        const button = addButton(true);
        paint(button, offerState());
        if (phase === "failed") {
            const help = document.createElement("p");
            help.textContent = "Run these in a terminal, or ask your coding agent to add the WIRE agent (wire@wire) to GitHub Copilot.";
            copy.append(help, commandsBlock());
        }
        actions.append(button);
        notice.replaceChildren(ux.icon(tone === "failed" || tone === "partial" ? "warning" : tone === "added" ? "result-success" : "copilot-agent"),
            copy, actions, close("Dismiss", dismiss));
        if (fresh) $("wireToasts")?.append(notice);
    }

    function renderHint() {
        const hint = $("copilotAgentHint");
        if (!hint) return;
        const show = !dismissed && (offered() || phase !== "idle");
        hint.hidden = !show;
        if (!show) { hint.replaceChildren(); return; }
        const state = offerState(), [title, line] = sentence();
        const key = `${phase}:${state}`;
        if (hint.dataset.rendered === key) return;
        hint.dataset.rendered = key;
        const logo = document.createElement("img");
        logo.src = "/favicon.svg"; logo.alt = ""; logo.width = 28; logo.height = 28;
        const text = document.createElement("p");
        text.className = "copilot-agent-hint-text";
        text.append(title);
        if (line) { const span = document.createElement("span"); span.textContent = " " + line; text.append(span); }
        const button = addButton(false);
        paint(button, state);
        hint.replaceChildren(logo, text, button, close("Not now", dismiss));
    }

    function renderWelcome() {
        const step = $("welcomeAgentStep"), slot = $("welcomeAgentAction");
        if (!step || !slot) return;
        step.hidden = status?.available !== true;
        if (step.hidden) return;
        const state = offerState(), mark = step.querySelector(".first-connection-step-mark");
        const text = step.querySelector(".first-connection-step-text"), partial = partly().length > 0;
        // After a partly working Add the row says what the notice says, with a warning mark, and retries the rest.
        text.textContent = partial ? sentence()[0] : "Add the WIRE agent to GitHub Copilot";
        mark.dataset.tone = partial ? "partial" : "";
        if (state === "added") {
            mark.replaceChildren(ux.icon("result-success"));
            const done = document.createElement("span");
            done.className = "first-connection-step-done"; done.textContent = "Added";
            slot.replaceChildren(done);
            return;
        }
        if (partial) mark.replaceChildren(ux.icon("warning"));
        else mark.textContent = "2";
        let button = slot.querySelector(".copilot-agent-add");
        if (!button) { button = addButton(false); slot.replaceChildren(button); }
        paint(button, state);
    }

    function renderSettings() {
        const row = $("copilotAgentRow");
        if (!row) return;
        row.hidden = status?.available !== true;
        if (row.hidden) return;
        const state = buttonState({ everywhere: true }), places = status.places ?? [], line = $("copilotAgentLine");
        const added = places.filter(place => place.added), left = missing();
        const parts = [];
        if (phase === "failed" || failure?.length && left.length) parts.push(failedReason());
        else if (!added.length) parts.push("Add it to GitHub Copilot to ask about your Work IQ activity.");
        else if (left.length) parts.push(`Added on ${where(added)}. Not added in ${where(left)} yet.`);
        else parts.push((places.length > 1 ? `On ${where(places)}. ` : "") + USE);
        line.textContent = parts.join(" ");
        const problem = phase === "failed" || Boolean(failure?.length && left.length), block = row.querySelector(".ux-code-block");
        line.classList.toggle("copilot-agent-problem", problem);
        if (!problem) block?.remove();
        else if (!block) line.after(commandsBlock());
        let button = row.querySelector(".copilot-agent-add");
        if (!button) { button = addButton(false); row.append(button); }
        paint(button, state);
    }

    function render() {
        if (retired) return;
        renderNotice(); renderHint(); renderWelcome(); renderSettings();
        // status.added covers this computer only. Keep the notice if another place still needs attention.
        if (notice && phase === "added" && status?.added && !status.result?.failed?.length && buttonState({ everywhere: true }) === "added") {
            successTimer ??= createToastTimer(notice, { ms: 8000, onExpire: dismiss });
        } else {
            successTimer?.stop();
            successTimer = null;
        }
    }

    async function read() {
        const value = await api("/api/copilot-agent/status", {});
        if (retired || !value || typeof value !== "object") return null;
        status = value;
        render();
        return value;
    }
    async function settle() {
        if (polling) return;
        polling = true;
        try {
            for (let tries = 0; tries < 300; tries++) {
                await wait(1000);
                let value;
                try { value = await read(); } catch { continue; }
                if (!value || value.adding) continue;
                const failed = Array.isArray(value.result?.failed) ? value.result.failed : [];
                failure = failed.length ? failed : null;
                phase = value.added ? "added" : "failed";
                if (phase === "failed" && !failure) failure = ["Copilot finished, but the WIRE agent still isn't on."];
                render();
                return;
            }
            phase = "failed"; failure = ["WIRE stopped waiting for GitHub Copilot to finish. Check Settings in a minute."];
            render();
        } finally { polling = false; }
    }
    async function add() {
        if (phase === "adding" || status?.adding) return;
        dismissed = false; phase = "adding"; failure = null;
        render();
        try { await api("/api/copilot-agent/add", {}); }
        catch (error) {
            phase = "failed"; failure = [error?.message || "WIRE couldn't start adding the agent."];
            render();
            return;
        }
        await settle();
    }

    // Read once access is ready, and again when the tab comes back, in case the agent was added elsewhere.
    (async () => {
        for (let tries = 0; tries < 40 && !retired; tries++) {
            try { if (await read()) { if (status.adding) { phase = "adding"; render(); void settle(); } return; } } catch {}
            await wait(1500);
        }
    })();
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && phase !== "adding" && !polling) read().catch(() => {});
    });
    // The notice waits while the welcome is open or history isn't connected yet.
    const watch = new MutationObserver(() => renderNotice());
    for (const node of [$("firstConnectionWelcome"), $("workspace")].filter(Boolean))
        watch.observe(node, { attributes: true, attributeFilter: ["open", "data-first-connection"] });
    return {
        snapshot: () => ({ status, phase, failure, dismissed }),
        withdrawAccess() { retired = true; watch.disconnect(); successTimer?.stop(); notice?.remove(); notice = null; },
    };
}
