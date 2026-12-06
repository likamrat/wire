export function createDeletionFlow() {
    let version = 0, state = { phase: "editing", scope: { scope: "range" }, preview: null };
    const locked = () => ["pending", "uncertain"].includes(state.phase);
    return {
        token: () => version,
        snapshot: () => structuredClone(state),
        edit(scope) {
            if (locked()) return null;
            version++;
            state = { phase: "editing", scope: structuredClone(scope), preview: null };
            return version;
        },
        accept(token, preview) {
            if (token !== version || locked()) return false;
            state = { ...state, phase: "preview", preview };
            return true;
        },
        begin() {
            if (state.phase !== "preview" || !state.preview?.counts.records && !state.preview?.counts.localCopies) return null;
            state = { ...state, phase: "pending", operationId: state.preview.operationId };
            return state.operationId;
        },
        uncertain(message) { state = { ...state, phase: "uncertain", message }; },
        recover(operationId) { version++; state = { phase: "uncertain", operationId }; },
        withdrawAccess() {
            version++;
            state = { phase: locked() ? "uncertain" : state.phase === "complete" ? "complete" : "editing",
                ...(state.operationId ? { operationId: state.operationId } : {}) };
        },
        result(result) {
            if (result.operationId !== state.operationId) throw new Error("Deletion receipt does not match the confirmed operation.");
            state = { ...state, phase: ["pending", "in-progress"].includes(result.phase) ? "uncertain" : result.phase, result };
        },
    };
}

