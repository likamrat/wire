import test from "node:test";
import assert from "node:assert/strict";
import { retainEvent, createCollector } from "../../lib/collector.mjs";
import { extractScenarios, managedErrorServers, qualifiedRetrievalResults } from "../../lib/history.mjs";
import { loadBoardState, replaceEvidence, mergeEvidenceWithState } from "../../lib/store.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";
import { privateFixture } from "../support/helpers.mjs";
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { buildRequestActivity } from "../../lib/activity-analytics.mjs";
import { buildTrends } from "../../lib/trends.mjs";
import { projectReportResultObservation, reportObservationHasError } from "../../lib/report-result-facts.mjs";
import { buildSanitizedRecord } from "../../lib/export.mjs";
import { createCorpusSources } from "../../lib/search-corpus-sources.mjs";
import { indexSearchText, rankTextSearch } from "../../lib/search-text.mjs";

const failedResult = () => ({
    statusCode: 500, data: null,
    error: { error: { code: "InternalServerError", message: "Error while processing response.",
        innerError: { "request-id": "PRIVATE_REQUEST_ID" } } },
});
const envelope = results => `MCP server 'workiq': ${JSON.stringify({ results, requestId: "PRIVATE_ENVELOPE_ID" })}`;
function events(message) {
    return [
        { id: "prompt", type: "user.message", timestamp: "2026-10-01T12:00:00.000Z", data: { content: "Invented request" } },
        { id: "start", type: "tool.execution_start", timestamp: "2026-10-01T12:00:01.000Z",
            data: { toolCallId: "invented-call", toolName: "workiq-fetch", arguments: { entityUrls: ["/chats/invented-a/messages", "/chats/invented-b/messages"] } } },
        { id: "complete", type: "tool.execution_complete", timestamp: "2026-10-01T12:00:02.219Z",
            data: { toolCallId: "invented-call", success: false, error: { code: "failure", message } } },
    ];
}

test("a completed call with a typed result or entry error stays in the error cohort without disclosing custom codes", async t => {
    for (const tool of ["fetch", "call_function"]) for (const level of ["result", "entry"]) {
        const source = events(), code = "InventedMissingField", message = "Supply a title for this item.";
        source[1].data.toolName = "workiq-" + tool;
        const error = { code, message };
        source[2].data = { toolCallId: "invented-call", success: true, result: {
            structuredContent: level === "entry" ? { results: [{ statusCode: 200 }, { error }] } : { error },
        } };
        const records = extract(source.map(event => retainEvent(event, { credentialExclusions: 0 })));
        const { context } = await privateFixture(t, records);
        const state = await loadBoardState(context), call = mergeEvidenceWithState(state)[0].toolCalls[0];
        assert.equal(call.toolSucceeded, true);
        const diagnostic = level === "entry" ? call.apiResults[1].errorDiagnostic : call.resultEvidence.diagnostic;
        assert.equal(diagnostic.message, message); assert.equal(diagnostic.code, code);
        const observation = projectReportResultObservation("test", { resultEvidence: call.resultEvidence, returnedEntries: call.apiResults });
        assert.doesNotMatch(JSON.stringify(observation), /InventedMissingField|Supply a title/);
        assert.equal(reportObservationHasError(observation), true);
        const trends = buildTrends(state, { expectedRevision: state.revision, from: "2026-10-01", to: "2026-10-01",
            timeContext: { timeZone: "UTC", locale: "en-US" }, filters: {} });
        const point = trends.days[0].values.problems[0];
        assert.equal(point.count, 1); assert.equal(point.failedCalls, 0); assert.equal(point.apiErrorCalls, 1);
        assert.deepEqual(point.rowIds, trends.members.map(m => m.id));
    }
});
const extract = rows => extractScenarios(rows, { sessionId: "invented-session" }, rows[0].timestamp, rows.at(-1).timestamp).scenarios;

test("opaque error diagnostics require a unique earlier mapped start and retain the same privacy exclusions", () => {
    const server = "cc-invented", [, start, end] = events(envelope([failedResult()]).replace("'workiq'", `'${server}'`));
    Object.assign(start.data, { toolName: server + "-fetch", mcpServerName: server, mcpToolName: "fetch", wireManagedWorkIq: true });
    const bound = new Set([start.id]), other = new Set(["different-start"]);
    for (const [incoming, prior, mapping] of [
        [[start, end], [], other], [[end, start], [], bound], [[end], [], bound],
        [[end], [start, { ...start, id: "another-start" }], bound],
        [[end], [start, { ...end, id: "another-completion" }], bound],
        [[end], [{ ...start, timestamp: "2030-01-01T00:00:00.000Z" }], bound],
        [[end], [{ ...start, data: { ...start.data, mcpConfigServerName: "cc-other" } }], bound],
    ]) {
        assert.deepEqual(retainEvent(end, {}, { managedErrorServers: managedErrorServers(incoming, prior, mapping) })
            .data.result.structuredContent.results, []);
    }
    const sensitive = { ...end, data: { ...end.data, error: { code: "failure", message: end.data.error.message.replace(
        "Error while processing response.", "This restricted item is unavailable.") } } };
    const qualified = managedErrorServers([sensitive], [start], bound);
    assert.equal(qualified.get(sensitive), server);
    const compact = retainEvent(sensitive, {}, { managedErrorServers: qualified });
    // The withheld error keeps only each entry's status and code; its text, request IDs and data stay out.
    assert.deepEqual(compact.data.result.structuredContent.results.map(result => [result.statusCode, result.error]), [[500, { code: "InternalServerError" }]]);
    assert.doesNotMatch(JSON.stringify(compact), /restricted item|PRIVATE_/);
    assert.equal(compact.data.wireFailureEvidence.diagnostic.status, "sensitive-excluded");
});

