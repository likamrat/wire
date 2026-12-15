// How each request ran, as Copilot recorded it: errors, warnings, stops, shutdowns and restarts, history trims
// (compaction and truncation), model switches, and which agent ran each Work IQ call. Recorded facts (screened codes,
// counts, IDs and screened messages) are kept apart from WIRE's readings of them: how the run ended and who ended it.
// A record or call without these facts was read before WIRE kept them ("not kept"); missing is never "none" or zero.

// Self-contained so the standalone renderer and the WIRE agent can share one reading.
export function createRunFacts() {
    const RUN_FACTS_VERSION = 1;
    const CALL_AGENT_VERSION = 1;
    const EVENT_CAP = 64;

    const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
    const instant = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
        && Number.isFinite(Date.parse(value));
    const code = value => typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.:/-]{0,99}$/.test(value) ? value : null;
    const id = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(value) ? value : null;
    const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const status = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
    const name = value => typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
    const MESSAGE_STATES = new Set(["recorded", "redacted", "not-supplied", "sensitive-excluded", "size-excluded", "unsupported-format"]);
    const message = value => {
        if (!plain(value) || !MESSAGE_STATES.has(value.status)) return null;
        const text = typeof value.text === "string" && value.text.length <= 2048 ? value.text : null;
        return ["recorded", "redacted"].includes(value.status) ? text === null ? null : { status: value.status, text } : { status: value.status };
    };
    const pick = (value, fields) => {
        const out = {};
        for (const [key, check] of Object.entries(fields)) {
            if (!Object.hasOwn(value, key)) continue;
            const kept = check(value[key]);
            if (kept !== null && kept !== undefined) out[key] = kept;
        }
        return out;
    };
    const bool = value => typeof value === "boolean" ? value : null;

    // The fields each kind of run event keeps. Anything else is never read back.
    const EVENT_FIELDS = {
        error: { errorType: code, errorCode: code, providerErrorCode: code, providerErrorType: code, statusCode: status,
            providerCallId: id, serviceRequestId: id, turnId: id, linkedToPrompt: bool, message },
        warning: { warningType: code, message },
        stopped: { reason: code },
        shutdown: { shutdownType: code, errorReason: message },
        resumed: { selectedModel: code, reasoningEffort: code, sessionWasActive: bool },
        compaction: { attemptId: id, trigger: code, success: bool, outcome: code, outcomeReason: code, failureReason: code, statusCode: status,
            preTokens: count, postTokens: count, tokensRemoved: count, messagesRemoved: count, tokenLimit: count, error: message },
        truncation: { performedBy: code, tokensRemoved: count, messagesRemoved: count, tokenLimit: count },
        "model-switch": { from: code, to: code, cause: code, source: code, effortFrom: code, effortTo: code, beforeRequest: bool },
        "agent-selected": { agentName: name, agentDisplayName: name },
        "agent-deselected": {},
        "sub-agent-ended": { agentName: name, agentDisplayName: name, toolCallId: id, outcome: code, error: message },
        "skill-loaded": { skillName: name, source: code, trigger: code, pluginName: name },
    };

    function keptRunEvent(value) {
        if (!plain(value) || !Object.hasOwn(EVENT_FIELDS, value.kind) || !id(value.eventId) || !instant(value.at)) return null;
        const scope = value.scope === "sub-agent" ? "sub-agent" : value.scope === "main" ? "main" : null;
        if (!scope) return null;
        return { eventId: value.eventId, at: value.at, kind: value.kind, scope,
            ...(scope === "sub-agent" && name(value.agentName) ? { agentName: value.agentName } : {}),
            ...pick(value, EVENT_FIELDS[value.kind]) };
    }

    // The skills the main agent loaded earlier in the chat, as kept with one request. Null: not kept.
    const SKILL_LOAD = { skillName: name, source: code, trigger: code, pluginName: name };
    function keptEarlierSkills(value) {
        if (!plain(value) || typeof value.complete !== "boolean" || !Array.isArray(value.loads)) return null;
        const loads = value.loads.slice(0, 64).filter(load => plain(load) && id(load.eventId) && instant(load.at) && name(load.skillName))
            .map(load => ({ eventId: load.eventId, at: load.at, ...pick(load, SKILL_LOAD) }));
        return { complete: value.complete, omitted: count(value.omitted) ?? 0, loads };
    }

    // A run's kept facts, read back: only well-formed values survive.
    function keptRunFacts(value) {
        if (!plain(value) || value.version !== RUN_FACTS_VERSION || !Array.isArray(value.events)) return null;
        const events = value.events.slice(0, EVENT_CAP).map(keptRunEvent);
        if (events.some(event => !event)) return null;
        const earlierSkills = keptEarlierSkills(value.earlierSkills);
        return { version: RUN_FACTS_VERSION, seenFromPrompt: value.seenFromPrompt === true, gaps: value.gaps === true,
            closedBy: ["next-prompt", "history-gap"].includes(value.closedBy) ? value.closedBy : null,
            closedAt: instant(value.closedAt) ? value.closedAt : null, lastWorkAt: instant(value.lastWorkAt) ? value.lastWorkAt : null,
            omittedEvents: count(value.omittedEvents) ?? 0, events,
            // Absent: read before WIRE kept skill loads.
            ...(typeof value.skillsFromPrompt === "boolean" ? { skillsFromPrompt: value.skillsFromPrompt } : {}),
            ...(earlierSkills ? { earlierSkills } : {}) };
    }

    const AGENT_BASES = new Set(["sub-agent-start", "agent-selection", "no-selection-recorded", "selection-not-kept", "sub-agent-start-not-kept"]);
    function keptCallAgent(value) {
        if (!plain(value) || value.version !== CALL_AGENT_VERSION || !["main", "sub-agent"].includes(value.scope) || !AGENT_BASES.has(value.basis)) return null;
        return { version: CALL_AGENT_VERSION, scope: value.scope, basis: value.basis,
            ...pick(value, { agentName: name, agentDisplayName: name, agentType: code, taskCallId: id }) };
    }

    // Merges two readings of the same run: events by ID (the first kept copy wins), the later work, the first close.
    // A run first seen partway can't become complete because a later read saw its end.
    function mergeRunFacts(prior, next) {
        const a = keptRunFacts(prior), b = keptRunFacts(next);
        if (!a || !b) return a ?? b;
        const byId = new Map(a.events.map(event => [event.eventId, event]));
        // A summary whose start one read saw and whose completion a later read saw is one trim: the completion replaces the start.
        const attempt = event => event.kind === "compaction" && event.attemptId ? event.attemptId : null;
        for (const event of b.events) {
            if (byId.has(event.eventId)) continue;
            const same = attempt(event) && [...byId.values()].find(other => attempt(other) === attempt(event));
            if (same && same.success === undefined && event.success !== undefined) byId.delete(same.eventId);
            else if (same) continue;
            byId.set(event.eventId, event);
        }
        const events = [...byId.values()].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
        const later = (x, y) => !x ? y : !y ? x : Date.parse(y) > Date.parse(x) ? y : x;
        return { version: RUN_FACTS_VERSION, seenFromPrompt: a.seenFromPrompt, gaps: a.gaps || b.gaps,
            closedBy: a.closedBy ?? b.closedBy, closedAt: a.closedBy ? a.closedAt : b.closedAt,
            lastWorkAt: later(a.lastWorkAt, b.lastWorkAt),
            omittedEvents: a.omittedEvents + b.omittedEvents + Math.max(0, events.length - EVENT_CAP), events: events.slice(0, EVENT_CAP),
            ...(a.skillsFromPrompt ?? b.skillsFromPrompt) !== undefined ? { skillsFromPrompt: a.skillsFromPrompt ?? b.skillsFromPrompt } : {},
            ...(a.earlierSkills ?? b.earlierSkills) ? { earlierSkills: a.earlierSkills ?? b.earlierSkills } : {} };
    }

    // A known agent beats a call read before its agent was known; a recorded fact is never replaced by a weaker one.
    const AGENT_STRENGTH = { "sub-agent-start": 3, "agent-selection": 3, "no-selection-recorded": 2, "sub-agent-start-not-kept": 1, "selection-not-kept": 1 };
    function strongerCallAgent(prior, next) {
        const a = keptCallAgent(prior), b = keptCallAgent(next);
        if (!a || !b) return a ?? b;
        return AGENT_STRENGTH[b.basis] > AGENT_STRENGTH[a.basis] ? b : a;
    }

    const capital = value => value.charAt(0).toUpperCase() + value.slice(1);
    const words = value => value.replaceAll(/[_-]/g, " ");
    const text = value => value && ["recorded", "redacted"].includes(value.status) ? value.text : null;
    const withheld = value => value?.status === "sensitive-excluded" ? "hidden for privacy"
        : value?.status === "size-excluded" ? "too long to keep" : value?.status === "unsupported-format" ? "not plain text, not kept" : null;

    // Who ended a run or call. "recorded" means Copilot named it; "derived" means WIRE read it from the order of recorded events.
    const ACTOR_TEXT = { you: "You", copilot: "Copilot", "model-service": "The model service", "work-iq-server": "The Work IQ server",
        network: "The network", "mcp-server": "An MCP server", "remote-command": "A remote command" };
    const LIMIT_TYPES = new Set(["rate_limit", "quota", "session_limits", "context_limit"]);
    const ERROR_TYPE_TEXT = { rate_limit: "rate limit", quota: "usage quota", session_limits: "session limit", context_limit: "the chat was too long for the model",
        authentication: "sign-in problem", authorization: "access denied", policy: "policy block", capacity: "no model capacity", query: "the model request failed" };
    const STOP_TEXT = { user_initiated: "you stopped it in the chat", remote_command: "a remote command stopped it",
        user_abort: "an MCP server passed on a stop request", autopilot_credit_limit: "autopilot reached its AI credit limit" };

    function classifyError(event) {
        const type = event.errorType ?? null, errorCode = event.errorCode ?? null, http = event.statusCode ?? null;
        if (type === "timeout" || errorCode === "timeout" || http === 408 || http === 504) {
            return { kind: "timeout", actor: http ? "model-service" : null };
        }
        if (LIMIT_TYPES.has(type)) return { kind: "limit", actor: "copilot" };
        if (["authentication", "authorization", "policy"].includes(type)) return { kind: "error", actor: "copilot" };
        if (["capacity", "query"].includes(type) || http !== null && http >= 500) return { kind: "error", actor: "model-service" };
        return { kind: "error", actor: null };
    }

    function errorText(event) {
        const what = event.errorType ? ERROR_TYPE_TEXT[event.errorType] ?? `“${words(event.errorType)}”` : "an error";
        const codes = [event.errorCode, event.providerErrorCode && event.providerErrorCode !== event.errorCode ? event.providerErrorCode : null,
            event.statusCode ? `HTTP ${event.statusCode}` : null].filter(Boolean);
        const said = text(event.message), hidden = withheld(event.message);
        return `${capital(what)}${codes.length ? ` (${codes.join(", ")})` : ""}${said ? `: ${said}` : hidden ? ` (Copilot's message ${hidden})` : ""}`;
    }

    const at = value => Date.parse(value);
    // How the run ended, from the first recorded ending that no later main-agent work superseded.
    function runEnding(facts, responseTiming) {
        const candidates = facts.events.filter(event => event.scope === "main"
            && (event.kind === "stopped" || event.kind === "error" && event.linkedToPrompt !== false
                || event.kind === "shutdown" && ["error", "routine"].includes(event.shutdownType)))
            .map(event => ({ event, at: event.at }));
        if (responseTiming?.status === "measured" && instant(responseTiming.completedAt)) {
            candidates.push({ finished: true, at: responseTiming.completedAt, eventId: responseTiming.completionEventId });
        }
        // The first recorded ending after the run's last main-agent work: an error, stop or shutdown that work followed didn't end
        // the run, and one recorded after the run had already ended (a shutdown after the reply, say) isn't how it ended.
        const last = candidates.filter(candidate => !facts.lastWorkAt || at(facts.lastWorkAt) <= at(candidate.at))
            .sort((x, y) => at(x.at) - at(y.at))[0];
        if (last) {
            if (last.finished) return { kind: "finished", actor: "copilot", basis: "recorded", at: last.at, eventId: last.eventId ?? null,
                text: "Finished: Copilot sent its final reply", actorText: "Copilot (it finished)" };
            const event = last.event;
            if (event.kind === "stopped") {
                const actor = { user_initiated: "you", remote_command: "remote-command", user_abort: "mcp-server", autopilot_credit_limit: "copilot" }[event.reason] ?? null;
                return { kind: event.reason === "autopilot_credit_limit" ? "limit" : "stopped", actor, basis: "recorded", at: event.at, eventId: event.eventId,
                    reason: event.reason ?? null,
                    text: `Stopped: ${event.reason ? STOP_TEXT[event.reason] ?? `Copilot recorded “${words(event.reason)}”` : "Copilot recorded a stop without a reason"}` };
            }
            if (event.kind === "error") {
                const { kind, actor } = classifyError(event);
                const lead = { timeout: "Timed out", limit: "Stopped by a Copilot limit", error: "Ended with a chat error" }[kind];
                return { kind, actor, basis: "recorded", at: event.at, eventId: event.eventId, errorType: event.errorType ?? null,
                    errorCode: event.errorCode ?? null, statusCode: event.statusCode ?? null, text: `${lead}: ${errorText(event)}` };
            }
            if (event.shutdownType === "error") {
                const said = text(event.errorReason), hidden = withheld(event.errorReason);
                return { kind: "crash", actor: "copilot", basis: "recorded", at: event.at, eventId: event.eventId,
                    text: `Copilot crashed${said ? `: ${said}` : hidden ? ` (its reason ${hidden})` : " without recording a reason"}` };
            }
            return { kind: "closed", actor: null, basis: "recorded", at: event.at, eventId: event.eventId,
                text: "Copilot shut the chat down normally before a final reply; it didn't record who closed it" };
        }
        // Copilot restarting the chat after this run's last work, with no end recorded in between.
        const resumed = facts.events.findLast(event => event.kind === "resumed" && event.scope === "main"
            && (!facts.lastWorkAt || at(event.at) > at(facts.lastWorkAt)));
        if (resumed) return { kind: "interrupted", actor: null, basis: "derived", at: resumed.at, eventId: resumed.eventId,
            text: "Interrupted: Copilot restarted the chat before this run recorded an end" };
        if (facts.closedBy === "history-gap" || facts.gaps || !facts.seenFromPrompt) return { kind: "not-kept", actor: null, basis: "not-kept", at: null,
            text: "Not kept: part of this run's history wasn't read, so WIRE can't say how it ended" };
        if (facts.closedBy === "next-prompt") return { kind: "no-recorded-end", actor: null, basis: "derived", at: facts.closedAt,
            text: "No end recorded: the next request started before Copilot recorded how this one ended" };
        return { kind: "no-end-yet", actor: null, basis: "derived", at: null, text: "No end recorded yet: still running, or closed without a record" };
    }

    const SWITCH_BY = { model_command: "you", settings_command: "you", config_command: "you", model_picker: "you", changeboarding_shortcut: "you",
        auto_tier_recommendation: "you", managed_settings: "your organization's settings", repo_settings: "the repository's settings",
        startup: "Copilot at startup", agent: "the selected agent", plan_mode: "plan mode", automatic: "Copilot", sdk: "an app or SDK caller" };
    const CAUSE_TEXT = { rate_limit_auto_switch: "after a rate limit", auto_mode_recovery: "to recover in Auto mode", refusal_fallback: "after the model declined" };
    function switchReading(event) {
        const by = event.cause ? "Copilot" : event.source ? SWITCH_BY[event.source] ?? `“${words(event.source)}”` : null;
        const effort = event.effortTo && event.effortTo !== event.effortFrom ? `, effort ${event.effortFrom ? `${event.effortFrom} → ` : ""}${event.effortTo}` : "";
        const subject = event.scope === "sub-agent" ? `Model for sub-agent ${event.agentName ?? "(name not recorded)"}`
            : event.beforeRequest ? "Before this request, model" : "Model";
        return { at: event.at, eventId: event.eventId, scope: event.scope, agentName: event.agentName ?? null,
            from: event.from ?? null, to: event.to ?? null, effortFrom: event.effortFrom ?? null, effortTo: event.effortTo ?? null,
            cause: event.cause ?? null, source: event.source ?? null,
            beforeRequest: event.beforeRequest === true, by: by ?? "not recorded",
            text: `${subject} switched ${event.from ? `from ${event.from} ` : ""}to ${event.to ?? "an unrecorded model"}${effort}`
                + `${event.cause ? ` (${CAUSE_TEXT[event.cause] ?? words(event.cause)})` : ""}${by ? `, by ${by}` : ", by whom not recorded"}` };
    }
    const TRIGGER_TEXT = { threshold: "the chat was getting full", context_limit_retry: "the model said the chat was too long", manual: "you asked",
        memory_pressure: "Copilot was low on memory", model_switch: "the new model has a smaller context" };
    function trimReading(event) {
        const details = { at: event.at, eventId: event.eventId, kind: event.kind, scope: event.scope, agentName: event.agentName ?? null,
            preTokens: event.preTokens ?? null, postTokens: event.postTokens ?? null, tokensRemoved: event.tokensRemoved ?? null };
        const sizes = event.preTokens !== undefined && event.postTokens !== undefined
            ? `${event.preTokens.toLocaleString("en-US")} → ${event.postTokens.toLocaleString("en-US")} tokens`
            : event.tokensRemoved !== undefined ? `${event.tokensRemoved.toLocaleString("en-US")} tokens removed` : null;
        const who = event.scope === "sub-agent" ? ` in ${event.agentName ? `sub-agent ${event.agentName}` : "a sub-agent"}` : "";
        if (event.kind === "truncation") return { ...details,
            text: `Copilot cut older messages${who} to fit${sizes ? ` (${sizes})` : ""}` };
        const why = event.trigger ? ` because ${TRIGGER_TEXT[event.trigger] ?? `“${words(event.trigger)}”`}` : "";
        const result = event.success === false ? `, but it failed${event.failureReason ? ` (${event.failureReason})` : ""}` : event.success === undefined ? ", with no completion recorded" : "";
        return { ...details, success: event.success ?? null, trigger: event.trigger ?? null,
            text: `Copilot ${event.success ? "summarized" : "tried to summarize"} the chat history${who}${why}${sizes && event.success ? ` (${sizes})` : ""}${result}` };
    }

    // The trims that actually shortened history, for patterns such as "history trimmed, then the same data fetched again".
    // Null: not kept. `complete: false`: part of the run wasn't read or a summary never recorded its result, so "none" can't be said.
    function historyTrims(record) {
        const facts = keptRunFacts(record?.runFacts);
        if (!facts) return null;
        const trims = facts.events.filter(event => event.kind === "truncation" || event.kind === "compaction" && event.success === true);
        const unresolved = facts.events.some(event => event.kind === "compaction" && event.success === undefined);
        return { version: 1, complete: facts.seenFromPrompt && !facts.gaps && facts.closedBy !== "history-gap" && !unresolved && facts.omittedEvents === 0,
            events: trims.map(event => ({ eventId: event.eventId, at: event.at, kind: event.kind, scope: event.scope })) };
    }

    // The reading every surface shows (reader, Analyze rows, the WIRE agent, reports): one projection.
    function runReading(record) {
        const facts = keptRunFacts(record?.runFacts);
        if (!facts) return { kept: false, text: "Not kept: WIRE read this request before it kept how runs end" };
        const timing = record.responseTiming;
        const ending = runEnding(facts, timing?.promptEventId === record.userPrompt?.sourceEventId ? timing : null);
        const complete = facts.seenFromPrompt && !facts.gaps && facts.closedBy !== "history-gap" && facts.omittedEvents === 0;
        const ofKind = kind => facts.events.filter(event => event.kind === kind);
        const errors = ofKind("error").filter(event => event.linkedToPrompt !== false).map(event => ({ at: event.at, eventId: event.eventId, scope: event.scope, ...classifyError(event),
            errorType: event.errorType ?? null, errorCode: event.errorCode ?? null, statusCode: event.statusCode ?? null,
            providerCallId: event.providerCallId ?? null, serviceRequestId: event.serviceRequestId ?? null, text: errorText(event) }));
        const warnings = ofKind("warning").map(event => ({ at: event.at, eventId: event.eventId, warningType: event.warningType ?? null,
            text: `${capital(event.warningType ? words(event.warningType) : "Copilot")} warning${text(event.message) ? `: ${text(event.message)}` : ""}` }));
        const trims = facts.events.filter(event => ["compaction", "truncation"].includes(event.kind)).map(trimReading);
        // A switch after this request's last work was made for the next request, which keeps it as "Before this request".
        const forNext = event => facts.closedBy === "next-prompt" && event.scope === "main" && !event.beforeRequest
            && (!facts.lastWorkAt || Date.parse(event.at) > Date.parse(facts.lastWorkAt));
        const modelSwitches = ofKind("model-switch").filter(event => !forNext(event)).map(switchReading);
        const subAgents = ofKind("sub-agent-ended").map(event => ({ at: event.at, eventId: event.eventId, agentName: event.agentName ?? null,
            outcome: event.outcome ?? null, text: `Sub-agent ${event.agentDisplayName ?? event.agentName ?? "(name not recorded)"} ${event.outcome === "cancelled" ? "was cancelled" : "failed"}`
                + `${text(event.error) ? `: ${text(event.error)}` : ""}` }));
        const endedBy = ending.actor ? { actor: ending.actor, basis: ending.basis, text: ending.actorText ?? ACTOR_TEXT[ending.actor] }
            : { actor: null, basis: ending.basis, text: ending.kind === "not-kept" ? "Not kept" : ending.kind === "no-end-yet" ? "Not recorded yet"
                : ending.kind === "error" ? `Not recorded: Copilot's error type doesn't say who` : "Not recorded: Copilot's record doesn't say who" };
        const none = list => list.length ? null : complete ? "none recorded" : "none seen; part of this run wasn't read";
        return { kept: true, complete, ending, endedBy, errors, warnings, trims, modelSwitches, subAgents,
            omittedEvents: facts.omittedEvents,
            plain: { ending: ending.text, endedBy: endedBy.text, trims: none(trims) ?? trims.map(trim => trim.text).join("; "),
                modelSwitches: none(modelSwitches) ?? modelSwitches.map(change => change.text).join("; ") } };
    }

    // The agent that ran one Work IQ call, never the chat's agent in general.
    function callAgentReading(call) {
        const agent = keptCallAgent(call?.agentAttribution);
        if (!agent) return { kept: false, text: "Agent not kept: WIRE read this call before it kept agent names" };
        const label = agent.agentDisplayName ?? agent.agentName;
        const text = agent.scope === "sub-agent"
            ? label ? `Sub-agent ${label}` : "A sub-agent (its name wasn't in the history WIRE read)"
            : agent.basis === "agent-selection" ? `Main agent: ${label}`
                : agent.basis === "no-selection-recorded" ? "Main agent (Copilot recorded no agent selection in this chat)"
                    : "Main agent (whether an agent was selected earlier wasn't in the history WIRE read)";
        return { kept: true, scope: agent.scope, basis: agent.basis, agentName: agent.agentName ?? null, agentDisplayName: agent.agentDisplayName ?? null,
            agentType: agent.agentType ?? null, text };
    }

    // Who ended one Work IQ call, from what Copilot recorded about it. Never a cause guessed from timing.
    function callEndedBy(call) {
        if (call?.stoppedEvidence?.version === 1 && !call.completionEventId) {
            const actor = { user_initiated: "you", remote_command: "remote-command", user_abort: "mcp-server" }[call.stoppedEvidence.reason] ?? null;
            return { actor, basis: "recorded", text: actor ? `${ACTOR_TEXT[actor]} (the request was stopped)` : "Not recorded: the request was stopped without a reason" };
        }
        if (call?.toolSucceeded !== false) return null;
        const category = call.copilotFacts?.failure?.category ?? null;
        const actor = { server_error: call.tool?.startsWith("workiq-") ? "work-iq-server" : null, transport_failure: "network" }[category] ?? null;
        if (!call.copilotFacts) return { actor: null, basis: "not-kept", text: "Not kept: WIRE saved this call before it kept Copilot's failure type" };
        return actor ? { actor, basis: "recorded", text: ACTOR_TEXT[actor] }
            : { actor: null, basis: "recorded", text: category ? `Not recorded: Copilot recorded “${words(category)}” without saying who` : "Not recorded: Copilot recorded no failure type" };
    }

    // The compact form an Analyze tool row carries (the full reading stays on the interaction).
    function rowRunFacts(record) {
        const run = runReading(record);
        if (!run.kept) return { kept: false };
        const unresolved = run.trims.some(trim => trim.scope === "main" && trim.kind === "compaction" && trim.success === null);
        const trimmed = run.trims.some(trim => trim.scope === "main" && (trim.kind === "truncation" || trim.success === true));
        return { kept: true, complete: run.complete, ending: { kind: run.ending.kind, actor: run.ending.actor, text: run.ending.text },
            endedBy: { actor: run.endedBy.actor, text: run.endedBy.text },
            trimmedMain: !trimmed && unresolved ? null : trimmed,
            modelSwitched: run.modelSwitches.some(change => change.scope === "main" && change.from !== change.to) };
    }

    // A period's reading over Analyze's tool rows (each carries `runFacts` from rowRunFacts and `agent` from callAgentReading).
    // Percentages first, counts in parentheses; not kept is never zero, and "none" is counted only from complete requests.
    const ENDING_LABEL = { finished: "Finished with a reply", stopped: "Stopped", limit: "Stopped by a Copilot limit", timeout: "Timed out",
        error: "Chat error", crash: "Copilot crashed", closed: "Chat shut down", interrupted: "Interrupted by a restart",
        "no-recorded-end": "No end recorded", "no-end-yet": "No end recorded yet", "not-kept": "Not kept" };
    function summarizeRunFacts(rows) {
        const share = (n, of) => ({ count: n, of, text: of ? `${(Math.round(n / of * 1000) / 10).toFixed(1).replace(/\.0$/, "")}% (${n.toLocaleString("en-US")})` : null });
        const calls = rows.filter(row => row && row.toolCallId);
        const interactions = new Map();
        for (const row of calls) if (!interactions.has(row.scenarioId)) interactions.set(row.scenarioId, row.runFacts ?? { kept: false });
        const runs = [...interactions.values()], kept = runs.filter(run => run.kept), complete = kept.filter(run => run.complete);
        // A pending summary leaves only the trim question open, and only if no other trim succeeded.
        const knownTrims = complete.filter(run => typeof run.trimmedMain === "boolean");
        const group = (list, key) => [...Map.groupBy(list, key)].sort((a, b) => b[1].length - a[1].length)
            .map(([label, items]) => ({ label, ...share(items.length, list.length) }));
        const agents = calls.filter(row => row.agent?.kept);
        return { version: 1, interactions: runs.length, kept: share(kept.length, runs.length), notKept: share(runs.length - kept.length, runs.length),
            endings: group(kept, run => run.ending.kind).map(item => ({ kind: item.label, ...item, label: ENDING_LABEL[item.label] ?? item.label })),
            endedBy: group(kept, run => run.endedBy.text),
            // Out of requests read whole, since a trim or switch in an unread part can't be ruled out.
            readWhole: share(complete.length, kept.length),
            trimmed: share(knownTrims.filter(run => run.trimmedMain).length, knownTrims.length),
            modelSwitched: share(complete.filter(run => run.modelSwitched).length, complete.length),
            agents: { calls: calls.length, kept: share(agents.length, calls.length),
                byAgent: group(agents, row => row.agent.scope === "sub-agent" ? `Sub-agent ${row.agent.agentDisplayName ?? row.agent.agentName ?? "(name not kept)"}`
                    : row.agent.agentName ? `Main agent: ${row.agent.agentDisplayName ?? row.agent.agentName}` : "Main agent") } };
    }

    // The effort Copilot recorded on the model request behind each Work IQ call, from the chat's own usage receipts and the links WIRE
    // already trusts between a receipt and the calls its request made. Never the chat's starting effort, a later setting or a default.
    // Returns, by interaction (scenarioId), the per-call readings and the interaction's model requests in time order.
    const EFFORT_PLAIN = {
        "not-recorded": "Not recorded: Copilot's record of the model request behind this call has no effort level",
        unreadable: "Not readable: Copilot recorded an effort level WIRE can't read for the model request behind this call",
        "not-kept": "Not kept: WIRE saved this model request before it kept effort",
        conflicting: "Conflicting: WIRE has different records of the model request behind this call, so it shows none",
    };
    const UNLINKED_PLAIN = {
        "no-counted-request": "Not linked: WIRE didn't count this request's model calls, so it can't name the one that made this call",
        "app-index": "Not linked: this request was counted from the Copilot app's usage list, which doesn't record effort or which model call made each tool call",
        "not-main-request": "Not linked: a sub-agent or delegated task made this call, not a main-chat model request",
        "no-link": "Not linked: Copilot's records don't tie this call to one model request",
    };
    const EFFORT_WORDS = { xhigh: "extra high" };
    const effortWords = value => EFFORT_WORDS[value] ?? value.replaceAll(/[_-]/g, " ");
    const keptEffort = value => plain(value) && (value.status === "recorded" && code(value.value) || ["not-recorded", "unreadable"].includes(value.status))
        ? value.status === "recorded" ? { status: "recorded", value: value.value } : { status: value.status } : null;
    // Receipts can arrive out of order. Only the replies belonging to this prompt establish request order.
    function effortReceipts(record) {
        const journal = (record.usageCalls ?? []).filter(u => u?.source !== "copilot-usage-index");
        if (!journal.length) {
            const receipts = record.requestEfforts ?? [];
            const first = receipts.filter(u => u.first === true);
            return { receipts, partial: true, first: first.length === 1 && first[0] === receipts[0] ? first[0] : null };
        }
        const evidence = record.originalModelEvidence;
        const order = new Map();
        if (evidence?.version === 1 && !evidence.invalid && !evidence.ambiguous && !evidence.conflict
            && evidence.sourceSessionId === record.sourceSessionId && evidence.promptEventId === record.userPrompt?.sourceEventId) {
            for (const response of evidence.responses) {
                const key = response.apiCallRef ?? response.apiCallId;
                if (key && !order.has(key)) order.set(key, order.size);
            }
        }
        const ordered = journal.every(u => order.has(u.apiCallId));
        if (ordered) journal.sort((a, b) => order.get(a.apiCallId) - order.get(b.apiCallId));
        return { receipts: journal, partial: false, first: ordered || journal.length === 1 ? journal[0] : null };
    }
    function requestEffortReadings(records) {
        const out = new Map();
        for (const group of Map.groupBy((records ?? []).filter(r => r?.sourceSessionId), r => r.sourceSessionId).values()) {
            const claims = { request: new Map(), receipt: new Map(), start: new Map() }, efforts = new Map();
            const claim = (map, key, owner) => { if (key) map.set(key, !map.has(key) || map.get(key) === owner ? owner : null); };
            const readings = new Map(group.map(r => [r, effortReceipts(r)]));
            const ownerOf = (r, u) => JSON.stringify([r.userPrompt?.sourceEventId ?? r.scenarioId, u.apiCallId, u.receiptId, u.model, u.linkedToolStarts ?? []]);
            for (const [r, { receipts }] of readings) for (const u of receipts) {
                const owner = ownerOf(r, u);
                claim(claims.request, u.apiCallId, owner); claim(claims.receipt, u.receiptId, owner);
                for (const start of u.linkedToolStarts ?? []) claim(claims.start, start, owner);
                const effort = keptEffort(u.effort);
                if (effort) { const prior = efforts.get(u.apiCallId); efforts.set(u.apiCallId, prior === undefined || JSON.stringify(prior) === JSON.stringify(effort) ? effort : null); }
            }
            for (const [r, { receipts, first, partial }] of readings) {
                const requests = receipts.map(u => {
                    const owner = ownerOf(r, u);
                    const trusted = !r.userPrompt?.capture?.conflict && r.userPrompt?.capture?.reason !== "ambiguous-link"
                        && claims.request.get(u.apiCallId) === owner && claims.receipt.get(u.receiptId) === owner;
                    const effort = !Object.hasOwn(u, "effort") ? { status: "not-kept" } : efforts.get(u.apiCallId) === null || !trusted ? { status: "conflicting" }
                        : keptEffort(u.effort) ?? { status: "unreadable" };
                    return { u, owner, trusted, reading: { at: trusted && instant(u.at) ? u.at : null, model: trusted && typeof u.model === "string" ? u.model : null,
                        effort: effort.status === "recorded" ? effort.value : null, status: effort.status, linkedCalls: 0 } };
                });
                const calls = new Map();
                for (const call of r.toolCalls ?? []) {
                    if (typeof call?.toolCallId !== "string" || !call.tool?.startsWith("workiq-")) continue;
                    const linked = requests.filter(entry => entry.u.linkedToolStarts?.includes(call.startEventId));
                    let reading;
                    if (linked.length === 1 && claims.start.get(call.startEventId) === linked[0].owner && linked[0].trusted
                        && (!call.promptLink || call.promptLink.promptEventId === r.userPrompt?.sourceEventId)) {
                        if (call.delegation || ![undefined, "source-field-absent"].includes(call.agentMarkerEvidence)) reading = { status: "unlinked", reason: "not-main-request" };
                        else { linked[0].reading.linkedCalls++; reading = { ...linked[0].reading }; delete reading.linkedCalls; }
                    } else if (linked.length) reading = { status: "conflicting", effort: null, model: null };
                    else reading = { status: "unlinked", reason: requests.length ? "no-link" : r.usageCalls?.length ? "app-index" : "no-counted-request" };
                    reading = { effort: null, model: null, at: null, ...reading };
                    reading.plain = reading.status === "recorded" ? `${capital(effortWords(reading.effort))} effort, recorded on the model request that made this call`
                        : reading.status === "unlinked" ? UNLINKED_PLAIN[reading.reason] : EFFORT_PLAIN[reading.status];
                    calls.set(call.toolCallId, reading);
                }
                out.set(r.scenarioId, { calls, partial, first: requests.find(entry => entry.u === first)?.reading ?? null,
                    requests: requests.map(entry => entry.reading) });
            }
        }
        return out;
    }
    // The interaction's model requests in one line: "Medium effort on each of this request's 2 model calls", or each value with its count.
    function requestEffortSummary(reading) {
        const requests = reading?.requests ?? [];
        if (!requests.length) return null;
        const label = item => item.status === "recorded" ? effortWords(item.effort) : { "not-recorded": "not recorded", "not-kept": "not kept",
            unreadable: "not readable", conflicting: "conflicting" }[item.status];
        const counts = [...Map.groupBy(requests, label)].map(([text, items]) => [text, items.length]);
        const distinct = [...new Set(requests.filter(item => item.status === "recorded").map(item => item.effort))];
        const calls = n => `${n} model call${n === 1 ? "" : "s"}`;
        const plainText = reading.partial ? `Partial record of model calls: ${counts.map(([text, n]) => `${text} (${n})`).join(", ")}`
            : counts.length === 1 && requests[0].status === "recorded"
            ? `${capital(counts[0][0])} effort on ${requests.length === 1 ? "this request's model call" : `each of this request's ${calls(requests.length)}`}`
            : `Effort on this request's ${calls(requests.length)}: ${counts.map(([text, n]) => `${text} (${n})`).join(", ")}`;
        return { requests, first: reading.first, partial: reading.partial, distinct, plain: plainText };
    }

    // The skills Copilot recorded loading: for this request (main agent or a sub-agent), and earlier in the chat by the main agent.
    // Only a recorded load counts. A skill that's installed but wasn't loaded, or instructions read some other way, isn't one.
    // Copilot's record doesn't name the call a skill was loaded for, so a load is never tied to one call.
    const SKILL_FROM = { project: "this project's skills", inherited: "a parent folder's skills", "personal-copilot": "your personal skills",
        "personal-agents": "your personal skills", custom: "a custom skills folder", builtin: "built into Copilot", remote: "your organization's skills",
        sdk: "supplied by the app", mcp: "an MCP server" };
    const SKILL_BY = { "user-invoked": "you asked for it", "agent-invoked": "Copilot chose it", "context-load": "loaded with its agent" };
    const SKILL_MEANING = "Only skills Copilot recorded loading count. An installed skill that wasn't loaded, or a guide read some other way, isn't a load.";
    function skillLoad(event) {
        const from = event.source === "plugin" || event.pluginName ? event.pluginName ? `plugin ${event.pluginName}` : "a plugin"
            : event.source ? SKILL_FROM[event.source] ?? `“${words(event.source)}”` : null;
        const by = event.trigger ? SKILL_BY[event.trigger] ?? `“${words(event.trigger)}”` : null;
        const agent = event.scope === "sub-agent" ? `by ${event.agentName ? `sub-agent ${event.agentName}` : "a sub-agent"}` : null;
        const notes = [from, by, agent].filter(Boolean);
        return { eventId: event.eventId, at: event.at, skillName: event.skillName, source: event.source ?? null, trigger: event.trigger ?? null,
            pluginName: event.pluginName ?? null, scope: event.scope ?? "main", agentName: event.agentName ?? null,
            text: `${event.skillName}${notes.length ? ` (${notes.join(", ")})` : ""}` };
    }
    function skillsReading(record) {
        const facts = keptRunFacts(record?.runFacts);
        if (!facts || facts.skillsFromPrompt === undefined) {
            const text = "Not kept: WIRE read this request before it kept which skills Copilot loaded";
            return { kept: false, text, plain: { loaded: text, earlier: "Not kept" }, meaning: SKILL_MEANING };
        }
        const complete = facts.skillsFromPrompt && !facts.gaps && facts.closedBy !== "history-gap" && facts.omittedEvents === 0;
        const loaded = facts.events.filter(event => event.kind === "skill-loaded" && event.skillName).map(skillLoad);
        // The most recent load of each skill before this request.
        const prior = facts.earlierSkills, distinct = new Map();
        for (const load of prior?.loads ?? []) distinct.set(JSON.stringify([load.skillName, load.source ?? null, load.pluginName ?? null]), load);
        const earlierLoads = [...distinct.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(load => skillLoad({ ...load, scope: "main" }));
        const earlier = !prior ? { kept: false, complete: false, loaded: [], text: "Not kept" }
            : { kept: true, complete: prior.complete && prior.omitted === 0, loaded: earlierLoads,
                text: earlierLoads.length ? `${earlierLoads.map(load => load.text).join("; ")}${prior.omitted ? `; ${prior.omitted} older not listed` : ""}`
                    + `${prior.complete ? "" : "; WIRE didn't read this chat from its start, so there may be others"}`
                    : prior.complete ? "None earlier in this chat" : "Not known: WIRE didn't read this chat from its start" };
        return { kept: true, complete, loaded, earlier, meaning: SKILL_MEANING,
            plain: { loaded: loaded.length ? `${loaded.map(load => load.text).join("; ")}${complete ? "" : "; part of this request wasn't read, so there may be more"}`
                : complete ? "None recorded for this request" : "None seen; part of this request wasn't read", earlier: earlier.text } };
    }

    // Everything one interaction carries, for the snapshot every surface reads: the run, its trims, and each call's agent and ender.
    function interactionRunFacts(record, { requestEffort } = {}) {
        return { version: 1, run: runReading(record), historyTrims: historyTrims(record), skills: skillsReading(record),
            ...(requestEffort ? { requestEffort: requestEffortSummary(requestEffort) } : {}),
            calls: Object.fromEntries((record?.toolCalls ?? []).filter(call => typeof call?.toolCallId === "string")
                .map(call => [call.toolCallId, { agent: callAgentReading(call), endedBy: callEndedBy(call),
                    ...(requestEffort?.calls.has(call.toolCallId) ? { requestEffort: requestEffort.calls.get(call.toolCallId) } : {}) }])) };
    }

    return { RUN_FACTS_VERSION, CALL_AGENT_VERSION, EVENT_CAP, keptRunFacts, keptRunEvent, keptCallAgent, mergeRunFacts, strongerCallAgent,
        runEnding, historyTrims, runReading, skillsReading, callAgentReading, callEndedBy, rowRunFacts, summarizeRunFacts, interactionRunFacts, requestEffortReadings, requestEffortSummary };
}

const facts = createRunFacts();
export const { RUN_FACTS_VERSION, CALL_AGENT_VERSION, EVENT_CAP, keptRunFacts, keptRunEvent, keptCallAgent, mergeRunFacts, strongerCallAgent,
    runEnding, historyTrims, runReading, skillsReading, callAgentReading, callEndedBy, rowRunFacts, summarizeRunFacts, interactionRunFacts, requestEffortReadings, requestEffortSummary } = facts;
