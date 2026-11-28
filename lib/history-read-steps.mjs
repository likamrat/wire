import { randomUUID } from "node:crypto";
import { BoardError } from "./store.mjs";

// Both history actions share one bounded continuation slot per runtime. A receipt can
// report a result, but only the owning panel's current single-use step can continue it.
export function historyReadSteps(slot, now, forget) {
    let active = null;
    function discard(owner, id) {
        if (!active || owner !== undefined && owner !== active.owner || id !== undefined && id !== active.operationId) return;
        const entry = active;
        active = null; slot.current = null;
        clearTimeout(entry.timer);
        entry.carry = null; forget(entry.operationId);
    }
    function take(owner, input, phase) {
        if (!active || active.owner !== owner || active.operationId !== input.operationId || active.phase !== phase
            || typeof input.continuation !== "string" || active.continuation !== input.continuation || active.expires <= now()) {
            throw new BoardError("This step is unavailable to this panel. It was not repeated.", 409);
        }
        active.continuation = null;
        return active;
    }
    function hold(entry, phase, part) {
        if (slot.current && slot.current !== entry) throw new BoardError("Another large-chat review is active. Finish or cancel it first.", 409);
        if (entry.expires <= now()) throw new BoardError("The reading step expired. Nothing was saved.", 409);
        if (!entry.timer) {
            entry.timer = setTimeout(() => discard(entry.owner, entry.operationId), entry.expires - now());
            entry.timer.unref();
        }
        entry.carry = part.more; entry.phase = phase; entry.continuation = randomUUID();
        active = slot.current = entry;
        return { phase, operationId: entry.operationId, continuation: entry.continuation,
            expiresAt: new Date(entry.expires).toISOString(), progress: part.progress };
    }
    return { get active() { return active; }, discard, take, hold };
}