export function mountDeletion({ api, flow, createCalendar, time, timeContext, ux, onCommitted, sources = () => [] }) {
    if (typeof api !== "function" || typeof api.publicationToken !== "function" || typeof api.isCurrent !== "function") {
        throw new TypeError("An access-aware API with publicationToken() and isCurrent() is required.");
    }
    const $ = id => document.getElementById(id);
    const dialog = $("deleteDialog"), form = $("deleteScopeForm");
    let trigger, previewBusy = false, readBusy = false;
    let accessAvailable = true, accessEpoch = 0, suppressedCloses = 0;
    const publication = () => ({ epoch: accessEpoch, token: api.publicationToken() });
    const current = access => accessAvailable && access?.epoch === accessEpoch && access.token != null
        && api.isCurrent(access.token) === true;
    const calendar = createCalendar({root:$("deleteDateFields"),id:"deleteCalendar",time,ux,context:timeContext,
        current:()=>current(publication()),existingFields:{from:$("deleteFrom"),to:$("deleteTo")},inputIds:{from:"deleteFrom",to:"deleteTo"},
        onEdit:()=>{ edited(); update(); }});
    const key = "workiq-evidence.deletion-operation";
    const numbers = new Intl.NumberFormat();
    // Every count in this panel: grouped digits and the noun that agrees with it.
    const counted = (count, one, many = one + "s") => `${numbers.format(count)} ${count === 1 ? one : many}`;
    const records = count => counted(count, "record");
    const setStatus = (message, error = false) => {
        $("deleteStatus").textContent = message;
        $("deleteStatus").classList.toggle("error", error);
        $("deleteStatus").setAttribute("role", error ? "alert" : "status");
    };
    // Sources with collected activity; the choice appears only when there is more than one.
    const sourceBoxes = () => [...$("deleteSourceChoices").querySelectorAll("input[type=checkbox]")];
    const chosenSources = () => $("deleteSources").hidden ? null : sourceBoxes().filter(box => box.checked).map(box => box.value);
    function paintSources() {
        const list = sources();
        $("deleteSources").hidden = list.length < 2;
        $("deleteSourceChoices").replaceChildren(...list.map(source => {
            const label = document.createElement("label"), box = document.createElement("input");
            label.className = "delete-choice"; box.type = "checkbox"; box.value = source.id; box.checked = true;
            box.addEventListener("input", () => { syncAllSources(); edited(); update(); });
            label.append(box, document.createTextNode(source.label));
            return label;
        }));
        syncAllSources();
    }
    function syncAllSources() {
        const boxes = sourceBoxes(), checked = boxes.filter(box => box.checked).length;
        $("deleteSourcesAll").checked = checked === boxes.length;
        $("deleteSourcesAll").indeterminate = checked > 0 && checked < boxes.length;
    }
    function sourceLabel(origins) {
        const labels = new Map(sources().map(source => [source.id, source.label]));
        return origins.map(id => labels.get(id) ?? "Source unavailable").join(", ");
    }
    function scope() {
        const origins = chosenSources();
        const value = { scope: $("deleteAll").checked ? "all" : "range", timeContext: timeContext(),
            ...(origins && origins.length < sourceBoxes().length ? { origins } : {}) };
        return value.scope === "all" ? value : { ...value, from: $("deleteFrom").value, to: $("deleteTo").value };
    }
    function edited() {
        if (!current(publication())) return;
        const previous = flow.snapshot();
        if (flow.edit(scope()) === null) return;
        cancelPreview(previous);
        $("deleteDateFields").hidden = $("deleteAll").checked;
        $("deleteFrom").disabled = $("deleteTo").disabled = $("deleteAll").checked;
        $("deleteConfirmation").hidden = true;
        $("deleteConfirm").disabled = true;
        $("deleteScopeForm").hidden = false;
        $("deleteChangeScope").hidden = true;
        $("deleteCancel").textContent = "Cancel";
        dialog.querySelector(".decision-body").scrollTop = 0;
        setStatus("");
    }
    function cancelPreview(previous) {
        const access = publication();
        if (!current(access) || previous.phase !== "preview") return;
        api("/api/deletion/cancel", { operationId: previous.preview.operationId }).catch(() => {
            if (!current(access)) return;
            setStatus("The previous preview could not be cancelled on the runtime. It cannot be used here and will expire; no deletion was requested.", true);
        });
    }
    function update() {
        if (!current(publication())) return;
        const state = flow.snapshot(), pending = state.phase === "pending", uncertain = state.phase === "uncertain";
        const hasTargets = Boolean(state.preview?.counts.records || state.preview?.counts.localCopies);
        const phase = pending ? "pending" : uncertain ? readBusy ? "checking" : "unknown"
            : state.phase === "complete" ? "complete" : previewBusy ? "loading"
                : state.phase === "preview" && hasTargets ? "confirm" : $("deleteStatus").classList.contains("error") ? "error" : "editing";
        if (dialog.dataset.decisionPhase !== phase) {
            const role = phase === "complete" ? "check" : ["pending", "checking", "loading"].includes(phase) ? "pending" : "warning";
            const icon = ux.icon(role);
            if (role === "pending") icon.classList.add("pending-indicator");
            $("deleteWarningIcon").replaceChildren(icon);
            dialog.dataset.decisionPhase = phase;
        }
        $("deleteTitle").textContent = {
            editing: "Review activity deletion", loading: "Reading deletion scope", error: "Deletion review unavailable",
            pending: "Deleting collected activity", unknown: "Deletion result unknown", checking: "Checking deletion result",
            complete: "Collected activity deleted",
            confirm: state.preview?.scope?.scope === "all" ? "Delete all collected activity?" : state.preview?.scope?.scope === "sources"
                ? "Delete activity from these sources?" : "Delete activity in this date range?",
        }[phase];
        $("deleteBoundary").hidden = phase === "complete";
        dialog.setAttribute("aria-describedby", phase === "complete" || uncertain && !state.preview?.scope ? "deleteStatus"
            : ["confirm", "pending", "unknown", "checking"].includes(phase) ? "deleteSummary" : "deleteBoundary");
        form.inert = pending || uncertain;
        if (pending || uncertain) form.hidden = true;
        $("deletePreview").disabled = previewBusy || pending || uncertain || (!$("deleteAll").checked && !calendar.valid())
            || chosenSources()?.length === 0;
        $("deleteConfirm").disabled = pending || uncertain || !state.preview || (!state.preview.counts.records && !state.preview.counts.localCopies);
        $("deleteConfirm").hidden = !["preview", "pending"].includes(state.phase) || !hasTargets;
        $("deleteCancel").disabled = pending;
        $("deleteCancel").textContent = ["unknown", "checking", "complete"].includes(phase) ? "Close" : "Cancel";
        $("deleteCheck").hidden = !uncertain;
        $("deleteCheck").disabled = readBusy;
        $("deleteChangeScope").disabled = pending || uncertain;
        $("deleteChangeScope").hidden = phase !== "confirm";
        ux.pending($("deletePreview"), previewBusy);
        ux.pending($("deleteConfirm"), pending);
        ux.pending($("deleteCheck"), readBusy);
    }
    async function showResult(result, access) {
        if (!current(access)) return;
        flow.result(result);
        if (result.phase === "complete") {
            try { sessionStorage.removeItem(key); } catch { /* The visible operation receipt remains available. */ }
            $("deleteConfirmation").hidden = true;
            form.hidden = true;
            $("deleteChangeScope").hidden = true;
            $("deleteCancel").textContent = "Close";
            $("deleteTitle").textContent = "Collected activity deleted";
            setStatus(`Deleted ${records(result.counts.records)}${result.linkedInsights?.interactions ? " and dependent local data" : ""}. Saved reports and comparisons, source files and collection preferences are unchanged. New activity can still be collected.`);
            update();
            if (dialog.open) $("deleteCancel").focus();
            const applied = await onCommitted();
            if (!current(access)) return;
            if (!applied) setStatus(`Deleted ${records(result.counts.records)}. Analyze couldn't show the change yet: close this panel and choose Retry at the top of the page. Don't delete again. Saved reports are unchanged.`, true);
        } else if (result.phase === "not-started") {
            flow.edit(scope());
            form.hidden = false;
            $("deleteChangeScope").hidden = true;
            $("deleteConfirmation").hidden = true;
            setStatus("No committed deletion was found for this operation. Nothing will be retried. Preview again if you still want to delete.");
            try { sessionStorage.removeItem(key); } catch { /* No mutation can be replayed from storage. */ }
        } else if (result.phase === "in-progress") {
            setStatus("The confirmed deletion is still in progress. Check the result again; no additional deletion will be sent.");
        } else {
            setStatus("Deletion cleanup is incomplete. Activity and exports are blocked until the runtime completes the sealed cleanup. Restart the runtime, then check this result. Do not start another deletion.", true);
        }
        update();
    }
    async function check() {
        const access = publication();
        if (!current(access) || readBusy || flow.snapshot().phase !== "uncertain") return;
        readBusy = true; update();
        try { await showResult(await api("/api/deletion/status", { operationId: flow.snapshot().operationId }), access); }
        catch (error) { if (current(access)) setStatus(`${error.message} Check the saved result; no deletion was repeated.`, true); }
        finally { if (current(access)) { readBusy = false; update(); } }
    }
    async function preview(event) {
        event.preventDefault();
        const access = publication();
        if (!current(access) || previewBusy || ["pending", "uncertain"].includes(flow.snapshot().phase)) return;
        if (!$("deleteAll").checked && !calendar.valid()) { setStatus("Choose valid dates through today before previewing.",true); return; }
        edited();
        const token = flow.token();
        previewBusy = true; update();
        setStatus("Reading the exact local records and supporting copies. Nothing is being deleted.");
        try {
            const result = await api("/api/deletion/preview", scope());
            if (!current(access) || !flow.accept(token, result)) return;
            const c = result.counts;
            const context = result.scope.timeContext, zone = time.displayLabel(context), { from, to } = result.scope;
            const span = result.scope.scope !== "range" ? "" : from === to ? time.formatDate(from, context, true)
                : `${time.formatDate(from, context, from.slice(0, 4) !== to.slice(0, 4))} through ${time.formatDate(to, context, true)}, inclusive`;
            const dates = span ? `${span} (${zone})` : "";
            const scopeLabel = result.scope.scope === "all" ? "All collected activity"
                : result.scope.origins ? `${sourceLabel(result.scope.origins)}${dates ? ", " + dates : ", all dates"}` : dates;
            $("deleteSummary").textContent = `${scopeLabel}: ${records(c.records)} across ${counted(c.requestGroups, "current request group")}.`;
            // Deletion details keep the exact zone ID beside its name, as Settings > Regional lists it.
            $("deleteZone").textContent = `Time zone: ${zone === context.timeZone ? zone : `${zone} (${context.timeZone})`}. Dates use each record's start time, not completion. Calls without a start use their recorded group capture time; Graph sites never borrow it. ${result.scope.bounds ? `UTC bounds: ${result.scope.bounds.from} up to (not including) ${result.scope.bounds.to}.` : "Includes unknown-time records and retained recovery copies."}`;
            const units = [[c.toolCalls - (c.anonymousToolCalls ?? 0), "tool call"],
                [c.graphRecords - (c.anonymousGraphRecords ?? 0), "Graph record"],
                [c.diagnostics - (c.anonymousDiagnostics ?? 0), "HTTP diagnostic"], [c.other, "other record"],
                [c.anonymousRecords ?? 0, "local record without a source identifier", "local records without a source identifier"]]
                .filter(([count]) => count).map(([count, one, many]) => counted(count, one, many)).join("; ");
            $("deleteBreakdown").textContent = (units ? units + "." : "Only supporting local copies remain.")
                + `${c.anonymousRecords ? " Unidentified local copies are matched by their retained start/request fingerprint, not verified distinct invocations. Ambiguous repeated occurrences cannot be deleted by this flow." : ""}`
                + `${c.partialGroups ? ` ${counted(c.partialGroups, "request group keeps its", "request groups keep their")} out-of-range records.` : ""}`
                + `${c.retainedOnly ? ` ${counted(c.retainedOnly, "record exists", "records exist")} only in retained local copies.` : ""}`
                + `${c.undatedPreserved ? ` ${counted(c.undatedPreserved, "unknown-time record is", "unknown-time records are")} preserved.` : ""}`;
            $("deleteCopies").textContent = `${counted(c.localCopies, "supporting local file")} will be cleaned. ${counted(c.savedReports, "saved report stays", "saved reports stay")} available and retain${c.savedReports === 1 ? "s its" : " their"} previous copies.`;
            if (c.savedComparisons) $("deleteCopies").textContent += ` ${counted(c.savedComparisons, "saved comparison also keeps its", "saved comparisons also keep their")} frozen copies.`;
            const linked = result.linkedInsights;
            if (linked?.interactions && (!$("deleteLinkedInsights") || !$("deleteLinkedDetails"))) throw new Error("Linked insight effects cannot be shown. Reload this panel before confirming.");
            if ($("deleteLinkedInsights")) {
                $("deleteLinkedInsights").hidden = !linked?.interactions;
                $("deleteLinkedInsights").textContent = linked?.interactions
                    ? `Dependent local data for ${counted(linked.interactions, "interaction")} will be cleared or recomputed.` : "";
            }
            if ($("deleteLinkedDetails")) {
                $("deleteLinkedDetails").hidden = !linked?.interactions;
                $("deleteLinkedDetails").textContent = linked?.interactions
                    ? `Linked cleanup: ${counted(linked.capturedItems, "captured item")} and ${counted(linked.feedbackRevisions, "historical annotation revision")}. These are not additional source records.` : "";
            }
            $("deleteConfirm").textContent = c.records ? `Delete ${records(c.records)}` : "Delete supporting copies";
            $("deleteConfirmation").hidden = !c.records && !c.localCopies;
            if (!c.records && !c.localCopies) setStatus("No collected records match this scope. Nothing to delete.");
            else {
                form.hidden = true;
                $("deleteChangeScope").hidden = false;
                $("deleteTitle").textContent = result.scope.scope === "all" ? "Delete all collected activity?"
                    : result.scope.scope === "sources" ? "Delete activity from these sources?" : "Delete activity in this date range?";
                setStatus("");
                dialog.querySelector(".decision-body").scrollTop = 0;
                $("deleteCancel").focus();
            }
        } catch (error) {
            if (current(access) && token === flow.token()) {
                edited();
                setStatus(`Preview failed. Nothing deleted. ${error.message}`, true);
            }
        }
        finally { if (current(access)) { previewBusy = false; update(); } }
    }
    async function confirm() {
        const access = publication();
        if (!current(access)) return;
        const operationId = flow.begin();
        if (!operationId) return;
        try { sessionStorage.setItem(key, operationId); }
        catch {
            flow.uncertain("Operation receipt could not be stored.");
            await showResult({ operationId, phase: "not-started" }, access);
            if (!current(access)) return;
            setStatus("This browser cannot save the recovery receipt. Nothing deleted. Allow session storage before retrying.", true);
            return;
        }
        update();
        setStatus("Deleting the confirmed records and cleaning local copies. Keep this panel open.");
        $("deleteStatus").focus();
        try { await showResult(await api("/api/deletion/confirm", { operationId, confirmed: true }), access); }
        catch (error) {
            if (!current(access)) return;
            flow.uncertain(error.message);
            setStatus(`${error.message} Use Check deletion result to read this operation's receipt. No deletion will be repeated.`, true);
        } finally { if (current(access)) update(); }
    }
    function open() {
        if (!current(publication())) return;
        trigger = document.activeElement;
        if (!["pending", "uncertain"].includes(flow.snapshot().phase)) {
            $("deleteRange").checked = true;
            calendar.reset({});
            paintSources();
            edited();
            let receipt;
            try { receipt = sessionStorage.getItem(key); }
            catch { setStatus("Session storage is unavailable. Confirmation will be blocked unless a recovery receipt can be saved.", true); }
            if (receipt && /^[a-f0-9-]{36}$/.test(receipt)) {
                flow.recover(receipt);
                setStatus("A prior deletion needs checking. Read its saved result before starting another deletion.", true);
            }
            if (flow.snapshot().phase === "uncertain") setStatus("A prior deletion needs checking. Read its saved result before starting another deletion.", true);
        }
        update();
        if (!dialog.open) dialog.showModal();
        $("deleteCancel").focus();
    }
    form.addEventListener("submit", preview);
    for (const id of ["deleteAll", "deleteRange"]) $(id).addEventListener("input", () => { edited(); update(); });
    $("deleteSourcesAll").addEventListener("input", () => {
        for (const box of sourceBoxes()) box.checked = $("deleteSourcesAll").checked;
        syncAllSources(); edited(); update();
    });
    $("deleteConfirm").addEventListener("click", confirm);
    $("deleteCheck").addEventListener("click", check);
    $("deleteChangeScope").addEventListener("click", () => { if (!current(publication())) return; edited(); update(); $("deleteRange").focus(); });
    $("deleteCancel").addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => { if (flow.snapshot().phase === "pending") event.preventDefault(); });
    dialog.addEventListener("keydown", event => {
        if (!current(publication()) || event.key !== "Tab") return;
        const controls = [...dialog.querySelectorAll("button,input,a[href],summary")].filter(node => !node.disabled && !node.closest("[inert]") && node.checkVisibility());
        if (!controls.length) { event.preventDefault(); $("deleteStatus").focus(); return; }
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
            event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !controls.includes(document.activeElement))) {
            event.preventDefault(); first.focus();
        }
    });
    dialog.addEventListener("close", () => {
        if (suppressedCloses) { suppressedCloses--; return; }
        if (!current(publication())) return;
        const previous = flow.snapshot();
        if (!["pending", "uncertain"].includes(previous.phase)) { flow.edit(scope()); cancelPreview(previous); }
        if (trigger?.isConnected) ux.restoreFocus(trigger);
    });
    $("deleteActivity").addEventListener("click", open);
    update();
    function withdrawAccess() {
        if (!accessAvailable) return;
        accessAvailable = false; accessEpoch++;
        flow.withdrawAccess(); previewBusy = false; readBusy = false; trigger = null;
        if (dialog.open) { suppressedCloses++; dialog.close(); }
        for (const id of ["deleteTitle", "deleteSummary", "deleteZone", "deleteBreakdown", "deleteCopies", "deleteLinkedInsights", "deleteLinkedDetails", "deleteStatus"]) {
            if ($(id)) $(id).textContent = "";
        }
        calendar.clear();
        $("deleteRange").checked = true; $("deleteAll").checked = false;
        $("deleteConfirm").textContent = "Delete selected activity";
        $("deleteConfirmation").hidden = true; form.hidden = true; form.inert = true;
        delete dialog.dataset.decisionPhase;
        for (const button of dialog.querySelectorAll("button")) button.disabled = true;
    }
    return { open, isOpen: () => dialog.open,
        hasUnfinishedChange: () => previewBusy || readBusy || ["pending", "uncertain"].includes(flow.snapshot().phase) || sessionStorage.getItem(key) !== null,
        withdrawAccess,
        resumeAccess() {
            const access = publication();
            if (access.epoch === accessEpoch && access.token != null && api.isCurrent(access.token) === true) accessAvailable = true;
        },
        invalidate() {
            if (!current(publication())) return;
            if (flow.snapshot().phase === "preview") {
                edited(); update();
                setStatus("The connection or display time zone changed. Preview again before confirming.", true);
            }
        },
    };
}
