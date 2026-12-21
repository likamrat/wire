import test from "node:test";
import assert from "node:assert/strict";
import { retainEvent } from "../../lib/collector.mjs";
import { extractScenarios, HOST_DELIVERED_FOLLOW_UP } from "../../lib/history.mjs";
import { createExportController } from "../../lib/export.mjs";
import { currentStatePayload } from "../../lib/server.mjs";
import { loadBoardState } from "../../lib/store.mjs";
import { buildTrends } from "../../lib/trends.mjs";
import { createReportScope } from "../../web/report-scope.mjs";
import { promptAuthorship } from "../../lib/prompt-authorship.mjs";
import { createRequestContext } from "../../web/request-context.mjs";
import { createTextAccess } from "../../web/text-access.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";

const textAccess = createTextAccess(undefined, undefined, promptAuthorship);

test("retained messages distinguish a delivery into the request from the next message, without rewriting history", async t => {
    const [, , start, end, next] = events();
    const interactionId = "00000000-0000-4000-8000-000000000021";
    const rows = [
        { id: "root", type: "user.message", timestamp: "2026-10-18T12:00:00Z",
            data: { content: "Find the agenda.", messageId: "m1", interactionId, delivery: "idle" } },
        { id: "steer", type: "user.message", timestamp: "2026-10-18T12:00:30Z",
            data: { content: "Just Monday.", messageId: "m2", interactionId, delivery: "steering" } },
        { id: "request", type: "assistant.message", timestamp: "2026-10-18T12:01:00Z",
            data: { originatingMessageId: "m2", interactionId, turnId: "turn", toolRequests: [{ toolCallId: "retrieve-call" }] } },
        { ...start, data: { ...start.data, turnId: "turn" } }, end, next,
    ].map(event => retainEvent(event, { credentialExclusions: 0 })).filter(Boolean);
    const [record] = extractScenarios(rows, { sessionId: "invented-chat" }, "2026-10-18", "2026-10-19").scenarios;
    const { context } = await privateFixture(t, [record]);
    const state = await loadBoardState(context);
    const { scenarios } = await currentStatePayload(context, state);
    const selected = createRequestContext().select(scenarios, record.scenarioId);
    assert.deepEqual(selected.messages.map(({ source }) => [source.sourceEventId, source.requestRelation]),
        [["root", undefined], ["steer", "same-request"], ["following-prompt", "next-message"]]);
    assert.match(scenarios[0].promptAssociation, /linked this tool call directly/);
    const bundle = await createExportController(context).preview("context-test", undefined,
        { formats: ["json", "html", "markdown"], recordedContext: true }, { kind: "all", revision: state.revision });
    assert.deepEqual(bundle.snapshot.recordedContext.entries.filter(entry => entry.text).map(entry => [entry.text, entry.kind]),
        [["Find the agenda.", "prompt"], ["Just Monday.", "follow-up"], [next.data.content, "prompt"]]);
    for (const file of ["product-report.json", "product-report.html", "product-report.md"]) {
        assert.ok(bundle.files[file].includes("Message in the same request"), file);
        assert.ok(bundle.files[file].includes("Next saved message (not a confirmed follow-up)"), file);
        if (file !== "product-report.json") assert.equal(bundle.files[file].split("Recorded follow-up / ").length - 1, 1);
    }
    assert.deepEqual(await loadBoardState(context), state);
});

