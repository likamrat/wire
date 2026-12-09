// Keeps a tab's unsaved edits across a reload or a WIRE restart. Each change is
// saved as it happens to this tab's own session storage, so a tab that sleeps
// through an update loses nothing. Edits are bound to the store and source
// scope the runtime reports; Save or Cancel ends the draft and clears them.
export const unsavedKey = "wire.unsaved-edits.v1";
const kinds = "input:not([type=hidden],[type=password],[type=file],[type=search],[type=button],[type=submit],[type=reset],[type=image]),textarea,select";
const boxed = node => node.type === "checkbox" || node.type === "radio";
// A field is found again by its id, a radio group by its name, and an unnamed
// checkbox by its value inside the nearest element with an id.
function keyOf(node) {
    if (node.id) return node.id;
    if (node.type === "radio" && node.name) return "radio:" + node.name;
    const host = node.type === "checkbox" && node.value && node.parentElement?.closest("[id]");
    return host ? `box:${host.id}:${node.value}` : null;
}
// Prepared report copies and other dialog editors stay in page memory only.
const eligible = node => node?.nodeType === 1 && node.matches(kinds) && !node.closest("dialog,[data-unsaved=off]") && keyOf(node) !== null;
function locate(key) {
    if (key.startsWith("radio:")) return [...document.querySelectorAll("input[type=radio]")].filter(node => node.name === key.slice(6));
    if (key.startsWith("box:")) {
        const [, host, ...value] = key.split(":"), container = document.getElementById(host);
        return container ? [...container.querySelectorAll("input[type=checkbox]")].filter(node => !node.id && node.value === value.join(":")) : [];
    }
    const node = document.getElementById(key);
    return node ? [node] : [];
}
function read(key, nodes) {
    if (key.startsWith("radio:")) return { id: key, value: nodes.find(node => node.checked)?.value ?? "" };
    const [node] = nodes;
    if (boxed(node)) return { id: key, checked: node.checked };
    if (node.multiple) return { id: key, values: [...node.selectedOptions].map(option => option.value) };
    return { id: key, value: node.value };
}
// The control a restore acts on: the radio to choose, or the field itself.
const target = (nodes, field) => field.id.startsWith("radio:") ? nodes.find(node => node.value === field.value) : nodes[0];
const matches = (nodes, field) => JSON.stringify(read(field.id, nodes)) === JSON.stringify(field);
function valid(field) {
    return field && typeof field.id === "string" && field.id.length <= 160 && (typeof field.checked === "boolean"
        || typeof field.value === "string" && field.value.length <= 20000
        || Array.isArray(field.values) && field.values.length <= 500 && field.values.every(value => typeof value === "string" && value.length <= 2000));
}
// Set the value the way a person would, so each editor's own handlers record the draft.
function write(node, field) {
    if (node.type === "radio") { if (!node.checked) node.click(); return; }
    if (boxed(node)) { if (node.checked !== field.checked) node.click(); return; }
    if (node.multiple) for (const option of node.options) option.selected = field.values.includes(option.value);
    else {
        const prototype = node.localName === "textarea" ? HTMLTextAreaElement.prototype : node.localName === "select" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value").set.call(node, field.value);
    }
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * @param {{ areas: () => (Element | null | undefined)[], onRestored?: (result: { restored: number, missing: number }) => void,
 *   ready?: () => boolean, storage?: Storage, wait?: number }} options
 */
export function createUnsavedEdits({ areas, onRestored = () => {}, ready = () => true, storage = globalThis.sessionStorage, wait = 30000 }) {
    const touched = new Set();
    // While a restart is under way, or the page is leaving, editors may tear down their
    // drafts. Only Save or Cancel in a live page clears the record.
    let scope = null, timer, restoring = false, available = true, preserving = false, era = 0;
    function current() {
        const containers = areas().filter(Boolean);
        if (!containers.length) return [];
        return [...touched].flatMap(key => {
            const nodes = locate(key).filter(node => eligible(node) && node.isConnected && containers.some(area => area.contains(node)));
            return nodes.length ? [read(key, nodes)] : [];
        });
    }
    function save(keep = preserving) {
        clearTimeout(timer); timer = undefined;
        if (!scope || restoring || !available) return;
        try {
            const fields = current();
            if (fields.length) storage.setItem(unsavedKey, JSON.stringify({ v: 1, scope, fields, saved: Date.now() }));
            else if (!keep) storage.removeItem(unsavedKey);
        } catch { available = false; }
    }
    const soon = () => { if (!restoring && timer === undefined) timer = setTimeout(() => save(), 150); };
    for (const type of ["input", "change"]) window.addEventListener(type, event => {
        if (eligible(event.target)) touched.add(keyOf(event.target));
        soon();
    }, true);
    // Save and Cancel end a draft without an input event.
    for (const type of ["click", "keyup", "focusout"]) window.addEventListener(type, soon, true);
    // Leaving keeps the record, except that a save still pending from the live page (such as
    // Cancel just before navigating) runs as that page would have run it.
    const leave = () => save(timer === undefined || preserving);
    window.addEventListener("pagehide", leave, true);
    document.addEventListener("freeze", leave, true);
    // A periodic save only adds: a lost connection can make an editor drop its draft.
    // It leaves a pending save to run, so it can't swallow a Save or Cancel.
    setInterval(() => { if (timer === undefined) save(true); }, 2000);

    // A restore never overrides a person. A field that was on the page when they clicked or typed, and no
    // longer shows the restored value, is theirs now (they changed it, or opened something that reset it).
    let pendingRestore = null;
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, event => {
        if (!event.isTrusted || !pendingRestore) return;
        for (const [id, entry] of pendingRestore) if (locate(id).some(eligible)) entry.seenByPerson = true;
    }, true);

    async function restore(fields) {
        restoring = true;
        const started = era;
        const pending = pendingRestore = new Map(fields.map(field => [field.id, { field, writes: 0 }]));
        let restored = 0;
        try {
            // Editors receive restored values only once nothing blocks the page.
            while (!ready()) await new Promise(resolve => setTimeout(resolve, 200));
            for (const deadline = Date.now() + wait; pending.size && Date.now() < deadline && started === era;) {
                for (const [id, entry] of pending) {
                    const nodes = locate(id).filter(eligible), node = target(nodes, entry.field);
                    if (!node || node.disabled || node.readOnly) continue;
                    if (entry.writes && matches(nodes, entry.field)) {
                        // The editor kept the value through its next paint.
                        if (Date.now() - entry.at >= 600) { pending.delete(id); touched.add(id); restored++; }
                        continue;
                    }
                    if (entry.seenByPerson) { pending.delete(id); continue; }
                    if (entry.writes >= 4) continue;
                    write(node, entry.field); touched.add(id);
                    entry.writes++; entry.at = Date.now();
                }
                await new Promise(resolve => setTimeout(resolve, 200));
            }
        } finally {
            restoring = false; pendingRestore = null;
            if (started === era) {
                // Fields that couldn't be placed stay recorded for this tab's next load.
                save(pending.size > 0);
                if (restored || pending.size) onRestored({ restored, missing: pending.size });
            }
        }
    }
    // Access was withdrawn or changed hands. Nothing typed before this point is kept or restored.
    function withdraw() {
        era++; scope = null; touched.clear(); clearTimeout(timer); timer = undefined; preserving = false;
        try { storage.removeItem(unsavedKey); } catch { /* nothing else to clear */ }
    }
    return {
        withdraw,
        /** The runtime's store and source scope. The first one decides what this page may restore. */
        bind(next) {
            if (typeof next !== "string" || !/^[a-f0-9]{64}$/.test(next) || next === scope) return;
            // A different account, sign-in or source: earlier edits belong to someone else.
            if (scope) { withdraw(); scope = next; return; }
            scope = next;
            let saved;
            try { saved = JSON.parse(storage.getItem(unsavedKey) ?? "null"); } catch { available = false; return; }
            if (!saved) return;
            const fields = Array.isArray(saved.fields) ? saved.fields.filter(valid) : [];
            if (saved.v !== 1 || saved.scope !== scope || !fields.length) {
                try { storage.removeItem(unsavedKey); } catch { /* nothing else to clear */ }
                return;
            }
            void restore(fields);
        },
        flush: () => save(true),
        /** Keep the record as it is from now on: this page is about to be replaced. */
        preserve() { save(true); preserving = true; },
        resume() { preserving = false; },
        has() {
            try { return current().length > 0 || storage.getItem(unsavedKey) !== null; } catch { return false; }
        },
        restoring: () => restoring,
    };
}
