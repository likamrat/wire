import { isUtf8 } from "node:buffer";
import { jsonParser } from "stream-json/parser.js";
import { none, isMany, getManyValues } from "stream-chain/core";
import { time } from "./time.mjs";
import { COPILOT_TELEMETRY_KEYS } from "../web/copilot-facts.mjs";

export const COMPLETION_PROJECTION_LIMITS = Object.freeze({
    inputBytes: 4 * 1024 ** 2,
    outputBytes: 16 * 1024,
    inputSliceBytes: 4096,
    decodedSliceChars: 4098,
    parserCarryChars: 16,
    joinedInputChars: 4114,
    valueChunkChars: 4104,
    batchTokens: 16448,
    tokens: 100000,
    depth: 64,
    keyChars: 64,
    scalarChars: 512,
    identityBytes: 512,
    timestampBytes: 128,
    modelBytes: 512,
    selectedNodes: 1024,
});

const rootIdentities = ["id", "agentId", "parentId"];
const dataIdentities = ["toolCallId", "parentToolCallId", "turnId"];
const rootKeys = new Set([...rootIdentities, "type", "timestamp", "data", "checkpoint", "ephemeral"]);
const completionKeys = [...dataIdentities, "success", "model", "result", "error", "interactionId", "rte", "toolTelemetry", "toolUsage"];
// Only the operation meter that retained tool-token receipts read; provider and quota details stay unread.
const toolUsageKeys = new Set(["requestId", "model", "inputTokens", "outputTokens", "totalTokens", "accounting"]);
const hookKeys = ["hookInvocationId", "hookType", "input"];
const imageKeys = ["mimeType", "data"];
const dataKeys = new Set([...completionKeys, ...hookKeys, ...imageKeys]);
const inputKeys = new Set(["sessionId", "timestamp", "cwd", "toolCallId", "serverName", "toolName",
    "arguments", "toolArgs", "toolCalls", "toolResult"]);
const ignored = new Set(["result", "error", "rte", "toolTelemetry"]);
const unsupported = Symbol("unsupported value");
const tooLarge = Symbol("field limit");
const identity = value => typeof value === "string" && /^[A-Za-z0-9_.:-]+$/.test(value)
    && Buffer.byteLength(value) <= COMPLETION_PROJECTION_LIMITS.identityBytes;
const selection = (kind, array = false) => ({ kind, array, values: new Map(), unsupported: false });
const plain = value => value && typeof value === "object" && !Array.isArray(value);

