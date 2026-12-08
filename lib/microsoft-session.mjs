import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { copilotStoreRefusal } from "./release-policy.mjs";
import {
    MicrosoftSessionError, UUID, exact, sessionStorage, initialSessionState,
} from "./microsoft-session-state.mjs";

export { MicrosoftSessionError } from "./microsoft-session-state.mjs";
const copilotSessions = new WeakMap();
export const isCopilotSession = (session, context) => copilotSessions.has(session) && copilotSessions.get(session) === context;

function collectionSettings(value) {
    if (!exact(value, ["paused", "windowDays"]) || typeof value.paused !== "boolean"
        || !Number.isInteger(value.windowDays) || value.windowDays < 1 || value.windowDays > 90) {
        throw new MicrosoftSessionError("invalid-request");
    }
    return { paused: value.paused, windowDays: value.windowDays };
}

function globalCollectionGate(value) {
    if (value === null) return null;
    if (!exact(value, ["revision", "paused"]) || !Number.isSafeInteger(value.revision) || value.revision < 1
        || typeof value.paused !== "boolean") throw new MicrosoftSessionError("invalid-request");
    return Object.freeze({ revision: value.revision, paused: value.paused });
}

function request(value) {
    if (!exact(value, ["action", "operationId", "generation"])
        || !["wire-sign-in", "wire-sign-out"].includes(value.action) || !UUID.test(value.operationId)
        || !Number.isSafeInteger(value.generation) || value.generation < 0) {
        throw new MicrosoftSessionError("invalid-request");
    }
    return { action: value.action, operationId: value.operationId, generation: value.generation };
}

const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const publicReceipt = ({ fingerprint: ignored, ownerHash: privateOwner, nativeEvidence: privateEvidence, ...receipt }) => structuredClone(receipt);

function ownerHash(owner) {
    if (typeof owner !== "string" || !/^[A-Za-z0-9_-]{16,256}$/.test(owner)) {
        throw new MicrosoftSessionError("invalid-request");
    }
    return fingerprint(owner);
}

function assertReceiptOwner(receipt, owner) {
    if (receipt.ownerHash !== owner) throw new MicrosoftSessionError("operation-owner");
}

/**
 * The WIRE sign-in and collection lifecycle. Its saved state keeps the
 * Microsoft-era file name and format so existing stores open unchanged.
 */
