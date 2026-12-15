import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { BoardError } from "./store.mjs";
import { createReleaseNotesFiller } from "./wire-release.mjs";
import pkg from "../package.json" with { type: "json" };

const actions = new Set(["status", "auto-check", "check", "dismiss", "preferences", "install-preference-v1", "apply", "auto-apply-v1"]);
export const updateConflict = message => Object.assign(new BoardError(message, 409), { code: "wire_update_blocked" });
const quiesceReasons = Object.freeze({
    "handoff-ended": "The update is no longer active.",
    "runtime-not-ready": "WIRE is not ready to restart.",
    "unfinished-settings": "Save or cancel the unfinished Settings edit before updating.",
    "unfinished-report": "Finish or discard the open report before updating.",
    "unconfirmed-operation": "Finish the pending WIRE operation or check its original result before updating.",
    "unconfirmed-view": "WIRE could not confirm that every active view preserved its work.",
    "report-review": "Finish or discard the prepared report before updating.",
    "request-active": "A WIRE request was still running when WIRE tried to restart. Nothing was installed. Choose Update and restart again.",
    "collection-status": "WIRE is still reading Collection status. Let the read finish before updating.",
    "collection-change": "A collection change or manual check is still running. Check its original result before updating.",
    "collection-busy": "Collection was still running when WIRE tried to restart. Nothing was installed. Choose Update and restart again.",
    "read-interrupted": "Access or activity changed while WIRE waited for Collection status. Check open views again.",
    unknown: "WIRE is busy or access changed. Finish the current operation, then try updating again.",
});

export function quiesceRefusal(reason, legacyMessage) {
    // Older children returned only an error string. Match known text exactly;
    // never publish an arbitrary exception or a path from another build.
    const key = typeof reason === "string" && Object.hasOwn(quiesceReasons, reason) ? reason
        : Object.keys(quiesceReasons).find(key => quiesceReasons[key] === legacyMessage) ?? "unknown";
    return { reason: key, error: quiesceReasons[key] };
}
export const quiesceConflict = reason => updateConflict(quiesceReasons[reason]);

function writerSettled(status, build, clientEntry) {
    if (status.installed === build && status.clientEntry === clientEntry) {
        if (typeof status.writerSettledV1 === "boolean") return status.writerSettledV1;
        if (!Object.hasOwn(status, "writerSettledV1")) {
            // Stock v1 only answers this fork after verifying its client/store. A forward replacement
            // stays "restarting" until after its synchronous journal commit, even with no checked offer.
            if (status.supported === true) {
                if (["checking", "preparing", "restarting"].includes(status.phase)) return false;
                const other = typeof status.candidate === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(status.candidate)
                    && status.candidate !== build;
                if (status.candidate === null && ["current", "unknown", "error"].includes(status.phase)
                    || other && ["available", "error"].includes(status.phase)) return true;
            } else if (status.supported === false && status.phase === "manual" && status.candidate === null) return true;
        }
    }
    throw updateConflict("The launcher did not confirm this writer's activation.");
}

export function validateUpdateRequest(input) {
    const action = input?.action;
    if (!actions.has(action)) throw new BoardError("Unknown app update action.", 422);
    const key = ["preferences", "install-preference-v1"].includes(action) ? "enabled" : ["apply", "auto-apply-v1", "dismiss"].includes(action) ? "candidate" : null;
    if (Object.keys(input).length !== (key ? 2 : 1) || key && !Object.hasOwn(input, key)
        || key === "enabled" && typeof input.enabled !== "boolean"
        || key === "candidate" && (typeof input.candidate !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.candidate))) {
        throw new BoardError("The update request does not match the selected action.", 422);
    }
}