test("older prompt copies do not turn missing or contradictory evidence into a request or a client", async t => {
    const legacy = fixture("legacy");
    const root = { ...legacy.userPrompt, sourceEventId: "root", sourceTimestamp: "2026-10-18T12:00:00Z" };
    const other = { ...root, sourceEventId: "other", sourceTimestamp: "2026-10-18T12:00:01Z", association: HOST_DELIVERED_FOLLOW_UP };
    legacy.userPrompt = root;
    legacy.followUpPrompts = [other, { ...other, sourceEventId: "unmarked", association: undefined },
        { ...other, sourceEventId: "earlier", sourceTimestamp: "2026-10-18T11:00:00Z" }, { ...other, sourceEventId: undefined }];
    legacy.toolCalls[0].promptLink = { version: 1, promptEventId: "root", requestEventId: "" };
    const disputed = fixture("disputed");
    disputed.userPrompt = root;
    disputed.toolCalls[0].promptLink = { version: 1, promptEventId: "root", requestEventId: "request" };
    disputed.toolCalls[0].delegation = { version: 1, conflict: true };
    const { context } = await privateFixture(t, [legacy, disputed,
        { ...fixture("win"), sourceOrigin: "cli-windows" }, { ...fixture("linux"), sourceOrigin: "cli-wsl" },
        { ...fixture("explicit"), sourceOrigin: "app", sourceHost: "copilot-app-chat" },
        { ...fixture("other"), sourceHost: "other" }, { ...fixture("unsupported"), sourceOrigin: "other" }]);
    const snapshot = await currentStatePayload(context);
    const byId = new Map(snapshot.scenarios.map(record => [record.scenarioId, record]));
    assert.deepEqual(byId.get("legacy").followUpPrompts.map(p => p.requestRelation), ["same-request", "unknown", "conflicting", "unknown"]);
    assert.deepEqual(Object.fromEntries(snapshot.scenarios.map(record => [record.scenarioId, record.chatOrigin])),
        { legacy: "app", disputed: "app", win: "cli-windows", linux: "cli-wsl", explicit: "app", other: null, unsupported: null });
    assert.ok(promptAuthorship.requestLink(byId.get("legacy")).next, "an empty request ID is not a link");
    assert.match(byId.get("disputed").promptAssociation, /disagree/);
    assert.doesNotMatch(byId.get("disputed").promptAssociation, /linked this tool call directly/);
});

test("unsupported chat history stays visible but never joins an app or CLI selection", async t => {
    const records = ["legacy", "unsupported", "cli-windows", "cli-wsl"].map((id, index) => {
        const record = fixture(id);
        record.sourceSessionId = `${id.startsWith("cli-") ? `${id}.` : ""}00000000-0000-4000-8000-00000000000${index}`;
        if (index) record.sourceOrigin = id;
        record.toolCalls[0].startedAt = `2026-03-0${index + 1}T10:00:00Z`;
        record.userPrompt = { ...record.userPrompt, text: `Invented ${id} chat`, sourceEventId: `prompt-${id}` };
        return record;
    });
    const { context } = await privateFixture(t, records);
    const state = await loadBoardState(context), controller = createExportController(context);
    for (const [origin, ids] of [[null, ["legacy", "unsupported", "cli-windows", "cli-wsl"]],
        ["app", ["legacy"]], ["cli-windows", ["cli-windows"]], ["cli-wsl", ["cli-wsl"]]]) {
        const filters = origin ? { origins: [origin] } : {};
        const snapshot = await currentStatePayload(context, state, { layer: "tool", groupBy: "endpoint", filters: { scope: "all", ...filters } });
        assert.deepEqual(snapshot.analytics.rows.map(row => row.scenarioId).sort(), ids.toSorted());
        if (!origin) assert.equal(snapshot.analytics.rows.find(row => row.scenarioId === "unsupported").sourceOrigin, null);
        const trends = buildTrends(state, { expectedRevision: state.revision, from: "2026-03-01", to: "2026-03-04",
            filters, timeContext: { timeZone: "UTC", locale: "en-US" } });
        assert.deepEqual(trends.days.map(day => day.calls), records.map(record => Number(ids.includes(record.scenarioId))));
        const scope = createReportScope().resolve(snapshot.exportCatalog, "all", [], [], undefined, filters.origins);
        assert.deepEqual(scope.requests.map(request => request.scenarioId).sort(), ids.toSorted());
        const preview = await controller.preview("scope", undefined, { formats: ["json", "html", "markdown"] }, scope.selection(state.revision));
        assert.equal(preview.records.length, ids.length);
        for (const file of ["product-report.json", "product-report.html", "product-report.md"]) {
            for (const record of records) assert.equal(preview.files[file].includes(record.userPrompt.text), ids.includes(record.scenarioId), file);
        }
    }
    assert.deepEqual(await loadBoardState(context), state);
});

