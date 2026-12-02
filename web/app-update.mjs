const day = 24 * 60 * 60 * 1000;
export const receiptKey = "wire.app-update.expected";
const sha = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const asset = value => typeof value === "string" && /^\/assets\/client\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8,}\.js$/.test(value);
const phases = ["current", "available", "unknown", "checking", "preparing", "restarting", "error", "manual"];
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const validTicket = value => uuid(value?.observer) && Number.isSafeInteger(value.expires) && /^[a-f0-9]{64}$/.test(value.seal);
const manualOnly = state => state && (!state.supported || state.phase === "manual");
const checkingMessage = "Checking for updates";
const updatingMessage = "Updating WIRE. Back shortly.";
const minManualCheckMs = 3000;
const transportLost = error => error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error.name);
const validRelease = (release, commit) => release == null || release.commit === commit && sha(commit)
    && /^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(release.tag) && release.url === `https://github.com/likamrat/wire/releases/tag/${release.tag}`
    && typeof release.notes === "string" && release.notes.length <= 64000;
function decode(value) {
    if (!value || typeof value.supported !== "boolean" || typeof value.automatic !== "boolean"
        || !phases.includes(value.phase) || typeof value.message !== "string"
        || ![value.installed, value.candidate, value.dismissed].every(id => id === null || sha(id))
        || value.lastChecked !== null && (!Number.isFinite(value.lastChecked) || !Number.isFinite(new Date(value.lastChecked).getTime()))
        || value.nextAutoCheckAt !== undefined && (!Number.isSafeInteger(value.nextAutoCheckAt) || value.nextAutoCheckAt < 0)
        || value.discoveryTicket !== undefined && !validTicket(value.discoveryTicket)
        || value.installWhenSafeV1 !== undefined && typeof value.installWhenSafeV1 !== "boolean"
        || value.autoAttempted !== undefined && typeof value.autoAttempted !== "boolean"
        || value.deferredInstall !== undefined && (!uuid(value.deferredInstall?.operation) || !sha(value.deferredInstall.candidate)
            || typeof value.deferredInstall.message !== "string")
        || value.retryAt !== undefined && (!Number.isSafeInteger(value.retryAt) || !Number.isFinite(new Date(value.retryAt).getTime()))
        || value.packageVersion !== undefined && typeof value.packageVersion !== "string"
        || value.statusRevision !== undefined && (!Number.isSafeInteger(value.statusRevision) || value.statusRevision < 0)
        || !validRelease(value.availableRelease,value.candidate) || !validRelease(value.installedRelease,value.installed)
        || value.refusal !== undefined && (!uuid(value.refusal?.operation) || typeof value.refusal.message !== "string")
        || value.clientEntry !== undefined && !asset(value.clientEntry)) throw new Error("WIRE returned an unreadable update status.");
    return value;
}

