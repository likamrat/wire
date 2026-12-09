import { createUnsavedEdits } from "./unsaved-edits.mjs";
import { createToastTimer } from "./toast.mjs";

const day = 24 * 60 * 60 * 1000;
export const receiptKey = "wire.app-update.expected";
const freshNotesKey = "wire.app-update.fresh-notes";
const sha = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const asset = value => typeof value === "string" && /^\/assets\/client\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8,}\.js$/.test(value);
const phases = ["current", "available", "unknown", "checking", "preparing", "restarting", "error", "manual"];
const steps = ["waiting", "installing", "finishing", "restarting"];
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const validTicket = value => uuid(value?.observer) && Number.isSafeInteger(value.expires) && /^[a-f0-9]{64}$/.test(value.seal);
const manualOnly = state => state && (!state.supported || state.phase === "manual");
const checkingMessage = "Checking for updates";
const waitingForCheck = "WIRE starts the update when this check finishes.";
const minManualCheckMs = 3000;
const renewalKey = "wire.app-update.renewal";
const lapsedMessage = "This page's update connection expired. Reload the page to check for updates; your unsaved changes are kept.";
const transportLost = error => error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error.name);
const validRelease = (release, commit) => release == null || release.commit === commit && sha(commit)
    && /^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(release.tag) && release.url === `https://github.com/likamrat/wire/releases/tag/${release.tag}`
    && typeof release.notes === "string" && release.notes.length <= 64000
    && (release.notesUnavailable === undefined || typeof release.notesUnavailable === "string" && release.notesUnavailable.length <= 300);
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
        || value.operation !== undefined && !uuid(value.operation)
        || value.updateStage !== undefined && (!steps.includes(value.updateStage?.step)
            || value.updateStage.waitingFor !== undefined && (typeof value.updateStage.waitingFor !== "string" || value.updateStage.waitingFor.length > 120))
        || value.draftScope !== undefined && !/^[a-f0-9]{64}$/.test(value.draftScope)
        || value.clientEntry !== undefined && !asset(value.clientEntry)) throw new Error("WIRE returned an unreadable update status.");
    return value;
}
// The title names only a stage WIRE has confirmed. The line beneath it changes
// every few seconds so a long stage visibly continues; it never claims progress.
export const progressLineMs = 6000;
// Each step in the row stays at least this long, even when WIRE moves on sooner, so
// the steps advance at one steady, readable pace.
export const stageMinimumMs = 5000;
// A second message within the same step (Reconnecting, then Opening) shares that
// step's time but stays readable on its own.
export const sameStepMinimumMs = 2500;
// "WIRE updated" leaves by itself once read: longer when it also says edits are back.
export const updatedNoticeMs = 8000;
const slowStageMs = 120000;
const savedData = "Your saved activity, reports and settings don't change.";
const stages = {
    starting: { title: "Starting the update", step: 0, lines: ["WIRE checks for unfinished work first.", savedData] },
    restarting: { title: "Restarting WIRE", step: 2, lines: ["The new version is starting at the same address.", "This page reconnects on its own. Keep it open.", savedData] },
    reconnecting: { title: "Reconnecting to WIRE", step: 3, lines: ["WIRE is briefly offline while the new version starts.", "This page reconnects on its own. Keep it open.", savedData],
        slow: "Still reconnecting. If WIRE doesn't come back, this page says what to do." },
    opening: { title: "Opening WIRE", step: 3, lines: ["WIRE is back. Loading it in this page."] },
    verifying: { title: "Checking the new version", step: 4, lines: ["WIRE confirms which version is running before you continue.", savedData] },
};
const ready = tag => ({ title: tag ? `WIRE ${tag} is ready` : "WIRE is ready", step: 5, lines: ["Your saved activity, reports and settings are unchanged."] });
const installing = tag => ({ title: tag ? `Installing WIRE ${tag}` : "Installing the update", step: 1,
    lines: ["WIRE keeps running until it restarts.", "WIRE is downloading and building the new version on this computer.", "This can take a few minutes.", savedData],
    slow: "Still installing. Some updates take longer." });
