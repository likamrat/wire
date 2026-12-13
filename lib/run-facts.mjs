// Reads the persisted Copilot session events that say how a request ran: errors, warnings, stops, shutdowns, restarts,
// history trims (compaction and truncation), model switches, agent selection, sub-agent ends and skills Copilot loaded. Only
// codes, counts, IDs, model, agent, skill and plugin names and screened short messages are kept; never summaries, instructions,
// a skill's content, arguments or path, file paths or result text.
// Ephemeral events (model.call_failure, session.idle, assistant.usage...) are never written to the history file, so
// nothing here depends on them.
import { screenResultText } from "./failure-details.mjs";
import { isHistoryGap } from "./prompt-linkage.mjs";
import { RUN_FACTS_VERSION, CALL_AGENT_VERSION, EVENT_CAP, keptRunFacts, keptCallAgent, mergeRunFacts, strongerCallAgent } from "../web/run-facts.mjs";

export const RUN_FACT_TYPES = new Set(["session.error", "session.warning", "session.model_change", "session.compaction_start",
    "session.compaction_complete", "session.truncation", "session.resume", "subagent.completed", "subagent.failed",
    "subagent.selected", "subagent.deselected", "skill.invoked"]);

const instant = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && /^\d{4}-\d\d-\d\dT/.test(value);
const code = value => typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.:/-]{0,99}$/.test(value) ? value : undefined;
const id = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(value) ? value : undefined;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const status = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined;
const bool = value => typeof value === "boolean" ? value : undefined;
const name = value => typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value)
    && screenResultText(value, 512).status === "recorded" ? value : undefined;
const MESSAGE_BYTES = 1024;
function message(value) {
    const screened = screenResultText(value, MESSAGE_BYTES);
    return ["recorded", "redacted"].includes(screened.status) ? { status: screened.status, text: screened.text } : { status: screened.status };
}
const defined = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

// The screened subset of one event's data that the fold reads. Null: not a run event, or not original history.
export function retainedRunData(event) {
    const d = event?.data ?? {};
    switch (event?.type) {
    case "session.error": return defined({ errorType: code(d.errorType), errorCode: code(d.errorCode), providerErrorCode: code(d.providerErrorCode),
        providerErrorType: code(d.providerErrorType), statusCode: status(d.statusCode), providerCallId: id(d.providerCallId),
        serviceRequestId: id(d.serviceRequestId), turnId: id(d.turnId), originatingMessageId: id(d.originatingMessageId), message: message(d.message) });
    case "session.warning": return defined({ warningType: code(d.warningType), originatingMessageId: id(d.originatingMessageId), message: message(d.message) });
    case "session.model_change": return defined({ previousModel: code(d.previousModel), newModel: code(d.newModel), cause: code(d.cause),
        source: code(d.source), previousReasoningEffort: code(d.previousReasoningEffort), reasoningEffort: code(d.reasoningEffort) });
    case "session.compaction_start": return defined({ compactionAttemptId: id(d.compactionAttemptId), trigger: code(d.trigger),
        currentTokens: count(d.currentTokens), tokenLimit: count(d.tokenLimit) });
    case "session.compaction_complete": return defined({ compactionAttemptId: id(d.compactionAttemptId), trigger: code(d.trigger), success: bool(d.success),
        outcome: code(d.outcome), outcomeReason: code(d.outcomeReason), failureReason: code(d.failureReason), statusCode: status(d.statusCode),
        preCompactionTokens: count(d.preCompactionTokens), postCompactionTokens: count(d.postCompactionTokens), tokensRemoved: count(d.tokensRemoved),
        messagesRemoved: count(d.messagesRemoved), tokenLimit: count(d.tokenLimit), ...(d.error != null ? { error: message(d.error) } : {}) });
    case "session.truncation": return defined({ performedBy: code(d.performedBy), tokensRemovedDuringTruncation: count(d.tokensRemovedDuringTruncation),
        messagesRemovedDuringTruncation: count(d.messagesRemovedDuringTruncation), tokenLimit: count(d.tokenLimit), compactionAttemptId: id(d.compactionAttemptId) });
    case "session.resume": return defined({ selectedModel: code(d.selectedModel), reasoningEffort: code(d.reasoningEffort), sessionWasActive: bool(d.sessionWasActive) });
    case "session.shutdown": return defined({ shutdownType: code(d.shutdownType), ...(d.shutdownType === "error" && d.errorReason != null ? { errorReason: message(d.errorReason) } : {}) });
    case "subagent.started": return defined({ agentName: name(d.agentName), agentDisplayName: name(d.agentDisplayName), agentType: code(d.agentType) });
    case "subagent.completed": return defined({ toolCallId: id(d.toolCallId), agentName: name(d.agentName), agentDisplayName: name(d.agentDisplayName), cancelled: bool(d.cancelled) });
    case "subagent.failed": return defined({ toolCallId: id(d.toolCallId), agentName: name(d.agentName), agentDisplayName: name(d.agentDisplayName), error: message(d.error) });
    case "subagent.selected": return defined({ agentName: name(d.agentName), agentDisplayName: name(d.agentDisplayName) });
    case "subagent.deselected": return {};
    // Which skill Copilot loaded, where it came from and what triggered it. Never its content, arguments, description or path.
    case "skill.invoked": return defined({ skillName: name(d.name), source: code(d.source), trigger: code(d.trigger), pluginName: name(d.pluginName) });
    default: return null;
    }
}

