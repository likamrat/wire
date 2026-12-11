// Copilot's own facts about a Work IQ call and the chat it ran in, as Copilot recorded them.
// Recorded (screened) facts are kept apart from the plain-language readings derived from them.
// A call or chat without the field was read before WIRE kept these facts ("not kept"); a kept
// value of `not-recorded` (or a null fact) means Copilot's record didn't hold it. Missing is never zero.

// Self-contained so the standalone renderer can serialize it (lib/render.mjs).
export function createCopilotFacts() {
    const COPILOT_CALL_FACTS_VERSION = 1;
    const CHAT_SETUP_VERSION = 1;

    const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
    const code = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(value) ? value : null;
    const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const countText = value => typeof value === "string" && /^(?:0|[1-9]\d{0,14})$/.test(value) ? count(Number(value)) : null;
    const REASONING_EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

    // The telemetry keys WIRE reads. Spill IDs, tool sources and other telemetry stay unread.
    const COPILOT_TELEMETRY_KEYS = Object.freeze({
        properties: ["largeOutputWrittenToFile", "largeOutputOriginalSizeBytes", "failure_category", "failure_stage"],
        metrics: ["large_output_threshold_bytes", "context_token_limit", "context_current_tokens"],
    });

    // Screens a completion's telemetry block to the facts WIRE keeps. Never any text from the result.
    function recordedCallFacts(telemetry) {
        const properties = plain(telemetry?.properties) ? telemetry.properties : {};
        const metrics = plain(telemetry?.metrics) ? telemetry.metrics : {};
        const facts = {};
        if (properties.largeOutputWrittenToFile === "true") {
            const originalBytes = countText(properties.largeOutputOriginalSizeBytes);
            facts.savedToFile = { originalBytes };
        }
        const limit = count(metrics.large_output_threshold_bytes);
        if (limit !== null) facts.largeResultLimitBytes = limit;
        const contextLimit = count(metrics.context_token_limit), contextTokens = count(metrics.context_current_tokens);
        if (contextLimit !== null) facts.contextTokenLimit = contextLimit;
        if (contextTokens !== null) facts.contextTokens = contextTokens;
        const category = code(properties.failure_category), stage = code(properties.failure_stage);
        if (category || stage) facts.failure = { category, stage };
        return { version: COPILOT_CALL_FACTS_VERSION, status: Object.keys(facts).length ? "recorded" : "not-recorded", ...facts };
    }

    // A kept value read back: only well-formed facts survive, so an older or damaged value can't show as a number.
    function keptCallFacts(value) {
        if (!plain(value) || value.version !== COPILOT_CALL_FACTS_VERSION || !["recorded", "not-recorded"].includes(value.status)) return null;
        const facts = {};
        if (plain(value.savedToFile)) facts.savedToFile = { originalBytes: count(value.savedToFile.originalBytes) };
        for (const key of ["largeResultLimitBytes", "contextTokenLimit", "contextTokens"]) if (count(value[key]) !== null) facts[key] = value[key];
        if (plain(value.failure) && (code(value.failure.category) || code(value.failure.stage))) {
            facts.failure = { category: code(value.failure.category), stage: code(value.failure.stage) };
        }
        return { version: COPILOT_CALL_FACTS_VERSION, status: Object.keys(facts).length ? "recorded" : "not-recorded", ...facts };
    }

    // The chat's start record: the Copilot version and effort setting it started with. Model switches aren't read.
    function recordedChatSetup(start) {
        const version = typeof start?.copilotVersion === "string" && /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(start.copilotVersion) ? start.copilotVersion : null;
        const effort = REASONING_EFFORTS.has(start?.reasoningEffort) ? start.reasoningEffort : null;
        return { version: CHAT_SETUP_VERSION, copilotVersion: version, reasoningEffort: effort };
    }

    function keptChatSetup(value) {
        if (!plain(value) || value.version !== CHAT_SETUP_VERSION) return null;
        return recordedChatSetup(value);
    }

    const CATEGORY_TEXT = { server_error: "Server error", transport_failure: "Network failure", timeout: "Timed out",
        auth_required: "Sign-in needed", cancelled: "Cancelled", canceled: "Cancelled" };
    const STAGE_TEXT = { invoke: "during the call", reauth: "during sign-in again", connect: "while connecting" };
    const words = value => value.replaceAll("_", " ");
    const capital = value => value.charAt(0).toUpperCase() + value.slice(1);

    // Copilot's own failure type and step in plain words, for example "Server error, during the call".
    // It sits beside WIRE's failure kind; it never replaces it.
    function copilotFailureText(failure) {
        if (!failure || (!failure.category && !failure.stage)) return null;
        const type = failure.category ? CATEGORY_TEXT[failure.category] ?? capital(words(failure.category)) : "Failed";
        const step = failure.stage ? STAGE_TEXT[failure.stage] ?? `at step “${words(failure.stage)}”` : null;
        return step ? `${type}, ${step}` : type;
    }

    const EFFORT_TEXT = { xhigh: "extra high" };
    const effortText = effort => effort ? EFFORT_TEXT[effort] ?? effort : null;

    // Plain wording shared by the reader and the WIRE agent's answers.
    function sizeText(bytes) {
        if (!Number.isSafeInteger(bytes)) return null;
        if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    const FAILURE_PHRASE = { server_error: "a server error", transport_failure: "a network failure", timeout: "a timeout",
        auth_required: "that sign-in was needed", cancelled: "a cancellation", canceled: "a cancellation" };
    const STAGE_PHRASE = { invoke: "during the call", reauth: "while signing in again", connect: "while connecting" };
    const copilotFacts = Object.freeze({
        // The call row: what happened, in a few words.
        largeResult: reading => `Large${sizeText(reading.originalBytes) ? ` (${sizeText(reading.originalBytes)})` : ""} · the AI got it as a file instead of reading it in the chat`,
        // One level deeper: why, and why it matters.
        whyFile: reading => `Copilot puts results over ${sizeText(reading.largeResultLimitBytes) ?? "its size limit"} in a file instead of in the chat. When that happens, the AI sometimes fetches the same data again.`,
        chatFullness: reading => Number.isSafeInteger(reading.contextTokens) && Number.isSafeInteger(reading.contextTokenLimit) && reading.contextTokenLimit > 0
            ? `${(reading.contextTokens / reading.contextTokenLimit * 100).toFixed(1)}% (${reading.contextTokens.toLocaleString("en-US")} of ${reading.contextTokenLimit.toLocaleString("en-US")} tokens) when this call finished`
            : null,
        // Beside WIRE's own failure kind, never replacing it.
        failureSentence: failure => {
            if (!failure?.category && !failure?.stage) return null;
            const what = failure.category ? FAILURE_PHRASE[failure.category] ?? `“${words(failure.category)}”` : "a failure";
            const when = failure.stage ? STAGE_PHRASE[failure.stage] ?? `at step “${words(failure.stage)}”` : "";
            return `Copilot recorded ${what}${when ? ` ${when}` : ""}`;
        },
        failureRecord: failure => [failure?.category && `${CATEGORY_TEXT[failure.category] ?? capital(words(failure.category))} (${failure.category})`,
            failure?.stage && `${STAGE_TEXT[failure.stage] ?? `step “${words(failure.stage)}”`} (${failure.stage})`].filter(Boolean).join(", "),
        notRecorded: "Copilot didn't record these details for this call.",
        notKept: "Not kept: WIRE saved this call before it kept these details. They're added from the chat's history while it's still on this computer.",
        effort: setup => !setup?.kept ? "Effort not kept" : setup.reasoningEffort ? `${capital(effortText(setup.reasoningEffort))} effort` : "Effort not recorded",
    });

    // The reading every surface shows (reader, cards, filters, agent tools, reports): one projection.
    // `kept: false` means WIRE read this call before it kept Copilot's facts.
    function callFactsReading(call) {
        const facts = keptCallFacts(call?.copilotFacts);
        if (!facts) return { kept: false };
        const reading = {
            kept: true, recorded: facts.status === "recorded",
            savedToFile: Boolean(facts.savedToFile),
            originalBytes: facts.savedToFile?.originalBytes ?? null,
            largeResultLimitBytes: facts.largeResultLimitBytes ?? null,
            contextTokens: facts.contextTokens ?? null,
            contextTokenLimit: facts.contextTokenLimit ?? null,
            copilotFailure: facts.failure ? { category: facts.failure.category, stage: facts.failure.stage, text: copilotFailureText(facts.failure) } : null,
        };
        // The reader's own sentences, so the WIRE agent answers in the same words.
        reading.plain = {
            largeResult: reading.savedToFile ? copilotFacts.largeResult(reading) : null,
            whyFile: reading.savedToFile ? copilotFacts.whyFile(reading) : null,
            chatFullness: copilotFacts.chatFullness(reading),
            copilotFailure: copilotFacts.failureSentence(reading.copilotFailure),
        };
        return reading;
    }

    function chatSetupReading(record) {
        const setup = keptChatSetup(record?.chatSetup);
        if (!setup) return { kept: false, effort: copilotFacts.effort({ kept: false }) };
        const reading = { kept: true, copilotVersion: setup.copilotVersion, reasoningEffort: setup.reasoningEffort, effortText: effortText(setup.reasoningEffort) };
        return { ...reading, effort: copilotFacts.effort(reading) };
    }
    return { COPILOT_CALL_FACTS_VERSION, CHAT_SETUP_VERSION, COPILOT_TELEMETRY_KEYS, recordedCallFacts, keptCallFacts, recordedChatSetup, keptChatSetup,
        copilotFailureText, effortText, sizeText, words: copilotFacts, call: callFactsReading, chat: chatSetupReading };
}

const facts = createCopilotFacts();
export const { COPILOT_CALL_FACTS_VERSION, CHAT_SETUP_VERSION, COPILOT_TELEMETRY_KEYS, recordedCallFacts, keptCallFacts, recordedChatSetup, keptChatSetup,
    copilotFailureText, effortText, sizeText } = facts;
export const copilotFacts = facts.words, callFactsReading = facts.call, chatSetupReading = facts.chat;