test("Work IQ ask error envelope retains its supplied reason and code instead of an unreadable-error fallback", () => {
    const message = "The invented source policy is unavailable.";
    const source = events("MCP server 'workiq': " + JSON.stringify({
        response: null, error: message, errorCode: "SourcePolicyUnavailable",
        conversationId: "PRIVATE_CONVERSATION", recoveryAction: "None", requestId: "PRIVATE_REQUEST",
    }));
    source[1].data.toolName = "workiq-ask";
    source[1].data.arguments = { question: "Read the invented planning conversation." };
    const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
    const call = extract(retained)[0].toolCalls[0];
    assert.equal(createRecordedResults().failureReason(call),
        "Recorded error: The invented source policy is unavailable. (SourcePolicyUnavailable)");
    assert.equal(call.failureEvidence.code, "SourcePolicyUnavailable");
    assert.equal(call.failureEvidence.diagnostic.message, message);
    assert.equal(call.failureEvidence.diagnostic.source, "workiq-error-json");
    assert.equal(call.resultEvidence.contentStatus, "explicit-null");
    assert.equal(call.resultEvidence.statusCode, null);
    assert.deepEqual(call.apiResults, []);
    assert.equal(call.toolSucceeded, false);
    assert.equal(call.observedGraphHttp, false);
    const direct = extract(source)[0].toolCalls[0];
    assert.deepEqual(direct.failureEvidence, call.failureEvidence);
    assert.deepEqual(direct.resultEvidence, call.resultEvidence);
    assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_|recoveryAction/);
});

test("ask errors use the same diagnostic projection in structured and text results without changing tool outcomes", () => {
    const value = { response: null, error: "The invented source policy is unavailable.", errorCode: "SourcePolicyUnavailable" };
    for (const result of [{ structuredContent: value }, { content: [{ type: "text", text: JSON.stringify(value) }] }]) {
        for (const success of [false, true]) {
            const source = events();
            source[2].data = { toolCallId: "invented-call", success, result: { ...result, isError: true } };
            const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
            const call = extract(retained)[0].toolCalls[0], direct = extract(source)[0].toolCalls[0];
            const diagnostic = success ? call.resultEvidence.diagnostic : call.failureEvidence.diagnostic;
            assert.equal(diagnostic.message, value.error);
            assert.equal(diagnostic.code, value.errorCode);
            assert.equal(diagnostic.source, "result-error");
            assert.equal(call.toolSucceeded, success);
            assert.equal(call.resultEvidence.applicationError, true);
            assert.equal(call.resultEvidence.contentStatus, "explicit-null");
            assert.equal(call.resultEvidence.statusCode, null);
            assert.deepEqual(call.apiResults, []);
            assert.deepEqual(direct.failureEvidence, call.failureEvidence);
            assert.deepEqual(direct.resultEvidence, call.resultEvidence);
            if (success) assert.equal(call.failureEvidence, undefined);
        }
    }
});

test("blob error envelopes retain their nested diagnostic and status without base64 payloads", () => {
    const source = events("MCP server 'workiq': " + JSON.stringify({
        statusCode: 403, sizeBytes: 0, base64Content: "", error: { error: { code: "accessDenied", message: "Access denied" } },
        requestId: "PRIVATE_REQUEST",
    }));
    source[1].data.toolName = "workiq-fetch_blob";
    source[1].data.arguments = { path: "/me/drive/items/invented/content" };
    const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
    const call = extract(retained)[0].toolCalls[0];
    assert.equal(call.failureEvidence.diagnostic.message, "Access denied");
    assert.equal(call.failureEvidence.diagnostic.code, "accessDenied");
    assert.equal(call.failureEvidence.diagnostic.statusCode, 403);
    assert.equal(call.resultEvidence.statusCode, 403);
    assert.deepEqual(call.apiResults, []);
    assert.doesNotMatch(JSON.stringify(retained), /base64Content|sizeBytes|PRIVATE_/);
});

test("singleton structured and text Graph errors keep nested reasons and independent root statuses", () => {
    const value = { statusCode: 412, data: null, error: { error: { code: "PreconditionFailed", message: "The supplied version is stale." } } };
    for (const result of [{ structuredContent: value }, { content: [{ type: "text", text: JSON.stringify(value) }] }]) {
        const source = events();
        source[2].data = { toolCallId: "invented-call", success: false, result };
        const call = extract(source.map(event => retainEvent(event, { credentialExclusions: 0 })))[0].toolCalls[0];
        assert.equal(call.failureEvidence.diagnostic.message, "The supplied version is stale.");
        assert.equal(call.failureEvidence.diagnostic.code, "PreconditionFailed");
        assert.equal(call.resultEvidence.statusCode, 412);
        const reading = createRecordedResults({ screen: true }).callReasonItems(call, "failure").map(item => item.text).join("\n");
        assert.match(reading, /supplied version is stale/);
        assert.match(reading, /412/);
        assert.deepEqual(call.apiResults, []);
    }
});

test("a failed invocation does not hide a separate singleton result diagnostic", () => {
    const source = events("The invocation ended with a transport error.");
    source[2].data.result = { structuredContent: { statusCode: 409,
        error: { code: "Conflict", message: "The result reports a version conflict." } } };
    const call = extract(source.map(event => retainEvent(event, { credentialExclusions: 0 })))[0].toolCalls[0];
    assert.equal(call.failureEvidence.diagnostic.message, "The invocation ended with a transport error.");
    assert.equal(call.resultEvidence.diagnostic?.message, "The result reports a version conflict.");
    const reading = createRecordedResults({ screen: true }).callReasonItems(call, "failure").map(item => item.text).join("\n");
    assert.match(reading, /invocation ended/);
    assert.match(reading, /result reports a version conflict/);
    assert.match(reading, /409/);
});

