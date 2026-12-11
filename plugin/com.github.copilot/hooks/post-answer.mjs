// The WIRE plugin's stop hook where PowerShell isn't the shell (macOS, Linux): in the Copilot app, a turn that ends with no message
// the user can see (the answer only in task_complete's summary, which the app doesn't show as a reply, or a WIRE lookup with no reply)
// is continued once to post it (agentStop). Never in a terminal's CLI, which prints the summary, never a turn that changed files or
// ran a shell command, and never twice. Same rules as post-answer.ps1.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { notTyped, unposted } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));
// Tools whose work is itself the outcome: a turn with one of them is a task, not a question, and its summary may stand alone.
const CHANGES = /^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_\w+)$/;
const TAIL = 4 * 1024 * 1024;

// The current turn's events, newest first, back to the question the user typed (a sub-agent's prompt, an empty or system
// message, or this hook's own follow-up isn't one).
export function unanswered(lines) {
    let visible = false, completed = false, wire = false, changed = false;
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
            if (/^wire_/.test(name)) wire = true;
            if (main && name === "task_complete") completed = true;
            if (main && CHANGES.test(name)) changed = true;
        }
    }
    return !visible && !changed && (completed || wire);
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
