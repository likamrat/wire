// Prepared copies alone permit parent measurement; saved readers keep their opaque sandbox.
export function createPreparedReportFrame(html, frozenFrame, { onError, onReady, doc = document, isCurrent = () => true, contained = false,
    reading, initialSection, isReadingCurrent = isCurrent, onReadingIntent, onReadingRestored } = {}) {
    if (typeof frozenFrame !== "function" || typeof onError !== "function") throw new TypeError("Prepared reports require sanitization and an error handler.");
    const frame = frozenFrame(html, doc), view = doc.defaultView;
    html = null;
    frame.title = "Prepared report";
    frame.setAttribute("sandbox", "allow-same-origin");
    if (contained) frame.classList.add("report-contained-frame", "document-reading-pane");
    else frame.style.height = "1px";
    let active = true, source, cleanup, scheduled = 0, lastWidth = -1, selfResizes = 0;
    const bodySize = new view.ResizeObserver(schedule);
    const frameSize = new view.ResizeObserver(() => {
        if (frame.clientWidth !== lastWidth) { lastWidth = frame.clientWidth; refresh(); }
    });
    const textSize = new view.MutationObserver(refresh);
    const removal = new view.MutationObserver(changes => {
        if (!frame.isConnected && changes.some(change => [...change.removedNodes].some(node => node === frame || node.contains?.(frame)))) dispose();
    });
    function current() { return active && isCurrent() && frame.isConnected && source === frame.contentDocument; }
    const inputEvents = ["pointerdown", "wheel", "touchmove", "keydown"];
    const noteReading = event => { if (event.isTrusted && current()) { initialSection = null; onReadingIntent?.(); } };
    function schedule() {
        if (!active || !isCurrent() || scheduled) return;
        scheduled = view.requestAnimationFrame(measure);
    }
    function refresh() { selfResizes = 0; schedule(); }
    function measure() {
        scheduled = 0;
        if (!current() || !frame.checkVisibility()) return;
        const fontSize = view.getComputedStyle(doc.documentElement).fontSize;
        if (source.documentElement.style.fontSize !== fontSize) source.documentElement.style.fontSize = fontSize;
        if (contained) return;
        const body = source.body, style = frame.contentWindow.getComputedStyle(body);
        const frameStyle = view.getComputedStyle(frame);
        const edges = frameStyle.boxSizing === "border-box"
            ? ["borderTopWidth", "borderBottomWidth", "paddingTop", "paddingBottom"].reduce((sum, key) => sum + (parseFloat(frameStyle[key]) || 0), 0) : 0;
        const height = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height)
            + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0) + edges);
        if (Math.abs(parseFloat(frame.style.height) - height) <= 1) { selfResizes = 0; return; }
        // Viewport-relative content can otherwise grow its own viewport indefinitely.
        if (++selfResizes > 8) {
            dispose();
            onError("The prepared report layout did not settle. Prepare the report again.");
            return;
        }
        frame.style.height = height + "px";
    }
    function navigate(event) {
        const link = event.target.closest?.("a[href]");
        if (event.defaultPrevented || !link || !current()) return;
        event.preventDefault();
        const id = link.getAttribute("href").split("#")[1];
        navigateTo(id);
    }
    function navigateTo(id, focus = true) {
        const target = id && source.getElementById(id);
        if (!target) return;
        for (let parent = target.parentElement; parent; parent = parent.parentElement) if (parent.localName === "details") parent.open = true;
        if (contained) {
            const offset = source.querySelector(".report-nav")?.getBoundingClientRect().height || 0;
            const summary = target.closest(".wire-reading-interaction")?.querySelector(":scope>summary");
            if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
            if (focus) target.focus({ preventScroll: true });
            frame.contentWindow.scrollTo({ top: frame.contentWindow.scrollY + target.getBoundingClientRect().top
                - offset - (summary?.getBoundingClientRect().height || 0) - 16 });
            return;
        }
        measure();
        const toolbar = frame.closest(".report-review-body")?.querySelector(".report-inspection-tabs");
        const offset = (toolbar?.getBoundingClientRect().bottom ?? parseFloat(view.getComputedStyle(doc.documentElement).scrollPaddingTop)) || 0;
        const top = view.scrollY + frame.getBoundingClientRect().top + target.getBoundingClientRect().top - offset - 12;
        if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
        if (focus) target.focus({ preventScroll: true });
        view.scrollTo({ top });
    }
    function loaded() {
        if (!active || !isCurrent() || !frame.isConnected) return;
        source = frame.contentDocument;
        if (!source?.body) {
            dispose();
            onError("The prepared report could not be displayed. Prepare a new preview.");
            return;
        }
        source.addEventListener("click", navigate);
        for (const type of inputEvents) source.addEventListener(type, noteReading, { capture: true, passive: true });
        cleanup = onReady?.(source, refresh);
        if (reading) {
            for (const [id, open] of reading.details) {
                const node = source.getElementById(id);
                if (node?.localName === "details") node.open = open;
            }
            const restore = reading;
            reading = null;
            source.fonts.ready.then(() => {
                if (!current() || !isReadingCurrent()) return;
                const target = restore.focus && source.getElementById(restore.focus);
                if (doc.activeElement === doc.body || doc.activeElement === frame) target?.focus({ preventScroll: true });
                frame.contentWindow.scrollTo(restore.left, target
                    ? frame.contentWindow.scrollY + target.getBoundingClientRect().top - restore.top : restore.scroll);
                onReadingRestored?.();
                refresh();
            });
        } else if (initialSection) {
            source.fonts.ready.then(() => {
                if (!current() || !initialSection) return;
                navigateTo(initialSection, false);
                initialSection = null;
            });
        }
        source.addEventListener("toggle", refresh, true);
        source.fonts.addEventListener("loadingdone", refresh);
        bodySize.observe(source.body);
        source.fonts.ready.then(refresh);
        schedule();
    }
    function dispose() {
        if (!active) return;
        active = false;
        cleanup?.(); cleanup = null;
        view.cancelAnimationFrame(scheduled);
        bodySize.disconnect(); frameSize.disconnect(); textSize.disconnect(); removal.disconnect();
        frame.removeEventListener("load", loaded);
        source?.removeEventListener("click", navigate);
        for (const type of inputEvents) source?.removeEventListener(type, noteReading, { capture: true });
        source?.removeEventListener("toggle", refresh, true);
        source?.fonts.removeEventListener("loadingdone", refresh);
        const tree = (source || frame.contentDocument)?.documentElement;
        if (tree) {
            for (const node of [tree, ...tree.querySelectorAll("*")]) {
                for (const child of node.childNodes) if (child.nodeType === 3) child.data = "";
                if ("value" in node) node.value = "";
                for (const attr of [...node.attributes]) {
                    node.removeAttributeNode(attr);
                    attr.value = ""; // Scrub held references without writing invalid values to live SVG.
                }
            }
            tree.replaceChildren();
        }
        source = undefined;
        reading = null;
        frame.srcdoc = "";
        frame.title = "";
        frame.remove();
    }
    frame.addEventListener("load", loaded);
    frameSize.observe(frame);
    textSize.observe(doc.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    textSize.observe(doc.head, { childList: true, subtree: true, characterData: true });
    removal.observe(doc.body, { childList: true, subtree: true });
    return { frame, dispose, withdrawAccess: dispose,
        reading() {
            if (!current()) return null;
            const focus = doc.activeElement === frame ? source.activeElement : null;
            return { details: [...source.querySelectorAll("details[id]")].map(node => [node.id, node.open]),
                focus: focus?.id || null, top: focus?.getBoundingClientRect().top ?? 0,
                scroll: frame.contentWindow.scrollY, left: frame.contentWindow.scrollX };
        },
        expand(expanded) {
            if (!current()) return;
            for (const details of source.querySelectorAll("details:not(.wire-example-editor)")) details.open = expanded;
            refresh();
        },
        setTitle(title) {
            if (!current()) return;
            const heading = source.querySelector("h1");
            const text = source.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
            while (text.nextNode()) text.currentNode.data = "";
            heading.textContent = title;
            refresh();
        } };
}