test("empty retrieval error envelopes distinguish an explicit stop from an absent cause", () => {
    const source = events("MCP server 'workiq': " + JSON.stringify({
        "application/vnd.ms-workiq.retrieval": { markdown: "", retrievalHits: [], resultCount: 0, stoppedReason: "error" },
        requestId: "PRIVATE_REQUEST",
    }));
    source[1].data.toolName = "workiq-retrieve";
    const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
    const call = extract(retained)[0].toolCalls[0];
    assert.equal(createRecordedResults().failureReason(call),
        "Retrieval stopped with an error. The source did not supply a reason.");
    assert.equal(call.failureEvidence.diagnostic.status, "not-supplied");
    assert.equal(call.resultEvidence.contentStatus, "recorded-empty");
    assert.equal(call.resultEvidence.resultCount, null, "A retrieval-hit count is not an API-entry count.");
    assert.deepEqual(call.apiResults, []);
    assert.doesNotMatch(JSON.stringify(retained), /retrievalHits|PRIVATE_|markdown/);
});

test("retrieval failure decoding stays inside the empty error envelope and the diagnostic text limit", () => {
    const empty = { results: [], resultCount: 0, stoppedReason: "error", errorCode: "InternalError", error: "PRIVATE_REASON" };
    for (const [patch, status, siblings] of [
        [{ stoppedReason: "complete" }, "unsupported-format"],
        [{ results: [{ message: "PRIVATE_HIT" }], resultCount: 1 }, "unsupported-format"],
        [{ recoveryAction: { hint: "PRIVATE_ACTION" } }, "unsupported-format"],
        [{ error: "x".repeat(8193) }, "size-excluded"],
        [{ error: "Bearer " + "a".repeat(40) }, "sensitive-excluded"],
        [{}, "sensitive-excluded", { statusCode: 503, details: [{ message: "Bearer " + "a".repeat(40) }] }],
        [{ error: "The search could not finish." }, "recorded", { statusCode: 503 }],
    ]) {
        const source = events("MCP server 'workiq': " + JSON.stringify({
            "application/vnd.ms-workiq.retrieval": { ...empty, ...patch },
        }));
        source[1].data.toolName = "workiq-retrieve";
        Object.assign(source[2].data.error, siblings);
        const retained = source.map(e => retainEvent(e, {}));
        const call = extract(retained)[0].toolCalls[0];
        assert.equal(call.failureEvidence.diagnostic.status, status);
        assert.equal(call.failureEvidence.diagnostic.message, status === "recorded" ? patch.error : undefined);
        assert.equal(call.failureEvidence.diagnostic.statusCode, siblings?.statusCode);
        assert.deepEqual(call.apiResults, []);
        assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_|Bearer|x{100}/);
    }
});

test("a typed retrieval result keeps its own screened error without changing the invocation or counting hits as API entries", () => {
    const body = { results: [], resultCount: 0, stoppedReason: "error", errorCode: "IndexOffline",
        error: "The workshop index is offline. Contact owner@example.invalid." };
    const wrap = patch => ({ "application/vnd.ms-workiq.retrieval": { ...body, ...patch }, sessionId: "EXCLUDED_SESSION" });
    for (const [result, success, expected] of [
        [{ structuredContent: wrap({}), isError: true }, false, "redacted"],
        [{ content: [{ type: "text", text: JSON.stringify(wrap({})) }], isError: true }, true, "redacted"],
        [{ structuredContent: wrap({ error: "x".repeat(8193) }) }, false, "size-excluded"],
        [{ structuredContent: { ...wrap({}), requestId: "Bearer " + "a".repeat(40) } }, false, "sensitive-excluded"],
        [{ structuredContent: wrap({ results: [{ message: "EXCLUDED_HIT" }] }) }, false, null],
        [{ structuredContent: wrap({}) }, true, null],
    ]) {
        const source = events(); source[1].data.toolName = "workiq-retrieve";
        source[2].data = { toolCallId: "invented-call", success, result, ...(!success && { error: { code: "failure", message: "failure" } }) };
        const retrievalResults = qualifiedRetrievalResults(source);
        const retained = source.map(e => retainEvent(e, {}, { retrievalResults })), call = extract(retained)[0].toolCalls[0];
        const direct = extract(source)[0].toolCalls[0];
        assert.deepEqual(direct.resultEvidence, call.resultEvidence);
        assert.equal(call.resultEvidence.diagnostic?.status ?? null, expected);
        assert.equal(call.toolSucceeded, success);
        assert.equal(call.failureEvidence?.diagnostic?.message, success ? undefined : "failure");
        assert.deepEqual(call.apiResults, []);
        assert.equal(call.resultEvidence.statusCode, null);
        assert.equal(call.resultEvidence.resultCount, null);
        if (expected) assert.equal(call.resultEvidence.contentStatus, "recorded-empty");
        if (expected === "redacted") {
            assert.equal(call.resultEvidence.diagnostic.message, "The workshop index is offline. Contact [redacted].");
            assert.equal(call.resultEvidence.diagnostic.code, "IndexOffline");
        }
        assert.doesNotMatch(JSON.stringify(retained), /owner@example|EXCLUDED_|Bearer|x{100}/);
    }
    const [, start, end] = events();
    Object.assign(end.data, { result: { isError: true, structuredContent: wrap({}) } });
    const mapped = { ...start, data: { ...start.data, mcpToolName: "retrieve", toolName: "cc-invented-retrieve",
        mcpServerName: "cc-invented", wireManagedWorkIq: true } };
    for (const [incoming, prior, ids] of [[[end], [], []], [[end], [start], []], [[end], [mapped], []],
        [[end, mapped], [], [start.id]], [[end], [mapped, mapped], [start.id]]]) {
        const qualified = qualifiedRetrievalResults(incoming, prior, new Set(ids));
        assert.doesNotMatch(JSON.stringify(retainEvent(end, {}, { retrievalResults: qualified })), /workshop index/);
    }
});

