// Settings > Privacy & saved data: saving Copilot's one-line description of what each Work IQ call was for. A peer of Recorded
// replies with its own draft and confirmation; it never changes reply saving. Self-contained: the inline renderer
// serializes this function.
export function createToolIntentionSetting({ api, refresh, onSaved }) {
    const receiptKey = "wire-tool-intention-receipt";
    let host = null, model = null, draft = null, phase = "view", message = "", pending = false, events = null;
    function el(doc, tag, text, cls) {
        const node = doc.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    }
    function storedReceipt() {
        try {
            const value = JSON.parse(sessionStorage.getItem(receiptKey) ?? "null");
            return value && /^mutation-[a-f0-9]{32}$/.test(value.mutationRef) && /^[a-f0-9]{64}$/.test(value.receiptToken) ? value : null;
        } catch { return null; }
    }
    function clearReceipt() { try { sessionStorage.removeItem(receiptKey); } catch { /* Nothing kept to clear. */ } }
    function hex(bytes) { return [...crypto.getRandomValues(new Uint8Array(bytes))].map(value => value.toString(16).padStart(2, "0")).join(""); }
    async function submit() {
        if (pending || !draft || !model) return;
        const input = { schemaVersion: 1, mutationRef: "mutation-" + hex(16), receiptToken: hex(32), enabled: draft.enabled,
            expectedRevision: model.consent.revision, sourceConfigRef: draft.enabled ? model.source.sourceConfigRef : null, confirmed: true };
        try { sessionStorage.setItem(receiptKey, JSON.stringify({ mutationRef: input.mutationRef, receiptToken: input.receiptToken })); }
        catch { phase = "error"; message = "This browser can't keep the change's receipt. Nothing was sent."; render(); return; }
        pending = true; phase = "pending"; message = ""; render();
        try {
            await api("/api/tool-intentions/consent/set", input);
            clearReceipt();
            draft = null; phase = "view"; message = "";
            onSaved?.(input.enabled ? "WIRE now saves what each Work IQ call was for." : "Call descriptions are off. Saved descriptions were deleted.");
            refresh?.();
        } catch (error) {
            if (error.code === "request_rejected") { clearReceipt(); phase = "error"; message = error.message; }
            else { phase = "unknown"; message = `${error.message} Check the result; don't repeat the change.`; }
        } finally { pending = false; render(); }
    }
    async function check() {
        const receipt = storedReceipt();
        if (pending || !receipt) return;
        pending = true; phase = "checking"; render();
        try {
            const result = await api("/api/tool-intentions/mutation/status", { schemaVersion: 1, ...receipt });
            if (result.phase === "complete") { clearReceipt(); draft = null; phase = "view"; message = ""; onSaved?.("The change was saved."); refresh?.(); }
            else if (result.phase === "not-started") { clearReceipt(); draft = null; phase = "view"; message = "That change wasn't saved. Nothing changed."; }
            else { phase = "unknown"; message = "WIRE is still deleting saved descriptions. Check again in a moment."; }
        } catch (error) { phase = "unknown"; message = `${error.message} Nothing was repeated.`; }
        finally { pending = false; render(); }
    }
    function render() {
        if (!host?.isConnected) return;
        events?.abort();
        events = new AbortController();
        const doc = host.ownerDocument, signal = events.signal;
        if (!model) { host.replaceChildren(el(doc, "p", "Call-description settings are unavailable. Use Refresh.")); return; }
        const enabled = model.consent.state === "enabled", active = model.consent.active;
        const sourceMissing = !model.source.available;
        if (sourceMissing && !enabled) { host.replaceChildren(el(doc, "p", "Connect a supported local Copilot source to save call descriptions.")); return; }
        const busy = pending || ["pending", "checking"].includes(phase), blocked = phase === "unknown" || busy;
        const section = el(doc, "section"), form = el(doc, "form"), option = el(doc, "div", undefined, "settings-choice-row");
        const copy = el(doc, "div", undefined, "settings-row-copy"), heading = el(doc, "h3");
        const input = el(doc, "input"), label = el(doc, "label", "Save what each Work IQ call was for");
        const help = el(doc, "p", "When Copilot records a one-line description of a call, save it on this computer. Off by default. Turning this off deletes the saved descriptions, not the calls.", "settings-reply-help");
        const applied = el(doc, "p", "", "assessment-applied");
        input.id = "intentionSetup-choice"; help.id = "intentionSetup-choice-help"; applied.id = "intentionSetup-state";
        input.type = "checkbox"; input.setAttribute("role", "switch");
        input.setAttribute("aria-describedby", `${help.id} ${applied.id}`);
        label.htmlFor = input.id;
        heading.append(label); copy.append(heading, help);
        const target = el(doc, "label", undefined, "settings-switch"), track = el(doc, "span", undefined, "switch-track");
        track.setAttribute("aria-hidden", "true"); track.append(el(doc, "span", undefined, "switch-thumb"));
        target.append(input, track); option.append(copy, target);
        input.checked = draft ? draft.enabled : active;
        input.disabled = blocked || sourceMissing && !enabled;
        applied.setAttribute("role", "status");
        applied.textContent = phase === "pending" ? draft?.enabled ? "Turning on description saving." : "Turning off and deleting saved descriptions."
            : enabled && !active ? model.consent.inactiveReason === "source-unavailable"
                ? "Not saving: the Copilot source is unavailable."
                : "Not saving: the approved Copilot source changed. Turn this on again to save for the current source."
            : model.consent.state === "revoked" && !draft ? "Off. Saved descriptions were deleted."
            : draft ? "This change is not saved yet." : "";
        applied.hidden = !applied.textContent;
        const details = el(doc, "div", undefined, "assessment-capture-details");
        details.append(el(doc, "p", "From now on, WIRE saves each description with its call and shows it in that call's details and to the WIRE agent. Earlier calls, and calls Copilot didn't describe, have none."),
            el(doc, "p", "It's what Copilot said the call was for, not the call's result or the model's private reasoning. Detected credentials are left out. Descriptions stay on this computer and aren't added to Search, reports or exports."));
        details.hidden = draft?.enabled !== true;
        const renewal = el(doc, "p", "Turning this on for the current source deletes the descriptions saved from the earlier one.");
        renewal.hidden = !(draft?.enabled && enabled && !active);
        const revoke = el(doc, "p", "Turning this off deletes every saved call description, including WIRE's recovery copies. Your activity and saved reports stay.");
        revoke.hidden = draft?.enabled !== false;
        const actions = el(doc, "div", undefined, "assessment-control-actions");
        const confirm = el(doc, "button", phase === "pending" ? "Saving..." : draft?.enabled ? "Turn on description saving" : "Turn off and delete descriptions");
        const cancel = el(doc, "button", "Discard change"), checkButton = el(doc, "button", "Check update result");
        const removePrior = el(doc, "button", "Delete saved descriptions", "danger");
        confirm.type = "submit"; cancel.type = checkButton.type = removePrior.type = "button";
        confirm.hidden = !draft; confirm.disabled = blocked;
        confirm.classList.toggle("danger", draft?.enabled === false);
        cancel.hidden = !draft || blocked;
        checkButton.hidden = !["unknown", "checking"].includes(phase) || !storedReceipt(); checkButton.disabled = busy;
        removePrior.hidden = !(enabled && !active) || Boolean(draft) || blocked;
        actions.append(confirm, cancel, removePrior, checkButton);
        const status = el(doc, "p", message);
        status.setAttribute("role", ["error", "unknown"].includes(phase) ? "alert" : "status");
        status.hidden = !message;
        form.setAttribute("aria-busy", String(busy));
        form.append(option, applied, details, renewal, revoke, actions, status);
        section.append(form);
        const focused = host.contains(doc.activeElement) ? doc.activeElement : null;
        const restore = focused ? focused.id || focused.textContent : null;
        host.replaceChildren(section);
        if (restore) ([input, confirm, cancel, checkButton, removePrior].find(node => !node.hidden && (node.id === restore || node.textContent === restore)) ?? input).focus();
        input.addEventListener("change", () => {
            message = ""; phase = "view";
            draft = input.checked === active ? null : { enabled: input.checked };
            render();
        }, { signal });
        removePrior.addEventListener("click", () => { message = ""; draft = { enabled: false }; render(); }, { signal });
        cancel.addEventListener("click", () => { draft = null; message = ""; phase = "view"; render(); }, { signal });
        checkButton.addEventListener("click", () => void check(), { signal });
        form.addEventListener("submit", event => { event.preventDefault(); void submit(); }, { signal });
    }
    return {
        // Called with the latest read's setting. A newer setting replaces an unsaved draft made against the older one.
        setup(nextHost, value) {
            if (host !== nextHost) { draft = null; message = ""; phase = "view"; }
            if (value && model && value.consent.revision !== model.consent.revision) draft = null;
            host = nextHost; model = value ?? null;
            if (!pending && phase === "view" && storedReceipt()) { phase = "unknown"; message = "An earlier change to this setting has an unconfirmed result."; }
            render();
        },
        hasUnfinishedChange: () => Boolean(draft || pending || phase === "unknown"),
    };
}
