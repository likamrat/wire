// One floating notice design for WIRE: Undo after Hide, the update offer and "WIRE updated".
// Each notice fades in at the lower right, never takes focus and leaves on its own only when nobody is using it.

// How long Undo stays after Hide.
export const undoToastMs = 6000;
// After the pointer or focus leaves a notice, at least this long remains so the person can still act.
export const toastLingerMs = 3000;

/**
 * Counts a notice's time only while the tab is visible and nothing holds it. A pointer moving over it or keyboard
 * focus inside it holds it; a notice that appears under a resting pointer isn't held until that pointer moves.
 * Returns stop() for a notice closed some other way.
 */
export function createToastTimer(node, { ms, linger = toastLingerMs, onExpire, win = window }) {
    const doc = win.document, holds = new Set();
    let remaining = ms, since = null, timer, done = false;
    const now = () => win.performance.now();
    function pause() {
        if (since === null) return;
        remaining -= now() - since; since = null; win.clearTimeout(timer);
    }
    function resume() {
        if (done || since !== null || holds.size || doc.hidden) return;
        since = now();
        timer = win.setTimeout(() => { since = null; stop(); onExpire(); }, Math.max(0, remaining));
    }
    function hold(reason, on) {
        if (done) return;
        if (on) { holds.add(reason); pause(); return; }
        if (holds.delete(reason) && !holds.size) { remaining = Math.max(remaining, linger); resume(); }
    }
    const listeners = [
        [node, "pointermove", event => { if (event.movementX || event.movementY) hold("pointer", true); }],
        [node, "pointerleave", () => hold("pointer", false)],
        [node, "focusin", () => hold("focus", true)],
        [node, "focusout", event => { if (!node.contains(event.relatedTarget)) hold("focus", false); }],
        [doc, "visibilitychange", () => doc.hidden ? pause() : resume()],
    ];
    function stop() {
        if (done) return;
        done = true; pause();
        for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
    }
    for (const [target, type, listener] of listeners) target.addEventListener(type, listener);
    if (node.contains(doc.activeElement)) holds.add("focus");
    resume();
    return { stop, held: () => holds.size > 0 || doc.hidden };
}