// JSON.parse has already validated this ordinary line. Its result alone cannot
// distinguish duplicate keys or a number rounded to the same JS value.
export function unambiguousOriginalFields(text, { maxChars = COMPLETION_PROJECTION_LIMITS.outputBytes, identityOnly = false } = {}) {
    const limit = COMPLETION_PROJECTION_LIMITS;
    if (text.length > Math.min(maxChars, limit.inputBytes)) return false;
    // A JSON line yields at most 1.5 parser tokens per character, so any line within the allowed length fits.
    const tokenLimit = Math.max(limit.tokens, 2 * Math.min(maxChars, limit.inputBytes));
    const parse = jsonParser({ packValues: false, streamValues: true, jsonStreaming: false });
    const stack = [], identityFields = new Set();
    let key = null, number = null, work = 0;
    function consume(result) {
        if (result === none) return true;
        if (!isMany(result)) return false;
        const tokens = getManyValues(result);
        if (tokens.length > limit.batchTokens || (work += tokens.length) > tokenLimit) return false;
        for (const token of tokens) {
            if (token.name === "startObject" || token.name === "startArray") {
                if (stack.length >= limit.depth) return false;
                stack.push(token.name === "startObject" ? new Set() : null);
            } else if (token.name === "endObject" || token.name === "endArray") stack.pop();
            else if (token.name === "startKey") key = !identityOnly || stack.length === 1 ? "" : null;
            else if (token.name === "stringChunk" && key !== null) {
                if (key.length + token.value.length > limit.scalarChars) return false;
                key += token.value;
            } else if (token.name === "endKey") {
                if (!identityOnly || key === "id" || key === "type") {
                    const keys = identityOnly ? identityFields : stack.at(-1);
                    if (!keys || keys.has(key)) return false;
                    keys.add(key);
                }
                key = null;
            } else if (!identityOnly && token.name === "startNumber") number = "";
            else if (!identityOnly && token.name === "numberChunk") {
                if (number.length + token.value.length > limit.scalarChars) return false;
                number += token.value;
            } else if (!identityOnly && token.name === "endNumber") {
                const n = Number(number);
                // Accept alternate spellings only when removing redundant decimal
                // zeros / a zero exponent gives exactly the parser's number.
                const normalized = number.replace(/[eE][+-]?0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
                if (!Number.isFinite(n) || number !== JSON.stringify(n) && normalized !== JSON.stringify(n)) return false;
                number = null;
            }
        }
        return true;
    }
    for (let i = 0; i < text.length; i += limit.inputSliceBytes) {
        if (!consume(parse(text.slice(i, i + limit.inputSliceBytes)))) return false;
    }
    return consume(parse(none)) && !stack.length && (!identityOnly || identityFields.size === 2);
}
const materialize = target => {
    if (!target || typeof target !== "object" || !(target.values instanceof Map)) return target;
    if (target.unsupported) return unsupported;
    const entries = [...target.values].map(([key, value]) => [key, materialize(value)]);
    if (entries.some(([, value]) => value === unsupported || value === tooLarge)) return unsupported;
    return target.array ? entries.map(([, value]) => value) : Object.fromEntries(entries);
};

// Selected scalars longer than this are already inadmissible. Validate every
// original string character, but do not ask the tokenizer to allocate its body.
function boundedStrings(maximum, work, lengths) {
    let quoted = false, characters = 0, escape = "", utf8 = 0, high = false;
    return text => {
        let output = "";
        const append = (raw, length = 1) => {
            if (lengths) {
                const cp = raw.length === 6 && raw.startsWith("\\u") ? Number.parseInt(raw.slice(2), 16)
                    : raw.startsWith("\\") ? 0 : raw.codePointAt(0);
                utf8 += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp > 0xffff ? 4 : cp >= 0xdc00 && cp <= 0xdfff && high ? 1 : 3;
                high = cp >= 0xd800 && cp <= 0xdbff;
            }
            if (characters < maximum) output += raw;
            else work.omittedStringChars += raw.length;
            characters += length;
        };
        for (const character of text) {
            work.stringScanChars += character.length;
            if (!quoted) {
                output += character;
                if (character === '"') { quoted = true; characters = 0; utf8 = 0; high = false; }
            } else if (escape) {
                escape += character;
                if (escape.length === 2 && character === "u") continue;
                if (escape[1] === "u") {
                    if (!/^[0-9a-f]$/i.test(character)) return { problem: "invalid-json" };
                    if (escape.length < 6) continue;
                } else if (!/^["\\/bfnrt]$/.test(character)) return { problem: "invalid-json" };
                append(escape);
                escape = "";
            } else if (character === "\\") escape = character;
            else if (character === '"') { output += character; quoted = false; lengths?.push(utf8); }
            else {
                if (character.codePointAt(0) < 32) return { problem: "invalid-json" };
                append(character, character.length);
            }
        }
        work.largestStringFilterSlice = Math.max(work.largestStringFilterSlice, output.length);
        work.stringCarryChars = Math.max(work.stringCarryChars, escape.length);
        return { text: output };
    };
}

// This validates one bounded JSONL entry. Returned metadata is still subject to the collector's privacy/deletion gates.
export function projectOversizedCompletion(bytes, { maxInputBytes, maxOutputBytes }) {
    return projectSourceEvent(bytes, { maxInputBytes, maxOutputBytes }, false).next().value;
}

export function projectOversizedSourceEvent(bytes, budgets) {
    return projectSourceEvent(bytes, budgets, true).next().value;
}

// Parser pages a large history entry may use: one 100,000-token page per 100,000 bytes, so a dense result is read to its
// end in proportion to its size. Ordinary JSON results use under half a token per byte. Memory stays bounded by one
// parser batch; time grows with the bytes the read already admitted.
export const projectionPages = bytes => Math.max(1, Math.ceil(bytes / COMPLETION_PROJECTION_LIMITS.tokens));

// An entry larger than one ordinary line, held in one bounded read: parse it to its end within projectionPages.
export function projectLargeSourceEvent(bytes, budgets, { copilotTelemetry = false } = {}) {
    const parser = projectSourceEvent(bytes, budgets, true, false, undefined, false, false, undefined, copilotTelemetry), pages = projectionPages(bytes.length);
    let page = parser.next();
    for (let n = 1; !page.done && page.value.reason === "token-limit" && n < pages; n++) page = parser.next();
    if (!page.done) parser.return();
    return page.value;
}

// Model-only checks receive no tool outcome. An ordinary collection read can
// also qualify a body-free completion, separately from its model-count proof.
export function projectCliMeteringEvent(bytes, budgets, suffix, { identifySubject = false, mode = "meter" } = {}) {
    const measure = mode === "collect" || mode === "correct";
    const parser = projectSourceEvent(bytes, budgets, true, false, suffix, identifySubject || measure, measure);
    let page = parser.next();
    const ordinary = mode !== "correct" && !suffix && page.done;
    if (ordinary && !measure) return page.value;
    for (let n = 1; !page.done && page.value.reason === "token-limit" && n < 8; n++) page = parser.next();
    const value = page.value, e = value.event ?? value.subject;
    const selected = measure && page.done && value.kind === "projected" && e?.type === "tool.execution_complete" && e.data.success === true
        && !e.agentId && !e.data.parentToolCallId && Number.isSafeInteger(value.returnedTextBytes);
    if (ordinary) {
        if (value.kind !== "projected" || e.type !== "tool.execution_complete") return value;
        const { interactionId, ...data } = e.data;
        return { ...value, event: { ...e, data }, ...(selected ? { cliEvent: e } : {}) };
    }
    if (selected) return { kind: "cli-completion", event: e, returnedTextBytes: value.returnedTextBytes };
    if (mode === "correct" && !suffix && page.done && e?.type !== "tool.execution_complete") return value;
    if (page.done && e?.type === "tool.execution_complete" && !e.agentId && !e.data.parentToolCallId) {
        return { kind: "metering-gap", type: e.type, work: value.work, ...(identifySubject ? { subject: {
            id: e.id, type: e.type, timestamp: e.timestamp, ...(e.parentId ? { parentId: e.parentId } : {}),
            data: { toolCallId: e.data.toolCallId, ...(e.data.turnId ? { turnId: e.data.turnId } : {}),
                ...(e.data.interactionId ? { interactionId: e.data.interactionId } : {}) },
        } } : {}) };
    }
    return { kind: "unavailable", reason: value.reason ?? "unverified-metering-type", work: value.work };
}

// Negative identity evidence for one *complete* ordinary review page entry.
// Never supply a prompt body, sender, or tool result from this projection.
export function projectReviewEnvelope(bytes, budgets) {
    return projectSourceEvent(bytes, budgets, false, true).next().value;
}

// No intermediate event is exposed. Ordinary collection stops at the first
// yield. Only a guarded exact read can budget another page of parser work.
export async function projectVerifiedSourceEvent(bytes, budgets, nextPage) {
    const parser = projectSourceEvent(bytes, budgets, true);
    let page = parser.next();
    while (!page.done && await nextPage()) page = parser.next();
    return page.value;
}

// A history entry longer than one read. The caller supplies it in bounded pieces; only
// the fields WIRE retains are selected, so memory stays bounded by one piece.
export async function projectStreamedSourceEvent(first, budgets, readNext, { maxTotalBytes, maxPages = 8, copilotTelemetry = false }) {
    if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 || typeof readNext !== "function") {
        throw new RangeError("A streamed projection requires a bounded total and a reader.");
    }
    const parser = projectSourceEvent(first, budgets, true, false, undefined, false, false, { maxTotalBytes }, copilotTelemetry);
    // maxPages can grow with the entry bytes parsed so far (projectionPages).
    const allowed = typeof maxPages === "function" ? maxPages : () => maxPages;
    let page = parser.next(), pages = 0, fed = first.length;
    while (!page.done) {
        if (page.value.kind === "need-input") { const piece = await readNext(); fed += piece?.length ?? 0; page = parser.next(piece); }
        else if (page.value.reason === "token-limit" && ++pages < allowed(fed)) page = parser.next();
        else { parser.return(); return page.value; }
    }
    return page.value;
}

function* projectSourceEvent(bytes, { maxInputBytes, maxOutputBytes }, sourceEvent, envelopeOnly = false, suffix, keepCliRun = false, measureResult = false, streamed, telemetry = false) {
    if (!Buffer.isBuffer(bytes)) throw new TypeError("Completion projection requires a Buffer.");
    for (const value of [maxInputBytes, maxOutputBytes]) {
        if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Completion projection requires positive byte budgets.");
    }
    const limit = COMPLETION_PROJECTION_LIMITS;
    const parts = suffix ? [bytes, suffix] : [bytes];
    const work = { inputBytes: bytes.length + (suffix?.length ?? 0), inputSlices: 0, largestInputSlice: 0, largestDecodedSlice: 0, generatedTokens: 0,
        consumedTokens: 0, generatedTokenUpperBound: 0, unobservedBatchTokenBound: 0,
        largestBatch: 0, largestValueChunk: 0, preflightDepth: 0,
        stringScanChars: 0, omittedStringChars: 0, largestStringFilterSlice: 0, stringCarryChars: 0,
        selectedNodes: 0, largestParserSlice: 0 };
    const unavailable = reason => ({ kind: "unavailable", reason, work });
    if (parts.some(p => !Buffer.isBuffer(p) || p.length > Math.min(maxInputBytes, limit.inputBytes))) return unavailable("input-limit");
    const last = parts.at(-1);
    if (streamed) {
        if (!bytes.length || work.inputBytes > streamed.maxTotalBytes) return unavailable("input-limit");
        if (bytes.indexOf(10) !== -1 && bytes.indexOf(10) !== bytes.length - 1) return unavailable("not-jsonl-entry");
    } else {
        if (!last.length || last.at(-1) !== 10) return unavailable("unfinished-entry");
        if (last.indexOf(10) !== last.length - 1 || suffix && bytes.includes(10)) return unavailable("not-jsonl-entry");
        if (!suffix && !isUtf8(bytes)) return unavailable("invalid-utf8");
    }

    // Check structural depth before the tokenizer can allocate a deep stack. This is only a budget scan, not a JSON validator.
    let quoted = false, escaped = false, depth = 0;
    const depthFits = part => {
        for (const byte of part) {
            if (quoted) {
                if (escaped) escaped = false;
                else if (byte === 92) escaped = true;
                else if (byte === 34) quoted = false;
            } else if (byte === 34) quoted = true;
            else if (byte === 123 || byte === 91) {
                depth++;
                work.preflightDepth = Math.max(work.preflightDepth, depth);
                if (depth > limit.depth) return false;
            } else if (byte === 125 || byte === 93) depth--;
        }
        return true;
    };
    if (!streamed && !parts.every(depthFits)) return unavailable("depth-limit");

    let root, roots = 0, stringKind, stringValue, stringSlot, numberValue, numberSlot, selectionLimit = false;
    const lengths = measureResult ? [] : null;
    const unknownFields = new Set();
    const stack = [];
    function slot() {
        const frame = stack.at(-1);
        if (!frame) return null;
        const key = frame.kind === "array" ? frame.index++ : frame.key;
        frame.key = null;
        const target = frame.target;
        if (!target) return null;
        if (envelopeOnly && target.kind === "root" && !["id", "type", "timestamp"].includes(key)) return null;
        const allowed = target.kind === "root" ? rootKeys : target.kind === "data" ? dataKeys
            : target.kind === "input" ? inputKeys : null;
        if (allowed && !allowed.has(key) || key === tooLarge || key === null) {
            target.unsupported = true;
            // Only the field's name, so a later check can say which field stopped it. Never its value.
            if (typeof key === "string" && /^[A-Za-z0-9_]{1,64}$/.test(key) && unknownFields.size < 8) {
                unknownFields.add(`${target.kind === "root" ? "" : target.kind === "input" ? "data.input." : "data."}${key}`);
            }
            return null;
        }
        if (target.kind === "data" && ignored.has(key) && !(measureResult && key === "result") && !(telemetry && key === "toolTelemetry")) return null;
        if (target.kind === "telemetry" && !Object.hasOwn(COPILOT_TELEMETRY_KEYS, key)) return null;
        if (target.kind === "telemetryGroup" && !target.allowed.has(key)) return null;
        if (target.kind === "resultSummary" && key !== "content") return null;
        if (target.kind === "toolUsage" && !toolUsageKeys.has(key)) return null;
        if (target.kind === "input" && ["cwd", "timestamp", "toolResult"].includes(key)) return null;
        if (target.values.has(key)) {
            if (measureResult && target.kind === "data" && key === "result") {
                target.values.set(key, unsupported);
                return null;
            }
            target.unsupported = true;
            return null;
        }
        if (++work.selectedNodes > limit.selectedNodes) { selectionLimit = true; return null; }
        target.values.set(key, unsupported);
        return { target, key };
    }
    function valueSlot() {
        if (!stack.length) roots++;
        return slot();
    }
    function consume(token) {
        switch (token.name) {
        case "startObject":
        case "startArray": {
            const place = valueSlot();
            const array = token.name === "startArray";
            let target = null;
            if (!stack.length && !array) root = target = selection("root");
            else if (!array && place?.target.kind === "root" && place.key === "data") {
                target = selection("data");
                place.target.values.set(place.key, target);
            } else if (!array && place?.target.kind === "data" && place.key === "input") {
                target = selection("input");
                place.target.values.set(place.key, target);
            } else if (!array && measureResult && place?.target.kind === "data" && place.key === "result") {
                target = selection("resultSummary");
                place.target.values.set(place.key, target);
            } else if (!array && place?.target.kind === "data" && place.key === "toolUsage") {
                target = selection("toolUsage");
                place.target.values.set(place.key, target);
            } else if (!array && telemetry && place?.target.kind === "data" && place.key === "toolTelemetry") {
                target = selection("telemetry");
                place.target.values.set(place.key, target);
            } else if (!array && place?.target.kind === "telemetry") {
                target = selection("telemetryGroup");
                target.allowed = new Set(COPILOT_TELEMETRY_KEYS[place.key]);
                place.target.values.set(place.key, target);
            } else if (place && (place.target.kind === "copy"
                || place.target.kind === "toolUsage" && place.key === "accounting"
                || place.target.kind === "input" && ["arguments", "toolArgs", "toolCalls"].includes(place.key)
                || place.target.kind === "data" && place.key === "toolTelemetry")) {
                target = selection("copy", array);
                place.target.values.set(place.key, target);
            }
            stack.push({ kind: array ? "array" : "object", target, key: null, index: 0 });
            break;
        }
        case "endObject":
        case "endArray":
            if (stack.pop()?.kind !== (token.name === "endObject" ? "object" : "array")) throw new Error("Unexpected JSON parser container sequence.");
            break;
        case "startKey":
            stringKind = "key";
            stringValue = stack.at(-1)?.target ? "" : null;
            break;
        case "startString":
            stringKind = "value";
            stringSlot = valueSlot();
            stringValue = stringSlot && !(stringSlot.target.kind === "root" && stringSlot.key === "data") ? "" : null;
            break;
        case "stringChunk":
            if (stringValue !== null && stringValue !== tooLarge) {
                const maximum = stringKind === "key" ? limit.keyChars : limit.scalarChars;
                stringValue = stringValue.length + token.value.length <= maximum ? stringValue + token.value : tooLarge;
            }
            break;
        case "endKey":
            lengths?.shift();
            if (stack.at(-1)?.kind !== "object") throw new Error("Unexpected JSON parser key sequence.");
            stack.at(-1).key = stringValue;
            stringKind = null; stringValue = null;
            break;
        case "endString": {
            const size = lengths?.shift();
            if (stringSlot?.target.kind === "resultSummary") stringSlot.target.values.set(stringSlot.key, { size });
            else if (stringSlot && stringValue !== null) stringSlot.target.values.set(stringSlot.key, stringValue);
            stringKind = null; stringValue = null; stringSlot = null;
            break;
        }
        case "startNumber":
            numberSlot = valueSlot();
            numberValue = "";
            break;
        case "numberChunk":
            if (numberSlot && numberValue !== tooLarge) numberValue = numberValue.length + token.value.length <= limit.scalarChars
                ? numberValue + token.value : tooLarge;
            break;
        case "endNumber":
            if (numberSlot && numberValue !== tooLarge && Number.isFinite(Number(numberValue))) {
                numberSlot.target.values.set(numberSlot.key, Number(numberValue));
            }
            numberSlot = null; numberValue = null;
            break;
        case "trueValue":
        case "falseValue":
        case "nullValue": {
            const place = valueSlot();
            if (place) place.target.values.set(place.key, token.value);
            break;
        }
        default:
            throw new Error("Unexpected JSON parser token.");
        }
    }

    const parse = jsonParser({ packValues: false, streamValues: true, jsonStreaming: false });
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const shortenStrings = boundedStrings(limit.scalarChars + 1, work, lengths);
    let pageStart = 0;
    function* feed(text) {
        let result;
        try { result = parse(text); }
        catch (error) {
            if (error instanceof Error && /^Parser (?:cannot parse input|has expected)/.test(error.message)) {
                // A throwing call can already have allocated a token prefix that the library does not return.
                work.unobservedBatchTokenBound = limit.batchTokens;
                work.generatedTokenUpperBound = work.generatedTokens + limit.batchTokens;
                return "invalid-json";
            }
            throw error;
        }
        if (result === none) return null;
        if (!isMany(result)) throw new Error("Unexpected JSON parser batch.");
        const tokens = getManyValues(result);
        work.generatedTokens += tokens.length;
        work.generatedTokenUpperBound = work.generatedTokens;
        work.largestBatch = Math.max(work.largestBatch, tokens.length);
        // One bounded batch is allocated before these checks; no next slice is fed on exhaustion.
        if (tokens.length > limit.batchTokens) return "batch-limit";
        if (work.generatedTokens - pageStart > limit.tokens) {
            yield unavailable("token-limit");
            // This already allocated, bounded batch has not been consumed.
            pageStart = work.generatedTokens - tokens.length;
        }
        for (const token of tokens) {
            if (token.name === "stringChunk" || token.name === "numberChunk") {
                if (typeof token.value !== "string") throw new Error("Unexpected JSON parser value chunk.");
                work.largestValueChunk = Math.max(work.largestValueChunk, token.value.length);
                if (token.value.length > limit.valueChunkChars) return "chunk-limit";
            }
            consume(token);
            work.consumedTokens++;
            if (selectionLimit) return "projection-limit";
        }
        return null;
    }
    function* feedFiltered(text) {
        for (let offset = 0; offset < text.length; offset += limit.decodedSliceChars) {
            const slice = text.slice(offset, offset + limit.decodedSliceChars);
            work.largestParserSlice = Math.max(work.largestParserSlice, slice.length);
            const problem = yield* feed(slice);
            if (problem) return problem;
        }
        return null;
    }
    let segment = parts[0], segmentIndex = 0;
    while (segment) {
        if (streamed && !depthFits(segment)) return unavailable("depth-limit");
        for (let offset = 0; offset < segment.length; offset += limit.inputSliceBytes) {
            const part = segment.subarray(offset, offset + limit.inputSliceBytes);
            work.inputSlices++;
            work.largestInputSlice = Math.max(work.largestInputSlice, part.length);
            let text;
            try { text = decoder.decode(part, { stream: true }); }
            catch (error) { if (error.code === "ERR_ENCODING_INVALID_ENCODED_DATA") return unavailable("invalid-utf8"); throw error; }
            work.largestDecodedSlice = Math.max(work.largestDecodedSlice, text.length);
            if (text.length > limit.decodedSliceChars) return unavailable("decoder-limit");
            const filtered = shortenStrings(text);
            if (filtered.problem) return unavailable(filtered.problem);
            const problem = yield* feedFiltered(filtered.text);
            if (problem) return unavailable(problem);
        }
        if (!streamed) { segment = parts[++segmentIndex]; continue; }
        if (segment.at(-1) === 10) break;
        segment = yield { kind: "need-input", work };
        if (!Buffer.isBuffer(segment) || !segment.length) return unavailable("unfinished-entry");
        work.inputBytes += segment.length;
        if (segment.length > limit.inputBytes || work.inputBytes > streamed.maxTotalBytes) return unavailable("input-limit");
        if (segment.indexOf(10) !== -1 && segment.indexOf(10) !== segment.length - 1) return unavailable("not-jsonl-entry");
    }
    const finalText = decoder.decode();
    const filtered = finalText ? shortenStrings(finalText) : { text: "" };
    if (filtered.problem) return unavailable(filtered.problem);
    const problem = filtered.text ? yield* feedFiltered(filtered.text) : null;
    if (problem) return unavailable(problem);
    const finalProblem = yield* feed(none);
    if (finalProblem) return unavailable(finalProblem);
    if (roots !== 1 || stack.length || stringKind || !root) return unavailable("unsupported-event");
    if (envelopeOnly) {
        const id = root.values.get("id"), type = root.values.get("type"), timestamp = root.values.get("timestamp");
        if (root.unsupported || !identity(id) || !identity(type) || typeof timestamp !== "string"
            || Buffer.byteLength(timestamp) > limit.timestampBytes || !Number.isFinite(Date.parse(timestamp))) return unavailable("unverified-envelope");
        return { kind: "review-envelope", event: { id, type, timestamp }, work };
    }
    const data = root.values.get("data");
    const rootType = root.values.get("type");
    // The entry's type and unrecognized field names say why a check couldn't use it, without any value.
    const typed = reason => ({ ...unavailable(reason), ...(identity(rootType) ? { type: rootType } : {}),
        ...(unknownFields.size ? { fields: [...unknownFields].sort() } : {}) });
    if (root.unsupported || data?.unsupported) return typed("unsupported-fields");
    // A checkpoint or ephemeral copy isn't the chat's own record of the event.
    if (["checkpoint", "ephemeral"].some(key => root.values.has(key) && root.values.get(key) !== false)) return typed("unsupported-event");
    const type = root.values.get("type"), hook = sourceEvent && type === "hook.start", image = sourceEvent && type === "session.binary_asset";
    if ((!hook && !image && type !== "tool.execution_complete") || data?.kind !== "data") return typed("unsupported-event");
    if ([...data.values.keys()].some(key => !(hook ? hookKeys : image ? imageKeys : completionKeys).includes(key))) return typed("unsupported-fields");
    for (const [target, keys, required] of [[root, rootIdentities, "id"],
        [data, hook ? ["hookInvocationId"] : image ? [] : [...dataIdentities, "interactionId"], hook ? "hookInvocationId" : image ? "data" : "toolCallId"]]) {
        if (!target.values.has(required)) return unavailable("invalid-identity");
        for (const key of keys) if (target.values.has(key) && !identity(target.values.get(key))) return unavailable("invalid-identity");
    }
    const timestamp = root.values.get("timestamp");
    if (typeof timestamp !== "string" || Buffer.byteLength(timestamp) > limit.timestampBytes) return unavailable("invalid-timestamp");
    try { time.instant(timestamp); } catch (error) {
        if (error instanceof RangeError) return unavailable("invalid-timestamp");
        throw error;
    }
    if (image) {
        const mime = data.values.get("mimeType"), body = data.values.get("data");
        if (root.values.has("agentId") || typeof mime !== "string" || !/^image\/[a-z0-9.+-]+$/i.test(mime)
            || !(body === tooLarge || typeof body === "string" && body.length)) return unavailable("unsupported-fields");
        return { kind: "metering-gap", type, subject: { id: root.values.get("id"), type, timestamp, data: {} }, work };
    }
    if (hook) {
        const input = materialize(data.values.get("input"));
        const hookType = data.values.get("hookType");
        if (!["preToolUse", "preMcpToolCall", "postToolUse"].includes(hookType) || !plain(input) || input === unsupported) {
            return typed("unsupported-hook");
        }
        const event = { id: root.values.get("id"), type, timestamp };
        for (const key of rootIdentities.slice(1)) if (root.values.has(key)) event[key] = root.values.get(key);
        event.data = { hookInvocationId: data.values.get("hookInvocationId"), hookType, input };
        if (Buffer.byteLength(JSON.stringify(event)) > Math.min(maxOutputBytes, limit.outputBytes)) return unavailable("projection-limit");
        return { kind: "projected", event, work };
    }
    const success = data.values.get("success");
    if (success !== true && success !== false) return unavailable("outcome-not-projected");
    const event = { id: root.values.get("id"), type: "tool.execution_complete", timestamp };
    for (const key of rootIdentities.slice(1)) if (root.values.has(key)) event[key] = root.values.get(key);
    event.data = { toolCallId: data.values.get("toolCallId"), success };
    if (keepCliRun && data.values.has("interactionId")) event.data.interactionId = data.values.get("interactionId");
    for (const key of dataIdentities.slice(1)) if (data.values.has(key)) event.data[key] = data.values.get(key);
    const model = data.values.get("model");
    if (typeof model === "string" && model.trim() && model.isWellFormed() && Buffer.byteLength(model) <= limit.modelBytes
        && !/[\u0000-\u001f\u007f]/.test(model)) event.data.model = model;
    // Keep the completed operation's own meter exactly; an unreadable meter is never dropped as absent.
    if (data.values.has("toolUsage")) {
        const toolUsage = materialize(data.values.get("toolUsage"));
        if (!plain(toolUsage) || toolUsage === unsupported) return unavailable("unsupported-fields");
        event.data.toolUsage = toolUsage;
    }
    // Copilot's telemetry, only when asked for and only its selected scalars. Asked for, a missing block is Copilot's
    // own absence (null); an unreadable block is marked (false), never dropped as absent.
    if (telemetry) {
        const value = data.values.has("toolTelemetry") ? materialize(data.values.get("toolTelemetry")) : null;
        event.data.toolTelemetry = value === null ? null : plain(value) && value !== unsupported ? value : false;
    }
    if (Buffer.byteLength(JSON.stringify(event)) > Math.min(maxOutputBytes, limit.outputBytes)) return unavailable("projection-limit");
    // The failed result isn't recoverable without its error evidence. Its verified type alone
    // tells the model-usage reader this line isn't a missing prompt, reply or model receipt.
    if (!success) return sourceEvent && !event.agentId && !event.data.parentToolCallId
        ? { kind: "metering-gap", type, subject: { id: event.id, type, timestamp, ...(event.parentId ? { parentId: event.parentId } : {}),
            data: { toolCallId: event.data.toolCallId, ...(event.data.turnId ? { turnId: event.data.turnId } : {}),
                ...(event.data.interactionId ? { interactionId: event.data.interactionId } : {}) } }, work }
        : unavailable("outcome-not-projected");
    const summary = measureResult && data.values.get("result");
    const size = summary?.kind === "resultSummary" && !summary.unsupported ? summary.values.get("content")?.size : undefined;
    return { kind: "projected", event, work, ...(Number.isSafeInteger(size) ? { returnedTextBytes: size } : {}) };
}