test("ask envelope qualification never mines response bodies or relaxes diagnostic privacy and bounds", () => {
    const value = { response: null, error: "Invented policy unavailable.", errorCode: "SourcePolicyUnavailable" };
    const retainedCall = value => {
        const source = events("MCP server 'workiq': " + JSON.stringify(value));
        const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
        return { retained, call: extract(retained)[0].toolCalls[0] };
    };
    for (const invalid of [
        { ...value, response: "PRIVATE_BODY" },
        { ...value, conversationId: {} }, { ...value, recoveryAction: [] },
        { ...value, requestId: 123 }, { ...value, errorCode: {} },
    ]) {
        const { retained, call } = retainedCall(invalid);
        assert.equal(call.failureEvidence.diagnostic.status, "unsupported-format");
        assert.equal(call.failureEvidence.diagnostic.message, undefined);
        assert.deepEqual(call.apiResults, []);
        assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_BODY/);
    }
    for (const [error, status] of [
        ["x".repeat(8192), "recorded"],
        ["x".repeat(8193), "size-excluded"],
        ["\u65e5".repeat(2731), "size-excluded"],
        ["Bearer " + "a".repeat(40), "sensitive-excluded"],
        ["Confidential invented error", "sensitive-excluded"],
        ['Returned payload: {"body":"PRIVATE_BODY"}', "unsupported-format"],
    ]) {
        const { retained, call } = retainedCall({ ...value, error });
        assert.equal(call.failureEvidence.diagnostic.status, status);
        if (status !== "recorded") assert.equal(call.failureEvidence.diagnostic.message, undefined);
        assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_BODY|Bearer|Confidential/);
    }
    const redacted = retainedCall({ ...value, error: "Contact person@example.invalid about the invented policy." }).call;
    assert.equal(redacted.failureEvidence.diagnostic.message, "Contact [redacted] about the invented policy.");
    assert.equal(redacted.failureEvidence.diagnostic.status, "redacted");
    const unsafeCode = retainedCall({ ...value, errorCode: "call_PRIVATEIDENTIFIER1234" });
    assert.equal(unsafeCode.call.failureEvidence.diagnostic.code, undefined);
    assert.doesNotMatch(JSON.stringify(unsafeCode.retained), /PRIVATEIDENTIFIER/);
    const legacy = events();
    delete legacy[2].data.error;
    legacy[2].data.wireFailureEvidence = {
        version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null,
        diagnostic: { version: 1, source: "completion-error", status: "unsupported-format", code: "failure" },
    };
    const before = JSON.stringify(legacy), call = extract(legacy)[0].toolCalls[0];
    assert.equal(createRecordedResults().failureReason(call), "WIRE could not extract a readable reason from the recorded error");
    assert.equal(JSON.stringify(legacy), before, "Reading old saved evidence does not recover discarded source text.");
});

test("additive fields beside a recognized Work IQ error are skipped unread and cannot discard its reason", () => {
    const retained = message => events(message).map(event => retainEvent(event, { credentialExclusions: 0 }));
    const read = value => {
        const rows = retained(`MCP server 'workiq': ${JSON.stringify(value)}`);
        assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_/);
        return extract(rows)[0].toolCalls[0];
    };
    const unread = { message: "PRIVATE_BODY", code: "PRIVATE_CODE" };
    for (const extra of [{ example: true }, { sessionId: unread }, { sessionId: "PRIVATE_SESSION", inspection: unread }]) {
        const call = read({ results: [failedResult()], ...extra });
        assert.deepEqual(call.apiResults.map(entry => [entry.statusCode, entry.errorDiagnostic.code]), [[500, "InternalServerError"]]);
    }
    const item = { code: "ItemNotFound", message: "The invented item was not found." };
    for (const value of [
        { error: item, statusCode: 404, sessionId: "PRIVATE_SESSION", processing: unread },
        { statusCode: 404, sizeBytes: 0, base64Content: "", error: item, sessionId: "PRIVATE_SESSION" },
        { error: { error: item }, note: "Invented note", sessionId: "PRIVATE_SESSION", warnings: [unread] },
    ]) {
        const { diagnostic } = read(value).failureEvidence;
        assert.deepEqual([diagnostic.status, diagnostic.code, diagnostic.message], ["recorded", item.code, item.message]);
        if (value.statusCode) assert.equal(diagnostic.statusCode, 404);
    }
    const ask = read({ response: null, error: "Invented policy unavailable.", errorCode: "SourcePolicyUnavailable", unexpected: unread });
    assert.equal(ask.failureEvidence.diagnostic.code, "SourcePolicyUnavailable");
    const unknownOnly = read({ sessionId: "PRIVATE_SESSION", inspection: unread });
    assert.equal(unknownOnly.failureEvidence.diagnostic.status, "unsupported-format");
    assert.equal(unknownOnly.failureEvidence.diagnostic.message, undefined);
    assert.deepEqual(unknownOnly.apiResults, []);
    const partial = retained(`MCP server 'workiq': {"sessionId":"PRIVATE_SESSION","results":[${JSON.stringify(failedResult())},{"statusCode":2`);
    assert.doesNotMatch(JSON.stringify(partial), /PRIVATE_/);
    assert.deepEqual(extract(partial)[0].toolCalls[0].apiResults.map(entry => entry.statusCode), [500]);
});

