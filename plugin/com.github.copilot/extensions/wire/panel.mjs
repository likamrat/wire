import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setupScreen } from "./wire-setup-screen.mjs";
import { WHERE } from "./wire-where.mjs";

const mark = readFileSync(new URL("./update-mark.svg", import.meta.url), "utf8");
// A findings deck's own file name, as wire_save_findings_deck writes it: never a path.
export const DECK_NAME = /^wire-findings-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}(-dark)?-\d{8}-\d{6}(-\d{1,2})?\.html$/;

// WIRE's own update screen (#appUpdateFence, drawn with WIRE's styles in setup-styles.css) showing setup or start:
// the mark fills one step at a time, one status line rotates, and the step row follows. setupScreen decides what it says.
const font = readFileSync(new URL("../../../skills/wire-findings-deck/deck/assets/asta-sans-latin-variable.woff2", import.meta.url)).toString("base64");
const wireStyles = readFileSync(new URL("./setup-styles.css", import.meta.url), "utf8");
// Steps stay at least as long as WIRE's update keeps them, and lines change at its pace (web/app-update.mjs).
export const STEP_MINIMUM_MS = 5000, LINE_MS = 6000;
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WIRE</title>
<style>
@font-face {font-family:"Asta Sans";src:url("data:font/woff2;base64,${font}") format("woff2");font-style:normal;font-weight:300 800;font-display:swap}
${wireStyles}
html,body {height:100%;margin:0;background:var(--page)}
#appUpdateFence::backdrop {background:var(--page)}
[hidden] {display:none !important}
.setup-actions {position:fixed;left:0;right:0;bottom:var(--space-xl);display:flex;flex-wrap:wrap;justify-content:center;gap:var(--space-sm);padding:0 var(--space-lg)}
button.setup-pill {min-height:36px;padding:6px var(--pill-inset);font-size:var(--type-control);--pill-hover:var(--hover);--pill-hover-border:var(--control)}
.setup-stopped-actions {display:flex;flex-wrap:wrap;gap:var(--space-sm);margin-top:var(--space-lg)}
.setup-stopped-actions button {min-height:36px;padding:6px var(--pill-inset)}
.setup-tip {display:inline-flex}
.setup-tip [role=tooltip] {position:absolute;bottom:calc(100% + var(--tooltip-gap));left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 2rem);
 padding:var(--space-xs) var(--space-sm);border-radius:var(--radius-small);background:var(--ink);color:var(--page);font-size:var(--type-caption);line-height:var(--leading-caption);
 opacity:0;pointer-events:none;transition:opacity var(--control-reveal-duration) ease-out}
.setup-tip:is(:hover,:focus-within) [role=tooltip] {opacity:1}
#appUpdateFence:not([data-keyboard]):focus-visible,#appUpdateFence:not([data-keyboard]):focus-visible #appUpdateActivity {outline:none}
#appUpdateHint {overflow-wrap:anywhere}
</style>
</head>
<body>
<dialog id="appUpdateFence" tabindex="-1" aria-labelledby="appUpdateFenceTitle" aria-describedby="appUpdateHint">
  <div role="status" aria-atomic="true"><div class="app-update-title"><span id="appUpdateActivity" aria-hidden="true" data-step="2">${mark}</span><h2 id="appUpdateFenceTitle">Starting WIRE</h2></div>
  <p id="appUpdateHint" aria-live="off">WIRE opens here in a moment.</p></div>
  <ol id="appUpdateSteps" class="update-steps" aria-hidden="true" hidden></ol>
  <div id="stoppedActions" class="setup-stopped-actions" hidden><button id="primary" class="primary" type="button"></button></div>
  <div id="setupActions" class="setup-actions" hidden>
    <span class="setup-tip" id="wslTipHost"><button id="wsl" class="setup-pill" type="button" aria-describedby="wslTip">${WHERE.useWsl}</button><span role="tooltip" id="wslTip"></span></span>
    <button id="cancel" class="setup-pill" type="button">Cancel</button>
  </div>
