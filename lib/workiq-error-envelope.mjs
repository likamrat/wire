import { jsonParser } from "stream-json/parser.js";
import { none, isMany, getManyValues } from "stream-chain/core";
import { textFindings } from "./privacy.mjs";
import { errorDiagnostic } from "./failure-details.mjs";

export const WORKIQ_ERROR_INSPECTION_BYTES = 256000;
const rootKeys = new Set(["results", "note", "requestId", "statusCode", "data", "error"]);
const askKeys = new Set(["response", "conversationId", "error", "errorCode", "recoveryAction", "requestId"]);
const blobKeys = new Set(["statusCode", "sizeBytes", "base64Content", "error", "requestId"]);
const retrievalType = "application/vnd.ms-workiq.retrieval";
const typedKeys = new Set([...rootKeys, ...askKeys, ...blobKeys, retrievalType]);
const evidenceKeys = ["results", "error", "errorCode", "statusCode", retrievalType];
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const entry = value => object(value) && (Number.isInteger(value.statusCode) && value.statusCode >= 100 && value.statusCode <= 599
    || object(value.error) || typeof value.error === "string");
const syntaxError = error => error instanceof Error && /^Parser (?:cannot parse input|has expected)/.test(error.message);

export function workIqAskError(value) {
    if (!object(value) || value.response !== null || typeof value.error !== "string"
        || typeof value.errorCode !== "string" || Object.keys(value).some(key => !askKeys.has(key))
        || ["conversationId", "recoveryAction", "requestId"].some(key => value[key] != null && typeof value[key] !== "string")) return null;
    return { code: value.errorCode, message: value.error };
}

function workIqBlobError(value) {
    return object(value) && Object.keys(value).every(key => blobKeys.has(key))
        && Number.isInteger(value.statusCode) && value.statusCode >= 400 && value.statusCode <= 599
        && value.sizeBytes === 0 && value.base64Content === ""
        && (value.error == null || typeof value.error === "string" || object(value.error))
        && (value.requestId == null || typeof value.requestId === "string");
}

export function workIqEmptyRetrievalError(value) {
    const retrieval = value?.[retrievalType];
    return object(value) && Object.keys(value).every(key => [retrievalType, "requestId"].includes(key))
        && (value.requestId == null || typeof value.requestId === "string")
        && object(retrieval) && Object.keys(retrieval).every(key => ["markdown", "retrievalHits", "resultCount", "stoppedReason"].includes(key))
        && retrieval.markdown === "" && Array.isArray(retrieval.retrievalHits) && retrieval.retrievalHits.length === 0
        && retrieval.resultCount === 0 && retrieval.stoppedReason === "error";
}

function retrievalFailure(value) {
    const result = value?.[retrievalType];
    if (!object(value) || Object.keys(value).some(key => ![retrievalType, "sessionId", "requestId"].includes(key))
        || ["sessionId", "requestId"].some(key => value[key] != null && typeof value[key] !== "string")
        || !object(result) || Object.keys(result).some(key =>
            !["results", "resultCount", "stoppedReason", "error", "errorCode", "recoveryAction"].includes(key))
        || result.stoppedReason !== "error" || result.resultCount !== 0 || !Array.isArray(result.results) || result.results.length
        || typeof result.error !== "string" || typeof result.errorCode !== "string"
        || result.recoveryAction != null && typeof result.recoveryAction !== "string") return null;
    return { message: result.error, code: result.errorCode };
}

export function retrievalResultDiagnostic(value) {
    const error = retrievalFailure(value);
    if (!error) return null;
    const excluded = status => ({ version: 1, source: "result-error", status });
    const strings = [value.sessionId, value.requestId, value[retrievalType].recoveryAction, error.code, error.message];
    if (strings.some(s => s && Buffer.byteLength(s) > WORKIQ_ERROR_INSPECTION_BYTES)) return excluded("size-excluded");
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > WORKIQ_ERROR_INSPECTION_BYTES) return excluded("size-excluded");
    if (textFindings(text).some(f => f.mandatory || f.category === "sensitivity_markings")) return excluded("sensitive-excluded");
    const requestId = workIqRequestId(value.requestId);
    return errorDiagnostic(requestId ? { ...error, requestId } : error, "result-error");
}

