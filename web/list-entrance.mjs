// Rows of a newly shown list (Interactions, Saved library) fade in one after another. Rows already on screen never
// replay: a refresh, a restored row or a return to the same list keeps them still. Timing comes from the --motion-*
// tokens, and reduced motion shows rows at once. Input wins over the entrance: a key, pointer press, focus change or wheel
// settles every row at once, so positions saved for a later return (a reader's origin) are the rows' real places.
// Serialized with the shell, so it imports nothing.
export function mountListEntrance({ hosts, win = window }) {
    const doc = win.document, reduced = win.matchMedia("(prefers-reduced-motion: reduce)");
    const seen = new Map(), observers = [], running = new Set(), input = new AbortController();
    function token(name) { return win.getComputedStyle(doc.documentElement).getPropertyValue(name).trim(); }
    function enter(rows) {
        const duration = parseFloat(token("--motion-entrance")), step = parseFloat(token("--motion-stagger"));
        const limit = parseInt(token("--motion-stagger-limit"), 10), rise = token("--motion-rise"), easing = token("--motion-ease-out");
        if (!(duration > 0)) return;
        rows.slice(0, limit > 0 ? limit : 8).forEach((row, index) => {
            const animation = row.animate([{ opacity: 0, transform: `translateY(${rise})` }, { opacity: 1, transform: "none" }],
                { duration, delay: index * (step || 0), easing: easing || "ease-out", fill: "backwards" });
            running.add(animation);
            animation.finished.catch(() => {}).finally(() => running.delete(animation));
        });
    }
    function scan(host) {
        const rows = [...host.querySelectorAll("article[data-view-key]")].filter(row => !row.parentElement.closest("article"));
        if (!rows.length) return;
        const before = seen.get(host) ?? new Set(), keys = rows.map(row => row.dataset.viewKey);
        const fresh = rows.filter((row, index) => !before.has(keys[index]));
        // A new set of rows enters (first view, another page, a changed filter). One row coming back is Undo's own slide.
        if (fresh.length && (fresh.length > 1 || !before.size) && !reduced.matches && !doc.hidden) enter(fresh);
        seen.set(host, new Set(keys));
    }
    function settle() { for (const animation of [...running]) animation.finish(); }
    for (const type of ["keydown", "pointerdown", "focusin", "wheel"]) doc.addEventListener(type, settle, { capture: true, passive: true, signal: input.signal });
    for (const host of hosts) {
        if (!host) continue;
        const observer = new win.MutationObserver(() => scan(host));
        observer.observe(host, { childList: true, subtree: true });
        observers.push(observer);
        scan(host);
    }
    return { dispose() { input.abort(); settle(); for (const observer of observers) observer.disconnect(); } };
}
