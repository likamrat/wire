import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BoardError, resolveDataDir, exclusiveBoard, readGlobalCollectionGate } from "./store.mjs";
import { MicrosoftSessionError, createMicrosoftSession, isCopilotSession } from "./microsoft-session.mjs";
import { assertCollectorLockOwned } from "./collector-io.mjs";
import { assertCopilotStore, assertCopilotState } from "./release-policy.mjs";
import { validateStoredSourcePaths } from "./source-discovery.mjs";
import { validateCliSources } from "./cli-sources.mjs";

const instances = new WeakSet();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ownerPattern = /^[a-zA-Z0-9_-]{16,256}$/;
const acquisitionRoutes = new Set([
    "/api/import", "/api/record", "/api/collection/now", "/api/collection/configure",
    "/api/collection/enabled", "/api/collection/models/qualify", "/api/assessment/response-timing/qualify",
    "/api/recollection/confirm", "/api/usage-records/confirm",
]);
const acquisitionActions = new Set([
    "refresh_history", "record_graph_metadata", "collect_now", "configure_collection",
    "set_collection_enabled", "qualify_interaction_models", "qualify_response_timing",
]);
export const ACCESS_PATHS = Object.freeze({
    status: "/api/access/status", command: "/api/access/command", receipt: "/api/access/receipt", watch: "/api/access/watch",
});
export const ACCESS_TIMING = Object.freeze({ maxWaitMs: 1000, freshnessMs: 5000 });

function failure(code, status = 403) {
    const error = new BoardError(`WIRE access: ${code}. No action was replayed.`, status);
    error.code = code;
    return error;
}
function object(value, keys) {
    if (!value || typeof value !== "object" || Array.isArray(value)
        || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
        throw failure("wire_access_invalid_request", 422);
    }
}
function owner(value) {
    if (typeof value !== "string" || !ownerPattern.test(value)) throw failure("wire_access_invalid_owner", 422);
}
function checkAdmission(admission) {
    const checked = admission.check();
    if (checked && typeof checked.then === "function") {
        Promise.resolve(checked).catch(() => undefined);
        throw failure("wire_access_revoked");
    }
    if (checked !== undefined && checked !== true) throw failure("wire_access_revoked");
    return true;
}
function translate(error) {
    if (!(error instanceof MicrosoftSessionError)) return error;
    if (error.code === "lease-invalid" || error.code === "signed-out") return failure("wire_access_revoked");
    return failure(`wire_access_${error.code.replaceAll("-", "_")}`, error.status);
}
async function invoke(work) {
    try { return await work(); } catch (error) { throw translate(error); }
}
async function admitWork(lifecycle, lease, work) {
    const result = await invoke(() => lifecycle.admit(lease, async () => {
        try { return { value: await work() }; }
        catch (error) {
            if (!(error instanceof BoardError)) throw error;
            return { error };
        }
    }));
    if (result.error) throw result.error;
    return result.value;
}

// This binding is deliberately limited to temporary fixture stores. It is not
// a source/account authorizer and cannot activate a production connector.
export async function createFixtureRuntimeAccess(context, { lifecycle } = {}) {
    return createRuntimeAccess(context, { lifecycle });
}

export async function createCopilotRuntimeAccess(context) {
    const existing = await assertCopilotStore(context);
    let lifecycle;
    try {
        lifecycle = await createMicrosoftSession(context, { copilotOnly: true, sourceAware: true,
            globalCollection: existing ? await readGlobalCollectionGate(context) : null, initialWire: "signed-in",
            collection: { paused: true, windowDays: 30 } });
        return await createRuntimeAccess(context, { lifecycle, copilotOnly: true,
            readCommittedGlobalGate: () => readGlobalCollectionGate(context) });
    } catch (error) {
        await lifecycle?.close();
        throw error;
    }
}