// Where a value sits in a Work IQ error, from its real steps: a number is a place in a list, a string is a field name.
// A field whose name merely looks like a path is never one.
function evidencePlace(path) {
    const entry = path[0] === "results" && typeof path[1] === "number" ? path[1] : null, rest = entry === null ? path : path.slice(2);
    const errors = rest.findIndex(step => step !== "error"), depth = errors < 0 ? rest.length : errors, inner = rest.slice(depth);
    return depth > 2 || inner.length && !(depth && inner.length === 2 && inner[0] === "details" && typeof inner[1] === "number") ? null
        : { entry, error: depth > 0, detail: inner.length > 0 };
}

// Only a syntactically complete prefix of a recognized results array is evidence.
// Never repair the suffix, finish an entry, or search prose for an embedded error.
function completedPrefix(json) {
    const parse = jsonParser({ packValues: true, streamValues: false });
    const stack = [], results = [], keys = new Set();
    let rootComplete = false, roots = 0, tokens = 0, invalid = false, stopped = false, endedEntries = false;
    function slot() {
        const parent = stack.at(-1);
        const key = parent?.array ? parent.index++ : parent?.key;
        return { parent, key, path: parent ? [...parent.path, key] : [] };
    }
    function attach(place, value) {
        if (place.parent?.path.length === 0 && ["note", "requestId"].includes(place.key)
            && value != null && typeof value !== "string") invalid = true;
        if (place.parent) place.parent.value[place.key] = value;
    }
    function consume(token) {
        if (++tokens > 100000) { invalid = true; return; }
        if (token.name === "keyValue") {
            const frame = stack.at(-1);
            frame.key = token.value;
            const place = evidencePlace(frame.path), evidenceObject = place && (place.entry !== null || !frame.path.length);
            if (evidenceObject && frame.keys.has(token.value)) invalid = true;
            if (evidenceObject) frame.keys.add(token.value);
            if (stack.length === 1) {
                // Unrecognized root fields are skipped, never read; a repeated field is ambiguous.
                if (keys.has(token.value)) invalid = true;
                keys.add(token.value);
            }
        } else if (token.name === "startObject" || token.name === "startArray") {
            const place = slot(), array = token.name === "startArray";
            if (!stack.length && (++roots !== 1 || array)) invalid = true;
            if (stack.length >= 64 || place.path.length === 1 && place.key === "results" && !array) invalid = true;
            stack.push({ ...place, slot: place, array, key: null, keys: new Set(), index: 0, value: array ? [] : Object.create(null) });
        } else if (token.name === "endObject" || token.name === "endArray") {
            const frame = stack.pop();
            if (frame.path.length === 2 && frame.path[0] === "results") {
                if (!entry(frame.value)) endedEntries = true;
                if (!endedEntries && results.length < 100) results.push(frame.value);
            }
            attach(frame.slot, frame.value);
            if (!stack.length) rootComplete = true;
        } else if (["stringValue", "numberValue", "nullValue", "trueValue", "falseValue"].includes(token.name)) {
            const place = slot();
            if (place.path.length === 2 && place.path[0] === "results") endedEntries = true;
            if (!place.parent || place.path.length === 1 && place.key === "results") invalid = true;
            attach(place, token.name === "numberValue" ? Number(token.value) : token.value);
        }
    }
    function feed(part) {
        let batch;
        try { batch = parse(part); } catch (error) {
            if (!syntaxError(error)) throw error;
            stopped = true; return;
        }
        if (batch !== none) for (const token of isMany(batch) ? getManyValues(batch) : [batch]) consume(token);
    }
    // One character per feed preserves every completed entry before the parser's throwing token.
    // Input bytes, token count and nesting are independently bounded.
    for (const character of json) {
        feed(character);
        if (stopped || invalid) break;
    }
    if (!stopped && !invalid) feed(none);
    return stopped && !invalid && !rootComplete && results.length ? { results } : null;
}

