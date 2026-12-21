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

    // Copilot's per-request experiment signal on the model request behind a call (its `rte` field: the service's
    // treatment or eligibility header). Copilot records `false` when the header was missing too, so "off" never means
    // "not in an experiment", and Copilot never records which experiment. An absent field keeps no value.
    const EXPERIMENT_SIGNALS = new Set(["on", "off-or-not-reported"]);
    const experimentSignal = rte => rte === true ? "on" : rte === false ? "off-or-not-reported" : null;

    // Screens a completion's telemetry block to the facts WIRE keeps. Never any text from the result.
    // The experiment signal sits beside them and doesn't count toward whether Copilot recorded these details.
    function recordedCallFacts(telemetry, rte) {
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
        const signal = experimentSignal(rte);
        return { version: COPILOT_CALL_FACTS_VERSION, status: Object.keys(facts).length ? "recorded" : "not-recorded", ...facts,
            ...(signal ? { experimentSignal: signal } : {}) };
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
        return { version: COPILOT_CALL_FACTS_VERSION, status: Object.keys(facts).length ? "recorded" : "not-recorded", ...facts,
            ...(EXPERIMENT_SIGNALS.has(value.experimentSignal) ? { experimentSignal: value.experimentSignal } : {}) };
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
        if (!Number.isSafeInteger(bytes) || bytes < 0) return null;
        if (bytes < 1024) return `${bytes.toLocaleString("en-US")} ${bytes === 1 ? "byte" : "bytes"}`;
        if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
        return `${Math.round(bytes / 1024)} KB`;
    }
    const FAILURE_PHRASE = { server_error: "a server error", transport_failure: "a network failure", timeout: "a timeout",
        auth_required: "that sign-in was needed", cancelled: "a cancellation", canceled: "a cancellation" };
    const STAGE_PHRASE = { invoke: "during the call", reauth: "while signing in again", connect: "while connecting" };
    const aboveLimit = reading => Number.isSafeInteger(reading.originalBytes) && Number.isSafeInteger(reading.largeResultLimitBytes)
        && reading.originalBytes > reading.largeResultLimitBytes;
    const copilotFacts = Object.freeze({
        // The call row: what happened, in a few words.
        largeResult: reading => {
            const size = sizeText(reading.originalBytes);
            return aboveLimit(reading) ? `Large (${size}) · Copilot saved the full result to a file`
                : `Saved to a file${size ? ` (${size})` : ""}`;
        },
        // Beside the text the call put in the chat: the original size Copilot recorded belongs to the file, never the chat.
        fileResult: reading => `the full result${sizeText(reading.originalBytes) ? ` (${sizeText(reading.originalBytes)})` : ""} went to a file`,
        noFile: "No file recorded: Copilot recorded no file save for this call. That alone doesn't show how large its result was.",
        // One level deeper: why, and why it matters.
        whyFile: reading => reading.savedToFile && !aboveLimit(reading)
            ? `Recorded size limit: ${sizeText(reading.largeResultLimitBytes) ?? "unavailable"}. Copilot doesn't say why it saved this result to a file.`
            : `Copilot puts results over ${sizeText(reading.largeResultLimitBytes) ?? "its size limit"} in a file instead of in the chat.`,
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
        notKept: "Not kept: WIRE saved this call before it kept these details.",
        // The effort the chat started with; a request can run at a different one, shown where it ran.
        effort: setup => !setup?.kept ? "Starting effort not kept" : setup.reasoningEffort ? `Starting effort: ${capital(effortText(setup.reasoningEffort))}` : "Starting effort not recorded",
        experimentSignal: signal => signal === "on"
            ? "Signal present: Copilot's service sent its experiment signal for the AI request behind this call. Copilot doesn't record which experiment."
            : signal === "off-or-not-reported"
                ? "No positive experiment signal reported for the AI request behind this call. That doesn't rule one out."
                : "Not available: WIRE has no record of Copilot's experiment signal for this call.",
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
            // WIRE's own measure of the text a saved call left in the chat, beside the file's size, never the same thing.
            inChatBytes: facts.savedToFile && Number.isSafeInteger(call.returnedTextBytes) && call.returnedTextBytes >= 0 ? call.returnedTextBytes : null,
            largeResultLimitBytes: facts.largeResultLimitBytes ?? null,
            contextTokens: facts.contextTokens ?? null,
            contextTokenLimit: facts.contextTokenLimit ?? null,
            copilotFailure: facts.failure ? { category: facts.failure.category, stage: facts.failure.stage, text: copilotFailureText(facts.failure) } : null,
            // "on", "off-or-not-reported", or null when WIRE has no record of it.
            experimentSignal: facts.experimentSignal ?? null,
        };
        // The reader's own sentences, so the WIRE agent answers in the same words.
        reading.plain = {
            largeResult: reading.savedToFile ? copilotFacts.largeResult(reading) : null,
            whyFile: reading.savedToFile ? copilotFacts.whyFile(reading) : null,
            // Whether the result went to a file, said either way when Copilot recorded its details: "no file" is never a size.
            file: reading.savedToFile ? copilotFacts.fileResult(reading) : reading.recorded ? copilotFacts.noFile : null,
            chatFullness: copilotFacts.chatFullness(reading),
            copilotFailure: copilotFacts.failureSentence(reading.copilotFailure),
            experimentSignal: copilotFacts.experimentSignal(reading.experimentSignal),
        };
        return reading;
    }

    function chatSetupReading(record) {
        const setup = keptChatSetup(record?.chatSetup);
        if (!setup) return { kept: false, effort: copilotFacts.effort({ kept: false }) };
        const reading = { kept: true, copilotVersion: setup.copilotVersion, reasoningEffort: setup.reasoningEffort, effortText: effortText(setup.reasoningEffort) };
        return { ...reading, effort: copilotFacts.effort(reading) };
    }
    // A period's reading of the same facts, from Analyze's tool rows (each carries `copilotFacts` when kept and `chatSetup`).
    // Shares are percentage first with the count in parentheses, and each names what it's out of. Calls or chats WIRE read
    // before it kept these facts are "not kept"; kept ones Copilot recorded nothing for are "not recorded". Neither is zero.
    // It travels with every Analyze answer over a period, so it stays compact: each list names its largest few and counts the rest once.
    function summarizeCopilotFacts(rows) {
        const share = (n, of) => ({ count: n, of, text: of ? `${(Math.round(n / of * 1000) / 10).toFixed(1).replace(/\.0$/, "")}% (${n.toLocaleString("en-US")})` : null });
        const LIST_CAP = 5;
        const capped = (items, rest) => items.length <= LIST_CAP + 1 ? items : [...items.slice(0, LIST_CAP), rest(items.slice(LIST_CAP))];
        const others = (key, word, of) => items => ({ [key]: `${items.length} other ${word}`, ...share(items.reduce((sum, item) => sum + item.count, 0), of) });
        const median = values => { const s = [...values].sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : null; };
        const calls = rows.filter(row => row && row.toolCallId);
        const kept = calls.filter(row => row.copilotFacts?.kept);
        const saved = kept.filter(row => row.copilotFacts.savedToFile);
        const sizes = saved.map(row => row.copilotFacts.originalBytes).filter(Number.isSafeInteger);
        const inChat = saved.map(row => row.copilotFacts.inChatBytes).filter(Number.isSafeInteger);
        const limits = [...new Set(kept.map(row => row.copilotFacts.largeResultLimitBytes).filter(Number.isSafeInteger))].sort((a, b) => a - b);
        const contextLimits = [...new Set(kept.map(row => row.copilotFacts.contextTokenLimit).filter(Number.isSafeInteger))].sort((a, b) => a - b);
        const fullness = kept.filter(row => Number.isSafeInteger(row.copilotFacts.contextTokens) && row.copilotFacts.contextTokenLimit > 0)
            .map(row => row.copilotFacts.contextTokens / row.copilotFacts.contextTokenLimit * 100);
        const pct = value => value === null ? null : `${value.toFixed(1)}%`;
        const failed = calls.filter(row => row.outcome === "failure"), failedKept = failed.filter(row => row.copilotFacts?.kept);
        const types = new Map();
        for (const row of failedKept) {
            const failure = row.copilotFacts.copilotFailure;
            if (!failure) continue;
            const key = `${failure.category ?? ""}|${failure.stage ?? ""}`;
            if (!types.has(key)) types.set(key, { label: failure.text, calls: 0 });
            types.get(key).calls++;
        }
        const tools = new Map();
        for (const row of saved) tools.set(row.tool, (tools.get(row.tool) ?? 0) + 1);
        // Chat setup is per chat; a chat counts once, from the first of its interactions in the period.
        const chats = new Map(), interactions = new Map();
        for (const row of calls) {
            const chat = row.sourceSessionId ?? row.scenarioId;
            if (!chats.has(chat)) chats.set(chat, row.chatSetup ?? { kept: false });
            if (!interactions.has(row.scenarioId)) interactions.set(row.scenarioId, { model: row.responseModel ?? null, setup: row.chatSetup ?? { kept: false } });
        }
        const chatList = [...chats.values()], keptChats = chatList.filter(setup => setup.kept);
        const groupBy = (list, key, label, word) => {
            const groups = new Map();
            for (const item of list) { const value = key(item); groups.set(value, (groups.get(value) ?? 0) + 1); }
            return capped([...groups].sort((a, b) => b[1] - a[1]).map(([value, n]) => ({ label: label(value), ...share(n, list.length) })), others("label", word, list.length));
        };
        const effortLabel = value => value ? `${capital(effortText(value))} effort` : "Effort not recorded";
        const byModel = new Map();
        for (const { model, setup } of interactions.values()) {
            const name = model ?? "Model not recorded";
            if (!byModel.has(name)) byModel.set(name, []);
            byModel.get(name).push(setup);
        }
        const ranked = [...byModel].sort((a, b) => b[1].length - a[1].length);
        const models = ranked.length <= LIST_CAP + 1 ? ranked
            : [...ranked.slice(0, LIST_CAP), [`${ranked.length - LIST_CAP} other models`, ranked.slice(LIST_CAP).flatMap(([, setups]) => setups)]];
        return {
            version: 2, calls: calls.length,
            kept: share(kept.length, calls.length), notKept: share(calls.length - kept.length, calls.length),
            notRecorded: share(kept.filter(row => !row.copilotFacts.recorded).length, kept.length),
            // Copilot's per-request experiment signal, out of the calls WIRE kept facts for. "Off" includes "not reported".
            experimentSignal: { on: share(kept.filter(row => row.copilotFacts.experimentSignal === "on").length, kept.length),
                offOrNotReported: share(kept.filter(row => row.copilotFacts.experimentSignal === "off-or-not-reported").length, kept.length),
                notAvailable: share(kept.filter(row => !row.copilotFacts.experimentSignal).length, kept.length),
                meaning: "The signal doesn't prove participation or assignment to an experiment. Copilot doesn't record which experiment. No positive signal doesn't rule one out." },
            savedToFile: { ...share(saved.length, kept.length),
                byTool: capped([...tools].sort((a, b) => b[1] - a[1]).map(([tool, n]) => ({ tool, ...share(n, saved.length) })), others("tool", "tools", saved.length)),
                sizes: sizes.length ? { smallest: sizeText(Math.min(...sizes)), median: sizeText(median(sizes)), largest: sizeText(Math.max(...sizes)),
                    withSize: share(sizes.length, saved.length) } : null,
                inChat: inChat.length ? { median: sizeText(median(inChat)), largest: sizeText(Math.max(...inChat)), withSize: share(inChat.length, saved.length) } : null,
                meaning: copilotFacts.whyFile({ largeResultLimitBytes: limits.length === 1 ? limits[0] : null }) },
            // The limits Copilot recorded on these calls: the size over which a result goes to a file, and the context window.
            limits: { largeResult: limits.map(sizeText), contextWindow: contextLimits.map(n => `${n.toLocaleString("en-US")} tokens`),
                recorded: share(kept.filter(row => Number.isSafeInteger(row.copilotFacts.largeResultLimitBytes) || Number.isSafeInteger(row.copilotFacts.contextTokenLimit)).length, kept.length) },
            chatFullness: { measured: share(fullness.length, kept.length), median: pct(median(fullness)), highest: pct(fullness.length ? Math.max(...fullness) : null),
                overHalf: share(fullness.filter(value => value > 50).length, fullness.length) },
            failures: { calls: failed.length, kept: share(failedKept.length, failed.length),
                withCopilotRecord: share([...types.values()].reduce((n, type) => n + type.calls, 0), failedKept.length),
                byType: capped([...types.values()].sort((a, b) => b.calls - a.calls).map(({ calls: n, label }) => ({ label, ...share(n, failedKept.length) })),
                    others("label", "failure types", failedKept.length)) },
            chats: { count: chatList.length, kept: share(keptChats.length, chatList.length), notKept: share(chatList.length - keptChats.length, chatList.length),
                copilotVersions: groupBy(keptChats, setup => setup.copilotVersion ?? null, value => value ?? "Not recorded", "versions"),
                effort: groupBy(keptChats, setup => setup.reasoningEffort ?? null, effortLabel, "settings"),
                effortByModel: models.map(([model, setups]) => {
                    const known = setups.filter(setup => setup.kept);
                    return { model, interactions: setups.length, notKept: share(setups.length - known.length, setups.length),
                        // Out of all the model's interactions, so its shares and "not kept" add up to 100%.
                        effort: groupBy(known, setup => setup.reasoningEffort ?? null, effortLabel, "settings").map(group => ({ ...group, ...share(group.count, setups.length) })) };
                }) },
        };
    }
    return { COPILOT_CALL_FACTS_VERSION, CHAT_SETUP_VERSION, COPILOT_TELEMETRY_KEYS, recordedCallFacts, keptCallFacts, recordedChatSetup, keptChatSetup,
        copilotFailureText, effortText, sizeText, words: copilotFacts, call: callFactsReading, chat: chatSetupReading, summarize: summarizeCopilotFacts };
}

const facts = createCopilotFacts();
export const { COPILOT_CALL_FACTS_VERSION, CHAT_SETUP_VERSION, COPILOT_TELEMETRY_KEYS, recordedCallFacts, keptCallFacts, recordedChatSetup, keptChatSetup,
    copilotFailureText, effortText, sizeText } = facts;
export const copilotFacts = facts.words, callFactsReading = facts.call, chatSetupReading = facts.chat, summarizeCopilotFacts = facts.summarize;