async function createRuntimeAccess(context, { lifecycle, readCommittedGlobalGate, copilotOnly = false }) {
    const directory = await realpath(resolveDataDir(context)), temporary = await realpath(os.tmpdir());
    const relative = path.relative(temporary, directory);
    if (copilotOnly && !isCopilotSession(lifecycle, context)) throw failure("wire_access_untrusted_binding", 422);
    if (!copilotOnly && (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))) {
        throw failure("wire_access_fixture_store_required", 422);
    }
    if (!lifecycle || ["status", "command", "receipt", "lease", "assertLease", "admit", "updateCollection", "subscribeAuthorizationChange"]
        .some(name => typeof lifecycle[name] !== "function")) throw failure("wire_access_lifecycle_unqualified", 503);
    async function validateCollectionSource(config) {
        if (copilotOnly) {
            if (config === null) return;
            if (config?.approved !== true || typeof config.enabled !== "boolean"
                || ![7, 30, 90, 120].includes(config.windowDays) || ![5, 15, 30, 60].includes(config.pollSeconds)) {
                throw failure("wire_access_collector_configuration_required", 422);
            }
            validateStoredSourcePaths(config);
            validateCliSources(config.cliSources);
            return;
        }
        const root = path.dirname(directory);
        const contained = target => {
            const relative = path.relative(root, target);
            return relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
        };
        if (root === temporary || config?.approved !== true || typeof config.enabled !== "boolean"
            || ![7, 30, 90, 120].includes(config.windowDays) || ![5, 15, 30, 60].includes(config.pollSeconds)) {
            throw failure("wire_access_collector_configuration_required", 422);
        }
        for (const value of [config.appDbPath, config.sessionRoot, ...Object.values(config.cliSources ?? {}).map(entry => entry?.sessionRoot)]) {
            if (typeof value !== "string" || !path.isAbsolute(value) || !contained(value)
                || !contained(await realpath(value))) throw failure("wire_access_fixture_source_required", 422);
        }
    }
    const active = new Set(), listeners = new Set(), collectionListeners = new Set(), controlListeners = new Set(), ownedLeases = new WeakSet();
    const manualRequests = new WeakMap(), guardOwners = new WeakMap(), recoveryRequests = new WeakMap();
    function checkManualLease(lease) {
        if (lease?.kind !== "github-manual-acquisition") return;
        const check = copilotOnly && manualRequests.get(lease);
        if (!check) throw failure("wire_access_invalid_lease");
        check();
    }
    let control = null;
    let closed = false, collectionAllowed = false, manualCollectionAllowed = false,
        observedGeneration = (await invoke(() => lifecycle.status())).generation;
    const unsubscribe = lifecycle.subscribeAuthorizationChange(event => {
        if (!Number.isSafeInteger(event.revision) || event.revision < 0
            || !Number.isSafeInteger(event.generation) || event.generation < 0
            || !["signed-in", "signed-out"].includes(event.wire)
            || !["enabled", "paused"].includes(event.collection) || typeof event.retained !== "boolean"
            || copilotOnly && typeof event.githubManualAcquisition !== "boolean"
            || control && (event.revision < control.authorizationRevision || event.generation < control.generation)) {
            throw failure("wire_access_control_invalid", 503);
        }
        control = Object.freeze({
            authorizationRevision: event.revision, generation: event.generation,
            wire: event.wire, retained: event.retained, collection: event.collection,
        });
        let revoked = false;
        for (const item of active) if (!event.retained || item.generation !== event.generation) {
            revoked = true;
            item.controller.abort(failure("wire_access_revoked"));
            active.delete(item);
        }
        // Even without an active request, old preview owners and avatar tickets
        // must not survive a generation change.
        const changed = event.generation !== observedGeneration || !event.retained;
        const collectionChanged = event.generation !== observedGeneration || collectionAllowed !== event.githubAcquisition;
        collectionAllowed = event.githubAcquisition === true;
        manualCollectionAllowed = copilotOnly && event.githubManualAcquisition === true;
        observedGeneration = event.generation;
        if (collectionChanged) for (const listener of collectionListeners) listener();
        if (changed) for (const listener of listeners) listener(Object.freeze({
            generation: event.generation, retained: event.retained, revoked,
        }));
        for (const listener of controlListeners) listener(control);
    });
    async function status() {
        if (closed) throw failure("wire_access_closed", 503);
        const value = await invoke(() => lifecycle.status());
        if (closed) throw failure("wire_access_closed", 503);
        return {
            schemaVersion: 1, stage: copilotOnly ? "copilot-only" : "private-fixture", generation: value.generation,
            authorizationRevision: value.authorizationRevision,
            wire: value.wire, retained: value.authorization.retained && !closed,
            collection: value.collection,
            actions: closed ? [] : value.actions.filter(action => action === "wire-sign-in" || action === "wire-sign-out"),
            enforcement: {
                backendReads: "generation-fenced", acquisition: "writer-integration-pending",
                accountPartitions: copilotOnly ? "protected-native-state-refused" : "native-provenance-unqualified",
                clientClearance: "not-integrated",
            },
        };
    }
    async function read(panelOwner) {
        owner(panelOwner);
        if (closed) throw failure("wire_access_closed", 409);
        const lease = await invoke(() => lifecycle.lease("retained"));
        return invoke(() => lifecycle.admit(lease, () => {
            if (closed) throw failure("wire_access_closed", 409);
            const controller = new AbortController();
            const item = { panelOwner, generation: lease.generation, controller };
            active.add(item);
            const guard = Object.freeze({
                generation: lease.generation,
                ...(copilotOnly ? { localSignIn: lease.localSignIn, signIns: lease.signIns } : {}),
                owner: createHash("sha256").update(`${panelOwner}:${lease.generation}`).digest("hex"),
                signal: controller.signal,
                publish(work) {
                    if (closed || controller.signal.aborted) throw failure("wire_access_revoked");
                    return work();
                },
                async admit(work) {
                    return admitWork(lifecycle, lease, () => {
                        if (closed || controller.signal.aborted) throw failure("wire_access_revoked");
                        return work();
                    });
                },
                release() { active.delete(item); controller.abort(failure("wire_access_revoked")); },
            });
            ownedLeases.add(guard);
            guardOwners.set(guard, panelOwner);
            return guard;
        }));
    }
    const api = Object.freeze({
        copilotOnly,
        ...(copilotOnly ? {
            recollectionRequest(guard, request, purpose) {
                if (!["sources", "preview", "confirm", "fetch-diagnostic"].includes(purpose) || !ownedLeases.has(guard)
                    || guardOwners.get(guard) !== request?.owner) throw failure("wire_access_invalid_lease");
                const check = () => guard.publish(() => checkAdmission(request));
                check();
                const ticket = Object.freeze({});
                recoveryRequests.set(ticket, { owner: guard.owner, purpose, generation: guard.generation, check,
                    dispatched: () => request.dispatched() });
                return ticket;
            },
            async beginRecollection(ticket, owner, purpose) {
                const request = recoveryRequests.get(ticket);
                if (!request || request.owner !== owner || request.purpose !== purpose) throw failure("wire_access_invalid_lease");
                recoveryRequests.delete(ticket);
                request.check();
                // Manual Refresh's Pause exception is not a general original-history read grant.
                const lease = await invoke(() => lifecycle.lease("github-acquisition"));
                const check = () => {
                    if (closed || lease.generation !== request.generation || !collectionAllowed) throw failure("wire_access_revoked");
                    request.check();
                };
                check();
                return {
                    check, verify: async () => { check(); await invoke(() => lifecycle.assertLease(lease)); check(); },
                    generation: lease.generation,
                    admit: work => {
                        if (purpose !== "confirm") throw failure("wire_access_invalid_lease");
                        return admitWork(lifecycle, lease, () => { check(); return work(); });
                    },
                    dispatched: () => { if (purpose !== "confirm") throw failure("wire_access_invalid_lease"); check(); request.dispatched(); },
                };
            },
        } : {}),
        ...(copilotOnly ? {
            async globalCollectionControl(admission) {
                if (closed) throw failure("wire_access_closed", 409);
                owner(admission?.owner);
                if (typeof admission.check !== "function" || !readCommittedGlobalGate) {
                    throw failure("wire_access_global_collection_store_required", 503);
                }
                checkAdmission(admission);
                const before = await invoke(() => lifecycle.globalCollectionStatus());
                const committed = await readCommittedGlobalGate();
                const current = await invoke(() => lifecycle.globalCollectionStatus());
                checkAdmission(admission);
                if (before.generation !== current.generation || before.authorizationRevision !== current.authorizationRevision
                    || JSON.stringify(current.globalCollection) !== JSON.stringify(committed)) {
                    throw failure("wire_access_global_collection_stale", 409);
                }
                return current;
            },
            async setGlobalCollectionEnabled(input, admission) {
                if (closed) throw failure("wire_access_closed", 409);
                object(input, ["schemaVersion", "enabled", "generation", "authorizationRevision", "expectedRevision"]);
                return invoke(() => lifecycle.admitGlobalCollection(input, admission, (token, guarded) =>
                    exclusiveBoard(context, async (state, _save, saveGlobalCollection) => {
                        assertCopilotState(state);
                        await assertCollectorLockOwned(directory);
                        const check = () => {
                            checkAdmission(guarded);
                            const stamp = lifecycle.assertGlobalCollectionAdmission(token);
                            if (stamp.owner !== admission.owner || stamp.expectedRevision !== input.expectedRevision
                                || stamp.paused !== !input.enabled) throw failure("wire_access_global_collection_stale", 409);
                        };
                        check();
                        guarded.dispatched();
                        return saveGlobalCollection({ expectedRevision: input.expectedRevision, paused: !input.enabled }, check);
                    })));
            },
        } : {}),
        async assertRuntime(context, options) {
            if (closed || await realpath(resolveDataDir(context)) !== directory) throw failure("wire_access_store_mismatch", 422);
            if (!copilotOnly && options.collector?.timers !== false) throw failure("wire_access_writer_integration_pending", 503);
            if (copilotOnly) await assertCopilotStore(context);
        },
        status,
        async draftIdentity() {
            if (closed) throw failure("wire_access_closed", 503);
            if (typeof lifecycle.draftIdentity === "function") return invoke(() => lifecycle.draftIdentity());
            const { wire } = await invoke(() => lifecycle.status());
            return { wire, signIn: null, partition: null };
        },
        control() {
            if (closed || !control) throw failure("wire_access_control_unavailable", 503);
            return control;
        },
        subscribeControl(listener) {
            if (closed || !control) throw failure("wire_access_control_unavailable", 503);
            if (typeof listener !== "function") throw new TypeError("A control observer must be a function.");
            controlListeners.add(listener);
            try { listener(control); }
            catch (error) { controlListeners.delete(listener); throw error; }
            return () => controlListeners.delete(listener);
        },
        command(panelOwner, input, authorize) {
            owner(panelOwner);
            if (typeof authorize !== "function") throw failure("wire_access_command_unauthorized");
            object(input, ["schemaVersion", "action", "operationId", "generation"]);
            const allowed = ["wire-sign-in", "wire-sign-out"];
            if (closed || input.schemaVersion !== 1 || !allowed.includes(input.action)
                || typeof input.operationId !== "string" || !uuid.test(input.operationId)
                || !Number.isSafeInteger(input.generation) || input.generation < 0) {
                throw failure("wire_access_invalid_request", 422);
            }
            const { schemaVersion, ...operation } = input;
            return invoke(() => lifecycle.command(panelOwner, operation, authorize));
        },
        receipt(panelOwner, input) {
            owner(panelOwner);
            object(input, ["schemaVersion", "operationId"]);
            if (closed || input.schemaVersion !== 1 || typeof input.operationId !== "string"
                || !uuid.test(input.operationId)) throw failure("wire_access_invalid_request", 422);
            return invoke(() => lifecycle.receipt(panelOwner, input.operationId));
        },
        read,
        validateCollectionSource,
        async initializeCollection(context, config) {
            if (closed || await realpath(resolveDataDir(context)) !== directory) throw failure("wire_access_store_mismatch", 422);
            await validateCollectionSource(config);
            if (copilotOnly) return;
            await invoke(() => lifecycle.updateCollection({ paused: !config.enabled, windowDays: config.windowDays }));
        },
        async synchronizeCollection(config) {
            if (closed) throw failure("wire_access_closed", 409);
            await validateCollectionSource(config);
            if (copilotOnly) return;
            await invoke(() => lifecycle.updateCollection({ paused: !config.enabled, windowDays: config.windowDays }));
        },
        assertRoute(route, input, collectionBound = false) {
            if (collectionBound && (["/api/collection/now", "/api/collection/configure", "/api/collection/enabled"].includes(route)
                || route === "/api/canvas" && ["collect_now", "configure_collection", "set_collection_enabled"].includes(input?.action))) return;
            if (acquisitionRoutes.has(route) || route === "/api/canvas" && acquisitionActions.has(input?.action)) {
                throw failure("wire_access_writer_integration_pending", 503);
            }
        },
        subscribe(listener) {
            if (typeof listener !== "function") throw new TypeError("An access observer must be a function.");
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        collectionAvailable: () => !closed && collectionAllowed,
        manualCollectionAvailable: () => !closed && manualCollectionAllowed,
        subscribeCollection(listener) {
            if (typeof listener !== "function") throw new TypeError("A collection authorization observer must be a function.");
            collectionListeners.add(listener);
            return () => collectionListeners.delete(listener);
        },
        releaseOwner(panelOwner) {
            for (const item of active) if (item.panelOwner === panelOwner) {
                item.controller.abort(failure("wire_access_revoked")); active.delete(item);
            }
        },
        acquireCollectionLease(admission) {
            if (closed) throw failure("wire_access_closed", 409);
            if (copilotOnly && admission !== undefined) {
                owner(admission?.owner);
                if (typeof admission.check !== "function") throw failure("wire_access_native_request_admission_required", 503);
                const originalOwner = admission.owner;
                const check = () => {
                    if (closed || admission.owner !== originalOwner) throw failure("wire_access_revoked");
                    checkAdmission(admission);
                };
                check();
                return invoke(async () => {
                    const lease = await lifecycle.lease("github-manual-acquisition");
                    check();
                    manualRequests.set(lease, check);
                    return lease;
                });
            }
            return invoke(() => lifecycle.lease("github-acquisition"));
        },
        assertCollectionLease(lease) {
            if (closed || !["github-acquisition", "github-manual-acquisition"].includes(lease?.kind)) throw failure("wire_access_invalid_lease");
            checkManualLease(lease);
            return invoke(() => lifecycle.assertLease(lease));
        },
        admitCollection(lease, work) {
            if (closed) throw failure("wire_access_closed", 409);
            if (!["github-acquisition", "github-manual-acquisition"].includes(lease?.kind)) throw failure("wire_access_invalid_lease");
            checkManualLease(lease);
            return admitWork(lifecycle, lease, () => {
                if (closed) throw failure("wire_access_closed", 409);
                checkManualLease(lease);
                return work();
            });
        },
        bindResponse(response, guard, runtimeId) {
            if (!ownedLeases.has(guard)) throw failure("wire_access_invalid_lease");
            if (response.destroyed || response.writableEnded) {
                guard.release();
                throw failure("wire_access_revoked");
            }
            const methods = ["writeHead", "flushHeaders", "write", "end"];
            const original = Object.fromEntries(methods.map(name => [name, response[name]]));
            for (const name of methods) response[name] = function (...args) {
                if (response.destroyed) return name === "write" ? false : response;
                return guard.publish(() => original[name].apply(this, args));
            };
            response.setHeader("X-Wire-Generation", String(guard.generation));
            if (runtimeId !== undefined) response.setHeader("X-Wire-Runtime", runtimeId);
            const abort = () => { if (response.headersSent) response.destroy(); };
            guard.signal.addEventListener("abort", abort, { once: true });
            const release = () => { guard.signal.removeEventListener("abort", abort); guard.release(); };
            response.once("close", release);
            response.once("finish", release);
            return () => {
                for (const name of methods) response[name] = original[name];
                response.removeHeader("X-Wire-Generation");
                response.removeHeader("X-Wire-Runtime");
                release();
            };
        },
        close() {
            if (closed) return;
            closed = true;
            unsubscribe();
            for (const listener of collectionListeners) listener();
            for (const item of active) item.controller.abort(failure("wire_access_revoked"));
            control = null;
            for (const listener of controlListeners) listener(null);
            controlListeners.clear();
            active.clear(); listeners.clear(); collectionListeners.clear();
            if (copilotOnly) return lifecycle.close();
        },
    });
    instances.add(api);
    return api;
}

export function assertRuntimeAccess(value) {
    if (!instances.has(value)) throw failure("wire_access_untrusted_binding", 422);
}