// A run event as WIRE retains it in the chat's checkpoint. Replay checkpoints and transient copies aren't original history.
// A sub-agent's ID stays inside the kept data, so these records never read as nesting or metering evidence.
export function retainRunEvent(event) {
    if (!RUN_FACT_TYPES.has(event?.type) || event.checkpoint || event.ephemeral) return null;
    if (!id(event.id) || !instant(event.timestamp)) return null;
    return { id: event.id, type: event.type, timestamp: event.timestamp, ...(instant(event.occurredAt) ? { occurredAt: event.occurredAt } : {}),
        data: { wireRunFact: retainedRunData(event), ...(id(event.agentId) ? { wireAgentId: event.agentId } : {}) } };
}
export const isRunFactEvent = event => RUN_FACT_TYPES.has(event?.type);
const runData = event => event.data?.wireRunFact ?? retainedRunData(event) ?? {};
const agentOf = event => event.agentId ?? event.data?.wireAgentId;
// The main agent's own turns and messages, which every read path keeps (other tools' starts aren't retained).
const mainWork = event => ["assistant.turn_start", "assistant.message"].includes(event.type)
    && !event.agentId && !event.data?.parentToolCallId;

// Follows the requests of one chat in file order, the way extractScenarios anchors them: `anchor` for a prompt that starts
// a request, `gap` for missing history, `observe` for everything else. Run events belong to the request in effect when
// they were recorded; nothing is attached across a history gap.
// `seen(prompt)`: whether WIRE read this prompt while it kept run events, so the run's events since then are all here.
// `agentSelection`: the chat's main-agent selection carried from earlier reads (null when unknown).
// `seenSkills(prompt)`: whether WIRE read this prompt while it kept skill loads (by default, `seen`).
// `chatSkills`: the skills the main agent loaded earlier in this chat, carried from earlier reads ({ complete, loads, omitted });
// null when WIRE didn't read the chat from its start while keeping them, so an empty list can't be said.
// `restore`: a fold's `state()` from the previous page of a read that continues across collection cycles.
const MAP_CAP = 256, CHAT_SKILL_CAP = 32;
const SKILL_FIELDS = ["skillName", "source", "trigger", "pluginName"];
export function createRunFold({ seen = () => true, seenSkills = seen, agentSelection = null, chatSkills = null, restore = null } = {}) {
    const runs = new Map(), callAgents = new Map();
    const subAgents = new Map(Array.isArray(restore?.subAgents) ? restore.subAgents : []);
    const agentTasks = new Map(Array.isArray(restore?.agentTasks) ? restore.agentTasks : []);
    let current = null, selection = restore && Object.hasOwn(restore, "selection") ? restore.selection : agentSelection;
    const carried = restore && Object.hasOwn(restore, "chatSkills") ? restore.chatSkills : chatSkills;
    const chat = { complete: carried?.complete === true, omitted: count(carried?.omitted) ?? 0,
        loads: new Map((Array.isArray(carried?.loads) ? carried.loads : []).filter(load => id(load?.eventId) && instant(load.at)).map(load => [load.eventId, load])) };
    // With older loads already counted as not listed, one read again from WIRE's kept context isn't counted twice.
    const listedFrom = chat.omitted && chat.loads.size ? Math.min(...[...chat.loads.values()].map(load => Date.parse(load.at))) : -Infinity;
    if (restore?.current?.prompt && keptRunFacts(restore.current.facts)) {
        current = { prompt: restore.current.prompt, facts: { ...keptRunFacts(restore.current.facts) } };
        runs.set(current.prompt.id, current.facts);
    }
    const scopeOf = event => agentOf(event) ? "sub-agent" : "main";
    const agentNameOf = event => {
        const task = agentTasks.get(agentOf(event));
        return task ? subAgents.get(task)?.agentName : undefined;
    };
    function close(by, at) {
        if (current && !current.facts.closedBy) Object.assign(current.facts, { closedBy: by, closedAt: instant(at) ? at : null });
        if (by === "history-gap" && current) current.facts.gaps = true;
    }
    // The chat's main-agent skill loads, oldest first, the most recent kept when there are more.
    function chatSkillsState() {
        const loads = [...chat.loads.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        return { complete: chat.complete, omitted: chat.omitted + Math.max(0, loads.length - CHAT_SKILL_CAP), loads: loads.slice(-CHAT_SKILL_CAP) };
    }
    function push(event, kind, fields) {
        if (!current) return;
        const facts = current.facts;
        if (facts.events.length >= EVENT_CAP) { facts.omittedEvents++; return; }
        const scope = scopeOf(event);
        const agentName = scope === "sub-agent" ? agentNameOf(event) : undefined;
        facts.events.push(defined({ eventId: event.id, at: instant(event.occurredAt) ? event.occurredAt : event.timestamp, kind, scope, agentName, ...fields }));
    }
    return {
        gap(event) {
            close("history-gap", null); current = null;
            // History WIRE didn't read may hold a skill load. WIRE's own trimming of its kept context doesn't: it saw those events.
            if (event?.data?.reason !== "context-evicted") chat.complete = false;
        },
        // A message WIRE can't place: it may continue this request or start another, so nothing after it is attached.
        detach() { if (current) current.facts.gaps = true; current = null; },
        anchor(prompt) {
            close("next-prompt", prompt.timestamp);
            const previous = current;
            const facts = { version: RUN_FACTS_VERSION, seenFromPrompt: seen(prompt), gaps: false, closedBy: null, closedAt: null,
                lastWorkAt: null, omittedEvents: 0, events: [] };
            // Skill loads are kept from this prompt only when WIRE read it while keeping them; the chat's earlier ones are those
            // recorded before this prompt (a later read can know of loads after it).
            facts.skillsFromPrompt = seenSkills(prompt) === true;
            const earlier = chatSkillsState();
            facts.earlierSkills = { ...earlier, loads: instant(prompt.timestamp) ? earlier.loads.filter(load => Date.parse(load.at) < Date.parse(prompt.timestamp)) : [],
                ...(!instant(prompt.timestamp) ? { complete: false } : {}) };
            current = { prompt, facts };
            runs.set(prompt.id, facts);
            // A switch after the previous request's last work was made for this one.
            for (const event of previous?.facts.events ?? []) {
                if (event.kind === "model-switch" && event.scope === "main" && !event.beforeRequest
                    && (!previous.facts.lastWorkAt || Date.parse(event.at) > Date.parse(previous.facts.lastWorkAt))) {
                    facts.events.push({ ...event, beforeRequest: true });
                }
            }
        },
        observe(event) {
            if (!event?.type || isHistoryGap(event)) return;
            if (event.type === "subagent.started" && id(event.data?.toolCallId)) {
                const d = runData(event);
                subAgents.set(event.data.toolCallId, defined({ agentName: d.agentName, agentDisplayName: d.agentDisplayName, agentType: d.agentType }));
            }
            if (event.agentId && id(event.data?.parentToolCallId)) agentTasks.set(event.agentId, event.data.parentToolCallId);
            if (["subagent.selected", "subagent.deselected"].includes(event.type) && !agentOf(event) && !event.checkpoint) {
                const d = runData(event);
                selection = event.type === "subagent.selected" && d.agentName ? defined({ agentName: d.agentName, agentDisplayName: d.agentDisplayName }) : { none: true };
            }
            // The main agent's skill loads stay in this chat's context for later requests; a sub-agent's end with it.
            if (event.type === "skill.invoked" && !agentOf(event) && !event.checkpoint && !event.ephemeral && id(event.id) && instant(event.timestamp)) {
                const d = runData(event), at = instant(event.occurredAt) ? event.occurredAt : event.timestamp;
                if (d.skillName && (chat.loads.has(event.id) || Date.parse(at) >= listedFrom)) chat.loads.set(event.id, defined({ eventId: event.id, at,
                    ...Object.fromEntries(SKILL_FIELDS.map(field => [field, d[field]])) }));
            }
            if (!current) return;
            const facts = current.facts;
            if (mainWork(event) && instant(event.timestamp) && (!facts.lastWorkAt || Date.parse(event.timestamp) > Date.parse(facts.lastWorkAt))) facts.lastWorkAt = event.timestamp;
            if (event.checkpoint || event.ephemeral) return;
            const d = runData(event);
            switch (event.type) {
            case "abort": if (!agentOf(event)) push(event, "stopped", { reason: code(event.data?.reason) }); break;
            case "session.shutdown": if (!agentOf(event)) push(event, "shutdown", { shutdownType: d.shutdownType, errorReason: d.errorReason }); break;
            case "session.resume": push(event, "resumed", { selectedModel: d.selectedModel, reasoningEffort: d.reasoningEffort, sessionWasActive: d.sessionWasActive }); break;
            case "session.error": {
                const promptMessage = current.prompt.data?.messageId;
                push(event, "error", { errorType: d.errorType, errorCode: d.errorCode, providerErrorCode: d.providerErrorCode, providerErrorType: d.providerErrorType,
                    statusCode: d.statusCode, providerCallId: d.providerCallId, serviceRequestId: d.serviceRequestId, turnId: d.turnId, message: d.message,
                    // Copilot names the request an error belongs to; one naming another request isn't this run's ending.
                    linkedToPrompt: d.originatingMessageId && promptMessage ? d.originatingMessageId === promptMessage : undefined });
                break;
            }
            case "session.warning": push(event, "warning", { warningType: d.warningType, message: d.message }); break;
            case "session.model_change": push(event, "model-switch", { from: d.previousModel, to: d.newModel, cause: d.cause, source: d.source,
                effortFrom: d.previousReasoningEffort, effortTo: d.reasoningEffort }); break;
            case "session.compaction_start": push(event, "compaction", { attemptId: d.compactionAttemptId, trigger: d.trigger, tokenLimit: d.tokenLimit,
                preTokens: d.currentTokens }); break;
            case "session.compaction_complete": {
                const fields = { attemptId: d.compactionAttemptId, trigger: d.trigger, success: d.success ?? false, outcome: d.outcome, outcomeReason: d.outcomeReason,
                    failureReason: d.failureReason, statusCode: d.statusCode, preTokens: d.preCompactionTokens, postTokens: d.postCompactionTokens,
                    tokensRemoved: d.tokensRemoved, messagesRemoved: d.messagesRemoved, tokenLimit: d.tokenLimit, error: d.error };
                // The completion of a summary whose start is in this read replaces that start.
                const start = facts.events.findIndex(other => other.kind === "compaction" && other.success === undefined && other.scope === scopeOf(event)
                    && (d.compactionAttemptId ? other.attemptId === d.compactionAttemptId : !other.attemptId));
                if (start >= 0) facts.events.splice(start, 1);
                push(event, "compaction", fields);
                break;
            }
            case "session.truncation": push(event, "truncation", { performedBy: d.performedBy, tokensRemoved: d.tokensRemovedDuringTruncation,
                messagesRemoved: d.messagesRemovedDuringTruncation, tokenLimit: d.tokenLimit }); break;
            case "subagent.selected": if (!agentOf(event)) push(event, "agent-selected", { agentName: d.agentName, agentDisplayName: d.agentDisplayName }); break;
            case "subagent.deselected": if (!agentOf(event)) push(event, "agent-deselected", {}); break;
            case "skill.invoked": push(event, "skill-loaded", { skillName: d.skillName, source: d.source, trigger: d.trigger, pluginName: d.pluginName }); break;
            case "subagent.failed": case "subagent.completed":
                if (event.type === "subagent.failed" || d.cancelled === true) {
                    push(event, "sub-agent-ended", { agentName: d.agentName, agentDisplayName: d.agentDisplayName, toolCallId: d.toolCallId,
                        outcome: event.type === "subagent.failed" ? "failed" : "cancelled", error: d.error });
                }
                break;
            default: break;
            }
        },
        // The agent that ran this Work IQ call: a sub-agent named by its own start, or the main agent and its recorded selection.
        callAgent(start) {
            const data = start.data ?? {};
            const found = (() => {
                if (start.agentId || data.parentToolCallId) {
                    const task = id(data.parentToolCallId) ?? agentTasks.get(start.agentId);
                    const known = task ? subAgents.get(task) : undefined;
                    return defined({ version: CALL_AGENT_VERSION, scope: "sub-agent", basis: known ? "sub-agent-start" : "sub-agent-start-not-kept",
                        ...(known ?? {}), taskCallId: task });
                }
                return selection?.agentName ? { version: CALL_AGENT_VERSION, scope: "main", basis: "agent-selection", ...selection }
                    : { version: CALL_AGENT_VERSION, scope: "main", basis: selection?.none ? "no-selection-recorded" : "selection-not-kept" };
            })();
            if (id(data.toolCallId)) callAgents.set(data.toolCallId, found);
            return found;
        },
        result() {
            return { runs: new Map([...runs].map(([prompt, facts]) => [prompt, keptRunFacts(facts)]).filter(([, facts]) => facts)),
                callAgents, agentSelection: selection, chatSkills: chatSkillsState(), openPrompt: current?.prompt.id ?? null };
        },
        // What the next page needs: the open request and the chat's agent links, selection and skill loads. Bounded.
        state() {
            return { current: current ? { prompt: { id: current.prompt.id, timestamp: current.prompt.timestamp,
                data: id(current.prompt.data?.messageId) ? { messageId: current.prompt.data.messageId } : {} }, facts: keptRunFacts(current.facts) } : null,
                subAgents: [...subAgents].slice(-MAP_CAP), agentTasks: [...agentTasks].slice(-MAP_CAP), selection, chatSkills: chatSkillsState() };
        },
    };
}

const WEAK_AGENT = new Set(["selection-not-kept", "sub-agent-start-not-kept"]);
// A saved interaction whose run facts are missing or were first read partway, and a call whose agent is missing or unresolved.
// Calls added by an explicit recollection carry their own provenance; they are never a reason to read the chat again.
export const needsRunFacts = record => Boolean(record?.toolCalls?.length && typeof record.userPrompt?.sourceEventId === "string")
    && record.toolCalls.some(call => !call.recollection)
    && (!keptRunFacts(record.runFacts) || !keptRunFacts(record.runFacts).seenFromPrompt);
export const needsCallAgent = call => typeof call?.toolCallId === "string" && call.tool?.startsWith("workiq-") && !call.recollection
    && (!keptCallAgent(call.agentAttribution) || WEAK_AGENT.has(keptCallAgent(call.agentAttribution).basis));
// A model request WIRE counted from the chat's own receipt before it kept the effort recorded on that request.
export const needsRequestEffort = u => typeof u?.receiptId === "string" && typeof u.apiCallId === "string" && u.source !== "copilot-usage-index"
    && typeof u.at === "string" && !Object.hasOwn(u, "effort");

// A request whose skill loads, or the chat's earlier ones, weren't all kept. Never a reason to read the chat again by itself.
const needsSkills = record => {
    const facts = keptRunFacts(record?.runFacts);
    return Boolean(facts) && (facts.skillsFromPrompt !== true || facts.earlierSkills?.complete !== true);
};
// Adds a whole read's skill loads to a request's kept facts, and nothing else: its ending, trims and other events stay as kept.
function withSkillsFrom(prior, run) {
    if (!prior || !run) return prior;
    const whole = run.skillsFromPrompt === true && !run.gaps && run.closedBy !== "history-gap" && run.omittedEvents === 0;
    const known = new Set(prior.events.map(event => event.eventId));
    const events = [...prior.events, ...(whole ? run.events.filter(event => event.kind === "skill-loaded" && !known.has(event.eventId)) : [])]
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return { ...prior, events: events.slice(0, EVENT_CAP), omittedEvents: prior.omittedEvents + Math.max(0, events.length - EVENT_CAP),
        skillsFromPrompt: prior.skillsFromPrompt === true || whole,
        ...(run.earlierSkills?.complete || !prior.earlierSkills ? run.earlierSkills ? { earlierSkills: run.earlierSkills } : {} : { earlierSkills: prior.earlierSkills }) };
}

// One page of a chat read again from its start, in file order (the original events, not WIRE's retained copies).
// Requests are anchored on the prompts WIRE saved interactions for. Any other main-agent prompt starts a request WIRE
// holds nothing for, except a steering message, which may continue the request: nothing after it is attached.
export function foldRawPage(fold, events, anchors) {
    for (const event of events) {
        if (isHistoryGap(event)) { fold.gap(event); continue; }
        if (event?.type === "user.message") {
            if (event.checkpoint || event.ephemeral || event.agentId || event.data?.parentToolCallId) continue;
            if (typeof event.data?.source === "string" && event.data.source.startsWith("skill-")) continue;
            if (anchors.has(event.id)) fold.anchor(event);
            else if (event.data?.delivery === "steering") fold.detach();
            else fold.anchor(event);
            continue;
        }
        if (event?.type === "tool.execution_start") fold.callAgent(event);
        fold.observe(event);
    }
}

// Saves what one read found onto the chat's saved interactions: run facts by the interaction's prompt, the agent by call.
// Union only: a later read adds events and a stronger agent reading, and never removes what was kept. A read again from
// the chat's start (`reread`) fills only interactions still missing them or first read partway, and leads the merge.
export function withRunFacts(records, sourceSessionId, found, { reread = false } = {}) {
    if (!found) return records;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return records.map(record => {
        if (record.sourceSessionId !== sourceSessionId) return record;
        let next = record;
        const run = found.runs.get(record.userPrompt?.sourceEventId);
        if (run && (record.toolCalls?.length || record.graphActivities?.length) && (!reread || needsRunFacts(record))) {
            const prior = keptRunFacts(record.runFacts);
            const merged = !prior ? run : reread ? mergeRunFacts(run, prior) : mergeRunFacts(prior, run);
            if (!same(merged, record.runFacts)) next = { ...next, runFacts: merged };
        } else if (run && reread && needsSkills(record)) {
            // A read already under way from the chat's start also completes the skill loads of a request saved with only part of them.
            const merged = withSkillsFrom(keptRunFacts(record.runFacts), keptRunFacts(run));
            if (!same(merged, record.runFacts)) next = { ...next, runFacts: merged };
        }
        if (record.toolCalls?.some(call => found.callAgents.has(call.toolCallId) && (!reread || needsCallAgent(call)))) {
            const calls = record.toolCalls.map(call => {
                const agent = found.callAgents.get(call.toolCallId);
                if (!agent || reread && !needsCallAgent(call)) return call;
                const kept = strongerCallAgent(call.agentAttribution, agent);
                return same(kept, keptCallAgent(call.agentAttribution)) && Object.hasOwn(call, "agentAttribution") ? call : { ...call, agentAttribution: kept };
            });
            if (!same(calls, record.toolCalls)) next = { ...next, toolCalls: calls };
        }
        return next;
    });
}
