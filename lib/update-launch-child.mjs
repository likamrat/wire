import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeSync } from "node:fs";
import path from "node:path";
import { armChild, assertChildClosed, privateError } from "./update-launch-state.mjs";

const closedError = () => privateError("The owned WIRE runtime did not confirm the requested operation.");
const deferred = () => Promise.withResolvers();
function deadline(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(closedError()), ms); })])
        .finally(() => clearTimeout(timer));
}
function send(child, message) {
    return new Promise((resolve, reject) => {
        if (!child.connected) { reject(closedError()); return; }
        child.send(message, error => error ? reject(closedError()) : resolve());
    });
}

// Only the launcher owns its console. Windows cannot transfer a console handle
// to a detached process. Keep draining the writer even if the launcher's own
// output is no longer writable; the collection refusal is still in WIRE status.
function writeOutput(fd, bytes) {
    try {
        for (let offset = 0; offset < bytes.length;) {
            const written = writeSync(fd, bytes, offset, bytes.length - offset);
            if (!written) return false;
            offset += written;
        }
        return true;
    } catch (error) {
        if (error.syscall !== "write") throw error;
        return false;
    }
}
function forwardOutput(stream, fd, name, keep = () => {}) {
    function forward(bytes) {
        keep(bytes);
        if (writeOutput(fd, bytes)) return;
        stream.off("data", forward);
        stream.resume();
        writeOutput(fd === 2 ? 1 : 2, Buffer.from(`WIRE cannot forward writer ${name}; check Collection status for collection failures.\n`));
    }
    stream.on("data", forward);
}

export function spawnOwned({ directory, location, commit, port, dataDir, store, recovery, request, onExit }) {
    const id = armChild(directory, recovery);
    const detached = process.platform === "win32";
    const child = fork(path.join(location, "scripts", "start.mjs"), ["--port", String(port)], {
        cwd: location, stdio: detached ? ["ignore", "pipe", "pipe", "ipc"] : ["inherit", "inherit", "inherit", "ipc"], execArgv: [],
        // A non-detached Windows spawn is in libuv's kill-on-parent-exit
        // job. Allow the child to handle IPC disconnect and finish its writer
        // receipt instead. The launcher still owns and awaits this fork:
        // no unref, daemon, extra window, or independently managed service.
        detached, windowsHide: true,
        env: { ...process.env, WORKIQ_EVIDENCE_DATA_DIR: dataDir, WIRE_UPDATE_STORE: store ?? "",
            WIRE_UPDATE_DIRECTORY: directory, WIRE_UPDATE_CHILD: id, WIRE_UPDATE_BUILD: commit, WIRE_UPDATE_LAUNCHER: "1" },
    });
    // The end of the writer's own error output, kept for a start that fails before it is ready.
    let tail = "";
    if (detached) {
        forwardOutput(child.stdout, 1, "stdout");
        forwardOutput(child.stderr, 2, "stderr", bytes => { tail = `${tail}${bytes}`.slice(-2000); });
    }
    const announced = deferred(), ended = deferred();
    let closed, intentional = false, waiter, stopPromise, wasReady = false, ownExit = false;
    child.on("error", () => announced.reject(closedError()));
    child.once("close", (code, signal) => {
        closed = { code, signal };
        ownExit = !intentional;
        announced.reject(closedError());
        waiter?.reject(closedError());
        ended.resolve(closed);
        onExit(owned, intentional);
    });
    child.on("message", async message => {
        if (message?.type === "wire-update-ready") { wasReady = true; announced.resolve(message); }
        else if (message?.type === "wire-update-quiesced" && waiter && message.id === waiter.id) waiter.resolve(message);
        else if (message?.type === "wire-update-request" && !intentional) {
            let response;
            try { response = { value: await request(owned, message.request) }; }
            catch (error) { response = { error: error.code === "WIRE_LAUNCH" ? error.message : "The update request could not be completed." }; }
            await send(child, { type: "wire-update-response", id: message.id, ...response }).catch(() => {});
        }
    });
    const owned = {
        async ready() {
            const ready = await deadline(announced.promise, 90000);
            const url = new URL(ready.url);
            if (!/^http:\/\/127\.0\.0\.1:(?:[1-9]\d{0,4})\/$/.test(ready.url)
                || port !== 0 && Number(url.port || 80) !== port || commit !== ready.build || typeof ready.runtimeId !== "string"
                || !/^\/assets\/client\/[\w-]+-[\w-]{8,}\.js$/.test(ready.clientEntry)) throw closedError();
            const fetchLocal = dest => fetch(new URL(dest, url), { redirect: "error", signal: AbortSignal.timeout(5000) });
            const health = await fetchLocal("/health");
            const body = await health.json();
            if (!health.ok || body.service !== "workiq-evidence" || body.protocol !== 1 || body.runtimeId !== ready.runtimeId
                || body.build !== commit || body.clientEntry !== ready.clientEntry) throw closedError();
            const client = await fetchLocal(ready.clientEntry);
            await client.body?.cancel();
            if (closed || !client.ok || !/javascript/.test(client.headers.get("content-type"))) throw closedError();
            return { port: Number(url.port || 80), runtimeId: ready.runtimeId, clientEntry: ready.clientEntry, store: ready.store };
        },
        async quiesce(target) {
            waiter = { ...deferred(), id: randomUUID() };
            try {
                const [, result] = await deadline(Promise.all([
                    send(child, { type: "wire-update-quiesce", id: waiter.id }), waiter.promise,
                ]), 30000);
                if (result.ok !== true) {
                    const { quiesceRefusal } = await import("./update-bridge.mjs");
                    const refusal = quiesceRefusal(result.reason, result.error);
                    throw Object.assign(privateError(`Update ${target.slice(0, 12)} stopped before restart (${refusal.reason}). ${refusal.error}`),
                        { workHold: ["unfinished-settings","unfinished-report","unconfirmed-operation","report-review","request-active",
                            "collection-status","collection-change","collection-busy"].includes(refusal.reason) });
                }
            } finally { waiter = undefined; }
        },
        resume() { return send(child, { type: "wire-update-resume" }); },
        stop() {
            intentional = true;
            return stopPromise ??= (async () => {
                if (!closed && child.connected) await send(child, { type: "wire-update-stop" }).catch(() => {});
                const result = await deadline(ended.promise, 45000);
                let state;
                try { state = assertChildClosed(directory, id); }
                catch (error) {
                    // The record stays unconfirmed, so the next start still checks before reopening. This start's own
                    // failure is said as such, never as an unexpected stop last time.
                    if (!ownExit || wasReady) throw error;
                    // WIRE's own wording already says why and what to do; a line naming a file or folder stays in the log.
                    const said = tail.split(/\r?\n/).map(text => text.trim()).filter(Boolean).at(-1)?.slice(0, 600) ?? "";
                    if (/^(?!Node\.js\b|\w*Error\b)[A-Z].*[.!]$/.test(said) && !/[A-Za-z]:[\\/]|\\\\|(?:^|\s)\/\w|file:|\bat \S+:\d/.test(said.replace(/https:\/\/\S+/g, ""))) throw privateError(said);
                    throw privateError("WIRE's writer stopped while starting, before it was ready, without a reason it can show here. "
                        + "The next start checks that your data is safe to reopen. If this keeps happening, report it at https://github.com/likamrat/wire/issues with this message.");
                }
                if (result.signal || result.code !== (state === "closed" ? 0 : 1)) throw closedError();
            })();
        },
    };
    return owned;
}
