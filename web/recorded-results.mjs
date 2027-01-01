// Self-contained for the nonce-authorized browser shell.
export function createRecordedResults({ screen = false } = {}) {
    // A recorded duration in a sentence: tenths under 10 seconds so a quick call never reads as 0 seconds.
    const secondsValue = ms => ms < 50 ? "under 0.1"
        : (ms / 1000).toLocaleString(undefined, { maximumFractionDigits: ms < 9950 ? 1 : 0 });
    const secondsText = ms => { const value = secondsValue(ms); return `${value} ${value === "1" ? "second" : "seconds"}`; };
    const keys = ["success", "failure", "unknown", "partial", "other", "transport"];
    const icons = { success: screen ? "result-success" : "check", failure: "result-failure", unknown: "unobserved", partial: "result-partial", other: "result-other", transport: "result-transport" };
    function icon(key) {
        if (!Object.hasOwn(icons, key)) throw new TypeError("Result icons require a recorded outcome.");
        return icons[key];
    }
    const units = {
        tool: ["Work IQ tool call", "Work IQ tool calls"],
        "reported-api": ["tool-returned API result", "tool-returned API results"],
        "direct-request": ["recorded Graph request site", "recorded Graph request sites"],
        "recorded-http": ["Graph request site with visible status", "Graph request sites with visible status"],
        http: ["owned HTTP record", "owned HTTP records"],
        "code-reference": ["Graph code reference", "Graph code references"],
    };
    function labels(layer) {
        if (layer === "tool") return { success: screen ? "Tool completed" : "Worked", failure: "Tool failed", unknown: "No result recorded", partial: screen ? "Partial completion" : "Partly worked", other: "Other HTTP status", transport: "Connection failed" };
        return { success: "HTTP 2xx", failure: layer === "reported-api" ? "Error result" : "HTTP 4xx/5xx", unknown: layer === "code-reference" ? "Execution not observed" : "No status recorded", partial: "Partial result", other: "Other HTTP status", transport: "Connection failed" };
    }
    function selection(value) {
        if (value == null || value === "" || value === "all") return [];
        const values = [...new Set(Array.isArray(value) ? value : value.split(","))];
        return [...keys.filter(key => values.includes(key)), ...values.filter(key => !keys.includes(key)).sort()];
    }
    function filterValue(value) {
        const values = selection(value);
        if (values.some(key => !keys.includes(key))) return Array.isArray(value) ? value.join(",") : value;
        return values.length && values.length !== keys.length ? values.join(",") : undefined;
    }
    function summarize(rows) {
        if (!Array.isArray(rows)) return null;
        const unique = new Map();
        for (const row of rows) {
            if (!row || typeof row.id !== "string" || !keys.includes(row.outcome)) return null;
            if (unique.has(row.id) && unique.get(row.id).outcome !== row.outcome) return null;
            unique.set(row.id, row);
        }
        const counts = { count: unique.size, ...Object.fromEntries(keys.map(key => [key, 0])) };
        for (const row of unique.values()) counts[row.outcome]++;
        return counts;
    }
    function valid(summary) {
        return summary && Number.isSafeInteger(summary.count) && summary.count >= 0
            && keys.every(key => Number.isSafeInteger(summary[key]) && summary[key] >= 0)
            && keys.reduce((sum, key) => sum + summary[key], 0) === summary.count;
    }
    function entries(layer, summary) {
        if (!valid(summary)) return null;
        if (layer === "code-reference") return summary.count ? [{ key: "unknown", label: "Execution not observed", count: summary.count, icon: "unobserved" }] : [];
        const names = labels(layer);
        return keys.filter(key => summary[key] > 0).map(key => ({ key, label: names[key], count: summary[key], icon: icon(key) }));
    }
    // Tool execution only: returned API errors have a separate owner and destination.
    function countedExecution(key, n) {
        if (!["success", "failure"].includes(key) || !Number.isSafeInteger(n) || n < 1) return null;
        return { key, label: `${n.toLocaleString()} tool ${n === 1 ? "call" : "calls"} ${key === "success" ? "completed" : "failed"}`, icon: icon(key) };
    }
    function toolCardOutcome(summary) {
        if (!valid(summary) || !summary.count) return null;
        const key = ["failure", "transport", "partial", "unknown", "other", "success"].find(key => summary[key] > 0);
        const n = summary[key], calls = `${n.toLocaleString()} tool ${n === 1 ? "call" : "calls"}`;
        return countedExecution(key, n) ?? { key, label: key === "unknown" && n < summary.count
            ? `${calls} without a recorded result` : labels("tool")[key], icon: icon(key) };
    }
    function primaryFailureCause(call, contextual = false) {
        const evidence = call?.failureEvidence;
        if (evidence?.version !== 1) return null;
        if (evidence.diagnostic?.version === 1 && (evidence.diagnostic.message && !genericMessage(evidence.diagnostic)
            || evidence.diagnostic.details?.some(detail => detail.message || detail.code != null || detail.statusCode != null))) {
            return (contextual ? "" : "Recorded error: ") + callDiagnosticSummary(call, evidence.diagnostic);
        }
        // These signals were qualified at retention. Never re-read error prose or infer from HTTP status.
        if (evidence.messageStatus === "text-excluded") {
            if (evidence.messageSignal === "mcp-server-path-not-found" && evidence.messageSource === "workiq-error-json") return "Work IQ could not find the requested MCP server";
            if (evidence.messageSignal === "retrieval-stopped-error" && evidence.messageSource === "workiq-error-json") return "Retrieval stopped with an error. The source did not supply a reason.";
            if (evidence.messageSignal === "response-processing-error" && evidence.messageSource === "workiq-error-json"
                && evidence.code === "InternalServerError") return "Work IQ could not process the response (InternalServerError)";
            if (evidence.messageSignal === "workiq-sign-in-required") return "Sign-in was required";
            if (evidence.messageSignal === "access-denial") return "Access was denied";
            if (evidence.messageSignal === "request-timeout") return "Request timed out (MCP -32001)";
        }
        if (evidence.reason === "error-code-recorded" && evidence.code && evidence.code !== "failure") {
            return (contextual ? "" : "Recorded error: ") + diagnosticSummary({
                ...(evidence.diagnostic?.version === 1 ? evidence.diagnostic : {}), code: evidence.code,
            });
        }
        if (evidence.diagnostic?.version === 1 && evidence.diagnostic.code != null && evidence.diagnostic.code !== "failure") {
            return (contextual ? "" : "Recorded error: ") + diagnosticSummary(evidence.diagnostic);
        }
        if (evidence.diagnostic?.version === 1 && evidence.diagnostic.statusCode != null) {
            if (evidence.diagnostic.source === "workiq-error-json" && evidence.diagnostic.status === "recorded") {
                return reportedStatus(evidence.diagnostic.statusCode, "Work IQ") + ". No further error details are retained.";
            }
            return "Tool-reported status: " + evidence.diagnostic.statusCode;
        }
        if (evidence.diagnostic?.version === 1 && (evidence.diagnostic.message && !genericMessage(evidence.diagnostic)
            || evidence.diagnostic.details?.length)) return "Recorded error details";
        return null;
    }
    function recordedCallCause(call, contextual = false) {
        // A legacy summary derived from returned entries is not an independent invocation cause.
        const entrySummary = !call?.failureEvidence?.diagnostic && call?.failureEvidence?.messageSource === "workiq-error-json"
            && call.failureEvidence.messageSignal === "response-processing-error" && returnedErrorSummary(call);
        return entrySummary ? null : primaryFailureCause(call, contextual);
    }
    function distinctResultCause(call) {
        const diagnostic = call?.resultEvidence?.version === 1 ? call.resultEvidence.diagnostic : null;
        return diagnostic?.version === 1 && !genericMessage(diagnostic)
            && JSON.stringify(diagnostic) !== JSON.stringify(call?.failureEvidence?.diagnostic) ? callDiagnosticSummary(call, diagnostic) : "";
    }
    function failureCause(call, contextual = false, includeReturned = true) {
        const result = distinctResultCause(call);
        return [recordedCallCause(call, contextual), result ? (contextual ? "Result error: " : "Recorded result error: ") + result : null,
            includeReturned ? returnedErrorSummary(call) : null].filter(Boolean).join("\n") || null;
    }
    function reportedStatus(status, subject = "The tool") {
        // A status alone doesn't show who sent it, and its usual name isn't what was recorded. Prepared reports keep their words.
        if (screen) return `HTTP ${status}`;
        const name = { 400: "Bad request", 401: "Unauthorized", 403: "Forbidden", 404: "Not found",
            408: "Request timeout", 409: "Conflict", 412: "Precondition failed", 429: "Too many requests",
            500: "Internal server error", 502: "Bad gateway", 503: "Service unavailable", 504: "Gateway timeout" }[status];
        return `${subject} reported HTTP ${status}${name ? ` (${name})` : ""}`;
    }
    function failureReason(call, { contextual = false, includeReturned = true } = {}) {
        const result = call?.resultEvidence;
        const cause = failureCause(call, contextual, includeReturned);
        if (cause) return cause;
        if (result?.version === 1 && !result.statusConflict && Number.isInteger(result.statusCode)
            && result.statusCode >= 100 && result.statusCode <= 599) {
            const status = call?.failureEvidence?.diagnostic?.status ?? call?.failureEvidence?.messageStatus;
            const gap = status === "sensitive-excluded" ? "Error details were excluded for privacy."
                : status === "size-excluded" ? "Error details exceeded the saving limit."
                : "No further error details are retained.";
            return reportedStatus(result.statusCode) + ". " + gap;
        }
        if (!includeReturned && returnedErrorSummary(call)) return null;
        const evidence = call?.failureEvidence;
        if (evidence?.version !== 1) return "Failure reason was not saved";
        const diagnostic = evidence.diagnostic;
        const kept = screen && result?.diagnostic?.version === 1 ? result.diagnostic.status : null;
        if (kept === "sensitive-excluded") return "Error details excluded for privacy";
        if (kept === "size-excluded") return "Error details exceeded the saving limit";
        if (kept === "unsupported-format") return "WIRE could not extract a readable reason from the recorded error";
        if (diagnostic?.version === 1) {
            if (genericMessage(diagnostic)) return "The source supplied only a generic failure message";
            if (diagnostic.status === "not-supplied") return "The source did not supply error details";
            if (diagnostic.status === "recorded" && diagnostic.code === "failure") return "The source supplied only a generic failure marker";
            if (diagnostic.status === "sensitive-excluded") return "Error details excluded for privacy";
            if (diagnostic.status === "size-excluded") return "Error details exceeded the saving limit";
            if (diagnostic.status === "unsupported-format") return screen && evidence.messageStatus === "text-excluded"
                && diagnostic.source === "completion-error" && evidence.code === "failure" && !result?.diagnostic
                && !result?.statusConflict && result?.statusCode == null && !call?.apiResults?.length
                ? "The tool reported a failure, but WIRE couldn’t read the error it sent, so the reason wasn’t saved. It can’t be recovered from what WIRE kept."
                : "WIRE could not extract a readable reason from the recorded error";
        }
        if (evidence.messageStatus === "sensitive-excluded") return "Error text excluded for privacy";
        if (evidence.messageStatus === "size-excluded") return "Error text exceeded the saving limit";
        if (evidence.reason === "unsupported-error-format" || evidence.messageStatus === "unsupported-format") return "WIRE could not extract a readable reason from the recorded error";
        if (["error-details-excluded", "result-content-excluded"].includes(evidence.reason)
            || evidence.messageStatus === "text-excluded") return "Error text was not saved";
        return evidence.messageStatus === "not-supplied" ? "The source did not supply a failure reason" : "Failure reason unavailable";
    }
    function sourceExcerpt(text) {
        const points = Array.from(text.replace(/\s+/g, " ").trim());
        if (points.length <= 240) return points.join("");
        const leading = points.slice(0, 72).join(""), trailing = points.slice(-160).join("");
        const head = points[71] !== " " && points[72] !== " " ? leading.replace(/\S+$/, "") : leading;
        const tail = points.at(-161) !== " " && points.at(-160) !== " " ? trailing.replace(/^\S+/, "") : trailing;
        return [head.trim() || leading, "...", tail.trim() || trailing].join(" ");
    }
    function diagnosticSummary(value, returnedStatus) {
        const withheld = value.status === "sensitive-excluded";
        const parts = [{ ...value, ...(withheld && { message: null }), statusCode: value.statusCode ?? returnedStatus }, ...(withheld ? [] : value.details ?? [])];
        const seen = new Set();
        return parts.flatMap((part, index) => {
            const key = JSON.stringify([part.message, part.code, part.statusCode]), text = diagnosticPart(part);
            if (!text || seen.has(key)) return [];
            seen.add(key);
            return [screen && index ? `Detail: ${text}` : text];
        }).join("\n");
    }
    function callDiagnosticSummary(call, diagnostic, status) {
        const result = call?.resultEvidence;
        if (screen && call?.tool === "workiq-retrieve" && result?.contentStatus === "recorded-empty"
            && ["workiq-error-json", "result-error"].includes(diagnostic.source) && diagnostic.status === "recorded"
            && diagnostic.code === "InternalError"
            && diagnostic.message === "The retrieval request could not be completed. Contact support if the problem persists.") {
            const other = diagnostic === result.diagnostic ? call.failureEvidence?.diagnostic : result.diagnostic;
            if (!diagnostic.statusCode && !diagnostic.details?.length && result.statusCode == null && !result.statusConflict
                && !call.apiResults?.length && (!other || genericMessage(other) && !other.statusCode && (!other.code || other.code === "failure"))
                && (!call.failureEvidence?.code || ["InternalError", "failure"].includes(call.failureEvidence.code))) {
                return "Work IQ reported InternalError. The saved error doesn’t say why the search stopped.";
            }
        }
        return diagnosticSummary(diagnostic, status);
    }
    function diagnosticPart(value) {
        const message = value.message && !genericMessage(value) ? value.message : null;
        const qualifiers = [];
        if (value.code != null && value.code !== "failure" && !message?.includes(String(value.code))) qualifiers.push(String(value.code));
        const status = value.statusCode;
        if (Number.isInteger(status) && status >= 100 && status <= 599) qualifiers.push("status " + status);
        return message ? (screen ? message : sourceExcerpt(message)) + (qualifiers.length ? ` (${qualifiers.join("; ")})` : "")
            : qualifiers.join("; ");
    }
    // Every error a call kept, with whose it is, so words from a detail, the result or an entry are never taken for the call's own.
    // The Copilot plugin has the same rule (wire-entry-errors.mjs), because it can't load this file; one test runs both.
    function keptWords(call) {
        const read = (diagnostic, owner, entry) => {
            if (diagnostic?.version !== 1) return [];
            // Words WIRE left out are never read, only that there were some and whose.
            const gap = { owner, ...(entry && { entry }), text: null, code: null, status: null, gap: diagnostic.status };
            if (diagnostic.status === "sensitive-excluded") return [gap];
            const partial = ["size-excluded", "unsupported-format"].includes(diagnostic.status);
            const words = (value, owner) => {
                const text = typeof value.message === "string" && value.message.trim().toLowerCase() !== "failure" ? value.message.trim() : "";
                const code = value.code != null && value.code !== "failure" ? String(value.code) : null;
                const status = Number.isInteger(value.statusCode) ? value.statusCode : null;
                return text || code || status !== null ? [{ owner, ...(entry && { entry }), text: text || null, code, status,
                    ...(diagnostic.status === "redacted" && { redacted: true }), ...(partial && { partial: true }) }] : [];
            };
            const kept = [...words(diagnostic, owner), ...(diagnostic.details ?? []).flatMap(detail => words(detail, owner === "call" ? "detail" : `${owner}-detail`))];
            return partial && !kept.some(word => word.text) ? [...kept, gap] : kept;
        };
        const own = call?.failureEvidence?.version === 1 ? call.failureEvidence.diagnostic : null;
        const result = call?.resultEvidence?.version === 1 ? call.resultEvidence.diagnostic : null;
        return [...read(own, "call"), ...(JSON.stringify(result) === JSON.stringify(own) ? [] : read(result, "result")),
            ...(Array.isArray(call?.apiResults) ? call.apiResults : []).flatMap((entry, index) => read(entry?.errorDiagnostic, "entry", index + 1))];
    }
    const ownerSays = { detail: "A detail of its error says", result: "Its result says", "result-detail": "A detail of its result’s error says" };
    // Why there's nothing to quote from the call itself, when its details or result have words.
    const gapText = word => { const whose = { call: "the call’s own", result: "its result’s", entry: "a returned entry’s" }[word.owner];
        return { "sensitive-excluded": `WIRE left ${whose} error text out because it was marked sensitive.`, "size-excluded": `${whose[0].toUpperCase()}${whose.slice(1)} error text exceeded the saving limit.`,
            "unsupported-format": `WIRE couldn’t read ${whose} error text.` }[word.gap]; };
    const gapsOf = (call, own) => [...new Set(keptWords(call).filter(word => word.gap && (word.owner === "call") === own).map(gapText))].join(" ");
    const ownGap = call => gapsOf(call, true) || "The call has no message of its own.";
    const missingRest = word => word?.partial ? " WIRE doesn’t have the rest of this error." : "";
    // The call's own level only: what an entry says stays with the entry.
    const callWords = call => keptWords(call).filter(word => word.text && !word.entry);
    // What the call's details and result say that its own message doesn't, each with its owner.
    function saidElsewhere(words) {
        const seen = new Set(words.filter(word => word.owner === "call").map(word => word.text));
        return words.filter(word => !seen.has(word.text) && seen.add(word.text))
            .map(word => `${ownerSays[word.owner]} “${sourceExcerpt(word.text)}”${word.code && !word.text.includes(word.code) ? ` (${word.code}).` : /[.!?]$/.test(word.text) ? "" : "."}${missingRest(word)}`).join(" ");
    }
    // Whether asking again could repeat something, as the server decided it (lib/call-advice.mjs). Without that, it might.
    const repeatSentence = {
        lookup: "Ask Copilot to repeat only this lookup, not the whole request.",
        check: "Before asking again, check whether anything was already sent or changed. If you can’t tell, don’t repeat the request.",
    };
    // The Work IQ request ID a call recorded: its own, its result's, or else a returned entry's.
    const requestIdOf = call => [call?.failureEvidence?.version === 1 && call.failureEvidence.diagnostic, call?.resultEvidence?.version === 1 && call.resultEvidence.diagnostic, ...returnedErrors(call)]
        .find(value => typeof value?.requestId === "string")?.requestId;
    // An error that mentions contacting support already says when to. The step points to those words, and never turns them into an order.
    function supportStep(call, reference, tip, calls = 1) {
        return [calls > 1 ? "For each affected call, follow what its recorded error in WIRE says about contacting support. If you contact support, use that call’s own reference."
            : `Follow what the error in Call details says about contacting support. If you contact them, give them ${reference ? `request ID ${reference}` : "the time the call started"}.`,
            repeatOf(call) === "lookup" ? "Asking for the whole request again could repeat anything it sent or changed." : repeatSentence.check, tip].filter(Boolean).join(" ");
    }
    const repeatOf = call => call?.advice?.repeat === "lookup" ? "lookup" : "check";
    // One call standing for a group: its advice is safe for every member, whichever comes first.
    function groupCall(calls) {
        const { subject } = calls[0]?.advice ?? {};
        return { ...calls[0], advice: { repeat: calls.every(call => repeatOf(call) === "lookup") ? "lookup" : "check",
            subject: calls.every(call => call?.advice?.subject === subject) ? subject : "call", ...(calls.some(call => call?.advice?.support) && { support: true }) } };
    }
    // The returned entries that answered with an error: their status, code, readable message and Work IQ request ID.
    function returnedErrors(call) {
        const words = keptWords(call);
        return (Array.isArray(call?.apiResults) ? call.apiResults : []).flatMap((entry, index) => {
            const diagnostic = entry?.errorDiagnostic?.version === 1 ? entry.errorDiagnostic : {};
            const status = [entry?.statusCode, diagnostic.statusCode].find(value => Number.isInteger(value) && value >= 100 && value <= 599) ?? null;
            const code = [diagnostic.code, entry?.errorCode].find(value => value != null && value !== "failure");
            const said = words.find(word => word.entry === index + 1 && word.text);
            return status >= 400 || code != null || said ? [{ entry: index + 1, status, code: code == null ? null : String(code), message: said?.text ?? null,
                fromDetail: said?.owner === "entry-detail",
                requestId: typeof diagnostic.requestId === "string" ? diagnostic.requestId : null }] : [];
        });
    }
    function returnedErrorSummary(call) {
        const returned = (call?.apiResults ?? []).flatMap(result => {
            const diagnostic = result.errorDiagnostic?.version === 1 ? result.errorDiagnostic : {};
            const code = diagnostic.code ?? result.errorCode;
            const message = diagnosticSummary({ ...diagnostic, code }, result.statusCode);
            return message && (diagnostic.message || diagnostic.details?.length || code)
                ? [{ index: result.index, message }] : [];
        });
        return returned.length ? returned.map(result =>
            `${Number.isSafeInteger(result.index) && result.index >= 0 ? `Returned entry ${result.index + 1}` : "Returned error"}: ${result.message}`).join("\n")
            : null;
    }
    function returnedErrorGroups(call) {
        const members = call?.apiResults ?? [], groups = new Map();
        const indexCounts = new Map();
        for (const result of members) indexCounts.set(result?.index, (indexCounts.get(result?.index) ?? 0) + 1);
        const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
            ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
        members.forEach((result, offset) => {
            if (!result || typeof result !== "object") return;
            const diagnostic = result.errorDiagnostic?.version === 1 ? result.errorDiagnostic : {};
            const code = diagnostic.code ?? result.errorCode;
            let text = diagnosticSummary({ ...diagnostic, code }, result.statusCode);
            if (!text || !(diagnostic.message || diagnostic.details?.length || code || result.statusCode >= 400)) return;
            const gap = diagnosticGap(diagnostic);
            if (gap) text += "; " + gap;
            else if (!diagnostic.message && !diagnostic.details?.length && !code) text += diagnostic.status === "not-supplied"
                ? "; the source did not supply error details" : "; error details not recorded";
            if (diagnostic.statusCode != null && result.statusCode != null && diagnostic.statusCode !== result.statusCode) {
                text += `; returned status ${result.statusCode}`;
            }
            if (diagnostic.code != null && result.errorCode != null && diagnostic.code !== result.errorCode) {
                text += `; returned code ${result.errorCode}`;
            }
            const indexed = Number.isSafeInteger(result.index) && result.index >= 0;
            const complete = diagnostic.status === "recorded"
                && ["completion-error", "result-error", "workiq-error-json", "mcp-result-text", "native-tool-error"].includes(diagnostic.source);
            const { index, ...facts } = result;
            // Compare full retained facts, including target/provenance, never their display excerpts.
            const key = complete && indexed && indexCounts.get(index) === 1 ? JSON.stringify(stable(facts)) : "entry:" + offset;
            const group = groups.get(key) ?? { text, indexes: [], offsets: [] };
            if (indexed) group.indexes.push(index);
            group.offsets.push(offset);
            groups.set(key, group);
        });
        return [...groups.values()].map(group => {
            const numbers = group.indexes.map(index => index + 1).sort((a, b) => a - b), ranges = [];
            for (let i = 0; i < numbers.length; i++) {
                const first = numbers[i];
                let last = first;
                while (numbers[i + 1] === last + 1) last = numbers[++i];
                ranges.push(first === last ? String(first) : first + "\u2013" + last);
            }
            return { ...group, label: numbers.length ? (numbers.length === 1 ? "Returned entry " : "Returned entries ") + ranges.join(", ") : "Returned error" };
        });
    }
    function diagnosticGap(diagnostic) {
        return diagnostic?.version === 1 && ({
            "sensitive-excluded": "Error details excluded for privacy",
            "size-excluded": "Some error details exceeded the saving limit",
            "unsupported-format": "WIRE could not read all details in this error format",
        })[diagnostic.status];
    }
    // Version 1 wording is also frozen in new reports. Never reinterpret old saved observations.
    const interpretationText = {
        "request-timeout": "The recorded timeout means no completed response arrived within the allowed waiting interval. The timeout signal alone does not identify what caused the delay, the configured deadline, or whether the requested work finished.",
        "upstream-connection-timeout": "The reported connection to an upstream service timed out before response headers arrived. The record does not identify which upstream service or network hop failed. The tool's elapsed time is not a measurement of that connection alone.",
        "policy-unavailable": "Work IQ reported that a policy was unavailable. The code does not identify the policy configuration or explain why it was unavailable; the source message carries any more specific reason.",
        "tool-unavailable": "Work IQ could not find a tool server for the requested path. This is a routing or availability failure at that step, not evidence that the downstream API rejected the request.",
        "response-processing": "Work IQ reported a failure while processing the response. The record does not identify the processing step or establish that the underlying API operation failed.",
        "retrieval-stopped": "The recorded retrieval stop reason is an error, but it supplies no failing sub-operation or cause. This marker does not establish a timeout.",
        "sign-in-required": "Work IQ required authentication for this call at the time it ran. This historical error does not establish the account's current sign-in state.",
        "access-denied": "The service refused access to the requested operation or resource. The record does not identify the permission, policy or identity responsible.",
        "http-400": "The service rejected the request as invalid. This status alone does not identify which input or validation rule was responsible.",
        "http-401": "The service reported missing or invalid authentication for this request. The status does not identify which credential or account was involved.",
        "http-403": "The service understood but refused the request. HTTP 403 alone does not identify the permission or policy responsible, or prove that signing in again would resolve it.",
        "http-404": "The service did not find the requested resource, or did not disclose that it exists. This does not distinguish an incorrect path, a removed resource or restricted visibility.",
        "http-408": "The service reported that it did not receive a complete request within its waiting interval. This is not a measurement of how long a downstream API took to respond.",
        "http-409": "The request conflicted with the resource's current state. The status alone does not identify the conflicting change.",
        "http-412": "A condition attached to the request was not satisfied. The status alone does not identify which condition or version check failed.",
        "http-429": "The service limited this request because too many requests were being made. The record does not establish the applicable limit or when it would allow another request.",
        "http-500": "The service encountered an internal error while handling the request. This status does not identify the failing component or whether an earlier part of the operation took effect.",
        "http-502": "A gateway or proxy reported an invalid response from an upstream service. The status does not identify that service or why its response was invalid.",
        "http-503": "The service was unable to handle the request at that time. HTTP 503 alone does not identify the cause or establish which downstream service failed.",
        "http-504": "A gateway or proxy did not receive a timely response from an upstream service. The status does not identify that service, the deadline or whether the requested work finished.",
        "unrecognized-code": "WIRE has no verified meaning for this code in the recorded context. The code alone does not identify the cause.",
        "missing-completion": "No qualified completion is retained for this call. Missing evidence does not establish a timeout, cancellation or failure.",
        "cause-not-retained": "The call is recorded as failed, but the completion's error details are missing from this saved view. The failed step within the call cannot be established.",
        "cause-not-supplied": "The source recorded failure without supplying a detailed reason. The failed step within the call cannot be established from that marker.",
        "partial-evidence": "Only the retained part of the response can be assessed. It cannot establish the outcomes of omitted entries or a complete explanation of the result.",
        "conflicting-status": "The recorded statuses disagree. Neither status can replace the other or establish one definitive outcome.",
    };
    const interpretationTextV2 = {
        ...interpretationText,
        "upstream-connection-timeout": "The reported connection to an upstream service timed out before response headers arrived. This transport message alone does not identify which upstream service or network hop failed. The tool's elapsed time is not a measurement of that connection alone.",
        "response-processing": "Work IQ reported a failure while processing the response. That error signal alone does not identify the processing step or establish that the underlying API operation failed.",
        "access-denied": "The service refused access to the requested operation or resource. The denial alone does not identify the permission, policy or identity responsible.",
        "http-429": "The service limited this request because too many requests were being made. HTTP 429 alone does not establish the applicable limit or when it would allow another request.",
        "cause-not-retained": "The call is recorded as failed, but its completion-error details are missing from this saved view. That gap alone does not identify the failed step within the call.",
        "cause-not-supplied": "The source's failure marker supplies no detailed reason. That marker alone does not identify the failed step within the call.",
    };
    // Version 3 adds one kind; it is used only when an interpretation contains it, so other frozen interpretations keep version 2.
    const interpretationTextV3 = {
        ...interpretationTextV2,
        "upstream-unavailable": "The service was unavailable (HTTP 503). The gateway in front of it couldn't connect to the service behind it, and gave up connecting before any reply arrived, so the request never reached that service. The message doesn't say which service or network hop failed.",
    };
    function validateInterpretation(value) {
        const fail = () => { throw new TypeError("Invalid recorded-error interpretation."); };
        const shape = (object, fields) => object && Object.getPrototypeOf(object) === Object.prototype
            && Object.keys(object).length === fields.length && fields.every(field => Object.hasOwn(object, field));
        if (!shape(value, ["version", "items"]) || ![1, 2, 3].includes(value.version) || !Array.isArray(value.items) || value.items.length > 800) fail();
        const wording = [interpretationText, interpretationTextV2, interpretationTextV3][value.version - 1];
        const seen = new Set();
        for (const item of value.items) {
            if (!shape(item, ["kind", "channel", "entryIndex", "text"]) || !Object.hasOwn(wording, item.kind)
                || item.text !== wording[item.kind]
                || !["call", "result", "returned-entry"].includes(item.channel)
                || (item.channel === "returned-entry" ? !Number.isSafeInteger(item.entryIndex) || item.entryIndex < 0 : item.entryIndex !== null)) fail();
            const key = JSON.stringify([item.kind, item.channel, item.entryIndex]);
            if (seen.has(key)) fail();
            seen.add(key);
        }
        return value;
    }
    function interpretation(call, outcome) {
        const items = [], seen = new Set();
        const add = (kind, channel = "call", entryIndex = null) => {
            const key = JSON.stringify([kind, channel, entryIndex]);
            if (!seen.has(key)) { seen.add(key); items.push({ kind, channel, entryIndex, text: interpretationTextV3[kind] }); }
        };
        const simple = text => !text || /^(?:error[: ]*)?(?:failure|access[ _-]?denied|forbidden|unauthorized|bad request|invalid request|not found|service unavailable|internal server error|gateway timeout|too many requests|precondition failed|conflict)[.!]?$/i.test(text);
        function diagnostic(value, fallbackCode, fallbackStatus, channel, entryIndex = null) {
            const qualifiedMetadata = value?.version === 1
                && ["recorded", "redacted", "not-supplied", "unsupported-format", "size-excluded", "sensitive-excluded"].includes(value.status)
                && ["completion-error", "workiq-error-json", "result-error", "mcp-result-text", "native-tool-error"].includes(value.source);
            const qualified = qualifiedMetadata && ["recorded", "redacted"].includes(value.status);
            const validStatus = status => Number.isInteger(status) && status >= 100 && status <= 599;
            if (channel === "returned-entry" && qualifiedMetadata && validStatus(value.statusCode) && validStatus(fallbackStatus)
                && value.statusCode !== fallbackStatus) {
                add("conflicting-status", channel, entryIndex);
                return;
            }
            const code = qualified ? value.code ?? fallbackCode : fallbackCode, status = qualified ? value.statusCode ?? fallbackStatus : fallbackStatus;
            const parts = qualified ? [value, ...(value.details ?? [])] : [];
            let specific = false;
            for (const part of parts) {
                const message = part.message?.trim() ?? "", partCode = part.code ?? code;
                if (/^(?:MCP server ['"]workiq['"]:\s*)?MCP error -32001: Request timed out[.!]?$/i.test(message)
                    || partCode === -32001 && /^Request timed out[.!]?$/i.test(message)) {
                    add("request-timeout", channel, entryIndex); specific = true;
                } else if (/^MCP server ['"]workiq['"]: MCP request failed: Transport send error: Transport \[[^\r\n]+\] error: unexpected server response: HTTP 503 Service Unavailable: upstream connect error or disconnect\/reset before headers\. reset reason: connection timeout$/.test(message)) {
                    // The 503 is the outcome; the gateway's "connection timeout" is why it couldn't connect, not a slow reply.
                    add("upstream-unavailable", channel, entryIndex); specific = true;
                } else if (value.source === "workiq-error-json" && partCode === "PolicyUnavailable"
                    && /\bpolicy\b.{0,80}\bunavailable\b/i.test(message) && !/\b(?:not unavailable|example|might|possibly)\b/i.test(message)) {
                    add("policy-unavailable", channel, entryIndex); specific = true;
                }
            }
            // Detailed source wording carries the explanation already; do not append a status glossary.
            if (specific || parts.some(part => part.message && !simple(part.message.trim()))) return;
            if (Object.hasOwn(interpretationText, "http-" + status)) add("http-" + status, channel, entryIndex);
            else if (["AccessDenied", "accessDenied", "ErrorAccessDenied", "Authorization_RequestDenied"].includes(code)) add("access-denied", channel, entryIndex);
            else if (["BadRequest", "InvalidRequest"].includes(code)) add("http-400", channel, entryIndex);
            else if (code != null && code !== "failure") add("unrecognized-code", channel, entryIndex);
        }
        const evidence = outcome === "failure" && call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
        if (evidence?.messageStatus === "text-excluded") {
            const signal = evidence.messageSignal;
            if (signal === "request-timeout") add("request-timeout");
            if (signal === "workiq-sign-in-required") add("sign-in-required");
            if (signal === "access-denial" && !evidence.diagnostic?.message && !evidence.diagnostic?.details?.length) add("access-denied");
            if (evidence.messageSource === "workiq-error-json") {
                if (signal === "mcp-server-path-not-found") add("tool-unavailable");
                if (signal === "response-processing-error" && evidence.code === "InternalServerError") add("response-processing");
                if (signal === "retrieval-stopped-error") add("retrieval-stopped");
            }
        }
        if (evidence && !items.length) diagnostic(evidence.diagnostic,
            evidence.diagnostic ? undefined : evidence.reason === "error-code-recorded" ? evidence.code : undefined, undefined, "call");
        const result = call?.resultEvidence?.version === 1 ? call.resultEvidence : null;
        if (result?.statusConflict) add("conflicting-status", "result");
        else if (result) diagnostic(result.diagnostic, undefined, result.statusCode, "result");
        for (const entry of call?.apiResults ?? []) {
            if (Number.isSafeInteger(entry.index) && entry.index >= 0) diagnostic(entry.errorDiagnostic, entry.errorCode, entry.statusCode, "returned-entry", entry.index);
        }
        if (result?.contentStatus === "partial") add("partial-evidence", "result");
        if (outcome === "unknown" && !call?.completionEventId && !call?.completedAt) add("missing-completion");
        if (outcome === "failure" && !items.length && !call?.apiResults?.length && !result?.diagnostic) {
            if (!evidence) add("cause-not-retained");
            else if (evidence.diagnostic?.status === "not-supplied" || evidence.reason === "no-structured-error") add("cause-not-supplied");
        }
        // The same diagnostic can be retained on both the completion and result channels.
        const kept = items.filter(item => item.channel !== "result" || !items.some(other => other.channel === "call" && other.kind === item.kind));
        return validateInterpretation({ version: kept.some(item => item.kind === "upstream-unavailable") ? 3 : 2, items: kept });
    }
    // The chat's read counters say where WIRE's evidence ends; they don't say which entry held this result.
    function historyRead(call) {
        const value = screen && call?.historyRead?.version === 1 ? call.historyRead : null;
        return value && [value.oversizedEntries, value.unreadableEntries].every(n => Number.isSafeInteger(n) && n >= 0)
            && typeof value.readToEnd === "boolean" ? value : null;
    }
    function missingResultKind(call) {
        if (screen && call?.stoppedEvidence?.version === 1 && !call.completionEventId) return "stopped";
        if (historyCheck(call)) return "checked";
        const read = historyRead(call), large = largeEntries(read);
        if (large) {
            if (large.uncounted) return "uncounted";
            if (large.unknownFields) return "unknown-field";
            if (large.overLimit) return "over-limit";
            if (large.unmatched) return "unmatched";
        } else if (read?.oversizedEntries) return "oversized";
        if (read?.unreadableEntries) return "unparsed";
        if (read?.readToEnd) return read.responseOpen === true ? "running" : "none";
        return read ? "reading" : "unknown";
    }
    // App chats only: what collection's reads of entries over 1 MiB couldn't use, and how many it read without keeping counts.
    function largeEntries(read) {
        const value = read?.large;
        return value && ["overLimit", "unknownFields", "unmatched", "uncounted"].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0) ? value : null;
    }
    // A chat can have more than one kind of unusable entry; the counters don't say which held this result.
    function alsoLarge(large, shown) {
        const more = [shown !== "overLimit" && large.overLimit ? `${large.overLimit.toLocaleString()} ${large.overLimit === 1 ? "entry" : "entries"} over 64 MiB` : "",
            shown !== "unmatched" && large.unmatched ? `${large.unmatched === 1 ? "a result" : `${large.unmatched.toLocaleString()} results`} WIRE couldn’t match to ${large.unmatched === 1 ? "its call" : "their calls"}` : ""]
            .filter(Boolean);
        return more.length ? ` The chat also has ${more.join(" and ")}, so WIRE can’t tell which one held the result.` : "";
    }
    // What the last Check chats for missing calls found for this call. A check that already came back empty isn't offered again.
    const checkOutcomes = ["not-found", "entry-limit", "unknown-fields", "unmatched", "unreadable", "incomplete"];
    function historyCheck(call) {
        const value = screen ? call?.historyCheck : null;
        return value && checkOutcomes.includes(value.outcome) && Number.isFinite(Date.parse(value.checkedAt))
            && [value.tooLarge, value.unreadable].every(n => Number.isSafeInteger(n) && n >= 0)
            && (value.outcome !== "unknown-fields" || Array.isArray(value.fields) && value.fields.length) ? value : null;
    }
    // Why a check couldn't use a result it found: what WIRE compared and what differed, then the rule's name.
    function checkRejection(rejection) {
        if (!rejection || typeof rejection.reason !== "string") return "";
        const fields = Array.isArray(rejection.fields) && rejection.fields.length ? ` (${rejection.fields.join(", ")})` : "";
        const hook = typeof rejection.hookType === "string" ? `Copilot’s ${rejection.hookType} hook step` : "a Copilot hook step";
        const step = "a step Copilot recorded between the call and its result";
        const text = {
            "hook-input-fields": `${hook} has a field WIRE doesn’t expect${fields}`,
            "hook-fields": `${hook} has a field WIRE doesn’t expect${fields}`,
            "hook-input-format": `${hook} has a value in a form WIRE doesn’t expect${fields}`,
            "hook-call-mismatch": `${hook} names a different call, tool or request than the call`,
            "hook-server-mismatch": `${hook} names a different server than the call`,
            "hook-session": `${hook} belongs to a different chat`,
            "hook-order": `${hook} isn’t where WIRE expects it between the call and its result`,
            "hook-count": "Copilot’s hook steps between the call and its result aren’t the three WIRE checks",
            "chain-length": "Copilot’s hook steps between the call and its result aren’t the three WIRE checks",
            "hook-identity": `${hook} has an ID WIRE can’t pair with its end`,
            "hook-repeated": `${hook} appears more than once in the chat`,
            "parent-not-found": `${step} isn’t in the chat’s history`,
            "parent-repeated": `${step} appears more than once`,
            "parent-large": `${step} is a large entry WIRE can’t verify`,
            "parent-fields": `${step} has fields WIRE doesn’t expect${fields}`,
            "parent-order": `${step} is out of order`,
            "parent-scope": `${step} belongs to another agent or turn`,
            "start-not-saved": "the start WIRE saved for the call isn’t the one in the history",
            "start-not-read": "the check didn’t find the call’s start in what it read",
            "start-repeated": "the call’s start appears more than once",
            "start-tool": "the history names a different tool for the call",
            "start-arguments": "the history records different request details for the call",
            "start-not-mapped": "the Copilot app no longer lists the call as Work IQ",
            "start-server": "the call’s server doesn’t match the app’s Work IQ connector",
            "start-fields": `the call’s start has a field WIRE doesn’t expect${fields}`,
            "start-labels": "the call’s start has a label WIRE doesn’t accept",
            "completion-scope": "the result belongs to a different agent or turn than the call",
            "saved-call-scope": "WIRE saved the call with a different turn than the history records",
        }[rejection.rule] ?? {
            "invalid-chronology": "the result is dated before the call started or after the chosen day",
            "repeated-completion": "the history has more than one result for the call",
            "ambiguous-or-missing-match": "the history has more than one entry for the call or its result",
            "history-start-not-read": "the call’s start lies before the part of the history the check could read",
            "after-collected": "Copilot wrote the result after WIRE last collected this chat",
            "original-completion": "the result is an ordinary entry that still didn’t match the call",
            "deleted-or-suppressed": "you deleted part of this call’s history from WIRE",
            "credential-excluded": "the result or its call contains what looks like a credential, which WIRE doesn’t keep",
            "saved-copy-differs": "WIRE’s saved copy of the call differs from the history",
            "no-saved-position": "WIRE has no saved reading position for this chat",
            "history-replaced": "the chat’s history was replaced after WIRE collected it",
            "unsupported-completion": "the result entry has a field WIRE doesn’t expect",
            "target-not-incomplete": "the call’s start doesn’t match what WIRE saved",
            "history-incomplete": "the check couldn’t read every step between the call and its result",
            "unverified-meter-span": "the result’s token record spans history WIRE couldn’t read",
        }[rejection.reason];
        return text ? `${text} (${rejection.rule ?? rejection.reason})` : "";
    }
    // Why large entries couldn't be read, from the check's refusal reasons.
    function unreadableReasons(reasons) {
        const words = { "depth-limit": "nested too deeply", "token-limit": "too many parts", "batch-limit": "too many parts", "chunk-limit": "a value too long",
            "projection-limit": "too many parts WIRE keeps", "decoder-limit": "a value too long", "input-limit": "longer than WIRE reads",
            "invalid-json": "not valid JSON", "invalid-utf8": "not valid text", "not-jsonl-entry": "not one history entry", "malformed-entry": "not valid JSON",
            "invalid-identity": "an ID WIRE doesn’t accept", "invalid-timestamp": "a time WIRE doesn’t accept", "unsupported-hook": "a hook step WIRE doesn’t read",
            "unfinished-entry": "unfinished", "read-budget": "past what one check reads", "outcome-not-projected": "no success or failure WIRE could read",
            "unsupported-fields": "a field WIRE doesn’t recognize", "unverified-envelope": "an ID or type WIRE couldn’t verify", other: "another reason" };
        const list = Array.isArray(reasons) ? reasons.filter(reason => words[reason]) : [];
        return list.length ? ` (${list.map(reason => `${words[reason]}: ${reason}`).join("; ")})` : "";
    }
    // The step for a failure without a guide. Beside returned entries, which carry their own errors, only the caution is needed, or what
    // the call's own error says about support.
    function failedStep(calls, rows, entries = 0) {
        const call = groupCall(calls), repeat = repeatOf(call);
        if (!rows.every(row => row.outcome === "failure")) return null;
        return call.advice.support ? supportStep(call, requestIdOf(call), null, calls.length) : !entries || repeat === "check" ? repeatSentence[repeat] : null;
    }
    const stoppedStep = call => `WIRE has no result to recover. ${repeatSentence[repeatOf(call)]}`;
    // What happened, why as far as the evidence goes, and what the person can do: separate parts for ux.problemMessage.
    function missingResultMessage(call, name = "this call", calls = 1) {
        const read = historyRead(call), one = calls === 1, entries = n => `${n.toLocaleString()} ${n === 1 ? "entry" : "entries"}`;
        const result = one ? "result" : "results", it = one ? "it" : "them";
        switch (missingResultKind(call)) {
        case "stopped": {
            const stop = call.stoppedEvidence, ms = Date.parse(stop.at) - Date.parse(call.startedAt);
            const after = Number.isFinite(ms) && ms >= 0 ? ` ${secondsText(ms)} after ${one ? "the call" : "the first call"} started` : "";
            return { what: `The request was stopped before ${name} finished.`,
                why: stop.reason === "user_initiated" ? `Copilot recorded that the request was stopped from the chat (user_initiated)${after}, so the tool didn’t return a result.`
                    : `Copilot recorded that it stopped the request${stop.reason ? ` (${stop.reason})` : ""}${after}, so the tool didn’t return a result.`,
                next: stoppedStep(call) };
        }
        case "oversized": return { what: `WIRE couldn’t read the ${result} of ${name}.`,
            why: `This chat’s Copilot history has ${entries(read.oversizedEntries)} over 1 MiB, which WIRE skips during normal collection. The ${result} may be in ${one ? "one of them" : "them"}.`,
            next: "Copilot’s reply in that chat may show what the tool returned." };
        case "uncounted": return { what: `WIRE doesn’t have the ${result} of ${name}.`,
            why: `This chat’s Copilot history has ${entries(read.large.uncounted)} over 1 MiB, and WIRE kept no note of whether it read ${read.large.uncounted === 1 ? "it" : "them"} when it collected that part of the chat. The ${result} may be in ${read.large.uncounted === 1 ? "it" : one ? "one of them" : "them"}.`,
            next: "Copilot’s reply in that chat may show what the tool returned." };
        case "over-limit": return { what: `WIRE couldn’t read the ${result} of ${name}.`,
            why: `This chat’s Copilot history has ${entries(read.large.overLimit)} over 64 MiB, more than WIRE reads, and the ${result} may be in ${read.large.overLimit === 1 ? "it" : "one of them"}.${alsoLarge(read.large, "overLimit")}`,
            next: `Nothing in WIRE can recover ${it}. Copilot’s reply in that chat may show what the tool returned.` };
        case "unknown-field": return { what: `WIRE couldn’t read the ${result} of ${name}.`,
            why: `${read.large.unknownFields === 1 ? "A large entry" : `${read.large.unknownFields.toLocaleString()} large entries`} in this chat’s Copilot history ${read.large.unknownFields === 1 ? "uses" : "use"} a field WIRE doesn’t recognize, so WIRE didn’t read ${read.large.unknownFields === 1 ? "it" : "them"}, and the ${result} may be there.${alsoLarge(read.large, "unknownFields")}`,
            next: `This version of WIRE can’t recover ${it}. Copilot’s reply in that chat may show what the tool returned.` };
        case "unmatched": return { what: `WIRE couldn’t use the ${result} of ${name}.`,
            why: `This chat’s Copilot history has ${read.large.unmatched === 1 ? "a result" : `${read.large.unmatched.toLocaleString()} results`} WIRE couldn’t match to ${read.large.unmatched === 1 ? "its call’s" : "their calls’"} recorded start and steps, so WIRE didn’t use ${read.large.unmatched === 1 ? "it" : "them"}. The ${result} of ${name} may be ${read.large.unmatched === 1 ? "that one" : "among them"}.`,
            next: `Nothing in WIRE can recover ${it}. Copilot’s reply in that chat may show what the tool returned.` };
        case "checked": {
            const check = historyCheck(call), on = new Date(check.checkedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
            const read = `Check chats for missing calls read this chat’s history on ${on}`, subject = one ? "this call" : "these calls";
            const inThem = n => n === 1 ? "it" : "one of them", none = `Nothing in WIRE can recover ${it}.`;
            return {
                "not-found": { what: `Copilot didn’t record a ${result} for ${name}.`,
                    why: `${read}, including its large entries, and found no ${result} for ${subject}.`, next: "There’s nothing more for WIRE to recover." },
                "entry-limit": { what: `WIRE couldn’t read the ${result} of ${name}.`,
                    why: `${read}. ${entries(check.tooLarge)} ${check.tooLarge === 1 ? "is" : "are"} over 64 MiB, more than WIRE reads, and the ${result} may be in ${inThem(check.tooLarge)}.`, next: none },
                "unknown-fields": { what: `WIRE couldn’t read the ${result} of ${name}.`,
                    why: `${read}. Its large entries use ${check.fields?.length === 1 ? "a field" : "fields"} WIRE doesn’t recognize (${check.fields?.join(", ")}), so WIRE didn’t read them, and the ${result} may be there.`,
                    next: none },
                "unmatched": (() => {
                    const cause = checkRejection(check.rejection);
                    return { what: `WIRE couldn’t use the ${result} of ${name}.`,
                        why: cause ? `${read} and found ${one ? "a result" : "results"} for ${subject}, but ${cause}, so WIRE didn’t use ${it}.`
                            : `${read} and found ${one ? "a result" : "results"} for ${subject}, but ${one ? "it doesn’t" : "they don’t"} match the recorded start and steps of the call, so WIRE didn’t use ${it}.`,
                        next: check.rejection?.reason === "after-collected" ? "WIRE reads it at its next collection. You don’t need to do anything."
                            : none };
                })(),
                "unreadable": { what: `WIRE couldn’t read the ${result} of ${name}.`,
                    why: `${read}. ${entries(check.unreadable)} couldn’t be read${unreadableReasons(check.reasons)}, and the ${result} may be in ${inThem(check.unreadable)}.`, next: none },
                "incomplete": { what: `WIRE couldn’t find the ${result} of ${name}.`,
                    why: `Check chats for missing calls stopped before the end of this chat’s history on ${on}, so WIRE can’t tell whether Copilot recorded ${one ? "one" : "them"}.`,
                    next: "Nothing in WIRE can read further." },
            }[check.outcome];
        }
        case "unparsed": return { what: `WIRE couldn’t read the ${result} of ${name}.`,
            why: `This chat’s Copilot history has ${entries(read.unreadableEntries)} WIRE can’t parse, and the ${result} may be there.`,
            next: `Nothing in WIRE can restore ${it}.` };
        case "running": return { what: `Copilot hasn’t saved the ${result} of ${name} yet.`,
            why: "This response was still being written when WIRE last checked the chat.",
            next: `The ${result} appear${one ? "s" : ""} here after Copilot saves ${it} and WIRE checks the chat again. You don’t need to do anything.` };
        case "none": return { what: `Copilot didn’t record a ${result} for ${name}.`,
            why: "WIRE read all of this chat’s saved history and found no result.",
            next: "There’s nothing more for WIRE to recover." };
        case "reading": return { what: `WIRE hasn’t read the ${result} of ${name} yet.`,
            why: "WIRE hasn’t finished reading this chat’s history.",
            next: `The ${result} appear${one ? "s" : ""} after WIRE’s next check, if Copilot recorded ${it}. You don’t need to do anything.` };
        default: return { what: `WIRE has no ${result} for ${name}.`,
            why: `WIRE kept no record of how much of this chat it read, so it can’t tell whether ${one ? "the call" : "the calls"} finished.`,
            next: `Nothing in WIRE can look for ${it} again.` };
        }
    }
    const joined = message => [message.what, message.why, message.next].filter(Boolean).join(" ");
    function missingResultCue(call, calls = 1) {
        return joined(missingResultMessage(call, calls === 1 ? "this call" : "these calls", calls));
    }
    function missingResultReason(call) {
        const check = historyCheck(call);
        if (check) return { "not-found": "Checked: Copilot didn’t record a result", "entry-limit": "Checked: result in an entry over 64 MiB",
            "unknown-fields": "Checked: entries with fields WIRE doesn’t recognize", unmatched: "Checked: result didn’t match the call",
            unreadable: "Checked: unreadable history entries", incomplete: "Checked: history not read to the end" }[check.outcome];
        return { stopped: "Request stopped before the tool finished", oversized: "Result not read: in a history entry over 1 MiB",
            uncounted: "Result not read: in a history entry WIRE may have skipped", "over-limit": "Result not read: in a history entry over 64 MiB",
            "unknown-field": "Result not read: entry with a field WIRE doesn’t recognize", unmatched: "Result didn’t match its call", unparsed: "Result not read: unparsable history entries",
            running: "Response still running", none: "Copilot didn’t record a result", reading: "Chat not fully read yet" }[missingResultKind(call)]
            ?? "Completion not recorded";
    }
    function missingResultText(call) {
        return joined(missingResultMessage(call));
    }    function interpretationItems(value, { includeReturned = true, omitCallKind, call } = {}) {
        const groups = new Map();
        for (const item of validateInterpretation(value).items.filter(item => (includeReturned || item.channel !== "returned-entry")
            && !(item.channel === "call" && item.kind === omitCallKind))) {
            const key = JSON.stringify([item.channel, item.kind]);
            const group = groups.get(key) ?? { ...item, indexes: [] };
            if (item.entryIndex !== null) group.indexes.push(item.entryIndex + 1);
            groups.set(key, group);
        }
        return [...groups.values()].map(item => ({
            label: "WIRE interpretation" + (item.channel === "returned-entry"
                ? ` (returned ${item.indexes.length === 1 ? "entry" : "entries"} ${item.indexes.join(", ")})`
                : item.channel === "result" ? " (result)" : ""),
            text: screen && item.kind === "missing-completion"
                ? missingResultText(call)
                : item.text, interpretation: true,
        }));
    }
    function callReasonItems(call, outcome, { includeReturned = true, omitCallKind } = {}) {
        const reason = outcome === "failure" ? failureReason(call, { contextual: true, includeReturned: false })
            : completionReason(call, outcome, true, false);
        const items = reason ? reason.split("\n").map(text => ({ label: null, text })) : [];
        const status = call?.resultEvidence?.version === 1 && !call.resultEvidence.statusConflict ? call.resultEvidence.statusCode : null;
        if (Number.isInteger(status) && status >= 100 && status <= 599
            && !new RegExp(`(?:status\\s*:?\\s*|HTTP\\s+)${status}\\b`, "i").test(reason ?? "")) {
            items.push({ label: "Tool-reported status", text: String(status) });
        }
        for (const diagnostic of [call?.failureEvidence?.diagnostic, call?.resultEvidence?.diagnostic]) {
            const gap = diagnosticGap(diagnostic);
            if (gap && !items.some(item => item.text === gap)
                && !(reason && /excluded for privacy|exceeded the saving limit|could not extract a readable reason|reason wasn.t saved/.test(reason))) {
                items.push({ label: null, text: gap });
            }
        }
        if (includeReturned) items.push(...returnedErrorGroups(call));
        if (screen) items.push(...interpretationItems(interpretation(call, outcome), { includeReturned, omitCallKind, call }));
        return items;
    }
    function callOperation(row) {
        const targets = row?.targets?.length ? row.targets : [row?.endpoint];
        const paths = [...new Set(targets.filter(target => typeof target?.path === "string")
            .map(target => [target.method, target.apiVersion, target.path].filter(Boolean).join(" ")))];
        return [row?.tool || "Tool not recorded", paths.length ? "Requested: " + paths.join("; ") : null].filter(Boolean).join(" \u00b7 ");
    }
    function shortCue(detail, code) {
        if (!detail) return null;
        const first = Array.from(detail.split("\n").find(Boolean)?.trim() ?? "");
        if (!first.length) return null;
        if (first.length <= 160) return first.join("");
        const prefix = first.slice(0, 157).join("").trimEnd();
        return prefix + "..." + (code != null && code !== "failure" && !prefix.includes(String(code)) ? ` (${code})` : "");
    }
    function returnedEntryLabel(call, entry) {
        const indexed = Number.isSafeInteger(entry.index) && entry.index >= 0;
        const label = indexed ? `Returned entry ${entry.index + 1}` : "Returned entry";
        if (indexed && !call.apiResults.some(other => other !== entry && other?.index === entry.index)) return label;
        return `${label} (saved item ${call.apiResults.indexOf(entry) + 1})`;
    }
    function entryCue(diagnostic, code, repeatedCode) {
        if (diagnostic?.message && !genericMessage(diagnostic)) {
            // The quoted filter is available in the exact reader; the position is enough for the card.
            const syntax = code === "BadRequest" && /^Syntax error:\s*character\s+['‘’](\S)['‘’]\s+is not valid at position (\d+)(?:\s+in\s+.+|\.?)$/iu.exec(diagnostic.message);
            if (syntax) return `Invalid ${syntax[1] === ":" ? "colon" : `character '${syntax[1]}'`} at position ${syntax[2]}.`;
            if (code === repeatedCode) return shortCue(diagnostic.message);
        }
        return shortCue(diagnosticSummary({ ...diagnostic, code, statusCode: null }), code);
    }
    // Keep parent calls and canonical entry rows; equal text/status is not an identity.
    function cardIssues(rows, apiRows, callFor) {
        const byParent = new Map(), groups = new Map();
        for (const row of apiRows ?? []) {
            if (!byParent.has(row.parentCallId)) byParent.set(row.parentCallId, []);
            byParent.get(row.parentCallId).push(row);
        }
        const hasDiagnostic = d => d?.version === 1 && (d.message || d.code != null || d.statusCode >= 400 || d.details?.length);
        for (const row of new Map((rows ?? []).map(row => [row.id, row])).values()) {
            const call = callFor(row), entries = [], failed = row.outcome === "failure", r = call?.resultEvidence;
            const parentCode = failed ? call?.failureEvidence?.diagnostic?.code ?? call?.failureEvidence?.code : r?.diagnostic?.code;
            for (const api of byParent.get(row.id) ?? []) {
                const entry = returnedResult(call, api);
                if (!entry) continue;
                const d = entry.errorDiagnostic;
                const conflict = d?.statusCode != null && api.status != null && d.statusCode !== api.status;
                if (!conflict && api.outcome !== "failure" && !entry.errorCode && !hasDiagnostic(d)) continue;
                const status = conflict ? `HTTP ${api.status}; diagnostic HTTP ${d.statusCode}`
                    : api.status != null ? `HTTP ${api.status}` : d?.statusCode != null ? `diagnostic HTTP ${d.statusCode}` : "Reported error";
                const offset = call.apiResults.indexOf(entry);
                const code = d?.code ?? entry.errorCode;
                entries.push({ row: api, offset, label: `${returnedEntryLabel(call, entry)} · ${status}`,
                    code, detail: entryCue(d, code, parentCode) });
            }
            entries.sort((a,b) => a.offset - b.offset);
            if (screen && row.outcome === "unknown" && !call?.completionEventId && !call?.completedAt && !entries.length) {
                // Calls from one chat share its read counters, so their explanation is shared too.
                const check = historyCheck(call);
                const key = JSON.stringify(["missing", row.tool, missingResultKind(call), check?.outcome ?? null, JSON.stringify(check?.rejection ?? check?.reasons ?? null)]);
                const group = groups.get(key) ?? { rows: [], missing: call, entries: [] };
                group.rows.push(row); groups.set(key, group);
                continue;
            }
            const resultIssue = !failed && r?.version === 1 && (r.applicationError === true || r.statusConflict || r.statusCode >= 400 || hasDiagnostic(r.diagnostic));
            if (!failed && !resultIssue && !entries.length) continue;
            const reason = failed ? failureReason(call, { contextual: true, includeReturned: false })
                : resultIssue ? completionReason(call, row.outcome, true, false) : null;
            const recordedCause = failed && Boolean(recordedCallCause(call, true));
            // Omit a code-only parent preview echoed by its own entry. Distinct reasons stay with their calls.
            const redundantCode = recordedCause && reason === parentCode && entries.some(entry => entry.code === parentCode);
            const invocation = call?.failureEvidence?.diagnostic;
            const separate = screen && recordedCause && ["result-error", "mcp-result-text"].includes(r?.diagnostic?.source)
                && ["recorded", "redacted"].includes(r.diagnostic.status) && distinctResultCause(call);
            const genericInvocation = separate && invocation?.source === "completion-error" && invocation.status === "recorded"
                && invocation.code === "ToolExecutionFailed" && invocation.message === "The tool call did not complete."
                && invocation.statusCode == null && !invocation.details?.length && !call.failureEvidence.messageSignal
                && [undefined, null, "failure", invocation.code].includes(call.failureEvidence.code);
            const resultDetail = separate ? "Result error: " + shortCue(separate, r.diagnostic.code) : null;
            const key = failed && !entries.length ? JSON.stringify(["reason", row.tool, recordedCause, reason, resultDetail, !!genericInvocation])
                : JSON.stringify(["call", row.id]);
            const group = groups.get(key) ?? { rows: [], detail: genericInvocation ? resultDetail : redundantCode ? null : shortCue(reason, parentCode)
                ?? (failed && entries.length ? "No separate failure reason was recorded." : null),
                ...(resultDetail && !genericInvocation && { resultDetail }), recordedCause, entries, resultIssue };
            group.rows.push(row); groups.set(key, group);
        }
        const failed = group => group.rows.every(row => row.outcome === "failure") && !group.entries.length;
        const groupOf = group => groupCall(group.rows.map(callFor));
        return [...groups.values()].map(({ missing, ...group }) => missing
            ? { ...group, detail: missingResultCue(groupOf(group), group.rows.length), recordedCause: false, resultIssue: false,
                message: name => missingResultMessage(groupOf(group), name, group.rows.length), tone: "unknown" }
            : failed(group) && !distinctResultCause(callFor(group.rows[0])) && failureMessage(groupOf(group), undefined, group.rows.length)
                ? { ...group, message: name => failureMessage(groupOf(group), name, group.rows.length), tone: "failure" }
                // A separate result error keeps its own lines; the call's recorded reason still says what the person can do.
                : { ...group, next: failed(group) && failureGuide(groupOf(group), group.rows.length)?.step
                    // No reason to explain, or the reasons are its entries': asking again can still repeat something.
                    || failedStep(group.rows.map(callFor), group.rows, group.entries.length) });
    }
    // What a recorded failure means and what the person can do. Known signals, codes, statuses and messages get their
    // own words; any other recorded reason is quoted as recorded, with what is still possible. Screen only.
    // The short name of each failure kind: the card's row, Analyze's failure reasons and their filter chip.
    // "not-recorded" only when the source's completion carried no error at all; WIRE's own exclusions say so instead.
    const failureKindTitles = {
        delivery: "Not delivered to Work IQ", "sign-in": "Sign-in needed", access: "Access refused", timeout: "Timed out",
        unavailable: "Service unreachable", "too-large": "Too large to return", throttled: "Throttled", "not-found": "Not found",
        invalid: "Rejected as invalid", service: "Service error", unknown: "Other error", withheld: "Error text withheld as sensitive",
        "not-kept": "Error text not kept", unreadable: "Error WIRE couldn’t read", "not-recorded": "No reason recorded",
    };
    // A failure's kind where the card and reader name it: said to be WIRE's name for it, without the status, which is the record's.
    function failureLabel({ kind, title }) { return kind === "unknown" ? title : `WIRE calls this ${title.replace(/ \(HTTP \d{3}\)$/, "")}`; }
    function failureKindTitle(kind) { return Object.hasOwn(failureKindTitles, kind) ? failureKindTitles[kind] : null; }
    function failureLimit(kind) { return kind === "access" ? "The error doesn’t say which permission was missing." : null; }
    // One failed call's place in "Why calls failed" and every failure reader: its kind, the row's words, and the code or
    // status it recorded as the person reads it. A missing reason is named by why it's missing, never guessed.
    function failureClass(call) {
        const guide = failureGuide(call), reading = recordedFailure(call);
        // A code names the error more precisely than the HTTP status that carried it; the status shows when no code was recorded.
        const display = (codes, status) => codes.length ? codes.join(" · ") : status != null ? `HTTP ${status}` : null;
        if (guide) {
            const code = display(guide.codes, guide.status), quote = guide.quote && Array.from(guide.quote);
            const title = guide.kind === "unknown" && quote ? `${guide.quoteOwner}“${quote.length <= 80 ? guide.quote : quote.slice(0, 77).join("").trimEnd() + "..."}”` : guide.title;
            return { kind: guide.kind, title, code: code && !title.includes(code) ? code : null, basis: guide.basis, requestId: guide.requestId };
        }
        const code = display(reading?.codes ?? [], reading?.status ?? null), message = reading?.message?.replace(/\s+/g, " ").trim();
        if (reading && (code || reading.signal || message || reading.mcpError)) {
            const quote = message && Array.from(message), short = quote && (quote.length <= 80 ? message : quote.slice(0, 77).join("").trimEnd() + "...");
            return { kind: "unknown", title: code || !short ? reading.signalText ?? failureKindTitles.unknown : `“${short}”`,
                code: code ?? (reading.mcpError ? `MCP error ${reading.mcpError}` : null), basis: "call", requestId: reading.requestId };
        }
            const kind = missingReason(call);
            return { kind, title: kind === "not-recorded" && sourceGaveNone(call) ? "Source gave no reason" : failureKindTitles[kind], code: null, basis: "call", requestId: reading?.requestId ?? null };
    }
    // Why a failed call has no readable reason, from what WIRE kept about its error; "not-recorded" only when the source sent none.
    function missingReason(call) {
        const evidence = call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
        const states = [evidence?.diagnostic?.status, evidence?.messageStatus, call?.resultEvidence?.diagnostic?.status];
            return states.includes("sensitive-excluded") ? "withheld" : states.includes("unsupported-format") ? "unreadable"
            : states.includes("size-excluded") || evidence && !evidence.diagnostic && (evidence.messageStatus === "text-excluded"
                || ["error-details-excluded", "result-content-excluded"].includes(evidence.reason)) ? "not-kept" : "not-recorded";
    }
    // Only a source that sent an error without text gave no reason. Otherwise all WIRE knows is that it has none.
    function sourceGaveNone(call) {
        const evidence = call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
        return !keptWords(call).some(word => word.text)
            && (evidence?.messageStatus === "not-supplied" || ["not-supplied", "recorded"].includes(evidence?.diagnostic?.status));
    }
    const missingReasonText = {
            withheld: "The source sent an error message, but WIRE left its text out because it was marked sensitive.",
            unreadable: "The source sent an error in a form WIRE couldn’t read, so its text wasn’t saved.",
            "not-kept": "The source sent an error message, but WIRE didn’t keep its text.",
            "not-recorded": "The source sent no message either; it only marked the call as failed.",
    };
    function failureGuide(call, calls = 1) {
        const evidence = call?.failureEvidence;
        if (!screen || evidence?.version !== 1) return null;
        const cause = failureCause(call, true, false), result = call?.resultEvidence?.version === 1 ? call.resultEvidence : null;
        const diagnostic = evidence.diagnostic?.version === 1 ? evidence.diagnostic : null;
        const typedStatus = [diagnostic?.statusCode, result?.statusConflict ? null : result?.statusCode].find(Number.isInteger) ?? null;
        const words = callWords(call), messages = words.map(word => word.text), ownWords = words[0]?.owner === "call";
        const text = messages.join("\n"), mcp = /\bMCP error (-?\d+)\b/i.exec(text)?.[1] ?? null;
        // A status the service answered with, quoted in the message ("HTTP 503 Service Unavailable", "failed with status 503"), is recorded evidence too.
        const ownStatus = typedStatus ?? (Number(/\b(?:HTTP|status)\s+([1-5]\d\d)\b/i.exec(text)?.[1] ?? NaN) || null);
        const codes = new Set([evidence.code, diagnostic?.code, ...(diagnostic?.details ?? []).map(part => part.code)]
            .filter(code => code != null && code !== "failure").map(String));
        // The entries the call returned with an error: what the service answered for each item it asked for.
        const entries = returnedErrors(call);
        if (!cause && typedStatus == null && !codes.size && !entries.length) return null;
        const signal = evidence.messageStatus === "text-excluded" ? evidence.messageSignal : null;
        // Copilot reported a delivery failure. A transport status doesn't identify the responder.
        const delivery = diagnostic?.source === "completion-error" && /^MCP request failed: Transport send error: Client error: HTTP 4\d\d\b/.test(messages[0] ?? "");
        const transport = diagnostic?.source === "completion-error"
            && /^(?:MCP server ['"][^'"]*['"]:\s*)?MCP request failed: Transport send error\b/.test(messages[0] ?? "");
        const classify = (text, status, codes) => {
            const has = pattern => pattern.test(text), code = (...names) => names.some(name => codes.has(name));
            return delivery ? "delivery"
            : signal === "workiq-sign-in-required" || has(/re-?authenticat|sign[ -]?in (?:again|required)/i) || status === 401 ? "sign-in"
            : signal === "access-denial" || has(/access (?:is )?denied|required permissions|not authori[sz]ed|forbidden|insufficient ?privileges/i) || status === 403
                || code("AccessDenied", "accessDenied", "ErrorAccessDenied", "Authorization_RequestDenied", "Forbidden") ? "access"
            : signal === "request-timeout" || mcp === "-32001" || [408, 504].includes(status) ? "timeout"
            // A 502 or 503 answer says the service couldn't be reached, even when its text mentions a connection timeout.
            : [502, 503].includes(status) ? "unavailable"
            : has(/took too long|timed? ?out\b|deadline exceeded/i) ? "timeout"
            : has(/proxy unavailable|service unavailable|transport send error|upstream connect|connection (?:refused|reset)|status 50[23]\b/i) ? "unavailable"
            : has(/too large|limited to \d+\s?[KMG]B/i) || status === 413 ? "too-large"
            : has(/too many requests|throttl|rate limit/i) || status === 429 ? "throttled"
            : signal === "mcp-server-path-not-found" || has(/not found|unknown path|no mcp server was found/i) || status === 404 ? "not-found"
            : has(/invalid (?:tool )?(?:arguments|request|input|parameter)|bad request|syntax error/i) || status === 400
                || code("BadRequest", "InvalidRequest", "invalidRequest") ? "invalid"
            : ["response-processing-error", "retrieval-stopped-error"].includes(signal) || status === 500
                || has(/an error occurred invoking|could not be completed|contact support|internal (?:server )?error/i)
                || code("InternalError", "InternalServerError", "PolicyUnavailable") ? "service" : "unknown";
        };
        const own = Boolean(cause) || ownStatus != null || codes.size > 0;
        let kind = own ? classify(text, ownStatus, codes) : "unknown", status = ownStatus, basis = "call";
        // The call's own record names no recognizable reason: what its returned entries answered is the recorded reason.
        // Their status counts only when every failing entry answered the same one.
        if (kind === "unknown" && entries.length) {
            const statuses = [...new Set(entries.map(entry => entry.status).filter(value => value != null))];
            const entryStatus = status ?? (statuses.length === 1 ? statuses[0] : null);
            const entryKind = classify([text, ...entries.map(entry => entry.message).filter(Boolean)].join("\n"), entryStatus,
                new Set([...codes, ...entries.map(entry => entry.code).filter(Boolean)]));
            if (entryKind !== "unknown" || !own) { kind = entryKind; status = entryStatus; basis = "returned-entry"; }
        }
        const subject = delivery || transport ? "Copilot" : call.tool?.startsWith("workiq-") ? "Work IQ" : "The tool", it = calls === 1 ? "the call" : "the calls";
        // Through Copilot's transport a 503 came from Work IQ's own address; in Work IQ's own error it came from a service Work IQ called.
        const workiq = call.tool?.startsWith("workiq-");
        const unavailable503 = transport ? (workiq ? "Work IQ’s service" : "The service") : `A service ${workiq ? "Work IQ" : "the tool"} relies on`;
        // Work IQ's own words without the transport prefix; codes and statuses it doesn't already say follow in parentheses.
        const first = messages[0]?.replace(/\s+/g, " ").trim();
        const plain = first?.replace(/^MCP server ['"][^'"]*['"]:\s*/i, "").replace(/^McpError:\s*/i, "")
            .replace(/^MCP error -?\d+:\s*/i, "").replace(/^Error:\s*(?:Error executing tool:\s*)?/i, "").trim();
        const entryCodes = basis === "returned-entry" ? [...new Set(entries.map(entry => entry.code).filter(Boolean))] : [];
        const refs = [mcp && `MCP error ${mcp}`, ...new Set([evidence.code, diagnostic?.code, ...entryCodes].filter(value => value != null && value !== "failure" && !first?.includes(value)).map(String)),
            status != null && !first?.includes(String(status)) && `HTTP ${status}`].filter(Boolean);
        // An entry's code or status stays the entry's beside words of the call's own.
        const entryRefs = basis === "returned-entry" ? refs.filter(ref => entryCodes.includes(ref) || ownStatus == null && ref === `HTTP ${status}`) : [];
        const ownRefs = refs.filter(ref => !entryRefs.includes(ref));
        const quoted = plain && sourceExcerpt(plain);
        const said = entries.find(entry => entry.message), several = new Set(entries.map(entry => entry.message)).size > 1, total = call.apiResults?.length ?? 0;
        const returnedReport = basis === "returned-entry" && !plain ? `${subject} returned an error for ${entries.length === total
            ? total === 1 ? "the entry it asked for" : `all ${total} entries it asked for` : `${entries.length} of the ${total} entries it asked for`}`
            + (said ? `${several ? `; ${said.fromDetail ? "a detail of " : ""}entry ${said.entry} says ` : said.fromDetail ? "; a detail of it says " : ": "}“${sourceExcerpt(said.message)}”` : "") + (refs.length ? ` (${refs.join(", ")})` : "") : null;
        const reported = returnedReport ?? (first && !ownWords ? `${ownGap(call)} ${saidElsewhere(words)}${ownRefs.length ? ` Recorded with it: ${ownRefs.join(", ")}.` : ""}` : first && cause && !cause.replace(/\s+/g, " ").includes(first.slice(0, 40)) ? cause.trim().replace(/[.!]$/, "")
            : plain ? `${subject} reported “${quoted}”${ownRefs.length ? ` (${ownRefs.join(", ")})` : ""}`
            // A status alone doesn't show who sent it.
            : refs.length ? `${refs.length === 1 && refs[0] === `HTTP ${status}` ? "Recorded" : `${subject} reported`} ${refs.join(", ")}${missingReason(call) === "not-recorded" ? "; no error message was recorded" : ""}` : `${subject} reported: ${cause}`);
        const after = calls === 1 && Number.isFinite(call.durationMs) && call.durationMs > 0 ? ` after ${secondsText(call.durationMs)}` : "";
        // Work IQ's own request ID is what its support asks for; without one, the call's start time is the next best reference.
        const reference = requestIdOf(call);
        const support = reference ? `request ID ${reference}` : `the time ${it} started, shown in Call details`;
        const meaning = {
            delivery: `Copilot couldn’t deliver ${it} to Work IQ, so Work IQ never ran ${calls === 1 ? "it" : "them"}. The transport error doesn’t identify which component responded or why.`,
            "sign-in": `${subject} needed you to sign in again when ${it} ran.`,
            access: `The service refused access to what ${it} asked for.`,
            timeout: `${subject} stopped waiting for the service to answer${after}.`,
            unavailable: status === 503 ? `${unavailable503} was unavailable (HTTP 503) when ${it} ran.`
                : `A service ${subject === "Copilot" ? "Work IQ" : subject} relies on couldn’t be reached when ${it} ran.`,
            "too-large": `What ${it} asked for was larger than the service returns.`,
            throttled: "The service turned the request away because too many requests were being made.",
            "not-found": `The service couldn’t find what ${it} asked for, such as an item, path or tool.`,
            invalid: "The service rejected the request Copilot sent as invalid.",
            service: `The service hit an error of its own while handling ${it}.`,
            unknown: "WIRE doesn’t recognize this error.",
        }[kind];
        const title = kind === "unavailable" && status === 503 ? "Service unavailable (HTTP 503)" : failureKindTitles[kind];
        // The one step for the card and the reader. Whatever helps with this kind of failure goes around the sentence about asking
        // again, and never replaces it.
        const { subject: asked = "call" } = call.advice ?? {}, lookup = repeatOf(call) === "lookup";
        const before = {
            delivery: "Check the Work IQ connector in the Copilot app.",
            "sign-in": "Sign in to Work IQ when Copilot asks.",
            access: asked === "item" ? "Ask the item’s owner or your administrator for access."
                : `Check your access to ${asked === "lookup" ? "this lookup" : "what this call asked for"}. If you should have access, report the tool, operation, time and error.`,
            unavailable: "Wait a while.",
            throttled: "Wait a few minutes.",
            "not-found": `Check that ${asked === "item" ? "the item" : "what this call asked for"} still exists.`,
        }[kind];
        const following = {
            timeout: lookup && "A narrower request, such as fewer items or a shorter period, is more likely to finish.",
            "too-large": lookup && "Ask for a smaller item or part of it.",
            "not-found": lookup && "Name it more precisely.",
            invalid: lookup && "Rephrase it if needed.",
            service: `If it keeps failing, report it to Work IQ support with ${support}.`,
            unknown: "The full error is in Call details.",
        }[kind];
        const step = call.advice?.support ? supportStep(call, reference, kind === "timeout" && following, calls) : [before, repeatSentence[repeatOf(call)], following].filter(Boolean).join(" ");
        const end = /[.!?]”?$/.test(reported) ? "" : ".";
        const quote = reported.startsWith(`${subject} reported “`) || first && !ownWords && !returnedReport ? quoted : null;
        const also = (ownWords ? missingRest(words[0]) + (words.length > 1 && saidElsewhere(words) ? ` ${saidElsewhere(words)}` : "") : "")
            + [!first && gapsOf(call, true), gapsOf(call, false)].filter(Boolean).map(text => ` ${text}`).join("")
            + (first && entryRefs.length ? ` ${entries.length === 1 ? "A returned entry" : "Its returned entries"} recorded ${entryRefs.join(", ")}.` : "");
        const quoteOwner = ownWords ? "" : words[0]?.owner === "detail" ? "Detail: " : "Result: ";
        // The card's one short line: the first words with whose they are, unless several have to be told apart.
        const line = quote && (ownWords || words.length === 1) ? `${quoteOwner || `${subject}: `}“${quote}”${ownWords ? also : missingRest(words[0])}` : reported + end + also;
        return { kind, title, step, line, quote, quoteOwner, refs, basis,
            status, codes: [...new Set([...codes, ...entryCodes])], requestId: reference ?? null, also,
            reported: reported + end + also, meaning, unknown: failureLimit(kind), why: `${reported}${end}${also} ${meaning}` };
    }
    // Failures whose reason WIRE didn't keep, and failures whose recorded reason it can explain or at least quote.
    function failureMessage(call, name = "This call", calls = 1) {
        if (returnedErrorSummary(call)) return null;
        const guide = failureGuide(call, calls);
        if (guide) return { what: `${name} failed.`, why: guide.why, next: guide.step };
        if (failureCause(call) || call?.resultEvidence?.statusCode != null || calls !== 1) return null;
        const reason = failureReason(call, { contextual: true, includeReturned: false });
        const why = reason === "WIRE could not extract a readable reason from the recorded error"
            || /^The tool reported a failure, but WIRE couldn’t read the error it sent/.test(reason)
            ? "The tool reported a failure, but WIRE couldn’t read the error it sent, so the reason wasn’t saved."
            : { "The source did not supply error details": "The tool reported a failure without giving a reason.",
                "The source did not supply a failure reason": "The tool reported a failure without giving a reason.",
                "The source supplied only a generic failure marker": "The tool reported only that it failed, without a reason.",
                "The source supplied only a generic failure message": "The tool reported only a generic failure message, without a reason.",
                "Error details excluded for privacy": "WIRE left the error out because it contained private or sensitive text.",
                "Error text excluded for privacy": "WIRE left the error out because it contained private or sensitive text.",
                "Error details exceeded the saving limit": "The error was too large for WIRE to save.",
                "Error text exceeded the saving limit": "The error was too large for WIRE to save." }[reason];
        if (!why) return null;
        return { what: `${name} failed.`, why,
            next: `WIRE can’t recover the reason from what it kept. The call’s details still show when it ran and what it requested. ${repeatSentence[repeatOf(call)]}` };
    }
    function returnedCoverage(call) {
        const result = call?.resultEvidence, retained = call?.apiResults?.length ?? 0;
        if (result?.version !== 1) return null;
        if (result.contentStatus === "partial") return { state: "partial", retained, supplied: null,
            text: `WIRE saved part of the response: ${retained} returned ${retained === 1 ? "entry" : "entries"}. The full total is unknown.` };
        if (Number.isSafeInteger(result.resultCount) && result.resultCount > retained) return {
            state: "bounded", retained, supplied: result.resultCount,
            text: `WIRE saved ${retained} of the ${result.resultCount} returned entries.`,
        };
        return null;
    }
    function callLabel(ordinal) {
        if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw new TypeError("Call labels require a retained positive ordinal.");
        return "Call #" + ordinal;
    }
    function callGroupLabel(ordinals) {
        if (!Array.isArray(ordinals) || !ordinals.length) throw new TypeError("Call groups require retained ordinals.");
        for (const ordinal of ordinals) callLabel(ordinal);
        const numbers = [...new Set(ordinals)].sort((a, b) => a - b), ranges = [];
        for (let i = 0; i < numbers.length; i++) {
            const first = numbers[i];
            let last = first;
            while (numbers[i + 1] === last + 1) last = numbers[++i];
            ranges.push("#" + first + (last === first ? "" : "\u2013" + last));
        }
        return numbers.length === 1 ? callLabel(numbers[0]) : "Calls " + ranges.join(", ");
    }
    function genericMessage(value) {
        return typeof value?.message === "string" && value.message.trim().toLowerCase() === "failure" && !value.details?.length;
    }
    function diagnosticDetails(value, { codeShown = false, statusShown = false } = {}) {
        if (value?.version !== 1) return [];
        const rows = [];
        if (!codeShown && value.code != null && value.code !== "failure") rows.push(["Recorded error code", String(value.code)]);
        if (!statusShown && value.statusCode != null) rows.push(["Tool-reported status", String(value.statusCode)]);
        if (value.message) rows.push(["Recorded error", value.message]);
        // Work IQ support asks for this ID whatever the failure, so Call details always shows it.
        if (typeof value.requestId === "string") rows.push(["Work IQ request ID", value.requestId]);
        for (const detail of value.details ?? []) {
            if (detail.code != null) rows.push(["Error detail code", String(detail.code)]);
            if (detail.statusCode != null) rows.push(["Tool-reported status", String(detail.statusCode)]);
            if (detail.message) rows.push(["Error detail", detail.message]);
        }
        const note = {
            redacted: "Identifying information was redacted.",
            "sensitive-excluded": "Error text was excluded for privacy.",
            "size-excluded": "Some error details exceeded the saving limit.",
            "unsupported-format": "WIRE could not extract all error details into readable text.",
            "not-supplied": "The source did not supply error details.",
        }[value.status];
        if (note) rows.push(["Error details", note]);
        if (genericMessage(value)) rows.push(["Error details", "The source supplied a generic failure message; no detailed cause was given."]);
        if (!rows.length && value.code === "failure") rows.push(["Error details", "The source supplied only a generic failure marker."]);
        return rows;
    }
    function resultDetails(value, { retainedResultCount, omitContent = false } = {}) {
        if (value?.version !== 1) return [];
        const rows = [];
        if (typeof value.applicationError === "boolean") rows.push(["Application result", value.applicationError
            ? "The tool returned an application error." : "The source marked the application result as non-error."]);
        if (Number.isInteger(value.statusCode)) rows.push(["Tool-reported status", String(value.statusCode)]);
        if (value.statusConflict) rows.push(["Conflicting reported statuses",
            `Structured result: ${value.statusConflict.structured}; text result: ${value.statusConflict.text}. Neither replaces the other.`]);
        if (Number.isSafeInteger(value.resultCount)) rows.push(["Returned result entries", Number.isSafeInteger(retainedResultCount) && retainedResultCount < value.resultCount
            ? `${value.resultCount} supplied; ${retainedResultCount} retained` : String(value.resultCount)]);
        const content = {
            "not-supplied": "The source did not supply result content.",
            "explicit-null": "The source returned no body.",
            "recorded-empty": "The source returned empty content.",
            "body-excluded": "Response bodies are excluded from activity retention.",
            "unsupported-format": "Result content was not in a supported format.",
            "size-excluded": "Result content exceeded the inspection limit.",
            partial: "Only complete returned entries before an unreadable part were retained. The total entry count is unknown.",
        }[value.contentStatus];
        const combinedAbsence = !omitContent && value.contentStatus === "not-supplied" && value.description?.status === "not-supplied";
        if (combinedAbsence) rows.push(["Result details", "The source did not supply result content or a description."]);
        else if (content && !omitContent) rows.push(["Result content", content]);
        const description = value.description;
        if (description?.version === 1) {
            if (description.text) rows.push(["Source description", description.text]);
            const note = {
                "not-supplied": "The source did not supply a description.", "explicit-null": "The source supplied a null description.",
                "recorded-empty": "The source description was empty.", redacted: "Identifying information was redacted from the description.",
                "sensitive-excluded": "Source description excluded for privacy.", "size-excluded": "Source description exceeded the saving limit.",
                "unsupported-format": "Source description was not in a supported format.",
            }[description.status];
            if (note && !combinedAbsence) rows.push(["Source description", note]);
        }
        return [...rows, ...diagnosticDetails(value.diagnostic)];
    }
    function completionReason(call, outcome, contextual = false, includeReturned = true) {
        const value = call?.resultEvidence;
        const completion = { success: "Tool completed", unknown: "Completion not recorded",
            partial: "Tool partly completed", other: "Tool reported another result", transport: "Tool connection failed" }[outcome];
        const partial = screen && outcome === "partial" && call?.reportedOutcome === "partial"
            ? "The call was saved as partial. That flag alone does not say which part completed."
                + (!call.completionEventId && !call.completedAt ? "\nNo completion event or end time is retained." : "") : null;
        const describe = text => [partial, contextual ? text : completion + "; " + text].filter(Boolean).join("\n");
        const problems = [];
        if (value?.version === 1) {
            const diagnostic = value.diagnostic?.version === 1 && diagnosticSummary(value.diagnostic)
                ? callDiagnosticSummary(call, value.diagnostic, value.statusCode) : "";
            if (value.applicationError === true) problems.push(contextual
                ? (diagnostic ? diagnostic + "\n" : "") + "The result reports an application error."
                : "the result reports an application error" + (diagnostic ? ": " + diagnostic : ""));
            else if (diagnostic) problems.push((contextual ? "" : "recorded error: ") + diagnostic);
            else if (genericMessage(value.diagnostic)) problems.push((contextual ? "The" : "the") + " source supplied only a generic failure message");
            if (value.statusConflict) problems.push(`${contextual ? "Reported" : "reported"} statuses disagree (${value.statusConflict.structured} and ${value.statusConflict.text})`);
        }
        const members = call?.apiResults ?? [], failed = members.filter(row => row.statusCode >= 400 || row.errorCode).length;
        const returned = includeReturned ? returnedErrorSummary(call) : null;
        if (includeReturned && failed && (!contextual || !returned)) problems.push(`${failed} of ${members.length} retained returned entries ${failed === 1 ? "reports" : "report"} an error`);
        if (returned) problems.push(returned);
        if (problems.length) return describe(problems.join("\n"));
        if (value?.version !== 1) return partial;
        if (Number.isInteger(value.statusCode)) return describe((contextual ? "Reported" : "reported") + " status " + value.statusCode);
        if (!includeReturned && members.length) return partial;
        if (Number.isSafeInteger(value.resultCount)) return describe(`${value.resultCount} returned result ${value.resultCount === 1 ? "entry" : "entries"}`
            + (value.resultCount > members.length ? ` (${members.length} retained)` : ""));
        if (contextual && value.contentStatus === "body-excluded") return partial;
        const content = ({
            "not-supplied": "result content was not supplied", "explicit-null": "no response body",
            "recorded-empty": "empty result content", "body-excluded": "response body excluded from retention",
            "unsupported-format": "result content format unsupported", "size-excluded": "result content exceeded the inspection limit",
        }[value.contentStatus] ?? "result details unavailable");
        return describe(contextual ? content[0].toUpperCase() + content.slice(1) : content);
    }
    function explainedEntries(layer, rows, callFor, { concise = false, contextual = false, includeReturned = true } = {}) {
        const summary = summarize(rows), ordinary = entries(layer, summary);
        if (!ordinary || layer !== "tool") return ordinary;
        const failures = new Map();
        for (const row of new Map(rows.map(row => [row.id, row])).values()) {
            if (row.outcome !== "failure") continue;
            const call = callFor(row), reason = failureReason(call, { contextual, includeReturned });
            const previous = failures.get(reason);
            failures.set(reason, { count: (previous?.count ?? 0) + 1, reasonOnly: Boolean(failureCause(call)) });
        }
        return ordinary.flatMap(entry => screen && entry.key !== "failure" ? (() => {
            const groups = new Map();
            for (const row of new Map(rows.filter(row => row.outcome === entry.key).map(row => [row.id, row])).values()) {
                const call = callFor(row), reason = completionReason(call, row.outcome, contextual, includeReturned)
                    ?? (row.outcome === "unknown" ? missingResultReason(call) : null);
                const reportedProblem = call?.resultEvidence?.version === 1 && (call.resultEvidence.statusConflict
                    || call.resultEvidence.statusCode >= 400 || diagnosticSummary(call.resultEvidence.diagnostic ?? {}))
                    || call?.apiResults?.some(result => result.statusCode >= 400 || result.errorCode
                        || result.errorDiagnostic?.version === 1 && diagnosticSummary(result.errorDiagnostic));
                const tone = call?.resultEvidence?.applicationError === true ? "failure" : reportedProblem ? "partial" : entry.key;
                const key = JSON.stringify([reason, tone]), previous = groups.get(key);
                groups.set(key, { ...entry, count: (previous?.count ?? 0) + 1, reason, tone,
                    icon: icon(tone), ...(concise && reason ? { reasonOnly: true } : {}) });
            }
            return [...groups.values()];
        })() : entry.key === "failure"
            ? [...failures].map(([reason, detail]) => ({ ...entry, count: detail.count, reason,
                ...concise ? { reasonOnly: detail.reasonOnly } : {} })) : [entry]);
    }
    function unit(layer, count) {
        return units[layer]?.[count === 1 ? 0 : 1] || "records";
    }
    function columnUnit(layer, count) {
        const name = unit(layer, count);
        return layer === "tool" ? name.replace(/^(Work IQ|recorded) tool /, "") : name;
    }
    function canInspect(layer, outcome) {
        return Object.hasOwn(units, layer) && layer !== "code-reference" && ["success", "failure", "transport"].includes(outcome);
    }
    function countLabel(layer, matching, total) {
        if (!Number.isSafeInteger(matching) || matching < 0) return "Result counts unavailable";
        if (total === undefined) return `${matching.toLocaleString()} ${unit(layer, matching)}`;
        if (!Number.isSafeInteger(total) || total < matching) return `${matching.toLocaleString()} matching ${unit(layer, matching)}; full-request count unavailable`;
        return `${matching.toLocaleString()} of ${total.toLocaleString()} ${unit(layer, total)} ${matching === 1 ? "matches" : "match"} this view`;
    }
    function heading(layer) {
        return { tool: "Tool completion", "reported-api": "API metadata from tool",
            "direct-request": "Recorded Graph requests", http: "Directly recorded HTTP",
            "code-reference": "Code references", "recorded-http": "Visible Graph status" }[layer];
    }
    function outcomeTitle(layer, model) {
        if (!Object.hasOwn(units, layer)) throw new TypeError("Result chart titles require a supported evidence layer.");
        const title = { tool: "Tool call results", "reported-api": "Returned result statuses",
            "direct-request": "Graph request-site status", "recorded-http": "Visible Graph statuses",
            http: "HTTP record results", "code-reference": "Code references" }[layer];
        return title;
    }
    function pathText(value) {
        const text = typeof value === "string" ? value : value?.path;
        return typeof text === "string" && text.length ? text : null;
    }
    function callPaths(call) {
        const args = call?.requestArgs ?? {};
        const targets = Array.isArray(args.entityUrls) && args.entityUrls.length ? args.entityUrls
            : [call?.requestedApiPath ?? args.functionUrl ?? args.actionUrl ?? args.entityUrl ?? args.parentUrl ?? args.path];
        return targets.map(pathText);
    }
    function returnedResult(call, row) {
        // Canonical result identities use the offset after metadata-only filtering,
        // not the optional (and potentially repeated) source result index.
        const metadata = (call?.apiResults ?? []).filter(value => value && typeof value === "object"
            && (Number.isSafeInteger(value.index) || Object.hasOwn(value, "statusCode") || Object.hasOwn(value, "status") || Object.hasOwn(value, "errorCode")));
        return metadata.find((_, offset) => row.id === `result:${JSON.stringify([row.parentCallId, offset])}`);
    }
    function returnedPath(call, row, { discovery = false } = {}) {
        const result = returnedResult(call, row);
        const explicit = result?.requestedApiPath ?? result?.path;
        if (explicit != null) return { path: pathText(explicit), source: "returned" };
        if (row.endpoint?.id === "operation:divergent-result-target") return { path: null, source: "unattributed" };
        if (discovery) return { path: null, source: "missing" };
        const paths = callPaths(call);
        return paths.length === 1 && paths[0] !== null
            ? { path: paths[0], source: "call" }
            : { path: null, source: paths.length > 1 ? "unattributed" : "missing" };
    }
    function inheritsCallService(call, row, parent) {
        const callService = parent?.serviceAssociation, resultService = row?.serviceAssociation;
        // Equal names do not make an independently returned target redundant.
        return typeof parent?.id === "string" && row?.parentCallId === parent.id
            && Boolean(returnedResult(call, row)) && returnedPath(call, row).source === "call"
            && callService?.layer === "tool" && resultService?.layer === "reported-api"
            && [callService, resultService].every(value => value.status === "identified"
                && value.basis === "recorded-target" && value.services.length === 1 && value.gaps.length === 0)
            && callService.services[0] === resultService.services[0]
            && typeof parent.endpoint?.path === "string" && row.endpoint?.id === parent.endpoint.id;
    }
    // WIRE's counted facts about failed calls (lib/failure-facts.mjs), as short screen sentences. Counts only; no cause.
    const failedAs = {
        timeout: "timed out", access: "were refused access", "sign-in": "needed sign-in", unavailable: "couldn’t reach the service",
        "too-large": "asked for more than the service returns", throttled: "were throttled", "not-found": "found nothing at their targets",
        invalid: "were rejected as invalid", service: "hit a service error", delivery: "weren’t delivered to Work IQ",
        unknown: "failed with this error", withheld: "failed with their error text withheld as sensitive",
        "not-kept": "failed with error text WIRE didn’t keep", unreadable: "failed with an error WIRE couldn’t read",
        "not-recorded": "failed without the source giving a reason",
    };
    function share(part, whole) {
        const value = part * 100 / whole;
        return `${Number.isInteger(value) ? value : value < 0.1 ? "<0.1" : value.toFixed(1)}%`;
    }
    function runCompletion(facts) {
        const calls = facts?.version === 1 ? facts.calls : null;
        if (!calls?.total) return null;
        return `Tool calls completed in this request: ${share(calls.completed, calls.total)} (${calls.completed.toLocaleString()} of ${calls.total.toLocaleString()}).`;
    }
    function failureFacts(facts, toolCallIds, { day = value => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" }), added = () => {} } = {}) {
        if (facts?.version !== 1 || !toolCallIds?.length) return null;
        const entry = facts.failures.find(item => toolCallIds.every(id => item.toolCallIds.includes(id)));
        if (!entry) return null;
        const lines = [], n = toolCallIds.length, tool = entry.tool ?? "this tool", count = value => value.toLocaleString();
        const seconds = entry.durationsMs.map(secondsValue);
        if (n > 1 && seconds.length === n) lines.push(`They ran for ${seconds.slice(0, -1).join(", ")} and ${seconds.at(-1)} seconds.`);
        const others = entry.sameToolHere.calls - n, done = entry.sameToolHere.completed;
        if (others === 1) lines.push(`The other ${tool} call in this request ${done ? "completed" : "didn’t complete"}.`);
        else if (others > 1) lines.push(done === others ? `${others === 2 ? "Both" : `All ${count(others)}`} other ${tool} calls in this request completed.`
            : done ? `${count(done)} of the ${count(others)} other ${tool} calls in this request completed.`
            : others === 2 ? `Neither of the other 2 ${tool} calls in this request completed.`
            : `None of the ${count(others)} other ${tool} calls in this request completed.`);
        const seen = entry.recurrence, many = failedAs[entry.kind] ?? failedAs.unknown;
        const since = facts.retainedFrom ? ` since ${day(facts.retainedFrom)}` : "";
        if (seen.failed > n) {
            const from = day(seen.firstAt), to = day(seen.lastAt), requests = seen.interactions ?? seen.interactionsAtLeast;
            if (!seen.interactions) requests ? added("at least ") : added("an unknown number of", "0");
            const inRequests = requests ? `${seen.interactions ? "" : "at least "}${count(requests)} ${requests === 1 ? "request" : "requests"}` : "an unknown number of requests";
            lines.push(`Of the ${tool} calls WIRE kept${since}, ${share(seen.failed, seen.toolCalls)} (${count(seen.failed)} of ${count(seen.toolCalls)}) ${many}, in ${inRequests}${from === to ? ` on ${from}` : ` from ${from} to ${to}`}.`);
        } else if (seen.toolCalls > n) {
            const rest = seen.toolCalls - n;
            lines.push(rest === 1 ? `WIRE found no recorded match for this failure in the one other ${tool} call WIRE kept${since}.`
                : `WIRE found no recorded match for this failure among the other ${count(rest)} ${tool} calls WIRE kept${since}.`);
        }
        return lines.length ? lines : null;
    }
    // Further counted facts about a failure group, each under its own lead, and only where WIRE has the fact.
    // `moment` writes a start with its date and time zone. `added` is told what a sentence says that isn't counted against an answer's room
    // for failures, and what it says that in place of, as it's written: no reader has to find those words again, in any language.
    function failureInsights(facts, toolCallIds, { day = value => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" }), moment = value => new Date(value).toLocaleString(), added = () => {} } = {}) {
        if (facts?.version !== 1 || !toolCallIds?.length) return [];
        const entry = facts.failures.find(item => toolCallIds.every(id => item.toolCallIds.includes(id)));
        if (!entry) return [];
        const out = [], n = toolCallIds.length, tool = entry.tool ?? "this tool", count = value => value.toLocaleString();
        const since = facts.retainedFrom ? ` since ${day(facts.retainedFrom)}` : "";
        const these = n > 1 ? "these" : "this one", calls = value => `${tool} ${value === 1 ? "call" : "calls"}${entry.operation ? ` to ${entry.operation}` : ""}`;
        const later = entry.laterInChat, anchor = entry.toolCallIds.length > 1 ? "the first failed call in this group" : "the failed call";
        // The exact start of the earliest completed match, and the rounded gap to it when WIRE has both times.
        const [started, ended] = later?.runSpan?.split("/") ?? [later?.laterCallStarted], gap = later?.gapMs ?? later?.laterCallStartAfterMs;
        const startOf = many => {
            if (!started) return "";
            // Its own finish, or that WIRE doesn’t know it: a start alone gets read as the finish.
            const finish = ended ? ` That ${many ? "earliest" : "later"} call finished ${moment(ended)}.` : ` WIRE doesn’t know when that ${many ? "earliest" : "later"} call finished.`;
            added(finish);
            return ` ${many ? "Of the later matching calls that completed, the earliest start was" : "It started"} ${moment(started)}`
                + (Number.isFinite(gap) ? `, about ${elapsed(gap)} after ${anchor} started.` : ".") + finish;
        };
        // Several failures: a call that completed between them says nothing about the last one.
        const between = started && entry.toolCallIds.length > 1 && later.completedAfterAll === false
            ? " No call that started after the last failure in this group completed." : "";
        if (entry.laterOperationUnknown) {
            const known = later?.confirmed ? `At least one later ${calls(1)} ${later.completionConfirmed ? "completed" : "was recorded"}.${startOf(false)}${between} ` : "";
            out.push({ key: "later", lead: "Later in this chat", text: known + "A missing path prevents WIRE from checking every later call to the same tool against this operation." });
        } else if (later) {
            const repeats = later.repeats ?? 0, m = later.calls - repeats, k = later.completed;
            const path = later.sameTarget ? ", on the same path" : "";
            const others = `later ${calls(m)}${repeats ? " outside this group" : ""}`, part = `${share(k, m)} (${count(k)} of ${count(m)}) of the ${others}`;
            // Only an explicit false says that every one of those results is known; older facts don't have it.
            const known = later.unknownResults === false;
            const rest = !m ? (repeats ? `WIRE recorded no ${others}` : `WIRE kept no later ${calls(1)}`)
                : m === 1 ? (k ? `${repeats ? "One" : "A"} ${others} completed${path}` : known ? `The one ${others} didn’t complete either` : `WIRE didn’t record the one ${others} as completed`)
                : !k ? (known ? `None of the ${count(m)} ${others} completed` : `WIRE recorded no completed call among the ${count(m)} ${others}`)
                : known ? `${part} completed${path}` : `WIRE recorded ${part} as completed${path}`;
            const whole = entry.toolCallIds.length, after = later.startedAfterFailure
                ? `${share(later.startedAfterFailure, whole)} (${count(later.startedAfterFailure)} of ${count(whole)}) of the calls in this request’s failure group started after another call in the group had failed. ` : "";
            const text = `${after}${rest}.` + (k ? startOf(k > 1) + between : "");
            out.push({ key: "later", lead: "Later in this chat", text });
        }
        // The first match for each failure can itself have failed, even in this group.
        // The start and finish above belong to the earliest match that completed.
        if (out.length && entry.firstMatches?.length) {
            const many = entry.toolCallIds.length > 1;
            const only = !many && later?.calls === 1 && later.sameTarget && entry.firstMatches[0].outcome;
            const comparisons = entry.firstMatches.map(({ count, outcome, path, order }) => {
                const result = !outcome ? "unclear" : outcome === "success" ? "completed" : outcome === "failure" ? "failed" : "outcome unknown";
                const target = path === "unknown" ? "path unknown" : path && `${path} recorded path`;
                const start = !order ? null : order === "unknown" ? "failed call’s end unknown"
                    : `started ${order === "at" ? "when" : order} the failed call ended`;
                if (only) return order === "unknown" ? "WIRE doesn’t know when the failed call ended." : `It ${start}.`;
                const detail = [target, start].filter(Boolean).join(", ");
                return `${many ? `${count} ` : ""}${result}${detail ? ` (${detail})` : ""}`;
            });
            const note = only ? ` ${comparisons[0]}` : ` ${many ? "First match per failed call" : "First match"}: ${comparisons.join("; ")}.`;
            added(note);
            out[0].text += note;
        }
        const args = entry.arguments;
        if (args?.completed && (args.onlyFailed.length || args.sameAsCompleted !== null)) {
            const c = args.completed;
            out.push({ key: "arguments", lead: "Arguments", text: args.onlyFailed.length ? `${c === 1 ? `The one completed ${calls(1)} WIRE kept${since} didn’t ask for`
                    : `None of the ${count(c)} completed ${calls(c)} WIRE kept${since} asked for`} ${list(args.onlyFailed.map(argumentLabel))}; ${n > 1 ? "these did" : "this one did"}.`
                : c === 1 ? `The one completed ${calls(1)} WIRE kept${since} asked for ${args.sameAsCompleted ? "the same" : "different"} fields and arguments ${args.sameAsCompleted ? "as" : "from"} ${these}${args.sameAsCompleted ? ", with its own values" : ""}.`
                : args.sameAsCompleted ? `${share(args.sameAsCompleted, c)} (${count(args.sameAsCompleted)} of ${count(c)}) of the completed ${calls(c)} WIRE kept${since} asked for the same fields and arguments as ${these}, with their own values.`
                : `None of the ${count(c)} completed ${calls(c)} WIRE kept${since} asked for exactly the same fields and arguments as ${these}.` });
        }
        const timing = entry.durations;
        if (timing && timing.calls > entry.durationsMs.length) {
            const timedOthers = timing.calls - entry.durationsMs.length;
            const others = entry.recurrence.toolCalls - entry.toolCallIds.length;
            const comparison = entry.durationsMs.length < entry.toolCallIds.length ? "the longest timed call in this group" : these;
            const longest = timing.longestCompletedMs == null ? "" : `, the longest for ${secondsText(timing.longestCompletedMs)}`;
            let text;
            if (timing.longerCompleted) {
                const fraction = `${share(timing.longerCompleted, timing.calls)} (${count(timing.longerCompleted)} of ${count(timing.calls)})`;
                const subject = timing.calls < entry.recurrence.toolCalls
                    ? `WIRE has durations for ${count(timing.calls)} of the ${count(entry.recurrence.toolCalls)} ${tool} calls${since}. Of those, ${fraction}`
                    : `${fraction} of the ${tool} calls WIRE kept${since}`;
                text = `${subject} ran longer than ${comparison} and still completed${longest}.`;
            } else {
                const subject = timedOthers < others
                    ? `WIRE has durations for ${count(timedOthers)} of the ${count(others)} other ${tool} calls${since}. None of those`
                    : others === 1 ? `No other ${tool} call WIRE kept${since}` : `None of the ${count(others)} other ${tool} calls WIRE kept${since}`;
                text = `${subject} ran longer than ${comparison} and completed.`;
            }
            out.push({ key: "durations", lead: "Timing", text });
        }
        return out;
    }
    function elapsed(ms) {
        const minutes = Math.round(ms / 60000), hours = Math.round(ms / 3600000), days = Math.round(ms / 86400000);
        const unit = (value, name) => `${value.toLocaleString()} ${name}${value === 1 ? "" : "s"}`;
        return ms < 59500 ? secondsText(ms) : minutes < 60 ? unit(minutes, "minute")
            : hours < 48 ? unit(hours, "hour") : unit(days, "day");
    }
    function argumentLabel(name) {
        const [kind, key, field] = name.split(":");
        return kind === "field" ? `${field} in ${key}` : kind === "parameter" ? key : `the ${key} argument`;
    }
    function list(values) {
        return values.length < 3 ? values.join(" or ") : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;
    }
    // What a failed call actually recorded, for every reader of it (card, reader, analytics, the Copilot plugin).
    // "failure" is Copilot's generic "the tool failed" marker, not a code the service returned, so it is never a code here.
    const failureSignals = {
        "mcp-server-path-not-found": "Work IQ couldn’t find the requested MCP server",
        "retrieval-stopped-error": "Retrieval stopped with an error; the source gave no reason",
        "response-processing-error": "Work IQ couldn’t process the response",
        "workiq-sign-in-required": "Sign-in was required",
        "access-denial": "Access was denied",
        "request-timeout": "The request timed out (MCP -32001)",
    };
    function recordedFailure(call) {
        const evidence = call?.failureEvidence?.version === 1 ? call.failureEvidence : null;
        if (!evidence) return null;
        const diagnostic = evidence.diagnostic?.version === 1 ? evidence.diagnostic : null;
        const result = call?.resultEvidence?.version === 1 ? call.resultEvidence : null;
        const text = [diagnostic?.message, result?.diagnostic?.message].filter(value => typeof value === "string").join("\n");
        const status = [diagnostic?.statusCode, result?.statusConflict ? null : result?.statusCode].find(Number.isInteger) ?? null;
        const real = code => code != null && code !== "failure";
        const codes = [...new Set([evidence.code, diagnostic?.code].filter(real).map(String))];
        const returned = [...new Map((Array.isArray(call.apiResults) ? call.apiResults : [])
            .filter(entry => real(entry?.errorCode) || Number.isInteger(entry?.statusCode) && entry.statusCode >= 400)
            .map(entry => [JSON.stringify([entry.statusCode ?? null, real(entry.errorCode) ? String(entry.errorCode) : null]),
                { status: Number.isInteger(entry.statusCode) ? entry.statusCode : null, code: real(entry.errorCode) ? String(entry.errorCode) : null }])).values()];
        const mcpError = /\bMCP error (-?\d+)\b/i.exec(text)?.[1] ?? null;
        const signal = evidence.messageSignal ?? null;
        // The call's own message, or null: what a detail or the result says is never put here. A message kept from a partly saved error is still the call's.
        const message = diagnostic && diagnostic.status !== "sensitive-excluded" ? diagnostic.message : null;
        const elsewhere = keptWords(call).filter(word => !word.entry && word.owner !== "call");
        // A returned entry adds what the call itself didn't say: its code when not already listed, its HTTP status when it differs.
        const parts = [codes.length && `error code ${codes.join(", ")}`, mcpError && `MCP error ${mcpError}`, status != null && `HTTP ${status}`,
            ...new Set(returned.map(entry => ({ code: entry.code && !codes.includes(entry.code) ? entry.code : null, status: entry.status !== status ? entry.status : null }))
                .filter(entry => entry.code || entry.status != null)
                .map(entry => `a returned entry with ${[entry.code, entry.status != null && `HTTP ${entry.status}`].filter(Boolean).join(", ")}`)),
            ...new Set(elsewhere.filter(word => word.code && !codes.includes(word.code) || word.status !== null && word.status !== status)
                .map(word => `${{ detail: "a detail of its error", result: "its result", "result-detail": "a detail of its result’s error" }[word.owner]} with ${[word.code, word.status !== null && `HTTP ${word.status}`].filter(Boolean).join(", ")}`))].filter(Boolean);
        const requestId = [diagnostic?.requestId, result?.diagnostic?.requestId,
            ...(Array.isArray(call.apiResults) ? call.apiResults : []).map(entry => entry?.errorDiagnostic?.requestId)].find(value => typeof value === "string") ?? null;
        const said = !message && elsewhere.some(word => word.text) ? ` ${ownGap(call)} ${saidElsewhere(callWords(call))}` : "";
        const summary = (parts.length ? `Recorded ${parts.join("; ")}.${said}`
            : failureSignals[signal] ? `${failureSignals[signal]}. No error code was recorded.`
            : message ? "No error code was recorded; the recorded message is the only detail."
            : said ? `No error code was recorded.${said}`
            : `No error code was recorded. ${missingReason(call) === "not-recorded" && !sourceGaveNone(call) ? "WIRE has no error message for this call." : missingReasonText[missingReason(call)]}`)
            + (requestId ? ` Work IQ request ID for support: ${requestId}.` : "");
        return { codes, status, returned, mcpError, requestId, signal, signalText: failureSignals[signal] ?? null, message,
            // With no words anywhere, the call's own error text that WIRE left out says why, or else its result's.
            messageStatus: !message && !elsewhere.some(word => word.text) && keptWords(call).find(word => word.gap && !word.entry)?.gap || (diagnostic?.status ?? evidence.messageStatus ?? null), codeRecorded: codes.length > 0, summary };
    }
    return { labels, icon, selection, filterValue, summarize, valid, entries, countedExecution, toolCardOutcome, failureReason, recordedFailure, failureGuide, failedStep, failureClass, failureKindTitle, failureLimit, failureLabel, runCompletion, failureFacts, failureInsights, keptWords, groupCall, repeatOf, repeatSentence, stoppedStep, missingResultKind, missingResultReason, historyCheck, checkRejection, unreadableReasons, failureMessage, recordedCallCause, diagnosticDetails, resultDetails, explainedEntries, callLabel, callGroupLabel, callReasonItems, cardIssues, entryCue, callOperation, returnedErrorGroups, returnedCoverage, interpretation, interpretationItems, validateInterpretation, unit, columnUnit, canInspect, countLabel, heading, outcomeTitle, pathText, callPaths, returnedResult, returnedEntryLabel, returnedPath, inheritsCallService, layers: Object.keys(units) };
}
