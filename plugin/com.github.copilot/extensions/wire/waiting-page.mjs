import { createServer } from "node:http";

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WIRE</title>
<style>
:root { --status-bar-color: var(--background-color-default, #ffffff); color-scheme: light dark; }
body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: var(--background-color-default, #ffffff);
    color: var(--text-color-default, #1f2328);
    font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: var(--text-body-medium, 14px); line-height: var(--leading-body-medium, 20px);
}
main { max-width: 26rem; padding: 2rem; text-align: center; }
h1 { margin: 0 0 .5rem; font-size: var(--text-title-medium, 20px); font-weight: var(--font-weight-semibold, 600); }
p { margin: 0; color: var(--text-color-muted, #59636e); }
.pulse { width: .5rem; height: .5rem; margin: 0 auto 1.25rem; border-radius: 50%;
    background: var(--text-color-muted, #59636e); animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .25; } }
@media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }
</style>
</head>
<body>
<main role="status" aria-live="polite">
<div class="pulse" aria-hidden="true"></div>
<h1>WIRE isn't running</h1>
<p>Start WIRE the way you usually do. This panel opens it as soon as it's ready.</p>
</main>
<script>
(async function watch() {
    for (;;) {
        try {
            const response = await fetch("/ready", { cache: "no-store" });
            const body = await response.json();
            if (body.url) { location.replace(body.url); return; }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
})();
</script>
</body>
</html>`;

// One loopback page shared by every panel that opened while WIRE was unavailable.
export function createWaitingPage(findWire) {
    let started;
    function start() {
        started ??= new Promise((resolve, reject) => {
            const server = createServer(async (req, res) => {
                res.setHeader("Cache-Control", "no-store");
                if (req.method === "GET" && req.url === "/ready") {
                    const wire = await findWire();
                    res.setHeader("Content-Type", "application/json");
                    res.end(JSON.stringify({ url: wire ? `${wire.origin}/` : null }));
                    return;
                }
                if (req.method === "GET" && req.url === "/") {
                    res.setHeader("Content-Type", "text/html; charset=utf-8");
                    res.end(page);
                    return;
                }
                res.statusCode = 404;
                res.end();
            });
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
        });
        return started;
    }
    return {
        async url() { return (await start()).url; },
        async close() {
            if (!started) return;
            const { server } = await started;
            started = undefined;
            await new Promise(resolve => server.close(() => resolve()));
        },
    };
}
