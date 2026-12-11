// Serialized by the shared mount. Source acquisition remains outside this owner.
export function mountAccountSettingsPresentation({ api, ux, accountSlot, refreshProfile, theme, palettes, destinations }) {
    if (typeof api !== "function"
        || ["accessState", "publicationToken", "isCurrent", "controlToken", "isControlCurrent"].some(name => typeof api[name] !== "function")) {
        throw new TypeError("WIRE account actions require the shared access and original-owner interfaces.");
    }
    if (!(accountSlot instanceof HTMLElement) || accountSlot.childElementCount || document.getElementById("wireAccountTrigger")) {
        throw new TypeError("Account presentation requires empty hosts and a single mounted instance.");
    }
    const abort = new AbortController(), signal = abort.signal;
    const hidden = accountSlot.hidden;
    const synchronousToken = token => token !== null && token !== undefined && typeof token.then !== "function";
    const publicationCurrent = token => synchronousToken(token) && api.isCurrent(token) === true;
    const controlCurrent = token => synchronousToken(token) && api.isControlCurrent(token) === true;
    function clearText(element) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) walker.currentNode.data = "";
    }
    function setText(element, text) {
        if (element.textContent !== text) { clearText(element); element.textContent = text; }
    }
    function clearAttribute(element, name) {
        const attribute = element.getAttributeNode(name);
        if (attribute) { attribute.value = ""; element.removeAttribute(name); }
    }
    function clearImage(image) {
        for (const name of ["src", "alt", "title"]) clearAttribute(image, name);
    }
    function clearAvatar(element) {
        for (const image of element.querySelectorAll("img")) clearImage(image);
        clearText(element); element.replaceChildren();
    }
    const node = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    };
    const button = (id, text) => {
        const element = node("button", "", text);
        element.id = id; element.type = "button";
        return element;
    };
    const avatar = () => {
        const element = node("span", "wire-account-avatar");
        element.setAttribute("aria-hidden", "true");
        return element;
    };
    const trigger = button("wireAccountTrigger", "");
    trigger.className = "wire-account-trigger";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", "wireAccountMenu");
    const triggerAvatar = avatar(), triggerName = node("span");
    const triggerCopy = node("span", "wire-account-copy");
    triggerCopy.append(triggerName);
    trigger.append(triggerAvatar, triggerCopy);
    const entry = node("div", "wire-account-entry");
    entry.append(trigger); accountSlot.append(entry);
    accountSlot.classList.add("wire-account-slot");

    const menu = node("div", "wire-account-menu");
    menu.id = "wireAccountMenu";
    menu.setAttribute("popover", "auto"); menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "WIRE account"); menu.tabIndex = -1;
    const identity = node("div", "wire-account-identity"), menuAvatar = avatar();
    const identityCopy = node("div"), menuName = node("p"), menuDetail = node("small");
    identityCopy.append(menuName, menuDetail); identity.append(menuAvatar, identityCopy);
    const profileMessage = node("p", "wire-account-profile-message");
    profileMessage.id = "wireAccountProfileMessage"; profileMessage.hidden = true;
    const profileRetry = typeof refreshProfile === "function" ? button("wireAccountProfileRetry", "Read profile again") : null;
    if (profileRetry) { profileRetry.className = "wire-account-action"; profileRetry.setAttribute("role", "menuitem"); profileRetry.hidden = true; }
    const row = (id, role, text) => {
        const element = button(id, "");
        element.className = "wire-account-action"; element.setAttribute("role", "menuitem");
        element.append(ux.icon(role), node("span", "wire-account-label", text));
        return element;
    };
    const destinationRow = (id, role, text, name) => {
        const element = row(id, role, text);
        element.dataset.destination = name;
        return element;
    };
    const rule = () => {
        const element = node("hr", "wire-account-rule");
        element.setAttribute("aria-hidden", "true");
        return element;
    };
    const list = node("div", "wire-account-list");
    list.append(identity, profileMessage);
    if (profileRetry) list.append(profileRetry);
    // Destinations, Theme and Collection state appear only when the host supplies their real owners.
    const open = typeof destinations?.open === "function" ? destinations.open : null;
    const collectionRow = open ? destinationRow("wireAccountCollection", "account-collection", "Collection", "collection-status") : null;
    const collectionState = node("span", "wire-account-state"), collectionWord = node("span");
    collectionState.setAttribute("aria-hidden", "true"); collectionState.hidden = true;
    collectionState.append(node("span", "wire-account-dot"), collectionWord);
    const themeAvailable = typeof theme?.setPreference === "function" && typeof theme.setPalette === "function"
        && typeof theme.subscribe === "function" && Array.isArray(palettes) && palettes.length > 0;
    const themeRow = themeAvailable ? row("wireAccountTheme", "account-theme", "Theme") : null;
    const themeMenu = themeAvailable ? node("div", "wire-account-menu wire-account-submenu") : null;
    const whatsNewRow = open ? destinationRow("wireAccountWhatsNew", "account-whats-new", "What's new", "whats-new") : null;
    const updateHint = node("span", "wire-account-hint", "Update available");
    if (open) {
        collectionRow.append(collectionState);
        list.append(rule(), destinationRow("wireAccountSources", "account-sources", "Sources", "sources"),
            collectionRow);
    }
    if (themeAvailable) {
        themeRow.setAttribute("aria-haspopup", "menu"); themeRow.setAttribute("aria-expanded", "false");
        themeRow.setAttribute("aria-controls", "wireAccountThemeMenu");
        const end = node("span", "wire-account-end"); end.append(ux.icon("account-submenu-compact"));
        themeRow.append(end);
        themeMenu.id = "wireAccountThemeMenu";
        themeMenu.setAttribute("popover", "auto"); themeMenu.setAttribute("role", "menu"); themeMenu.setAttribute("aria-label", "Theme");
        const radio = (key, value, text) => {
            const element = node("button");
            element.type = "button"; element.className = "wire-account-action"; element.setAttribute("role", "menuitemradio");
            element.setAttribute("aria-checked", "false"); element.dataset[key] = value;
            const check = node("span", "wire-account-check"); check.append(ux.icon("account-check-compact"));
            element.append(check, node("span", "wire-account-label", text));
            return element;
        };
        themeMenu.append(radio("mode", "light", "Light"), radio("mode", "dark", "Dark"), rule(),
            ...palettes.map(([id, text]) => radio("palette", id, text)));
        list.append(rule(), themeRow);
    }
    if (open) {
        if (!themeAvailable) list.append(rule());
        list.append(destinationRow("wireAccountPrivacy", "account-privacy", "Privacy & saved data", "privacy"),
            destinationRow("wireAccountSettings", "account-settings", "Settings", "settings"),
            rule(), whatsNewRow, destinationRow("wireAccountHelp", "account-help", "Help", "help"));
        whatsNewRow.append(updateHint);
    }
    const gate = button("wireAccountGate", "");
    gate.className = "wire-account-action wire-account-sign-out";
    gate.setAttribute("role", "menuitem"); gate.disabled = true;
    const gateLabel = node("span", "wire-account-label", "Sign out");
    gate.append(ux.icon("account-sign-out"), gateLabel);
    const gateMessage = node("p", "wire-account-error");
    gateMessage.id = "wireAccountGateMessage"; gateMessage.hidden = true;
    gateMessage.setAttribute("role", "status"); gateMessage.setAttribute("aria-live", "polite");
    gateMessage.setAttribute("aria-atomic", "true");
    list.append(rule(), gate, gateMessage);
    // Sign-out asks once, in one line; the gate keeps owning the guarded command.
    const confirm = node("div", "wire-account-confirm");
    confirm.setAttribute("role", "group"); confirm.hidden = true;
    const gateScope = node("p", "wire-account-confirm-title", "Sign out? Nothing is deleted.");
    gateScope.id = "wireAccountGateScope"; confirm.setAttribute("aria-labelledby", gateScope.id);
    const confirmCancel = button("wireAccountSignOutCancel", "Cancel");
    const confirmSignOut = button("wireAccountSignOutConfirm", "Sign out");
    confirmSignOut.className = "danger";
    const confirmActions = node("div", "wire-account-confirm-actions");
    confirmActions.append(confirmCancel, confirmSignOut);
    confirm.append(gateScope, confirmActions);
    menu.append(list, confirm);
    if (themeMenu) menu.append(themeMenu);
    document.body.append(menu);

    accountSlot.hidden = true;

    let disposed = false, changing = false, imageRevision = 0, imageKey = null, imageFailed = false, timers = [];
    let current = null, profileToken = null, imageEvents = null, presentationRevision = 0;
    let accessView = null, accessKey = "", accessOwner = null, controlStatus = null, statusOwner = null, statusRead = null;
    let statusAgain = false, statusError = false, gateError = "", actionBusy = false, pendingGate = null;
    let activation = null;
    const presentationActive = revision => !disposed && revision === presentationRevision;
    const listen = (target, event, listener, options = {}) => target.addEventListener(event, listener, { ...options, signal });
    function close(restore = false) {
        if (!menu.matches(":popover-open")) return;
        menu.hidePopover();
        if (restore && trigger.checkVisibility()) ux.restoreFocus(trigger);
    }
    function position() {
        const box = trigger.getBoundingClientRect();
        menu.style.left = Math.max(12, Math.min(box.left, innerWidth - menu.offsetWidth - 12)) + "px";
        menu.style.top = Math.max(12, Math.min(box.top - menu.offsetHeight - 8, innerHeight - menu.offsetHeight - 12)) + "px";
        if (themeMenu?.matches(":popover-open")) positionTheme();
    }
    const enabledItems = scope => [...scope.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')]
        .filter(item => !item.disabled && item.checkVisibility() && (scope === themeMenu || !themeMenu?.contains(item)));
    function positionTheme() {
        const panel = menu.getBoundingClientRect(), anchor = themeRow.getBoundingClientRect();
        let left = panel.right + 4, top = anchor.top - 8;
        if (left + themeMenu.offsetWidth > innerWidth - 12) left = panel.left - themeMenu.offsetWidth - 4;
        // Without room beside the menu, the list drops below its row.
        if (left < 12) { left = Math.min(panel.left + 32, innerWidth - themeMenu.offsetWidth - 12); top = anchor.bottom + 2; }
        themeMenu.style.left = left + "px";
        themeMenu.style.top = Math.max(12, Math.min(top, innerHeight - themeMenu.offsetHeight - 12)) + "px";
    }
    function openTheme(focus) {
        if (!themeMenu || !themeRow.checkVisibility()) return;
        if (!themeMenu.matches(":popover-open")) { themeMenu.showPopover(); positionTheme(); }
        if (focus) (themeMenu.querySelector('[aria-checked="true"]') || enabledItems(themeMenu)[0])?.focus({ preventScroll: true });
    }
    function closeTheme(focusRow) {
        if (!themeMenu?.matches(":popover-open")) return;
        themeMenu.hidePopover();
        if (focusRow) themeRow.focus({ preventScroll: true });
    }
    let confirming = null;
    function showList(focusGate) {
        confirming = null;
        if (!confirm.hidden) { confirm.hidden = true; list.hidden = false; if (menu.matches(":popover-open")) position(); }
        if (focusGate) gate.focus({ preventScroll: true });
    }
    function askSignOut(expected) {
        closeTheme();
        confirming = expected;
        list.hidden = true; confirm.hidden = false;
        position();
        confirmCancel.focus({ preventScroll: true });
    }
    listen(menu, "beforetoggle", () => { changing = true; });
    listen(menu, "toggle", () => {
        changing = false;
        const isOpen = menu.matches(":popover-open");
        trigger.setAttribute("aria-expanded", String(isOpen));
        if (!isOpen) { closeTheme(); showList(); }
    });
    listen(trigger, "click", () => {
        if (!trigger.checkVisibility()) return;
        if (menu.matches(":popover-open")) { close(true); return; }
        const parent = trigger.closest("dialog[open]") || document.body;
        if (menu.parentElement !== parent) parent.append(menu);
        if (whatsNewRow) {
            const notes = destinations.whatsNew?.() ?? null;
            whatsNewRow.hidden = !notes;
            updateHint.hidden = notes?.update !== true;
        }
        ux.hideTooltip(); menu.showPopover(); position();
        trigger.setAttribute("aria-expanded", "true");
        // Signed out, Sign in is the menu's first task.
        const signIn = !gate.disabled && gateLabel.textContent === "Sign in to WIRE";
        (signIn ? gate : enabledItems(list)[0] || menu).focus({ preventScroll: true });
    });
    listen(window, "keydown", event => {
        if (!menu.matches(":popover-open")) return;
        const inTheme = Boolean(themeMenu?.contains(document.activeElement));
        if (event.key === "Escape") {
            event.preventDefault(); event.stopImmediatePropagation();
            if (themeMenu?.matches(":popover-open")) closeTheme(true);
            else if (!confirm.hidden) showList(true);
            else close(true);
        } else if (event.key === "Tab" && !confirm.hidden && confirm.contains(document.activeElement)) {
            event.preventDefault();
            (document.activeElement === confirmCancel ? confirmSignOut : confirmCancel).focus({ preventScroll: true });
        } else if (event.key === "Tab" && menu.contains(document.activeElement)) {
            // The popover is portaled out of the rail. Resume native tab order
            // from its trigger, even when no menu item is enabled.
            close(true);
        } else if (event.key === "ArrowRight" && document.activeElement === themeRow) {
            event.preventDefault(); openTheme(true);
        } else if (event.key === "ArrowLeft" && inTheme) {
            event.preventDefault(); closeTheme(true);
        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && confirm.hidden) {
            event.preventDefault();
            const items = enabledItems(inTheme ? themeMenu : list);
            const index = items.indexOf(document.activeElement);
            const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
                : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
            if (!inTheme) closeTheme();
            (items[next] || menu).focus({ preventScroll: true });
        }
    }, { capture: true });
    listen(document, "focusin", event => {
        if (menu.matches(":popover-open") && event.target !== trigger && !menu.contains(event.target)) close();
    });
    listen(window, "resize", () => close());
    listen(document, "close", event => {
        if (event.target instanceof HTMLDialogElement && event.target.contains(menu)) close();
    }, { capture: true });
    const navigation = new MutationObserver(() => close());
    navigation.observe(document.documentElement, { attributes: true, attributeFilter: ["data-navigation"] });
    ux.tooltip(trigger, () => !changing && !menu.matches(":popover-open")
        && document.documentElement.dataset.navigation === "collapsed" && matchMedia("(min-width:700px)").matches
        ? trigger.getAttribute("aria-label") : "", { placement: "right", tone: "contrast" });
    if (profileRetry) listen(profileRetry, "click", () => {
        if (!profileRetry.disabled && profileRetry.checkVisibility()) void refreshProfile();
    });
    if (open) listen(list, "click", event => {
        const item = event.target.closest("[data-destination]");
        if (!item || !item.checkVisibility()) return;
        close();
        open(item.dataset.destination);
    });
    if (themeMenu) {
        listen(themeRow, "click", () => { themeMenu.matches(":popover-open") ? closeTheme(true) : openTheme(true); });
        listen(themeMenu, "toggle", () => themeRow.setAttribute("aria-expanded", String(themeMenu.matches(":popover-open"))));
        let hover = 0;
        listen(list, "pointerover", event => {
            const item = event.target.closest(".wire-account-action");
            if (!item || event.pointerType === "touch") return;
            clearTimeout(hover);
            hover = setTimeout(() => item === themeRow ? openTheme(false) : closeTheme(), item === themeRow ? 80 : 220);
        });
        listen(themeMenu, "click", event => {
            const item = event.target.closest("[role=menuitemradio]");
            if (!item) return;
            if (item.dataset.mode) theme.setPreference(item.dataset.mode);
            else theme.setPalette(item.dataset.palette);
        });
        theme.subscribe(state => {
            if (disposed) return;
            for (const item of themeMenu.querySelectorAll("[role=menuitemradio]")) {
                item.setAttribute("aria-checked", String(item.dataset.mode ? item.dataset.mode === state.preference : item.dataset.palette === state.palette));
            }
        });
    }
    listen(confirmCancel, "click", () => showList(true));
    listen(confirmSignOut, "click", event => {
        const expected = confirming;
        if (!expected || event.detail > 1) return;
        showList(true);
        void runGate(expected);
    });
    // WIRE's own Collection words (Settings › Sources); the dot only repeats what the word says.
    const collectionTones = { Running: "running", Starting: "pending", "Checking connection": "pending",
        Paused: "paused", "Collection paused": "paused", "Not connected": "paused" };
    function setCollectionState(word) {
        if (!collectionRow || disposed) return;
        const text = typeof word === "string" ? word.trim() : "";
        collectionWord.textContent = text; collectionState.hidden = !text;
        collectionRow.dataset.tone = collectionTones[text] || "attention";
        collectionRow.setAttribute("aria-label", text ? `Collection status: ${text}` : "Collection status");
    }
    setCollectionState("");

    function clearTimers() {
        for (const timer of timers) clearTimeout(timer);
        timers = [];
    }
    function later(time, callback) {
        if (!Number.isFinite(time)) return;
        timers.push(setTimeout(callback, Math.max(0, Math.min(time - Date.now(), 2147483647))));
    }
    function retireImages() {
        imageEvents?.abort(); imageEvents = null; imageRevision++;
        for (const slot of [triggerAvatar, menuAvatar]) for (const image of slot.querySelectorAll("img")) {
            clearImage(image);
        }
        imageKey = null; imageFailed = false;
    }
    function paintProfile() {
        if (disposed) return;
        const presentation = presentationRevision;
        const hasControlStatus = statusCurrent();
        if (!presentationActive(presentation)) return;
        const token = profileToken;
        if (current !== null) {
            const allowed = publicationCurrent(token);
            if (!presentationActive(presentation)) return;
            if (!allowed) { withdrawAccess(); return; }
        }
        const github = current?.github || { phase: "unavailable", profile: null };
        const profile = github.profile;
        const leased = profile?.identity.expiresAt;
        const wireHidden = (hasControlStatus ? controlStatus.wire : accessView?.state?.wire) === "signed-out";
        const verified = !wireHidden && github.phase === "ready" && profile?.identity.state === "verified"
            && (leased === undefined || leased > Date.now());
        const appProfile = profile?.identity.source === "copilot-app-profile";
        const nextImageKey = verified && profile.avatar.url && profile.avatar.expiresAt > Date.now()
            ? JSON.stringify([profile.generation, profile.identity.generation, profile.avatar.url]) : null;
        const imageChanged = nextImageKey !== imageKey;
        if (imageChanged) { retireImages(); imageKey = nextImageKey; }
        const revision = imageRevision;
        let name = "Local WIRE access", detail = hasControlStatus ? "This instance" : "Checking access";
        let fallback = "";
        if (verified) {
            name = profile.displayName.value || profile.identity.login;
            detail = "@" + profile.identity.login;
            fallback = profile.fallback.kind === "initials" ? profile.fallback.text : "";
        } else if (wireHidden) {
            name = "Local WIRE access";
            detail = "Signed out";
        } else if (github.phase === "loading") {
            detail = "Checking profile";
        }
        setText(triggerName, verified ? name : "Account"); setText(menuName, name);
        setText(menuDetail, detail);
        menuDetail.hidden = !verified && detail === "This instance";
        const failedAppRead = appProfile && profile?.identity.reason === "app-profile-read-failed";
        const needsRead = failedAppRead || github.phase === "error" || verified === false
            && (profile?.identity.reason === "account-snapshot-expired" || profile?.issues?.length > 0);
        const profileHelp = wireHidden ? "" : needsRead ? "GitHub profile could not be read."
            : appProfile && !verified ? ({
                "app-profile-source-unavailable": "Copilot profile unavailable from the current source.",
                "app-profile-signed-out": "No GitHub account found in the Copilot app.",
                "app-profile-selection-ambiguous": "The selected Copilot account is unclear.",
            }[profile.identity.reason] || "Copilot profile unavailable.") : "";
        setText(profileMessage, profileHelp); profileMessage.hidden = !profileHelp;
        if (profileRetry) {
            profileRetry.hidden = wireHidden || !needsRead;
            profileRetry.disabled = !accessView?.readable;
        }
        const label = `${verified && appProfile ? "Copilot app profile" : "WIRE account"}: ${name}${verified ? "" : ", " + detail}`;
        if (trigger.getAttribute("aria-label") !== label) {
            clearAttribute(trigger, "aria-label"); trigger.setAttribute("aria-label", label);
        }
        const fallbackAvatar = element => {
            clearAvatar(element);
            if (fallback) element.textContent = fallback;
            else element.append(ux.icon("account"));
        };
        if (!imageKey || imageChanged || imageFailed) for (const element of [triggerAvatar, menuAvatar]) fallbackAvatar(element);
        if (imageKey && imageChanged) {
            imageEvents = new AbortController();
            for (const element of [triggerAvatar, menuAvatar]) {
                const image = node("img");
                image.alt = ""; image.width = image.height = 32;
                image.addEventListener("error", () => {
                    const callbackPresentation = presentationRevision;
                    if (disposed || revision !== imageRevision) return;
                    if (!publicationCurrent(token) || !presentationActive(callbackPresentation) || revision !== imageRevision) return;
                    imageFailed = true;
                    for (const slot of [triggerAvatar, menuAvatar]) fallbackAvatar(slot);
                    console.warn("GitHub profile image unavailable; using its verified fallback.");
                }, { once: true, signal: imageEvents.signal });
                clearAvatar(element);
                image.src = profile.avatar.url; element.append(image);
            }
        }
        if (menu.matches(":popover-open")) position();
    }
    function validateProfile(value) {
        if (!value || !["loading", "ready", "error", "unavailable"].includes(value.phase)) throw new TypeError("Invalid local account read state.");
        if (value.phase !== "ready") {
            if (value.profile != null) throw new TypeError("Only a completed profile read can supply profile data.");
            return;
        }
        const p = value.profile;
        if (p?.schemaVersion !== 1 || p.provider !== "github" || typeof p.generation !== "string"
            || !["verified", "unavailable", "signed-out"].includes(p.identity?.state)
            || !p.displayName || !p.avatar || !p.fallback || !Array.isArray(p.issues)) throw new TypeError("Expected a supported account profile response.");
        const loginPattern = p.identity.source === "copilot-app-profile" ? /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/ : /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
        if (p.identity.state === "verified" && (p.identity.host !== "github.com"
            || typeof p.identity.login !== "string" || !loginPattern.test(p.identity.login))) throw new TypeError("Verified GitHub identity requires its supported host and login.");
        if (p.refreshAt !== undefined && !Number.isFinite(p.refreshAt)) throw new TypeError("Profile refresh must be an epoch timestamp.");
        if (p.displayName.value !== null && typeof p.displayName.value !== "string") throw new TypeError("Public profile name must be text or null.");
        if (p.identity.expiresAt !== undefined && !Number.isFinite(p.identity.expiresAt)) throw new TypeError("Profile lease must be an epoch timestamp.");
        if (p.avatar.url !== null && (typeof p.avatar.url !== "string"
            || !/^\/api\/profile\/github\/avatar\/[a-f0-9]{64}$/.test(p.avatar.url)
            || !Number.isFinite(p.avatar.expiresAt))) throw new TypeError("Avatar must use the returned same-origin profile image route and expiry.");
        if (p.fallback.kind === "initials" && (p.identity.state !== "verified"
            || p.fallback.source !== "verified-login" || p.fallback.text !== p.identity.login[0].toUpperCase())) throw new TypeError("Initials must come from the verified GitHub login.");
    }
    const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
        && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
    const integer = value => Number.isSafeInteger(value) && value >= 0;
    function validControlStatus(value, view) {
        return exact(value, ["schemaVersion", "mode", "runtimeId", "stage", "authorizationRevision", "generation",
            "wire", "retained", "collection", "actions", "maxWaitMs", "freshnessMs", "enforcement",
            ...(value && Object.hasOwn(value, "collectionMode") ? ["collectionMode"] : [])])
            && value.schemaVersion === 1 && value.mode === "enforced" && ["private-fixture", "copilot-only"].includes(value.stage)
            && value.collectionMode === view.collectionMode
            && (!Object.hasOwn(value, "collectionMode") || ["source-aware", "copilot-only"].includes(value.collectionMode))
            && value.runtimeId === view.runtimeId && integer(value.authorizationRevision) && integer(value.generation)
            && ["signed-in", "signed-out"].includes(value.wire) && typeof value.retained === "boolean"
            && ["enabled", "paused"].includes(value.collection) && value.maxWaitMs === 1000 && value.freshnessMs === 5000
            && Array.isArray(value.actions) && value.actions.length <= 2
            && new Set(value.actions).size === value.actions.length
            && value.actions.every(action => ["wire-sign-in", "wire-sign-out"].includes(action))
            && exact(value.enforcement, ["backendReads", "acquisition", "accountPartitions", "clientClearance"])
            && value.enforcement.backendReads === "generation-fenced";
    }
    function matchesObservation(value, view) {
        const observed = view.state;
        return !observed || value.authorizationRevision >= observed.authorizationRevision && value.generation >= observed.generation
            && (value.authorizationRevision !== observed.authorizationRevision
                || ["generation", "wire", "retained", "collection"].every(key => value[key] === observed[key]));
    }
    function statusCurrent() {
        const value = controlStatus, view = accessView, owner = statusOwner;
        return value && view?.mode === "enforced" && view.state && controlCurrent(owner)
            && !disposed && value === controlStatus && view === accessView && owner === statusOwner
            && value.runtimeId === view.runtimeId && matchesObservation(value, view);
    }
    function paintGate() {
        if (disposed) return;
        const presentation = presentationRevision, view = accessView, value = controlStatus, operation = pendingGate;
        const available = view?.mode === "enforced";
        let text = value?.wire === "signed-out" ? "Sign in to WIRE" : "Sign out";
        let disabled = true, feedback = gateError;
        if (operation) {
            const word = operation.action === "wire-sign-in" ? "sign-in" : "sign-out";
            text = operation.inFlight ? (operation.action === "wire-sign-in" ? "Signing in..." : "Signing out...")
                : `Check ${word}`;
            const owned = controlCurrent(operation.owner);
            disabled = !available || actionBusy || operation.inFlight || !owned;
            if (!owned) feedback = `The ${word} result is unconfirmed. Reopen WIRE.`;
        } else if (actionBusy) {
            text = "Checking WIRE access...";
        } else if (statusError) {
            text = "Check connection";
            disabled = !available || !controlCurrent(api.controlToken());
            feedback ||= "WIRE access could not be read.";
        } else if (statusCurrent()) {
            const action = controlStatus.wire === "signed-out" ? "wire-sign-in" : "wire-sign-out";
            disabled = !controlStatus.actions.includes(action);
        }
        if (!controlCurrent(api.controlToken()) || !pendingGate && ["suspended", "clearance-failed"].includes(accessView?.reason)) disabled = true;
        if (!presentationActive(presentation) || view !== accessView || value !== controlStatus || operation !== pendingGate) return;
        accountSlot.hidden = !available;
        gateLabel.textContent = text; gate.disabled = disabled;
        if (confirming && (disabled || text !== "Sign out")) showList();
        gateMessage.textContent = feedback; gateMessage.hidden = !feedback;
        gateMessage.dataset.tone = operation ? "unconfirmed" : "error";
        if (menu.matches(":popover-open")) position();
    }
    async function refreshControlStatus() {
        if (disposed || accessView?.mode !== "enforced") return null;
        if (statusRead) { statusAgain = true; return statusRead; }
        const owner = api.controlToken();
        if (!controlCurrent(owner)) { controlStatus = null; paintGate(); return null; }
        statusAgain = false;
        statusRead = (async () => {
            try {
                const value = await api("/api/access/status");
                if (disposed || !controlCurrent(owner)) return null;
                const view = api.accessState();
                if (view.mode !== "enforced" || !validControlStatus(value, view)) throw new Error("Invalid WIRE access status.");
                if (!matchesObservation(value, view)) { statusAgain = true; return null; }
                accessView = view;
                controlStatus = value;
                statusOwner = owner; statusError = false; statusAgain = false;
                if (!value.retained && current) withdrawAccess();
                paintProfile();
                return controlStatus;
            } catch {
                if (!disposed && controlCurrent(owner)) { controlStatus = null; statusOwner = null; statusError = true; }
                return null;
            } finally {
                if (!disposed) paintGate();
            }
        })();
        try { return await statusRead; }
        finally {
            statusRead = null;
            if (!disposed && statusAgain) { statusAgain = false; void refreshControlStatus(); }
        }
    }
    function acceptReceipt(value, operation) {
        if (!exact(value, ["operationId", "action", "generation", "outcome", "reason", "revocation"])
            || value.operationId !== operation.id || value.action !== operation.action || !integer(value.generation) || value.generation <= operation.generation
            || !["pending", "completed", "failed", "cancelled", "ambiguous"].includes(value.outcome)
            || value.reason !== null && (typeof value.reason !== "string" || !/^[a-z][a-z0-9-]{0,80}$/.test(value.reason))
            || value.revocation !== null && (!exact(value.revocation, ["scope", "partition"])
                || value.revocation.scope !== "wire" || value.revocation.partition !== null)
            || operation.action === "wire-sign-in" && value.revocation !== null
            || operation.action === "wire-sign-out" && value.revocation === null
            || value.outcome === "completed" && value.reason !== null) {
            throw new Error("The original WIRE action receipt could not be verified.");
        }
        if (["pending", "ambiguous"].includes(value.outcome)) {
            gateError = "Result still unconfirmed.";
            return false;
        }
        pendingGate = null;
        gateError = value.outcome === "completed" ? ""
            : operation.action === "wire-sign-in" ? "Sign in could not be completed." : "Sign out could not be completed.";
        return true;
    }
    function captureAction() {
        if (gate.disabled || !gate.checkVisibility()) return null;
        if (pendingGate) return { kind: "receipt", id: pendingGate.id, owner: pendingGate.owner };
        if (!statusCurrent() || statusError) return { kind: "status", owner: api.controlToken() };
        return { kind: "command", action: controlStatus.wire === "signed-out" ? "wire-sign-in" : "wire-sign-out",
            generation: controlStatus.generation, owner: api.controlToken() };
    }
    async function runGate(expected) {
        if (disposed || gate.disabled || !gate.checkVisibility() || actionBusy) return;
        if (!expected || expected.kind === "receipt" && pendingGate?.id !== expected.id
            || expected.kind !== "receipt" && pendingGate) return;
        const view = api.accessState();
        if (view.mode !== "enforced") return;
        accessView = view;
        if (!pendingGate && ["suspended", "clearance-failed"].includes(view.reason)) { paintGate(); return; }
        actionBusy = true;
        const recovering = pendingGate;
        const intent = expected.kind === "command" ? expected.action : null;
        const owner = expected.owner;
        gateError = ""; paintGate();
        let operation = recovering;
        try {
            if (!controlCurrent(owner)) return;
            if (recovering) {
                recovering.inFlight = true; paintGate();
                const receipt = await api("/api/access/receipt", { schemaVersion: 1, operationId: recovering.id }, { controlToken: owner });
                if (disposed || pendingGate !== recovering || !controlCurrent(owner)) return;
                if (receipt === null) {
                    gateError = "Result unconfirmed.";
                } else acceptReceipt(receipt, recovering);
                await refreshControlStatus();
                return;
            }
            const latest = await refreshControlStatus();
            if (disposed || !latest || !controlCurrent(owner) || !intent) return;
            if (!latest.actions.includes(intent) || expected.generation !== latest.generation
                || (intent === "wire-sign-in") !== (latest.wire === "signed-out")) {
                gateError = "WIRE access changed.";
                return;
            }
            operation = { id: crypto.randomUUID(), action: intent, generation: latest.generation, owner, inFlight: true };
            pendingGate = operation; paintGate();
            const receipt = await api("/api/access/command", {
                schemaVersion: 1, action: intent, operationId: operation.id, generation: operation.generation,
            }, { controlToken: owner });
            if (disposed || pendingGate !== operation || !controlCurrent(owner)) return;
            acceptReceipt(receipt, operation);
            await refreshControlStatus();
        } catch (error) {
            if (disposed) return;
            if (operation && pendingGate === operation) {
                if (!recovering && error.code === "request_rejected" && error.outcome !== "unknown") {
                    pendingGate = null; gateError = "The action did not start.";
                } else {
                    gateError = "Result unconfirmed.";
                }
            } else {
                statusError = true;
            }
        } finally {
            if (operation) operation.inFlight = false;
            actionBusy = false;
            if (!disposed) paintGate();
        }
    }
    listen(gate, "pointerdown", event => { if (event.button === 0) activation = captureAction(); });
    listen(gate, "pointercancel", () => { activation = null; });
    listen(gate, "keydown", event => {
        if (!["Enter", " "].includes(event.key)) return;
        if (event.repeat) { event.preventDefault(); return; }
        activation = captureAction();
    });
    listen(gate, "click", event => {
        const expected = activation || captureAction();
        activation = null;
        if (event.detail > 1) return;
        if (expected?.kind === "command" && expected.action === "wire-sign-out" && gateLabel.textContent === "Sign out") {
            askSignOut(expected); return;
        }
        void runGate(expected);
    });
    function withdrawAccess() {
        if (disposed) return;
        const presentation = ++presentationRevision;
        const hadPrivatePresentation = current !== null || profileToken !== null || imageKey !== null;
        current = null; profileToken = null;
        clearTimers(); retireImages();
        gate.disabled = true;
        paintProfile();
        if (hadPrivatePresentation && presentationActive(presentation)) {
            ux.hideTooltip();
            if (presentationActive(presentation)) close();
        }
    }
    function receiveAccess() {
        if (disposed) return;
        const presentation = presentationRevision;
        const value = api.accessState(), owner = api.controlToken();
        if (!presentationActive(presentation)) return;
        const key = JSON.stringify([value.mode, value.runtimeId, value.epoch, value.reason,
            value.state?.authorizationRevision, value.state?.generation, value.state?.wire]);
        const changed = key !== accessKey || owner !== accessOwner;
        accessKey = key; accessOwner = owner; accessView = value;
        if (value.mode !== "enforced") {
            controlStatus = null; statusOwner = null; statusError = false;
            withdrawAccess(); paintGate(); return;
        }
        const ownerLost = statusOwner && !controlCurrent(statusOwner);
        if (!presentationActive(presentation)) return;
        if (ownerLost || controlStatus && !matchesObservation(controlStatus, value)) {
            controlStatus = null; statusOwner = null;
        }
        paintProfile();
        if (!presentationActive(presentation)) return;
        paintGate();
        if (!presentationActive(presentation)) return;
        if (changed && controlCurrent(owner) && presentationActive(presentation) && value.state
            && !["suspended", "clearance-failed"].includes(value.reason)) void refreshControlStatus();
    }
    function receive(snapshot, publicationToken) {
        if (disposed) throw new Error("Account presentation was disposed.");
        if (publicationToken === undefined) throw new TypeError("Profile delivery requires its original publication token.");
        const startingRevision = presentationRevision;
        if (!publicationCurrent(publicationToken) || !presentationActive(startingRevision)) return false;
        const access = api.accessState();
        if (!presentationActive(startingRevision) || access.mode !== "enforced") return false;
        const delivery = structuredClone(snapshot);
        if (!presentationActive(startingRevision)) return false;
        validateProfile(delivery?.github);
        const previousIdentity = current?.github.profile?.identity.login;
        const nextIdentity = delivery.github.profile?.identity.login;
        if (current && previousIdentity && nextIdentity && previousIdentity !== nextIdentity) close(true);
        if (!presentationActive(startingRevision)) return false;
        clearTimers();
        const presentation = ++presentationRevision;
        current = delivery;
        profileToken = publicationToken;
        paintProfile();
        if (!presentationActive(presentation)) return false;
        const profile = delivery.github.profile;
        if (profile?.identity.expiresAt > Date.now()) later(profile.identity.expiresAt, paintProfile);
        if (profile?.avatar.expiresAt > Date.now()) later(profile.avatar.expiresAt, paintProfile);
        paintGate();
        return presentationActive(presentation);
    }
    listen(window, "focus", paintProfile);
    listen(document, "visibilitychange", paintProfile);
    paintProfile(); paintGate();
    return {
        receive, receiveAccess, withdrawAccess, setCollectionState,
        hasUnfinishedChange: () => Boolean(actionBusy || pendingGate),
        dispose() {
            if (disposed) return;
            withdrawAccess(); close(); disposed = true;
            controlStatus = null; statusOwner = null; pendingGate = null; accessView = null; accessOwner = null; activation = null;
            abort.abort(); navigation.disconnect(); ux.hideTooltip();
            menu.remove(); entry.remove(); accountSlot.classList.remove("wire-account-slot");
            accountSlot.hidden = hidden;
        },
    };
}
