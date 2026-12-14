// The WIRE plugin's stop hook where PowerShell isn't the shell (macOS, Linux): in the Copilot app, a turn WIRE answered (a WIRE tool
// ran, or the question went to the WIRE agent) that ends with no message the user can see (WIRE's answer only in task_complete's
// summary, or nowhere) is continued once to post it (agentStop). Any other turn is left alone, and so is a terminal's CLI, which
// prints the summary, a turn that changed files or ran a shell command, and a second stop. Same rules as post-answer.ps1.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { notTyped, unposted } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));
// Tools whose work is itself the outcome: a turn with one of them is a task, not a question, and its summary may stand alone.
const CHANGES = /^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_\w+)$/;
const TAIL = 4 * 1024 * 1024;
// The WIRE agent, however the app names it ("wire", "wire:wire").
const WIRE_AGENT = /(^|:)wire$/i;

// The current turn's events, newest first, back to the question the user typed (a sub-agent's prompt, an empty or system
// message, or this hook's own follow-up isn't one). A turn in a chat whose selected agent is WIRE is WIRE's turn too, even when it
// used no WIRE tool (an app how-to it answered, a save it declined): the latest selection in the chat's own events decides.
export function unanswered(lines) {
    let visible = false, wire = false, changed = false, selected = null;
    for (let i = lines.length - 1; i >= 0 && selected === null; i--) {
        if (!/"type":"subagent\.(selected|deselected)"/.test(lines[i])) continue;
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        if (event?.agentId) continue;
        selected = event.type === "subagent.selected" && WIRE_AGENT.test(String(event.data?.agentName ?? ""));
    }
    for (let i = lines.length - 1; i >= 0; i--) {
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        const data = event?.data ?? {}, main = !event?.agentId;
        if (event?.type === "user.message" && main) {
            const content = String(data.content ?? "").trim();
            if (content && !data.isAutopilotContinuation && content !== unposted && !new RegExp(notTyped).test(content)) break;
        } else if (event?.type === "assistant.message") {
            // A sub-agent's message (the WIRE agent's, handed a question) is shown in the chat too.
            if (String(data.content ?? "").trim()) visible = true;
        } else if (event?.type === "tool.execution_start") {
            const name = String(data.toolName ?? "");
            if (/^wire_/.test(name) || (name === "task" && WIRE_AGENT.test(String(data.arguments?.agent_type ?? "")))) wire = true;
            if (main && CHANGES.test(name)) changed = true;
        }
    }
    return (wire || selected === true) && !visible && !changed;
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