test("error envelopes require bounded, qualified Work IQ JSON and never mine prose or successful payloads", () => {
    const supported = envelope([failedResult()]);
    for (const message of [
        undefined, { text: supported }, "HTTP/1.1 500 InternalServerError",
        `Example: ${supported}`, supported + " trailing prose",
        supported.replace("'workiq'", "'another-service'"),
        `MCP server 'workiq': ${JSON.stringify({ results: "HTTP/1.1 500" })}`,
        `MCP server 'workiq': ${JSON.stringify({ results: [failedResult()], sessionId: "PRIVATE_SESSION", note: {} })}`,
    ]) {
        const retained = events(message).map(event => retainEvent(event, { credentialExclusions: 0 }));
        const call = extract(retained)[0].toolCalls[0];
        assert.deepEqual(call.apiResults, []);
        assert.equal(call.failureEvidence.messageSignal, null);
        assert.equal(call.failureEvidence.code, "failure");
        assert.doesNotMatch(JSON.stringify(retained), /PRIVATE_|Bearer/);
    }
    // A credential in a returned page withholds the error; each entry's status and code are still kept, nothing else.
    const screened = extract(events(envelope([{ ...failedResult(), data: "Bearer " + "a".repeat(40) }])).map(event => retainEvent(event, { credentialExclusions: 0 })))[0].toolCalls[0];
    assert.deepEqual(screened.apiResults.map(result => [result.statusCode, result.errorCode]), [[500, "InternalServerError"]]);
    assert.doesNotMatch(JSON.stringify(screened), /PRIVATE_|Bearer|processing response/);
    const successful = events(supported);
    successful[2].data.success = true;
    const success = extract(successful.map(event => retainEvent(event, { credentialExclusions: 0 })))[0].toolCalls[0];
    assert.deepEqual(success.apiResults, []);
    assert.equal(success.toolSucceeded, true);
    assert.equal(success.failureEvidence, undefined);
    const existing = events(supported);
    existing[2].data.result = { structuredContent: { results: [{ statusCode: 403, error: { code: "AccessDenied" } }] } };
    assert.deepEqual(extract(existing)[0].toolCalls[0].apiResults.map(result => result.statusCode), [403],
        "A separate result is authoritative; never duplicate or merge arrays by guessed position.");
    const mixed = events(envelope([failedResult(), { statusCode: 403, error: { error: { code: "AccessDenied", message: "PRIVATE_DIFFERENT_ERROR" } } }]));
    const mixedCall = extract(mixed)[0].toolCalls[0];
    assert.equal(mixedCall.failureEvidence.code, "failure", "Different errors must not collapse into one cause.");
    assert.equal(mixedCall.failureEvidence.messageSignal, null);
    assert.deepEqual(mixedCall.apiResults.map(result => result.errorCode), ["InternalServerError", "AccessDenied"]);
    const unrelated = events(envelope([{ statusCode: 200, data: { body: "Access denied" } }]));
    assert.equal(extract(unrelated)[0].toolCalls[0].failureEvidence.messageSignal, null);
    for (const extra of [{ messageSource: undefined }, { messageStatus: "unqualified" }, { messageStatus: "sensitive-excluded" }, { code: "failure" }]) {
        const call = extract(events(supported))[0].toolCalls[0];
        Object.assign(call.failureEvidence, extra);
        assert.doesNotMatch(createRecordedResults().failureReason(call), /could not process/);
    }
    const compacted = events();
    delete compacted[2].data.error;
    assert.equal(extract(compacted)[0].toolCalls[0].failureEvidence, undefined,
        "Old compacted completions cannot gain a cause or claim that the source omitted one.");
});

test("error-envelope byte, array and error-code limits remain exact", () => {
    const supported = envelope([failedResult()]);
    for (const [size, expected] of [[8192, "response-processing-error"], [8193, null]]) {
        const message = supported + " ".repeat(size - Buffer.byteLength(supported));
        const call = extract(events(message))[0].toolCalls[0];
        assert.equal(call.failureEvidence.messageSignal, expected);
        assert.equal(call.failureEvidence.messageStatus, size === 8192 ? "text-excluded" : "size-excluded");
    }
    const hundred = envelope(Array.from({ length: 101 }, () => ({ statusCode: 500 })));
    const bounded = extract(events(hundred))[0].toolCalls[0];
    assert.equal(bounded.apiResults.length, 100);
    assert.equal(bounded.resultEvidence.resultCount, 101);
    for (const code of ["ghp_" + "a".repeat(36), "call_PRIVATEIDENTIFIER1234", "https://example.invalid/private", "Error with prose"]) {
        const result = failedResult(); result.error.error.code = code;
        const retained = events(envelope([result])).map(event => retainEvent(event, { credentialExclusions: 0 }));
        const call = extract(retained)[0].toolCalls[0];
        assert.equal(call.failureEvidence.code, "failure");
        assert.equal(call.failureEvidence.messageSignal, null);
        assert.ok(call.apiResults.every(result => result.errorCode === null));
        assert.ok(!JSON.stringify(retained).includes(code));
    }
});