// Serialized into the page. Presentation state only; the export controller owns every privacy gate.
export function createReportJourney({ root, cancelReview, clearSelection, readCurrent, readSavedReports, showSourceIssues, downloadFile, fileLabel = name => name, openSavedReport, icon, utility, onStateChange, presentStep, requestStep, api, createSaveIdentity, reportFirst = false } = {}) {
    const accessIntegrated = Boolean(root) || api !== undefined || createSaveIdentity !== undefined;
    if (accessIntegrated && (typeof api?.publicationToken !== "function" || typeof api?.isCurrent !== "function" || typeof createSaveIdentity !== "function")) {
        throw new TypeError("Mounted report journeys require publication authority and a save-identity factory.");
    }
    if (root && typeof readSavedReports !== "function") throw new TypeError("Report recovery requires a fresh saved-history reader.");
    const saveVerifier = accessIntegrated ? createSaveIdentity({ kind: "report", api }) : null;
    if (accessIntegrated && (!saveVerifier || ["prepareSaveIdentity", "matchesSaveIdentity", "saveIdentity", "invalidatePrepared", "dispatched",
        "uncertain", "settled", "withdrawAccess", "resumeAccess"].some(method => typeof saveVerifier[method] !== "function"))) {
        throw new TypeError("Report save-identity factory returned an invalid verifier interface.");
    }
    const publicationAvailable = () => {
        if (!accessIntegrated) return !root;
        const token = api.publicationToken();
        return token != null && api.isCurrent(token);
    };
    const labels = ["Activity", "Contents", "Review & save"];
    const questions = ["Activity to include", "Choose contents", reportFirst ? "Your report" : "Review and save your report"];
    const number = new Intl.NumberFormat();
    let step = 1, reached = 1, phase = "draft", preview, bundle, failure = "";
    // A failure whose fix isn't reading current activity (a paired report's comparison is fixed) offers no retry.
    let failureWithoutRetry = "";
    // saveConfirmed: Save returned its matching receipt but the saved list couldn't be read back yet. The lock stays
    // (nothing may be saved again), yet the outcome is known, so the screen must never call it unconfirmed.
    let saveUnconfirmed = false, saveConfirmed = false, contentsPresented = false;
    let accessWithdrawn = false, accessGeneration = 0, savedVersion = 0, checkingSave = false, recoveryRows = null;
    const hasAccess = () => !accessWithdrawn && publicationAvailable();
    let model = { requestCount: 0, scope: "selected", scopeReady: false, scopeIssue: "", promptMode: "masked", formats: ["html"], timeLabel: "", entry: null };
    let nodes;
    const positions = new Map();
    const suspendedControls = new Map();
    function rememberStep() {
        if (!nodes || step === 2 && presentStep) return;
        const panel = nodes.panels[step - 1], focus = root.ownerDocument.activeElement;
        if (!panel.contains(focus)) return;
        positions.set(step, { focus, top: focus.getBoundingClientRect().top, previewId: preview?.previewId,
            scrollers: [...panel.querySelectorAll("*")].filter(node => node.scrollLeft || node.scrollTop)
                .map(node => ({ node, left: node.scrollLeft, top: node.scrollTop })) });
    }
    const snapshot = () => ({ step, reached, phase, saveUnconfirmed, saveConfirmed: saveUnconfirmed && saveConfirmed, hasPreview: Boolean(preview), completed: Boolean(bundle), ...structuredClone(model) });
    const ready = () => model.scopeReady && (model.resolveReportView === true || model.requestCount > 0);
    const isWriting = () => phase === "writing";
    const locallyReady = () => phase === "ready" && preview?.localSaveRequest?.version === 1;
    function reason(target) {
        if (isWriting()) return "Wait for the current local save to finish.";
        if (saveUnconfirmed) return saveConfirmed ? "Your report is saved. Choose Check save status to show it before preparing another report."
            : "Check save status before preparing another report. The local write may have completed.";
        if (target === 1) return "";
        if (target === 3 && phase === "saved") return "";
        if (target === 2 && reached >= 2) return "";
        if (!ready()) return model.scopeIssue || "Choose at least one readable interaction in Activity.";
        if (target === 2) return "";
        if (!preview) return model.formats.length ? "Prepare the report in Contents before reviewing it." : "Choose at least one format in Contents.";
        return "";
    }
    function text(node, value) {
        if (node && node.textContent !== value) node.textContent = value;
    }
    function paint(focus = false, reading = null) {
        if (!hasAccess()) return;
        onStateChange?.();
        if (!nodes) { presentStep?.({ step, focus }); return; }
        root.dataset.reportStep = String(step);
        root.dataset.reportPhase = phase;
        nodes.panels.forEach((panel, index) => {
            if (presentStep && index === 1) return;
            panel.hidden = index + 1 !== step && !(presentStep && step === 2 && index === 0);
        });
        nodes.steps.forEach((control, index) => {
            const target = index + 1, blocked = reason(target);
            control.disabled = Boolean(blocked) || target > reached;
            control.setAttribute("aria-describedby", nodes.stepHints[index].id);
            text(nodes.stepHints[index], target === step ? "Current step" : blocked || (target > reached ? `Continue from step ${step}.` : target < step ? "Revisit this step" : "Ready"));
            control.dataset.visited = String(target < step && !blocked);
            if (target === step) control.setAttribute("aria-current", "step");
            else control.removeAttribute("aria-current");
        });
        text(nodes.progress, phase === "saved" ? "Report saved" : phase === "unavailable" ? "Saved report unavailable" : `Step ${step} of 3`);
        text(nodes.scopeName, ({ selected: "Selected interactions", current: "Current Analyze view", all: "All collected activity", period: "Paired periods" })[model.scope]);
        text(nodes.scopeAuthors, model.authorFiltered ? `Authors: ${model.authorLabel}` : "");
        nodes.scopeAuthors.hidden = !model.authorFiltered;
        const chats = Number.isSafeInteger(model.sourceSessionCount) && model.sourceSessionCount >= 0
            ? `${number.format(model.sourceSessionCount)} ${model.sourceSessionCount === 1 ? "chat" : "chats"}` : "Chat count unavailable";
        text(nodes.activityChats, model.scope === "period" ? "" : chats);
        nodes.activityChats.hidden = model.scope === "period";
        text(nodes.activityInteractions, model.scope === "period"
            ? `${number.format(model.requestCount)} supporting ${model.requestCount === 1 ? "interaction" : "interactions"}`
            : `${number.format(model.requestCount)} ${model.requestCount === 1 ? "interaction" : "interactions"} included`);
        nodes.activityCount.hidden = !model.scopeReady;
        const activityVisible = step === 1 || Boolean(presentStep && step === 2);
        nodes.start.hidden = !activityVisible;
        text(nodes.contextName, model.entry?.sessionName || "Chat name not recorded");
        nodes.context.hidden = !model.entry || !activityVisible;
        text(nodes.gap, ready() ? "" : model.scopeIssue || (model.entry ? "No readable interactions in this chat. Check source issues or choose another scope." : "Choose an interaction or another scope to continue."));
        nodes.gap.hidden = ready();
        nodes.issues.hidden = ready() || !model.entry || !showSourceIssues;
        nodes.next.disabled = !ready() || isWriting() || saveUnconfirmed;
        nodes.next.hidden = contentsPresented;
        nodes.backButtons.forEach(control => {
            control.disabled = isWriting() || saveUnconfirmed;
        });
        if (nodes.reviewControl) nodes.reviewControl.hidden = phase === "reviewed";
        nodes.reviewActions.hidden = ["reviewed", "writing", "saved", "unavailable"].includes(phase) || saveUnconfirmed;
        nodes.saveActions.hidden = !["reviewed", "writing"].includes(phase) && !locallyReady();
        if (reportFirst) nodes.reviewActions.hidden = true;
        nodes.reviewHost.hidden = ["saved", "unavailable"].includes(phase);
        nodes.saveHost.hidden = !["saved", "unavailable"].includes(phase) && !saveUnconfirmed;
        if (saveUnconfirmed) {
            if (nodes.saveHost.previousElementSibling !== nodes.error) nodes.error.after(nodes.saveHost);
        } else if (nodes.saveHost.parentElement !== nodes.panels[2]) nodes.reviewHost.after(nodes.saveHost);
        text(nodes.scan, reportFirst ? preview ? "Return to report" : "Show report" : preview ? "Return to review" : "Prepare report");
        text(nodes.prepareIssue, model.prepareIssue || "");
        nodes.prepareIssue.hidden = Boolean(preview) || !model.prepareIssue;
        nodes.error.hidden = !failure;
        nodes.retry.hidden = !failure || failure === failureWithoutRetry || saveUnconfirmed || !readCurrent || isWriting();
        text(nodes.error, failure);
        // A saved report that isn't listed yet needs an action, not an error.
        nodes.error.classList.toggle("error", !(saveUnconfirmed && saveConfirmed));
        nodes.error.classList.toggle("stale", saveUnconfirmed && saveConfirmed);
        if (nodes.feedback) nodes.feedback.hidden = Boolean(failure);
        nodes.reviewHost.setAttribute("aria-busy", String(phase === "scanning"));
        for (const fields of root.querySelectorAll(".report-copy-controls")) fields.disabled = isWriting() || saveUnconfirmed;
        for (const control of root.querySelectorAll("[data-review-control]")) {
            if (!model.scopeReady) {
                if (!suspendedControls.has(control)) suspendedControls.set(control, control.disabled);
                control.disabled = true;
            } else if (suspendedControls.has(control)) {
                if (preview && ["ready", "reviewed"].includes(phase)) control.disabled = suspendedControls.get(control);
                suspendedControls.delete(control);
            }
        }
        text(nodes.headings[2], phase === "saved" ? "Your report is saved" : phase === "unavailable" ? "Saved report unavailable"
            : phase === "writing" ? "Saving your report" : saveUnconfirmed ? saveConfirmed ? "Your report is saved" : "Save not confirmed" : reportFirst ? "Your report" : "Review and save your report");
        nodes.headings[2].classList.add("visually-hidden");
        if (presentStep?.({ step, focus, contents: nodes.panels[1], footer: nodes.contentFooter })) return;
        if (focus) {
            const samePreview = step < 3 || reading?.previewId === preview?.previewId;
            const prior = reading?.focus;
            const replacement = step === 3 && phase === "reviewed" ? nodes.saveActions.querySelector("button") : null;
            const target = prior?.isConnected && prior.checkVisibility() && !prior.disabled ? prior
                : replacement?.checkVisibility() && !replacement.disabled ? replacement : null;
            if (reading && samePreview && target && nodes.panels[step - 1].contains(target)) {
                for (const saved of reading.scrollers) if (saved.node.isConnected) saved.node.scrollTo(saved.left, saved.top);
                target.focus({ preventScroll: true });
                root.ownerDocument.defaultView.scrollBy(0, target.getBoundingClientRect().top - reading.top);
                return;
            }
            const heading = step === 3 && nodes.headings[2].classList.contains("visually-hidden")
                ? root.ownerDocument.getElementById("pageTitle") || nodes.headings[2] : nodes.headings[step - 1];
            heading.focus({ preventScroll: true });
            heading.scrollIntoView({ block: "nearest" });
        }
    }
    function go(target) {
        if (!hasAccess()) return false;
        if (reportFirst && target === 2) {
            if (preview) return go(3);
            if (!ready() || isWriting() || saveUnconfirmed) return false;
            nodes?.scan.click();
            return true;
        }
        if (!Number.isInteger(target) || target < 1 || target > 3 || reason(target)) return false;
        const navigationAccess = accessGeneration;
        if (requestStep && !requestStep(() => navigationAccess === accessGeneration && go(target))) return false;
        const returning = target < step;
        rememberStep();
        if (["saved", "unavailable"].includes(phase) && target < 3) {
            bundle = undefined;
            phase = "draft";
            reached = 1;
            failure = "";
            nodes?.reviewHost.replaceChildren();
            nodes?.saveHost.replaceChildren();
            nodes?.saveActions.replaceChildren();
        }
        if (phase === "scanning" && target < 3) {
            cancelReview?.();
            phase = "draft";
            if (nodes) nodes.reviewHost.replaceChildren();
        }
        if (phase === "blocked" && target < 3) { phase = "draft"; failure = ""; }
        step = target;
        reached = Math.max(reached, target);
        paint(true, returning ? positions.get(target) : null);
        return true;
    }
    function invalidate(message) {
        if (!hasAccess()) return;
        if (isWriting() || saveUnconfirmed || phase === "saved" || phase === "unavailable") return;
        saveVerifier?.invalidatePrepared();
        const hadPreview = Boolean(preview) || phase === "scanning";
        suspendedControls.clear();
        preview = undefined;
        phase = "draft";
        reached = Math.min(reached, 2);
        if (nodes) {
            for (const control of root.querySelectorAll("[data-review-control]")) {
                control.disabled = true;
                if (control.type === "checkbox") control.checked = false;
            }
            nodes.saveHost.replaceChildren();
            nodes.saveActions.replaceChildren();
        }
        if ((hadPreview || message !== undefined || failure) && step === 3) {
            failure = message ?? (reportFirst ? "This report changed. Prepare it again before saving."
                : "This report changed. Return to Contents and prepare it again before approving or saving.");
        }
        paint();
    }
    function invalidateSavedReport(bundleId) {
        if (bundle?.bundleId !== bundleId) return false;
        savedVersion++;
        bundle = preview = undefined;
        phase = "unavailable";
        reached = 1;
        failure = "";
        if (nodes) {
            const message = nodes.el("p", "", "This saved report is no longer available. Its downloads have been removed. Source activity and other saved reports are unchanged.");
            message.setAttribute("role", "status");
            nodes.saveHost.replaceChildren(message, nodes.el("p", "report-saved-id", bundleId),
                nodes.button("Start a new report", () => clearSelection?.(), "primary"));
        }
        paint();
        return true;
    }
    function clear() {
        if (isWriting() || saveUnconfirmed) return false;
        saveVerifier?.invalidatePrepared();
        positions.clear();
        suspendedControls.clear();
        savedVersion++;
        preview = bundle = undefined;
        saveUnconfirmed = saveConfirmed = false;
        step = reached = 1;
        phase = "draft";
        failure = "";
        model = { ...model, requestCount: 0, scope: "selected", scopeReady: false, entry: null };
        delete model.title;
        nodes?.reviewHost.replaceChildren();
        nodes?.saveHost.replaceChildren();
        nodes?.reviewActions.replaceChildren();
        nodes?.saveActions.replaceChildren();
        paint(true);
        return true;
    }
    function withdrawAccess() {
        if (accessWithdrawn) return;
        saveUnconfirmed ||= isWriting() || Boolean(saveVerifier?.saveIdentity()?.dispatched);
        accessWithdrawn = true; accessGeneration++; savedVersion++; checkingSave = false;
        saveVerifier?.withdrawAccess();
        recoveryRows = null;
        positions.clear(); suspendedControls.clear();
        preview = bundle = undefined; failure = ""; contentsPresented = false;
        phase = saveUnconfirmed ? "blocked" : "draft"; step = reached = 1;
        model = { requestCount: 0, scope: "selected", scopeReady: false, scopeIssue: "",
            promptMode: model.promptMode, formats: [...model.formats], timeLabel: "", entry: null };
        if (!nodes) return;
        for (const host of [nodes.reviewHost, nodes.saveHost, nodes.reviewActions, nodes.saveActions]) {
            for (const frame of host.querySelectorAll("iframe")) { frame.srcdoc = ""; frame.removeAttribute("src"); frame.title = ""; }
            for (const text of host.querySelectorAll("pre")) text.textContent = "";
            for (const field of host.querySelectorAll("input,textarea")) {
                field.value = ""; field.removeAttribute("value");
                if (field.localName === "textarea") field.textContent = "";
                if ("checked" in field) field.checked = false;
            }
            host.replaceChildren();
        }
        for (const node of [nodes.scopeName, nodes.scopeAuthors, nodes.contextName, nodes.activityChats,
            nodes.activityInteractions, nodes.gap, nodes.error, nodes.prepareIssue]) node.textContent = "";
        for (const hint of nodes.stepHints) hint.textContent = "";
        nodes.feedback = nodes.reviewControl = undefined;
        for (const id of ["reportTitle", "manualTerms", "reportRequestSearch"]) {
            const field = root.ownerDocument.getElementById(id);
            if (field) { field.value = ""; field.removeAttribute("placeholder"); }
        }
        for (const id of ["reportList", "previewSelectionSummary", "reportMatchingContext", "scopeExclusions", "reportPromptAuthorSummary", "reportPopulationNote", "reportPageSelectionSummary",
            "reportTimeContext", "scopeSummary", "scopeExplanation", "scopeCount-all", "scopeCount-current", "scopeCount-selected"]) {
            root.ownerDocument.getElementById(id)?.replaceChildren();
        }
        root.querySelectorAll("[data-review-control]").forEach(control => { control.disabled = true; if ("checked" in control) control.checked = false; });
    }
    // Reading the saved list repeats nothing, so a confirmed save's read gets a few short retries when another read
    // superseded it or activity changed underneath it.
    const confirmedReadDelaysMs = [1000, 2000];
    const confirmedBusy = reason => "Your report is saved. " + (reason
        ? `WIRE couldn't read your saved reports yet: ${reason.replace(/\.?$/, ".")} `
        : "WIRE was still reading your activity, so it couldn't show the report yet. ")
        + "Choose Check save status again in a moment; don't save it again.";
    function confirmedMissing(bundleId) {
        saveUnconfirmed = saveConfirmed = false;
        saveVerifier?.settled();
        step = reached = 3;
        bundle = { bundleId };
        failure = "";
        invalidateSavedReport(bundleId);
    }
    async function recoverSave() {
        if (accessWithdrawn || checkingSave || !saveUnconfirmed || !saveVerifier || !readSavedReports) return false;
        const generation = accessGeneration, token = api.publicationToken();
        const current = () => !accessWithdrawn && generation === accessGeneration && api.isCurrent(token);
        if (!current()) return false;
        checkingSave = true;
        const confirmed = saveConfirmed, bundleId = saveVerifier.saveIdentity()?.bundleId;
        let readError = null;
        const read = async () => {
            try { return await readSavedReports(); }
            catch (error) { if (!confirmed) throw error; readError = error; return null; }
        };
        try {
            let entries = await read();
            for (const delay of confirmed ? confirmedReadDelaysMs : []) {
                if (Array.isArray(entries) || !current() || !saveUnconfirmed) break;
                await new Promise(resolve => setTimeout(resolve, delay));
                if (!current() || !saveUnconfirmed) break;
                readError = null;
                entries = await read();
            }
            if (!current()) return false;
            // Another path may already have shown the outcome; never paint an older status over it.
            if (!saveUnconfirmed) return phase === "saved";
            if (!Array.isArray(entries)) throw new Error(confirmed ? confirmedBusy(readError?.message)
                : "Saved history is unavailable. The outcome remains unconfirmed; no save was repeated.");
            recoveryRows = entries; entries = null;
            for (let index = 0; index < recoveryRows.length; index++) {
                const matches = await saveVerifier.matchesSaveIdentity(recoveryRows[index]);
                if (!current()) return false;
                if (matches) { owner.saved(recoveryRows[index]); return true; }
            }
            // Save returned this report's receipt, so a current list without it means it was removed since, as after a normal Save.
            if (confirmed && bundleId) { confirmedMissing(bundleId); return false; }
            throw new Error("No registered receipt is available for this report. The outcome remains unconfirmed; no save was repeated.");
        } catch (error) {
            if (current() && saveUnconfirmed) { failure = error.message; paint(); }
            return false;
        } finally { if (current()) { checkingSave = false; recoveryRows = null; } }
    }
    function resumeAccess() {
        if (saveVerifier && !saveVerifier.resumeAccess()) return false;
        if (!accessWithdrawn) return true;
        accessWithdrawn = false; accessGeneration++;
        if (saveUnconfirmed && nodes) {
            nodes.saveHost.append(nodes.el("p", "", saveConfirmed ? "Your report is saved. Choose Check save status to show it; don't save it again."
                : "The original report save is unconfirmed. Check its status; do not save again."),
                nodes.button("Check save status", recoverSave));
            step = reached = 3;
        }
        paint();
        return true;
    }
    if (root) {
        const doc = root.ownerDocument, byId = id => doc.getElementById(id);
        function el(tag, cls, value) {
            const node = doc.createElement(tag);
            if (cls) node.className = cls;
            if (value !== undefined) node.textContent = value;
            return node;
        }
        function button(label, action, cls = "quiet") {
            const node = el("button", cls, label);
            node.type = "button";
            node.addEventListener("click", event => { if (hasAccess() && node.isConnected) action(event); });
            return node;
        }
        const shell = el("div", "report-journey"), nav = el("nav", "report-progress"), list = el("ol");
        if (reportFirst) { shell.classList.add("report-first"); nav.hidden = true; }
        shell.id = "reportCreatePanel";
        nav.setAttribute("aria-label", "Report creation steps");
        const progress = el("p", "report-progress-label visually-hidden"), summary = el("div", "report-content-context"), context = el("p", "report-entry-context");
        const scopeName = el("span", "report-content-scope"), scopeAuthors = el("span", "report-content-authors");
        const contextName = el("span", "report-entry-name");
        context.append(contextName, doc.createTextNode(" "), el("span", "",
            "Saved activity across all retained dates and services. New interactions are not added automatically."));
        progress.setAttribute("role", "status");
        const steps = [], stepHints = [], panels = [], headings = [], backButtons = [];
        labels.forEach((label, index) => {
            const item = el("li"), control = button("", () => go(index + 1), "report-step");
            const number = el("span", "report-step-number", String(index + 1)), title = el("span", "", label);
            number.setAttribute("aria-hidden", "true");
            control.append(number, title);
            control.setAttribute("aria-label", `${index + 1}. ${label}`);
            const hint = el("small", "report-step-hint report-step-hint-hidden");
            hint.id = `reportStepHint${index + 1}`;
            item.append(control, hint);
            list.append(item);
            steps.push(control); stepHints.push(hint);
            const panel = el("section", "report-stage"), heading = el("h2", "", questions[index]);
            panel.hidden = index !== 0;
            panel.id = `reportStage${index + 1}`;
            heading.id = `reportStepTitle${index + 1}`;
            heading.tabIndex = -1;
            panel.setAttribute("aria-labelledby", heading.id);
            control.setAttribute("aria-controls", panel.id);
            panel.append(heading);
            panels.push(panel); headings.push(heading);
        });
        nav.append(list);
        const existingStart = root.querySelector(".report-start");
        const scan = byId("exportBtn"), scanWrapper = scan.closest(".ux-disabled-help") || scan;
        summary.append(scopeName, doc.createTextNode(" "), scopeAuthors, doc.createTextNode(" "), byId("previewSelectionSummary"));
        shell.append(progress, nav, context);
        const error = el("p", "notice error report-journey-error");
        error.id = "reportJourneyError";
        error.setAttribute("role", "alert");
        error.tabIndex = -1;
        shell.append(error);
        const retry = button("Read current activity", async () => {
            const generation = accessGeneration, token = api?.publicationToken?.();
            const current = () => generation === accessGeneration && hasAccess() && (!saveVerifier || api.isCurrent(token));
            retry.disabled = true;
            try { if (await readCurrent() && current()) go(2); }
            finally { if (current()) retry.disabled = false; }
        });
        retry.dataset.storedRefreshRetry = "";
        shell.append(retry);
        const gap = el("p", "report-scope-gap"), next = button("Continue to contents", () => go(2), "primary");
        next.id = "reportContinue";
        gap.id = "reportScopeGap";
        const issues = button("View source issues", () => showSourceIssues?.(), "quiet");
        const scope = root.querySelector(".export-scope"), choices = scope.querySelector(".scope-choices");
        const selectedChoice = choices.querySelector('[value="selected"]').closest("label");
        choices.append(selectedChoice, choices.querySelector('[value="current"]').closest("label"), choices.querySelector('[value="all"]').closest("label"));
        const scopeDetails = byId("scopeDetails");
        scopeDetails.append(byId("scopeSummary"), byId("reportMatchingContext"), byId("reportTimeContext"));
        // Keep detailed units/exclusions available without making them the first task.
        for (const paragraph of [...scope.querySelectorAll(":scope > .scope-explanation")]) {
            scopeDetails.append(paragraph);
        }
        const scopeLayout = el("div", "report-scope-layout");
        const authorChoice = root.querySelector(".report-author-choice");
        const authorControl = el("div", "report-author-control");
        if (icon) authorControl.append(icon("filter"));
        authorControl.append(byId("reportPromptAuthorFilter"));
        authorChoice.querySelector("label").after(authorControl);
        const requests = byId("reportRequests"), pickerTools = el("div", "report-picker-tools");
        pickerTools.append(requests.querySelector(".scoped-search"), authorChoice);
        requests.prepend(pickerTools);
        scopeLayout.append(scope);
        panels[0].append(scopeLayout);
        const firstFooter = el("div", "report-stage-actions report-activity-actions"), firstActions = el("div", "report-next-actions");
        firstFooter.id = "reportActivityActions";
        const activitySummary = el("div", "report-activity-summary"), activityCount = el("p", "report-metadata");
        const activityChats = el("span"), activityInteractions = el("span");
        activityCount.append(activityChats, doc.createTextNode(" "), activityInteractions);
        activityCount.id = "reportActivitySummary"; activityCount.setAttribute("role", "status");
        const outsidePage = el("p", "context-help-note");
        outsidePage.id = "reportPageSelectionSummary"; outsidePage.setAttribute("role", "status");
        activitySummary.append(activityCount, outsidePage, byId("reportPopulationNote"));
        firstActions.append(existingStart, next);
        firstFooter.append(gap, issues, activitySummary, firstActions);
        root.querySelector(".report-text-options").append(byId("additionalMasking"));
        panels[0].append(requests, firstFooter, scopeDetails);
        const contentFooter = el("div", "report-stage-actions"), activityBack = button("Back to activity", () => go(1));
        contentFooter.id = "reportContentsActions";
        const prepareIssue = el("p", "report-scope-gap");
        prepareIssue.id = "reportPrepareIssue"; prepareIssue.setAttribute("role", "status");
        backButtons.push(activityBack);
        contentFooter.append(prepareIssue, activityBack, scanWrapper);
        panels[1].append(summary, root.querySelector(".report-options"), contentFooter);
        // Revisiting unchanged choices returns to the same frozen review; it never records approval.
        scan.addEventListener("click", event => {
            if (!preview) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            go(3);
        }, true);
        const reviewHost = el("div", "report-review-body"), saveHost = el("div", "report-save-body");
        reviewHost.id = "reportReviewBody";
        saveHost.id = "reportSaveBody";
        panels[2].append(reviewHost, saveHost);
        const reviewActions = el("div", "report-next-actions"), saveActions = el("div", "report-next-actions");
        saveActions.id = "reportSaveActions";
        const reviewFooter = el("div", "report-stage-actions"), back = button("Back to contents", () => go(2));
        reviewFooter.id = "reportDecision";
        reviewFooter.tabIndex = -1;
        backButtons.push(back);
        if (reportFirst) back.hidden = true;
        reviewFooter.append(back, reviewActions, saveActions);
        panels[2].append(reviewFooter);
        root.insertBefore(shell, byId("savedReportsPanel"));
        shell.append(...panels);
        nodes = { panels, steps, stepHints, headings, backButtons, progress, scopeName, scopeAuthors, context, contextName, gap, next, issues, scan, error, retry, reviewHost, saveHost, reviewActions, saveActions, contentFooter, prepareIssue, activityCount, activityChats, activityInteractions, el, button, start: existingStart };
        paint();
    }
    const owner = {
        snapshot, reason, go, invalidate, clear,
        withdrawAccess, resumeAccess, recoverSave,
        prepareSaveIdentity(value) {
            if (!saveVerifier || !hasAccess()) return Promise.reject(new Error("Report save verification is unavailable."));
            if (phase !== "reviewed" && !locallyReady() || value?.previewId !== preview?.previewId || value?.bundleId !== preview?.bundleId) {
                return Promise.reject(new Error("Only the current prepared report can prepare a save identity."));
            }
            return saveVerifier.prepareSaveIdentity(value);
        },
        matchesSaveIdentity: value => saveVerifier ? saveVerifier.matchesSaveIdentity(value) : Promise.resolve(false),
        saveIdentity: () => saveVerifier?.saveIdentity() ?? null,
        setContentsPresented(presented) {
            if (!hasAccess()) return;
            if (contentsPresented === presented) return;
            contentsPresented = presented;
            if (nodes) nodes.next.hidden = presented;
        },
        get reviewHost() { return nodes?.reviewHost; },
        get saveHost() { return nodes?.saveHost; },
        isReviewOpen: () => hasAccess() && !saveUnconfirmed && (Boolean(preview) || phase === "scanning") && (!root || !root.hidden),
        update(patch) {
            if (!hasAccess()) return;
            model = { ...model, ...structuredClone(patch) };
            paint();
        },
        beginScan({ focus = true } = {}) {
            if (!hasAccess() || isWriting() || saveUnconfirmed || phase === "scanning" || !ready() || !model.formats.length) return null;
            saveVerifier?.invalidatePrepared();
            rememberStep();
            preview = bundle = undefined;
            delete model.title;
            failure = "";
            phase = "scanning";
            step = reached = 3;
            nodes?.reviewHost.replaceChildren();
            nodes?.saveHost.replaceChildren();
            nodes?.reviewActions.replaceChildren();
            nodes?.saveActions.replaceChildren();
            paint(focus);
            return nodes?.reviewHost;
        },
        previewReady(value, { confirm, feedback, focus = true } = {}) {
            if (!hasAccess() || phase !== "scanning" || !value?.previewId || value.privacy?.allSelectedFieldsScanned !== true) return false;
            preview = value;
            model.title = value.title;
            phase = "ready";
            failure = "";
            if (nodes) {
                const body = nodes.reviewHost, { el } = nodes;
                if (confirm) nodes.saveActions.append(confirm.closest(".ux-disabled-help") || confirm);
                nodes.feedback = feedback;
                const review = body.querySelector("button[data-review-control]");
                review?.classList.add("primary");
                if (review) {
                    nodes.reviewControl = review.closest(".ux-disabled-help") || review;
                    nodes.reviewActions.append(nodes.reviewControl);
                }
                body.querySelector(".dialog-actions")?.remove();
            }
            paint(focus);
            return true;
        },
        reviewed() {
            if (!hasAccess() || phase !== "ready" || !preview) return false;
            phase = "reviewed";
            paint();
            nodes?.saveActions.querySelector("button")?.focus();
            return true;
        },
        writing(value) {
            if (!hasAccess()) return false;
            if (value && phase !== "reviewed" && !locallyReady()) return false;
            if (value && saveVerifier && !saveVerifier.dispatched()) return false;
            if (value && (phase === "reviewed" || locallyReady())) phase = "writing";
            else if (!value && phase === "writing") phase = "blocked";
            paint();
            return true;
        },
        failed(message, { saveRejected = false, retry = true, saveConfirmed: confirmed = false } = {}) {
            if (!hasAccess()) return;
            // Draft invalidation can revoke disclosure, but cannot determine a dispatched write's outcome.
            const notStarted = saveRejected && isWriting() && !saveUnconfirmed && !saveVerifier?.saveIdentity()?.unknown;
            // Only this save's own matching receipt confirms it; a later failure never downgrades a confirmed save.
            if (confirmed && isWriting() && !saveRejected) saveConfirmed = true;
            saveUnconfirmed ||= isWriting() && !saveRejected;
            if (notStarted) saveVerifier?.settled();
            else if (saveUnconfirmed && !saveConfirmed) saveVerifier?.uncertain();
            phase = "blocked";
            failure = message;
            failureWithoutRetry = retry ? "" : message;
            preview = undefined;
            reached = Math.min(reached, 2);
            if (nodes) {
                for (const control of root.querySelectorAll("[data-review-control]")) control.disabled = true;
            }
            paint();
            nodes?.error.focus({ preventScroll: true });
            nodes?.error.scrollIntoView({ block: "nearest" });
        },
        invalidateSavedReport,
        syncPresence(entries) {
            if (!hasAccess()) return;
            if (bundle && !entries.some(entry => entry.bundleId === bundle.bundleId)) invalidateSavedReport(bundle.bundleId);
        },
        saved(value, { available = true } = {}) {
            if (!hasAccess()) return false;
            if (!value?.bundleId || !value.files || !Object.keys(value.files).length) throw new Error("Saved report file links are unavailable.");
            bundle = structuredClone(value);
            model.title = value.title;
            saveUnconfirmed = saveConfirmed = false;
            saveVerifier?.settled();
            const savedGeneration = ++savedVersion;
            const savedPublication = api?.publicationToken?.();
            const currentSaved = () => !accessWithdrawn && savedGeneration === savedVersion && Boolean(bundle)
                && (!saveVerifier || api.isCurrent(savedPublication));
            preview = undefined;
            phase = "saved";
            step = reached = 3;
            failure = "";
            if (!available) { invalidateSavedReport(value.bundleId); return; }
            if (nodes) {
                const { el, button, saveHost } = nodes;
                const message = el("p", "report-save-success", "Saved on this device.");
                message.setAttribute("role", "status");
                saveHost.replaceChildren(message);
                const actions = el("div", "report-saved-actions");
                if (openSavedReport) actions.append(button("Open saved report", event => { if (currentSaved() && event.currentTarget.isConnected) openSavedReport(bundle, event.currentTarget); }, "primary"));
                if (!reportFirst) actions.append(button("Start a new report", () => clearSelection?.()));
                saveHost.append(actions);
                const downloads = el("div", "report-downloads saved-report-downloads");
                downloads.setAttribute("role", "group");
                downloads.setAttribute("aria-label", "Download saved files");
                const field = el("label", "saved-file-choice", "File"), select = el("select");
                select.setAttribute("aria-label", "Saved file");
                for (const name of Object.keys(value.files).sort((a, b) => Number(a === "coverage-and-redaction-manifest.json") - Number(b === "coverage-and-redaction-manifest.json"))) {
                    const option = el("option", "", fileLabel(name)); option.value = name; select.append(option);
                }
                const control = button("Download", async () => {
                    if (!currentSaved() || !control.isConnected || control.disabled) return;
                    const name = select.value;
                    control.disabled = select.disabled = true;
                    try { await downloadFile(bundle, name, currentSaved); }
                    catch (error) { if (currentSaved()) { failure = `WIRE couldn't download ${fileLabel(name)}: ${error.message.replace(/\.?$/, ".")} The saved report is unchanged. Choose Download to try again.`; paint(); } }
                    finally { if (currentSaved()) control.disabled = select.disabled = false; }
                });
                field.append(select); downloads.append(field, control);
                saveHost.append(downloads);
                nodes.saveActions.replaceChildren();
                for (const control of root.querySelectorAll("[data-review-control]")) control.disabled = true;
            }
            value = null;
            paint(true);
        },
    };
    return owner;
}