function events(content = "") {
    return [
        { id: "prior-prompt", type: "user.message", timestamp: "2026-10-18T12:00:00Z",
            data: { content: "Invented neighboring request, not the continuation prompt.", source: "user" } },
        { id: "automatic-prompt", type: "user.message", timestamp: "2026-10-18T12:01:00Z",
            data: { content, isAutopilotContinuation: true } },
        { id: "retrieve-start", type: "tool.execution_start", timestamp: "2026-10-18T12:01:01Z",
            data: { toolName: "workiq-retrieve", toolCallId: "retrieve-call", arguments: { query: "Invented tool arguments, not a prompt." } } },
        { id: "retrieve-end", type: "tool.execution_complete", timestamp: "2026-10-18T12:01:02Z",
            data: { toolCallId: "retrieve-call", success: false } },
        { id: "following-prompt", type: "user.message", timestamp: "2026-10-18T12:02:00Z",
            data: { content: "Invented following request, also not the continuation prompt.", source: "user" } },
    ];
}

test("empty automatic message survives retained-event, snapshot and reader projection without substituted text", async t => {
    const counts = { credentialExclusions: 0 };
    const retained = events().map(event => retainEvent(event, counts)).filter(Boolean);
    const extracted = extractScenarios(retained, { sessionId: "synthetic-continuation" },
        "2026-10-18T00:00:00Z", "2026-10-19T00:00:00Z").scenarios;
    assert.equal(extracted.length, 1);
    const { context } = await privateFixture(t, extracted);
    const state = await loadBoardState(context);
    const snapshot = await currentStatePayload(context, state);
    const record = snapshot.scenarios[0];
    const selected = createRequestContext().select(snapshot.scenarios, record.scenarioId)
        .messages.find(message => message.relation === "selected" && message.kind === "prompt");
    assert.equal(counts.credentialExclusions, 0);
    for (const source of [extracted[0].userPrompt, record.userPrompt, selected.source]) {
        assert.equal(source.text, "");
        assert.equal(source.status, "full", "The legacy status describes the retained string, not whether it has words.");
        assert.equal(source.sourceEventId, "automatic-prompt");
        assert.deepEqual(source.authorship, { actor: "agent", basis: "autopilot" });
        assert.deepEqual(textAccess.describePrompt(source), { hasText: false, automatic: true,
            label: "Agent prompt (automatic continuation)", notice: "Work continued without a new message." });
    }
    assert.deepEqual(await loadBoardState(context), state, "Presentation must not rewrite retention or provenance.");
});

test("availability respects authorized text, partial retention and unavailable permission states", () => {
    const automatic = { status: "full", text: "", authorship: { actor: "agent", basis: "autopilot" } };
    assert.deepEqual(textAccess.describePrompt({ ...automatic, text: " \n " }),
        { hasText: false, automatic: true, label: "Agent prompt (automatic continuation)", notice: "Work continued without a new message." });
    for (const status of ["full", "partial", "truncated"]) {
        const source = { ...automatic, status, text: "Retained automatic instruction." };
        assert.deepEqual(textAccess.describePrompt(source), { hasText: true, automatic: true,
            label: "Agent prompt (automatic continuation)", notice: null });
        assert.equal(textAccess.excerpt(source), source.text);
    }
    for (const text of [null, "", "This text must not bypass unavailable status."]) {
        assert.deepEqual(textAccess.describePrompt({ ...automatic, text, status: "unavailable" }),
            { hasText: false, automatic: false, label: "Agent activity", notice: "Prompt text unavailable" });
        assert.equal(textAccess.excerpt({ ...automatic, text, status: "unavailable" }), "Prompt not available");
    }
    assert.deepEqual(textAccess.describePrompt({ text: "", status: "full", authorship: { actor: "unknown", basis: "conflicting-source" } }),
        { hasText: false, automatic: false, label: "Activity", notice: "No prompt text retained" });
});