test("real collection checkpoints keep per-call returned errors for canonical results, local Search and new reports while replies stay off", async t => {
    const { root, context } = await privateFixture(t, []);
    const sourceId = "11111111-1111-4111-8111-111111111111", sourceRoot = path.join(root, "session-state");
    const dbPath = path.join(root, "data.db"), db = new DatabaseSync(dbPath);
    db.exec("PRAGMA user_version=156; CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT,session_type TEXT,archived_at TEXT,execution_location TEXT); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,session_id TEXT,project_id TEXT,name TEXT,archived_at TEXT,host_id TEXT,workspace_type TEXT);");
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(sourceId, "Invented source", "chat", null, "local");
    db.close();
    await mkdir(path.join(sourceRoot, sourceId), { recursive: true });
    const source = [
        { id: "session", type: "session.start", data: { sessionId: sourceId, version: 1 } },
        ...events(envelope([failedResult(), { statusCode: 200, data: { body: "PRIVATE_CHAT_BODY" } }])),
        { id: "second-start", type: "tool.execution_start", data: { toolCallId: "second-call", toolName: "workiq-fetch", arguments: { entityUrls: ["/chats/invented-c/messages"] } } },
        { id: "second-complete", type: "tool.execution_complete", data: { toolCallId: "second-call", success: false, error: { code: "failure", message: envelope([failedResult()]) } } },
        { id: "reply", type: "assistant.message", data: { content: "PRIVATE_ORIGINAL_REPLY" } },
    ].map((event, index) => ({ ...event, timestamp: new Date(Date.now() - 10000 + index * 1000).toISOString() }));
    const file = path.join(sourceRoot, sourceId, "events.jsonl"), original = source.map(event => JSON.stringify(event) + "\n").join("");
    await writeFile(file, original);
    const collector = await createCollector(context, { timers: false });
    await collector.configure({ appDbPath: dbPath, sessionRoot: sourceRoot, approved: true, enabled: false, windowDays: 30, pollSeconds: 5 });
    await collector.collectNow();
    const state = await loadBoardState(context), records = mergeEvidenceWithState(state);
    assert.equal(records.length, 1);
    assert.equal(state.personalEvaluation?.consent?.state ?? "off", "off");
    assert.equal(state.personalEvaluation?.captures?.length ?? 0, 0);
    assert.equal(await readFile(file, "utf8"), original);
    const index = JSON.parse(await readFile(path.join(context.dataDir, "collector", "index.json"), "utf8"));
    const checkpoint = await readFile(path.join(context.dataDir, "collector", index.fingerprint, `${sourceId}.json`), "utf8");
    assert.doesNotMatch(checkpoint + JSON.stringify(state), /PRIVATE_/);
    assert.match(checkpoint, /Error while processing response/);
    assert.match(checkpoint, /InternalServerError/);
    const calls = records[0].toolCalls;
    assert.deepEqual(calls.map(call => [call.toolCallId, call.startEventId, call.completionEventId]),
        [["invented-call", "start", "complete"], ["second-call", "second-start", "second-complete"]]);
    const activity = buildRequestActivity(records);
    assert.deepEqual(activity.tool.map(row => row.outcome), ["failure", "failure"]);
    assert.deepEqual(activity["reported-api"].map(row => [row.status, row.outcome]), [[500, "failure"], [200, "success"], [500, "failure"]]);
    assert.deepEqual(activity["reported-api"].map(row => row.parentCallId), [activity.tool[0].id, activity.tool[0].id, activity.tool[1].id]);
    const frame = await createCorpusSources(context, { source: () => collector.assessmentSource(state) }).scan();
    const matches = await rankTextSearch(frame.entries.filter(entry => entry.coverage.layer === "tool").map(indexSearchText), "InternalServerError", ["action"], new AbortController().signal);
    assert.equal(matches.length, 2, "Both exact tool calls remain searchable by their recorded error code.");
    const report = buildSanitizedRecord(records[0], state.pseudonymKey);
    assert.deepEqual(report.toolCalls.map(call => call.apiResults.map(result => [result.statusCode, result.errorCode])),
        [[[500, "InternalServerError"], [200, null]], [[500, "InternalServerError"]]]);
    assert.ok(report.toolCalls.every(call => call.toolSucceeded === false && call.observedGraphHttp === false));
    assert.doesNotMatch(JSON.stringify([frame, report]), /PRIVATE_/);
    assert.doesNotMatch(JSON.stringify(report), /Error while processing response/);
    await collector.close();
});
test("Work IQ error-envelope results survive retention, storage and reader explanation without payloads", async t => {
    for (const results of [[failedResult(), { statusCode: 200, data: { body: "PRIVATE_CHAT_BODY" } }], [failedResult()]]) {
        const source = events(envelope(results));
        const retained = source.map(event => retainEvent(event, { credentialExclusions: 0 }));
        const records = extract(retained);
        const call = records[0].toolCalls[0];
        assert.deepEqual(call.apiResults.map(result => [result.index, result.statusCode, result.errorCode]),
            results.map((result, index) => [index, result.statusCode, index === 0 ? "InternalServerError" : null]));
        assert.equal(call.failureEvidence.code, "InternalServerError");
        assert.equal(call.failureEvidence.messageSignal, "response-processing-error");
        assert.equal(call.failureEvidence.messageSource, "workiq-error-json");
        assert.equal(call.toolCallId, "invented-call");
        assert.equal(call.completionEventId, "complete");
        assert.equal(call.durationMs, 1219);
        assert.equal(call.toolSucceeded, false);
        assert.equal(call.observedGraphHttp, false);
        assert.ok(call.apiResults.every(result => result.evidenceLevel === "intermediary-reported"));
        assert.deepEqual(extract(source)[0].toolCalls[0].failureEvidence, call.failureEvidence);
        assert.deepEqual(extract(source)[0].toolCalls[0].apiResults, call.apiResults);
        assert.doesNotMatch(JSON.stringify([retained, records]), /PRIVATE_/);
        const { context } = await privateFixture(t, []);
        await replaceEvidence(context, () => ({ records }));
        const projected = mergeEvidenceWithState(await loadBoardState(context))[0].toolCalls[0];
        assert.deepEqual(projected.failureEvidence, call.failureEvidence);
        assert.deepEqual(projected.apiResults, call.apiResults);
        assert.equal(createRecordedResults().failureReason(projected),
            "Returned entry 1: Error while processing response. (InternalServerError; status 500)");
    }
});

