import { createHash } from "node:crypto";

// Chats asking WIRE at the same time each read the same saved activity, and each read used to work out the same
// failure facts, report catalog and request activity again. Those depend only on the saved state, never on the
// question, view or time zone, so they are worked out once and reused by reads of exactly that saved state under
// the same access. The evidence a state names is content-addressed, so any save, including a deletion or a
// Settings change that hides chats, gives a different key: the next read works the facts out again and the
// earlier ones are dropped. A build that fails keeps nothing. Facts are kept for one store at a time, and for
// only a minute after the last read that used them.
const KEEP_MS = 60_000;
const kept = new Map();

export function savedStateFacts(dir, state, access, build) {
    const key = createHash("sha256").update(JSON.stringify([state, access])).digest("hex");
    let entry = kept.get(dir);
    if (entry?.key !== key) {
        if (entry) { clearTimeout(entry.timer); kept.delete(dir); }
        entry = { key, facts: build() };
        kept.set(dir, entry);
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { if (kept.get(dir) === entry) kept.delete(dir); }, KEEP_MS);
    entry.timer.unref?.();
    return entry.facts;
}
