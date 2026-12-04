// WIRE inside the GitHub Copilot app. The WIRE plugin's panel frames this page and
// says so with a message from its own loopback origin; browser WIRE never receives one,
// so Copilot-only actions stay hidden there. WIRE sends only references the plugin
// can re-read from WIRE itself: no prompt text and no recorded results.
const BOOKMARK = /^interaction-bookmark-v1-[0-9a-f]{32}$/;

function loopback(origin) {
    try {
        const url = new URL(origin);
        return url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname) && url.origin === origin;
    } catch {
        return false;
    }
}

export function createCopilotHost({ win = window, doc = document, timeoutMs = 20000, viewMs = 1000 } = {}) {
    let host = null, lastView = null, onHost = () => {}, record = null;
    const pending = new Map();
    // Tells the panel which WIRE page is showing, so the agent can answer "what I have open".
    // WIRE addresses hold filters and opaque record references, never Search text or prompts.
    function report() {
        if (!host?.features.has("current-view")) return;
        const path = win.location.pathname + win.location.search;
        const reading = path.startsWith("/request") && BOOKMARK.test(record ?? "") ? record : null;
        const key = `${path}\n${reading}`;
        if (key === lastView) return;
        lastView = key;
        win.parent.postMessage({ type: "wire-copilot-view", version: 1, path, ...(reading && { record: reading }) }, host.origin);
    }
    function watchView() {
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
        // Hands one failed call to the WIRE agent in the user's current Copilot conversation.
        askAgent({ interactionId, toolCallId, record, tool, startedAt }) {
            if (!host?.features.has("ask-agent")) return Promise.resolve({ ok: false, message: "Open WIRE inside GitHub Copilot to ask the WIRE agent." });
            const id = (win.crypto?.randomUUID?.() ?? String(Math.random()).slice(2));
            const request = {
                interactionId: String(interactionId ?? "").slice(0, 300), toolCallId: String(toolCallId ?? "").slice(0, 300),
                record: BOOKMARK.test(record ?? "") ? record : null, tool: String(tool ?? "").slice(0, 100), startedAt: String(startedAt ?? "").slice(0, 40),
            };
            return new Promise(resolve => {
                const timer = win.setTimeout(() => { pending.delete(id); resolve({ ok: false, message: "Copilot didn't confirm. Check your chat before trying again." }); }, timeoutMs);
                pending.set(id, result => { win.clearTimeout(timer); resolve(result); });
                win.parent.postMessage({ type: "wire-copilot-ask", version: 1, id, request }, host.origin);
            });
        },
    };
}