test("a Work IQ error keeps its own request ID for support, and only a UUID", async () => {
    const { failureMetadata } = await import("../../lib/history.mjs");
    const server = "cc-invented", requestId = "85FAF28C-7CA7-46A2-9892-0AFEC750A5E7";
    const failed = id => ({ success: false, error: { code: "failure", message: `MCP server '${server}': ${JSON.stringify({
        "application/vnd.ms-workiq.retrieval": { results: [], resultCount: 0, stoppedReason: "error",
            error: "The retrieval request could not be completed. Contact support if the problem persists.", errorCode: "InternalError", recoveryAction: "None" },
        sessionId: "e42562aa-bc01-446b-80c0-e4ee02fc43a6", requestId: id })}` } });
    const evidence = failureMetadata(failed(requestId), server);
    assert.equal(evidence.diagnostic.code, "InternalError");
    assert.equal(evidence.diagnostic.requestId, requestId.toLowerCase());
    assert.equal(failureMetadata(failed("not a request id, maybe private text"), server).diagnostic.requestId, undefined);
    const results = createRecordedResults({ screen: true }), call = { tool: "workiq-retrieve", failureEvidence: evidence };
    assert.match(results.recordedFailure(call).summary, /Work IQ request ID for support: 85faf28c-7ca7-46a2-9892-0afec750a5e7\./);
    assert.match(results.failureGuide(call).step, /report it to Work IQ support with request ID 85faf28c/);
    assert.doesNotMatch(results.failureGuide({ ...call, failureEvidence: { ...evidence, diagnostic: { ...evidence.diagnostic, requestId: undefined } } }).step,
        /request ID/);
    // A fetch batch's request ID belongs to the call; each failing entry keeps it, a successful entry keeps nothing.
    const { completionResultMetadata } = await import("../../lib/history.mjs");
    const batch = { success: false, error: { code: "failure", message: `MCP server '${server}': ${JSON.stringify({ results: [
        { data: null, statusCode: 500, error: { error: { code: "InternalServerError", message: "Error while processing response.",
            innerError: { "request-id": "c377251c-d902-4e5f-b039-1c2626e68abb" } } } }, { data: null, statusCode: 200 }], requestId })}` } };
    const entries = completionResultMetadata(batch, server);
    assert.deepEqual(entries.map(entry => entry.errorDiagnostic?.requestId), [requestId.toLowerCase(), undefined]);
    const fetchCall = { tool: "workiq-fetch", failureEvidence: failureMetadata(batch, server), apiResults: entries };
    assert.match(results.recordedFailure(fetchCall).summary, /Work IQ request ID for support: 85faf28c-7ca7-46a2-9892-0afec750a5e7\./);
});

