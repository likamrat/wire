// Shared by the renderer bundle and the standalone shell.
export function createReportDraftPicker({ api, ux, searchFields, normalize, blocked, changed, announce, erase, libraryLink, openDraft }) {
    let catalog = null, owner = null, lastId = null, writing = false, timer = null, notice = null, noticeEvents;
    let changes;
    const keys = new WeakMap();
    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };
    function dismissNotice() {
        clearTimeout(timer); noticeEvents?.abort(); noticeEvents = null;
        if (notice) { erase(notice); notice.remove(); notice = null; }
    }
    function confirm(trigger, text, included, id, source, publication) {
        dismissNotice();
        notice = el("div", "report-draft-confirmation");
        notice.dataset.membership = included ? "added" : "removed";
        const message = el("span", "draft-confirmation-text", text); message.setAttribute("role", "status");
        if (included) {
            const open = el("button", "draft-confirmation-open"), label = el("span", "draft-confirmation-label", "Open draft");
            open.type = "button"; open.append(ux.icon("report-member"), message, label);
            open.setAttribute("aria-label", `${text}. Open draft`);
            const dismiss = el("button", "icon-only draft-confirmation-dismiss"); dismiss.type = "button";
            dismiss.setAttribute("aria-label", "Dismiss confirmation"); dismiss.append(ux.icon("close"));
            const active = notice;
            open.onclick = () => {
                if (notice !== active || !api.isCurrent(publication)) return;
                dismissNotice(); openDraft({ id, source }, publication);
            };
            dismiss.onclick = () => { dismissNotice(); if (trigger.isConnected) trigger.focus({ preventScroll: true }); };
            notice.append(open, dismiss);
            noticeEvents = new AbortController();
            document.addEventListener("keydown", event => {
                if (event.key === "Tab" && !event.shiftKey && event.target === trigger && !owner) {
                    event.preventDefault(); open.focus({ preventScroll: true });
                } else if (event.key === "Escape" && active.contains(event.target)) {
                    event.preventDefault(); event.stopImmediatePropagation(); dismiss.click();
                }
            }, { capture: true, signal: noticeEvents.signal });
        } else notice.append(ux.icon("report-remove"), message);
        (trigger.closest("dialog:modal") || document.body).append(notice);
        if (!included) timer = setTimeout(dismissNotice, 3500);
    }
    function close(restore = false) {
        if (!owner) return;
        const { panel, trigger, field, events } = owner;
        owner = null;
        events.abort(); field.dispose();
        if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
        if (panel.matches(":popover-open")) panel.hidePopover();
        erase(panel); panel.remove(); trigger.setAttribute("aria-expanded", "false");
    }
    function paint(b) {
        const { id, reader } = keys.get(b);
        const member = catalog?.drafts.filter(d => d.scenarioIds.includes(id)) ?? [];
        const names = member.map(d => d.name).join(", ");
        const label = member.length ? `In ${member.length === 1 ? "draft" : "drafts"}: ${names}` : "Add to report";
        b.classList.toggle("in-draft", Boolean(member.length));
        const role = member.length ? "report-member" : "report-add";
        if (b.firstElementChild.dataset.iconRole !== role) b.firstElementChild.replaceWith(ux.icon(role));
        if (b.lastElementChild.textContent !== label) b.lastElementChild.textContent = label;
        const name = member.length ? `${label}. Add or remove interaction` : label;
        b.setAttribute("aria-label", name);
        if (reader) {
            const value = b.lastElementChild;
            ux.tooltip(b, () => b.getAttribute("aria-expanded") !== "true" && value.scrollWidth > value.clientWidth ? value.textContent : "");
        } else b.title = name;
    }
    function watchSource(source) {
        changes?.close(); changes = null;
        if (!source || typeof BroadcastChannel !== "function") return;
        // A Reports tab can delete a draft while its Analyze tab stays open.
        // Send only an invalidation; each panel reads with its own access.
        changes = new BroadcastChannel(`wire.report-drafts.${source}`);
        changes.onmessage = async ({ data }) => {
            const publication = api.publicationToken();
            if (data !== "deleted" || !publication || catalog?.source !== source || blocked()) return;
            try {
                const fresh = await api("/api/report-drafts/list", {});
                if (api.isCurrent(publication) && catalog?.source === source && fresh.source === source) {
                    accept(fresh); changed();
                }
            } catch (error) {
                if (api.isCurrent(publication) && catalog?.source === source) announce(error.message, "stale");
            }
        };
    }
    function accept(value) {
        if (catalog?.source !== value?.source) { dismissNotice(); watchSource(value?.source); }
        if (value && catalog?.source === value.source
            && (value.boardRevision < catalog.boardRevision || value.revision < catalog.revision)) return;
        if (value?.version === catalog?.version) return;
        close(); catalog = value ?? null;
        if (lastId && !catalog?.drafts.some(d => d.id === lastId)) { lastId = null; dismissNotice(); }
        for (const b of document.querySelectorAll("button.report-draft-trigger")) paint(b);
    }
    function make(id, { reader = false } = {}) {
        const authority = api.publicationToken();
        const b = el("button", "report-draft-trigger");
        b.type = "button"; b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", "false");
        b.append(ux.icon("report-add"), el("span")); keys.set(b, { id, reader }); paint(b);
        b.onclick = () => {
            if (!b.isConnected || writing || !api.isCurrent(authority)) return;
            if (owner?.trigger === b) { close(true); return; }
            const reason = blocked();
            if (reason) { announce(reason, "stale"); return; }
            if (catalog && api.publicationToken()) show(b, id);
        };
        return b;
    }
    function show(trigger, id) {
        close(); dismissNotice();
        const publication = api.publicationToken(), source = catalog.source, events = new AbortController(), opt = { signal: events.signal };
        let offered = null, readFailed = false;
        const panel = el("section", "report-draft-picker"), heading = el("h2", "", "Report drafts");
        panel.setAttribute("popover", "manual"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", heading.textContent);
        const fieldRoot = el("div", "search-capsule"), searchIcon = el("span", "wire-search-icon"), input = el("input", "search-capsule-input");
        const clear = el("button", "quiet search-capsule-clear"); clear.type = "button"; clear.hidden = true;
        const searchLabel = el("label", "draft-search-label", "Search drafts");
        input.id = "draftPickerSearch"; searchLabel.htmlFor = input.id;
        input.type = "search"; input.autocomplete = "off"; input.spellcheck = false; input.placeholder = "Search by name";
        searchIcon.append(ux.icon("search")); fieldRoot.append(searchIcon, input, clear);
        const list = el("div", "report-draft-options"), create = el("button", "quiet", "New draft");
        list.setAttribute("aria-busy", "true");
        create.type = "button";
        const form = el("form"), label = el("label", "", "Draft name"), name = el("input"), submit = el("button", "", "Create draft and add");
        name.maxLength = 100; name.required = true; name.autocomplete = "off"; label.append(name); submit.type = "submit";
        const cancel = el("button", "quiet", "Cancel"); cancel.type = "button";
        const actions = el("div", "draft-create-actions"); actions.append(submit, cancel); form.append(label, actions); form.hidden = true;
        const status = el("p", "draft-picker-status"); status.setAttribute("role", "status");
        const footer = el("div", "draft-picker-footer"); footer.append(create, libraryLink());
        create.prepend(ux.icon("draft-create")); create.disabled = true;
        create.setAttribute("aria-expanded", "false");
        submit.disabled = true; name.oninput = () => { submit.disabled = !name.value.trim(); };
        panel.append(heading, searchLabel, fieldRoot, list, status, form, footer);
        function current() { return owner?.panel === panel && trigger.isConnected && api.isCurrent(publication) && !blocked(); }
        async function edit(command, text) {
            if (!current() || !offered || writing) return;
            writing = true; panel.setAttribute("aria-busy", "true");
            try {
                const result = await api("/api/report-drafts/edit", { expected: offered.version, scenarioId: id, ...command });
                if (!api.isCurrent(publication)) return;
                if (current()) close(true);
                if (catalog?.source !== source || result.catalog?.source !== source) {
                    announce("The source changed. Reopen the picker to check this draft.", "stale"); return;
                }
                lastId = result.draftId; accept(result.catalog); changed();
                const saved = catalog.drafts.find(d => d.id === result.draftId);
                if (!saved || saved.scenarioIds.includes(id) !== command.included) {
                    announce("Draft membership changed. Reopen the picker to check this interaction.", "stale"); return;
                }
                if (trigger.isConnected) confirm(trigger, text, command.included, saved.id, source, publication);
            } catch (error) {
                if (!api.isCurrent(publication)) return;
                close(true);
                announce(`${error.message} Check current draft membership before trying again.`, "stale");
                try {
                    const latest = await api("/api/report-drafts/list", {});
                    if (api.isCurrent(publication)) { accept(latest); changed(); }
                } catch (readError) { if (api.isCurrent(publication)) announce(readError.message, "stale"); }
            } finally { writing = false; }
        }
        form.onsubmit = e => { e.preventDefault(); const title = name.value.trim(); if (title) void edit({ name: title, included: true }, `Added to ${title}`); };
        function toggleCreate(show) {
            form.hidden = !show; create.hidden = show; create.setAttribute("aria-expanded", String(show));
            if (!show) { name.value = ""; submit.disabled = true; }
            place(); (show ? name : create).focus({ preventScroll: true });
        }
        create.onclick = () => toggleCreate(true);
        cancel.onclick = () => toggleCreate(false);
        function place() {
            if (!trigger.isConnected) { close(); return; }
            const r = trigger.getBoundingClientRect(), w = document.documentElement.clientWidth, h = innerHeight;
            panel.style.maxWidth = `${w - 16}px`;
            panel.style.left = `${Math.max(8, Math.min(r.left, w - panel.offsetWidth - 8))}px`;
            const up = r.bottom + panel.offsetHeight + 8 > h && r.top > h - r.bottom;
            panel.dataset.side = up ? "top" : "bottom";
            panel.style.top = `${Math.max(8, Math.min(up ? r.top - panel.offsetHeight - 4 : r.bottom + 4, h - panel.offsetHeight - 8))}px`;
        }
        function filter() {
            if (list.hasChildNodes()) erase(list);
            list.replaceChildren();
            const needle = normalize(input.value.trim());
            const rows = (offered?.drafts ?? []).filter(d => normalize(d.name).includes(needle)).sort((a,b) => Number(b.id === lastId) - Number(a.id === lastId));
            for (const d of rows) {
                const included = d.scenarioIds.includes(id), row = el("button", "draft-choice");
                row.type = "button"; row.append(ux.icon("reports"), el("span", "", d.name));
                if (included) row.append(el("small", "", "Remove"), ux.icon("select-check"));
                row.setAttribute("aria-label", `${included ? "Remove from" : "Add to"} ${d.name}`);
                row.onclick = () => void edit({ id: d.id, included: !included }, `${included ? "Removed from" : "Added to"} ${d.name}`);
                list.append(row);
            }
            status.textContent = readFailed ? "Drafts unavailable. Refresh Analyze and try again."
                : !offered ? "Loading drafts…" : !offered.drafts.length ? "No drafts yet." : !rows.length ? "No matching drafts." : "";
            status.hidden = !status.textContent;
            if (panel.isConnected) place();
        }
        const field = searchFields.mount(input, { clearLabel: "Clear draft search", onInput: filter });
        owner = { panel, trigger, events, field }; filter();
        (trigger.closest("dialog:modal") || document.body).append(panel); panel.showPopover(); place();
        trigger.setAttribute("aria-expanded", "true");
        input.focus({ preventScroll: true });
        // A draft may have been created in another tab since the last Analyze snapshot.
        void (async () => {
            try {
                const latest = await api("/api/report-drafts/list", {});
                if (owner?.panel !== panel || !api.isCurrent(publication)) return;
                if (!latest || latest.source !== source || catalog?.source !== source) {
                    readFailed = true;
                } else {
                    if (latest.revision >= catalog.revision && latest.boardRevision >= catalog.boardRevision) catalog = latest;
                    offered = catalog;
                    for (const b of document.querySelectorAll("button.report-draft-trigger")) paint(b);
                    create.disabled = false;
                }
            } catch (error) {
                if (owner?.panel !== panel || !api.isCurrent(publication)) return;
                readFailed = true;
                status.title = error.message;
            }
            list.setAttribute("aria-busy", "false");
            filter();
        })();
        document.addEventListener("pointerdown", e => { if (!panel.contains(e.target) && !trigger.contains(e.target)) close(); }, { ...opt, capture: true });
        document.addEventListener("focusin", e => { if (!panel.contains(e.target) && e.target !== trigger) close(); }, opt);
        document.addEventListener("keydown", e => {
            if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(true); }
            if (["ArrowUp", "ArrowDown"].includes(e.key) && (e.target === input || list.contains(e.target))) {
                const rows = [...list.children]; if (!rows.length) return;
                e.preventDefault(); const i = rows.indexOf(document.activeElement);
                rows[i < 0 ? e.key === "ArrowDown" ? 0 : rows.length - 1
                    : (i + (e.key === "ArrowDown" ? 1 : rows.length - 1) + rows.length) % rows.length].focus();
            }
            if (e.key === "Enter" && e.target === input && !e.isComposing) { e.preventDefault(); list.firstElementChild?.click(); }
        }, { ...opt, capture: true });
        window.addEventListener("resize", place, opt);
        document.addEventListener("scroll", place, { ...opt, capture: true });
    }
    return { make, accept, close, dismissNotice, notifyDeleted: () => changes?.postMessage("deleted"), read: () => catalog, withdrawAccess() {
        close(); dismissNotice(); watchSource(null); catalog = null; lastId = null;
    } };
}
