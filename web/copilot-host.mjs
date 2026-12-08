// WIRE inside the GitHub Copilot app. The WIRE plugin's panel frames this page and
// says so with a message from its own loopback origin; browser WIRE never receives one,
// so Copilot-only actions stay hidden there. WIRE sends only references the plugin
// can re-read from WIRE itself: no prompt text and no recorded results.
const BOOKMARK = /^interaction-bookmark-v2-[0-9a-f]{32}$/;
// WIRE's hidden-card storage (web/card-visibility.mjs): `${HIDDEN_PREFIX}<owner>.<ref>`.
const HIDDEN_PREFIX = "wire.hidden-card.v1.";
const HIDDEN_REF = /^card-[a-f0-9]{32}$/;

function loopback(origin) {
    try {
        const url = new URL(origin);
        return url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname) && url.origin === origin;
    } catch {
        return false;
    }
}

export function createCopilotHost({ win = window, doc = document, timeoutMs = 20000, viewMs = 1000 } = {}) {
    let host = null, lastView = null, onHost = () => {}, record = null, focused = null;
    const pending = new Map();
    // The cards in view, and the page's first cards in list order (cards can be on the page but out of view,
    // scrolled past or below charts), as opaque record references only.
    function cards() {
        const height = win.innerHeight || doc.documentElement.clientHeight, seen = [], listed = [];
        for (const card of doc.querySelectorAll("[data-interaction-record]")) {
            const value = card.dataset.interactionRecord, box = card.getBoundingClientRect();
            if (!BOOKMARK.test(value) || box.height <= 0) continue;
            if (listed.length < 20 && !listed.includes(value)) listed.push(value);
            if (seen.length < 20 && box.bottom > 0 && box.top < height && !seen.includes(value)) seen.push(value);
            if (seen.length >= 20 && listed.length >= 20) break;
        }
        return { seen, listed };
    }
    function touched(event) {
        const value = event.target?.closest?.("[data-interaction-record]")?.dataset.interactionRecord;
        if (BOOKMARK.test(value ?? "") && value !== focused) { focused = value; report(); }
    }
    // The cards hidden in this WIRE, as their opaque visibility references, so the agent withholds them too.
    // Read straight from WIRE's hidden-card storage (both durations) rather than the cards in the current scope,
    // so a card hidden outside today's filters still counts. Unreadable storage hides every card, as WIRE does.
    function hiddenCards() {
        const refs = [];
        try {
            for (const storage of [win.sessionStorage, win.localStorage]) for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                const ref = key?.startsWith(HIDDEN_PREFIX) ? key.slice(key.lastIndexOf(".") + 1) : null;
                if (HIDDEN_REF.test(ref ?? "") && !refs.includes(ref)) refs.push(ref);
            }
        } catch {
            return { hidden: [], hiddenUnknown: true };
        }
        return { hidden: refs.sort().slice(0, 2000), hiddenUnknown: false };
    }
    // Tells the panel which WIRE page is showing, so the agent can answer "what I have open".
    // WIRE addresses hold filters and opaque record references, never Search text or prompts.
    function report() {
        if (!host?.features.has("current-view")) return;
        const path = win.location.pathname + win.location.search;
        const reading = path.startsWith("/request") && BOOKMARK.test(record ?? "") ? record : null;
        const { seen, listed } = cards(), last = reading ?? (focused && doc.querySelector(`[data-interaction-record="${focused}"]`) ? focused : null);
        const hidden = hiddenCards();
        const key = JSON.stringify([path, reading, seen, listed, last, hidden]);
        if (key === lastView) return;
        lastView = key;
        win.parent.postMessage({ type: "wire-copilot-view", version: 1, path, ...(reading && { record: reading }),
            cards: seen, listed, ...(last && { focused: last }), ...hidden }, host.origin);
    }
    function watchView() {
        doc.addEventListener("focusin", touched);
        doc.addEventListener("pointerdown", touched);
        report();
        win.setInterval(report, viewMs);
    }
    const framed = (() => { try { return win.parent !== win; } catch { return true; } })();
    if (framed) {
        win.addEventListener("message", event => {
            if (event.source !== win.parent || !loopback(event.origin)) return;
            const data = event.data;
            if (data?.type === "wire-copilot-host" && data.version === 1 && Array.isArray(data.features)) {
                const first = !host;
                host = { origin: event.origin, features: new Set(data.features.filter(item => typeof item === "string")) };
                doc.documentElement.dataset.copilotHost = [...host.features].join(" ");
                if (first) onHost();
                if (first && host.features.has("current-view")) watchView();
            } else if (data?.type === "wire-copilot-result" && host?.origin === event.origin && pending.has(data.id)) {
                pending.get(data.id)({ ok: data.ok === true, message: typeof data.message === "string" ? data.message.slice(0, 300) : "" });
                pending.delete(data.id);
            }
        });
        win.parent.postMessage({ type: "wire-copilot-hello", version: 1 }, "*");
    }
    return {
        available: feature => Boolean(host?.features.has(feature)),
        // Runs once when a Copilot panel announces itself, so already-rendered views can add its actions.
        onAvailable(callback) { onHost = callback; if (host) callback(); },
        // The interaction the reader shows now, as its opaque record reference.
        reading(value) { record = BOOKMARK.test(value ?? "") ? value : null; report(); },
        // Hands every problem on one interaction to the WIRE agent in the user's current Copilot conversation.
        askAgent({ interactionId, record, calls = [] }) {
            if (!host?.features.has("ask-agent")) return Promise.resolve({ ok: false, message: "Open WIRE inside GitHub Copilot to ask the WIRE agent." });
            const id = (win.crypto?.randomUUID?.() ?? String(Math.random()).slice(2));
            const request = {
                interactionId: String(interactionId ?? "").slice(0, 300),
                record: BOOKMARK.test(record ?? "") ? record : null,
                calls: (Array.isArray(calls) ? calls : []).slice(0, 50).map(call => ({
                    toolCallId: String(call?.toolCallId ?? "").slice(0, 300), tool: String(call?.tool ?? "").slice(0, 100),
                    startedAt: String(call?.startedAt ?? "").slice(0, 40),
                    ...(Number.isSafeInteger(call?.number) && call.number > 0 && { number: call.number }),
                })),
            };
            return new Promise(resolve => {
                const timer = win.setTimeout(() => { pending.delete(id); resolve({ ok: false, message: "Copilot didn't confirm. Check your chat before trying again." }); }, timeoutMs);
                pending.set(id, result => { win.clearTimeout(timer); resolve(result); });
                win.parent.postMessage({ type: "wire-copilot-ask", version: 1, id, request }, host.origin);
            });
        },
    };
}
