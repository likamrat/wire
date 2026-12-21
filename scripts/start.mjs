import { createExportController } from "../lib/export.mjs";
import { startServer } from "../lib/server.mjs";
import { defaultDataDir, contributorDataDir } from "../lib/paths.mjs";
import { PRODUCT_NAME } from "../lib/branding.mjs";
import { createCopilotRuntimeAccess } from "../lib/runtime-access.mjs";
import { DEFAULT_RUNTIME_PORT } from "../lib/runtime-endpoint.mjs";
import { createCopilotAgent } from "../lib/copilot-agent.mjs";
import path from "node:path";

let runtime, copilotAccess, stopping = false, closing;
const managed = process.env.WIRE_UPDATE_LAUNCHER === "1";
let finishChild, getStoreIdentity, runningBinding, startupMayOwnStorage = false;
function releaseChild(state) {
    if (!finishChild) return;
    finishChild(state, state === "closed" ? runningBinding : undefined);
    finishChild = undefined;
}
function startupOptions(args) {
    const options = { port: DEFAULT_RUNTIME_PORT, frontend: "bundled" };
    const seen = new Set();
    const invalid = () => { throw Object.assign(new Error(
        "Use npm start -- [--port 0-65535] [--development-frontend bundled|react] [--verified-record-recovery], or npm run dev for a separate checkout store."),
    { code: "WIRE_START_OPTIONS_INVALID" }); };
    for (let index = 0; index < args.length; index++) {
        const key = args[index];
        if (seen.has(key)) invalid();
        seen.add(key);
        if (key === "--development-frontend") {
            const frontend = args[++index];
            if (!["bundled", "react"].includes(frontend)) invalid();
            options.frontend = frontend;
        } else if (key === "--verified-record-recovery") options.exactRecords = true;
        else if (key === "--contributor") options.contributor = true;
        else if (key === "--port") {
            const port = args[++index];
            if (!/^(?:0|[1-9]\d{0,4})$/.test(port ?? "") || Number(port) > 65535) invalid();
            options.port = Number(port);
        } else invalid();
    }
    if (options.contributor) {
        if (process.env.WORKIQ_EVIDENCE_DATA_DIR) throw Object.assign(new Error(
            "The contributor launcher uses a separate store for this checkout. Unset WORKIQ_EVIDENCE_DATA_DIR in this shell, or use npm start for an explicitly selected store."),
        { code: "WIRE_START_OPTIONS_INVALID" });
        if (!seen.has("--port")) options.port = 4100;
        if (!seen.has("--development-frontend")) options.frontend = "react";
    } else if (options.frontend === "react" && !process.env.WORKIQ_EVIDENCE_DATA_DIR) {
        throw Object.assign(new Error(
            "React evaluation needs an explicitly owned store. Use npm run dev for this checkout, or set WORKIQ_EVIDENCE_DATA_DIR before starting."),
        { code: "WIRE_START_OPTIONS_INVALID" });
    }
    return options;
}
async function stop() {
    stopping = true;
    if (!runtime || closing) return closing;
    closing = (async () => {
        try {
            const finished = runtime.close();
            runtime.server.closeIdleConnections();
            await finished;
            await copilotAccess?.close();
            releaseChild("closed");
        } catch {
            console.error(`${PRODUCT_NAME} did not close cleanly. Owned source cleanup must finish before reconnecting.`);
            process.exitCode = 1;
        } finally {
            if (managed && process.connected) process.disconnect();
        }
    })();
    return closing;
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
if (process.connected) process.once("disconnect", stop);
if (managed) process.on("message", message => {
    if (message?.type === "wire-update-stop") void stop();
});
try {
    if (managed) {
        if (!process.connected) throw Object.assign(new Error("The original launcher disconnected before its child could start."), { code: "WIRE_LAUNCH" });
        const { claimChild, storeIdentity, canonicalStore } = await import("../lib/update-launch-state.mjs");
        finishChild = claimChild(process.env.WIRE_UPDATE_DIRECTORY, process.env.WIRE_UPDATE_CHILD);
        const dataDir = process.env.WORKIQ_EVIDENCE_DATA_DIR;
        if (!path.isAbsolute(dataDir) || await canonicalStore(dataDir) !== dataDir) throw Error("The pinned store is no longer canonical.");
        getStoreIdentity = () => storeIdentity(dataDir);
        const identity = await getStoreIdentity().catch(error => { if (error.code !== "ENOENT") throw error; return ""; });
        if (identity !== process.env.WIRE_UPDATE_STORE) throw Error("The pinned store changed before launch.");
    }
    const options = startupOptions(process.argv.slice(2));
    const context = { dataDir: options.contributor ? contributorDataDir() : process.env.WORKIQ_EVIDENCE_DATA_DIR || defaultDataDir(), sessionId: null };
    if (managed) context.waitForWriterActivation = () => {
        if (!runtime || stopping) throw Object.assign(new Error("The managed writer is not active."), { code: "WIRE_LAUNCH" });
        return runtime.waitForWriterActivation();
    };
    const inspection = process.env.WIRE_CHAT_COUNT_INSPECTION;
    const collector = { timers: inspection === undefined };
    startupMayOwnStorage = true;
    runtime = await startServer(context, createExportController(context), {
        port: options.port,
        ...(inspection !== undefined && { chatCountInspection: JSON.parse(inspection) }),
        ...(finishChild?.recovery && { recoverLaunch: async initialize => {
            const { recoverLaunch } = await import("../lib/update-launch-recovery.mjs");
            return recoverLaunch(context, finishChild, initialize, () => !stopping && process.connected);
        } }),
        frontend: options.frontend,
        exactRecords: options.exactRecords === true,
        sourcePolicy: "copilot-only",
        copilotAgent: createCopilotAgent(),
        collector, createAccess: async () => {
            copilotAccess = await createCopilotRuntimeAccess(context);
            return copilotAccess;
        },
    });
    if (stopping) await stop();
    else {
        if (managed) {
            runningBinding = { installation: process.env.WIRE_UPDATE_DIRECTORY, build: process.env.WIRE_UPDATE_BUILD,
                store: await getStoreIdentity(), port: Number(new URL(runtime.url).port || 80) };
            process.send({ type: "wire-update-ready", url: runtime.url, runtimeId: runtime.runtimeId,
                build: runningBinding.build, clientEntry: runtime.clientEntry, store: runningBinding.store }, error => { if (error) void stop(); });
            // Start menu and desktop entries made for a Windows host this release's installed-launcher host replaced start it
            // from now on, also right after Update and restart. In the background: nothing to move, or another chat moving them,
            // says nothing; a release without the module has nothing to move. A move that failed gets one plain line.
            if (process.platform === "win32") void import("../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs")
                .then(({ followRunningHost }) => followRunningHost({ port: runningBinding.port, installation: path.dirname(path.dirname(runningBinding.installation)) }),
                    error => error?.code === "ERR_MODULE_NOT_FOUND" ? null : Promise.reject(error))
                .then(result => {
                    if (result?.verified === true && result.start && result.stop) {
                        console.log(`WIRE-HOST-SHORTCUTS: verified ${path.basename(path.dirname(result.host))}`);
                    } else if (result?.verified === false) {
                        const missing = ["start", "stop"].filter(name => result.missing?.includes(name));
                        console.log(`WIRE-HOST-SHORTCUTS: ${missing.length ? missing.join("+") : "unverified"}`);
                        console.error(result.message);
                    }
                })
                .catch(() => console.error(`${PRODUCT_NAME} couldn't move some Start menu or desktop entries to the launcher that reopens it after a restart; `
                    + "those entries still start the earlier one. WIRE tries again the next time it starts."));
        }
        else console.log(`${PRODUCT_NAME} ready at ${runtime.url}`);
        if (options.contributor) console.log(`Contributor checkout (${options.frontend}); private store: ${context.dataDir}`);
    }
} catch (error) {
    // A rejected startup can already have opened/changed the store without
    // returning a runtime handle. Only pre-admission refusals prove no writer.
    let clean = !startupMayOwnStorage || error.wireRefusedBeforeStore === true;
    if (copilotAccess) await copilotAccess.close().catch(() => {
        clean = false;
        console.error(`${PRODUCT_NAME} local access cleanup is incomplete.`);
    });
    console.error(["WIRE_LAUNCH", "WIRE_START_OPTIONS_INVALID", "WIRE_COPILOT_STORE_INCOMPATIBLE", "WIRE_BROWSER_BUILD_MISSING", "WIRE_BROWSER_BUILD_INVALID", "WIRE_BROWSER_BUILD_STALE"].includes(error.code) ? error.message : error.code === "EADDRINUSE"
        ? "The requested port is already owned. No second evidence writer was started. Choose an unused port for an independent store, or verify the existing owner before using it."
        : `${PRODUCT_NAME} could not start. Check the private data directory, source configuration and runtime installation.`);
    process.exitCode = 1;
    if (clean) releaseChild("refused-before-store");
    if (managed && process.connected) process.disconnect();
}
