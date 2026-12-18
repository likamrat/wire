// The WIRE plugin's stop hook where PowerShell isn't the shell (macOS, Linux): in the Copilot app, a turn WIRE answered (a WIRE tool
// ran, or the question went to the WIRE agent) that ends with no message or only prose beside completion missing a required
// chart is continued once to post it (agentStop). So is a question another session sent to a chat WIRE answered
// before, when the reply went only back to that session. Any other turn is left alone, and so is a sub-agent's own stop, a
// terminal's CLI, which prints the summary, a turn that changed files or ran a shell command, and a second stop. Same rules as
// post-answer.ps1.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { notTyped, relayed: RELAYED, unposted } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));
const LEADING_STAMP = /^\s*<current_datetime>[^<]*<\/current_datetime>\s*/;
// Tools whose work is itself the outcome: a turn with one of them is a task, not a question, and its summary may stand alone.
// write_agent only messages a background agent (a follow-up to the WIRE agent), so it isn't one.
const CHANGES = /^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_(?!agent$)\w+)$/;
const TAIL = 4 * 1024 * 1024;
// The WIRE agent, however the app names it ("wire", "wire:wire").
const WIRE_AGENT = /(^|:)wire$/i;

// The current turn's events, newest first, back to the question the user typed (a sub-agent's prompt, an empty or system
// message, or this hook's own follow-up isn't one). A turn in a chat whose selected agent is WIRE is WIRE's turn too, even when it
// used no WIRE tool (an app how-to it answered, a save it declined): the latest selection in the chat's own events decides.
// A follow-up sent to the WIRE agent the chat started earlier (write_agent with the name its task gave it) is WIRE's turn too.
// A question another session sent (its envelope in the model's copy) asks for the reply by send_session_message, which the person
// reading this chat never sees: in a chat WIRE answered before, a reply sent only there still owes this chat its answer.
export function unanswered(lines) {
    let visible = false, wire = false, changed = false, selected = null, relayed = false, sent = false, earlier = false, i;
    let beside = false, chartOwed = null;
    const charts = new Set();
    const resumed = new Set();
    for (let i = lines.length - 1; i >= 0 && selected === null; i--) {
        if (!/"type":"subagent\.(selected|deselected)"/.test(lines[i])) continue;
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        if (event?.agentId) continue;
        selected = event.type === "subagent.selected" && WIRE_AGENT.test(String(event.data?.agentName ?? ""));
    }
    const wireStep = data => /^wire_/.test(String(data.toolName ?? "")) || (data.toolName === "task" && WIRE_AGENT.test(String(data.arguments?.agent_type ?? "")));
    for (i = lines.length - 1; i >= 0; i--) {
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        const data = event?.data ?? {}, main = !event?.agentId;
        if (event?.type === "user.message" && main) {
            const content = String(data.content ?? "").trim();
            if (content && !data.isAutopilotContinuation && content !== unposted && !new RegExp(notTyped).test(content)) {
                relayed = new RegExp(RELAYED).test(String(data.transformedContent ?? "").replace(LEADING_STAMP, ""));
                break;
            }
        } else if (main && event?.type === "assistant.message") {
            if (!String(data.content ?? "").trim()) continue;
            if (data.toolRequests?.some(tool => tool.name === "task_complete") && !/^```(?:chart|json)\b/m.test(data.content)) beside = true;
            else visible = true;
        } else if (main && beside && event?.type === "tool.execution_complete" && data.toolCallId) {
            const text = String(data.result?.content ?? "");
            if (/^```chart\s*$/m.test(text) && /"chartRequired":true/.test(text)) charts.add(data.toolCallId);
        } else if (main && event?.type === "tool.execution_start") {
            const name = String(data.toolName ?? "");
            if (wireStep(data)) wire = true;
            if (chartOwed === null && /^wire_/.test(name) && name !== "wire_reference")
                chartOwed = /^wire_(query|trends|compare|compare_periods)$/.test(name) && charts.has(data.toolCallId);
            if (name === "send_session_message") sent = true;
            if (name === "write_agent" && data.arguments?.agent_id) resumed.add(String(data.arguments.agent_id));
            if (CHANGES.test(name)) changed = true;
        }
    }
    if (!wire && !visible && (resumed.size || (relayed && sent))) for (i--; i >= 0 && !wire && !earlier; i--) {
        if (!/"type":"tool\.execution_start"/.test(lines[i])) continue;
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        if (event?.agentId || !wireStep(event?.data ?? {})) continue;
        if (resumed.has(String(event.data.arguments?.name ?? ""))) wire = true;
        if (relayed && sent) earlier = true;
    }
    return (wire || selected === true || earlier) && !visible && (!beside || chartOwed) && !changed;
}

function tail(file) {
    const size = statSync(file).size, start = Math.max(0, size - TAIL), buffer = Buffer.alloc(size - start), fd = openSync(file, "r");
    try { readSync(fd, buffer, 0, buffer.length, start); } finally { closeSync(fd); }
    const lines = buffer.toString("utf8").split("\n");
    return start ? lines.slice(1) : lines;
}

export function stopDecision(input, env = process.env) {
    // Only where the summary isn't shown as the answer: the Copilot app, which names itself in AI_AGENT for the CLI it runs. A
    // terminal's Copilot CLI prints task_complete's summary, so asking there would show the answer twice.
    if (!/copilot_app/i.test(env.AI_AGENT ?? "")) return {};
    if (input?.stopHookActive ?? input?.stop_hook_active) return {};
    // A sub-agent's own stop (the WIRE agent's, started by the chat's agent): its answer goes back to the chat as the task's result,
    // and the chat's own stop decides whether that reached the person.
    if (input?.agentId && input?.parentAgentId) return {};
    const file = typeof input?.transcriptPath === "string" ? input.transcriptPath : "";
    return file && unanswered(tail(file)) ? { decision: "block", reason: unposted } : {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => { raw += chunk; });
    process.stdin.on("end", () => {
        let output = {};
        try { output = stopDecision(JSON.parse(raw || "{}")); } catch {}
        process.stdout.write(JSON.stringify(output));
    });
}