export async function createMicrosoftSession(context, {
    transport, collection, storage = sessionStorage(context),
    sourceAware = false, globalCollection, initialWire = "signed-out", copilotOnly = false,
} = {}) {
    let settings = collectionSettings(collection);
    if (transport !== undefined || typeof copilotOnly !== "boolean" || typeof sourceAware !== "boolean"
        || copilotOnly && !sourceAware || sourceAware && !copilotOnly || !sourceAware && globalCollection !== undefined
        || !["signed-in", "signed-out"].includes(initialWire) || initialWire === "signed-in" && !copilotOnly) {
        throw new MicrosoftSessionError("invalid-request");
    }
    let globalGate = sourceAware ? globalCollectionGate(globalCollection) : null;
    const release = await storage.lock();
    let state;
    try {
        state = await storage.read();
        // An older Microsoft owner/partition cannot be adopted or cleared by the release.
        if (copilotOnly && state && (state.owner || state.partition || state.partitions.length
            || state.receipts.some(receipt => receipt.action.startsWith("microsoft-") && ["pending", "ambiguous"].includes(receipt.outcome)))) {
            throw copilotStoreRefusal();
        }
        if (!state) { state = { ...initialSessionState(), wire: initialWire }; await storage.write(state); }
        else {
            state.generation++;
            for (const receipt of state.receipts) if (receipt.outcome === "pending") {
                receipt.outcome = "ambiguous";
                receipt.reason = "restart-required";
            }
            state.connection = state.owner ? "recovery-required" : state.partition ? "reconnect-required" : "disconnected";
            state.reason = state.owner ? "restart-required" : state.receipts.length >= 1024 ? "receipt-limit" : null;
            await storage.write(state);
        }
    } catch (error) {
        try { await release(); }
        catch { throw new MicrosoftSessionError("storage-failed"); }
        throw error instanceof MicrosoftSessionError || error.code === "WIRE_COPILOT_STORE_INCOMPATIBLE"
            ? error : new MicrosoftSessionError("storage-failed");
    }

    let queue = Promise.resolve(), closing = false, closed = false, poisoned = false, closeTask = null;
    let acquisitionRevision = 0, authorizationRevision = 0, poisonReason = "storage-failed";
    const leases = new WeakSet();
    const globalCollectionAdmissions = new WeakMap();
    const subscribers = new Set(), callbackContext = new AsyncLocalStorage();
    function assertNoReentry() {
        if (callbackContext.getStore()) throw new MicrosoftSessionError("reentrant-call");
    }
    const serial = work => {
        assertNoReentry();
        const result = queue.then(work, work);
        queue = result.then(() => undefined, () => undefined);
        return result;
    };
    function authorizationEvent() {
        const value = snapshot();
        const { authorizationRevision: revision, generation, wire, collection, authorization } = value;
        const { retained, githubAcquisition } = authorization;
        return Object.freeze({ revision, generation, wire, collection,
            retained, githubAcquisition,
            ...(sourceAware ? { githubManualAcquisition: authorization.githubManualAcquisition } : {}) });
    }
    function dispatchAuthorizationChange(listeners, event) {
        let failed = false;
        for (const listener of listeners) {
            try {
                const result = callbackContext.run("authorization-listener", () => listener(event));
                if (result && typeof result.then === "function") {
                    // Report the contract violation now; drain its promise without leaking raw errors.
                    Promise.resolve(result).catch(() => undefined);
                    throw new MicrosoftSessionError("authorization-listener-failed");
                }
            } catch {
                failed = true;
            }
        }
        return failed;
    }
    function listenerFailure() {
        poisoned = true;
        poisonReason = "authorization-listener-failed";
        authorizationRevision++;
        dispatchAuthorizationChange([...subscribers], authorizationEvent());
        throw new MicrosoftSessionError(poisonReason);
    }
    function notifyAuthorizationChange() {
        authorizationRevision++;
        if (dispatchAuthorizationChange([...subscribers], authorizationEvent())) listenerFailure();
    }
    function poison(reason) {
        poisoned = true;
        poisonReason = reason;
        notifyAuthorizationChange();
    }
    function available() {
        if (closed || closing) throw new MicrosoftSessionError("session-closed");
        if (poisoned) throw new MicrosoftSessionError(poisonReason);
    }
    // A failed write leaves the saved and in-memory state as they were. Most writes then fail closed, because the
    // change may revoke access or record an external owner. A grant (WIRE sign-in) that wasn't saved leaves the
    // session signed out, so it reports the failure once and can be retried.
    async function save(next, { authorizationChanged = true, poisonOnFailure = true } = {}) {
        try { await storage.write(next); }
        catch {
            if (!poisonOnFailure) throw new MicrosoftSessionError("storage-failed");
            poison("storage-failed");
            throw new MicrosoftSessionError(poisonReason);
        }
        state = next;
        if (authorizationChanged) notifyAuthorizationChange();
    }
    function snapshot() {
        const blocked = poisoned || closed || closing;
        const wireReadable = !blocked && state.wire === "signed-in";
        const globalAllows = !sourceAware || globalGate === null || !globalGate.paused;
        return {
            authorizationRevision, generation: state.generation, wire: state.wire,
            collection: settings.paused ? "paused" : "enabled",
            authorization: { retained: wireReadable,
                githubAcquisition: wireReadable && (sourceAware ? globalAllows : !settings.paused),
                ...(sourceAware ? { githubManualAcquisition: wireReadable } : {}) },
            actions: blocked ? [] : state.receipts.length >= 1024
                ? state.wire === "signed-in" ? ["wire-sign-out"] : []
                : [state.wire === "signed-out" ? "wire-sign-in" : "wire-sign-out"],
        };
    }
    // A browser owner recorded by an earlier Microsoft 365 build can't be stopped
    // here. It stays saved and marks the session as needing recovery.
    async function stopOwner() {
        return serial(async () => {
            if (!state.owner) return true;
            if (poisoned) return false;
            const next = structuredClone(state);
            next.owner.phase = "closing";
            next.connection = "recovery-required";
            next.reason = "cleanup-failed";
            try { await save(next); }
            catch (error) { if (!poisoned) throw error; }
            return false;
        });
    }
    async function mutate(work) {
        try { return await serial(work); }
        catch (error) {
            if (poisoned) await stopOwner();
            throw error;
        }
    }
    function authorizeCommand(authorize) {
        try {
            if (typeof authorize !== "function") throw new MicrosoftSessionError("command-unauthorized");
            const allowed = callbackContext.run("command-admission", authorize);
            if (allowed && typeof allowed.then === "function") Promise.resolve(allowed).catch(() => undefined);
            if (allowed !== true) throw new MicrosoftSessionError("command-unauthorized");
        } catch {
            throw new MicrosoftSessionError("command-unauthorized");
        }
    }
    async function command(owner, input, authorize) {
        const ownedBy = ownerHash(owner);
        const operation = request(input);
        const plan = await mutate(async () => {
            available();
            authorizeCommand(authorize);
            const digest = fingerprint({ ownerHash: ownedBy, ...operation });
            const prior = state.receipts.find(row => row.operationId === operation.operationId);
            if (prior) {
                assertReceiptOwner(prior, ownedBy);
                if (prior.fingerprint !== digest) throw new MicrosoftSessionError("operation-conflict");
                return { receipt: publicReceipt(prior) };
            }
            if (operation.generation !== state.generation) throw new MicrosoftSessionError("stale-generation");
            if (state.receipts.length >= 1024) {
                const next = structuredClone(state);
                next.generation++;
                next.wire = "signed-out";
                next.connection = next.owner ? "recovery-required" : next.partition ? "reconnect-required" : "disconnected";
                next.reason = "receipt-limit";
                await save(next);
                return { limit: true };
            }
            const next = structuredClone(state);
            next.generation++;
            const receipt = { operationId: operation.operationId, action: operation.action,
                fingerprint: digest, ownerHash: ownedBy, generation: next.generation, outcome: "pending", reason: null, revocation: null };
            next.receipts.push(receipt);
            if (operation.action === "wire-sign-in") {
                next.wire = "signed-in";
                receipt.outcome = "completed";
            } else {
                next.wire = "signed-out";
                next.connection = next.owner ? "recovery-required" : next.partition ? "reconnect-required" : "disconnected";
                next.reason = "signed-out";
                receipt.revocation = { scope: "wire", partition: null };
            }
            await save(next, { poisonOnFailure: operation.action !== "wire-sign-in" });
            return operation.action === "wire-sign-in" ? { receipt: publicReceipt(receipt) } : {};
        });
        if (plan.receipt) return plan.receipt;
        const clean = await stopOwner();
        if (plan.limit) throw new MicrosoftSessionError("receipt-limit");
        return mutate(async () => {
            available();
            const next = structuredClone(state);
            const receipt = next.receipts.find(row => row.operationId === operation.operationId);
            receipt.outcome = clean ? "completed" : "failed";
            receipt.reason = clean ? null : "cleanup-failed";
            await save(next);
            return publicReceipt(receipt);
        });
    }
    function assertLease(lease) {
        available();
        if (!lease || !leases.has(lease) || lease.generation !== state.generation) throw new MicrosoftSessionError("lease-invalid");
        const status = snapshot();
        if (!status.authorization.retained
            || lease.kind === "github-acquisition" && (lease.acquisitionRevision !== acquisitionRevision || !status.authorization.githubAcquisition)
            || lease.kind === "github-manual-acquisition" && (!sourceAware || !status.authorization.githubManualAcquisition)) {
            throw new MicrosoftSessionError("lease-invalid");
        }
        return true;
    }
    function lease(kind) {
        if (!["retained", "github-acquisition", ...(sourceAware ? ["github-manual-acquisition"] : [])].includes(kind)) {
            throw new MicrosoftSessionError("invalid-request");
        }
        const value = Object.freeze({ kind, generation: state.generation,
            acquisitionRevision,
            // Restart rotates leases, but does not start a new local sign-in.
            ...(copilotOnly && kind === "retained" ? { localSignIn: state.receipts.findLast(r =>
                r.action === "wire-sign-in" && r.outcome === "completed")?.operationId ?? "initial",
            // Every local sign-in this store has completed. Interaction links made before v0.2.15 named one of them.
            signIns: Object.freeze(["initial", ...new Set(state.receipts.filter(r =>
                r.action === "wire-sign-in" && r.outcome === "completed").map(r => r.operationId))]) } : {}) });
        leases.add(value);
        assertLease(value);
        return value;
    }
    const api = Object.freeze({
        status: () => serial(() => snapshot()),
        // Who unsaved page edits belong to. Both values survive a restart; a new
        // sign-in changes them. The partition is null unless an earlier build saved one.
        draftIdentity: () => serial(() => Object.freeze({ wire: state.wire,
            signIn: state.receipts.findLast(r => r.action === "wire-sign-in" && r.outcome === "completed")?.operationId ?? "initial",
            partition: state.partition ?? null })),
        ...(sourceAware ? {
            globalCollectionStatus: () => serial(() => {
                available();
                return Object.freeze({ generation: state.generation, authorizationRevision, globalCollection: globalGate });
            }),
            admitGlobalCollection(input, admission, work) {
                return mutate(async () => {
                    available();
                    if (!exact(input, ["schemaVersion", "enabled", "generation", "authorizationRevision", "expectedRevision"])
                        || input.schemaVersion !== 1 || typeof input.enabled !== "boolean"
                        || !Number.isSafeInteger(input.generation) || input.generation < 0
                        || !Number.isSafeInteger(input.authorizationRevision) || input.authorizationRevision < 0
                        || input.expectedRevision !== null && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
                        || !admission || typeof admission.check !== "function" || typeof admission.dispatched !== "function"
                        || typeof work !== "function") throw new MicrosoftSessionError("invalid-request");
                    ownerHash(admission.owner);
                    if (state.wire !== "signed-in") throw new MicrosoftSessionError("signed-out");
                    if (input.generation !== state.generation || input.authorizationRevision !== authorizationRevision
                        || input.expectedRevision !== (globalGate?.revision ?? null)) throw new MicrosoftSessionError("stale-collection-control");
                    return callbackContext.run("global-collection-admission", async () => {
                        const check = () => authorizeCommand(() => {
                            const value = admission.check();
                            if (value && typeof value.then === "function") {
                                Promise.resolve(value).catch(() => undefined);
                                return false;
                            }
                            return value === undefined || value === true;
                        });
                        check();
                        const paused = !input.enabled, token = Object.freeze({});
                        const revision = globalGate === null ? 1
                            : globalGate.paused === paused ? globalGate.revision : globalGate.revision + 1;
                        if (!Number.isSafeInteger(revision)) throw new MicrosoftSessionError("invalid-request");
                        globalCollectionAdmissions.set(token, Object.freeze({ owner: admission.owner,
                            generation: state.generation, authorizationRevision, intent: "set-global-collection",
                            expectedRevision: input.expectedRevision, paused }));
                        let dispatched = false;
                        const guarded = Object.freeze({ ...admission, check, dispatched() {
                            dispatched = true;
                            const result = admission.dispatched();
                            if (result && typeof result.then === "function") {
                                Promise.resolve(result).catch(() => undefined);
                                throw new MicrosoftSessionError("invalid-request");
                            }
                        } });
                        try {
                            const committed = globalCollectionGate(await work(token, guarded));
                            if (committed === null || committed.revision !== revision || committed.paused !== paused) {
                                throw new MicrosoftSessionError("invalid-request");
                            }
                            globalGate = committed;
                            acquisitionRevision++;
                            notifyAuthorizationChange();
                            return committed;
                        } catch (error) {
                            if (dispatched && !poisoned) poison("storage-failed");
                            throw error;
                        } finally { globalCollectionAdmissions.delete(token); }
                    });
                });
            },
            assertGlobalCollectionAdmission(token) {
                available();
                const admission = globalCollectionAdmissions.get(token);
                if (!admission || admission.generation !== state.generation || admission.authorizationRevision !== authorizationRevision
                    || admission.expectedRevision !== (globalGate?.revision ?? null)) throw new MicrosoftSessionError("invalid-request");
                return admission;
            },
        } : {}),
        command,
        receipt: (owner, operationId) => serial(() => {
            const ownedBy = ownerHash(owner);
            if (!UUID.test(operationId)) throw new MicrosoftSessionError("invalid-request");
            const receipt = state.receipts.find(row => row.operationId === operationId);
            if (receipt) assertReceiptOwner(receipt, ownedBy);
            return receipt ? publicReceipt(receipt) : null;
        }),
        lease: kind => serial(() => lease(kind)),
        assertLease: value => serial(() => assertLease(value)),
        admit: (value, work) => serial(async () => {
            assertLease(value);
            if (typeof work !== "function") throw new MicrosoftSessionError("invalid-request");
            try { return await callbackContext.run("admission", work); }
            catch (error) {
                throw new MicrosoftSessionError(error instanceof MicrosoftSessionError ? error.code : "admission-failed");
            }
        }),
        subscribeAuthorizationChange(listener) {
            assertNoReentry();
            available();
            if (typeof listener !== "function") throw new MicrosoftSessionError("invalid-request");
            if (dispatchAuthorizationChange([listener], authorizationEvent())) {
                throw new MicrosoftSessionError("authorization-listener-failed");
            }
            subscribers.add(listener);
            return () => subscribers.delete(listener);
        },
        async updateCollection(value) {
            const nextSettings = collectionSettings(value);
            await mutate(async () => {
                available();
                acquisitionRevision++;
                settings = nextSettings;
                notifyAuthorizationChange();
            });
        },
        close() {
            assertNoReentry();
            if (closed) return Promise.resolve();
            if (closeTask) return closeTask;
            closeTask = (async () => {
                try {
                    await serial(async () => {
                        closing = true;
                        notifyAuthorizationChange();
                        const next = structuredClone(state);
                        next.generation++;
                        if (!poisoned) await save(next);
                    });
                    if (!await stopOwner() || poisoned) throw new MicrosoftSessionError(poisoned ? poisonReason : "cleanup-failed");
                    await serial(async () => {
                        try { await release(); }
                        catch { poison("storage-failed"); throw new MicrosoftSessionError(poisonReason); }
                        closed = true;
                        notifyAuthorizationChange();
                    });
                } catch (error) {
                    if (poisoned) await stopOwner();
                    throw error;
                } finally {
                    try {
                        await serial(() => {
                            closing = false;
                            try { notifyAuthorizationChange(); }
                            finally { if (closed) subscribers.clear(); }
                        });
                    } finally { closeTask = null; }
                }
            })();
            return closeTask;
        },
    });
    if (copilotOnly) copilotSessions.set(api, context);
    return api;
}