</dialog>
<script>
const setupScreen = ${setupScreen.toString()};
const WSL_TIP = ${JSON.stringify(WHERE.wsl.detail)}, WSL_MISSING = ${JSON.stringify(WHERE.wslMissing)};
const STEP_MINIMUM_MS = ${STEP_MINIMUM_MS}, LINE_MS = ${LINE_MS};
const $ = id => document.getElementById(id);
const fence = $("appUpdateFence");
// The screen itself takes focus, as WIRE's update does: no button shows a focus ring or tooltip on its own, and Escape can't close it.
fence.addEventListener("cancel", event => event.preventDefault());
fence.showModal(); fence.focus({ preventScroll: true });
// The screen took focus on its own, so its ring waits for the keyboard; buttons keep theirs.
addEventListener("keydown", () => { fence.dataset.keyboard = ""; }, { once: true });
let memory = {}, shown = null, lineTimer = null, pending = null, pendingTimer = null;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function paintLine(fade) {
  const hint = $("appUpdateHint"), text = shown.lines.length ? shown.lines[shown.index % shown.lines.length] : "";
  if (hint.textContent === text) return;
  hint.textContent = text;
  if (fade && !reduced()) hint.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
}
function paint(screen) {
  const same = shown && shown.title === screen.title && shown.kind === screen.kind;
  const index = same && JSON.stringify(shown.lines) === JSON.stringify(screen.lines) ? shown.index : 0;
  shown = { ...screen, index, since: same ? shown.since : Date.now() };
  if ($("appUpdateFenceTitle").textContent !== screen.title) $("appUpdateFenceTitle").textContent = screen.title;
  $("appUpdateHint").setAttribute("aria-live", screen.kind === "stopped" ? "polite" : "off");
  paintLine(false);
  if (!same || screen.lines.length < 2) { clearInterval(lineTimer); lineTimer = null; }
  if (screen.lines.length > 1 && !lineTimer) lineTimer = setInterval(() => { shown.index++; paintLine(true); }, LINE_MS);
  const activity = $("appUpdateActivity");
  activity.hidden = screen.kind === "stopped";
  if (screen.step !== null) activity.dataset.step = String(screen.step);
  const row = $("appUpdateSteps");
  row.hidden = !screen.steps;
  if (screen.steps) {
    if (row.children.length !== screen.steps.length) row.replaceChildren(...screen.steps.map(label => Object.assign(document.createElement("li"), { textContent: label })));
    [...row.children].forEach((item, i) => { item.dataset.state = i < screen.step ? "done" : i === screen.step ? "current" : ""; });
  }
  $("stoppedActions").hidden = !screen.primary;
  if (screen.primary) Object.assign($("primary"), { textContent: screen.primary.label, onclick: () => act(screen.primary) });
  $("setupActions").hidden = !screen.wsl && !screen.cancel;
  $("wslTipHost").hidden = !screen.wsl;
  $("wsl").disabled = screen.wsl === "disabled";
  $("wslTip").textContent = screen.wsl === "disabled" ? WSL_MISSING : WSL_TIP;
  $("cancel").hidden = !screen.cancel;
}
// Like WIRE's update, a step stays at least STEP_MINIMUM_MS before the next one shows; a problem shows at once.
function show(screen) {
  if (screen.memory) memory = screen.memory;
  const wait = shown && shown.kind === "progress" && screen.kind !== "stopped" && screen.step !== shown.step
    ? STEP_MINIMUM_MS - (Date.now() - shown.since) : 0;
  clearTimeout(pendingTimer); pending = null;
  if (wait > 0) { pending = screen; pendingTimer = setTimeout(() => { const next = pending; pending = null; if (next) paint(next); }, wait); return; }
  paint(screen);
}
async function post(path) { await fetch(path, { method: "POST" }).catch(() => {}); }
function act(action) {
  if (action.action === "retry") post("/retry");
  if (action.action === "install") { memory = { afterSetup: true, step: 0 }; post("/install?target=" + encodeURIComponent(action.target)); }
}
$("wsl").addEventListener("click", () => { memory = { afterSetup: true, step: 0 }; post("/install?target=wsl"); });
$("cancel").addEventListener("click", () => post("/cancel"));
(async function watch() {
  for (;;) {
    try {
      const status = await (await fetch("/status" + location.search, { cache: "no-store" })).json();
      const screen = setupScreen(status, memory);
      if (screen.kind === "ready") {
        // Done waits out the step on screen, like every step, then hands over to WIRE.
        clearTimeout(pendingTimer); pending = null;
        const wait = shown && shown.kind === "progress" && screen.steps ? Math.max(0, STEP_MINIMUM_MS - (Date.now() - shown.since)) : 0;
        setTimeout(() => { paint(screen); setTimeout(() => location.replace("/panel" + location.search), screen.handoverMs); }, wait);
        return;
      }
      if (!pending || pending.title !== screen.title) show(screen);
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
})();
</script>
</body>
</html>`;

const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// A notice above WIRE, such as the plugin running from a local copy: plain words, then the command that fixes it.
function noticeBar(notice) {
    if (!notice) return "";
    return `<div class="notice" role="status"><p>${escapeHtml(notice.notice)}</p><code>${escapeHtml(notice.fix)}</code></div>`;
}

// Frames WIRE and relays its Copilot-only requests. Only messages from the framed WIRE are accepted,
// and only this page can reach the relay endpoints (a per-server token in the page, same origin).
function framePage(wireUrl, token, nonce, notice = null, stopRuntime = null) {
    const config = JSON.stringify({ wireUrl, token, stopRuntime }).replaceAll("<", "\\u003c");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>WIRE</title>
<style>html, body { margin:0; height:100%; overflow:hidden; background:#dbe8e7; } body { display:flex; flex-direction:column; }
iframe { display:block; width:100%; flex:1; min-height:0; border:0; }
.notice { padding:10px 16px; background:#fcfefd; color:#202d32; border-bottom:1px solid #596f73; font:14px/1.5 var(--font-sans, "Segoe UI", system-ui, sans-serif); }
.notice p { margin:0 0 6px; } .notice code { display:block; user-select:all; overflow-wrap:anywhere; font:13px/1.5 ui-monospace, Consolas, monospace; }
#stopNotice { max-height:25vh; overflow:auto; }
@media (prefers-color-scheme: dark) { html, body { background:#111e20; } .notice { background:#213537; color:#edf4f4; border-color:#a5bbbc; } }</style>
</head>
<body>
${stopRuntime ? '<div id="stopNotice" class="notice" role="status" hidden></div>' : ""}
${noticeBar(notice)}<iframe id="wire" title="WIRE"></iframe>
<script nonce="${nonce}">
const { wireUrl, token, stopRuntime } = ${config};
const frame = document.getElementById("wire");
const wireOrigin = new URL(wireUrl).origin;
const hello = { type: "wire-copilot-host", version: 1, features: ["ask-agent", "current-view"] };
const relay = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Wire-Panel": token },
  body: JSON.stringify(body) }).then(response => response.json()).catch(() => ({ ok: false, message: "Copilot didn't respond." }));
let load = 0;
frame.addEventListener("load", async () => {
  frame.contentWindow.postMessage(hello, wireOrigin);
  if (!stopRuntime) return;
  const generation = ++load;
  const bar = document.getElementById("stopNotice");
  bar.hidden = true;
  const result = await relay("/stop-notice", { runtimeId: stopRuntime });
  if (generation !== load) return;
  bar.textContent = result.ok ? result.message || "" : "WIRE couldn't check the Stop WIRE shortcut. Check that WIRE has stopped before removing it.";
  bar.hidden = !bar.textContent;
});
addEventListener("message", async event => {
  if (event.source !== frame.contentWindow || event.origin !== wireOrigin || event.data?.version !== 1) return;
  const data = event.data;
  if (data.type === "wire-copilot-hello") frame.contentWindow.postMessage(hello, wireOrigin);
  else if (data.type === "wire-copilot-view" && typeof data.path === "string") relay("/view", { path: data.path, record: data.record ?? null,
    cards: Array.isArray(data.cards) ? data.cards.slice(0, 20) : [], listed: Array.isArray(data.listed) ? data.listed.slice(0, 20) : [], focused: data.focused ?? null,
    ...(Array.isArray(data.hidden) && { hidden: data.hidden.slice(0, 2000), hiddenUnknown: data.hiddenUnknown === true }) });
  else if (data.type === "wire-copilot-ask" && typeof data.id === "string") {
    const result = await relay("/ask", data.request ?? {});
    frame.contentWindow.postMessage({ type: "wire-copilot-result", version: 1, id: data.id, ok: result.ok === true, message: result.message ?? "" }, wireOrigin);
  }
});
frame.src = wireUrl;
</script>
</body>
</html>`;
}

async function readJson(req, limit = 65536) {
    let body = "";
    for await (const chunk of req) {
        body += chunk;
        if (body.length > limit) throw new Error("too large");
    }
    return JSON.parse(body || "{}");
}

/**
 * One loopback server for every WIRE panel in this session.
 * - status(view): { stage, url?, message? } while WIRE starts; install(target) begins a user-approved setup.
 * - wireUrl(view): the WIRE address or { url, stopRuntime } for a fallback, or null while WIRE isn't answering.
 * - stopNotice(runtimeId): an unverified Stop warning for that runtime, without delaying the frame.
 * - ask(request): hands a card's problems to the WIRE agent; onView(path, record, { cards, listed, focused }): the page WIRE shows now.
 * - notice: { notice, fix } shown above WIRE, or null.
 */
export function createPanelServer({ status, wireUrl, stopNotice = null, ask = null, onView = () => {}, install = null, retry = null, cancel = null, notice = null, readDeck = null }) {
    let started;
    const token = randomBytes(24).toString("hex");
    function start() {
        started ??= new Promise((resolve, reject) => {
            const server = createServer(async (req, res) => {
                res.setHeader("Cache-Control", "no-store");
                res.setHeader("X-Content-Type-Options", "nosniff");
                const url = new URL(req.url, "http://localhost");
                const self = `http://127.0.0.1:${server.address().port}`;
                const json = (code, body) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); };
                try {
                    if (req.method === "GET" && url.pathname === "/status") {
                        return json(200, { ...(await status(url.searchParams.get("view"))), canInstall: Boolean(install), canRetry: Boolean(retry), canCancel: Boolean(cancel) });
                    }
                    if (req.method === "GET" && url.pathname === "/panel") {
                        const wire = await wireUrl(url.searchParams.get("view"));
                        const target = typeof wire === "string" ? wire : wire?.url;
                        if (!target) { res.statusCode = 303; res.setHeader("Location", `/${url.search}`); return res.end(); }
                        const nonce = randomBytes(16).toString("base64");
                        res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src ${new URL(target).origin}; connect-src 'self'; base-uri 'none'; form-action 'none'`);
                        res.setHeader("Content-Type", "text/html; charset=utf-8");
                        return res.end(framePage(target, token, nonce, notice, wire.stopRuntime));
                    }
                    if (req.method === "POST" && ["/ask", "/view", "/stop-notice"].includes(url.pathname)) {
                        if (req.headers["x-wire-panel"] !== token || req.headers.origin !== self) return json(403, { ok: false });
                        // A view report can list up to 2,000 hidden-card references.
                        const body = await readJson(req, url.pathname === "/view" ? 262144 : 65536);
                        if (url.pathname === "/stop-notice") {
                            if (!stopNotice || typeof body.runtimeId !== "string") return json(400, { ok: false });
                            return json(200, { ok: true, message: await stopNotice(body.runtimeId) });
                        }
                        if (url.pathname === "/view") {
                            onView(body.path, body.record, { cards: body.cards, listed: body.listed, focused: body.focused,
                                ...(Array.isArray(body.hidden) && { hidden: body.hidden, hiddenUnknown: body.hiddenUnknown === true }) });
                            return json(200, { ok: true });
                        }
                        if (!ask) return json(404, { ok: false, message: "This panel can't reach the WIRE agent." });
                        return json(200, await ask(body));
                    }
                    if (req.method === "POST" && url.pathname === "/install" && install
                        && ["windows", "wsl"].includes(url.searchParams.get("target"))) {
                        void Promise.resolve(install(url.searchParams.get("target"))).catch(() => {});
                        res.statusCode = 202;
                        return res.end();
                    }
                    if (req.method === "POST" && url.pathname === "/retry" && retry) {
                        retry();
                        res.statusCode = 202;
                        return res.end();
                    }
                    if (req.method === "POST" && url.pathname === "/cancel" && cancel) {
                        await cancel();
                        res.statusCode = 202;
                        return res.end();
                    }
                    if (req.method === "GET" && url.pathname === "/deck" && readDeck) {
                        // A saved findings deck, by its file name only, for this session's canvas (the per-server token in its address).
                        const name = url.searchParams.get("name") ?? "";
                        if (url.searchParams.get("t") !== token || !DECK_NAME.test(name)) { res.statusCode = 404; return res.end(); }
                        const html = await readDeck(name);
                        if (typeof html !== "string") { res.statusCode = 404; return res.end(); }
                        // The deck is self-contained: its own styles, fonts and slide controls, and nothing it can load or send.
                        res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'");
                        res.setHeader("Content-Type", "text/html; charset=utf-8");
                        return res.end(html);
                    }
                    if (req.method === "GET" && url.pathname === "/") {
                        res.setHeader("Content-Type", "text/html; charset=utf-8");
                        return res.end(page);
                    }
                    res.statusCode = 404;
                    res.end();
                } catch {
                    if (!res.headersSent) json(400, { ok: false, message: "The panel couldn't read that request." });
                }
            });
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
        });
        return started;
    }
    const query = view => view ? `?view=${encodeURIComponent(view)}` : "";
    return {
        // The panel URL: WIRE framed when it's answering, else the start screen, which hands over by itself.
        async panelUrl(view, { ready }) { const { url } = await start(); return `${url}${ready ? "/panel" : "/"}${query(view)}`; },
        // A saved findings deck shown in the canvas, or null for a name that isn't a deck's.
        async deckUrl(name) { if (!DECK_NAME.test(name ?? "")) return null; const { url } = await start(); return `${url}/deck?name=${encodeURIComponent(name)}&t=${token}`; },
        async close() {
            if (!started) return;
            const { server } = await started;
            started = undefined;
            await new Promise(resolve => server.close(() => resolve()));
        },
    };
}