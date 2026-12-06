import test from "node:test";
import assert from "node:assert/strict";
import { createSourceCollectionState } from "./source-collection-state.mjs";

const bootstrap = { schemaVersion: 1, mode: "enforced", runtimeId: "00000000-0000-4000-8000-000000000001",
    maxWaitMs: 1000, freshnessMs: 5000, collectionMode: "copilot-only" };
const access = { ...bootstrap, readable: true, state: { generation: 2, authorizationRevision: 4 } };
const create = value => createSourceCollectionState({ bootstrap: value });
// Protocol-only metadata: no conversations, messages, captures or provider records.
const status = () => ({
    schemaVersion: 1, kind: "source-aware-collection", generation: 2, authorizationRevision: 4,
    global: { state: "legacy-compatible", revision: null, actions: ["pause", "resume"] },
    github: { status: { state: "disconnected", connected: false, config: null, configVersion: null, revision: 0,
        deletionVersion: 0, artifactRevision: 0 }, actions: ["configure"] },
});

test("Copilot-only controls admit only GitHub and preserved global policy, never Microsoft routes or injected grants", () => {
    const model = create(bootstrap), value = status();
    assert.equal(model.controlsActive, true);
    assert.equal(model.copilotOnly, true);
    model.receive(value, access);
    assert.equal(model.view(access).current, true);
    assert.deepEqual(model.view(access).actions, { global: ["pause", "resume"], github: ["configure"] });
    for (const endpoint of ["enroll", "configure", "enabled", "now"]) {
        assert.throws(() => model.authorize("/api/collection/microsoft/" + endpoint, {}, access));
    }
    assert.throws(() => model.receive({ ...value, microsoft: { status: {}, configurationOffer: {}, actions: [] } }, access));
    assert.equal(model.view(access).current, false);
    model.receive(value, access);
    assert.equal(model.view({ ...access, collectionMode: "source-aware" }).current, false, "An incubation descriptor cannot replace the release descriptor.");
});

test("only the explicit enforced Copilot-only bootstrap activates source controls and starts without authority", () => {
    const state = create(bootstrap);
    assert.equal(state.controlsActive, true);
    assert.equal(state.view(access).current, false);
    assert.deepEqual(state.view(access).actions, { global: [], github: [] });
    const { collectionMode, ...legacy } = bootstrap;
    assert.equal(create(legacy).controlsActive, false);
    assert.equal(create({ ...legacy, nativeControl: {} }).controlsActive, false);
    for (const invalid of [{ ...bootstrap, mode: "unbound" }, { ...bootstrap, collectionMode: null },
        { ...bootstrap, collectionMode: "source-aware" }, { ...bootstrap, freshnessMs: 6000 }]) {
        const model = create(invalid);
        assert.equal(model.controlsActive, true, "A malformed explicit marker must not become legacy mode.");
        assert.equal(model.view(access).current, false);
        assert.throws(() => model.receive(status(), { ...access, collectionMode: invalid.collectionMode }), /Source-aware collection/);
    }
});

test("composite decoding preserves global absence and independent advertised actions", () => {
    const model = create(bootstrap), input = status();
    model.receive(input, access);
    assert.equal(model.view(access).current, true);
    assert.deepEqual(model.view(access).status, input);
    assert.deepEqual(model.view(access).actions, { global: ["pause", "resume"], github: ["configure"] });
    input.github.actions.push("collect-now");
    assert.deepEqual(model.view(access).actions.github, ["configure"], "Callers cannot mutate admitted authority.");
    const snapshot = model.view(access);
    snapshot.status.global.paused = false;
    assert.equal(Object.hasOwn(model.view(access).status.global, "paused"), false);
});

test("older composite responses cannot restore authority after a newer status or a failed read", () => {
    const model = create(bootstrap), newer = status();
    newer.authorizationRevision = 5;
    model.receive(newer, access);
    assert.throws(() => model.receive(status(), access), /Source-aware collection/);
    assert.equal(model.view(access).current, false);
    model.receive(newer, access);
    model.withdraw();
    assert.throws(() => model.receive(status(), access), /Source-aware collection/);
    newer.github.status.revision = 3;
    model.receive(newer, access);
    const older = structuredClone(newer);
    older.github.status.revision--;
    assert.throws(() => model.receive(older, access), /Source-aware collection/);
    assert.equal(model.view(access).current, false);
});

test("lost or changed activated access withdraws actions until a fresh composite is admitted", () => {
    for (const change of [
        { collectionMode: undefined }, { collectionMode: "native" }, { mode: "unbound" },
        { runtimeId: "00000000-0000-4000-8000-000000000002" }, { readable: false },
        { state: { generation: 3, authorizationRevision: 5 } }, { state: { generation: 2, authorizationRevision: 5 } },
    ]) {
        const model = create(bootstrap);
        model.receive(status(), access);
        assert.equal(model.view({ ...access, ...change }).current, false);
        assert.equal(model.view(access).current, false, "A recovered access view alone cannot revive old composite authority.");
        model.receive(status(), access);
        assert.equal(model.view(access).current, true);
    }
});