// Release notes are publisher-written Markdown. Inside each line, **bold**, *italics* or
// _italics_, `code` and http(s) [links](…) become elements; everything else, HTML
// included, stays literal text. An underscore inside a word (snake_case) stays literal.
const inlineMark = /\\([\\`*_[\]()#+\-.!])|\*\*(?=\S)(.+?)(?<=\S)\*\*|\*(?=[^\s*])(.+?)(?<=[^\s*])\*|(?<!\w)_(?=[^\s_])(.+?)(?<=[^\s_])_(?!\w)|`([^`\n]+)`|(!?)\[([^\]\n]+)\]\(([^)\s]+)\)/g;
function inlineNotes(parent, text) {
    let at = 0;
    for (const match of text.matchAll(inlineMark)) {
        const [whole, escaped, strong, starred, underscored, code, image, label, href] = match;
        parent.append(text.slice(at, match.index));
        at = match.index + whole.length;
        if (escaped) parent.append(escaped);
        else if (strong) parent.append(inlineNotes(document.createElement("strong"), strong));
        else if (starred || underscored) parent.append(inlineNotes(document.createElement("em"), starred ?? underscored));
        else if (code) parent.append(Object.assign(document.createElement("code"), { textContent: code }));
        else {
            let url = null;
            try { url = new URL(href); } catch { /* shown as its label */ }
            // Images aren't loaded; their description stands in.
            if (image || !["http:", "https:"].includes(url?.protocol)) { parent.append(inlineNotes(document.createDocumentFragment(), label)); continue; }
            const link = Object.assign(document.createElement("a"), { href: url.href, target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
            parent.append(inlineNotes(link, label));
        }
    }
    parent.append(text.slice(at));
    return parent;
}
// Items are "- ", "* ", "+ " or "1. "; an indented line continues the item above it.
function appendNotes(body, text) {
    const blocks = [];
    for (const line of (text ?? "").split(/\r?\n/)) {
        if (!line.trim() || /^## What's new in v[\d.]+\s*$/i.test(line)) continue;
        const entry = /^ {0,3}(?:[-*+]|(\d{1,9})[.)]) +(\S.*)$/.exec(line), heading = /^#{1,6} (.+)/.exec(line), last = blocks.at(-1);
        if (entry) {
            const ordered = entry[1] !== undefined;
            if (last?.items && last.ordered === ordered) last.items.push(entry[2]);
            else blocks.push({ ordered, start: Number(entry[1] ?? 1), items: [entry[2]] });
        } else if (last?.items && /^(?: {2,}|\t)\S/.test(line)) last.items[last.items.length - 1] += " " + line.trim();
        else blocks.push({ tag: heading ? "h3" : "p", text: heading?.[1] ?? line });
    }
    for (const block of blocks) {
        if (!block.items) { body.append(inlineNotes(document.createElement(block.tag), block.text)); continue; }
        const list = document.createElement(block.ordered ? "ol" : "ul");
        if (block.ordered && block.start !== 1) list.start = block.start;
        for (const item of block.items) list.append(inlineNotes(document.createElement("li"), item));
        body.append(list);
    }
    return body;
}
// The restart's real stage, as the runtime reports it.
function progress(value) {
    if (!value || !["preparing", "restarting"].includes(value.phase)) return null;
    const { step, waitingFor } = value.updateStage ?? {};
    if (step === "waiting") return { title: `Waiting for ${waitingFor}`, step: 0, lines: ["WIRE installs the update as soon as it finishes.",
        "Nothing is installed yet. WIRE is still running this version.", "If it's still running after 10 minutes, WIRE keeps this version and says why.", savedData] };
    if (step === "finishing") return { title: `Finishing ${waitingFor}`, step: 2, lines: ["WIRE restarts as soon as it finishes.", "Nothing new starts until WIRE reopens.", savedData] };
    if (step === "restarting" || value.phase === "restarting") return stages.restarting;
    return installing(value.availableRelease?.tag);
}

/**
 * One Update click installs once for every view of this WIRE. No view is asked
 * for permission: each keeps its own unsaved edits and follows the restart.
 * Page-owned controls never renew a capability or replay an update command. A page
 * whose grant lapsed reloads to get a new one (see renewPage).
 */
export function mountAppUpdate({ capability, currentCapability, blocked, unsavedAreas = () => [], loadedEntry, runtimeId, formatChecked, openNotes, problemMessage }) {
    const $ = id => document.getElementById(id);
    const dialog = $("appUpdateFence"), notice = $("appUpdateNotice"), manual = $("appUpdateCheck"), automatic = $("appUpdateAuto");
    const entry = new URL(loadedEntry);
    const fixed = { mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store" };
    let state, busy = false, quiet = false, expected, checkingRestart = false, allowReload = false, storageAvailable = true;
    let scheduleTimer, recoveryTimer, statusRetryDelay = 0, pendingPreference, restoring = false, feedback = "", result = "", success = "";
    let manualChecking = false, endCheckFeedback, openingStatusOnly = false, changingPreferences = false;
    let notesTag = null, notesText;
    // A refused update permission stops only this page's peer watch; coordination still makes it follow a restart.
    let coordination = false, peerWatch, peerTimer, peerStatus, peersRefused = false;
    // The tab holding the shared update watch keeps its lock's release here; others keep a queued request.
    let leading, leadRequest, peerChannel;
    const sharedPeers = typeof BroadcastChannel === "function" && typeof navigator.locks?.request === "function";
    let panelVerified = false, restoredReceipt = false, lifetime = 0, following = false, restoredNote = "", fadeTimer;
    let locallyDismissed, attemptedHere, announced, installWait = "", nextAutomatic = 0, checkAfterRenewal = false;
    // A user action waits for a background read instead of being dropped.
    let shownBusy = false, settled = Promise.resolve(), seenGeneration, stillChecking = false, applyAfterCheck;
    // Edits from another account, sign-in or source are discarded without comment.
    const unsaved = createUnsavedEdits({ areas: unsavedAreas, ready: () => !dialog.open, onRestored({ restored, missing }) {
        restoredNote = missing ? `${restored} unsaved ${restored === 1 ? "change is" : "changes are"} back. ${missing} couldn't be placed because ${missing === 1 ? "its field isn't" : "their fields aren't"} available now; ${missing === 1 ? "it stays" : "they stay"} saved in this tab.`
            : restored === 1 ? "Your unsaved change is back. Save or cancel it." : "Your unsaved changes are back. Save or cancel them.";
        render(); fadeLater();
    } });
    const automaticOffer = () => coordination && !peersRefused && state?.automatic && state.installWhenSafeV1 === true
        && state.phase === "available" && state.availableRelease?.commit === state.candidate && sha(state.candidate)
        && !state.autoAttempted && attemptedHere !== state.candidate;
    function receipt(value) {
        if (value) sessionStorage.setItem(receiptKey, JSON.stringify(value));
        else sessionStorage.removeItem(receiptKey);
        expected = value;
    }
    // After an update, the installed notes stay highlighted until they're opened once.
    function freshNotes(tag) {
        try {
            if (tag === undefined) return localStorage.getItem(freshNotesKey);
            if (tag) localStorage.setItem(freshNotesKey, tag); else localStorage.removeItem(freshNotesKey);
        } catch { /* Without storage the pill stays neutral. */ }
        return null;
    }
    function render() {
        const available = state?.supported && state.phase === "available" && sha(state.candidate) && state.candidate !== state.installed;
        const unconfirmed = state?.supported && state.phase === "error" && state.offerUnconfirmed === true && state.availableRelease
            && sha(state.candidate) && state.candidate !== state.installed;
        const offered = available || unconfirmed ? state.availableRelease : null, installed = state?.installedRelease;
        const shown = (available || unconfirmed) && state.candidate !== locallyDismissed;
        if (available && announced !== state.candidate) {
            announced = state.candidate; nextAutomatic = Date.now() + 5000;
        }
        for (const [id, release] of [["noticeReleaseNotes", success ? installed : shown && !result && offered],["availableReleaseNotes",offered],["installedReleaseNotes",installed]]) {
            const link = $(id);
            link.hidden = !release;
            if (release) link.href = `/settings?section=release-notes&release=${release.tag}`;
            else link.removeAttribute("href");
            if (id === "installedReleaseNotes") {
                const fresh = Boolean(release) && freshNotes() === release.tag;
                link.toggleAttribute("data-fresh", fresh);
                const label = fresh ? `What's new in ${release.tag}` : "Release notes";
                if (link.textContent !== label) link.textContent = label;
            }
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
            // Missing notes explain themselves; the exact release link stays beneath.
            const missing = record && !record.notes.trim() ? { what: `WIRE couldn't get the ${record.tag} release notes.`,
                why: record.notesUnavailable ?? "GitHub didn't return them when WIRE checked.",
                next: "Read them on GitHub below. WIRE tries again in a few minutes.", tone: "unknown" } : null;
            const shownText = missing ? [missing.what, missing.why, missing.next].join(" ") : record?.notes;
            if (notesText !== shownText) {
                body.replaceChildren(); notesText = shownText;
                if (missing) {
                    let note;
                    try { note = problemMessage(missing); }
                    catch { note = document.createElement("p"); note.textContent = shownText; }
                    body.append(note);
                }
                // Items are "- ", "* ", "+ " or "1. "; an indented line continues the item above it.
                appendNotes(body, missing ? "" : notesText);
            }
            $("releaseReaderApply").hidden = !available || !record || record !== offered;
            $("releaseReaderApply").disabled = shownBusy || Boolean(expected) || !panelVerified;
            $("releaseReaderApply").ariaDisabled = stillChecking ? "true" : null;
        }
        notice.toggleAttribute("data-install-result", Boolean(result));
        notice.inert = Boolean(expected) || !shown && !success && !result;
        if (!notice.inert) {
            notice.removeAttribute("data-fading");
            notice.toggleAttribute("data-updated", Boolean(success));
            const heading = $("appUpdateHeading"), title = success || (result ? "Update not installed" : unconfirmed
                ? `Previously verified: WIRE ${offered.tag}` : offered ? `WIRE ${offered.tag} is available` : "WIRE update available");
            if (heading.textContent !== title) heading.textContent = title;
            const detail = $("appUpdateDetail");
            const description = success ? restoredNote : result || feedback || (applyAfterCheck ? waitingForCheck : automaticOffer() ? installWait || "WIRE installs this update automatically."
                : unconfirmed ? "Check again in General before installing." : "Update and restart WIRE. Your saved data won’t change.");
            detail.hidden = !description;
            if (detail.textContent !== description) detail.textContent = description;
            // "WIRE updated" is one line with What's new; the installed notes open in full from there.
            notice.dataset.layout = success && !description ? "inline" : "stacked";
            $("appUpdateApply").hidden = !available || !shown || Boolean(success);
        }
        $("settingsAppUpdate").hidden = !available;
        for (const id of ["appUpdateApply", "settingsAppUpdate"]) {
            $(id).disabled = shownBusy || Boolean(expected) || !panelVerified;
            // Disabling would move focus off the offer; Update waits for the check instead.
            $(id).ariaDisabled = stillChecking ? "true" : null;
        }
        $("appUpdateDismiss").disabled = shownBusy || Boolean(expected);
                const updating = ["preparing", "restarting", "checking"].includes(state?.phase);
        const manualMode = Boolean(manualOnly(state));
        manual.hidden = manualMode || available;
        $("appUpdateGuide").hidden = !manualMode;
        $("appUpdateAutoRow").hidden = !state?.supported || manualMode;
        manual.disabled = shownBusy || Boolean(expected) || updating || manualMode;
        automatic.disabled = manual.disabled || !state?.supported;
        automatic.checked = !manualMode && (pendingPreference ?? state?.automatic === true);
        const checkHelp = state?.automatic && state.installWhenSafeV1 === true
            ? "Automatic installation is on. Turn this off to stop background checks and automatic installs."
            : "Check in the background. You can still check manually when this is off.";
        if ($("appUpdateAutoHelp").textContent !== checkHelp) $("appUpdateAutoHelp").textContent = checkHelp;
        const checking = feedback === checkingMessage || state?.phase === "checking" || stillChecking;
        manual.setAttribute("aria-busy", String(manualChecking));
        manual.querySelector(".check-action-pending").hidden = !manualChecking;
        const status = feedback || (result ? `Update not installed. ${result}` : applyAfterCheck ? waitingForCheck : automaticOffer() && installWait ? installWait : checking ? checkingMessage
            : offered && available ? `WIRE ${offered.tag} is available.` : available ? "Update available." : manualMode ? "" : state?.message ?? "Reading update status…");
        const lastCheck = available || checking || state?.lastChecked == null ? "" : `${state.phase === "error" ? "Last successful check" : "Last checked"} ${formatChecked(state.lastChecked)}.`;
        const retry = !feedback && state?.phase === "error" && state.retryAt ? `Earliest retry: ${formatChecked(state.retryAt, true)}.` : "";
        const prior = unconfirmed && !checking ? `Previously verified: WIRE ${offered.tag}. Check again before installing.` : "";
        const summary = [status, prior, retry, lastCheck].filter(Boolean).join(" "), line = $("appUpdateStatus");
        if (line.textContent !== summary) line.textContent = summary;
        line.hidden = !summary;
        $("appUpdateVersion").textContent = installed ? `WIRE ${installed.tag}` : state?.packageVersion ? `WIRE v${state.packageVersion}` : "WIRE";
        const restoredLine = !success ? restoredNote : "", noteHost = $("appUpdateEditStatus");
        if (noteHost) {
            noteHost.hidden = !restoredLine;
            if (noteHost.textContent !== restoredLine) noteHost.textContent = restoredLine;
        }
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
            throw error;
        }
        const next = decode(value);
        if (next.draftScope) unsaved.bind(next.draftScope);
        // Signed out: the runtime offers no scope, so nothing typed so far is kept.
        else if (["status", "auto-check", "check", "preferences"].includes(action)) unsaved.withdraw();
        return next;
    }
    function schedule() {
        clearTimeout(scheduleTimer);
        if (statusRetryDelay && !expected) {
            scheduleTimer = setTimeout(() => void run("status"), statusRetryDelay);
            return;
        }
        if (!state?.supported || expected || manualOnly(state)) return;
        if (coordination) watchPeers();
        if (stillChecking || ["checking", "preparing", "restarting"].includes(state.phase)) scheduleTimer = setTimeout(() => void run("status"), 2500);
        else if (state.automatic) {
            // Older launchers do not advertise a deadline and still check daily.
            const delay = state.nextAutoCheckAt === undefined ? day : Math.max(1000, Math.min(day, state.nextAutoCheckAt - Date.now()));
            scheduleTimer = setTimeout(() => void run("auto-check"), delay);
        }
    }
    async function health() {
        const response = await fetch("/health", { ...fixed, signal: AbortSignal.timeout(4000) });
        const value = response.ok && await response.json();
        if (value?.service !== "workiq-evidence" || value.protocol !== 1 || !uuid(value.runtimeId)) throw new Error("Unverified runtime");
        return value;
    }
    // A view that slept, lost its connection or missed the announcement follows
    // whatever is running now. Its unsaved edits are already in its own storage.
    async function followRestart() {
        // A directly launched copy has no updater; its pages reconnect in place.
        if (!coordination || following || expected || allowReload || !uuid(runtimeId)) return;
        following = true;
        try {
            for (let attempt = 0; ; attempt++) {
                let current;
                try { current = await health(); }
                catch { if (attempt === 0 && !dialog.open) return; fence(stages.reconnecting); }
                if (current && current.runtimeId !== runtimeId) {
                    unsaved.preserve();
                    fence(stages.opening);
                    await paced();
                    allowReload = true; location.reload(); return;
                }
                if (current && !current.updating) {
                    if (dialog.open && !expected) dialog.close();
                    if (attempt) void run("status");
                    return;
                }
                if (current?.updating) fence(progress(state) ?? installing());
                await new Promise(resolve => setTimeout(resolve, Math.min(5000, 1000 + attempt * 250)));
            }
        } finally { following = false; }
    }
    // WIRE retires a page's update permission after 30 unused minutes, for example
    // while the computer sleeps. Only loading the page issues a new one; the page's
    // renewed data connection never carries update control. So the page reloads in
    // place, keeping unsaved edits, and runs a Check that WIRE refused unread.
    let lapsed = false, renewing = false;
    async function renewPage(check = false) {
        if (renewing || expected || allowReload) return renewing;
        lapsed = true;
        let current;
        try { current = await health(); } catch { return false; }
        if (current.runtimeId !== runtimeId) { void followRestart(); return false; }
        let last = 0;
        try { last = JSON.parse(sessionStorage.getItem(renewalKey) ?? "null")?.at ?? 0; } catch { /* treated as none */ }
        // Once a minute at most, and never over an open dialog or an edit a reload would interrupt.
        if (expected || allowReload || dialog.open || !storageAvailable || Date.now() - last < 60000 || reason(true)) return false;
        try { sessionStorage.setItem(renewalKey, JSON.stringify({ at: Date.now(), check })); } catch { return false; }
        renewing = true;
        unsaved.flush(); allowReload = true; location.reload();
        return true;
    }
    async function readOpeningStatus(attempt = 0) {
        const generation = lifetime;
        await run("status", {}, true);
        if (generation !== lifetime || expected) return;
        if (state?.supported && checkAfterRenewal) { checkAfterRenewal = false; void run("check"); }
        else if (state?.supported && state.automatic) void run("auto-check");
        else if (!state && openingStatusOnly && attempt < 2) {
            // The host may have answered this document before its reply was lost.
            // Retry only that read with the original capability, never an update command.
            scheduleTimer = setTimeout(() => void readOpeningStatus(attempt + 1), (attempt + 1) * 1000);
        }
    }
    function retryStatus() {
        if (expected) return;
        if (lapsed) { void renewPage(); return; }
        void followRestart();
        if (state || busy) return;
        if (openingStatusOnly) void readOpeningStatus();
        else if (statusRetryDelay) void run("status");
    }
    // A check that is still running doesn't withdraw the offer this view shows; its answer does.
    function adopt(next, background) {
        stillChecking = background && next.phase === "checking" && state?.phase === "available" && next.installed === state.installed;
        if (!stillChecking) state = next;
    }
    // An Update chosen during the check runs once it confirms the same release.
    function resumeApply() {
        if (!applyAfterCheck || stillChecking || busy) return;
        const wanted = applyAfterCheck;
        applyAfterCheck = undefined;
        if (state?.phase === "available" && state.candidate === wanted) void apply();
        else render();
    }
    async function run(action, fields, opening = false) {
        const background = ["status", "auto-check"].includes(action);
        if (busy && quiet && !background) { await settled; if (busy) return; }
        if (busy || expected || action === "auto-check" && (!state?.supported || !state.automatic || manualOnly(state))) return;
        const done = Promise.withResolvers(); settled = done.promise;
        const generation = lifetime;
        const previouslyVerified = panelVerified || statusRetryDelay > 0;
        openingStatusOnly = opening;
        const returnFocus = action === "check" && document.activeElement === manual;
        const previousCandidate = state?.candidate;
        manualChecking = action === "check";
        changingPreferences = action === "preferences";
        // Background reads change nothing on screen until their answer arrives.
        quiet = ["status", "auto-check"].includes(action);
        busy = true; shownBusy = !quiet;
        feedback = action === "check" ? checkingMessage : "";
        if (action === "preferences") { pendingPreference = fields.enabled; feedback = "Saving update preferences…"; }
        clearTimeout(scheduleTimer);
        if (!quiet) render();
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
            adopt(next, quiet);
            if (state.candidate !== previousCandidate || changingPreferences) installWait = "";
            coordination ||= next.coordinated === true;
            panelVerified = true;
            // A background read never cuts "WIRE updated" short; anything the person asks for replaces it.
            if (!["auto-check", "status"].includes(action)) success = "";
            if (!["auto-check", "status"].includes(action) || state.candidate !== previousCandidate) result = "";
            // Another view started this update; follow it like the view that clicked.
            if (["preparing", "restarting"].includes(next.phase) && uuid(next.operation) && sha(next.candidate) && sha(next.installed)) joinUpdate(next.candidate, next.operation);
        } catch (error) {
            if (minimum) await minimum;
            if (generation !== lifetime) return;
            // This page's update permission lapsed; a Check refused here never reached WIRE.
            if (error.expired && await renewPage(action === "check")) return;
            // Navigation may cancel the opening fetch before pagehide runs. A
            // refused/unreadable response, unlike transport loss, remains unverified.
            openingStatusOnly &&= transportLost(error);
            // A background read that lost its connection keeps what is shown and tries again.
            const keep = quiet && !opening && state && transportLost(error);
            if (error.expired) void followRestart();
            // Read back current state; never repeat a lost command.
            if (!keep) { state = null; panelVerified = false; stillChecking = false; }
            let readError = error;
            if (action !== "status") try {
                const next = await post("status");
                if (generation !== lifetime) return;
                adopt(next, keep); panelVerified = true;
            } catch (failure) { readError = failure; }
            if (generation !== lifetime) return;
            statusRetryDelay = (!state || quiet) && previouslyVerified && transportLost(readError)
                ? Math.min(15000, Math.max(1000, statusRetryDelay * 2)) : 0;
            if (!keep) feedback = error.expired ? lapsedMessage : error.refused ? error.message : "Update status could not be confirmed. Check again when WIRE is available.";
            if (transportLost(readError)) void followRestart();
        } finally {
            pendingPreference = undefined;
            endCheckFeedback = undefined; manualChecking = changingPreferences = false;
            if (feedback === checkingMessage || feedback === "Saving update preferences…") feedback = "";
            busy = shownBusy = quiet = false;
            done.resolve();
            if (restoring) { restoring = false; state = null; void run("status"); }
            else if (generation === lifetime && !expected) {
                showPeerStatus();
                render(); schedule(); considerInstall(); resumeApply();
                if (returnFocus && document.activeElement === document.body) {
                    const target = manual.hidden ? $("settingsAppUpdate") : manual;
                    if (target.checkVisibility() && !target.disabled) target.focus({ preventScroll: true });
                }
            }
        }
    }
    let shownStage = null, lineTimer;
    function paintLine(fade) {
        const { lines, slow, since, index } = shownStage;
        const all = slow && Date.now() - since >= slowStageMs ? [slow, ...lines] : lines;
        const line = all[index % all.length] ?? "", kept = unsaved.has() ? "Your unsaved changes are kept." : "";
        const text = line === lines[0] || !line ? [line, kept].filter(Boolean).join(" ") : line;
        const hint = $("appUpdateHint");
        if (hint.textContent === text) return;
        hint.textContent = text;
        if (fade && !matchMedia("(prefers-reduced-motion: reduce)").matches) hint.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    }
    function stopLines() { clearInterval(lineTimer); lineTimer = undefined; shownStage = null; }
    // Stages queue so each step stays for stageMinimumMs and each message for at least
    // sameStepMinimumMs; a newer report of a queued stage only refreshes it. A problem
    // (retry) shows at once.
    let stageQueue = [], queueTimer;
    // How long the shown stage must stay before `next` (or, without one, a new step) replaces it.
    function remaining(next) {
        if (!shownStage) return 0;
        const now = Date.now(), message = sameStepMinimumMs - (now - shownStage.since);
        const step = next && Number.isInteger(next.step) && next.step === shownStage.step ? 0 : stageMinimumMs - (now - shownStage.stepSince);
        return Math.max(0, message, step);
    }
    function clearQueue() { clearTimeout(queueTimer); queueTimer = undefined; stageQueue = []; }
    function pump() {
        if (queueTimer || !stageQueue.length) return;
        queueTimer = setTimeout(() => {
            queueTimer = undefined;
            if (!dialog.open) { stageQueue = []; return; }
            if (remaining(stageQueue[0]) > 0) { pump(); return; }
            showStage(stageQueue.shift()); pump();
        }, remaining(stageQueue[0]));
    }
    // A quick restart can finish between two reads. The steps it passed still show,
    // in order, so the screen never jumps from Install to Reconnect.
    const passedStage = step => [stages.starting, installing(state?.availableRelease?.tag), stages.restarting, stages.reconnecting][step];
    function fence(stage, retry = false) {
        if (retry || !dialog.open || !shownStage) { clearQueue(); showStage(stage, retry); return; }
        if (shownStage.title === stage.title) { if (!stageQueue.length) showStage(stage); return; }
        // A busy runtime can answer late with an earlier stage; the screen never steps back.
        const latest = stageQueue.at(-1) ?? shownStage;
        if (Number.isInteger(stage.step) && Number.isInteger(latest.step)) {
            if (stage.step < latest.step) return;
            for (let step = latest.step + 1; step < stage.step && step < 4; step++) enqueue(passedStage(step));
        }
        enqueue(stage);
    }
    function enqueue(stage) {
        const queued = stageQueue.find(s => s.title === stage.title);
        if (queued) Object.assign(queued, stage);
        else if (!stageQueue.length && !remaining(stage)) showStage(stage);
        else { stageQueue.push(stage); pump(); }
    }
    // Resolves once every queued stage, and the step now shown, has had its time.
    async function paced() {
        while (dialog.open && (stageQueue.length || remaining() > 0))
            await new Promise(resolve => setTimeout(resolve, Math.max(50, remaining(stageQueue[0]))));
    }
    function showStage(stage, retry = false) {
        const heading = retry ? "Restart not confirmed" : stage.title;
        const hint = $("appUpdateHint");
        if ($("appUpdateFenceTitle").textContent !== heading) $("appUpdateFenceTitle").textContent = heading;
        if (retry) {
            stopLines();
            // The reason and recovery are announced; the changing lines are not.
            hint.removeAttribute("aria-live");
            if (hint.textContent !== stage.hint) hint.textContent = stage.hint;
        } else {
            hint.setAttribute("aria-live", "off");
            if (shownStage?.title !== heading) {
                const now = Date.now(), stepSince = Number.isInteger(stage.step) && shownStage?.step === stage.step ? shownStage.stepSince : now;
                stopLines();
                shownStage = { title: heading, since: now, stepSince, index: 0 };
                lineTimer = setInterval(() => {
                    if (!dialog.open || !shownStage) { stopLines(); return; }
                    shownStage.index++; paintLine(true);
                }, progressLineMs);
            }
            Object.assign(shownStage, { lines: stage.lines ?? [], slow: stage.slow, step: stage.step });
            paintLine(false);
            if (Number.isInteger(stage.step)) {
                $("appUpdateActivity").dataset.step = stage.step;
                [...$("appUpdateSteps").children].forEach((item, i) => { item.dataset.state = i < stage.step ? "done" : i === stage.step ? "current" : ""; });
            }
        }
        if (!retry && document.activeElement === $("appUpdateRecover")) dialog.focus({ preventScroll: true });
        $("appUpdateRecover").hidden = !retry;
        $("appUpdateActivity").hidden = retry;
        if (!dialog.open) dialog.showModal();
    }
    function reconnecting() {
        if (expected && dialog.open && $("appUpdateRecover").hidden) fence(stages.reconnecting);
    }
    async function peerRequest(path, body, signal) {
        const response = await fetch("/api/app-update/" + path, { ...fixed, method: "POST", signal,
            headers: { "Content-Type": "application/json", "X-Board-Capability": capability }, body: JSON.stringify(body) });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw Object.assign(new Error(typeof data.error === "string" ? data.error : "Update coordination is unavailable."), { status: response.status });
        }
        return response.json();
    }
    function reason(auto = false) {
        try { return blocked(auto); }
        catch { return { kind: "operation", message: "WIRE couldn't check this page for unfinished work." }; }
    }
    function showPeerStatus() {
        if (!peerStatus || busy) return;
        const next = peerStatus;
        peerStatus = undefined;
        if (!panelVerified || !state || expected || next.installed !== state.installed
            || next.statusRevision <= (state.statusRevision ?? 0)) return;
        const changedPreference = next.automatic !== state.automatic;
        if (next.candidate !== state.candidate) success = result = feedback = installWait = "";
        state = next; stillChecking = false;
        render(); resumeApply();
        if (changedPreference) schedule();
    }
    // Every open view follows an update that any view started. Nothing is asked of it.
    function joinUpdate(candidate, operation, auto = false) {
        if (expected || !sha(state?.installed) || !uuid(runtimeId) || entry.origin !== location.origin || !asset(entry.pathname)) return;
        unsaved.preserve();
        try { receipt({ candidate, previous: state.installed, runtimeId, origin: location.origin, peer: true, operation, auto }); }
        catch { void followRestart(); return; }
        clearTimeout(scheduleTimer); restoredReceipt = false;
        render();
        void recover();
    }
    function considerInstall() {
        if (!automaticOffer() || stillChecking || !panelVerified || busy || expected || Date.now() < nextAutomatic) return;
        nextAutomatic = Date.now() + 5000;
        // Install from a view nobody is typing in; other views keep their edits.
        const hold = reason(true);
        if (hold) { installWait = hold.message || "WIRE installs this update once you leave the open edit."; render(); return; }
        void apply(true);
    }
    async function watchPeers() {
        if (peerWatch || peerTimer) return;
        if (expected || !coordination || peersRefused || !panelVerified) { stopLeading(); return; }
        // One tab per browser holds the long watch and shares each answer, so open tabs don't fill the
        // browser's six connections to WIRE and queue every other read behind them.
        if (sharedPeers && !leading) { followPeers(); return; }
        const controller = new AbortController(), generation = lifetime;
        peerWatch = controller;
        let wait = 0;
        try {
            const statusRevision = peerStatus?.statusRevision ?? state?.statusRevision;
            const value = await peerRequest("watch",
                statusRevision === undefined ? {} : { statusRevision }, AbortSignal.any([controller.signal, AbortSignal.timeout(26000)]));
            if (generation !== lifetime || controller.signal.aborted || expected) return;
            try { peerChannel?.postMessage({ runtimeId, installed: state?.installed, value }); } catch { /* Other tabs keep their own state. */ }
            peerResult(value, statusRevision);
        } catch (error) {
            // A replaced runtime no longer knows this page's grant; an unchanged one retired it. renewPage tells them
            // apart: a new runtime reloads the page into it, an unchanged one renews the page in place.
            if (error.status === 403) { peersRefused = true; void renewPage(); }
            wait = 1500;
        } finally {
            if (peerWatch === controller) peerWatch = null;
            if (!expected && generation === lifetime && coordination && !peersRefused && !controller.signal.aborted) {
                peerTimer = setTimeout(() => { peerTimer = undefined; void watchPeers(); }, wait);
            } else stopLeading();
        }
    }
    function peerResult(value, statusRevision) {
        const { candidate, operation, status, automatic: auto } = value ?? {};
        if (status && !candidate) {
            const next = decode(status);
            if (next.statusRevision > statusRevision && next.supported && next.installed === state?.installed) {
                peerStatus = next;
                showPeerStatus();
            }
            return;
        }
        if (sha(candidate) && uuid(operation)) joinUpdate(candidate, operation, auto === true);
        else considerInstall();
    }
    // Tabs that don't hold the watch follow its answers and queue to take it over when that tab closes.
    function followPeers() {
        if (!peerChannel) {
            peerChannel = new BroadcastChannel("wire-app-update-watch");
            peerChannel.onmessage = ({ data }) => {
                if (leading || expected || !coordination || peersRefused || !panelVerified || data?.runtimeId !== runtimeId
                    || data.installed !== state?.installed) return;
                try { peerResult(data.value, peerStatus?.statusRevision ?? state?.statusRevision); } catch { /* The next answer or this tab's own status read catches up. */ }
            };
        }
        if (leadRequest) return;
        const request = leadRequest = new AbortController();
        navigator.locks.request("wire-app-update-watch", { signal: request.signal }, () => new Promise(release => {
            if (request.signal.aborted) return release();
            leading = release;
            void watchPeers();
            if (!peerWatch && !peerTimer) stopLeading();
        })).catch(() => {}).finally(() => { if (leadRequest === request) leadRequest = undefined; });
    }
    function stopLeading() {
        const release = leading;
        leading = undefined;
        leadRequest?.abort(); leadRequest = undefined;
        if (typeof release === "function") release();
    }
    async function finish(message, completed = false, deferred = false) {
        clearTimeout(recoveryTimer);
        // A confirmed update ends on a short ready moment once every stage was readable.
        if (completed && dialog.open) {
            const tag = state?.installedRelease?.tag ?? (state?.packageVersion && `v${state.packageVersion}`);
            fence(ready(tag)); await paced();
        }
        receipt(null); allowReload = false;
        unsaved.resume();
        if (dialog.open) dialog.close();
        if (completed) { success = message; result = feedback = ""; if (state?.installedRelease?.tag) freshNotes(state.installedRelease.tag); }
        else if (deferred) {
            attemptedHere = undefined; nextAutomatic = Date.now() + 5000; installWait = message; result = success = feedback = "";
        } else { result = message; success = feedback = ""; }
        busy = shownBusy = false; render(); schedule();
        if (completed) fadeLater();
    }
    // "WIRE updated" counts down only while the tab is visible and nobody is using it: a moving pointer over it or
    // focus inside it holds it, and it leaves a few seconds after they move on. General keeps What's new.
    function fadeLater() {
        fadeTimer?.stop();
        if (!success || notice.inert) return;
        fadeTimer = createToastTimer(notice, { ms: restoredNote ? 2 * updatedNoticeMs : updatedNoticeMs, onExpire() {
            if (!success || notice.inert) return;
            const focused = notice.contains(document.activeElement);
            notice.setAttribute("data-fading", "");
            success = ""; render();
            if (focused) {
                const target = [manual, $("settingsAppUpdate"), $("pageTitle")].find(node => node?.checkVisibility() && !node.closest("[inert]"));
                (target ?? $("main")).focus({ preventScroll: true });
            }
        } });
    }
    // A replacement is verified in the fresh document, never by the old page that requested it.
    let missedReads = 0;
    async function recover(attempt = 0, manualRead = false) {
        if (!expected || checkingRestart) return;
        const generation = lifetime, wanted = expected;
        // While the runtime reports a real stage, the update is progressing; only silence counts.
        let progressing = false;
        checkingRestart = true; clearTimeout(recoveryTimer);
        if (restoredReceipt) fence(stages.verifying);
        else if (attempt === 0) fence(progress(state) ?? installing());
        try {
            const current = await health();
            missedReads = 0;
            const wire = sha(current.build) && asset(current.clientEntry) && wanted.origin === location.origin;
            if (wire && current.build === wanted.candidate && current.runtimeId !== wanted.runtimeId) {
                if (restoredReceipt) {
                    if (runtimeId !== current.runtimeId || wanted.targetRuntime && wanted.targetRuntime !== current.runtimeId) {
                        fence({ hint: "The runtime identity does not match this page. Reopen WIRE at the same address to check the update." }, true); return;
                    }
                    if (entry.href !== location.origin + current.clientEntry || wanted.entry && wanted.entry !== current.clientEntry) {
                        fence({ hint: "WIRE restarted, but this page loaded a different browser build. Check the local build before reloading." }, true); return;
                    }
                    let confirmed;
                    try { confirmed = await post("status"); }
                    catch {
                        fence({ hint: "This page could not verify the restart with its own permission. Reopen WIRE at the same address or choose Check restart status." }, true); return;
                    }
                    if (wanted !== expected || generation !== lifetime || !confirmed.supported || confirmed.installed !== wanted.candidate
                        || confirmed.clientEntry !== current.clientEntry || !["current", "available"].includes(confirmed.phase)) {
                        fence({ hint: "Update status does not confirm the running version. Choose Check restart status before continuing." }, true); return;
                    }
                    state = confirmed; panelVerified = true; coordination ||= confirmed.coordinated === true;
                    finish(confirmed.installedRelease ? `WIRE updated to ${confirmed.installedRelease.tag}` : confirmed.packageVersion ? `WIRE updated to v${confirmed.packageVersion}` : "WIRE updated", true);
                    return;
                }
                const file = await fetch(current.clientEntry, { ...fixed, signal: AbortSignal.timeout(4000) });
                if (file.ok && /(?:java|ecma)script/i.test(file.headers.get("Content-Type") || "")) {
                    unsaved.flush();
                    receipt({ ...wanted, entry: current.clientEntry, targetRuntime: current.runtimeId });
                    fence({ ...stages.opening, title: state?.availableRelease?.tag ? `Opening WIRE ${state.availableRelease.tag}` : "Opening WIRE" });
                    await paced();
                    allowReload = true; location.reload(); return;
                }
            }
            // A failed handoff can restart the previous build; read its status in a fresh page.
            if (wire && current.runtimeId !== wanted.runtimeId && !restoredReceipt) {
                unsaved.flush(); allowReload = true; location.reload(); return;
            }
            const next = await post("status");
            state = next;
            const stage = progress(next);
            if (stage) { fence(stage); progressing = uuid(next.operation) && next.operation === wanted.operation; }
            if (wanted.auto && next.phase === "available" && next.deferredInstall?.candidate === wanted.candidate && !next.autoAttempted
                && wanted.operation === next.deferredInstall.operation && current.runtimeId === runtimeId) {
                finish(next.deferredInstall.message, false, true); return;
            }
            const refusal = uuid(wanted.operation) && next.refusal?.operation === wanted.operation && next.refusal.message;
            if (next.supported && current.runtimeId === runtimeId && next.installed === wanted.previous
                && (refusal || ["error", "manual"].includes(next.phase) || manualRead && !stage)) {
                finish(refusal || (next.phase === "available" ? "WIRE isn't updating. The new version wasn't installed." : next.message),
                    false, Boolean(refusal && next.refusal.deferred));
                return;
            }
        } catch (error) {
            if (error.expired) { finish("This page's update permission expired. Reload WIRE to check the update."); return; }
            // Keep checking without renewing the old page permission. One missed read while
            // WIRE is still installing is a busy runtime. More mean it is stopping, then offline.
            missedReads++;
            if (expected && dialog.open && !restoredReceipt && (missedReads > 1 || state?.phase === "restarting"))
                fence(state?.phase === "restarting" || (shownStage?.step ?? 0) >= 2 ? stages.reconnecting : stages.restarting);
        } finally { checkingRestart = false; }
        const next = progressing ? attempt : attempt + 1;
        if (next < 90) recoveryTimer = setTimeout(() => void recover(next), Math.min(3000, (attempt + 1) * 500));
        else fence({ title: "", hint: "WIRE hasn't confirmed the restart. Choose Check restart status; don't start the update again." }, true);
    }
    async function apply(auto = false) {
        if (busy && quiet && !auto) await settled;
        if (stillChecking && !auto && sha(state?.candidate)) { applyAfterCheck = state.candidate; render(); return; }
        if (busy || expected || stillChecking || !panelVerified || !state?.supported || state.phase !== "available" || !sha(state.candidate)) return;
        success = "";
        const candidate = state.candidate;
        if (!uuid(runtimeId) || !sha(state.installed) || entry.origin !== location.origin || !asset(entry.pathname)) {
            result = "This page can't verify its installed version. Reload WIRE at its usual address, then choose Update and restart."; render(); return;
        }
        busy = shownBusy = true; feedback = result = ""; clearTimeout(scheduleTimer);
        try {
            if (!storageAvailable) throw new Error();
            restoredReceipt = false;
            unsaved.preserve();
            receipt({ candidate, previous: state.installed, runtimeId, origin: location.origin, auto });
        } catch {
            busy = shownBusy = false; result = "Allow session storage for this site so WIRE can keep your page through the restart. Nothing was started."; render(); schedule(); return;
        }
        fence(stages.starting); render();
        try {
            if (auto) attemptedHere = candidate;
            state = await post(auto ? "auto-apply-v1" : "apply", { candidate });
            if (uuid(state.operation)) receipt({ ...expected, operation: state.operation });
            if (["manual", "error"].includes(state.phase) || state.phase === "available") { finish(state.message); return; }
        } catch (error) {
            if (error.expired) { state = null; finish("This page's update permission expired. Reload WIRE, then choose Update and restart."); return; }
            if (error.refused) { finish(error.message, false, auto); return; }
        } finally { busy = shownBusy = false; }
        await recover();
    }
    dialog.addEventListener("cancel", event => event.preventDefault());
    dialog.addEventListener("close", () => { clearQueue(); stopLines(); });
    for (const type of ["click", "auxclick", "keydown", "pointerdown", "beforeinput", "input", "change", "paste", "drop", "submit"]) {
        window.addEventListener(type, event => {
            if (dialog.open && !dialog.contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
        }, true);
    }
    window.addEventListener("beforeunload", event => { if (expected && !allowReload) { event.preventDefault(); event.returnValue = ""; } });
    document.addEventListener("resume", retryStatus);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) retryStatus(); });
    window.addEventListener("online", retryStatus);
    window.addEventListener("pagehide", event => {
        lifetime++;
        peerStatus = undefined;
        endCheckFeedback?.();
        peerWatch?.abort(); clearTimeout(peerTimer); peerTimer = undefined; stopLeading();
        clearTimeout(scheduleTimer);
        // A page kept for Back needs its grant. A departing page releases only its own,
        // and keeps it while an operation it started still needs checking.
        const opening = !panelVerified && openingStatusOnly;
        if (event.persisted || expected || changingPreferences || !uuid(runtimeId) || !storageAvailable || !opening && !state || reason()) return;
        // A connection the page renewed is not a page grant; it is released like any panel's.
        const current = currentCapability?.() ?? capability, renewed = current !== capability;
        void fetch(!renewed && (opening || state.supported) ? "/api/app-update/release-panel" : "/api/session/release", {
            ...fixed, method: "POST", keepalive: true, body: JSON.stringify(!renewed && opening ? { startingRuntime: runtimeId } : {}),
            headers: { "Content-Type": "application/json", "X-Board-Capability": current },
        }).catch(() => {});
    }, true);
    window.addEventListener("pageshow", event => {
        if (!event.persisted || expected) return;
        lifetime++;
        void followRestart();
        state = null; render();
        if (busy) restoring = true;
        else void run("status");
    });
    for (const id of ["appUpdateApply", "settingsAppUpdate", "releaseReaderApply"]) $(id).addEventListener("click", () => void apply());
    for (const id of ["noticeReleaseNotes","availableReleaseNotes","installedReleaseNotes"]) $(id).addEventListener("click", e => {
        if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        const record = id === "installedReleaseNotes" || id === "noticeReleaseNotes" && success ? state?.installedRelease : state?.availableRelease;
        if (record && !expected) {
            if (record === state?.installedRelease && freshNotes() === record.tag) { freshNotes(null); render(); }
            $(id).focus({preventScroll:true});
            openNotes(record.tag, id);
        }
    });
    $("appUpdateRecover").addEventListener("click", () => void recover(0, true));
    $("appUpdateDismiss").addEventListener("click", () => {
        const focused = document.activeElement === $("appUpdateDismiss");
        if (success || result && state?.phase !== "available") {
            success = result = restoredNote = ""; render();
        } else if (state?.candidate) {
            locallyDismissed = state.candidate; result = ""; applyAfterCheck = undefined; render();
        }
        if (focused && notice.inert) {
            const target = [$("appUpdateApply"), manual, $("settingsAppUpdate"), $("pageTitle")].find(node => node?.checkVisibility() && !node.closest("[inert]"));
            (target ?? $("main")).focus({ preventScroll: true });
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
    // A Check refused because this page's grant had lapsed runs once in the reloaded page.
    try {
        const renewal = JSON.parse(sessionStorage.getItem(renewalKey) ?? "null");
        if (renewal?.check === true && Date.now() - renewal.at < 60000) {
            checkAfterRenewal = true;
            sessionStorage.setItem(renewalKey, JSON.stringify({ at: renewal.at, check: false }));
        }
    } catch { /* no pending Check */ }
    if (expected) void recover();
    else {
        if (dialog.open) dialog.close();
        void readOpeningStatus();
    }
    return {
        render,
        observeAccess(value) {
            // The access transport saw a different runtime: follow it instead of observing it.
            if (uuid(value?.runtimeId) && value.runtimeId !== runtimeId) { void followRestart(); return; }
            const access = value?.state;
            if (!access) return;
            if (access.wire === "signed-out" || access.retained === false) unsaved.withdraw();
            // A sign-in or account change on this runtime: read the new edit scope.
            else if (seenGeneration !== undefined && access.generation !== seenGeneration && !expected) void run("status");
            seenGeneration = access.generation;
        },
        allowEdit: () => !dialog.open,
        showNotes(tag) { notesTag = tag; if (tag !== null) render(); },
        reconnecting,
        locked: () => Boolean(expected) || dialog.open,
        beforeOwnerRetirement() { unsaved.flush(); },
    };
}