export function createUpdateBridge({ quiesce, resume, channel = process, releaseNotesFetcher = fetch, onReleaseNotes = () => {} }) {
    const pending = new Map();
    const managed = channel.connected === true && channel.env?.WIRE_UPDATE_LAUNCHER === "1";
    const withNotes = managed && releaseNotesFetcher && channel.env?.WIRE_RELEASE_NOTES_FETCH !== "off"
        ? createReleaseNotesFiller({ fetcher: releaseNotesFetcher, onChange: onReleaseNotes }) : status => status;
    const lifetime = new AbortController();
    let activation;
    function receive(message) {
        if (message?.type === "wire-update-quiesce") {
            const reply = (ok, cause) => {
                if (channel.connected) channel.send({ type: "wire-update-quiesced", id: message.id, ok,
                    ...(!ok && quiesceRefusal(undefined, cause?.message)) });
            };
            try {
                const drain = quiesce();
                if (typeof drain?.then === "function") void drain.then(() => reply(true), error => reply(false, error));
                else reply(true);
            } catch (error) { reply(false, error); }
        } else if (message?.type === "wire-update-resume") resume();
        else if (message?.type === "wire-update-response") {
            const waiter = pending.get(message.id);
            if (waiter) message.error ? waiter.reject(updateConflict(message.error)) : waiter.resolve(message.value);
        }
    }
    function disconnect() {
        lifetime.abort();
        for (const waiter of pending.values()) waiter.reject(updateConflict("The update launcher disconnected. Read the current status; do not repeat Update."));
    }
    if (managed) { channel.on("message", receive); channel.on("disconnect", disconnect); }
    const bridge = {
        managed,
        build: managed ? channel.env.WIRE_UPDATE_BUILD : null,
        async waitForWriterActivation(runtimeId, clientEntry) {
            if (!managed) return;
            const unavailable = () => updateConflict("The launcher did not confirm this writer's activation.");
            if (lifetime.signal.aborted || !channel.connected || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(bridge.build) || !clientEntry) throw unavailable();
            if (!activation) activation = confirm().catch(error => { activation = undefined; throw error; });
            await activation;
            if (lifetime.signal.aborted || !channel.connected) throw unavailable();
            async function confirm() {
                for (;;) {
                    let state;
                    try { state = await bridge.request({ action: "status", writerRuntime: runtimeId }); }
                    catch (error) {
                        // Stock parents refuse this fork's requests until its independent health checks finish.
                        if (error.message !== "The requesting WIRE runtime is no longer active.") throw error;
                    }
                    if (lifetime.signal.aborted || !channel.connected) throw unavailable();
                    if (state && writerSettled(state, bridge.build, clientEntry)) return;
                    // Retry only the read-only owner receipt, never the pending write.
                    try { await delay(100, undefined, { signal: lifetime.signal }); }
                    catch (error) { if (error.name === "AbortError") throw unavailable(); throw error; }
                }
            }
        },
        async request(request) {
            if (!managed) {
                if (request.action !== "status") throw updateConflict("Start a clean main installation with npm start to use app updates.");
                return { supported: false, automatic: false, installed: null, packageVersion: pkg.version, candidate: null, lastChecked: null, dismissed: null,
                    phase: "manual", message: "Updates are managed manually." };
            }
            if (!channel.connected || lifetime.signal.aborted) throw updateConflict("The update launcher is unavailable.");
            const id = randomUUID();
            let timeout;
            try {
                const status = await new Promise((resolve, reject) => {
                    pending.set(id, { resolve, reject });
                    timeout = setTimeout(() => reject(updateConflict("The launcher has not confirmed the result. Read the current update status.")), 95000);
                    channel.send({ type: "wire-update-request", id, request }, error => {
                        if (error) reject(updateConflict("Could not contact the WIRE launcher."));
                    });
                });
                // The launcher stays in the original clone; the child owns the running package version.
                return withNotes({ ...status, packageVersion: status.testVersion ?? pkg.version });
            } finally { clearTimeout(timeout); pending.delete(id); }
        },
        close() {
            if (managed) { channel.off("message", receive); channel.off("disconnect", disconnect); }
            disconnect();
        },
    };
    return bridge;
}