/** Page-owned controls never renew a capability or replay an update command. */
export function mountAppUpdate({ capability, blocked, loadedEntry, runtimeId, formatChecked, openNotes, readDiscovery }) {
    const $ = id => document.getElementById(id);
    const dialog = $("appUpdateFence"), notice = $("appUpdateNotice"), manual = $("appUpdateCheck"), automatic = $("appUpdateAuto");
    const entry = new URL(loadedEntry);
    const fixed = { mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store" };
    let state, busy = false, expected, checkingRestart = false, allowReload = false, storageAvailable = true;
    let scheduleTimer, recoveryTimer, statusRetryDelay = 0, pendingPreference, restoring = false, feedback = "", result = "", success = "";
    let manualChecking = false, endCheckFeedback, openingStatusOnly = false, changingPreferences = false;
    let notesTag = null, notesText;
    let coordination = false, peerWatch, peerTimer, peerStatus;
    let panelVerified = false, unfinishedAtSuspension = "", restoredReceipt = false, lifetime = 0;
    let parked = false, presenceSequence = 0, checkingWake = false, wakeTimer;
    let originalBuild, discoveryTicket, observer, observedToken, deferredAccess, locallyDismissed, rejoining = false;
    let probing = false, nextProbe = 0, installWait = "", attemptedHere, announced;
    let guardingInput = false, readingConfirmed = false, workRequest, workSequence = 0, workModeSupported = false;
    let editingRequest, editFocus;
    const editStatus = $("appUpdateEditStatus");
    const automaticOffer = () => !observer && coordination && state?.automatic && state.installWhenSafeV1 === true
        && state.phase === "available" && state.availableRelease?.commit === state.candidate && sha(state.candidate)
        && !state.autoAttempted && attemptedHere !== state.candidate;
    function receipt(value) {
        if (value) sessionStorage.setItem(receiptKey, JSON.stringify(value));
        else sessionStorage.removeItem(receiptKey);
        expected = value;
    }
    function render() {
        const available = state?.supported && state.phase === "available" && sha(state.candidate) && state.candidate !== state.installed;
        const unconfirmed = state?.supported && state.phase === "error" && state.offerUnconfirmed === true && state.availableRelease
            && sha(state.candidate) && state.candidate !== state.installed;
        const offered = available || unconfirmed ? state.availableRelease : null, installed = state?.installedRelease;
        const shown = (available || unconfirmed) && state.candidate !== locallyDismissed;
        if (available && announced !== state.candidate) {
            announced = state.candidate; nextProbe = Date.now() + 5000;
        }
        for (const [id, release] of [["noticeReleaseNotes", shown && !success && !result && offered],["availableReleaseNotes",offered],["installedReleaseNotes",installed]]) {
            const link = $(id);
            link.hidden = !release;
            if (release) link.href = `/settings?section=release-notes&release=${release.tag}`;
            else link.removeAttribute("href");
        }
        if (notesTag !== null) {
            const record = [offered,installed].find(r=>r && r.tag===notesTag);
            $("releaseReaderVersion").textContent = record?.tag ?? "";
            $("releaseReaderStatus").textContent = record ? record === installed ? "Installed version" : unconfirmed ? "Previously verified release" : "Available update"
                : !state || state.phase === "checking" ? "Reading release information…" : "These notes are not available for this installation.";
            const github = $("releaseReaderGitHub"); github.hidden = !record;
            if (record) {
                github.href = record.url;
                github.querySelector("span").textContent = `Read ${record.tag} release notes on GitHub`;
            } else github.removeAttribute("href");
            const body = $("releaseNotesBody");
            if (notesText !== record?.notes) {
                body.replaceChildren(); notesText = record?.notes;
                let list;
                for (const line of (notesText ?? "").split(/\r?\n/)) {
                    if (!line.trim() || /^## What's new in v[\d.]+\s*$/i.test(line)) continue;
                    const bullet = /^[-*] (.+)/.exec(line), heading = /^#{1,6} (.+)/.exec(line);
                    if (!bullet) list = null;
                    if (bullet && !list) { list = document.createElement("ul"); body.append(list); }
                    const node = document.createElement(bullet ? "li" : heading ? "h3" : "p");
                    node.textContent = bullet?.[1] ?? heading?.[1] ?? line;
                    (list ?? body).append(node);
                }
            }
            $("releaseReaderApply").hidden = Boolean(observer) || !available || !record || record !== offered;
            $("releaseReaderApply").disabled = busy || Boolean(expected) || !panelVerified;
        }
        notice.toggleAttribute("data-install-result", Boolean(result));
        notice.inert = Boolean(expected) || !shown && !success && !result;
        if (!notice.inert) {
            notice.toggleAttribute("data-updated", Boolean(success));
            const heading = $("appUpdateHeading"), title = success || (result ? "Update not installed" : unconfirmed
                ? `Previously verified: WIRE ${offered.tag}` : offered ? `WIRE ${offered.tag} is available` : "WIRE update available");
            if (heading.textContent !== title) heading.textContent = title;
            const detail = $("appUpdateDetail");
            const description = success ? "" : result || feedback || (automaticOffer() ? installWait || "WIRE will install this update automatically once nothing is in progress."
                : observer ? "Finish your work and reopen WIRE to install the update."
                : unconfirmed ? "Check again in General before installing." : "Update and restart WIRE. Your saved data won’t change.");
            detail.hidden = !description;
            if (detail.textContent !== description) detail.textContent = description;
            $("appUpdateApply").hidden = Boolean(observer) || !available || !shown || Boolean(success);
        }
        $("settingsAppUpdate").hidden = Boolean(observer) || !available;
        for (const id of ["appUpdateApply", "settingsAppUpdate"]) $(id).disabled = busy || Boolean(expected) || !panelVerified;
        $("appUpdateDismiss").disabled = busy || Boolean(expected);
        $("appUpdateDismiss").setAttribute("aria-label", observer ? "Dismiss in this tab" : "Dismiss");
        const updating = ["preparing", "restarting", "checking"].includes(state?.phase);
        const manualMode = Boolean(manualOnly(state));
        manual.hidden = Boolean(observer) || manualMode || available;
        $("appUpdateGuide").hidden = !manualMode;
        $("appUpdateAutoRow").hidden = !state?.supported || manualMode;
        manual.disabled = Boolean(observer) || busy || Boolean(expected) || updating || manualMode;
        automatic.disabled = manual.disabled || !state?.supported;
        automatic.checked = !manualMode && (pendingPreference ?? state?.automatic === true);
        const checkHelp = state?.automatic && state.installWhenSafeV1 === true
            ? "Automatic installation is on. Turn this off to stop background checks and automatic installs."
            : "Check in the background. You can still check manually when this is off.";
        if ($("appUpdateAutoHelp").textContent !== checkHelp) $("appUpdateAutoHelp").textContent = checkHelp;
        const checking = feedback === checkingMessage || state?.phase === "checking";
        manual.setAttribute("aria-busy", String(manualChecking));
        manual.querySelector(".check-action-pending").hidden = !manualChecking;
        const status = feedback || (result ? `Update not installed. ${result}` : automaticOffer() && installWait ? installWait : checking ? checkingMessage
            : offered && available ? `WIRE ${offered.tag} is available.` : available ? "Update available." : manualMode ? "" : state?.message ?? "Reading update status…");
        const lastCheck = available || checking || state?.lastChecked == null ? "" : `${state.phase === "error" ? "Last successful check" : "Last checked"} ${formatChecked(state.lastChecked)}.`;
        const retry = !feedback && state?.phase === "error" && state.retryAt ? `Earliest retry: ${formatChecked(state.retryAt, true)}.` : "";
        const prior = unconfirmed && !checking ? `Previously verified: WIRE ${offered.tag}. Check again before installing.` : "";
        const observeHelp = observer && state ? "Reopen WIRE to install or change update settings." : "";
        const summary = [status, prior, retry, lastCheck, observeHelp].filter(Boolean).join(" "), line = $("appUpdateStatus");
        if (line.textContent !== summary) line.textContent = summary;
        line.hidden = !summary;
        $("appUpdateVersion").textContent = installed ? `WIRE ${installed.tag}` : state?.packageVersion ? `WIRE v${state.packageVersion}` : "WIRE";
    }
    async function post(action, fields = {}) {
        const response = await fetch("/api/app-update", { ...fixed, method: "POST",
            headers: { "Content-Type": "application/json", "X-Board-Capability": capability },
            body: JSON.stringify({ action, ...fields }), signal: AbortSignal.timeout(
                ["check", "auto-check"].includes(action) ? 100000 : ["apply", "auto-apply-v1"].includes(action) ? 20000 : 15000) });
        const value = await response.json();
        if (!response.ok) {
            const error = new Error(typeof value.error === "string" ? value.error : value.message || "WIRE could not complete this update request.");
            error.refused = response.status >= 400 && response.status < 500;
            error.expired = response.status === 403 && value.code === "session_expired";
            error.deferred = response.status === 409 && value.code === "wire_update_deferred";
            throw error;
        }
        return decode(value);
    }
    function schedule() {
        if (observer) return;
        clearTimeout(scheduleTimer);
        if (statusRetryDelay && !parked && !expected) {
            scheduleTimer = setTimeout(() => void run("status"), statusRetryDelay);
            return;
        }
        if (parked || !state?.supported || expected || manualOnly(state)) return;
        if (coordination) {
            guardReading();
            watchPeers();
        }
        if (["checking", "preparing", "restarting"].includes(state.phase)) scheduleTimer = setTimeout(() => void run("status"), 2500);
        else if (state.automatic) {
            // Older launchers do not advertise a deadline and still check daily.
            const delay = state.nextAutoCheckAt === undefined ? day : Math.max(1000, Math.min(day, state.nextAutoCheckAt - Date.now()));
            scheduleTimer = setTimeout(() => void run("auto-check"), delay);
        }
    }
    // The ordinary access transport has already qualified this new runtime.
    // Its read grant cannot manage updates. Only a fresh document at the
    // original address can join the replacement runtime as a browser panel.
    function observeAccess(value, token) {
        deferredAccess = { value, token };
        if (guardingInput && !busy && !parked && !expected && value.mode === "enforced"
            && value.readable && token && uuid(value.runtimeId) && value.runtimeId !== runtimeId && !readinessHold(true)) {
            // This original document had fenced new edits before losing contact.
            // Join through a fresh normal page; do not manufacture an Apply receipt.
            reopenParked(); return;
        }
        if (!readDiscovery || !originalBuild || !discoveryTicket || value.mode !== "enforced" || !uuid(value.runtimeId)
            || value.runtimeId === runtimeId || parked || expected || busy) return;
        if (rejoining && value.state?.wire === "signed-out") {
            rejoining = false; document.documentElement.inert = false;
        }
        if (rejoining && observer.runtimeId !== value.runtimeId) {
            // This already-fenced document slept through another replacement.
            // As on native wake, open a fresh shell, not a successful Apply receipt.
            if (value.readable && token) reopenParked();
            return;
        }
        if (!observer || observer.runtimeId !== value.runtimeId) {
            observer = { runtimeId:value.runtimeId, previousRuntime:runtimeId, build:originalBuild, clientEntry:entry.pathname, ...discoveryTicket };
            coordination = false; peerStatus = undefined;
            peerWatch?.abort(); clearTimeout(peerTimer);
            lifetime++; state = null; panelVerified = false; feedback = ""; success = result = "";
            observedToken = undefined; render();
        }
        if (observedToken === token) return;
        observedToken = token; clearTimeout(scheduleTimer);
        const current = observer, generation = ++lifetime;
        if (!value.readable || !token) { state = null; feedback = "Waiting for current WIRE access."; render(); return; }
        const read = async () => {
            let delay = 15000;
            try {
                const hold = rejoining ? "" : readinessHold(true);
                if (!hold) {
                    rejoining = true;
                    document.documentElement.inert = true;
                }
                const reply = await readDiscovery({ ...current, hold });
                if (generation !== lifetime) return;
                if (!hold) {
                    if (reply?.reopen !== true || reply.runtimeId !== current.runtimeId)
                        throw new Error("WIRE could not verify the reconnected view.");
                    reopenParked(); return;
                }
                const next = decode(reply);
                state = next; feedback = "";
                discoveryTicket = next.discoveryTicket;
                Object.assign(current,discoveryTicket);
                delay = next.automatic && next.nextAutoCheckAt ? Math.max(1000,Math.min(day,next.nextAutoCheckAt-Date.now())) : 300000;
            } catch (error) {
                if (generation !== lifetime) return;
                state = null; feedback = error.message;
                if ([403,404].includes(error.status) || error.reason === "wire_update_observer_ineligible") {
                    delay = null;
                    rejoining = false; document.documentElement.inert = false;
                }
            }
            render();
            if (delay !== null) scheduleTimer = setTimeout(read,delay);
        };
        void read();
    }
    async function readOpeningStatus(attempt = 0) {
        const generation = lifetime;
        await run("status", {}, true);
        if (generation !== lifetime || parked || expected) return;
        if (state?.supported && state.automatic) void run("auto-check");
        else if (!state && openingStatusOnly && attempt < 2) {
            // The host may have registered this document before its status reply was lost.
            // Retry only that read with the original capability, never an update command.
            scheduleTimer = setTimeout(() => void readOpeningStatus(attempt + 1), (attempt + 1) * 1000);
        }
    }
    function retryStatus() {
        if (state || busy || parked || expected) return;
        if (openingStatusOnly) void readOpeningStatus();
        else if (statusRetryDelay) void run("status");
    }
    async function run(action, fields, opening = false) {
        if (observer || parked || busy || expected || action === "auto-check" && (!state?.supported || !state.automatic || manualOnly(state))) return;
        const generation = lifetime;
        const previouslyVerified = panelVerified || statusRetryDelay > 0;
        openingStatusOnly = opening;
        const returnFocus = action === "check" && document.activeElement === manual;
        const previousCandidate = state?.candidate;
        manualChecking = action === "check";
        changingPreferences = action === "preferences";
        busy = true; feedback = ["check", "auto-check"].includes(action) ? checkingMessage : "";
        if (action === "preferences") { pendingPreference = fields.enabled; feedback = "Saving update preferences…"; }
        clearTimeout(scheduleTimer); render();
        const minimum = manualChecking && new Promise(resolve => {
            const timer = setTimeout(resolve, minManualCheckMs);
            endCheckFeedback = () => { clearTimeout(timer); resolve(); };
        });
        try {
            const next = await post(action, fields);
            if (minimum) await minimum;
            if (generation !== lifetime) return;
            openingStatusOnly = false;
            statusRetryDelay = 0;
            state = next;
            if (state.candidate !== previousCandidate || changingPreferences) installWait = "";
            if (next.supported && sha(next.installed)) originalBuild ??= next.installed;
            if (next.discoveryTicket) discoveryTicket = next.discoveryTicket;
            coordination ||= next.coordinated === true;
            workModeSupported ||= next.guardedReadingV1 === true;
            panelVerified = true;
            success = "";
            if (!["auto-check", "status"].includes(action) || state.candidate !== previousCandidate) result = "";
        } catch (error) {
            if (minimum) await minimum;
            if (generation !== lifetime) return;
            // Navigation may cancel the opening fetch before pagehide runs. A
            // refused/unreadable response, unlike transport loss, remains unverified.
            openingStatusOnly &&= transportLost(error);
            // Read back current state; never repeat a lost command.
            state = null;
            panelVerified = false;
            let readError = error;
            if (action !== "status") try {
                const next = await post("status");
                if (generation !== lifetime) return;
                state = next; panelVerified = true;
            } catch (failure) { readError = failure; }
            if (generation !== lifetime) return;
            // A registered view still owes a fresh vote after transport returns.
            // Retry only its status read, with its original grant, never the command.
            statusRetryDelay = !state && previouslyVerified && transportLost(readError)
                ? Math.min(15000, Math.max(1000, statusRetryDelay * 2)) : 0;
            feedback = error.refused ? error.message : "Update status could not be confirmed. Check again when WIRE is available.";
        } finally {
            pendingPreference = undefined;
            endCheckFeedback = undefined; manualChecking = changingPreferences = false;
            if (feedback === checkingMessage || feedback === "Saving update preferences…") feedback = "";
            busy = false;
            if (restoring) { restoring = false; state = null; void run("status"); }
            else if (generation === lifetime) {
                showPeerStatus();
                render(); schedule();
                if (deferredAccess) observeAccess(deferredAccess.value,deferredAccess.token);
                if (!expected && returnFocus && document.activeElement === document.body) {
                    const target = manual.hidden ? $("settingsAppUpdate") : manual;
                    if (target.checkVisibility() && !target.disabled) target.focus({ preventScroll: true });
                }
            }
        }
    }
    function fence(message, retry = false) {
        const heading = retry ? "Restart not confirmed" : message;
        const hint = retry ? message : "";
        if ($("appUpdateFenceTitle").textContent !== heading) $("appUpdateFenceTitle").textContent = heading;
        if ($("appUpdateHint").textContent !== hint) $("appUpdateHint").textContent = hint;
        $("appUpdateRecover").hidden = !retry;
        $("appUpdateActivity").hidden = retry;
        if (!dialog.open) dialog.showModal();
    }
    function reconnecting() {
        if (expected && dialog.open && $("appUpdateRecover").hidden) fence("Reconnecting to WIRE");
    }
    async function peerRequest(path, body, signal) {
        const response = await fetch("/api/app-update/" + path, { ...fixed, method: "POST", signal,
            headers: { "Content-Type": "application/json", "X-Board-Capability": capability }, body: JSON.stringify(body) });
        if (!response.ok) {
            const data = await response.json();
            throw Object.assign(new Error(typeof data.error === "string" ? data.error : "Update coordination is unavailable."), { status: response.status });
        }
        return response.json();
    }
    function readinessHold(auto = false) {
        const hold = reason(auto);
        if (hold) return hold.kind;
        return unfinishedAtSuspension || (!storageAvailable || changingPreferences ? "operation" : "");
    }
    // Install the input fence before telling this runtime that it need not wait for
    // the document. No editor contents, account identifiers or commands are sent.
    function guardReading() {
        if (!workModeSupported || readingConfirmed || workRequest || editingRequest || !panelVerified || expected || parked || rejoining || observer || busy || readinessHold(true)) return;
        // The user may still be on the control that just obtained permission.
        // Give that control its fresh gesture, without retaining its event or value.
        if (!guardingInput && editFocus && editFocus.deref() === document.activeElement) return;
        editFocus = undefined;
        if (!guardingInput) editStatus.hidden = true;
        guardingInput = true;
        const sequence = ++workSequence;
        workRequest = sequence;
        void peerRequest("work-mode", {mode:"reading", sequence}, AbortSignal.timeout(5000)).then(reply => {
            if (workSequence === sequence) readingConfirmed = reply.mode === "reading";
        }).catch(() => {
            // Ambiguous delivery: stay guarded. The next normal watch can confirm
            // reading mode; only an acknowledged edit grant can unlock input.
        }).finally(() => { if (workRequest === sequence) workRequest = null; });
    }
    function showEditStatus(text) {
        editStatus.textContent = text;
        editStatus.hidden = false;
    }
    // Admission changes permission, not application state. Never save an event,
    // typed value or callback to run after the network round trip.
    function allowEdit() {
        if (expected || parked || rejoining) return false;
        if (!guardingInput) { editFocus = undefined; return true; }
        if (editingRequest || observer) return false;
        const sequence = ++workSequence, generation = lifetime;
        const focus = document.activeElement;
        editFocus = focus && focus !== document.body ? new WeakRef(focus) : undefined;
        readingConfirmed = false;
        editingRequest = sequence;
        showEditStatus("Preparing to edit…");
        void peerRequest("work-mode", {mode:"editing", sequence}, AbortSignal.timeout(5000)).then(reply => {
            if (generation !== lifetime || sequence !== workSequence || expected || parked || rejoining || observer) return;
            if (reply.mode !== "editing") throw new Error("WIRE did not confirm editing permission.");
            guardingInput = readingConfirmed = false;
            for (const field of document.querySelectorAll("[data-update-readonly]")) {
                field.removeAttribute("data-update-readonly"); field.readOnly = false;
            }
            showEditStatus("Ready to edit.");
        }).catch(error => {
            if (generation === lifetime && sequence === workSequence && !expected)
                showEditStatus(error.status === 409 ? error.message : "Editing permission could not be confirmed. No change was made. Choose the control again to try.");
        }).finally(() => { if (editingRequest === sequence) editingRequest = null; });
        return false;
    }
    function protectEdit(event) {
        if (!guardingInput || expected || parked || rejoining) return;
        const control = event.target.closest?.("input:not([type=hidden]),textarea,select,[contenteditable=true],[data-update-edit],[data-select-id],[data-decision-action=commit]");
        if (!control || control.disabled || dialog.contains(control)) return;
        if (event.type === "focusin" && control.matches("input[type=date]")) return;
        const text = control.matches("textarea,input:not([type]),input:is([type=text],[type=search],[type=email],[type=url],[type=number],[type=date])");
        if (text && control.readOnly && !control.hasAttribute("data-update-readonly")) return;
        if (event.type === "keydown" && (event.key === "Tab" || event.key === "Escape" || event.ctrlKey || event.metaKey)) return;
        if (text && !control.readOnly) { control.readOnly = true; control.setAttribute("data-update-readonly", ""); }
        allowEdit();
        if (event.type === "focusin" || text && ["click","pointerdown"].includes(event.type)) return;
        event.preventDefault(); event.stopImmediatePropagation();
    }
    for (const type of ["focusin","pointerdown","click","keydown","beforeinput","input","compositionstart","paste","drop","change"])
        window.addEventListener(type, protectEdit, true);
    // Re-assess after a completed interaction, not merely because the tab went
    // quiet. Focus in an editor, unfinished owner work and uncertain receipts hold.
    for (const type of ["click", "keyup", "focusout", "change"]) window.addEventListener(type, () => {
        if (workModeSupported && !guardingInput) requestAnimationFrame(guardReading);
    }, true);
    function showPeerStatus() {
        if (!peerStatus || busy) return;
        const next = peerStatus;
        peerStatus = undefined;
        if (!panelVerified || !state || expected || parked || next.installed !== state.installed
            || next.statusRevision <= (state.statusRevision ?? 0)) return;
        const changedPreference = next.automatic !== state.automatic;
        if (next.candidate !== state.candidate) success = result = feedback = installWait = "";
        state = next;
        render();
        if (changedPreference) schedule();
    }
    const presence = sequence => fetch("/api/app-update/presence", { ...fixed, method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", "X-Board-Capability": capability },
        body: JSON.stringify({ runtimeId, sequence }), signal: AbortSignal.timeout(5000) });
    function reopenParked() {
        rejoining = false; parked = true;
        clearTimeout(scheduleTimer);
        void onWake();
    }
    function onFreeze(event) {
        if (!event.isTrusted || parked || !document.hidden || !panelVerified || !coordination || busy || expected
            || !uuid(runtimeId) || !sha(state?.installed) || readinessHold(true)) return;
        parked = true;
        document.documentElement.inert = true;
        clearTimeout(scheduleTimer); clearTimeout(peerTimer); peerTimer = undefined;
        peerWatch?.abort();
        // The browser can suspend JS before delivery. Only receipt on the server
        // removes the blocker; on resume we rejoin even if this reply was lost.
        void presence(++presenceSequence).catch(() => { /* Delivery unknown: rejoin on wake in either case. */ });
    }
    async function onWake() {
        if (!parked || checkingWake) return;
        clearTimeout(wakeTimer); checkingWake = true;
        if (presenceSequence % 2) presenceSequence++;
        try {
            const response = await fetch("/health", { ...fixed, signal: AbortSignal.timeout(4000) });
            const health = response.ok && await response.json();
            if (health?.service !== "workiq-evidence" || health.protocol !== 1 || !uuid(health.runtimeId)
                || !sha(health.build) || !asset(health.clientEntry)) throw Error("Unverified runtime");
            if (health.updating) { fence(updatingMessage); return; }
            if (health.runtimeId !== runtimeId) {
                // This view slept through the offer. Load the current document at its
                // original address; it must not manufacture an Apply/success receipt.
                allowReload = true; location.reload(); return;
            }
            const joined = await presence(presenceSequence);
            if (joined.status === 403) { allowReload = true; location.reload(); return; }
            if (!joined.ok || (await joined.json()).state !== "ready") { fence(updatingMessage); return; }
            parked = false;
            document.documentElement.inert = false;
            if (dialog.open) dialog.close();
            await run("status");
        } catch {
            if (parked) fence("Reconnecting to WIRE");
        } finally {
            checkingWake = false;
            if (parked && !allowReload) wakeTimer = setTimeout(onWake, 1000);
        }
    }
    document.addEventListener("freeze", onFreeze, { capture: true });
    document.addEventListener("resume", onWake, { capture: true });
    document.addEventListener("resume", retryStatus);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) retryStatus(); });
    window.addEventListener("online", retryStatus);
    // Reconsider on the existing panel watch, not a second release poll. This
    // probe does not fence any view; Save, Cancel and in-flight work stay usable.
    async function considerInstall() {
        if (!automaticOffer() || !panelVerified || parked || busy || expected || probing || Date.now() < nextProbe) return;
        nextProbe = Date.now() + 5000;
        const candidate = state.candidate, generation = lifetime;
        if (readinessHold(true)) {
            installWait = reason(true)?.message || "Waiting for unfinished work before installing."; render(); return;
        }
        probing = true;
        try {
            const check = await peerRequest("check-views", { hold: "", automatic: true }, AbortSignal.timeout(15000));
            if (generation !== lifetime || !automaticOffer() || parked || busy || expected || state.candidate !== candidate) return;
            if (check.readyToRestart !== true) { installWait = check.message; render(); return; }
            if (!readinessHold(true)) await apply(true);
        } catch (error) {
            if (generation === lifetime && !expected && automaticOffer()) {
                installWait = error.status === 409 ? "Waiting for WIRE to check for unfinished work." : "Waiting to confirm nothing is unfinished."; render();
            }
        } finally { probing = false; }
    }
    async function watchPeers() {
        if (parked || peerWatch || peerTimer || expected || !coordination || !panelVerified) return;
        guardReading();
        const controller = new AbortController(), generation = lifetime;
        peerWatch = controller;
        void considerInstall();
        let wait = 0;
        try {
            const statusRevision = peerStatus?.statusRevision ?? state?.statusRevision;
            const { candidate, operation, probe, status, automatic: auto } = await peerRequest("watch",
                statusRevision === undefined ? {} : { statusRevision }, AbortSignal.any([controller.signal, AbortSignal.timeout(26000)]));
            if (status && !candidate && !probe && !expected && generation === lifetime && !controller.signal.aborted) {
                const next = decode(status);
                if (next.statusRevision > statusRevision && next.supported && next.installed === state?.installed) {
                    peerStatus = next;
                    showPeerStatus();
                }
                return;
            }
            if (uuid(probe) && !candidate && !expected && generation === lifetime && !controller.signal.aborted) {
                await peerRequest("readiness", { probe, hold: readinessHold(auto === true) }, AbortSignal.timeout(5000));
                return;
            }
            if (!candidate || expected || generation !== lifetime || controller.signal.aborted) return;
            if (!sha(candidate) || !uuid(operation) || !sha(state?.installed) || !uuid(runtimeId) || entry.origin !== location.origin || !asset(entry.pathname)) return;
            let hold = readinessHold(auto === true);
            if (!hold) {
                try { receipt({ candidate, previous: state.installed, runtimeId, origin: location.origin, peer: true, operation, auto: auto === true }); }
                catch { hold = "operation"; }
            }
            if (!hold) {
                clearTimeout(scheduleTimer); restoredReceipt = false;
                fence(updatingMessage); render();
                hold = readinessHold(auto === true);
            }
            let acknowledgment;
            try { acknowledgment = await peerRequest("readiness", { operation, candidate, hold }, AbortSignal.timeout(5000)); }
            catch { if (expected) { await recover(); return; } throw new Error("Readiness was not confirmed."); }
            if (hold) {
                const message = typeof acknowledgment.message === "string" ? acknowledgment.message : "WIRE can't update while work is in progress in an open WIRE page. Finish or cancel it there, then choose Update and restart again.";
                if (expected) finish(message);
                else if (auto) { installWait = message; render(); }
                else { result = message; feedback = success = ""; render(); }
                wait = 1000; return;
            }
            await recover();
        } catch (error) {
            if (error.status === 403) coordination = false;
            wait = 1500;
        } finally {
            if (peerWatch === controller) peerWatch = null;
            if (!parked && !expected && generation === lifetime && coordination && !controller.signal.aborted) {
                peerTimer = setTimeout(() => { peerTimer = undefined; void watchPeers(); }, wait);
            }
        }
    }
    function finish(message, completed = false, deferred = false) {
        clearTimeout(recoveryTimer); receipt(null); allowReload = false;
        if (dialog.open) dialog.close();
        if (completed) { success = message; result = feedback = ""; }
        else if (deferred) {
            attemptedHere = undefined; nextProbe = Date.now() + 5000; installWait = message; result = success = feedback = "";
        } else { result = message; success = feedback = ""; }
        busy = false; render(); schedule();
    }
    // A replacement is verified in the fresh document, never by the old page that requested it.
    async function recover(attempt = 0, refusal = "", manualRead = false) {
        if (!expected || checkingRestart) return;
        const generation = lifetime, wanted = expected;
        checkingRestart = true; clearTimeout(recoveryTimer);
        if (restoredReceipt) fence("Checking version");
        else if (attempt === 0) fence(wanted.peer || state?.phase === "preparing" ? updatingMessage : "Checking update status");
        try {
            const response = await fetch("/health", { ...fixed, signal: AbortSignal.timeout(4000) });
            const health = response.ok && await response.json();
            const wire = health?.service === "workiq-evidence" && health.protocol === 1 && uuid(health.runtimeId)
                && sha(health.build) && asset(health.clientEntry) && wanted.origin === location.origin;
            if (wire && health.build === wanted.candidate && uuid(wanted.runtimeId) && health.runtimeId !== wanted.runtimeId) {
                if (restoredReceipt) {
                    if (runtimeId !== health.runtimeId || wanted.targetRuntime && wanted.targetRuntime !== health.runtimeId) {
                        fence("The runtime identity does not match this panel. Reopen WIRE at the same address to check the original update.", true); return;
                    }
                    if (entry.href !== location.origin + health.clientEntry || wanted.entry && wanted.entry !== health.clientEntry) {
                        fence("WIRE restarted, but this panel loaded a different browser build. Check the local build before reloading.", true); return;
                    }
                    let confirmed;
                    try { confirmed = await post("status"); }
                    catch {
                        fence("This panel could not verify the restart with its original permission. Reopen WIRE at the same address or check restart status.", true); return;
                    }
                    if (wanted !== expected || generation !== lifetime || !confirmed.supported || confirmed.installed !== wanted.candidate
                        || confirmed.clientEntry !== health.clientEntry || !["current", "available"].includes(confirmed.phase)) {
                        fence("Update status does not confirm the running build. Check restart status before continuing.", true); return;
                    }
                    state = confirmed; panelVerified = true; coordination ||= confirmed.coordinated === true;
                    workModeSupported ||= confirmed.guardedReadingV1 === true;
                    originalBuild = confirmed.installed; discoveryTicket = confirmed.discoveryTicket;
                    finish(confirmed.installedRelease ? `WIRE updated to ${confirmed.installedRelease.tag}` : confirmed.packageVersion ? `WIRE updated to v${confirmed.packageVersion}` : "WIRE updated", true);
                    return;
                }
                const file = await fetch(health.clientEntry, { ...fixed, signal: AbortSignal.timeout(4000) });
                if (file.ok && /(?:java|ecma)script/i.test(file.headers.get("Content-Type") || "")) {
                    receipt({ ...wanted, entry: health.clientEntry, targetRuntime: health.runtimeId });
                    fence("Opening WIRE");
                    allowReload = true; location.reload(); return;
                }
            }
            // A failed handoff can restart the previous build with new page capabilities.
            // Read the replacement's status in a fresh panel; never treat rollback as success.
            if (!restoredReceipt && wire && health.build === wanted.previous && health.runtimeId !== wanted.runtimeId) {
                allowReload = true; location.reload(); return;
            }
            const next = await post("status");
            state = next;
            if (next.phase === "restarting") fence("Restarting WIRE");
            if (next.phase === "preparing") fence(updatingMessage);
            if (wanted.auto && next.phase === "available" && next.deferredInstall?.candidate === wanted.candidate && !next.autoAttempted
                && wanted.operation === next.deferredInstall.operation && wire && health.runtimeId === runtimeId
                && health.build === wanted.previous && next.installed === wanted.previous) {
                finish(next.deferredInstall.message, false, true); return;
            }
            if (next.supported && wire && health.runtimeId === runtimeId && health.build === wanted.previous && next.installed === wanted.previous
                && (["error", "manual"].includes(next.phase) || (wanted.peer || refusal || manualRead) && !["preparing", "restarting"].includes(next.phase))) {
                const peerRefusal = wanted.peer && uuid(wanted.operation) && next.refusal?.operation === wanted.operation && next.refusal.message;
                finish(refusal || peerRefusal || ((manualRead || wanted.peer) && next.phase === "available" ? "WIRE is not updating. The selected build was not installed." : next.message),
                    false, Boolean(peerRefusal && next.refusal.deferred));
                return;
            }
        } catch { reconnecting(); } // Keep checking health without renewing the old panel capability.
        finally { checkingRestart = false; }
        if (attempt < 45) recoveryTimer = setTimeout(() => void recover(attempt + 1, refusal), Math.min(5000, (attempt + 1) * 1000));
        else fence("The restart is not confirmed. Check the original update’s status; do not run Update again.", true);
    }
    function reason(auto = false) {
        try { return blocked(auto); }
        catch { return { kind: "operation", message: "WIRE couldn't check whether this page has unfinished work, so it didn't update. Reload the page, then choose Update and restart again." }; }
    }
    async function apply(auto = false) {
        if (busy || expected || !panelVerified || !state?.supported || state.phase !== "available" || !sha(state.candidate)) return;
        success = "";
        const candidate = state.candidate, hold = reason(auto);
        if (hold || unfinishedAtSuspension) {
            const message = hold?.message || "This panel had unfinished work when it was suspended. Resolve it before updating manually.";
            if (auto) installWait = message; else result = message;
            render(); return;
        }
        if (!uuid(runtimeId) || !sha(state.installed) || entry.origin !== location.origin || !asset(entry.pathname)) {
            result = "This panel cannot verify its installed build. Reopen WIRE at its original address before updating."; render(); return;
        }
        busy = true; feedback = result = ""; clearTimeout(scheduleTimer);
        try {
            if (!storageAvailable) throw new Error();
            restoredReceipt = false;
            receipt({ candidate, previous: state.installed, runtimeId, origin: location.origin, auto });
        } catch {
            busy = false; result = "Allow session storage so WIRE can verify the restart. Nothing was started."; render(); schedule(); return;
        }
        fence(updatingMessage); render();
        // Opening a modal moves focus synchronously. Recheck after blur/change handlers have run.
        const lastMinute = reason(auto);
        if (lastMinute) { finish(lastMinute.message, false, auto); return; }
        try {
            if (auto) attemptedHere = candidate;
            state = await post(auto ? "auto-apply-v1" : "apply", { candidate });
            if (auto && uuid(state.operation)) receipt({ ...expected, operation: state.operation });
            if (["manual", "error"].includes(state.phase) || state.phase === "available") { finish(state.message); return; }
        } catch (error) {
            if (auto && error.deferred) { finish(error.message, false, true); return; }
            if (error.expired) { state = null; finish("This panel’s update permission expired. Reopen WIRE. No update was started."); return; }
            if (error.refused) { await recover(0, error.message); return; }
        }
        await recover();
    }
    dialog.addEventListener("cancel", event => event.preventDefault());
    for (const type of ["click", "auxclick", "keydown", "pointerdown", "beforeinput", "input", "change", "paste", "drop", "submit"]) {
        window.addEventListener(type, event => {
            if (parked || rejoining || expected && !dialog.contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
        }, true);
    }
    window.addEventListener("beforeunload", event => { if (expected && !allowReload) { event.preventDefault(); event.returnValue = ""; } });
    // Capture before private owners withdraw and clear their in-memory state. Never
    // release an unfinished panel, a bfcache entry or a replacement runtime's grant.
    window.addEventListener("pagehide", event => {
        const opening = lifetime === 0 && openingStatusOnly && !panelVerified;
        lifetime++;
        peerStatus = undefined;
        endCheckFeedback?.();
        peerWatch?.abort(); clearTimeout(peerTimer); peerTimer = undefined;
        clearTimeout(scheduleTimer);
        const hold = reason();
        const unfinished = Boolean(changingPreferences || expected || hold);
        if (observer) {
            observedToken = undefined;
            if (event.persisted || parked || rejoining || unfinished || unfinishedAtSuspension) return;
            void fetch("/api/app-update/release-panel", { ...fixed, method:"POST", keepalive:true, body:"{}",
                headers:{"Content-Type":"application/json","X-Board-Capability":observer.observer} }).catch(() => {});
            return;
        }
        if (event.persisted) { unfinishedAtSuspension ||= hold?.kind || (unfinished ? "operation" : ""); panelVerified = false; return; }
        if ((!opening && (!panelVerified || !state)) || !uuid(runtimeId) || !storageAvailable || unfinished || unfinishedAtSuspension) return;
        // A manual installation has no updater interlock to release.
        const releasePath = opening || state.supported ? "/api/app-update/release-panel" : "/api/session/release";
        void fetch(releasePath, {
            ...fixed, method: "POST", keepalive: true, body: JSON.stringify(opening ? { startingRuntime: runtimeId } : {}),
            headers: { "Content-Type": "application/json", "X-Board-Capability": capability },
        }).catch(() => {});
    }, true);
    window.addEventListener("pageshow", event => {
        if (event.persisted && parked) { void onWake(); return; }
        if (event.persisted && !expected) {
            state = null; render();
            if (busy) restoring = true;
            else void run("status");
        }
    });
    for (const id of ["appUpdateApply", "settingsAppUpdate", "releaseReaderApply"]) $(id).addEventListener("click", () => void apply());
    for (const id of ["noticeReleaseNotes","availableReleaseNotes","installedReleaseNotes"]) $(id).addEventListener("click", e => {
        if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        const record = id === "installedReleaseNotes" ? state?.installedRelease : state?.availableRelease;
        if (record && !expected) {
            $(id).focus({preventScroll:true});
            openNotes(record.tag, id);
        }
    });
    $("appUpdateRecover").addEventListener("click", () => void recover(0, "", true));
    $("appUpdateDismiss").addEventListener("click", () => {
        if (success || result && state?.phase !== "available") {
            const focused = success && document.activeElement === $("appUpdateDismiss");
            success = result = ""; render();
            if (focused) {
                const target = !notice.inert ? $("appUpdateApply") : manual.checkVisibility() ? manual : $("pageTitle");
                (target.checkVisibility() ? target : $("main")).focus({ preventScroll: true });
            }
        }
        else if (state?.candidate) {
            const focused = document.activeElement === $("appUpdateDismiss");
            locallyDismissed = state.candidate; result = ""; render();
            if (focused && notice.inert)
                ($("settingsAppUpdate").checkVisibility() ? $("settingsAppUpdate") : $("pageTitle")).focus({ preventScroll: true });
        }
    });
    manual.addEventListener("click", () => {
        if (!busy && !state && openingStatusOnly) void readOpeningStatus();
        else void run(state?.supported ? "check" : "status");
    });
    automatic.addEventListener("change", () => void run("preferences", { enabled: automatic.checked }));
    try {
        const saved = sessionStorage.getItem(receiptKey);
        if (saved) {
            const data = JSON.parse(saved);
            if (!sha(data?.candidate) || !uuid(data.runtimeId) || !sha(data.previous) || data.origin !== location.origin) throw new Error();
            expected = data; restoredReceipt = true;
        }
    } catch { storageAvailable = false; }
    if (expected) void recover();
    else {
        if (dialog.open) dialog.close();
        void readOpeningStatus();
    }
    return {
        render, observeAccess, allowEdit,
        showNotes(tag) { notesTag = tag; if (tag !== null) render(); },
        reconnecting,
        locked: () => parked || rejoining || Boolean(expected),
        beforeOwnerRetirement() {
            unfinishedAtSuspension ||= reason(true)?.kind || (changingPreferences ? "operation" : "");
            if (editingRequest) { workSequence++; editingRequest = null; }
            editFocus = undefined;
            editStatus.hidden = true;
        },
    };
}