test("a failure says what the record can't show only when it changes the next step", () => {
    const results = createRecordedResults({ screen: true });
    const failed = (tool, message) => ({ tool, durationMs: 90308, failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure",
        messageStatus: "text-excluded", messageSignal: null, diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure", message } } });
    const read = results.failureGuide(failed("workiq-ask", "MCP server 'x': McpError: MCP error 1004: Work IQ took too long to respond"));
    assert.equal(read.kind, "timeout");
    assert.equal(read.meaning, "Work IQ stopped waiting for the service to answer after 90 seconds.");
    assert.equal(read.unknown, null, "a timed-out read has nothing more to say: asking again is the step");
    assert.equal(results.failureGuide(failed("workiq-update_entity", "MCP error 1004: Work IQ took too long to respond")).step,
        "Before asking again, check whether anything was already sent or changed. If you can’t tell, don’t repeat the request.");
    assert.match(results.failureGuide(failed("workiq-fetch", "Access denied")).unknown, /doesn’t say which permission/);
    for (const kind of ["sign-in", "unknown"]) assert.doesNotMatch(JSON.stringify(results.failureGuide(failed("workiq-fetch",
        kind === "sign-in" ? "Re-authentication required" : "Something unusual happened"))), /doesn’t show whether you’re signed in|can’t say more/);
});

test("a retained transport status identifies the delivery failure, not the responding component or a missing item", async () => {
    const { failureMetadata } = await import("../../lib/history.mjs");
    const message = "MCP request failed: Transport send error: Client error: HTTP 404 Not Found";
    const failureEvidence = failureMetadata({ success: false, error: { code: "failure", message: `MCP server 'workiq': ${message}` } }, "workiq");
    const retained = JSON.stringify({ tool: "workiq-fetch", failureEvidence });
    const results = createRecordedResults({ screen: true });
    for (const count of [1, 3]) {
        const call = JSON.parse(retained);
        const guide = results.failureGuide(call, count);
        assert.equal(guide.kind, "delivery");
        assert.equal(guide.status, 404);
        assert.ok(guide.reported.includes(message));
        assert.match(guide.meaning, /couldn.t deliver.*doesn.t identify.*responded.*why/i);
        assert.doesNotMatch(guide.meaning, /connector answered|item.*not found/i);
        assert.match(guide.step, /check.*connector.*before asking again, check/i);
        assert.equal(JSON.stringify(call), retained);
    }
    const item = results.failureGuide({ tool: "workiq-fetch", failureEvidence: { version: 1, code: "failure" },
        resultEvidence: { version: 1, source: "sdk-result", statusCode: 404 } });
    assert.equal(item.kind, "not-found");
    assert.match(item.meaning, /couldn.t find/i);
    assert.doesNotMatch(item.step, /connector/);
});

test("a 502 or 503 quoted in the error is a service the call couldn't reach, even when its text says connection timeout", () => {
    const results = createRecordedResults({ screen: true });
    const failed = message => ({ tool: "workiq-search_paths", durationMs: 11800, failureEvidence: { version: 1, reason: "error-code-recorded", code: "failure",
        messageStatus: "text-excluded", messageSignal: null, diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure", message } } });
    const gateway = results.failureGuide(failed("MCP server 'workiq': MCP request failed: Transport send error: Transport [x] error: unexpected server response: "
        + "HTTP 503 Service Unavailable: upstream connect error or disconnect/reset before headers. reset reason: connection timeout"));
    assert.deepEqual([gateway.kind, gateway.title], ["unavailable", "Service unavailable (HTTP 503)"]);
    assert.match(gateway.why, /^Copilot reported “MCP request failed: .*HTTP 503 Service Unavailable.*”\.? Work IQ’s service was unavailable \(HTTP 503\) when the call ran/);
    const downstream = { ...failed("Schema fetch failed with status 503."), tool: "workiq-get_schema" };
    downstream.failureEvidence.diagnostic = { version: 1, source: "workiq-error-json", status: "recorded", message: "Schema fetch failed with status 503." };
    const schema = results.failureGuide(downstream);
    assert.deepEqual([schema.kind, schema.title, schema.meaning], ["unavailable", "Service unavailable (HTTP 503)",
        "A service Work IQ relies on was unavailable (HTTP 503) when the call ran."]);
    assert.equal(results.failureGuide(failed("MCP error 1004: Work IQ took too long to respond")).kind, "timeout");
    assert.equal(results.failureGuide(failed("unexpected server response: HTTP 504 Gateway Timeout")).kind, "timeout");
});

test("Call details show Work IQ's request ID for any failure that kept one", () => {
    const results = createRecordedResults({ screen: true });
    const id = "bcf59f45-cdb9-4b6e-beaf-c683abd022da";
    assert.deepEqual(results.diagnosticDetails({ version: 1, source: "workiq-error-json", status: "recorded", message: "Not found", requestId: id })
        .find(([label]) => label === "Work IQ request ID"), ["Work IQ request ID", id]);
});

test("a newly collected failure keeps the call's request ID apart from each returned entry's, and never moves one to the other", () => {
    const CALL = "11111111-2222-4333-8444-555555555555", ENTRY = "66666666-7777-4888-8999-AAAAAAAAAAAA", lower = ENTRY.toLowerCase();
    const failure = (statusCode, extra = {}, error = {}) => ({ statusCode, ...extra, error: { error: { code: "accessDenied", message: "Access denied.", ...error } } });
    const read = (rows, options) => extractScenarios(rows, { sessionId: "invented-session" }, rows[0].timestamp, rows.at(-1).timestamp, options).scenarios[0].toolCalls[0].requestIds;
    const entries = (index, ...requestIds) => [{ index, requestIds }], denied = `"results":[${JSON.stringify(failure(403))}]`;
    for (const [body, expected] of [
        [{ requestId: CALL, results: [{ statusCode: 200, data: { requestId: ENTRY } }, failure(403, { requestId: ENTRY })] }, { call: [CALL], error: [], entries: entries(1, lower) }],
        [{ requestId: CALL, results: [failure(403)] }, { call: [CALL], error: [], entries: [] }],
        [{ requestId: CALL, results: [failure(403, { requestId: CALL })] }, { call: [CALL], error: [], entries: entries(0, CALL) }],
        [{ requestId: "PRIVATE_ID", results: [failure(403, { requestId: "PRIVATE_ID" })] }, { call: [null], error: [], entries: entries(0, null) }],
        // Different IDs in one place are all kept, including a repeated field that JSON.parse would drop.
        [{ results: [failure(403, { requestId: CALL }, { requestId: ENTRY })] }, { call: [], error: [], entries: entries(0, CALL, lower) }],
        [`{"requestId":"${CALL}","requestId":"${ENTRY}",${denied}}`, { call: [CALL, lower], error: [], entries: [] }],
        [`{"requestId":"${CALL}","requestId":"${CALL}",${denied}}`, { call: [CALL], error: [], entries: [] }],
        [{ requestId: CALL, error: { code: "accessDenied", message: "Access denied.", requestId: ENTRY } }, { call: [CALL], error: [lower], entries: [] }],
        // Only a real place counts: not a field whose name looks like one, an object standing in for a list, or a container JSON replaced.
        [{ statusCode: 403, error: { message: "Busy." }, "": { requestId: CALL } }, { call: [], error: [], entries: [] }],
        [{ results: [failure(503)], "results.0": { requestId: CALL }, "error.error": { requestId: CALL } }, { call: [], error: [], entries: [] }],
        [{ results: { 0: { requestId: CALL } }, error: { message: "Bad." } }, { call: [], error: [], entries: [] }],
        [`{"results":[{"statusCode":200,"requestId":"${CALL}"}],${denied}}`, { call: [], error: [], entries: [] }],
        [`{"error":{"message":"One.","requestId":"${CALL}"},"error":{"message":"Two.","requestId":"${ENTRY}","requestId":"${CALL}"}}`, { call: [], error: [lower, CALL], entries: [] }],
        [`{"results":[{"statusCode":403,"error":{"requestId":"${CALL}"},"error":{"message":"Two."}}]}`, { call: [], error: [], entries: [] }],
    ]) {
        const source = events(`MCP server 'workiq': ${typeof body === "string" ? body : JSON.stringify(body)}`);
        assert.deepEqual(read(source.map(event => retainEvent(event, { credentialExclusions: 0 })), { retainedEvents: true }), { version: 1, ...expected });
        assert.deepEqual(read(source), { version: 1, ...expected });
    }
    // A field name that looks like a path doesn't cost an unfinished error the entry it did finish.
    assert.equal(extract(events(`MCP server 'workiq': {${denied},"results.0":{"a":1,"a":2},"note":"cut`))[0].toolCalls[0].apiResults.length, 1);
    // An ID in returned content, or beside an error Work IQ didn't write, says nothing about whose it is.
    for (const data of [{ error: { code: "failure", message: "Connection closed." }, result: { structuredContent: { subject: "A held document", requestId: CALL } } },
        { result: { isError: true, content: JSON.stringify({ subject: "A held document", requestId: CALL }) } }, { error: { code: "failure", message: "Socket closed.", requestId: CALL } }]) {
        const rows = events(); rows[2].data = { toolCallId: "invented-call", success: false, ...data };
        assert.equal(read(rows), undefined);
    }
    const done = events(); done[2].data = { toolCallId: "invented-call", success: true, result: { structuredContent: { requestId: CALL, results: [{ statusCode: 200 }] } } };
    assert.equal(Object.hasOwn(extract(done)[0].toolCalls[0], "requestIds"), false, "A completed call keeps no new record");
});