test("missing, malformed and mixed-authority composites fail closed instead of using GitHub defaults", () => {
    const mutations = [
        value => undefined, value => null, value => ({}), value => ({ nativeControl: {} }),
        value => ({ ...value, extra: true }), value => ({ ...value, schemaVersion: 2 }),
        value => ({ ...value, microsoft: { status: {}, configurationOffer: {}, actions: [] } }),
        value => ({ ...value, global: { ...value.global, paused: false } }),
        value => ({ ...value, global: { state: "committed", revision: 0, paused: false, actions: [] } }),
        value => ({ ...value, global: { state: "committed", revision: 1, paused: true, actions: ["pause"] } }),
        value => ({ ...value, global: { ...value.global, actions: ["pause", "pause"] } }),
        value => ({ ...value, github: { ...value.github, actions: ["collect-now"] } }),
        value => ({ ...value, github: { ...value.github, status: {} } }),
        value => ({ ...value, github: { ...value.github, status: { ...value.github.status, sourceAware: {} } } }),
    ];
    for (const mutate of mutations) {
        const model = create(bootstrap);
        model.receive(status(), access);
        assert.throws(() => model.receive(mutate(status()), access), TypeError);
        assert.deepEqual(model.view(access).actions, { global: [], github: [] });
    }
});

test("global Pause and GitHub interval Pause do not remove explicitly advertised manual GitHub collection", () => {
    const model = create(bootstrap), input = status();
    input.global = { state: "committed", revision: 1, paused: true, actions: ["resume"] };
    input.github = { status: { ...input.github.status, state: "paused", configVersion: "a".repeat(64),
        config: { approved: true, enabled: false, windowDays: 7, pollSeconds: 5, appDbPath: "", sessionRoot: "" } },
    actions: ["configure", "set-interval", "collect-now"] };
    model.receive(input, access);
    assert.deepEqual(model.view(access).actions.github, input.github.actions);
    const serialized = Function(`return (${createSourceCollectionState.toString()})`)();
    const other = serialized({ bootstrap });
    other.receive(input, access);
    assert.deepEqual(other.view(access), model.view(access));
});

test("global commands require deliberate advertised intent and the current nullable original stamp", () => {
    const model = create(bootstrap);
    model.receive(status(), access);
    const command = { schemaVersion: 1, enabled: false, generation: 2, authorizationRevision: 4, expectedRevision: null };
    assert.doesNotThrow(() => model.authorize("/api/collection/global/enabled", command, access));
    for (const changed of [{ ...command, expectedRevision: 1 }, { ...command, enabled: 0 },
        { ...command, generation: 3 }, { ...command, authorizationRevision: 3 }, { ...command, paused: true }]) {
        assert.throws(() => model.authorize("/api/collection/global/enabled", changed, access), TypeError);
    }
    model.withdraw();
    assert.throws(() => model.authorize("/api/collection/global/enabled", command, access), TypeError);
});

test("a newly transport-verified runtime requires fresh status and has independent counters", () => {
    const model = create(bootstrap);
    model.receive(status(), access);
    const restarted = { ...access, runtimeId: "00000000-0000-4000-8000-000000000002",
        state: { generation: 0, authorizationRevision: 0 } };
    assert.equal(model.view(restarted).current, false);
    const input = status();
    input.generation = 0;
    input.authorizationRevision = 0;
    model.receive(input, restarted);
    assert.equal(model.view(restarted).current, true);
    assert.throws(() => model.receive(input, { ...restarted, collectionMode: undefined }), TypeError);
});

test("GitHub source commands keep configuration, interval and manual collection authorities separate", () => {
    const input = status();
    input.github = { status: { ...input.github.status, state: "paused", configVersion: "a".repeat(64),
        config: { approved: true, enabled: false, windowDays: 7, pollSeconds: 5, appDbPath: "", sessionRoot: "" } },
    actions: ["configure", "set-interval", "collect-now"] };
    const model = create(bootstrap);
    model.receive(input, access);
    const githubBasis = { generation: 2, configVersion: "a".repeat(64) };
    const valid = [
        ["/api/collection/configure", { ...input.github.status.config, expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/configure", { ...input.github.status.config, usageRecords: true, expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/configure", { ...input.github.status.config, archivedChats: true, deletedChats: false, expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/enabled", { enabled: true, expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/now", {}],
        ["/api/collection/now", { expectedBasis: githubBasis }],
    ];
    for (const [route, body] of valid) assert.doesNotThrow(() => model.authorize(route, body, access), route);
    for (const [route, body] of [
        ["/api/collection/configure", { ...input.github.status.config, usageRecords: "yes", expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/configure", { ...input.github.status.config, archivedChats: "on", expectedConfigVersion: "a".repeat(64) }],
        ["/api/collection/configure", { schemaVersion: 2, intent: "save", surfaces: ["chat"], windowDays: 30 }],
        ["/api/collection/microsoft/configure", { schemaVersion: 2, intent: "save" }],
        ["/api/collection/microsoft/enabled", { enabled: false, expectedNativeRevision: 4 }],
        ["/api/collection/microsoft/now", { operationId: bootstrap.runtimeId }],
        ["/api/collection/now", { operationId: bootstrap.runtimeId }],
        ["/api/collection/now", { expectedBasis: { ...githubBasis, generation: 1 } }],
        ["/api/collection/now", { expectedBasis: { ...githubBasis, configVersion: "c".repeat(64) } }],
        ["/api/collection/enabled", { enabled: true, expectedNativeRevision: 4 }],
        ["/api/collection/enabled", { enabled: true, expectedConfigVersion: null }],
    ]) assert.throws(() => model.authorize(route, body, access), TypeError, route);
    input.github.actions = [];
    model.receive(input, access);
    assert.throws(() => model.authorize("/api/collection/now", {}, access), TypeError);
});