export function errorEnvelopeServer(message) {
    return typeof message === "string" ? /^\s*MCP server (['"])(workiq|cc-[A-Za-z0-9_-]{1,200})\1:\s*\{/.exec(message)?.[2] : undefined;
}

// Copilot's MCP client couldn't deliver the request: the server's endpoint answered with an HTTP client error before the
// tool ran. Only Copilot's own sentence and the status are kept; the endpoint's body is checked for shape, never kept.
export function mcpTransportHttpError(message) {
    if (typeof message !== "string" || Buffer.byteLength(message) > 4096) return null;
    const match = /^MCP server (['"])(?:workiq|cc-[A-Za-z0-9_-]{1,200})\1: (MCP request failed: Transport send error: Client error: HTTP (4\d\d) ([A-Z][A-Za-z ]{0,63}))(?:: (\{[^\r\n]*\}))?$/.exec(message);
    if (!match) return null;
    const statusCode = Number(match[3]);
    if (match[5] !== undefined) {
        let body;
        try { body = JSON.parse(match[5]); }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; return null; }
        if (!object(body) || Object.keys(body).some(key => !["message", "documentation_url", "status"].includes(key))
            || Object.values(body).some(value => typeof value !== "string")
            || body.status !== undefined && body.status !== match[3]) return null;
    }
    return { message: match[2], statusCode };
}

// Work IQ's own request ID, the reference its errors ask users to give support. Only a UUID is kept.
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const workIqRequestId = value => typeof value === "string" && REQUEST_ID.test(value) ? value.toLowerCase() : null;
// When the privacy screen withholds a Work IQ error, each returned entry's HTTP status and error code are still
// facts about the failure. Only a complete results envelope qualifies, and only a code that reads as a code
// (a word, no spaces, nothing the screen flags) is kept. Messages, data and identifiers stay out.
const SCREENED_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;
export function workIqScreenedResults(message, server = "workiq") {
    if (typeof message !== "string" || Buffer.byteLength(message) > WORKIQ_ERROR_INSPECTION_BYTES
        || errorEnvelopeServer(message) !== server
        || !textFindings(message).some(finding => finding.mandatory || finding.category === "sensitivity_markings")) return null;
    let value;
    try { value = JSON.parse(message.slice(message.indexOf("{")).trimEnd()); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; return null; }
    if (!object(value) || !Array.isArray(value.results) || Object.keys(value).some(key => !["results", "note", "requestId"].includes(key))) return null;
    return value.results.slice(0, 100).map(result => {
        const status = result?.statusCode, error = result?.error?.error ?? result?.error, code = object(error) ? error.code : null;
        return { statusCode: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
            error: typeof code === "string" && SCREENED_CODE.test(code) && !textFindings(code).length ? { code } : null };
    });
}
export function workIqErrorEnvelope(message, server = "workiq") {
    if (typeof message !== "string" || Buffer.byteLength(message) > WORKIQ_ERROR_INSPECTION_BYTES
        || textFindings(message).some(finding => finding.mandatory || finding.category === "sensitivity_markings")) return null;
    if (errorEnvelopeServer(message) !== server) return null;
    const json = message.slice(message.indexOf("{")).trimEnd();
    let value;
    try { value = JSON.parse(json); }
    catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        const prefix = completedPrefix(json);
        return prefix ? { value: prefix, partial: true } : null;
    }
    const requestId = workIqRequestId(value?.requestId);
    const withRequest = found => found && requestId ? { ...found, requestId } : found;
    const recognized = recognizedEnvelope(value);
    if (recognized || !object(value)) return withRequest(recognized);
    // Work IQ can add correlation or processing fields beside its error. Read only the typed fields
    // WIRE recognizes; the others are never read or retained, and can't discard the recognized error.
    const typed = Object.fromEntries(Object.entries(value).filter(([key]) => typedKeys.has(key)));
    return evidenceKeys.some(key => Object.hasOwn(typed, key)) ? withRequest(recognizedEnvelope(typed)) : null;
}

// Every request ID a recognized error holds, kept by what it was recorded on. JSON.parse keeps only the last of a
// repeated field, so a complete error is read token by token and each value is kept. null stands for one that isn't a UUID.
export function workIqEnvelopeRequestIds(message, server = "workiq") {
    const read = workIqErrorEnvelope(message, server);
    if (!read) return null;
    const scopes = { call: new Set(), error: new Set(), entries: new Map() }, stack = [];
    let found = [];
    // What an unfinished error still holds was already checked for repeated fields.
    const parse = jsonParser({ packValues: true, streamValues: false });
    const json = read.partial ? JSON.stringify(read.value) : message.slice(message.indexOf("{")).trimEnd();
    for (const batch of [parse(json), parse(none)]) for (const { name, value } of batch === none ? [] : isMany(batch) ? getManyValues(batch) : [batch]) {
        const parent = stack.at(-1);
        if (name === "keyValue") {
            const at = [...parent.path, value];
            // JSON keeps only the last of a repeated field, so IDs inside an earlier one aren't part of this error.
            if (parent.keys.has(value)) found = found.filter(({ path }) => !at.every((step, index) => step === path[index]));
            parent.keys.add(value); parent.key = value; continue;
        }
        if (name.startsWith("end")) { stack.pop(); continue; }
        const key = parent?.array ? parent.index++ : parent?.key;
        if (name.startsWith("start")) stack.push({ array: name === "startArray", index: 0, keys: new Set(), path: parent ? [...parent.path, key] : [] });
        else if (key === "requestId" && typeof value === "string") found.push({ path: parent.path, id: workIqRequestId(value) });
    }
    for (const { path, id } of found) {
        const at = evidencePlace(path);
        if (!at || at.detail || at.entry >= 100) continue;
        if (at.entry !== null && !scopes.entries.has(at.entry)) scopes.entries.set(at.entry, new Set());
        (at.entry !== null ? scopes.entries.get(at.entry) : at.error ? scopes.error : scopes.call).add(id);
    }
    return { call: [...scopes.call], error: [...scopes.error], entries: [...scopes.entries].map(([index, ids]) => ({ index, requestIds: [...ids] })) };
}

function recognizedEnvelope(value) {
    const retrieval = retrievalFailure(value);
    // Retrieval hits are body content, not returned API entries.
    if (retrieval) return { value: { data: [], error: retrieval }, partial: false, retrievalError: true };
    // The session ID is batch correlation, not part of any returned entry.
    if (typeof value?.sessionId === "string" && Array.isArray(value.results)
        && Object.keys(value).every(key => ["results", "sessionId", "requestId", "note"].includes(key))
        && [value.requestId, value.note].every(field => field == null || typeof field === "string")) {
        return { value: { results: value.results }, partial: false };
    }
    if (typeof value?.sessionId === "string" && (value.requestId == null || typeof value.requestId === "string")
        && Object.keys(value).every(key => ["error", "sessionId", "requestId"].includes(key))) {
        const error = value.error?.error ?? value.error;
        if (typeof error === "string" || object(error) && (typeof error.message === "string" || typeof error.code === "string"
            || Array.isArray(error.details))) return { value: { error }, partial: false };
    }
    return object(value) && (!Object.keys(value).some(key => !rootKeys.has(key))
        || workIqAskError(value) || workIqBlobError(value) || workIqEmptyRetrievalError(value))
        ? { value, partial: false } : null;
}
