import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const mark = readFileSync(new URL("./update-mark.svg", import.meta.url), "utf8");
// A findings deck's own file name, as wire_save_findings_deck writes it: never a path.
export const DECK_NAME = /^wire-findings-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}(-dark)?-\d{8}-\d{6}\.html$/;

// Mirrors WIRE's update screen: the mark fills one stage at a time while a light travels around it.
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WIRE</title>
<style>
:root { --page:#dbe8e7; --paper:#fcfefd; --ink:#202d32; --muted:#244649; --control:#596f73; --success:#006677; --accent-fill:#204347; --on-accent:#fff;
  --status-bar-color:#dbe8e7; color-scheme:light dark; }
@media (prefers-color-scheme: dark) { :root:not([data-color-mode=light]) { --page:#111e20; --paper:#213537; --ink:#edf4f4; --muted:#d3e4e5; --control:#a5bbbc; --success:#75c6d3; --accent-fill:#d3e4e5; --on-accent:#111e20; --status-bar-color:#111e20; } }
:root[data-color-mode=dark] { --page:#111e20; --paper:#213537; --ink:#edf4f4; --muted:#d3e4e5; --control:#a5bbbc; --success:#75c6d3; --accent-fill:#d3e4e5; --on-accent:#111e20; --status-bar-color:#111e20; }
body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--page); color:var(--ink);
  font-family:var(--font-sans, "Segoe UI", system-ui, sans-serif); font-size:15px; line-height:1.5; }
main { display:grid; justify-items:center; gap:16px; padding:24px; text-align:center; max-width:30rem; }
.activity { display:grid; place-items:center; }
.update-mark { width:6rem; height:6rem; overflow:visible; }
.update-mark-track { fill:none; stroke:var(--control); stroke-width:4; stroke-linejoin:round; }
.update-mark-light { fill:none; stroke:var(--wire-brand-high); stroke-width:7; stroke-linecap:round; stroke-dasharray:13 87; animation:trace 2.6s linear infinite; }
@media (prefers-color-scheme: dark) { :root:not([data-color-mode=light]) .update-mark-light { stroke:var(--wire-brand-dark-high); } }
:root[data-color-mode=dark] .update-mark-light { stroke:var(--wire-brand-dark-high); }
.update-mark .brand-low { stop-color:var(--wire-brand-low); } .update-mark .brand-high { stop-color:var(--wire-brand-high); }
@media (prefers-color-scheme: dark) { :root:not([data-color-mode=light]) .update-mark .brand-low { stop-color:var(--wire-brand-dark-low); } :root:not([data-color-mode=light]) .update-mark .brand-high { stop-color:var(--wire-brand-dark-high); } }
:root[data-color-mode=dark] .update-mark .brand-low { stop-color:var(--wire-brand-dark-low); } :root[data-color-mode=dark] .update-mark .brand-high { stop-color:var(--wire-brand-dark-high); }
@keyframes trace { to { stroke-dashoffset:-100; } }
#appUpdateLevel { transform:translateY(136px); transition:transform .9s cubic-bezier(.16,1,.3,1); }
[data-step="1"] #appUpdateLevel { transform:translateY(103px); }
[data-step="2"] #appUpdateLevel { transform:translateY(72px); }
[data-step="3"] #appUpdateLevel { transform:translateY(42px); }
[data-step="5"] #appUpdateLevel { transform:none; }
.update-mark-done { opacity:0; transition:opacity .3s; }
.update-mark-done circle { fill:var(--success); }
.update-mark-done path { fill:none; stroke:var(--paper); stroke-width:3.2; stroke-linecap:round; stroke-linejoin:round; }
[data-step="5"] .update-mark-done { opacity:1; }
[data-step="5"] .update-mark-light, [data-state=idle] .update-mark-light, [data-state=failed] .update-mark-light { animation:none; opacity:0; }
h1 { margin:0; font-size:1.125rem; font-weight:400; }
p { margin:0; color:var(--muted); text-wrap:balance; }
button { font:inherit; border:1px solid var(--accent-fill); background:var(--accent-fill); color:var(--on-accent); border-radius:6px; padding:8px 16px; cursor:pointer; }
button.quiet { background:none; border:0; color:var(--ink); text-decoration:underline; text-underline-offset:3px; padding:4px; }
button:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
[hidden] { display:none !important; }
@media (prefers-reduced-motion: reduce) { .update-mark-light { display:none; } #appUpdateLevel, .update-mark-done { transition:none; } }
</style>
</head>
<body>
<main>
  <div class="activity" id="activity" data-step="1" data-state="working" aria-hidden="true">${mark}</div>
  <div role="status" aria-live="polite">
    <h1 id="title">Starting WIRE</h1>
    <p id="line">WIRE opens here in a moment.</p>
  </div>
  <div id="setup" hidden>
    <button id="install" type="button">Set up and start WIRE</button>
    <p><button id="wsl" class="quiet" type="button">Use WSL instead</button></p>
  </div>
  <div id="again" hidden><button id="retry" type="button">Try again</button></div>
</main>
<script>
const $ = id => document.getElementById(id);
const steps = { starting: 2, waiting: 3, ready: 5, installing: 1 };
function show(state) {
  const activity = $("activity");
  activity.dataset.step = String(steps[state.stage] ?? 1);
  activity.dataset.state = ["missing", "failed"].includes(state.stage) ? (state.stage === "failed" ? "failed" : "idle") : "working";
  $("setup").hidden = state.stage !== "missing" || !state.canInstall;
  $("again").hidden = state.stage !== "failed" || !state.canRetry;
  const text = {
    starting: ["Starting WIRE", state.message || "WIRE opens here in a moment."],
    waiting: ["Starting WIRE", state.message || "WIRE opens here in a moment."],
    installing: ["Setting up WIRE", state.message || "This takes a few minutes the first time."],
    ready: ["Opening WIRE", ""],
    missing: state.canInstall ? ["WIRE isn't set up on this computer", state.message || "Set it up once and it opens here."]
      : ["WIRE isn't running", state.message || "Start WIRE and it opens here."],
    failed: ["WIRE couldn't start", state.message || "Choose Try again to start it once more."],
  }[state.stage] ?? ["Starting WIRE", ""];
  if ($("title").textContent !== text[0]) $("title").textContent = text[0];
  if ($("line").textContent !== text[1]) $("line").textContent = text[1];
}
async function post(path) { await fetch(path, { method: "POST" }).catch(() => {}); }
$("install").addEventListener("click", () => post("/install?target=windows"));
$("wsl").addEventListener("click", () => post("/install?target=wsl"));
$("retry").addEventListener("click", () => { $("again").hidden = true; show({ stage: "starting" }); post("/retry"); });
(async function watch() {
  for (;;) {
    try {
      const state = await (await fetch("/status" + location.search, { cache: "no-store" })).json();
      show(state);
      if (state.stage === "ready") { setTimeout(() => location.replace("/panel" + location.search), 600); return; }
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
function framePage(wireUrl, token, nonce, notice = null) {
    const config = JSON.stringify({ wireUrl, token }).replaceAll("<", "\\u003c");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>WIRE</title>
<style>html, body { margin:0; height:100%; overflow:hidden; background:#dbe8e7; } body { display:flex; flex-direction:column; }
iframe { display:block; width:100%; flex:1; min-height:0; border:0; }
.notice { padding:10px 16px; background:#fcfefd; color:#202d32; border-bottom:1px solid #596f73; font:14px/1.5 var(--font-sans, "Segoe UI", system-ui, sans-serif); }
.notice p { margin:0 0 6px; } .notice code { display:block; user-select:all; overflow-wrap:anywhere; font:13px/1.5 ui-monospace, Consolas, monospace; }
@media (prefers-color-scheme: dark) { html, body { background:#111e20; } .notice { background:#213537; color:#edf4f4; border-color:#a5bbbc; } }</style>
</head>
<body>
${noticeBar(notice)}<iframe id="wire" title="WIRE"></iframe>
<script nonce="${nonce}">
const { wireUrl, token } = ${config};
const frame = document.getElementById("wire");
const wireOrigin = new URL(wireUrl).origin;
const hello = { type: "wire-copilot-host", version: 1, features: ["ask-agent", "current-view"] };
const relay = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Wire-Panel": token },
  body: JSON.stringify(body) }).then(response => response.json()).catch(() => ({ ok: false, message: "Copilot didn't respond." }));
frame.addEventListener("load", () => frame.contentWindow.postMessage(hello, wireOrigin));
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
 * - wireUrl(view): the WIRE address for a panel, or null while WIRE isn't answering.
 * - ask(request): hands a card's problems to the WIRE agent; onView(path, record, { cards, listed, focused }): the page WIRE shows now.
 * - notice: { notice, fix } shown above WIRE, or null.
 */
export function createPanelServer({ status, wireUrl, ask = null, onView = () => {}, install = null, retry = null, cancel = null, notice = null, readDeck = null }) {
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
                        const target = await wireUrl(url.searchParams.get("view"));
                        if (!target) { res.statusCode = 303; res.setHeader("Location", `/${url.search}`); return res.end(); }
                        const nonce = randomBytes(16).toString("base64");
                        res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src ${new URL(target).origin}; connect-src 'self'; base-uri 'none'; form-action 'none'`);
                        res.setHeader("Content-Type", "text/html; charset=utf-8");
                        return res.end(framePage(target, token, nonce, notice));
                    }
                    if (req.method === "POST" && ["/ask", "/view"].includes(url.pathname)) {
                        if (req.headers["x-wire-panel"] !== token || req.headers.origin !== self) return json(403, { ok: false });
                        // A view report can list up to 2,000 hidden-card references.
                        const body = await readJson(req, url.pathname === "/view" ? 262144 : 65536);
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